/* app.js — 檢視器主流程（把各層串起來）。
 *
 * 流程：載入圖清單 → 選一張 → mermaid 渲染成 SVG（底層）→ 疊透明畫布（上層）
 *   → 使用者畫線／寫字／圈／劃掉 → 幾何判定成手勢 → 按「整理」POST /api/format
 *   → 若回問句就浮出確認列（確認後該手勢 confidence 視為 1.0 重送）
 *   → 成功則用回傳的新圖重畫、清空塗鴉（不保存手擺位置，ADR-2）。
 *
 * 墨水層的反悔工具：畫錯了可以用「橡皮擦」把某一筆擦掉（點或劃過就中），
 * 也可以按 Ctrl+Z（Mac 是 Cmd+Z）一步一步退回、Ctrl+Y（或 Ctrl+Shift+Z）重做
 * ——筆畫、它衍生的手勢、附掛上去的文字，永遠一起進退，不會出現
 * 「畫面清了、手勢還留著」的鬼影。
 *
 * 這一版補上的「跟著外界一起動」的行為：
 *   - 2 秒輪詢除了盯目前這張圖，也順便比對圖清單——對談中新產出的圖、
 *     改名、被移除，檢視器開著就會自己反映，不必手動重整。
 *   - 「整理」飛行中上鎖（避免連按兩次把同一批手勢寫兩遍），輪詢也暫停
 *     （避免把自己剛落盤的結果誤判成外部改動）。
 *   - 視窗縮放後，尚未送出的墨水依 SVG 內容框的縮放平移搬到新位置，
 *     不再跟節點脫鉤。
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
  const btnFormat = $("btn-format");
  const legend = $("legend");

  // ── 狀態 ──────────────────────────────────────────────────────────────────
  let currentFile = null; // 目前這張圖的相對路徑
  let currentName = null; // 目前這張圖的顯示名（頂欄與分頁標題用）
  let currentMtime = null; // 目前這張圖在伺服器上的最後修改時間（輪詢比對用）
  let currentCode = ""; // 目前畫面上這張圖的 mermaid 原文（方向切換時讀標頭用）
  let svgEl = null; // 目前渲染出的 SVG
  let formatInFlight = false; // 一趟「整理」還在路上（改寫＋語法檢查要跑幾秒）

  // ── 墨水模型：一筆一個「墨水單元」，筆畫與它衍生的手勢綁在同一個單元上 ────
  // 白話：以前「筆畫（畫面）」與「手勢（語意）」分開存放，擦掉或復原時很容易
  // 只清了一邊、留下鬼影。現在一個單元一起管：{ id, points, gesture, baseRect }——
  //   points   = 這一筆的折線點列（純打字產生的標籤沒有筆畫，points 為 null）
  //   gesture  = 這一筆判定出的手勢（看不出手勢的塗鴉為 null）
  //   baseRect = 下筆當時 SVG 內容框的位置與大小（版面重排時據此把墨水搬過去）
  // 擦除／復原都以「單元」為單位進退，畫面與語意永遠一致。
  // 復原堆疊用 id（流水號）指涉單元，不用物件身分——手勢被換新（例如確認後
  // 改 confidence、附掛文字）也不會讓復原對不到人。
  let inkSeq = 0; // 墨水單元流水號
  let inkItems = []; // 目前有效的墨水單元（依畫入順序）
  let undoStack = []; // 復原堆疊：一個墨水動作（畫一筆／打一段字／擦一次／清空）一筆
  let redoStack = []; // 重做堆疊：被 Ctrl+Z 退掉的動作暫存在這；任何新動作發生即作廢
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

  // 任何一次「新的」墨水動作（畫、寫字、擦、清空）之後呼叫：
  // 歷史已經分岔，重做堆疊作廢；整理鈕上的待送數字同步。
  function afterInkMutation() {
    redoStack = [];
    updateFormatBadge();
  }

  // 整理鈕鈕面顯示「還有幾個手勢等著送」；沒有就只寫「整理」。
  // 飛行中鈕面是「整理中…」，等收尾的 finally 再覆寫回來。
  function updateFormatBadge() {
    if (formatInFlight) return;
    const n = currentGestures().length;
    btnFormat.textContent = n ? "整理（" + n + "）" : "整理";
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
    // 斷線時確認問句答了也送不出去，而且橫幅會蓋住確認列——先收掉；
    // 連線恢復後再按「整理」，伺服器會重新問（誠實）。
    hideConfirm();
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
  let lastGalleryJson = null; // 上一次渲染的清單內容（JSON 字串；有變才重繪）
  let galleryIndex = {}; // file → 顯示名（頂欄目前圖名、移除提示用）

  async function fetchDiagramList() {
    const res = await fetch("/api/diagrams");
    return res.json();
  }

  async function loadGallery() {
    try {
      const list = await fetchDiagramList();
      noteConnOk(); // 伺服器有回應＝連線活著；若斷線橫幅正掛著就收掉
      galleryLoaded = true;
      lastGalleryJson = JSON.stringify(list);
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
    galleryIndex = {};
    if (!list.length) {
      galleryList.innerHTML = '<div class="empty">卷宗裡還沒有圖</div>';
      return;
    }
    list.forEach(function (item) {
      const btn = document.createElement("button");
      btn.className = "gallery-item";
      btn.dataset.file = item.file;
      const base = item.file.split("/").pop();
      const name = item.name || base;
      galleryIndex[item.file] = name;
      // 檔名永遠顯示成小字：同名圖（同一種圖畫了兩張）靠它區分。
      // 未登記進卷宗清單的圖（孤兒檔）標成唯讀，畫了也存不了，先講清楚。
      let sub = base;
      if (item.registered === false) sub += "・未登記（只能看，不能改）";
      const note = item.approxNote
        ? '<div class="note">（' + escapeHtml(item.approxNote) + "）</div>"
        : "";
      btn.innerHTML =
        '<div class="name">' + escapeHtml(name) + "</div>" +
        '<div class="note">' + escapeHtml(sub) + "</div>" +
        note;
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

  // 輪詢拿到的最新清單與畫面比對：有變才重繪（不會每 2 秒重建按鈕打斷操作）。
  // 一併處理兩種邊界：目前選中的圖被移出卷宗（提示＋換圖）、
  // 原本沒圖現在有了（自動選第一張）。回傳 true 表示這輪已觸發換圖。
  function applyGalleryUpdate(list) {
    const json = JSON.stringify(list);
    if (json === lastGalleryJson) return false;
    lastGalleryJson = json;
    renderGallery(list);
    markActive(currentFile);
    const stillThere = list.some(function (it) {
      return it.file === currentFile;
    });
    if (currentFile && !stillThere) {
      showToast("「" + (currentName || currentFile) + "」已從卷宗中移除", false);
      if (list.length) {
        selectDiagram(list[0].file);
      } else {
        currentFile = null;
        currentMtime = null;
        svgEl = null;
        diagramEl.innerHTML = '<div class="placeholder">卷宗裡還沒有圖</div>';
        resetInk();
        setCurrentDiagram(null);
      }
      return true;
    }
    if (!currentFile && list.length) {
      selectDiagram(list[0].file);
      return true;
    }
    if (currentFile) setCurrentDiagram(currentFile); // 改名要跟著反映在頂欄
    return false;
  }

  // 頂欄與瀏覽器分頁標題都寫上「現在看的是哪張圖」——清單反白在側欄，
  // 視線在畫布上時也要能一眼確認自己改的是哪張（改錯張很難救）。
  function setCurrentDiagram(file) {
    currentName = file ? galleryIndex[file] || file.split("/").pop() : null;
    const el = $("current-diagram");
    if (el) el.textContent = currentName ? "｜" + currentName : "";
    document.title = (currentName ? currentName + " · " : "") + "檢視器 · jarvis";
  }

  // ── 選圖 → 渲染 ──────────────────────────────────────────────────────────
  // 伺服器回 JSON 信封：{ file, content, mtime }。content 餵給 mermaid，
  // mtime 是這張圖在磁碟上的最後修改時間，輪詢時拿它比對「有沒有被外部改過」。
  async function fetchDiagram(file) {
    const res = await fetch("/api/diagram?file=" + encodeURIComponent(file));
    if (!res.ok) {
      const err = new Error("讀取失敗（HTTP " + res.status + "）");
      err.status = res.status;
      throw err;
    }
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
      // 等回應的空檔使用者又點了別張圖：這份回應已過期，直接作廢——
      // 否則「畫面是 A 圖、實際選中並送出的卻是 B 檔」，會改錯檔案。
      if (currentFile !== file) return;
      currentMtime = data.mtime;
      await renderMermaid(data.content);
      if (currentFile !== file) return; // 渲染途中切了圖，同樣作廢
      renderErrorNotified = false;
      missingNotified = false;
      setCurrentDiagram(file);
    } catch (e) {
      if (isConnectionError(e)) noteConnLost();
      if (currentFile !== file) return; // 過期的失敗也不要蓋掉新選的圖
      diagramEl.innerHTML =
        '<div class="placeholder">' + selectFailureText(e) + "</div>";
      svgEl = null;
      // 基準歸零：讓 2 秒輪詢知道「這張圖還沒成功畫出來」，下一輪自動重試
      //（否則 mtime 沒再變的話，失敗畫面會永遠卡住，只能手動重整）。
      currentMtime = null;
    }
  }

  // 把「檔案不見了」「內容有語法錯誤」「其他失敗」分開講，別混成同一句。
  function selectFailureText(e) {
    if (e && e.status === 404) return "這張圖已不在卷宗裡（可能被移除了）";
    if (e && e.renderError) return "這張圖的內容有語法錯誤，檔案修好後會自動重畫";
    return "這張圖讀取或渲染失敗";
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
    let out;
    try {
      out = await window.mermaid.render(id, code);
    } catch (e) {
      // mermaid 渲染失敗會在 body 尾端留一個可見的「Syntax error」錯誤圖殘骸
      //（元素 id 是 d＋渲染 id）；不清掉的話輪詢每 2 秒重試就多長一個，無上限。
      const debris = document.getElementById("d" + id);
      if (debris) debris.remove();
      const err = e instanceof Error ? e : new Error(String(e));
      err.renderError = true; // 讓呼叫端把「語法錯誤」與「讀不到檔」分開處理
      throw err;
    }
    if (token !== renderToken) return; // 已有更新的渲染，這次作廢
    currentCode = code; // 記住原文：方向切換要讀 flowchart 標頭現在的方向
    if (!preserveInk) resetInk(); // 預設清墨水；外部改圖的重繪則保留（誠實：見輪詢）
    diagramEl.innerHTML = out.svg;
    svgEl = diagramEl.querySelector("svg");
    syncThemeSelect(code); // 主題下拉跟著顯示這張圖現在的主題
    rebuildNodeLabels(); // 提示訊息要用圖上的顯示文字，不是內部 id
    // 等一個影格讓瀏覽器完成排版，再量測與鋪畫布（redrawInk 會把保留的筆畫重畫）
    requestAnimationFrame(sizeInkToContent);
  }

  // ── 節點顯示文字對照：提示訊息給人看，就要講人看得懂的名字 ────────────────
  // 圖上的框寫的是「通知服務」，內部 id 卻是 Notify——提示若說「連線：Notify → Data」
  // 使用者會愣住（這兩個詞畫面上從沒出現過）。這裡從 SVG 把 id→顯示文字記下來。
  let nodeLabels = {};

  function rebuildNodeLabels() {
    nodeLabels = {};
    if (!svgEl || !window.Geometry) return;
    const reg = window.Geometry.buildRegistry(svgEl, { left: 0, top: 0 });
    reg.nodes.forEach(function (n) {
      if (n.label) nodeLabels[n.id] = n.label;
    });
  }

  function labelOf(id) {
    const t = nodeLabels[id];
    if (!t) return id;
    return t.length > 12 ? t.slice(0, 12) + "…" : t;
  }

  function describeTarget(target) {
    if (String(target).indexOf("edge:") === 0) {
      const pair = String(target).slice(5).split("->");
      return "「" + labelOf(pair[0]) + " → " + labelOf(pair[1]) + "」這條線";
    }
    return "「" + labelOf(target) + "」";
  }

  // ── 輪詢：外部改動（新圖、改名、口述改圖）自動更新，不必手動 F5 ──────────
  let pollBusy = false; // 上一輪還沒問完就先不疊加
  let renderErrorNotified = false; // 外部改動帶壞語法：只提醒一次，別每 2 秒轟炸
  let missingNotified = false; // 選中的圖檔案不見了：也只提醒一次（檔案回來即歸零）

  async function pollCurrentDiagram() {
    // 畫到／擦到一半不打斷；整理飛行中也先不輪詢——否則伺服器剛落盤、
    // 回應還沒到手，輪詢會把「自己剛整理的結果」誤判成外部改動。
    if (pollBusy || drawing || erasing || formatInFlight) return;
    pollBusy = true;
    try {
      if (!galleryLoaded) {
        // 圖清單那一步就失敗的自救（重試成功會自動選第一張圖、收掉斷線橫幅）
        await loadGallery();
        return;
      }
      // ① 圖清單：看一眼有沒有新圖／改名／被移除（有變才重繪，不打斷操作）
      try {
        const list = await fetchDiagramList();
        noteConnOk();
        if (applyGalleryUpdate(list)) return; // 這輪已觸發換圖，下輪再盯內容
      } catch (e) {
        if (isConnectionError(e)) {
          pollFailStreak += 1;
          if (pollFailStreak >= POLL_FAIL_BANNER_THRESHOLD) noteConnLost();
        }
        return; // 清單都拿不到，這輪到此為止
      }
      if (!currentFile) return;
      // ② 目前這張圖：被外部改過（mtime 變了）就重繪
      const fileAtStart = currentFile;
      const data = await fetchDiagram(fileAtStart);
      noteConnOk();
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
        renderErrorNotified = false;
        missingNotified = false;
        showToast("圖已重新載入（先前讀取或渲染失敗，已自動重試成功）", true);
        return;
      }
      if (data.mtime === currentMtime) return; // 沒變，什麼都不做
      // 圖真的被外部改了 → 重渲染，且保留使用者尚未送出的墨水與手勢
      //（筆畫是按舊版面畫的，重排後會盡力搬到對應位置——提示裡講清楚，誠實）。
      await renderMermaid(data.content, { preserveInk: true });
      if (currentFile !== fileAtStart) return; // 渲染途中切了圖，基準交給 selectDiagram
      currentMtime = data.mtime; // 成功畫完才推進基準；失敗則下一輪自動重試
      renderErrorNotified = false;
      missingNotified = false;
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
      } else if (e && e.renderError) {
        // 外部寫進來的內容有語法錯誤：畫面維持上一版，提醒一次就好
        //（同一句話每 2 秒轟炸只會讓人煩；檔案修好下一輪會自動更新並歸零）。
        if (!renderErrorNotified) {
          renderErrorNotified = true;
          showToast(
            "偵測到外部改動，但新內容有語法錯誤——畫面維持上一版，檔案修好會自動更新",
            false
          );
        }
      } else if (e && e.status === 404) {
        // 檔案被外部移除。注意：已登記（manifest 有列）的圖就算檔案沒了，
        // 圖清單的聯集邏輯仍會列出它——清單比對偵測不到，得在這裡自己講。
        // 只提醒一次；檔案放回來（上面的「無基準補渲染」路徑）就自動復原。
        if (!missingNotified) {
          missingNotified = true;
          showToast(
            "「" + (currentName || currentFile) + "」的檔案不見了——可能被外部移除；檔案回來會自動重畫",
            false
          );
          diagramEl.innerHTML =
            '<div class="placeholder">這張圖的檔案已被移除（檔案回來會自動重畫）</div>';
          svgEl = null;
          currentMtime = null; // 讓後續輪詢持續重試，檔案一回來就重畫
        }
      }
    } finally {
      pollBusy = false;
    }
  }

  setInterval(pollCurrentDiagram, POLL_INTERVAL_MS);

  // ── 畫布尺寸與墨水搬家 ────────────────────────────────────────────────────
  function sizeInkToContent() {
    const wrap = ink.parentElement; // #canvas-wrap
    // 量「圖的內容層」（#diagram）而不是 wrap 的捲動範圍：舊畫布自己就是
    // wrap 捲動溢出的來源，量 wrap 會把舊尺寸抄回來——畫布只會變大不會縮回
    //（棘輪效應），視窗縮窄後留下一條捲進去全是空白的幽靈捲動區。
    ink.width = Math.max(diagramEl.scrollWidth, wrap.clientWidth);
    ink.height = Math.max(diagramEl.scrollHeight, wrap.clientHeight);
    ink.style.width = ink.width + "px";
    ink.style.height = ink.height + "px";
    remapInkToLayout();
    redrawInk();
  }

  // 目前 SVG 內容框在畫布本地座標裡的位置與大小（墨水搬家的基準）。
  function svgLocalRect() {
    if (!svgEl) return null;
    const s = svgEl.getBoundingClientRect();
    const o = ink.getBoundingClientRect();
    return { x: s.left - o.left, y: s.top - o.top, w: s.width, h: s.height };
  }

  // 版面重排（視窗縮放、外部改圖重繪）後，把尚未送出的墨水依「SVG 內容框
  // 的縮放＋平移」搬到新位置：同一張圖重排只差縮放與置中，這個映射是精確的；
  // 內容真的變了（外部改圖）則是誠實的近似（輪詢的提示有講）。
  // 不搬的話：視窗一縮，墨水就跟節點脫鉤，甚至整筆停在視窗外的捲動區——
  // 畫面看起來乾淨，看不見的手勢卻還在，還會擋住主題／方向切換，很嚇人。
  function remapInkToLayout() {
    const now = svgLocalRect();
    if (!now || !now.w || !now.h) return;
    inkItems = inkItems.map(function (it) {
      if (!it.points || !it.baseRect || !it.baseRect.w || !it.baseRect.h) return it;
      const b = it.baseRect;
      if (b.x === now.x && b.y === now.y && b.w === now.w && b.h === now.h) {
        return it;
      }
      const pts = it.points.map(function (p) {
        return {
          x: now.x + ((p.x - b.x) * now.w) / b.w,
          y: now.y + ((p.y - b.y) * now.h) / b.h,
        };
      });
      return Object.assign({}, it, { points: pts, baseRect: now });
    });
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
    // 整理飛行中不收新筆畫：成功後畫面會重繪並清空墨水，這時畫的東西
    // 會無聲消失（畫了卻沒送出、也沒提示）——先擋下、講清楚。
    if (formatInFlight) {
      flashHint("整理中——等這一趟完成再畫下一筆");
      return;
    }
    originRect = ink.getBoundingClientRect();
    // 輸入框還開著、也打了字：先安置那段字，不悄悄丟掉。
    // 對到目標就照常送出、接著開始畫；沒對到就把輸入框搬到這次點的位置，
    // 讓使用者換個地方再按 Enter（這一下只用來搬家，不開始畫）。
    if (!textInput.classList.contains("hidden")) {
      if (textInput.value.trim()) {
        if (commitText() === "miss") {
          openTextInput(ev.clientX, ev.clientY, true);
          flashHint("字還留著——在這裡按 Enter 再送一次，或按 Esc 放棄");
          return;
        }
      } else {
        hideTextInput();
      }
    }
    ink.setPointerCapture(ev.pointerId);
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
        afterInkMutation();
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
    const res = window.Gestures.classifyStrokeDetailed
      ? window.Gestures.classifyStrokeDetailed(curStroke, registry)
      : { gesture: window.Gestures.classifyStroke(curStroke, registry), reason: null };
    const g = res.gesture;
    const item = {
      id: ++inkSeq,
      points: curStroke,
      gesture: g || null,
      baseRect: svgLocalRect(),
    };
    inkItems = inkItems.concat([item]);
    pushUndo({ type: "add", id: item.id, what: "一筆畫" });
    // 手勢集合變了：先前伺服器問的確認句是針對舊集合問的，收起來（誠實）。
    hideConfirm();
    afterInkMutation();
    if (g) {
      // 記住剛畫的連線／圈選（記單元 id），等一下打的字可以接成標籤或組名
      if (g.kind === "connect") lastConnectId = item.id;
      else if (g.kind === "group") lastGroupId = item.id;
      flashHint(describeGesture(g));
    } else {
      flashHint(unrecognizedHint(res.reason));
    }
    curStroke = null;
  });

  // 看不出手勢時，能講出原因就講原因（差在哪、下一步怎麼做），不要一句話打發。
  function unrecognizedHint(reason) {
    if (reason === "group-empty") {
      return "圈起來的範圍裡沒有任何框——把要成組的框整個圈進去再試一次";
    }
    if (reason === "self-connect") {
      return "起點和終點是同一個框——想改這個框的字，直接點框打字就行";
    }
    return "這一筆看不出是什麼手勢（整理時不會送出，會一併清掉）";
  }

  // 筆畫／擦拭中途被系統打斷（觸控被瀏覽器手勢接管、視窗失焦等）：
  // pointerup 永遠不會來。不歸位的話 drawing 旗標會把 2 秒輪詢永久卡住，
  // 半截筆畫也擦不掉（它還不在 inkItems 裡，橡皮擦與 Ctrl+Z 都碰不到）。
  function abortStroke() {
    if (erasing) {
      erasing = false;
      lastErasePt = null;
      if (eraseRemoved.length) {
        // 已經擦掉的照樣記成一次可復原的動作，別讓它們無聲蒸發
        pushUndo({ type: "erase", removed: eraseRemoved });
        recomputeLastIds();
        hideConfirm();
        afterInkMutation();
      }
      eraseRemoved = [];
    }
    if (drawing) {
      drawing = false;
      curStroke = null;
      redrawInk(); // 把未成形的半截筆畫從畫布上清掉
    }
  }

  ink.addEventListener("pointercancel", abortStroke);
  // 正常 pointerup 之後也會收到 lostpointercapture，但那時旗標都已歸位，無事發生。
  ink.addEventListener("lostpointercapture", abortStroke);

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

  // ── Ctrl+Z 復原／Ctrl+Y 重做：一次進退一個墨水動作，筆畫與手勢一起動 ──────
  function undoInk() {
    if (drawing || erasing) return; // 畫到／擦到一半不受理，免得狀態打架
    if (!undoStack.length) {
      flashHint("沒有可復原的墨水動作"); // 空堆疊：無害，只提示
      return;
    }
    const action = undoStack[undoStack.length - 1];
    undoStack = undoStack.slice(0, -1);
    // 在動手改 inkItems 之前，先把「重做需要的資料」補齊存進重做堆疊
    //（例如撤掉一筆畫，重做時要把整個單元原封放回來）。
    redoStack = redoStack.concat([enrichForRedo(action)]);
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
    remapInkToLayout(); // 找回來的筆畫若是舊版面畫的，先搬到現在的版面再畫
    redrawInk();
    updateFormatBadge();
    flashHint(undoMessage(action));
  }

  // 把一筆復原動作補上「重做時需要的資料」再進重做堆疊。
  function enrichForRedo(action) {
    if (action.type === "add") {
      return { type: "add", item: findItem(action.id), what: action.what };
    }
    if (action.type === "attach") {
      const it = findItem(action.id);
      return {
        type: "attach",
        id: action.id,
        oldG: action.oldG,
        newG: it ? it.gesture : null,
      };
    }
    return action; // erase／clear 自帶重放所需的資料
  }

  function redoInk() {
    if (drawing || erasing) return;
    if (!redoStack.length) {
      flashHint("沒有可重做的動作");
      return;
    }
    const action = redoStack[redoStack.length - 1];
    redoStack = redoStack.slice(0, -1);
    if (action.type === "add") {
      if (action.item) {
        inkItems = inkItems.concat([action.item]);
        pushUndo({ type: "add", id: action.item.id, what: action.what });
      }
    } else if (action.type === "attach") {
      pushUndo({ type: "attach", id: action.id, oldG: action.oldG });
      setItemGesture(action.id, action.newG);
    } else if (action.type === "erase") {
      const ids = action.removed.map(function (r) {
        return r.item.id;
      });
      inkItems = inkItems.filter(function (it) {
        return ids.indexOf(it.id) < 0;
      });
      pushUndo(action);
    } else if (action.type === "clear") {
      inkItems = [];
      pushUndo(action);
    }
    recomputeLastIds();
    hideConfirm();
    remapInkToLayout();
    redrawInk();
    updateFormatBadge();
    flashHint("已重做：" + undoMessage(action).replace("已復原：", ""));
  }

  function undoMessage(action) {
    if (action.type === "add") return "已復原：撤掉剛才的" + (action.what || "一筆");
    if (action.type === "attach") return "已復原：拿掉剛附上的文字";
    if (action.type === "erase")
      return "已復原：把擦掉的 " + action.removed.length + " 筆找回來了";
    if (action.type === "clear") return "已復原：清空前的塗鴉都回來了";
    return "已復原上一步";
  }

  // ── 鍵盤：Ctrl+Z 復原、Ctrl+Y／Ctrl+Shift+Z 重做、Esc 收面板或退回畫筆 ────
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
      // 輸入框裡的 Esc 由輸入框自己處理，不搶
      if (isEditableTarget(ev.target)) return;
      // 先收手勢說明面板，再來才是放下橡皮擦
      if (legend && !legend.classList.contains("hidden")) {
        legend.classList.add("hidden");
        return;
      }
      if (tool === "eraser") setTool("pen");
      return;
    }
    const key = (ev.key || "").toLowerCase();
    const mod = ev.ctrlKey || ev.metaKey;
    const undoCombo = key === "z" && mod && !ev.shiftKey && !ev.altKey;
    const redoCombo =
      (key === "y" && mod && !ev.altKey) ||
      (key === "z" && mod && ev.shiftKey && !ev.altKey);
    if (!undoCombo && !redoCombo) return;
    // 文字輸入框聚焦中：交還瀏覽器（讓使用者復原／重做打字），不劫持
    if (isEditableTarget(ev.target)) return;
    ev.preventDefault();
    if (undoCombo) undoInk();
    else redoInk();
  });

  // ── 寫字：點一下出輸入框 ──────────────────────────────────────────────────
  function openTextInput(clientX, clientY, keepValue) {
    if (!originRect) originRect = ink.getBoundingClientRect();
    const lx = clientX - originRect.left;
    const ly = clientY - originRect.top;
    if (!keepValue) textInput.value = "";
    // 語意錨點＝使用者點的位置（字要接到哪個框／線由它決定，
    // 不受下面「框位往回收」的視覺調整影響）。
    textInput.dataset.anchorX = lx;
    textInput.dataset.anchorY = ly;
    textInput.classList.remove("hidden");
    clampTextInput(lx, ly);
    setTimeout(function () {
      // preventScroll：靠邊點擊時瀏覽器會為了聚焦自動捲動容器，
      // 整張圖突然在游標下面滑走——不准它捲，位置交給 clampTextInput 保證。
      textInput.focus({ preventScroll: true });
    }, 0);
  }

  // 輸入框整個開在可視範圍內：靠視窗右緣／下緣點擊時往回收，不然只露出一角。
  function clampTextInput(lx, ly) {
    const wrap = ink.parentElement; // #canvas-wrap（可捲動的可視窗口）
    const w = textInput.offsetWidth || 150;
    const h = textInput.offsetHeight || 30;
    const minLeft = wrap.scrollLeft + 4;
    const minTop = wrap.scrollTop + 4;
    const maxLeft = wrap.scrollLeft + wrap.clientWidth - w - 8;
    const maxTop = wrap.scrollTop + wrap.clientHeight - h - 8;
    textInput.style.left = Math.max(minLeft, Math.min(lx, maxLeft)) + "px";
    textInput.style.top = Math.max(minTop, Math.min(ly, maxTop)) + "px";
  }

  function hideTextInput() {
    textInput.classList.add("hidden");
  }

  textInput.addEventListener("keydown", function (ev) {
    // 中文輸入法組字中按的 Enter／Esc 是「選字」不是「送出」——放行給輸入法。
    // 不擋的話，半成品注音會被直接寫成標籤（keyCode 229 涵蓋 Windows 上
    // 以 key="Process" 送達的輸入法變體）。
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === "Enter") {
      if (commitText() === "miss") {
        flashHint(
          "這段字沒對到任何框或線——字還在輸入框裡，點別的位置把它搬過去，或按 Esc 放棄"
        );
      }
    } else if (ev.key === "Escape") {
      hideTextInput();
    }
  });

  // 把輸入框的字送出去。回傳三種結果，呼叫端據此決定下一步：
  //   "empty" ＝ 沒有字（安靜收框）；"ok" ＝ 已接成標籤／組名／寫字手勢；
  //   "miss"  ＝ 沒對到任何目標——字與輸入框都保留，不悄悄丟掉使用者打的東西。
  function commitText() {
    // 整理飛行中送出的字會在成功重繪時被無聲清掉——先留在輸入框裡，講清楚。
    if (formatInFlight) {
      flashHint("整理中——等這一趟完成再送出這段字");
      return "miss";
    }
    const text = textInput.value.trim();
    if (!text || !svgEl) {
      hideTextInput();
      return "empty";
    }
    const anchor = {
      x: parseFloat(textInput.dataset.anchorX),
      y: parseFloat(textInput.dataset.anchorY),
    };
    // 先看看這段字是不是要當「剛畫的連線的標籤」或「剛圈的組的名字」
    if (tryAttachText(anchor, text)) {
      // 手勢內容變了（多了標籤／組名），先前的確認問句已過時（誠實原則，
      // 與畫新筆畫、擦除、復原的處理一致）。
      hideConfirm();
      hideTextInput();
      afterInkMutation();
      return "ok";
    }
    const reg = window.Geometry.buildRegistry(svgEl, ink.getBoundingClientRect());
    const g = window.Gestures.classifyLabel(anchor, text, reg);
    if (g) {
      // 純打字的標籤也是一個墨水單元（沒有筆畫，points 為 null）——
      // 一次文字輸入＝一個可復原的動作。
      const item = { id: ++inkSeq, points: null, gesture: g, baseRect: svgLocalRect() };
      inkItems = inkItems.concat([item]);
      pushUndo({ type: "add", id: item.id, what: "一段文字" });
      hideConfirm();
      afterInkMutation();
      hideTextInput();
      flashHint(describeGesture(g));
      return "ok";
    }
    return "miss";
  }

  // 白話：剛畫完一條線就想「幫這條線寫個標籤」、剛圈完一組就想「給這組取名」。
  // 這裡把打的字接到最近一次的連線（錨點壓在線上）或圈選（錨點落在圈內）。
  // 用單元 id 找目標：被擦掉或撤銷的單元自然找不到，不會把字接到鬼影上。
  // 全程不可變：用複製後改寫的新手勢替換掉舊的那一筆；附掛本身也可復原。
  function tryAttachText(anchor, text) {
    const G = window.Geometry;
    // 點在某個框「裡面」＝使用者的對象是那個框（想幫框寫字），不是剛畫的線／圈
    // ——讓後面的 classifyLabel 走節點路徑，別把字搶去當線的標籤。
    if (svgEl) {
      const reg = G.buildRegistry(svgEl, ink.getBoundingClientRect());
      const nn = G.nearestNode(anchor, reg.nodes);
      if (nn.node && nn.dist === 0) return false;
    }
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
  btnFormat.addEventListener("click", function () {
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
    afterInkMutation();
    redrawInk();
    flashHint("塗鴉已清空（Ctrl+Z 可復原）");
  });

  async function submitFormat(forceConfident) {
    if (formatInFlight) return; // 上一趟整理還在路上：一次只跑一趟，避免重複落盤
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
    formatInFlight = true;
    btnFormat.disabled = true;
    btnFormat.textContent = "整理中…";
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
    } finally {
      formatInFlight = false;
      btnFormat.disabled = false;
      updateFormatBadge();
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
      // 「看不出手勢」的塗鴉不會送出，重繪時會一併清掉——數一下、講清楚，
      // 別讓塗鴉無聲消失。
      const dropped = inkItems.filter(function (it) {
        return !it.gesture;
      }).length;
      // 伺服器已落盤——重新抓一次而不是直接畫 new_mmd：
      // 這樣 currentMtime 會跟著更新成落盤後的值，2 秒輪詢才不會把
      // 「自己剛整理的結果」誤判成外部改動再重繪一次。
      // selectDiagram → renderMermaid 預設會清空塗鴉（不保存手擺位置，ADR-2）。
      await selectDiagram(currentFile);
      showToast(
        (okMessage || "已整理成乾淨圖") +
          (dropped ? "（另有 " + dropped + " 筆看不出手勢的塗鴉一併清掉了）" : ""),
        true
      );
    }
  }

  // ── 語意級版面指令（裁決 C）：主題色票與方向切換 ──────────────────────────
  // 白話：這兩個控制項改的是「設計語意」——整張圖的配色、要橫的還是直的——
  // 不是像素位置。值會寫進 .mmd 文字源（圖首的 %%{init}%% 行與 flowchart 標頭），
  // 可版控、重畫不丟；手擺的像素位置仍然不保存（ADR-2 不動）。
  const themeSelect = $("sel-theme");

  // 各主題的節點主色（與 rewrite.py 的 _THEMES 色票對齊）：
  // 用它從圖首的 init 行「反推」這張圖目前的主題，讓下拉顯示現況。
  const THEME_BY_PRIMARY = {
    "#dbe4ee": "calm",
    "#fdebd0": "warm",
    "#e8e8e8": "mono",
  };

  function themeFromCode(code) {
    const first = (code || "").split("\n")[0].trim();
    const m = first.match(/^%%\{\s*init\s*:\s*(\{.*\})\s*\}%%$/);
    if (!m) return ""; // 沒有 init 行＝沒設過主題 → 顯示占位
    try {
      const data = JSON.parse(m[1]);
      const primary =
        data.themeVariables && data.themeVariables.primaryColor
          ? String(data.themeVariables.primaryColor).toLowerCase()
          : null;
      if (primary && THEME_BY_PRIMARY[primary]) return THEME_BY_PRIMARY[primary];
      if (data.theme === "default") return "default";
    } catch (e) {
      /* 看不懂的 init 行（手寫設定）：不亂猜，顯示占位（誠實留白） */
    }
    return "";
  }

  // 下拉顯示這張圖「現在」的主題。選同一個主題不會再觸發 change——
  // 重套一次本來就是冪等，無妨。
  function syncThemeSelect(code) {
    themeSelect.value = themeFromCode(code);
  }

  themeSelect.addEventListener("change", function () {
    const value = themeSelect.value;
    // 先退回占位：送出失敗時下拉不會停在「還沒生效的主題」上騙人；
    // 成功後重繪會經 syncThemeSelect 把實際主題標回來。
    themeSelect.value = "";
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
    if (formatInFlight) {
      // 上一個改動（整理或版面）還在跑：文案別叫人「先按整理」——他可能剛按過
      showToast("上一個改動還在處理中——等它完成再調整版面", false);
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
    formatInFlight = true;
    btnFormat.disabled = true;
    btnFormat.textContent = "整理中…";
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
    } finally {
      formatInFlight = false;
      btnFormat.disabled = false;
      updateFormatBadge();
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
    submitFormat(true); // 確認後把「第一個低信心手勢」視為 1.0 重送
  });
  $("confirm-no").addEventListener("click", hideConfirm);

  // ── 手勢說明（第一次用的人靠這面板學會四種畫法；Esc 或再按一次收起）───────
  $("btn-help").addEventListener("click", function () {
    legend.classList.toggle("hidden");
  });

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
  // 系統性重置（整理成功後重繪、切換圖）：墨水與復原／重做堆疊一起歸零。
  // 堆疊也要清——舊圖的墨水不該在新圖的版面上被 Ctrl+Z／Ctrl+Y 召喚回來。
  // 進行中的筆畫／擦拭狀態也一併歸零：萬一重繪發生在拖曳中途（極罕見，
  // 例如第二隻手指），之後的 pointerup 才不會把「重置前擦掉的舊單元」
  // 推進復原堆疊——那正是本檔開頭說要杜絕的鬼影。
  function resetInk() {
    inkItems = [];
    undoStack = [];
    redoStack = [];
    lastConnectId = null;
    lastGroupId = null;
    drawing = false;
    erasing = false;
    curStroke = null;
    lastErasePt = null;
    eraseRemoved = [];
    if (ctx) ctx.clearRect(0, 0, ink.width, ink.height);
    hideTextInput();
    updateFormatBadge();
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
    if (g.kind === "connect")
      return "連線：" + labelOf(g.from) + " → " + labelOf(g.to) + confTag(g);
    if (g.kind === "group") return "圈選 " + g.members.length + " 個框" + confTag(g);
    if (g.kind === "delete") return "劃掉：" + describeTarget(g.target) + confTag(g);
    if (g.kind === "label") return "寫字到 " + describeTarget(g.target) + confTag(g);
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

  // 斷線橫幅的重啟指令：伺服器會把 __RESTART_CMD__ 換成「真正的啟動指令」
  // （含實際腳本與卷宗路徑、埠號）。萬一沒換到（例如搭到舊版伺服器），
  // 退回通用寫法，至少不讓使用者看到一串底線占位符。
  (function initRestartCmd() {
    const rc = $("restart-cmd");
    if (rc && rc.textContent.indexOf("__RESTART_CMD__") >= 0) {
      rc.textContent =
        "python .claude/skills/jarvis/scripts/viewer_server.py --dossier <你的卷宗資料夾>";
    }
  })();

  loadGallery();
})();
