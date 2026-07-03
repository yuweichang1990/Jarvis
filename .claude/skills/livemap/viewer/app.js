/* 系統設計圖庫 v0.5 —— 不再自創地圖；改成「軟體工程標準圖」的圖庫。
   左側列出標準圖（C4、循序、依賴、ER、狀態機、資料流、部署、Impact Map、User Journey、Use Case…），
   點一張就渲染一張乾淨的 Mermaid。能從程式碼直接生的由 gen_diagrams.py 產，需語意判讀的由 Claude 產。 */
(() => {
  const CATS = [
    { id: 'intent', name: '意圖（為什麼・誰用）', hint: 'Business Goal → User Intent → Scenario' },
    { id: 'architecture', name: '架構（組成・流程）', hint: 'C4 / 循序 / 依賴' },
    { id: 'data', name: '資料與部署', hint: 'ER / 狀態機 / 資料流 / 部署' },
  ];
  let DIAGRAMS = [], current = null, panzoom = null, renderSeq = 0, indexSig = '';
  const $ = (s) => document.querySelector(s);

  mermaid.initialize({ startOnLoad: false, securityLevel: 'loose', theme: 'base',
    themeVariables: { darkMode: true, background: '#0d1117', primaryColor: '#161b26',
      primaryTextColor: '#e6edf3', primaryBorderColor: '#2a3342', lineColor: '#6b7688',
      secondaryColor: '#11233a', tertiaryColor: '#10231a',
      fontSize: '16px', fontFamily: 'Segoe UI, Microsoft JhengHei, system-ui, sans-serif' },
    flowchart: { htmlLabels: true, curve: 'basis', nodeSpacing: 50, rankSpacing: 65, padding: 12, useMaxWidth: false },
    sequence: { useMaxWidth: false, wrap: true }, er: { useMaxWidth: false }, journey: { useMaxWidth: false } });

  async function boot() {
    await loadMeta();
    await refreshIndex(true);
    wireUI();
    setInterval(() => refreshIndex(false), 3000);
  }

  async function loadMeta() {
    let name = 'project', files = '?', summary = '';
    try { const a = await fetchJSON('data/architecture.json?t=' + Date.now()); name = a.project || name; summary = a.summary || ''; } catch (_) {}
    try { const m = await fetchJSON('data/map.json'); name = m.project.name || name; files = m.project.fileCount; } catch (_) {}
    $('#projmeta').innerHTML = `<b>${name}</b> · ${files} 檔${summary ? '　—　' + summary : ''}`;
    document.title = `圖庫 · ${name}`;
  }

  async function refreshIndex(first) {
    let idx = null;
    try { idx = await fetchJSON('data/diagrams/index.json?t=' + Date.now()); } catch (_) {}
    const list = (idx && idx.diagrams) || [];
    const sig = list.map((d) => d.id + (d.pending ? '!' : '')).join(',');
    if (sig === indexSig && !first) return;
    indexSig = sig; DIAGRAMS = list;
    renderGallery();
    if (first || !current) { const def = list.find((d) => !d.pending && d.type === 'c4-container') || list.find((d) => !d.pending); if (def) selectDiagram(def.id); }
    else if (current && !list.some((d) => d.id === current)) { const any = list.find((d) => !d.pending); if (any) selectDiagram(any.id); }
  }

  function renderGallery() {
    const host = $('#gallery-list'); host.innerHTML = '';
    if (!DIAGRAMS.length) { host.innerHTML = '<div class="gallery-foot">尚無圖。請用 /livemap 產生，或執行 gen_diagrams.py。</div>'; return; }
    for (const cat of CATS) {
      const items = DIAGRAMS.filter((d) => d.category === cat.id);
      if (!items.length) continue;
      const h = document.createElement('div'); h.className = 'gal-cat';
      h.innerHTML = `${cat.name}<span class="hint">${cat.hint}</span>`; host.appendChild(h);
      for (const d of items) {
        const el = document.createElement('div'); el.className = 'gal-item' + (d.id === current ? ' active' : '');
        el.innerHTML = `${d.title}<span class="tag">${typeLabel(d.type)}</span>` + (d.pending ? ' <span class="pending">產生中…</span>' : '');
        if (!d.pending) el.addEventListener('click', () => selectDiagram(d.id));
        else el.style.opacity = '.55';
        host.appendChild(el);
      }
    }
  }
  function typeLabel(t) {
    return { 'c4-container': 'C4 容器', 'c4-component': 'C4 元件', 'sequence': '循序', 'dependency': '依賴',
      'er': 'ER', 'state': '狀態機', 'dataflow': '資料流', 'deployment': '部署',
      'impact-map': 'Impact', 'user-journey': 'Journey', 'use-case': 'UseCase' }[t] || t;
  }

  async function selectDiagram(id) {
    current = id;
    document.querySelectorAll('.gal-item').forEach((e) => e.classList.remove('active'));
    renderGallery();
    const d = DIAGRAMS.find((x) => x.id === id); if (!d) return;
    $('#diagram-title').textContent = d.title;
    let code = '';
    try { code = await fetchText('data/diagrams/' + id + '.mmd?t=' + Date.now()); }
    catch (e) { $('#diagram').innerHTML = '<div class="err">讀不到圖檔：' + id + '.mmd</div>'; return; }
    $('#source-body').textContent = code;
    await renderMermaid(code);
  }

  async function renderMermaid(code) {
    const seq = ++renderSeq; const host = $('#diagram');
    host.innerHTML = '<div class="loading">繪製中…</div>';
    let out; try { out = await mermaid.render('mm' + seq, code); }
    catch (e) { host.innerHTML = '<div class="err">繪圖失敗：\n' + (e && e.message ? e.message : e) + '</div>'; return; }
    if (seq !== renderSeq) return;
    host.innerHTML = out.svg;
    const el = host.querySelector('svg');
    el.setAttribute('width', '100%'); el.setAttribute('height', '100%'); el.removeAttribute('style');
    try { if (panzoom) panzoom.destroy(); } catch (_) {}
    try { panzoom = svgPanZoom(el, { controlIconsEnabled: true, fit: true, center: true, minZoom: 0.1, maxZoom: 16, zoomScaleSensitivity: 0.35 }); } catch (_) {}
  }

  function wireUI() {
    $('#btn-fit').addEventListener('click', () => { if (panzoom) { panzoom.resize(); panzoom.fit(); panzoom.center(); } });
    $('#btn-source').addEventListener('click', () => $('#source').classList.toggle('hidden'));
    $('#source-close').addEventListener('click', () => $('#source').classList.add('hidden'));
  }

  async function fetchJSON(u) { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
  async function fetchText(u) { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }
  boot();
})();
