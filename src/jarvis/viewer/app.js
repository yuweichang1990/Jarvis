/* app.js — 檢視器主流程（把各層串起來）。
 *
 * 流程：載入圖清單 → 選一張 → mermaid 渲染成 SVG（底層）→ 疊透明畫布（上層）
 *   → 使用者畫線／寫字／圈／劃掉 → 幾何判定成手勢 → 按「整理」POST /api/format
 *   → 若回問句就浮出確認列（確認後該手勢 confidence 視為 1.0 重送）
 *   → 成功則用回傳的新圖重畫、清空塗鴉（不保存手擺位置，ADR-2）。
 */
(function () {
  "use strict";

  const $ = function (id) {
    return document.getElementById(id);
  };

  // ── DOM ──────────────────────────────────────────────────────────────────
  const galleryList = $("gallery-list");
  const diagramEl = $("diagram");
  const ink = $("ink");
  const ctx = ink.getContext("2d");
  const textInput = $("text-input");
  const confirmBar = $("confirm-bar");
  const confirmText = $("confirm-text");
  const toast = $("toast");

  // ── 狀態 ──────────────────────────────────────────────────────────────────
  let currentFile = null; // 目前這張圖的相對路徑
  let svgEl = null; // 目前渲染出的 SVG
  let pendingGestures = []; // 這一輪累積的手勢
  let inkStrokes = []; // 這一輪畫過的筆畫（純畫面用）
  // 最近一次的連線／圈選，連同它的筆畫——用來把接著打的字接成「線的標籤」或「組的名字」
  let lastConnect = null; // { g, stroke } 或 null
  let lastGroup = null; // { g, stroke } 或 null

  // 與 rewrite（C-16）的門檻對齊：confidence 低於此值 → 先問、不動手（不變式 13）。
  const CONFIDENCE_THRESHOLD = 0.6;

  if (window.mermaid) {
    window.mermaid.initialize({
      startOnLoad: false,
      theme: "dark",
      // strict（mermaid 預設）：標籤裡的 HTML 會被編碼、click 綁定停用。
      // 圖的文字可能來自手寫／共享卷宗等不可信來源，清洗通道只擋控制字元，
      // 不擋 HTML——這裡不能開 loose，否則等於讓標籤裡的 HTML 在檢視器執行。
      securityLevel: "strict",
    });
  }

  // ── 圖清單 ────────────────────────────────────────────────────────────────
  async function loadGallery() {
    try {
      const res = await fetch("/api/diagrams");
      const list = await res.json();
      renderGallery(list);
      if (list.length) selectDiagram(list[0].file);
    } catch (e) {
      galleryList.innerHTML = '<div class="empty">載入圖清單失敗</div>';
    }
  }

  function renderGallery(list) {
    galleryList.innerHTML = "";
    if (!list.length) {
      galleryList.innerHTML = '<div class="empty">卷宗裡還沒有圖</div>';
      return;
    }
    list.forEach(function (item) {
      const btn = document.createElement("button");
      btn.className = "gallery-item";
      btn.dataset.file = item.file;
      const name = item.name || item.file.split("/").pop();
      const note = item.approxNote
        ? '<div class="note">（' + escapeHtml(item.approxNote) + "）</div>"
        : "";
      btn.innerHTML = '<div class="name">' + escapeHtml(name) + "</div>" + note;
      btn.addEventListener("click", function () {
        selectDiagram(item.file);
      });
      galleryList.appendChild(btn);
    });
  }

  function markActive(file) {
    Array.prototype.forEach.call(
      galleryList.querySelectorAll(".gallery-item"),
      function (b) {
        b.classList.toggle("active", b.dataset.file === file);
      }
    );
  }

  // ── 選圖 → 渲染 ──────────────────────────────────────────────────────────
  async function selectDiagram(file) {
    currentFile = file;
    markActive(file);
    hideConfirm();
    hideToast();
    try {
      const res = await fetch("/api/diagram?file=" + encodeURIComponent(file));
      if (!res.ok) throw new Error("讀取失敗");
      const code = await res.text();
      await renderMermaid(code);
    } catch (e) {
      diagramEl.innerHTML =
        '<div class="placeholder">這張圖讀取或渲染失敗</div>';
      svgEl = null;
    }
  }

  async function renderMermaid(code) {
    resetInk();
    const id = "m" + Date.now();
    const out = await window.mermaid.render(id, code);
    diagramEl.innerHTML = out.svg;
    svgEl = diagramEl.querySelector("svg");
    // 等一個影格讓瀏覽器完成排版，再量測與鋪畫布
    requestAnimationFrame(sizeInkToContent);
  }

  function sizeInkToContent() {
    const wrap = ink.parentElement; // #canvas-wrap
    ink.width = Math.max(wrap.scrollWidth, wrap.clientWidth);
    ink.height = Math.max(wrap.scrollHeight, wrap.clientHeight);
    ink.style.width = ink.width + "px";
    ink.style.height = ink.height + "px";
    redrawInk();
  }

  // ── 上層畫布：收筆畫 ──────────────────────────────────────────────────────
  let drawing = false;
  let curStroke = null;
  let originRect = null;
  let registry = null;
  let downXY = null;

  function localPoint(ev) {
    return { x: ev.clientX - originRect.left, y: ev.clientY - originRect.top };
  }

  ink.addEventListener("pointerdown", function (ev) {
    if (!svgEl) return;
    hideTextInput();
    ink.setPointerCapture(ev.pointerId);
    originRect = ink.getBoundingClientRect();
    registry = window.Geometry.buildRegistry(svgEl, originRect); // 每筆重建，避免捲動漂移
    drawing = true;
    downXY = { x: ev.clientX, y: ev.clientY };
    curStroke = [localPoint(ev)];
  });

  ink.addEventListener("pointermove", function (ev) {
    if (!drawing) return;
    const p = localPoint(ev);
    curStroke.push(p);
    drawSegment(curStroke[curStroke.length - 2], p);
  });

  ink.addEventListener("pointerup", function (ev) {
    if (!drawing) return;
    drawing = false;
    // 「有沒有畫東西」不能只看起點到終點的直線位移——圈選這種封閉曲線終點會回到
    // 起點、直線位移≈0，卻明明畫了一大圈。改用整條筆畫的總長度判定（決議：封閉曲線＝圈選）。
    const moved = window.Geometry.polylineLength(curStroke) > 6;
    if (!moved) {
      // 幾乎沒移動 → 當成「點一下要寫字」
      openTextInput(ev.clientX, ev.clientY);
      curStroke = null;
      return;
    }
    inkStrokes.push(curStroke);
    const g = window.Gestures.classifyStroke(curStroke, registry);
    if (g) {
      pendingGestures.push(g);
      // 記住剛畫的連線／圈選（含筆畫），等一下打的字可以接成標籤或組名
      if (g.kind === "connect") lastConnect = { g: g, stroke: curStroke };
      else if (g.kind === "group") lastGroup = { g: g, stroke: curStroke };
      flashHint(describeGesture(g));
    } else {
      flashHint("這一筆看不出是什麼手勢，先留著也行");
    }
    curStroke = null;
  });

  // ── 寫字：點一下出輸入框 ──────────────────────────────────────────────────
  function openTextInput(clientX, clientY) {
    if (!originRect) originRect = ink.getBoundingClientRect();
    const lx = clientX - originRect.left;
    const ly = clientY - originRect.top;
    textInput.style.left = lx + "px";
    textInput.style.top = ly + "px";
    textInput.value = "";
    textInput.classList.remove("hidden");
    textInput.dataset.anchorX = lx;
    textInput.dataset.anchorY = ly;
    setTimeout(function () {
      textInput.focus();
    }, 0);
  }

  function hideTextInput() {
    textInput.classList.add("hidden");
  }

  textInput.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") {
      commitText();
    } else if (ev.key === "Escape") {
      hideTextInput();
    }
  });

  function commitText() {
    const text = textInput.value.trim();
    hideTextInput();
    if (!text || !svgEl) return;
    const anchor = {
      x: parseFloat(textInput.dataset.anchorX),
      y: parseFloat(textInput.dataset.anchorY),
    };
    // 先看看這段字是不是要當「剛畫的連線的標籤」或「剛圈的組的名字」
    if (tryAttachText(anchor, text)) return;
    const reg = registry || window.Geometry.buildRegistry(svgEl, ink.getBoundingClientRect());
    const g = window.Gestures.classifyLabel(anchor, text, reg);
    if (g) {
      pendingGestures.push(g);
      flashHint(describeGesture(g));
    } else {
      flashHint("這段字沒對到任何框或線，換個位置再寫");
    }
  }

  // 白話：剛畫完一條線就想「幫這條線寫個標籤」、剛圈完一組就想「給這組取名」。
  // 這裡把打的字接到最近一次的連線（錨點壓在線上）或圈選（錨點落在圈內）。
  // 全程不可變：用複製後改寫的新手勢替換掉舊的那一筆。
  function tryAttachText(anchor, text) {
    const G = window.Geometry;
    if (
      lastConnect &&
      pendingGestures.indexOf(lastConnect.g) >= 0 &&
      lastConnect.g.text === undefined &&
      G.distPointToPolyline(anchor, lastConnect.stroke) <= 24
    ) {
      const updated = Object.assign({}, lastConnect.g, { text: text });
      replacePending(lastConnect.g, updated);
      lastConnect = { g: updated, stroke: lastConnect.stroke };
      flashHint("已把「" + text + "」設為這條線的標籤");
      return true;
    }
    if (
      lastGroup &&
      pendingGestures.indexOf(lastGroup.g) >= 0 &&
      lastGroup.g.name === undefined &&
      G.pointInPolygon(anchor, lastGroup.stroke)
    ) {
      const updated = Object.assign({}, lastGroup.g, { name: text });
      replacePending(lastGroup.g, updated);
      lastGroup = { g: updated, stroke: lastGroup.stroke };
      flashHint("已把這一組命名為「" + text + "」");
      return true;
    }
    return false;
  }

  function replacePending(oldG, newG) {
    const i = pendingGestures.indexOf(oldG);
    if (i < 0) return;
    pendingGestures = pendingGestures
      .slice(0, i)
      .concat([newG], pendingGestures.slice(i + 1));
  }

  // ── 整理 / format ─────────────────────────────────────────────────────────
  $("btn-format").addEventListener("click", function () {
    submitFormat(false);
  });
  $("btn-clear").addEventListener("click", function () {
    resetInk();
    flashHint("塗鴉已清");
  });

  async function submitFormat(forceConfident) {
    if (!currentFile) return;
    if (!pendingGestures.length) {
      showToast("還沒有可整理的手勢——先在圖上畫點什麼", false);
      return;
    }
    if (forceConfident) {
      // 確認列一次只問「一個」手勢（伺服器端 rewrite 也是挑第一個低信心的來問），
      // 所以確認後只把「第一個低信心手勢」視為 1.0——不是全部！否則其他還沒問過的
      // 歧義手勢會被一起放行，違反「歧義先問再動手」（不變式 13）。
      // 不可變：複製後替換那一筆，並保存回 pendingGestures，讓後續重送記得這筆已確認；
      // 若還有別的低信心手勢，伺服器會再回下一句問句，逐一確認。
      const idx = pendingGestures.findIndex(function (g) {
        return g.confidence < CONFIDENCE_THRESHOLD;
      });
      if (idx >= 0) {
        const confirmed = Object.assign({}, pendingGestures[idx], {
          confidence: 1.0,
        });
        pendingGestures = pendingGestures
          .slice(0, idx)
          .concat([confirmed], pendingGestures.slice(idx + 1));
      }
    }
    try {
      const res = await fetch("/api/format", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: currentFile, gestures: pendingGestures }),
      });
      const data = await res.json();
      handleFormatResult(data);
    } catch (e) {
      showToast("送出失敗：" + e.message, false);
    }
  }

  async function handleFormatResult(data) {
    if (data.question) {
      showConfirm(data.question);
      return;
    }
    if (data.error) {
      showToast(data.error, false);
      return;
    }
    if (data.ok && data.new_mmd) {
      hideConfirm();
      await renderMermaid(data.new_mmd); // 重畫乾淨圖
      resetInk(); // 清空塗鴉（不保存手擺位置）
      showToast("已整理成乾淨圖", true);
    }
  }

  // ── 確認列（歧義先問）─────────────────────────────────────────────────────
  function showConfirm(question) {
    confirmText.textContent = question;
    confirmBar.classList.remove("hidden");
  }
  function hideConfirm() {
    confirmBar.classList.add("hidden");
  }
  $("confirm-yes").addEventListener("click", function () {
    hideConfirm();
    submitFormat(true); // 確認後所有手勢 confidence 視為 1.0 重送
  });
  $("confirm-no").addEventListener("click", hideConfirm);

  // ── 畫布繪製 ──────────────────────────────────────────────────────────────
  function drawSegment(a, b) {
    if (!a || !b) return;
    ctx.strokeStyle = "#ffd34a";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  function redrawInk() {
    ctx.clearRect(0, 0, ink.width, ink.height);
    inkStrokes.forEach(function (s) {
      for (let i = 1; i < s.length; i++) drawSegment(s[i - 1], s[i]);
    });
  }
  function resetInk() {
    pendingGestures = [];
    inkStrokes = [];
    lastConnect = null;
    lastGroup = null;
    if (ctx) ctx.clearRect(0, 0, ink.width, ink.height);
    hideTextInput();
  }

  // ── 提示與訊息 ────────────────────────────────────────────────────────────
  let hintTimer = null;
  function flashHint(msg) {
    const hint = $("hint");
    hint.textContent = msg;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () {
      hint.textContent =
        "在圖上畫線／寫字／圈選／劃掉，再按「整理」把塗鴉變回乾淨圖";
    }, 2600);
  }
  let toastTimer = null;
  function showToast(msg, ok) {
    toast.textContent = msg;
    toast.classList.toggle("ok", !!ok);
    toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 3200);
  }
  function hideToast() {
    toast.classList.add("hidden");
  }

  function describeGesture(g) {
    if (g.kind === "connect") return "連線：" + g.from + " → " + g.to + confTag(g);
    if (g.kind === "group") return "圈選 " + g.members.length + " 個框" + confTag(g);
    if (g.kind === "delete") return "劃掉：" + g.target + confTag(g);
    if (g.kind === "label") return "寫字到 " + g.target + confTag(g);
    return "手勢已記錄";
  }
  function confTag(g) {
    return g.confidence < CONFIDENCE_THRESHOLD ? "（可能要再確認）" : "";
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  window.addEventListener("resize", function () {
    if (svgEl) sizeInkToContent();
  });

  loadGallery();
})();
