/* [split] 源 index.html:12936-13511 | OCR 自动化 OcrAuto */
/* ========================================================
   OCR 自动化 OcrAuto（v29：第1/3/4条）
   ① 导入扫描件即排队识别；② 启动轻量自检 + 卡片徽标 + 缺失自动补扫；③ 缓存持久化状态与引导
   红线：完整度判断只读元数据（pageTextLayer / pageCount / ocr.cachePages / ocr.status）
        并借助一次 IndexedDB keys 扫描判断"缓存是否还在"，全程不打开 PDF、不逐本渲染。
========================================================*/
const OcrAuto = {
  CFG_KEY: 'ocrAuto',
  ABORT_KEY: 'reader:ocr:queueAborted',
  THRESHOLD: 0.3,
  _states: {},
  _cacheKeys: null,
  _queue: [],
  _curId: null,
  _paused: false,
  _aborted: false,
  _running: false,
  _booted: false,
  _barHidden: false,
  _timer: null,
  _badgeTimer: null,
  _failCounts: {},

  /* ---------------- 配置 ---------------- */
  cfg(){
    const st = (DB.data && DB.data.settings) || {};
    const c = st[this.CFG_KEY] || {};
    const th = Number(c.threshold);
    return {
      enabled: c.enabled !== false,
      bootScan: c.bootScan !== false,
      threshold: (th > 0 && th <= 1) ? th : this.THRESHOLD
    };
  },
  setCfg(patch){
    if(!DB.data.settings) DB.data.settings = {};
    DB.data.settings[this.CFG_KEY] = Object.assign({}, this.cfg(), patch);
    try{ DB.save(); }catch(e){}
    this.refreshSettingsPanel();
  },
  setEnabled(v){
    this.setCfg({ enabled: !!v });
    if(!v){ this._queue = []; this._running = false; try{ ReaderView.cancelOcr(); }catch(e){} this._renderBar(true); }
  },
  setBootScan(v){ this.setCfg({ bootScan: !!v }); },
  abortFlag(v){
    try{
      if(v === undefined) return sessionStorage.getItem(this.ABORT_KEY) === '1';
      if(v) sessionStorage.setItem(this.ABORT_KEY, '1'); else sessionStorage.removeItem(this.ABORT_KEY);
    }catch(e){}
    return false;
  },

  /* ---------------- 轻量审计（不读 PDF、不读缓存正文） ---------------- */
  auditDoc(doc){
    if(!doc || doc.type !== 'pdf') return null;
    const flags = Array.isArray(doc.pageTextLayer) ? doc.pageTextLayer : [];
    const pc = Number(doc.pageCount || flags.length || (doc.ocr && doc.ocr.totalPages) || 0);
    const done = Math.min(pc || flags.length, flags.filter(Boolean).length);
    const missing = Math.max(0, (pc || done) - done);
    const ocrMeta = doc.ocr || {};
    const cachePages = Number(ocrMeta.cachePages || 0);
    const hasCache = this._cacheKeys ? this._cacheKeys.has(String(doc.id)) : null;
    // 【v29 修正】"确实跑过 OCR"的判定不能只看 donePages（纯文本 PDF 由 _reconcileOcrMeta 回写 donePages，
    // 但从未写过缓存），改为看只由 OCR 落盘链路产生的痕迹：cacheAt / cachePages / pageResults / status
    const doneMeta = Array.isArray(ocrMeta.donePages) ? ocrMeta.donePages.length : Number(ocrMeta.donePages || 0);
    const ocrTraced = !!ocrMeta.cacheAt || cachePages > 0 || Object.keys(ocrMeta.pageResults || {}).length > 0 ||
      ocrMeta.status === 'partial' || ocrMeta.status === 'done';
    let state = 'text', tone = 'ok', text = '完整', tip = '文本层完整，无需 OCR';
    // 跑过 OCR 但 ocr: 缓存键已不在 → 文字层无法重建，必须判「缓存缺失」并补扫
    if(pc > 0 && ocrTraced && hasCache === false){
      state = 'lost'; tone = 'lost';
      text = '缓存缺失 ' + done + '/' + pc;
      tip = '此前 ' + (doneMeta || done) + ' 页识别结果已不在本地（浏览器清理/清站点数据），需重新识别';
    }else if(missing > 0 && done === 0){
      state = 'unscanned'; tone = 'bad';
      text = '未识别';
      tip = '共 ' + pc + ' 页无文本层，待 OCR';
    }else if(missing > 0){
      state = 'partial'; tone = 'warn';
      text = 'OCR ' + done + '/' + pc;
      tip = '待补 ' + missing + ' 页（已识别 ' + done + ' 页' + (cachePages ? '，缓存 ' + cachePages + ' 页' : '') + '）';
    }
    let running = false;
    try{
      if(ReaderView._ocr && ReaderView._ocr.running && ReaderView.currentDoc && String(ReaderView.currentDoc.id) === String(doc.id)) running = true;
    }catch(e){}
    if(this._running && this._curId && String(this._curId) === String(doc.id)) running = true;
    if(running){
      const pr = (ReaderView._ocr && ReaderView._ocr.progress) || {};
      state = 'running'; tone = 'run';
      text = '识别中 ' + (pr.done || 0) + '/' + (pr.total || missing || pc);
      tip = 'OCR 正在运行，可暂停或中止';
    }
    const st = {
      id: doc.id, pc: pc, done: done, missing: missing, cachePages: cachePages, hasCache: hasCache,
      state: state, tone: tone, text: text, tip: tip,
      need: (state === 'unscanned' || state === 'partial' || state === 'lost')
    };
    this._states[doc.id] = st;
    return st;
  },
  auditAll(){
    const docs = (DB.data && DB.data.documents) || [];
    docs.forEach(d => { try{ this.auditDoc(d); }catch(e){} });
    return this._states;
  },
  needDocs(){
    const docs = (DB.data && DB.data.documents) || [];
    return docs.filter(d => {
      if(d.type !== 'pdf') return false;
      const st = this._states[d.id] || this.auditDoc(d);
      return !!(st && st.need);
    });
  },
  // 一次 keys 扫描判断缓存键是否还在：只看键名，不读任何缓存正文
  // 【v29】写入/删除缓存时增量同步，避免徽标拿到启动时的旧快照
  noteCache(docId, present){
    if(!this._cacheKeys) return;
    const k = String(docId);
    if(present) this._cacheKeys.add(k); else this._cacheKeys.delete(k);
  },
  async loadCacheKeys(){
    try{
      if(typeof FStore === 'undefined' || !FStore.supported || !FStore.supported()){ this._cacheKeys = null; return; }
      const keys = await FStore.keys();
      const set = new Set();
      (keys || []).forEach(k => { if(typeof k === 'string' && k.indexOf('ocr:') === 0) set.add(k.slice(4)); });
      this._cacheKeys = set;
    }catch(e){ this._cacheKeys = null; }
  },

  /* ---------------- 卡片徽标 ---------------- */
  badgeOf(doc){
    if(!doc || doc.type !== 'pdf') return '';
    let st = null;
    try{ st = this._states[doc.id] || this.auditDoc(doc); }catch(e){ return ''; }
    if(!st || !st.pc) return '';
    return '<span class="ocr-badge ocr-badge-' + st.tone + '" data-ocr-badge="' + doc.id + '" title="' + this.esc(st.tip) + '">' + this.esc(st.text) + '</span>';
  },
  // 以"卡片"为单位刷新：既更新已存在的徽标，也补插导入瞬间 pageCount 尚未就绪而漏渲染的徽标
  refreshBadges(){
    try{
      const cards = document.querySelectorAll('#doc-list .doc-card');
      for(let i = 0; i < cards.length; i++){
        const card = cards[i];
        const m = String(card.getAttribute('onclick') || '').match(/ReaderView\.open\('([^']+)'\)/);
        if(!m) continue;
        const doc = DB.getDoc(m[1]);
        if(!doc) continue;
        const st = this.auditDoc(doc);
        if(!st || !st.pc) continue;
        let n = card.querySelector('[data-ocr-badge]');
        if(!n){
          const nameEl = card.querySelector('.doc-name');
          if(!nameEl) continue;
          n = document.createElement('span');
          n.setAttribute('data-ocr-badge', doc.id);
          nameEl.appendChild(document.createTextNode(' '));
          nameEl.appendChild(n);
        }
        n.className = 'ocr-badge ocr-badge-' + st.tone;
        n.textContent = st.text;
        n.title = st.tip;
      }
    }catch(e){}
  },
  onMetaChanged(doc){
    if(!doc) return;
    if(this._badgeTimer) return;
    this._badgeTimer = setTimeout(() => {
      this._badgeTimer = null;
      try{ this.refreshBadges(); }catch(e){}
    }, 600);
  },
  onDocOpened(doc){
    try{ if(doc) this.auditDoc(doc); this.refreshBadges(); }catch(e){}
  },

  // 导入/启动瞬间 pageCount 可能还没写进元数据，卡片先渲染出来时徽标会是空的；
  // 这里做几次延迟补刷，等解析结果落库后把徽标补上（幂等，重复调用无副作用）
  scheduleBadgeRefresh(){
    [700, 1800, 3500].forEach(ms => setTimeout(() => { try{ this.refreshBadges(); }catch(e){} }, ms));
  },
  /* ---------------- 第1条：导入即判扫描件并自动触发 ---------------- */
  onDocImported(doc, info){
    if(!doc || doc.type !== 'pdf') return;
    // 第4条：导入是明确的用户手势，借这次手势申请持久化存储，成功率远高于启动时静默申请
    if(!this._persistTried){
      this._persistTried = true;
      try{ FStore.requestPersist().then(() => this.refreshSettingsPanel()).catch(() => {}); }catch(e){}
    }
    let st = null;
    try{ st = this.auditDoc(doc); }catch(e){ return; }
    if(!st) return;
    // 导入瞬间以解析结果为准（此时元数据可能尚未写入 pageTextLayer）
    const total = Number((info && info.total) || st.pc || 0);
    const missing = (info && typeof info.missing === 'number') ? Number(info.missing) : st.missing;
    if(total > 0){ st.pc = total; st.missing = Math.max(0, missing); st.done = Math.max(0, total - st.missing); }
    this.refreshBadges();
    this.scheduleBadgeRefresh();
    if(!st.missing){
      // 纯文本层 PDF：绝不触发 OCR
      return;
    }
    const cfg = this.cfg();
    if(!cfg.enabled){
      Toast.show('该 PDF 有 ' + st.missing + ' 页无文本层；自动识别已在设置中关闭，可在原版视图点「识别缺失页」');
      return;
    }
    const ratio = total ? (st.missing / total) : 1;
    const fullScan = (st.missing >= total && total > 0);
    if(!fullScan && ratio < cfg.threshold){
      Toast.show('该 PDF 有 ' + st.missing + ' 页无文本层（占 ' + Math.round(ratio * 100) + '%，低于自动识别阈值 ' + Math.round(cfg.threshold * 100) + '%），可在原版视图点「识别缺失页」');
      return;
    }
    this._queue = [doc.id];
    this._aborted = false; this.abortFlag(false);
    this._paused = false;
    this._failCounts = {};
    this._barHidden = false;
    this._showBar();
    this.pump();
  },

  /* ---------------- 第3条：启动自检 + 补扫队列 ---------------- */
  async boot(){
    if(this._booted) return;
    this._booted = true;
    try{ await this.loadCacheKeys(); }catch(e){}
    try{ this.auditAll(); this.refreshBadges(); this.scheduleBadgeRefresh(); }catch(e){}
    const cfg = this.cfg();
    if(!cfg.enabled || !cfg.bootScan) return;
    if(this.abortFlag()) return;
    let docs = [];
    try{ docs = this.needDocs(); }catch(e){ return; }
    if(!docs.length) return;
    this._queue = docs.map(d => d.id);
    this._failCounts = {};
    // 用户此刻正在阅读：不抢焦点，最多静默等待 10 次（约 50s），期间一旦回到列表就自动开扫
    let tries = 0;
    const tick = () => {
      try{
        if(this._aborted || this._running) return;
        if(!this.cfg().enabled) return;
        if(Router.current === 'reader'){
          tries++;
          if(tries < 10) setTimeout(tick, 5000);
          return;
        }
        if(!this._queue.length) return;
        this._paused = false;
        this._showBar();
        this.pump();
      }catch(e){ console.warn('[OcrAuto] 启动补扫调度异常', e); }
    };
    setTimeout(tick, 2500);
  },
  scanNow(){
    this.loadCacheKeys().then(() => {
      this.auditAll();
      this.refreshBadges();
      const docs = this.needDocs();
      if(!docs.length){ Toast.show('所有 PDF 文本层完整，无需补扫'); this.refreshSettingsPanel(); return; }
      this._queue = docs.map(d => d.id);
      this._aborted = false; this.abortFlag(false);
      this._paused = false;
      this._failCounts = {};
      this._barHidden = false;
      this._showBar();
      Toast.show('开始补扫 ' + docs.length + ' 份文档的缺失页');
      this.pump();
    }).catch(e => { console.warn('[OcrAuto] 手动补扫启动失败', e); Toast.show('补扫启动失败，请重试'); });
  },
  async pump(){
    if(this._running || this._paused || this._aborted) return;
    if(!this.cfg().enabled) return;
    const next = this._queue.shift();
    if(next === undefined){
      this._running = false; this._curId = null;
      this.refreshBadges();
      this._renderBar(true);
      try{ this.refreshSettingsPanel(); }catch(e){}
      return;
    }
    const doc = DB.getDoc(next);
    if(!doc){ return this.pump(); }
    let st = null;
    try{ st = this.auditDoc(doc); }catch(e){}
    if(!st || !st.need){ return this.pump(); }
    this._running = true; this._curId = next;
    this._showBar();
    const svcOk = await this.probeService();
    if(!svcOk){
      this._running = false; this._curId = null;
      this._paused = true;
      this._queue.unshift(next);
      this._renderBar();
      Toast.show('OCR 服务未启动，补扫已暂停：请先运行 output 目录下的「一键启动阅读器.bat」后点「继续」');
      return;
    }
    let result = 'fail';
    try{ result = await this.runDoc(next); }catch(e){ console.warn('[OcrAuto] 单文档识别异常', e); result = 'fail'; }
    this._running = false; this._curId = null;
    this.refreshBadges();
    if(result === 'aborted'){ this._paused = true; this._renderBar(); return; }
    const after = this.auditDoc(DB.getDoc(next) || doc);
    if(after && after.need){
      this._failCounts[next] = (this._failCounts[next] || 0) + 1;
      if(this._failCounts[next] < 2) this._queue.push(next);
    }
    this._renderBar();
    return this.pump();
  },
  async runDoc(docId){
    const doc = DB.getDoc(docId);
    if(!doc) return 'skip';
    try{ ReaderView.open(docId); }catch(e){ console.warn('[OcrAuto] 打开文档失败', e); return 'fail'; }
    const ready = await this.waitPdfReady(docId, 25000);
    if(!ready){ console.warn('[OcrAuto] PDF 未就绪，跳过：' + docId); return 'fail'; }
    let p = null;
    try{ p = ReaderView.ocrAllPages(); }catch(e){ console.warn('[OcrAuto] ocrAllPages 异常', e); return 'fail'; }
    if(p && typeof p.then === 'function'){ await p; }
    const aborted = !!(ReaderView._ocr && ReaderView._ocr.cancel);
    if(aborted) return 'aborted';
    const after = this.auditDoc(DB.getDoc(docId) || doc);
    if(!after) return 'fail';
    return after.missing === 0 ? 'done' : 'partial';
  },
  waitPdfReady(docId, timeoutMs){
    const t0 = Date.now();
    return new Promise(resolve => {
      const tick = () => {
        let ok = false;
        try{
          ok = !!(ReaderView._pdfDoc && ReaderView.currentDoc && String(ReaderView.currentDoc.id) === String(docId) && ReaderView._pdfPageCount > 0);
        }catch(e){}
        if(ok) return resolve(true);
        if(Date.now() - t0 > (timeoutMs || 20000)) return resolve(false);
        setTimeout(tick, 250);
      };
      tick();
    });
  },
  async probeService(){
    try{
      if(typeof ReaderView.ocrHealth === 'function'){
        const ok = await ReaderView.ocrHealth(true);
        return !!ok;
      }
    }catch(e){}
    return false;
  },

  /* ---------------- 队列控制 ---------------- */
  pauseQueue(){
    this._paused = true;
    try{ ReaderView.cancelOcr(); }catch(e){}
    Toast.show('已暂停自动补扫，可点「继续」恢复');
    this._renderBar();
  },
  resumeQueue(){
    this._aborted = false; this.abortFlag(false);
    if(!this._queue.length){
      this.auditAll();
      const docs = this.needDocs();
      if(!docs.length){ Toast.show('没有需要补扫的扫描页'); this._renderBar(true); return; }
      this._queue = docs.map(d => d.id);
    }
    this._paused = false;
    this._failCounts = {};
    this._barHidden = false;
    this._showBar();
    this.pump();
  },
  abortQueue(){
    this._aborted = true;
    this.abortFlag(true);
    this._paused = false;
    this._queue = [];
    try{ ReaderView.cancelOcr(); }catch(e){}
    this._renderBar(true);
    Toast.show('已中止自动补扫（本次浏览不再自动开始，可在设置里点「立即自检并补扫」）');
  },
  hideBar(){
    this._barHidden = true;
    this._renderBar();
  },
  showQueueBar(){
    this._barHidden = false;
    this._showBar();
    if(!this._running && !this._queue.length) Toast.show('当前没有待补扫任务，可点「立即自检并补扫」');
  },

  /* ---------------- 队列条渲染 ---------------- */
  ensureBar(){
    let bar = document.getElementById('ocr-queue-bar');
    if(!bar){
      bar = document.createElement('div');
      bar.id = 'ocr-queue-bar';
      bar.className = 'hidden';
      document.body.appendChild(bar);
    }
    return bar;
  },
  _showBar(){
    this._barHidden = false;
    this.ensureBar();
    this._renderBar();
    this.startTicker();
  },
  startTicker(){
    if(this._timer) return;
    this._timer = setInterval(() => {
      try{
        this._renderBar();
        // 徽标随进度一起刷新：否则卡片上的「识别中 x/y」只在元数据落盘（≥1.2s）时才跳变
        if(this._running) this.refreshBadges();
        if(!this._running && !this._queue.length && !this._paused){ this.stopTicker(); }
      }catch(e){}
    }, 1000);
  },
  stopTicker(){
    if(this._timer){ clearInterval(this._timer); this._timer = null; }
  },
  _renderBar(finish){
    const bar = this.ensureBar();
    const pending = this._queue.length + (this._running ? 1 : 0);
    if(finish || (!this._running && !pending)){
      if(!this._paused || finish || !pending){
        if(!this._paused){ this.stopTicker(); bar.className = 'hidden'; return; }
      }
    }
    if(this._barHidden){ bar.className = 'hidden'; return; }
    const doc = this._curId ? DB.getDoc(this._curId) : null;
    const pr = (ReaderView._ocr && ReaderView._ocr.progress) || {};
    let title = 'OCR 自动补扫', sub = '', pct = 0, actions = '';
    if(this._running && doc){
      const st = this._states[doc.id] || this.auditDoc(doc) || {};
      const dN = pr.done || 0, tN = pr.total || st.missing || 0;
      title = '正在 OCR：' + (doc.title || doc.name);
      sub = '本批 ' + dN + '/' + tN + ' 页，队列剩余 ' + (this._queue.length + 1) + ' 份';
      pct = tN ? Math.round(dN / tN * 100) : 0;
      actions = '<button onclick="OcrAuto.pauseQueue()">暂停</button>'
        + '<button onclick="OcrAuto.abortQueue()">中止</button>'
        + '<button onclick="OcrAuto.hideBar()">收起</button>';
    }else if(this._paused && this._queue.length){
      title = 'OCR 自动补扫已暂停';
      sub = '队列剩余 ' + this._queue.length + ' 份文档待补扫';
      actions = '<button class="primary" onclick="OcrAuto.resumeQueue()">继续</button>'
        + '<button onclick="OcrAuto.abortQueue()">中止</button>'
        + '<button onclick="OcrAuto.hideBar()">收起</button>';
    }else{
      title = 'OCR 补扫待命';
      sub = '队列 ' + this._queue.length + ' 份文档待补扫';
      actions = '<button class="primary" onclick="OcrAuto.resumeQueue()">开始</button>'
        + '<button onclick="OcrAuto.abortQueue()">取消</button>';
    }
    bar.className = '';
    bar.innerHTML = '<div class="oqb-title">🔍 ' + this.esc(title) + '</div>'
      + '<div class="oqb-sub">' + this.esc(sub) + '</div>'
      + '<div class="oqb-bar"><div class="oqb-fill" style="width:' + pct + '%"></div></div>'
      + '<div class="oqb-actions">' + actions + '</div>';
  },

  /* ---------------- 第4条：设置面板中的持久化与统计 ---------------- */
  /* 【v30】存量文档自愈：早期版本因未配置 CMap，把「有文本层的 PDF」误判成扫描件并排入 OCR。
     这里对库里全部 PDF 用统一配置（PdfLib.open）重算逐页文本层，回写元数据、
     清掉错误的 OCR 排队状态，让已误判的文档不必删库重导。全程只读 PDF，不删任何数据。 */
  async fixTextLayerMisjudge(){
    if(this._fixing){ Toast.show('正在重新检测文本层，请稍候'); return; }
    if(typeof pdfjsLib === 'undefined'){ Toast.show('PDF 解析库未加载，请刷新页面重试'); return; }
    const docs = (DB.data.documents || []).filter(d => d && d.type === 'pdf' && DB.hasPdf(d));
    if(!docs.length){ Toast.show('没有可检测的 PDF 文档'); return; }
    const btn = document.getElementById('settings-ocr-recheck');
    this._fixing = true;
    if(btn){ btn.disabled = true; btn.textContent = '🩺 检测中… 0/' + docs.length; }
    let fixedDocs = 0, fixedPages = 0, failed = 0;
    try{
      for(let idx = 0; idx < docs.length; idx++){
        const doc = docs[idx];
        if(btn) btn.textContent = '🩺 检测中… ' + (idx + 1) + '/' + docs.length;
        try{
          const buf = await DB.getPdfBuffer(doc);
          if(!buf){ failed++; console.warn('[v30] 读取 PDF 失败，跳过:', doc.name); continue; }
          const pdf = await PdfLib.open(buf).promise;
          const res = await PdfLib.scanTextLayer(pdf);
          try{ if(pdf && pdf.destroy) await pdf.destroy(); }catch(e){}
          const beforeFlags = Array.isArray(doc.pageTextLayer) ? doc.pageTextLayer : [];
          const before = beforeFlags.filter(Boolean).length;
          const healed = Math.max(0, res.textPageCount - before);
          doc.pageCount = res.pageCount;
          doc.pageTextLayer = res.pageTextLayer;
          doc.textPageCount = res.textPageCount;
          doc.isScanned = res.textPageCount === 0;
          doc.hasTextLayer = res.textPageCount > 0;
          doc.isMixedPdf = res.textPageCount > 0 && res.textPageCount < res.pageCount;
          doc.ocr = doc.ocr || {};
          if(res.textPageCount >= res.pageCount){
            doc.ocr.status = 'not-needed';
            doc.ocr.lostPages = [];
            // 已经判定为纯文本层：把该文档从补扫队列里摘掉，避免继续按「待 OCR」排队
            if(this._queue && this._queue.length){
              this._queue = this._queue.filter(id => String(id) !== String(doc.id));
            }
          }else if(!doc.ocr.status || doc.ocr.status === 'not-needed'){
            doc.ocr.status = 'pending';
          }
          if(healed > 0){ fixedDocs++; fixedPages += healed; }
          console.log('[v30] 重检《' + (doc.title || doc.name) + '》：' + res.pageCount + ' 页 / 有文本层 ' + res.textPageCount + ' 页' + (res.cMapFailed ? '（CMap 仍加载失败）' : ''));
        }catch(e){
          failed++;
          console.warn('[v30] 重检失败:', doc && doc.name, e);
        }
      }
      DB.save();
      try{ this.auditAll(); this.refreshBadges(); }catch(e){}
      try{
        const cur = ReaderView && ReaderView.currentDoc;
        if(cur && typeof ReaderView._refreshOcrNotice === 'function') ReaderView._refreshOcrNotice();
      }catch(e){}
      if(fixedDocs > 0){
        Toast.show('文本层重检完成：修正 ' + fixedDocs + ' 本文档、共 ' + fixedPages + ' 页（原被误判为无文本层，现已按含文本层处理，不再触发 OCR）' + (failed ? '；' + failed + ' 份读取失败' : ''));
      }else{
        Toast.show('文本层重检完成：' + docs.length + ' 本文档未发现误判' + (failed ? '；' + failed + ' 份读取失败' : ''));
      }
    }finally{
      this._fixing = false;
      if(btn){ btn.disabled = false; btn.textContent = '🩺 重新检测文本层（修复误判）'; }
      try{ this.refreshSettingsPanel(); }catch(e){}
    }
  },

  async refreshSettingsPanel(){
    const cfg = this.cfg();
    const en = document.getElementById('settings-ocr-auto');
    if(en) en.checked = cfg.enabled;
    const bs = document.getElementById('settings-ocr-boot');
    if(bs) bs.checked = cfg.bootScan;
    const box = document.getElementById('settings-ocr-status');
    if(box){
      try{
        this.auditAll();
        const docs = Object.keys(this._states).map(k => this._states[k]).filter(x => x && x.pc);
        const need = docs.filter(x => x.need);
        const miss = need.reduce((a, x) => a + x.missing, 0);
        if(!docs.length){ box.innerHTML = '当前没有 PDF 文档'; }
        else{
          const names = need.slice(0, 3).map(x => {
            const d = DB.getDoc(x.id) || {};
            return '《' + String(d.title || d.name || '').slice(0, 14) + '》' + x.text;
          }).join('；');
          box.innerHTML = '共扫描 PDF ' + docs.length + ' 份：完整 ' + (docs.length - need.length) + ' 份，待补扫 ' + need.length + ' 份（缺失 ' + miss + ' 页）'
            + (need.length ? '。' + names + (need.length > 3 ? ' …' : '') : '');
        }
      }catch(e){ box.innerHTML = '统计失败：' + ((e && e.message) || e); }
    }
    const pn = document.getElementById('settings-ocr-persist');
    if(pn){
      const ps = (typeof FStore !== 'undefined' && FStore.getPersistState) ? FStore.getPersistState() : 'pending';
      const label = ({ granted:'已授权（防清理保护生效）', denied:'未授权（浏览器拒绝，深度清理时可能被回收）', pending:'尚未申请', unsupported:'当前浏览器不支持', error:'申请异常' })[ps] || ps;
      let usageTxt = '';
      try{
        const u = await FStore.usage();
        if(u && u.supported) usageTxt = '已用 ' + u.usageMB + ' MB / 配额 ' + u.quotaMB + ' MB（剩余 ' + u.freeMB + ' MB）';
        else usageTxt = '当前环境无法读取配额信息';
      }catch(e){ usageTxt = '配额读取失败'; }
      pn.innerHTML = '持久化授权：<b>' + label + '</b>；' + usageTxt
        + (ps === 'granted' ? '' : '<br>OCR 结果存于 IndexedDB，跨刷新/重启自动复用、不会重扫；若系统深度清理导致丢失，卡片会标记「缓存缺失」，可用上方「导出 OCR 缓存」定期备份。');
    }
  },
  esc(v){
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
};

