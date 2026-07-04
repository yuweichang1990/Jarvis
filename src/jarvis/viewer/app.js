/* app.js — 檢視器主流程（把各層串起來）。
 *
 * 流程：載入圖清單 → 選一張 → mermaid 渲染成 SVG（底層）→ 疊透明畫布（上層）
 *   → 使用者畫線／寫字／圈／劃掉 → 幾何判定成手勢 → 按「整理」POST /api/format
 *   → 若回問句就浮出確認列（確認後該手勢 confidence 視為 1.0 重送）
 *   → 成功則用回傳的新圖重畫、清空塗鴉（不保存手擺位置，ADR-2）。
 *
 * 墨水層的反悔工具：畫錯了可以用「橡皮擦」把某一筆擦掉（點或劃過就中），
 * 也可以按 Ctrl+Z（Mac 是 Cmd+Z）一步一步退回——筆畫、它衍生的手勢、
 * 附掛上去的文字，永遠一起進退，不會出現「畫面清了、手勢還留著」的鬼影。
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
  const connBanner = $("conn-banner");
  const btnEraser = $("btn-eraser");

  // ── 狀態 ──────────────────────────────────────────────────────────────────
  let currentFile = null; // 目前這張圖的相對路徑
  let currentMtime = null; // 目前這張圖在伺服器上的最後修改時間（輪詢比對用）
  let currentCode = ""; // 目前畫面上這張圖的 mermaid 原文（方向切換時讀標頭用）
  let svgEl = null; // 目前渲染出的 SVG

  // ── 墨水模型：一筆一個「墨水單元」，筆畫與它衍生的手勢綁在同一個單元上 ────
  // 白話：以前「筆畫（畫面）」與「手勢（語意）」分開存放，擦掉或復原時很容易
  // 只清了一邊、留下鬼影。現在一個單元一起管：{ id, points, gesture }——
  //   points  = 這一筆的折線點列（純打字產生的標籤沒有筆畫，points 為 null）
  //   gesture = 這一筆判定出的手勢（看不出手勢的塗鴉為 null）
  // 擦除／復原都以「單元」為單位進退，畫面與語意永遠一致。
  // 復原堆疊用 id（流水號）指涉單元，不用物件身分——手勢被換新（例如確認後
  // 改 confidence、附掛文字）也不會讓復原對不到人。
  let inkSeq = 0; // 墨水單元流水號
  let inkItems = []; // 目前有效的墨水單元（依畫入順序）
  let undoStack = []; // 復原堆疊：一個墨水動作（畫一筆／打一段字／擦一次／清空）一筆
  let lastConnectId = null; // 最近一次「連線」所在單元的 id（接著打字＝線的標籤）
  let lastGroupId = null; // 最近一次「圈選」所在單元的 id（接著打字＝組的名字）

  function findItem(id) {
    for (let i = 0; i < inkItems.length; i++) {
      if (inkItems[i].id === id) return inkItems[i];
    }
    return null;
  }

  // 不可變：換掉某單元的手勢時，整個單元複製一份新的，不就地改。
  function setItemGesture(id, gesture) {
    inkItems = inkItems.map(function (it) {
      return it.id === id ? Object.assign({}, it, { gesture: gesture }) : it;
    });
  }

  // 這一輪要送出的手勢＝所有帶手勢的墨水單元，依畫入順序。
  function currentGestures() {
    return inkItems
      .filter(function (it) {
        return it.gesture;
      })
      .map(function (it) {
        return it.gesture;
      });
  }

  function pushUndo(action) {
    undoStack = undoStack.concat([action]);
  }

  // 「最近一次的連線／圈選」直接從現存單元推導（各取畫入順序最後一個）。
  // 擦除或復原之後叫一次，指標就永遠指向還活著的單元，不會指到已擦掉的。
  function recomputeLastIds() {
    lastConnectId = null;
    lastGroupId = null;
    inkItems.forEach(function (it) {
      if (!it.gesture) return;
      if (it.gesture.kind === "connect") lastConnectId = it.id;
      else if (it.gesture.kind === "group") lastGroupId = it.id;
    });
  }

  // 與 rewrite（C-16）的門檻對齊：confidence 低於此值 → 先問、不動手（不變式 13）。
  const CONFIDENCE_THRESHOLD = 0.6;
  // 每 2 秒問一次伺服器「這張圖被外部（例如口述改圖的 CLI）改過了嗎」。
  const POLL_INTERVAL_MS = 2000;
  // 輪詢連續「連線層」失敗達此次數才掛斷線橫幅（單次抖動不誤報）。
  const POLL_FAIL_BANNER_THRESHOLD = 2;

  // ── 斷線偵測與常駐橫幅 ────────────────────────────────────────────────────
  // 白話：fetch 失敗要分兩種，處理方式完全不同——
  //   (1) 連線層失敗：伺服器行程根本不在了（被關掉、當掉），瀏覽器只會丟一個
  //       TypeError（訊息通常是「Failed to fetch」）。這種情況 3 秒就消失的 toast
  //       幫不上忙，改掛一條「常駐橫幅」教使用者回終端機把伺服器重新啟動；
  //       連線恢復（任何一次請求成功）就自動收掉橫幅、補一句「連線恢復」。
  //   (2) 伺服器有回應但內容是錯誤（HTTP 4xx/5xx 或 JSON 裡帶 error）：
  //       伺服器活著、只是這件事辦不成——照舊用 toast 顯示錯誤內容。
  let connLost = false; // 斷線橫幅是否正掛著
  let pollFailStreak = 0; // 輪詢「連線層」連續失敗次數（成功即歸零）

  function isConnectionError(e) {
    // fetch 只有在連不上（DNS／拒連／行程不在）時才以 TypeError reject；
    // HTTP 4xx/5xx 是「正常 resolve」不會走到這裡，所以這個判別不會誤傷。
    // 再比對訊息內容，免得程式其他地方丟的 TypeError 被誤認成斷線：
    // Chromium「Failed to fetch」／Firefox「NetworkError…」／Safari「Load failed」。
    return (
      e instanceof TypeError &&
      /fetch|network|load failed/i.test(e.message || "")
    );
  }

  function noteConnLost() {
    connLost = true;
    connBanner.classList.remove("hidden");
  }

  function noteConnOk() {
    pollFailStreak = 0;
    if (!connLost) return;
    connLost = false;
    connBanner.classList.add("hidden");
    showToast("連線恢復", true);
  }

  if (window.mermaid) {
    window.mermaid.initialize({
      startOnLoad: false,
      theme: "dark",
      // strict（mermaid 預設）：標籤裡的 HTML 會被編碼、click 綁定停用。
      // 圖的文字可能來自手寫／共享卷宗等不可信來源，清洗通道只擋控制字元，
      // 不擋 HTML——這裡不能開 loose，否則等於讓標籤裡的 HTML 在檢視器執行。
      securityLevel: "strict",
      // 長句自動換行：使用者原話常整句入框（中文無空白），明定換行寬度，
      // 免得一個 30 字節點撐出超長的框、破壞整張圖的比例。
      markdownAutoWrap: true,
      flowchart: { useMaxWidth: true, wrappingWidth: 180 },
    });
  }

  // ── 圖清單 ────────────────────────────────────────────────────────────────
  // 圖清單是否已成功載入。若這一步就失敗（例如載入途中伺服器剛好被關），
  // currentFile 會一直是 null、原本的輪詢完全不會發請求——橫幅就永遠收不掉。
  // 所以輪詢也要負責在這種狀態下重試 loadGallery，把畫面救回來。
  let galleryLoaded = false;

  async function loadGallery() {
    try {
      const res = await fetch("/api/diagrams");
      const list = await res.json();
      noteConnOk(); // 伺服器有回應＝連線活著；若斷線橫幅正掛著就收掉
      galleryLoaded = true;
      renderGallery(list);
      if (list.length) selectDiagram(list[0].file);
    } catch (e) {
      galleryLoaded = false;
      galleryList.innerHTML = '<div class="empty">載入圖清單失敗</div>';
      if (isConnectionError(e)) noteConnLost();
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
  // 伺服器回 JSON 信封：{ file, content, mtime }。content 餵給 mermaid，
  // mtime 是這張圖在磁碟上的最後修改時間，輪詢時拿它比對「有沒有被外部改過」。
  async function fetchDiagram(file) {
    const res = await fetch("/api/diagram?file=" + encodeURIComponent(file));
    if (!res.ok) throw new Error("讀取失敗");
    return res.json();
  }

  async function selectDiagram(file) {
    currentFile = file;
    currentMtime = null; // 換圖先歸零，等抓到新資料再定基準
    markActive(file);
    hideConfirm();
    hideToast();
    try {
      const data = await fetchDiagram(file);
      noteConnOk(); // 伺服器有回應＝連線活著；使用者操作成功就即時收掉橫幅
      currentMtime = data.mtime;
      await renderMermaid(data.content);
    } catch (e) {
      if (isConnectionError(e)) noteConnLost();
      diagramEl.innerHTML =
        '<div class="placeholder">這張圖讀取或渲染失敗</div>';
      svgEl = null;
      // 基準歸零：讓 2 秒輪詢知道「這張圖還沒成功畫出來」，下一輪自動重試
      //（否則 mtime 沒再變的話，失敗畫面會永遠卡住，只能手動重整）。
      currentMtime = null;
    }
  }

  // 渲染世代票：每開始一次渲染就換新票；渲染完成時發現票已過期（有更新的
  // 一次渲染接手了，例如輪詢重繪途中使用者切了圖）就作廢，不把舊圖蓋回畫面。
  let renderToken = 0;

  async function renderMermaid(code, opts) {
    const preserveInk = !!(opts && opts.preserveInk);
    const token = ++renderToken;
    // id 用世代票（必唯一）而非 Date.now()：輪詢重繪與切圖若在同一毫秒併發，
    // Date.now() 會給 mermaid 兩個相同的臨時元素 id，可能互相打架。
    const id = "m" + token;
    const out = await window.mermaid.render(id, code);
    if (token !== renderToken) return; // 已有更新的渲染，這次作廢
    currentCode = code; // 記住原文：方向切換要讀 flowchart 標頭現在的方向
    if (!preserveInk) resetInk(); // 預設清墨水；外部改圖的重繪則保留（誠實：見輪詢）
    diagramEl.innerHTML = out.svg;
    svgEl = diagramEl.querySelector("svg");
    // 等一個影格讓瀏覽器完成排版，再量測與鋪畫布（redrawInk 會把保留的筆畫重畫）
    requestAnimationFrame(sizeInkToContent);
  }

  // ── 輪詢：口述改圖（外部 CLI 改了 .mmd）後自動更新，不必手動 F5 ──────────
  let pollBusy = false; // 上一輪還沒問完就先不疊加

  async function pollCurrentDiagram() {
    if (pollBusy || drawing || erasing) return; // 畫到／擦到一半不打斷
    if (!currentFile) {
      // 還沒有任何一張圖被選：唯一要救的是「圖清單那一步就失敗」的狀態
      //（重試成功會自動選第一張圖、收掉斷線橫幅）；清單本來就是空的則不重抓，
      // 免得每 2 秒重建清單按鈕、打斷使用者操作。
      if (!galleryLoaded) {
        pollBusy = true;
        try {
          await loadGallery();
        } finally {
          pollBusy = false;
        }
      }
      return;
    }
    pollBusy = true;
    const fileAtStart = currentFile;
    try {
      const data = await fetchDiagram(fileAtStart);
      noteConnOk(); // 伺服器有回應＝連線活著；若斷線橫幅正掛著就收掉
      if (currentFile !== fileAtStart) return; // 途中使用者切了圖，這輪作廢
      if (currentMtime === null) {
        // 還沒有基準：可能是剛切圖（畫面正常），也可能是上次讀取／渲染失敗
        //（畫面停在失敗提示、svgEl 為 null）。前者只定基準；後者補渲染一次，
        // 把「暫時性失敗」自動修回來，不必等檔案再變或手動重整。
        if (svgEl) {
          currentMtime = data.mtime;
          return;
        }
        await renderMermaid(data.content);
        if (currentFile !== fileAtStart) return;
        currentMtime = data.mtime;
        showToast("圖已重新載入（先前讀取或渲染失敗，已自動重試成功）", true);
        return;
      }
      if (data.mtime === currentMtime) return; // 沒變，什麼都不做
      // 圖真的被外部改了 → 重渲染，且保留使用者尚未送出的墨水與手勢
      //（筆畫是按舊版面畫的，新版面可能移位——所以提示裡講清楚，誠實）。
      await renderMermaid(data.content, { preserveInk: true });
      if (currentFile !== fileAtStart) return; // 渲染途中切了圖，基準交給 selectDiagram
      currentMtime = data.mtime; // 成功畫完才推進基準；失敗則下一輪自動重試
      showToast(
        inkItems.length
          ? "圖已更新（偵測到外部改動）；你尚未送出的塗鴉還在，但版面可能移位，送出前請再確認"
          : "圖已更新（偵測到外部改動）",
        true
      );
    } catch (e) {
      // 抓不到或渲染失敗：本機伺服器可能正在寫檔或重啟。基準（currentMtime）
      // 沒推進，所以下一輪會自動重試；失敗也不會蓋掉畫面上原本的圖。
      // 連線層失敗連續兩輪以上 → 大概不是抖動而是行程真的不在了，掛斷線橫幅。
      if (isConnectionError(e)) {
        pollFailStreak += 1;
        if (pollFailStreak >= POLL_FAIL_BANNER_THRESHOLD) noteConnLost();
      }
    } finally {
      pollBusy = false;
    }
  }

  setInterval(pollCurrentDiagram, POLL_INTERVAL_MS);

  function sizeInkToContent() {
    const wrap = ink.parentElement; // #canvas-wrap
    ink.width = Math.max(wrap.scrollWidth, wrap.clientWidth);
    ink.height = Math.max(wrap.scrollHeight, wrap.clientHeight);
    ink.style.width = ink.width + "px";
    ink.style.height = ink.height + "px";
    redrawInk();
  }

  // ── 工具切換：畫筆 ⇄ 橡皮擦（互斥，一次只拿一種）──────────────────────────
  let tool = "pen"; // "pen"（畫筆，預設）或 "eraser"（橡皮擦）
  // 橡皮擦命中容差（像素）：點下去或劃過的地方，離某筆畫最近距離在這以內就算擦到。
  // 比幾何判定的 TOL(8) 稍寬，擦東西不必瞄得那麼準。
  const ERASE_TOL = 12;

  function setTool(next) {
    if (tool === next) return;
    tool = next;
    const on = next === "eraser";
    btnEraser.classList.toggle("active", on);
    btnEraser.setAttribute("aria-pressed", on ? "true" : "false");
    ink.classList.toggle("erasing", on); // 游標樣式跟著換（見 style.css）
    flashHint(
      on
        ? "橡皮擦模式：點一下或劃過筆畫把它擦掉（Esc 或再按一次退回畫筆）"
        : "已切回畫筆"
    );
  }

  btnEraser.addEventListener("click", function () {
    setTool(tool === "eraser" ? "pen" : "eraser");
  });

  // ── 上層畫布：收筆畫（畫筆）或擦筆畫（橡皮擦）─────────────────────────────
  let drawing = false;
  let curStroke = null;
  let originRect = null;
  let registry = null;
  let erasing = false; // 橡皮擦這一劃還沒放開
  let eraseRemoved = []; // 這一劃擦掉的單元（連同原位置 index，復原時插回原位）
  let lastErasePt = null; // 上一個取樣點（快速移動時補內插，不漏擦）

  function localPoint(ev) {
    return { x: ev.clientX - originRect.left, y: ev.clientY - originRect.top };
  }

  ink.addEventListener("pointerdown", function (ev) {
    if (!svgEl) return;
    hideTextInput();
    ink.setPointerCapture(ev.pointerId);
    originRect = ink.getBoundingClientRect();
    if (tool === "eraser") {
      erasing = true;
      eraseRemoved = [];
      lastErasePt = null;
      eraseAlong(localPoint(ev)); // 點一下（不拖）也算一次擦除
      return;
    }
    registry = window.Geometry.buildRegistry(svgEl, originRect); // 每筆重建，避免捲動漂移
    drawing = true;
    curStroke = [localPoint(ev)];
  });

  ink.addEventListener("pointermove", function (ev) {
    if (erasing) {
      eraseAlong(localPoint(ev));
      return;
    }
    if (!drawing) return;
    const p = localPoint(ev);
    curStroke.push(p);
    drawSegment(curStroke[curStroke.length - 2], p);
  });

  ink.addEventListener("pointerup", function (ev) {
    if (erasing) {
      erasing = false;
      lastErasePt = null;
      if (eraseRemoved.length) {
        // 一次劃過（不管擦掉幾筆）＝一個可復原的動作
        pushUndo({ type: "erase", removed: eraseRemoved });
        recomputeLastIds();
        // 手勢集合變了，伺服器先前問的那句話已經過時 → 把確認列收起來（誠實）
        hideConfirm();
        flashHint("已擦掉 " + eraseRemoved.length + " 筆（Ctrl+Z 可復原）");
      } else {
        flashHint("這裡沒有碰到任何筆畫");
      }
      eraseRemoved = [];
      return;
    }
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
    const g = window.Gestures.classifyStroke(curStroke, registry);
    const item = { id: ++inkSeq, points: curStroke, gesture: g || null };
    inkItems = inkItems.concat([item]);
    pushUndo({ type: "add", id: item.id, what: "一筆畫" });
    if (g) {
      // 記住剛畫的連線／圈選（記單元 id），等一下打的字可以接成標籤或組名
      if (g.kind === "connect") lastConnectId = item.id;
      else if (g.kind === "group") lastGroupId = item.id;
      flashHint(describeGesture(g));
    } else {
      flashHint("這一筆看不出是什麼手勢，先留著也行");
    }
    curStroke = null;
  });

  // ── 橡皮擦：沿著劃過的路徑，把「夠近的筆畫」整筆擦掉 ─────────────────────
  // 白話：擦除是以「整筆」為單位——碰到哪一筆，就把那一筆連同它衍生的手勢、
  // 附掛的文字一起移除（它們本來就綁在同一個墨水單元上）。
  function eraseAt(p) {
    let hit = false;
    for (;;) {
      const idx = inkItems.findIndex(function (it) {
        return (
          it.points &&
          window.Geometry.distPointToPolyline(p, it.points) <= ERASE_TOL
        );
      });
      if (idx < 0) break;
      // 記下「當時位置」再移除：復原時按相反順序插回，整串順序原樣重現
      eraseRemoved = eraseRemoved.concat([{ index: idx, item: inkItems[idx] }]);
      inkItems = inkItems.slice(0, idx).concat(inkItems.slice(idx + 1));
      hit = true;
    }
    if (hit) redrawInk();
  }

  // 滑鼠移得快時事件點會跳格，兩點之間補內插取樣，才不會「劃過卻沒擦到」。
  function eraseAlong(p) {
    if (lastErasePt) {
      const gap = Math.hypot(p.x - lastErasePt.x, p.y - lastErasePt.y);
      const steps = Math.max(1, Math.ceil(gap / ERASE_TOL));
      for (let i = 1; i <= steps; i++) {
        eraseAt({
          x: lastErasePt.x + ((p.x - lastErasePt.x) * i) / steps,
          y: lastErasePt.y + ((p.y - lastErasePt.y) * i) / steps,
        });
      }
    } else {
      eraseAt(p);
    }
    lastErasePt = p;
  }

  // ── Ctrl+Z 復原：一次退一個墨水動作，筆畫與手勢一起退 ─────────────────────
  function undoInk() {
    if (drawing || erasing) return; // 畫到／擦到一半不受理，免得狀態打架
    if (!undoStack.length) {
      flashHint("沒有可復原的墨水動作"); // 空堆疊：無害，只提示
      return;
    }
    const action = undoStack[undoStack.length - 1];
    undoStack = undoStack.slice(0, -1);
    if (action.type === "add") {
      // 撤掉一筆畫（或一段打字）：單元整個移除 → 筆畫、手勢、附掛文字一起消失
      inkItems = inkItems.filter(function (it) {
        return it.id !== action.id;
      });
    } else if (action.type === "attach") {
      // 撤掉「把字附到線／圈上」：手勢換回附掛前的舊版本
      setItemGesture(action.id, action.oldG);
    } else if (action.type === "erase") {
      // 撤掉一次擦除：按「擦掉時的相反順序」插回原位置，整串順序原樣重現
      const restored = inkItems.slice();
      for (let i = action.removed.length - 1; i >= 0; i--) {
        const r = action.removed[i];
        restored.splice(Math.min(r.index, restored.length), 0, r.item);
      }
      inkItems = restored;
    } else if (action.type === "clear") {
      // 撤掉一次清空：整批放回
      inkItems = action.items;
    }
    recomputeLastIds();
    // 手勢集合變了，先前伺服器問的那句話（確認列）可能已過時 → 一併收起（誠實：
    // 需要的話按「整理」會再問一次）。
    hideConfirm();
    redrawInk();
    flashHint(undoMessage(action));
  }

  function undoMessage(action) {
    if (action.type === "add") return "已復原：撤掉剛才的" + (action.what || "一筆");
    if (action.type === "attach") return "已復原：拿掉剛附上的文字";
    if (action.type === "erase")
      return "已復原：把擦掉的 " + action.removed.length + " 筆找回來了";
    if (action.type === "clear") return "已復原：清空前的塗鴉都回來了";
    return "已復原上一步";
  }

  // ── 鍵盤：Ctrl+Z／Cmd+Z 復原、Esc 退回畫筆 ────────────────────────────────
  function isEditableTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toLowerCase();
    return (
      tag === "input" || tag === "textarea" || tag === "select" ||
      !!el.isContentEditable
    );
  }

  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      // Esc＝放下橡皮擦、拿回畫筆（輸入框裡的 Esc 由輸入框自己處理，不搶）
      if (tool === "eraser" && !isEditableTarget(ev.target)) setTool("pen");
      return;
    }
    const key = (ev.key || "").toLowerCase();
    const undoCombo =
      key === "z" && (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey;
    if (!undoCombo) return;
    // 文字輸入框聚焦中：Ctrl+Z 交還瀏覽器（讓使用者復原打字），不劫持
    if (isEditableTarget(ev.target)) return;
    ev.preventDefault();
    undoInk();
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
      // 純打字的標籤也是一個墨水單元（沒有筆畫，points 為 null）——
      // 一次文字輸入＝一個可復原的動作。
      const item = { id: ++inkSeq, points: null, gesture: g };
      inkItems = inkItems.concat([item]);
      pushUndo({ type: "add", id: item.id, what: "一段文字" });
      flashHint(describeGesture(g));
    } else {
      flashHint("這段字沒對到任何框或線，換個位置再寫");
    }
  }

  // 白話：剛畫完一條線就想「幫這條線寫個標籤」、剛圈完一組就想「給這組取名」。
  // 這裡把打的字接到最近一次的連線（錨點壓在線上）或圈選（錨點落在圈內）。
  // 用單元 id 找目標：被擦掉或撤銷的單元自然找不到，不會把字接到鬼影上。
  // 全程不可變：用複製後改寫的新手勢替換掉舊的那一筆；附掛本身也可復原。
  function tryAttachText(anchor, text) {
    const G = window.Geometry;
    const c = findItem(lastConnectId);
    if (
      c && c.gesture && c.gesture.kind === "connect" &&
      c.gesture.text === undefined &&
      c.points &&
      G.distPointToPolyline(anchor, c.points) <= 24
    ) {
      pushUndo({ type: "attach", id: c.id, oldG: c.gesture });
      setItemGesture(c.id, Object.assign({}, c.gesture, { text: text }));
      flashHint("已把「" + text + "」設為這條線的標籤");
      return true;
    }
    const gr = findItem(lastGroupId);
    if (
      gr && gr.gesture && gr.gesture.kind === "group" &&
      gr.gesture.name === undefined &&
      gr.points &&
      G.pointInPolygon(anchor, gr.points)
    ) {
      pushUndo({ type: "attach", id: gr.id, oldG: gr.gesture });
      setItemGesture(gr.id, Object.assign({}, gr.gesture, { name: text }));
      flashHint("已把這一組命名為「" + text + "」");
      return true;
    }
    return false;
  }

  // ── 整理 / format ─────────────────────────────────────────────────────────
  $("btn-format").addEventListener("click", function () {
    submitFormat(false);
  });

  // 清空墨水：先問一次再清（防手滑）；清空本身也是可復原的動作（Ctrl+Z 找得回來）。
  // 注意：系統性的清墨水（整理成功後重繪、切換圖）走 resetInk，那種不可復原——
  // 舊圖的墨水不該在新圖上復活。
  $("btn-clear").addEventListener("click", function () {
    if (!inkItems.length) {
      flashHint("畫布上沒有塗鴉");
      return;
    }
    if (!window.confirm("確定要清空這次畫的所有塗鴉嗎？（清空後仍可用 Ctrl+Z 復原）")) {
      return;
    }
    pushUndo({ type: "clear", items: inkItems });
    inkItems = [];
    recomputeLastIds();
    hideConfirm();
    hideTextInput();
    redrawInk();
    flashHint("塗鴉已清空（Ctrl+Z 可復原）");
  });

  async function submitFormat(forceConfident) {
    if (!currentFile) {
      showToast("先從左邊選一張圖", false);
      return;
    }
    if (!currentGestures().length) {
      showToast("還沒有可整理的手勢——先在圖上畫點什麼", false);
      return;
    }
    if (forceConfident) {
      // 確認列一次只問「一個」手勢（伺服器端 rewrite 也是挑第一個低信心的來問），
      // 所以確認後只把「第一個低信心手勢」視為 1.0——不是全部！否則其他還沒問過的
      // 歧義手勢會被一起放行，違反「歧義先問再動手」（不變式 13）。
      // 不可變：複製後替換該單元的手勢，讓後續重送記得這筆已確認；
      // 若還有別的低信心手勢，伺服器會再回下一句問句，逐一確認。
      const idx = inkItems.findIndex(function (it) {
        return it.gesture && it.gesture.confidence < CONFIDENCE_THRESHOLD;
      });
      if (idx >= 0) {
        setItemGesture(
          inkItems[idx].id,
          Object.assign({}, inkItems[idx].gesture, { confidence: 1.0 })
        );
      }
    }
    try {
      const res = await fetch("/api/format", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: currentFile, gestures: currentGestures() }),
      });
      const data = await res.json();
      noteConnOk(); // 有回應＝連線活著（內容是不是錯誤交給 handleFormatResult 分流）
      await handleFormatResult(data);
    } catch (e) {
      // 連線層失敗（行程不在）→ 常駐橫幅；其他失敗照舊 toast
      if (isConnectionError(e)) noteConnLost();
      else showToast("送出失敗：" + e.message, false);
    }
  }

  async function handleFormatResult(data, okMessage) {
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
      // 伺服器已落盤——重新抓一次而不是直接畫 new_mmd：
      // 這樣 currentMtime 會跟著更新成落盤後的值，2 秒輪詢才不會把
      // 「自己剛整理的結果」誤判成外部改動再重繪一次。
      // selectDiagram → renderMermaid 預設會清空塗鴉（不保存手擺位置，ADR-2）。
      await selectDiagram(currentFile);
      showToast(okMessage || "已整理成乾淨圖", true);
    }
  }

  // ── 語意級版面指令（裁決 C）：主題色票與方向切換 ──────────────────────────
  // 白話：這兩個控制項改的是「設計語意」——整張圖的配色、要橫的還是直的——
  // 不是像素位置。值會寫進 .mmd 文字源（圖首的 %%{init}%% 行與 flowchart 標頭），
  // 可版控、重畫不丟；手擺的像素位置仍然不保存（ADR-2 不動）。
  const themeSelect = $("sel-theme");

  themeSelect.addEventListener("change", function () {
    const value = themeSelect.value;
    themeSelect.value = ""; // 用完歸位，同一個主題才能再選一次
    if (!value) return;
    sendStyle("theme", value, "已換上新的主題配色（已寫進圖的文字源）");
  });

  $("btn-direction").addEventListener("click", function () {
    // 讀目前圖文字的標頭方向：直向（TB/TD/BT）→ 換橫向 LR；其餘 → 換直向 TB
    const m = (currentCode || "").match(/\b(?:flowchart|graph)\s+([A-Za-z]{2})\b/i);
    const dir = m ? m[1].toUpperCase() : "";
    const vertical = dir === "TB" || dir === "TD" || dir === "BT";
    const target = vertical ? "LR" : "TB";
    const label = vertical ? "橫向" : "直向";
    sendStyle("direction", target, "已把整張圖改成" + label + "（已寫進圖的文字源）");
  });

  async function sendStyle(property, value, okMessage) {
    if (!currentFile) {
      showToast("先從左邊選一張圖", false);
      return;
    }
    if (!svgEl) {
      showToast("先等左邊的圖載入好，再調整版面", false);
      return;
    }
    if (currentGestures().length) {
      // 誠實提醒：改版面會重畫並清掉塗鴉，先讓使用者處理沒送出的手勢
      showToast(
        "你還有沒整理的塗鴉——先按「整理」送出，或按「清塗鴉」放掉，再來調版面",
        false
      );
      return;
    }
    try {
      const res = await fetch("/api/format", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: currentFile,
          gestures: [
            { kind: "style", property: property, value: value, confidence: 1.0 },
          ],
        }),
      });
      const data = await res.json();
      noteConnOk(); // 有回應＝連線活著（內容是不是錯誤交給 handleFormatResult 分流）
      await handleFormatResult(data, okMessage);
    } catch (e) {
      // 連線層失敗（行程不在）→ 常駐橫幅；其他失敗照舊 toast
      if (isConnectionError(e)) noteConnLost();
      else showToast("送出失敗：" + e.message, false);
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
    inkItems.forEach(function (it) {
      if (!it.points) return; // 純打字的標籤沒有筆畫
      for (let i = 1; i < it.points.length; i++) {
        drawSegment(it.points[i - 1], it.points[i]);
      }
    });
  }
  // 系統性重置（整理成功後重繪、切換圖）：墨水與復原堆疊一起歸零。
  // 復原堆疊也要清——舊圖的墨水不該在新圖的版面上被 Ctrl+Z 召喚回來。
  function resetInk() {
    inkItems = [];
    undoStack = [];
    lastConnectId = null;
    lastGroupId = null;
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
