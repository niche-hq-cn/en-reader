/* [split] 源 index.html:11557-12138 | 自由翻译悬浮窗 FreeTrans */
/* ========================================================
   自由翻译悬浮窗 FreeTrans（需求2）
   - 由原 AI 悬浮球唤起，可拖动、可关闭、不遮挡正文操作区
   - 复用现有翻译链路：AI 配置（DB.data.settings.aiConfig → AIHelper）
     与免费词典（Translator / MyMemory），单词与长句都能翻
======================================================== */
const FreeTrans = {
  _POS_KEY: 'reader:freetrans:pos',
  _INPUT_KEY: 'reader:freetrans:last',
  _DIR_KEY: 'reader:freetrans:dir',      // 方向锁定：'auto' | 'zh>en' | 'en>zh'
  _dir: 'auto',
  _cache: {},
  _cacheOrder: [],
  _busy: false,
  _seq: 0,
  isOpen: false,
  _dragged: false,

  /* ---------- 方向管理（P0：中译英支持） ---------- */
  _loadDir(){
    try{
      const v = localStorage.getItem(this._DIR_KEY);
      this._dir = (v === 'zh>en' || v === 'en>zh') ? v : 'auto';
    }catch(e){ this._dir = 'auto'; }
    return this._dir;
  },
  /* 生效方向：锁定优先，否则按文本自动判定 */
  dirOf(text){
    const lock = (this._dir === 'zh>en' || this._dir === 'en>zh') ? this._dir : null;
    return lock || MTDir.detect(text);
  },
  lockDir(){ return (this._dir === 'zh>en' || this._dir === 'en>zh') ? this._dir : null; },
  /* 供渲染层判断：中文输入不显示词根/词典条 */
  isZhInput(text){
    if(this.lockDir() === 'zh>en') return true;
    if(this.lockDir() === 'en>zh') return false;
    return MTDir.detect(text) === 'zh>en';
  },
  setDir(dir){
    this._dir = (dir === 'zh>en' || dir === 'en>zh') ? dir : 'auto';
    try{ localStorage.setItem(this._DIR_KEY, this._dir); }catch(e){}
    this.paintDir();
    const input = document.getElementById('ft-input');
    const text = input ? String(input.value || '').trim() : '';
    if(text && !this._busy) this.translate();
  },
  /* 刷新方向条：当前生效方向 + 三个按钮的选中态 */
  paintDir(){
    const lock = this.lockDir();
    const input = document.getElementById('ft-input');
    const text = input ? String(input.value || '').trim() : '';
    const eff = lock || (text ? MTDir.detect(text) : MTDir.EN);
    const nowEl = document.getElementById('ft-dir-now');
    if(nowEl) nowEl.textContent = MTDir.label(eff);
    const hint = document.getElementById('ft-dir-hint');
    if(hint) hint.textContent = lock ? '已锁定' : '自动识别';
    const want = lock || 'auto';
    ['auto', 'zh>en', 'en>zh'].forEach(k=>{
      const btn = document.querySelector('.ft-dir-btn[data-dir="' + k + '"]');
      if(!btn) return;
      btn.classList.toggle('on', k === want);
    });
  },
  /* 中译英时离线通道不参与，给出一句话说明（不再静默失败） */
  _zhOfflineNotice(){
    return { ok:false, via:'离线词库', err:'离线通道不支持中译英', zhSkip:true };
  },

  init(){
    const win = document.getElementById('ft-window');
    if(!win) return;
    // 拖动（指针事件，兼容触屏/鼠标）
    const head = document.getElementById('ft-head');
    let startX = 0, startY = 0, origX = 0, origY = 0, dragging = false;
    head.addEventListener('pointerdown', (e) => {
      if(e.target.closest('.ft-hbtn')) return;
      dragging = false;
      this._dragged = false;
      startX = e.clientX; startY = e.clientY;
      const rect = win.getBoundingClientRect();
      origX = rect.left; origY = rect.top;
      try{ if(head.setPointerCapture) head.setPointerCapture(e.pointerId); }catch(err){}
      const onMove = (ev) => {
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if(!dragging && Math.abs(dx) + Math.abs(dy) > 4) dragging = true;
        if(!dragging) return;
        this._dragged = true;
        this._applyPos(origX + dx, origY + dy);
      };
      const onUp = () => {
        head.removeEventListener('pointermove', onMove);
        head.removeEventListener('pointerup', onUp);
        head.removeEventListener('pointercancel', onUp);
        if(dragging) this._persistPos();
      };
      head.addEventListener('pointermove', onMove);
      head.addEventListener('pointerup', onUp);
      head.addEventListener('pointercancel', onUp);
    });

    // 方向条：恢复上次锁定状态并渲染
    this._loadDir();
    this.paintDir();

    // 按钮
    document.getElementById('ft-close-btn').addEventListener('click', () => this.close());
    document.getElementById('ft-min-btn').addEventListener('click', () => this.toggleMinimize());
    document.getElementById('ft-go').addEventListener('click', () => this.translate());
    document.getElementById('ft-clear').addEventListener('click', () => {
      const box = document.getElementById('ft-input');
      box.value = ''; box.focus();
      // 清空时同步作废在途请求、撤掉防抖并复位提示，避免旧译文/旧提示残留
      if(this._autoTimer){ clearTimeout(this._autoTimer); this._autoTimer = null; }
      this._seq++;
      this._busy = false;
      this._setTip('');
      const goBtn = document.getElementById('ft-go');
      if(goBtn) goBtn.disabled = false;
      this.renderEmpty('译文将显示在这里');
      const copyBtn = document.getElementById('ft-copy');
      if(copyBtn) copyBtn.disabled = true;
    });
    document.getElementById('ft-copy').addEventListener('click', () => this.copyResult());
    document.getElementById('ft-ai-btn').addEventListener('click', () => {
      this.close();
      AIChatPanel.open();
    });
    const input = document.getElementById('ft-input');
    input.addEventListener('keydown', (e) => {
      // 回车即译；Shift+回车保留换行；Ctrl/Cmd+回车同样立即翻译
      if(e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); this.translate(); }
    });
    // 输入防抖自动翻译（600ms），降低连打时的多余请求
    input.addEventListener('input', () => {
      this.paintDir();   // 自动模式下随输入实时刷新方向标识
      if(this._autoTimer) clearTimeout(this._autoTimer);
      this._autoTimer = setTimeout(() => { if(input.value.trim().length >= 2) this.translate(true); }, 600);
    });
    // 恢复上次输入与位置
    try{
      const last = localStorage.getItem(this._INPUT_KEY);
      if(last) input.value = last;
    }catch(e){}
    this.paintDir();
    this._restorePos();
  },

  _applyPos(x, y){
    const win = document.getElementById('ft-window');
    if(!win) return;
    const w = win.offsetWidth || 340;
    const maxX = Math.max(window.innerWidth - w - 8, 0);
    const maxY = Math.max(window.innerHeight - 80, 0);
    win.style.left = Math.min(Math.max(x, 4), maxX) + 'px';
    win.style.top = Math.min(Math.max(y, 4), maxY) + 'px';
  },
  _persistPos(){
    const win = document.getElementById('ft-window');
    if(!win) return;
    try{
      localStorage.setItem(this._POS_KEY, JSON.stringify({ x: parseInt(win.style.left) || 24, y: parseInt(win.style.top) || 96 }));
    }catch(e){}
  },
  _restorePos(){
    try{
      const raw = localStorage.getItem(this._POS_KEY);
      if(raw){
        const p = JSON.parse(raw);
        if(p && isFinite(p.x) && isFinite(p.y)){ this._applyPos(p.x, p.y); return; }
      }
    }catch(e){}
    // 首次打开：贴右侧放置，避开居中的正文栏（max-width 850px）
    const w = 340;
    this._applyPos(Math.max(window.innerWidth - w - 28, 8), 96);
  },

  isMinimized: false,
  // 最小化：收起正文区只留标题条，不遮挡正文；再次点击展开
  toggleMinimize(){
    const win = document.getElementById('ft-window');
    if(!win) return;
    this.isMinimized = !win.classList.contains('minimized');
    win.classList.toggle('minimized', this.isMinimized);
    if(this.isMinimized){ this._persistPos(); }
    else { const input = document.getElementById('ft-input'); if(input) input.focus(); }
  },

  toggle(){ if(this.isOpen) this.close(); else this.open(); },
  open(){
    const win = document.getElementById('ft-window');
    if(!win) return;
    win.classList.add('open');
    win.classList.remove('minimized');
    this.isMinimized = false;
    win.setAttribute('aria-hidden', 'false');
    this.isOpen = true;
    this._restorePos();
    // 窗口打开时收起悬浮球，避免两个入口重叠互相遮挡（关闭时再显示）
    this._setOrbVisible(false);
    const input = document.getElementById('ft-input');
    setTimeout(() => {
      if(input) input.focus();
      // 阅读器里有选中文本时自动带入，减少复制粘贴
      const sel = window.getSelection ? String(window.getSelection()).trim() : '';
      if(sel && sel.length <= 300 && input && !input.value.trim()){
        input.value = sel;
        this.translate(true);
      }
    }, 30);
  },
  close(){
    const win = document.getElementById('ft-window');
    if(!win) return;
    win.classList.remove('open');
    win.classList.remove('minimized');
    this.isMinimized = false;
    win.setAttribute('aria-hidden', 'true');
    this.isOpen = false;
    // 关闭后清理：取消待触发的自动翻译、作废在途请求结果、复位结果区与提示
    if(this._autoTimer){ clearTimeout(this._autoTimer); this._autoTimer = null; }
    this._seq++;
    this._busy = false;
    const btn = document.getElementById('ft-go');
    if(btn) btn.disabled = false;
    this._setTip('');
    this.renderEmpty('译文将显示在这里');
    const copyBtn = document.getElementById('ft-copy');
    if(copyBtn) copyBtn.disabled = true;
    // 关闭后恢复悬浮球入口（保证随时能再次唤起）
    this._setOrbVisible(true);
  },

  // 悬浮球显隐（窗口打开时隐藏，关闭后显示）
  _setOrbVisible(visible){
    const orb = document.getElementById('ai-orb');
    if(!orb) return;
    orb.style.display = visible ? '' : 'none';
    orb.setAttribute('aria-hidden', visible ? 'false' : 'true');
  },

  _setTip(text){ const t = document.getElementById('ft-tip'); if(t) t.textContent = text || ''; },
  renderEmpty(msg){
    const box = document.getElementById('ft-result');
    if(!box) return;
    box.innerHTML = '<div class="ft-empty"></div>';
    const empty = box.querySelector('.ft-empty');
    if(empty) empty.textContent = msg || '';
  },

  // 判定译文是否无效：空 / 原文回显 / 内部占位符
  _isBadTrans(trans, src){
    if(!trans) return true;
    const t = String(trans).trim();
    if(!t) return true;
    if(t === '(无翻译结果)' || t === '(未获取到译文)') return true;
    if(t.indexOf('(翻译失败') === 0) return true;
    return t.toLowerCase() === String(src || '').trim().toLowerCase();
  },

  // 词典无条目时的补查：加“the English word”上下文再翻一次，再剥掉提示词
  async _contextLookup(text){
    // 中译英不做英文词典上下文包装，直接原样送 MyMemory（zh-CN|en）
    const zh2en = this.dirOf(text) === 'zh>en';
    const q = zh2en ? text : ('the English word ' + text);
    const pair = zh2en ? 'zh-CN|en' : 'en|zh-CN';
    const url = 'https://api.mymemory.translated.net/get?q=' +
      encodeURIComponent(q) + '&langpair=' + pair;
    const resp = await this._withTimeout(fetch(url), 8000);
    if(!resp.ok) return '';
    const data = await resp.json();
    let out = String((data.responseData && data.responseData.translatedText) || '').trim();
    if(zh2en) return out;
    // 例：“英语单词后缀”→“后缀”
    out = out.replace(/^(英语|英文)(单词|词汇|词)/, '').replace(/^的/, '').trim();
    return out;
  },

  // 清掉免费词典里已缓存的无效结果，短暂延迟后重试一次（缓解 MyMemory 限流/原文回显）
  _retryTranslate(text){
    try{ if(window.Translator && Translator.cache) delete Translator.cache[String(text).trim().toLowerCase()]; }catch(e){}
    return new Promise(resolve => setTimeout(resolve, 450)).then(() => Translator.translate(text));
  },

  // 仅在线重试（不混入离线结果，供 API 通道补查使用），同上按方向透传
  _retryOnline(text){
    const dir = this.dirOf(text);
    return new Promise(resolve => setTimeout(resolve, 450))
      .then(() => Translator.translateOnline(text, { dir: dir }));
  },

  // 单次请求上限 20s，避免网络异常时“卡死”
  _withTimeout(promise, ms){
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('请求超时（' + Math.round(ms/1000) + 's）')), ms);
      promise.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
    });
  },

  // 复用现有 AI 配置做翻译（非流式，短 prompt，速度快）
  async aiTranslate(text, isWord){
    const cfg = DB.data.settings.aiConfig || {};
    if(!cfg.apiKey) return '';
    const zh2en = this.dirOf(text) === 'zh>en';
    const prompt = zh2en
      ? (isWord
          ? `请把下面的中文词语翻译成地道的英文，先给英文对应词，再用一句话说明词性/使用场景。只输出翻译内容，不要寒暄：\n\n${text}`
          : `请把下面的中文翻译成自然流畅的英文，保持原意与语气，术语准确。只输出英文译文，不要任何解释、拼音或前后缀：\n\n${text}`)
      : (isWord
          ? `请把下面的英文单词或词组翻译成中文，先给中文释义，再用一句话说明词性/用法。只输出翻译内容，不要寒暄：\n\n${text}`
          : `请把下面的英文翻译成通顺的中文，保留原文语气和术语准确。只输出译文，不要任何解释或前后缀：\n\n${text}`);
    const body = AIHelper.buildRequestBody(
      [{ role:'user', content: prompt }],
      { model: AIHelper.getConfig().model, temperature: 0.2, maxTokens: isWord ? 300 : 900, stream: false }
    );
    const resp = await this._withTimeout(fetch(AIHelper.getChatEndpoint(), {
      method:'POST', headers: AIHelper.getHeaders(), body: JSON.stringify(body)
    }), 20000);
    if(!resp.ok) throw new Error('AI 接口返回 ' + resp.status);
    const out = await AIHelper.getFullResponse(resp);
    return String(out || '').trim();
  },

  // 离线引擎兜底（路径A）：成功返回 {text, ms}，不可用/超时返回 null，绝不抛错
  async _offlineTranslate(text){
    if(!window.OfflineMT) return null;
    try{
      const r = await OfflineMT.translate(text, 9000);
      if(r && r.ok && r.text && !this._isBadTrans(r.text, text)) return { text:r.text, ms:r.ms || 0 };
      if(r && !r.ok && r.error) console.warn('[OfflineMT] 离线翻译未成功:', r.error);
    }catch(e){ console.warn('[OfflineMT] 离线翻译异常:', e); }
    return null;
  },

  async translate(silent){
    const input = document.getElementById('ft-input');
    if(!input) return;
    const text = input.value.trim();
    if(!text){ this._setTip('请输入要翻译的内容'); return; }
    try{ localStorage.setItem(this._INPUT_KEY, text); }catch(e){}
    /* 方向判定：锁定优先，否则中文占比 >30% 判中译英 */
    const dir = this.dirOf(text);
    const zh2en = (dir === 'zh>en');
    this._curDir = dir;
    /* 缓存键带方向：同一串文本在两个方向下的结果互不污染 */
    const cacheKey = dir + '>' + text.toLowerCase();
    this._curText = text;
    if(this._cache[cacheKey]){
      const hit = this._cache[cacheKey];
      // 兼容旧缓存结构 {trans, via}：视为只有离线通道命中
      const dualHit = hit.dual ? hit.dual
        : { off:{ ok:true, text:hit.trans, via:hit.via || '' } };
      this.renderResult(text, dualHit, true);
      return;
    }
    const seq = ++this._seq;
    this._busy = true;
    const btn = document.getElementById('ft-go');
    if(btn) btn.disabled = true;
    this._setTip(zh2en ? '中译英：正在查询在线翻译…' : '正在查询离线词库…');
    const isWord = !/\s/.test(text) && text.length <= 42;
    try{
      /* 需求1（悬浮翻译器）：英译中默认只取离线词库，绝不自动联网
         API / AI 通道在用户点击对应页签时才由 ensureChannel() 懒加载
         P0 中译英：离线词库（ECDICT 仅英→中）与本机离线引擎（en→zh）都不支持，
         直接给出一句话原因，交由在线 API 通道处理，不再静默返回空译文 */
      const dual = {};
      if(zh2en){
        dual.off = this._zhOfflineNotice();
        this._cache[cacheKey] = { dual: dual };
        this._cacheOrder.push(cacheKey);
        if(this._cacheOrder.length > 200){ const old = this._cacheOrder.shift(); delete this._cache[old]; }
        this._setTip('离线通道不支持中译英，正在用在线翻译…');
        this.renderResult(text, dual);
        // 在线主通道自动兜底（中译英时 MyMemory 优先）
        await this.ensureChannel('api');
        return;
      }
      const off = await TransDual.offline(text, isWord)
        .catch(e=>({ ok:false, err:'离线词库异常：' + ((e && e.message) || e), via:'离线词库' }));
      if(seq !== this._seq) return;
      dual.off = off;
      // 离线词库未命中时，仅在本机离线引擎范围内兜底（仍不联网）
      if(!off.ok){
        this._setTip('离线词库未收录，尝试本机离线引擎…');
        try{
          const fb = await this._offlineTranslate(text);
          if(fb && fb.text && !this._isBadTrans(fb.text, text)){
            dual.off = { ok:true, text:fb.text, via:'离线引擎 · opus-mt-en-zh（完全离线）', ms:fb.ms };
          }
        }catch(e){ console.warn('[FreeTrans] 离线引擎兜底失败:', e); }
      }
      if(seq !== this._seq) return;
      this._cache[cacheKey] = { dual: dual };
      this._cacheOrder.push(cacheKey);
      if(this._cacheOrder.length > 200){ const old = this._cacheOrder.shift(); delete this._cache[old]; }
      if(dual.off.ok && dual.off.ms) this._setTip('离线引擎 ' + dual.off.ms + 'ms');
      else this._setTip('');
      this.renderResult(text, dual);
    }catch(e){
      if(seq !== this._seq) return;
      const box = document.getElementById('ft-result');
      if(!box) return;
      box.innerHTML = '<div class="ft-err"></div>';
      const err = box.querySelector('.ft-err');
      if(err) err.textContent = '翻译失败：' + (e.message || e);
    }finally{
      if(seq === this._seq){
        this._busy = false;
        if(btn) btn.disabled = false;
      }
    }
  },

  /* 悬浮翻译器通道懒加载：只有点击页签才会执行
     - api：在线接口（MyMemory 等），已有结果直接复显
     - ai ：大模型接口，未配置 Key 时如实提示且不发请求 */
  async ensureChannel(key){
    const dual = this._curDual;
    const srcText = this._curText;
    if(!dual || !srcText) return;
    const cur = dual[key];
    if(cur && (cur.pending || cur.ok)) return;      // 请求中 / 已有结果 → 不重复请求
    if(key !== 'api' && key !== 'ai') return;
    const isWord = !/\s/.test(srcText) && srcText.length <= 42;
    const seq = this._seq;
    const box = document.getElementById('ft-result');
    if(key === 'ai'){
      const cfg = DB.data.settings.aiConfig || {};
      if(!cfg.apiKey){
        dual.ai = { ok:false, err:'未配置 AI 接口 Key（设置 → AI 配置 后可用）', via:'AI 翻译' };
        this._paintChannel('ai');
        return;
      }
    }
    // 【变更日志_18】pending 态文案明确（并发请求在线译文 + 已等待秒数由页签行显示）
    dual[key] = { ok:false, pending:true, via:(key === 'api' ? 'API 通道（网络）' : 'AI 翻译'), elapsed:0,
                  err:(key === 'api' ? '正在并发请求在线译文…' : '正在请求 AI 翻译…') };
    this._paintChannel(key);
    // 已等待秒数（只在 pending 期间刷新，避免看着像卡死）
    const t0 = Date.now();
    const timer = setInterval(()=>{
      if(seq !== this._seq || !dual[key] || !dual[key].pending){ clearInterval(timer); return; }
      dual[key].elapsed = Math.max(0.1, Math.round((Date.now() - t0) / 100) / 10);
      this._paintChannel(key);
    }, 250);
    let res;
    try{
      if(key === 'api'){
        const apiDir = this.dirOf(srcText);
        res = await TransDual.api(srcText, isWord, {
          dir: apiDir,
          online: (t)=>Translator.translateOnline(t, { dir: apiDir }),
          retry: (t)=>this._retryOnline(t),
          context: (t)=>this._contextLookup(t)
        });
      }else{
        const txt = await this.aiTranslate(srcText, isWord);
        res = (txt && !this._isBadTrans(txt, srcText))
          ? { ok:true, text:String(txt).trim(), via:'AI 接口（大模型）' }
          : { ok:false, err:'AI 未返回有效译文', via:'AI 翻译', retryable:true };
      }
    }catch(e){
      res = { ok:false, err:'请求失败：' + ((e && e.message) || e), via:(key === 'api' ? 'API 通道（网络）' : 'AI 翻译'), retryable:true };
    }
    clearInterval(timer);
    if(seq !== this._seq) return;
    dual[key] = Object.assign({}, res || {}, { pending:false });
    this._curActive = key;
    const ck = this.dirOf(srcText) + '>' + String(srcText).toLowerCase();
    if(this._cache[ck]) this._cache[ck].dual = dual;
    this._paintChannel(key);
    if(box) box.dataset.settled = '1';
  },

  /* 【变更日志_18】局部更新：只重绘「页签条 + 正文 + 词根」，不重建 src/词典骨架，
     避免 pending→结果回填时整块卡片 innerHTML 重排（闪烁 + 选中位置丢失） */
  _paintChannel(key){
    if(typeof this._paint === 'function' && this._curDual && this._curText){
      const active = (this._curActive && this._curDual[this._curActive]) ? this._curActive : (key || 'off');
      this._paint(active);
      return true;
    }
    this.paintResult();
    return false;
  },

  // 重绘当前悬浮翻译结果（不重新请求任何通道）
  paintResult(){
    if(this._curDual && this._curText) this.renderResult(this._curText, this._curDual, this._fromCache);
  },

  renderResult(srcText, dual, fromCache){
    const box = document.getElementById('ft-result');
    if(!box) return;
    /* 【变更日志_17】换新词时把「用户上次点开的通道」重置为离线：
       同一词条重复渲染（如 API 结果回填）时保留用户已点开的通道，避免异步回填把正文拽回离线页签 */
    if(this._curText !== srcText) this._curActive = 'off';
    const esc = (s2) => (window.HomeView && HomeView.esc) ? HomeView.esc(s2) : String(s2 == null ? '' : s2);
    const isWord = !/\s/.test(srcText) && srcText.length <= 42;
    // 兼容旧调用形式 renderResult(src, trans, via)：降级成「只有离线通道」的结构
    if(dual && dual.trans !== undefined && !dual.off && !dual.api){
      // 【变更日志_17】兼容旧调用时不再伪造「未请求」的 api 通道，未点击的页签保持干净
      dual = { off:{ ok:true, text:dual.trans, via:(typeof arguments[2] === 'string' ? arguments[2] : '') } };
      fromCache = arguments[3];
    }
    /* P0 中译英：中文原文不再套用英文词典/词根词缀条，只显示译文 */
    const cjkSrc = this.isZhInput(srcText);
    let html = `<div class="ft-src">${esc(srcText)}</div>`;
    // 本地词典命中：展示音标与考试/词频标签（不改变通道正文，便于复制/收藏）
    if(!cjkSrc && isWord && window.LocalDict && LocalDict.state === 'ready'){
      let entry = null;
      try{ entry = LocalDict.lookup(srcText); }catch(e){ entry = null; }
      const info = entry ? LocalDict.infoHtml(entry, esc) : '';
      if(info) html += `<div class="ft-dict">${info}</div>`;
    }
    html += `<div id="ft-dual"></div><div id="ft-roots"></div>`;
    box.innerHTML = html;
    // 记录当前结果，供页签懒加载与重绘使用（同一交互：单内容区 + 页签切换）
    this._curDual = dual;
    this._curText = srcText;
    this._fromCache = !!fromCache;
    const paint = (ch)=>{
      const host = document.getElementById('ft-dual');
      if(!host) return;
      const cur = dual[ch] || {};
      const opts = { textId:'ft-trans-text', textClass:'ft-trans', aiTab:true };
      // 【变更日志_17】来源行只保留引擎名/耗时/缓存，去掉「离线词库 · ECDICT（本地词库，不联网）」这类解释；为空时不占位
      const viaTxt = TransDual.viaText(ch, Object.assign({}, cur, { fromCache: fromCache }));
      host.innerHTML = TransDual.html(dual, ch, opts)
        + (viaTxt ? `<div class="ft-meta">${esc(viaTxt)}</div>` : '');
      TransDual.bind(host, (k)=>{
        this._curActive = k;
        if(k !== ch) paint(k);
        this.ensureChannel(k);      // 点击才联网：未点击的通道永不发请求
      }, opts);
      const rbox = document.getElementById('ft-roots');
      if(rbox){
        if(!cjkSrc && isWord && window.RootLexicon && cur.ok){
          const root = RootLexicon.formatCard(srcText, cur.text);
          rbox.innerHTML = (root && root.html)
            ? `<div class="ft-roots"><div class="tm-roots-head"><span>词根词缀</span></div><div class="tm-roots-body">${root.html}</div></div>`
            : '';
        }else{
          rbox.innerHTML = '';
        }
      }
    };
    this._paint = paint;   // 【变更日志_18】局部更新入口
    // 默认页签：离线词库有结果就直出离线（不回退到上次点开的在线通道，避免正文错位）；
    // 离线无结果时才沿用上次点开的通道
    const first = (this._curActive && dual[this._curActive]) ? this._curActive
      : ((dual.off && dual.off.ok) ? 'off' : 'off');
    paint(first);
    // 【变更日志_18】预热预取：用户此前用过 API 通道后，卡片一出现即后台预取，
    // 点开 API 页签直接命中缓存；首次使用（无 warm 标记）不发任何请求
    if(window.OnlineMT && OnlineMT.prefetch){
      try{ OnlineMT.prefetch(srcText, { isWord:isWord }); }catch(e){}
    }
    const copyBtn = document.getElementById('ft-copy');
    if(copyBtn) copyBtn.disabled = false;
  },

  async copyResult(){
    const el = document.getElementById('ft-trans-text');
    const text = el ? el.textContent : '';
    if(!text) return;
    try{
      if(navigator.clipboard && navigator.clipboard.writeText){
        await navigator.clipboard.writeText(text);
      }else{
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      this._setTip('已复制');
      setTimeout(() => this._setTip(''), 1500);
    }catch(e){
      this._setTip('复制失败，请手动选择');
    }
  }
};

