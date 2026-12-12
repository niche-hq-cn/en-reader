/* [split] 源 index.html:6199-6725 | 译文双通道 TransDual（离线 / API 比对） */
/* ========================================================
   译文双通道 TransDual（需求4：离线与 API 同时获取，可随时切换比对）
   - 离线通道：本地词典 ECDICT（单词秒回）→ 本机离线引擎 opus-mt-en-zh
   - API  通道：AI（已配置 Key 时）/ 词典笔记 / MyMemory 免费接口
   - 两路并行、互不阻塞；任一通道失败只影响该通道，界面逐通道标注状态
======================================================== */
const TransDual = {
  esc(s){
    if(window.HomeView && HomeView.esc) return HomeView.esc(s);
    return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  },
  // 无效译文判定：空串、原文回显、引擎/接口占位提示串
  bad(text, src){
    const t = String(text==null?'':text).trim();
    if(!t) return true;
    const s = String(src==null?'':src).trim();
    if(s && t.toLowerCase() === s.toLowerCase()) return true;
    if(/^\((\s*)(离线|翻译失败|无翻译结果|未获取)/.test(t)) return true;
    return false;
  },
  online(){ return navigator.onLine !== false; },

  /* ========================================================
     网络层治理（性能修复）：硬超时 + 并发闸门 + 同词去重 + 短时缓存
     背景：快速连点单词时原来的实现会为每一次点击发出 1~3 个在线请求、
           且没有任何超时上限与结果复用，MyMemory 免费接口被瞬时打满后
           大量返回空译文，界面表现为长时间 pending + 频繁「无有效返回」。
     ======================================================== */
  // 【本轮增强】API 允许「慢慢加载」：单次在线请求预算放宽到 15s。超时不再判为失败终态，
  // 而是降级为 retryable 结果（界面显示「可重试」+ 重试按钮），离线列与收藏等操作完全不受影响。
  NET: { timeout: 6500, concurrency: 3, ttlOk: 10 * 60 * 1000, ttlFail: 20 * 1000, maxCache: 300 },
  _cache: new Map(),        // key -> { val, exp }
  _inflight: new Map(),     // key -> Promise（同词并发复用，避免重复请求）
  _active: 0,               // 正在占用并发名额的请求数
  _waiters: [],             // 排队等待名额的请求
  _stats: { req:0, hit:0, dedupe:0, empty:0, timeout:0, timeoutSoft:0, error:0, cancelled:0, retry:0 },
  stats(){
    return {
      req:this._stats.req, hit:this._stats.hit, dedupe:this._stats.dedupe,
      empty:this._stats.empty, timeout:this._stats.timeout, timeoutSoft:this._stats.timeoutSoft,
      error:this._stats.error, retry:this._stats.retry,
      cancelled:this._stats.cancelled, active:this._active,
      inflight:this._inflight.size, cache:this._cache.size
    };
  },
  resetStats(){ this._stats = { req:0, hit:0, dedupe:0, empty:0, timeout:0, timeoutSoft:0, error:0, cancelled:0, retry:0 }; this._breakerUntil = 0; this._breakerReason = ''; return this.stats(); },
  clearCache(){ this._cache.clear(); return this.stats(); },
  _key(text, isWord, ns, dir){
    /* P0：缓存键带方向，同一文本在 zh>en / en>zh 下的 API 结果互不污染 */
    /* 注意：MTDir 是脚本内 const，不会挂到 window，必须用 typeof 判定 */
    const d = (typeof MTDir !== 'undefined' ? (MTDir.norm(dir) || MTDir.detect(text)) : '');
    const raw = String(text == null ? '' : text).trim().toLowerCase();
    return (ns || 'net') + '|' + (isWord ? 'w' : 's') + '|' + (d ? d + '|' : '') + raw;
  },
  _cacheGet(k){
    const e = this._cache.get(k);
    if(!e) return null;
    if(Date.now() > e.exp){ this._cache.delete(k); return null; }
    this._cache.delete(k); this._cache.set(k, e);   // LRU：命中后挪到队尾
    return e.val;
  },
  _cacheSet(k, v, ok){
    const ttl = ok ? this.NET.ttlOk : this.NET.ttlFail;
    this._cache.delete(k);
    this._cache.set(k, { val:v, exp: Date.now() + ttl });
    while(this._cache.size > this.NET.maxCache){
      const first = this._cache.keys().next();
      if(first.done) break;
      this._cache.delete(first.value);
    }
  },
  _acquire(){
    if(this._active < this.NET.concurrency){ this._active++; return Promise.resolve(); }
    return new Promise(res=>{ this._waiters.push(res); });
  },
  _release(){
    const next = this._waiters.shift();
    if(next) next();                                  // 名额直接转交，计数不变
    else this._active = Math.max(0, this._active - 1);
  },
  // 软超时：超时后不再无限 pending，但结果标记 retryable（可重试），不算失败终态
  _race(p, ms){
    return new Promise((resolve, reject)=>{
      let done = false;
      const timer = setTimeout(()=>{
        if(done) return;
        done = true;
        this._stats.timeout++;
        const err = new Error('在线接口较慢（' + Math.round(ms / 1000) + 's 未返回，可重试）');
        err.code = 'TIMEOUT';
        reject(err);
      }, ms);
      Promise.resolve(p).then(
        v=>{ if(done) return; done = true; clearTimeout(timer); resolve(v); },
        e=>{ if(done) return; done = true; clearTimeout(timer); reject(e); }
      );
    });
  },
  // 统一在线请求入口：排队 → 存活检查（旧卡片已关闭则直接放弃，不占用接口额度）→ 超时
  async _online(fn, text, opts){
    await this._acquire();
    try{
      const o = opts || {};
      if(typeof o.alive === 'function' && !o.alive()){
        this._stats.cancelled++;
        throw new Error('已取消（对应卡片已关闭）');
      }
      this._stats.req++;
      return await this._race(fn(text), this.NET.timeout);
    }finally{
      this._release();
    }
  },
  /* 离线同步秒回（本轮增强核心）：本地词库已就绪时同步取词，返回结果对象或 null。
     调用方在渲染弹窗的第一帧就可用它填好「离线词库」列，完全不依赖任何 await / 网络。 */
  offlineSync(text, isWord){
    const t = String(text == null ? '' : text).trim();
    if(!t) return null;
    if(!(isWord !== false)) return null;
    const D = window.LocalDict;
    if(!D) return null;
    try{
      if(D.state && D.state !== 'ready') return null;
      const entry = (typeof D.lookup === 'function') ? D.lookup(t) : null;
      const tr = entry && entry.trans;
      if(!tr || this.bad(tr, t)) return null;
      const t0 = (window.performance && performance.now) ? performance.now() : Date.now();
      return { ok:true, text:String(tr).trim(), via:'离线词库', sync:true, ms:0, entry:entry, at:t0 };
    }catch(e){ return null; }
  },
  // —— 离线通道：本地 ECDICT 词库（不联网）→ 本机离线引擎 opus-mt-en-zh，全程不出网
  async offline(text, isWord){
    const out = { ok:false, text:'', via:'离线词库', err:'' };
    // 先走同步取证：命中即返回（不产生任何 await 等待，弹窗可立即出离线结果）
    const sync = this.offlineSync(text, isWord);
    if(sync){
      out.ok = true; out.text = sync.text; out.via = sync.via; out.sync = true;
      return out;
    }
    if(isWord && window.LocalDict){
      try{
        const entry = await LocalDict.lookupAsync(text, 1200);
        const tr = entry && entry.trans;
        if(tr && !this.bad(tr, text)){
          out.ok = true; out.text = String(tr).trim(); out.via = '离线词库';
          return out;
        }
      }catch(e){ /* 词典未就绪，继续走离线引擎 */ }
    }
    if(window.OfflineMT){
      try{
        out.via = '离线引擎 · opus-mt-en-zh';
        const r = await OfflineMT.translate(text, 9000);
        if(r && r.ok && r.text && !this.bad(r.text, text)){
          out.ok = true; out.text = String(r.text).trim(); out.ms = r.ms || 0;
          return out;
        }
        out.err = (r && r.error) ? ('离线引擎未就绪：' + r.error) : '离线引擎未返回有效译文';
      }catch(e){
        out.via = '离线引擎';
        out.err = '离线引擎异常：' + ((e && e.message) || e);
      }
    }else{
      out.err = isWord ? '本地词典未就绪，且未安装离线引擎' : '未安装离线引擎';
    }
    return out;
  },
  // —— API 通道（opts.ai / opts.retry / opts.context 由调用方注入，复用各自既有链路）
  // 缓存 + 同词去重：同一单词在缓存有效期内只发一次请求，连点/重开弹窗一律秒回
  async api(text, isWord, opts){
    const o = opts || {};
    const k = this._key(text, isWord, (typeof o.ai === 'function') ? 'ai' : 'net', o.dir);
    // o.force = 用户点「重试」：跳过缓存直连（但仍复用同词 inflight，避免双击并发）
    if(!o.force){
      const hit = this._cacheGet(k);
      if(hit){ this._stats.hit++; return Object.assign({}, hit, { fromCache:true }); }
    }
    if(this._inflight.has(k)){ this._stats.dedupe++; return this._inflight.get(k); }
    const p = this._apiRun(text, isWord, o).then(res=>{
      this._inflight.delete(k);
      // 「可重试」（超时/慢加载）结果不写缓存：否则用户点重试会被短 TTL 缓存挡住
      if(!(res && res.retryable)) this._cacheSet(k, res, !!(res && res.ok));
      return res;
    }, err=>{
      this._inflight.delete(k);
      throw err;
    });
    this._inflight.set(k, p);
    return p;
  },
  _apiRun(text, isWord, o){
    const out = { ok:false, text:'', via:'API 通道（网络）', err:'' };
    return this._apiRunBody(text, isWord, o, out);
  },
  // 在线接口是否处于「再重试也没用」的硬失败（限流/超时/HTTP 错误/离线/空译文）
  _hardFail(){
    const d = (window.Translator && typeof Translator.onlineLastError === 'function')
      ? String(Translator.onlineLastError() || '') : '';
    return /限流|配额|HTTP|超时|离线|网络错误|空译文|无译文|无效/.test(d);
  },
  // 熔断：仅对「再重试也没用」的硬失败（限流/配额/HTTP 错误/网络错误）开门；
  // 慢加载与超时不再触发熔断，否则用户想点「重试」也会被挡住（本轮增强点）
  _breakerUntil: 0,
  _breakerReason: '',
  _breakerCool: 15000,
  _breakerOpen(reason){
    if(!/限流|配额|HTTP|网络错误/.test(String(reason || ''))) return;
    this._breakerUntil = Date.now() + this._breakerCool;
    this._breakerReason = String(reason || '');
  },
  _breakerMsg(){
    if(!this._breakerUntil) return '';
    const left = Math.ceil((this._breakerUntil - Date.now()) / 1000);
    if(left <= 0) return '';
    return this._breakerReason + '，' + left + 's 内暂不重试';
  },
  // 是否值得再做「补查」：仅在各源都跑完却都没给出译文（空译文/原文回显）时才补
  _extraWorth(){
    const k = (window.Translator && typeof Translator.onlineLastKind === 'function')
      ? String(Translator.onlineLastKind() || '') : '';
    if(k === 'empty' || k === 'echo') return true;
    const d = (window.Translator && typeof Translator.onlineLastError === 'function')
      ? String(Translator.onlineLastError() || '') : '';
    return /空译文|原文回显|无译文/.test(d);
  },
  // 失败原因 → 一句话（限流 / 网络 / 超时 / 不可用 / 无有效译文）
  _failMsg(kind, detail, slow, extraErr){
    const all = String(kind || '') + ' ' + String(detail || '') + ' ' + String(extraErr || '');
    if(/rate|限流|配额|429|403/.test(all)) return '在线接口限流，请稍后重试';
    if(/offline|离线/.test(all)) return '当前处于离线状态';
    if(/network|网络|Failed to fetch/i.test(all)) return '网络异常，未能连接在线接口';
    if(slow || /timeout|超时|较慢|未返回/.test(all)) return '在线接口超时，未获取到译文';
    if(/http|HTTP|5\d\d/.test(all)) return '在线接口暂时不可用，请稍后重试';
    return '在线接口未返回有效译文';
  },
  async _apiRunBody(text, isWord, o, out){
    if(typeof o.ai === 'function'){
      try{
        const t = await this._online((tt)=>o.ai(tt, isWord), text, o);
        if(t && !this.bad(t, text)){
          out.ok = true; out.text = String(t).trim(); out.via = 'AI 翻译'; return out;
        }
        out.err = 'AI 翻译未返回有效译文';
      }catch(e){ out.err = 'AI 翻译失败：' + ((e && e.message) || e); }
    }
    if(!this.online()){
      out.err = out.err || '浏览器处于离线状态，在线接口不可用';
      return out;
    }
    // 在线函数：必须「仅走网络」，默认用 Translator.translateOnline（不读本地词库/笔记），
    // 否则会把离线词库结果当成 API 译文展示（历史缺陷：页签标 API、内容是 ECDICT）
    const onlineFn = (typeof o.online === 'function')
      ? o.online
      : (window.Translator && typeof Translator.translateOnline === 'function'
          ? (t)=>Translator.translateOnline(t)
          : null);
    if(!onlineFn){ out.err = out.err || '在线翻译模块未加载'; return out; }
    // 熔断期内直接如实提示，不再发请求（此时再点也是空返回，只会让界面更卡）
    const bmsg = this._breakerMsg();
    if(bmsg){
      // 用户显式点「重试」（o.force）时放行一次：手动重试的意图优先于自动熔断
      if(!o.force){
        this._stats.cancelled++;
        out.retryable = true;                       // 熔断也保留「重试」入口，手动重试可强制放行
        out.err = '在线接口' + bmsg;
        return out;
      }
      this._breakerUntil = 0;
    }
    if(o.force) this._stats.retry++;
    // 【变更日志_18】手动重试：跳过 OnlineMT 缓存与各源熔断，真正重新请求
    if(o.force && window.OnlineMT && OnlineMT.skipCacheOnce) OnlineMT.skipCacheOnce();
    // 慢加载标记：本轮若出现过超时，最终结论降级为「可重试」而非失败终态
    let slow = false;
    // 【本轮增强】总时间预算：整个 API 通道（主请求 + 补查）共享一个 deadline，
    // 避免接口挂起时「主请求超时 7s + 补查再 7s」串成十几秒才结束
    const deadline = Date.now() + (this.NET.timeout || 7000);
    const left = ()=> deadline - Date.now();
    const tStart = Date.now();
    try{
      let t = await this._online(onlineFn, text, o);
      let via = '在线接口';
      let extraErr = '';
      // 补查策略收紧：命中「限流 / 超时 / HTTP 错误」等硬失败时不再叠加请求，
      // 避免一次点词串出 3 个在线请求把免费接口彻底打满（历史卡顿主因之一）；
      // 慢加载/超时后也不再补查，直接降级为「可重试」，把等待收敛在一个超时周期内
      // 【变更日志_18】OnlineMT 内部已做多源竞速 + 1 轮指数退避重试，
      // 只有「各源都没给出译文」时才值得补查，避免串行叠加请求把首次点击拖慢
      if(this.bad(t, text) && typeof o.retry === 'function' && this._extraWorth() && !slow && left() > 800){
        try{
          t = await this._online(o.retry, text, o);
          if(!this.bad(t, text)) via = 'MyMemory 在线接口（重试）';
        }catch(e){ extraErr = (e && e.message) || ''; if(e && e.code === 'TIMEOUT') slow = true; }
      }
      if(this.bad(t, text) && typeof o.context === 'function' && this._extraWorth() && !slow && left() > 800){
        try{
          const ct = await this._online(o.context, text, o);
          if(ct && !this.bad(ct, text)){ t = ct; via = isWord ? '词典 / MyMemory（补查）' : 'MyMemory 机器翻译（补查）'; }
        }catch(e){ extraErr = extraErr || ((e && e.message) || ''); if(e && e.code === 'TIMEOUT') slow = true; }
      }
      if(!this.bad(t, text)){
        // 【变更日志_18】标注真实来源（Google / MyMemory / Lingva），不再写死单一引擎名
        const lv = (window.Translator && typeof Translator.onlineLastVia === 'function') ? Translator.onlineLastVia() : '';
        if(lv) via = lv;
        out.ok = true; out.text = String(t).trim(); out.via = via;
        out.ms = Date.now() - tStart;   // 慢加载也要让用户看到实际等了多久
        return out;
      }
      this._stats.empty++;
      // 【变更日志_18】失败一律给「一句话原因 + 重试按钮」，不再堆叠括号解释
      const detail = (window.Translator && typeof Translator.onlineLastError === 'function')
        ? String(Translator.onlineLastError() || '') : '';
      const okind = (window.Translator && typeof Translator.onlineLastKind === 'function')
        ? String(Translator.onlineLastKind() || '') : '';
      if(slow) this._stats.timeoutSoft++;
      this._breakerOpen(detail);
      out.retryable = true;
      out.ms = Date.now() - tStart;
      out.err = this._failMsg(okind, detail, slow, extraErr);
      return out;
    }catch(e){
      if(e && e.code === 'TIMEOUT'){
        this._stats.timeoutSoft++;
        out.retryable = true;
        out.ms = Date.now() - tStart;
        out.err = '在线接口超时，未获取到译文';
        return out;
      }
      this._stats.error++;
      out.retryable = true;
      out.ms = Date.now() - tStart;
      out.err = '在线接口请求失败，请重试';
      return out;
    }
    return out;
  },
  // 双通道并行；onPartial 让「离线通道」先到先渲染，API 结果后续局部更新（渲染与网络解耦）
  async both(text, isWord, opts, onPartial){
    const t = String(text==null?'':text).trim();
    if(!t){
      return { off:{ ok:false, err:'内容为空', via:'离线词库' }, api:{ ok:false, err:'内容为空', via:'API 通道（网络）' }, text:'' };
    }
    const offP = this.offline(t, !!isWord).catch(e=>({ ok:false, err:'离线词库异常：' + ((e && e.message) || e), via:'离线词库' }));
    const apiP = this.api(t, !!isWord, opts || {}).catch(e=>({ ok:false, err:'API 通道异常：' + ((e && e.message) || e), via:'API 通道（网络）' }));
    if(typeof onPartial === 'function'){
      offP.then(off=>{ try{ onPartial({ off:off, text:t }); }catch(e){} });
    }
    const [off, api] = await Promise.all([offP, apiP]);
    return { off:off, api:api, text:t };
  },
  // 默认选中通道：单词优先离线（秒回、断网可用），句子/词组优先 API（长句质量更高）
  pick(dual, isWord){
    if(!dual) return 'off';
    if(isWord) return (dual.off && dual.off.ok) ? 'off' : ((dual.api && dual.api.ok) ? 'api' : 'off');
    return (dual.api && dual.api.ok) ? 'api' : 'off';
  },
  // 页签 + 当前通道正文（textId / textClass 由调用方指定，便于复制、收藏读取）
  // —— 通道注册表：新增/调整通道只改此处，html/bind/调用方均按 key 驱动 ——
  // off = 本地离线词库（ECDICT / 离线引擎，绝不联网）；api = 网络接口（不掺离线结果）
  CHANNELS: [
    { key:'off', label:'离线词库', hint:'' },
    { key:'api', label:'API 翻译', hint:'' }
  ],
  // 附加通道（非固定通道，按本次结果是否存在动态追加）：note=生词本已收藏译文，mix=混合链路兜底，ai=大模型
  EXTRA_CHANNELS: {
    note: { key:'note', label:'我的收藏', hint:'' },
    mix:  { key:'mix',  label:'混合兜底', hint:'' },
    ai:   { key:'ai',   label:'AI 翻译', hint:'' }
  },
  label(key){
    if(this.EXTRA_CHANNELS[key]) return this.EXTRA_CHANNELS[key].label;
    const c = this.CHANNELS.find(x=>x.key === key);
    return c ? c.label : String(key == null ? '' : key);
  },
  _meta(key){
    if(this.EXTRA_CHANNELS[key]) return this.EXTRA_CHANNELS[key];
    return this.CHANNELS.find(x=>x.key === key) || { key:key, label:String(key), hint:'' };
  },
  // 页签可见通道：固定 off/api，附加通道（note/ai/mix）仅在本轮已有结果时出现；
  // opts.aiTab=true 时 AI 页签常驻展示（未点击为 idle 态，点击才发请求，满足「点 AI 页签才翻译」）
  keysOf(d, opts){
    const dual = d || {};
    const o = opts || {};
    const keys = this.CHANNELS.map(c=>c.key);
    ['note','ai','mix'].forEach(k=>{ if(dual[k]) keys.push(k); });
    if(o.aiTab && keys.indexOf('ai') < 0) keys.push('ai');
    return keys;
  },
  /* 【变更日志_17】来源说明过滤：页签已经表明来源，正文不再重复解释
     - 「离线词库 / ECDICT / 不联网」这类纯来源说明一律不展示（避免「离线词库 · ECDICT（本地词库，不联网）」噪音）
     - 只保留真正提供额外信息的引擎名、耗时、缓存标记 */
  viaText(key, r){
    const res = r || {};
    let v = String(res.via || '').trim();
    if(/ECDICT|不联网|离线词库|本地词库/.test(v)) v = '';
    const out = [];
    if(v) out.push(v);
    if(res.ms) out.push(res.ms + 'ms');
    if(res.fromCache) out.push('缓存');
    return out.join(' · ');
  },
  /* 页签 HTML：三态标记只针对「已请求过」的通道
     - 未点击过（dual 里没有该 key）→ idle：无 ✕ 标记、无任何解释文案，点击才请求
     - pending → …（带已等待秒数）｜ok → ✓｜失败 → ✕（retryable 时正文可重试） */
  tabHtml(d, key, active){
    const dual = d || {};
    const has = Object.prototype.hasOwnProperty.call(dual, key);
    const r = dual[key] || {};
    const m = this._meta(key);
    let state = ' idle', mark = '', tip = m.hint || '';
    if(has){
      if(r.pending){
        state = ' busy'; mark = ' …';
        tip = '正在获取…' + (r.elapsed ? '（已等待 ' + r.elapsed + 's）' : '');
      }else if(r.ok){
        state = ' ok'; mark = ' ✓';
        tip = this.viaText(key, r) || '已获取';
      }else{
        state = ' fail'; mark = ' ✕';
        tip = String(r.err || '未获取到译文');
      }
    }
    const cls = 'dv-tab' + state + (key === active ? ' active' : '');
    return `<button type="button" class="${cls}" data-ch="${this.esc(key)}" title="${this.esc(m.label + (tip ? '：' + tip : ''))}">${this.esc(m.label)}${mark}</button>`;
  },
  /* 单通道内容区：整块卡片只有这一个正文区，只显示当前页签通道的内容
     o.textId / o.textClass 供调用方复制、收藏、编辑取值 */
  paneHtml(d, active, opts){
    const o = opts || {};
    const key = active;
    const dual = d || {};
    const has = Object.prototype.hasOwnProperty.call(dual, key);
    const r = dual[key] || {};
    const m = this._meta(key);
    const tid = this.esc(o.textId || 'dv-text');
    const tcls = this.esc(o.textClass || 'dv-text');
    const retryFn = o.retryFn || 'ReaderView.retryChannel';
    let bodyCls = 'dv-body';
    let bodyTxt = '';
    let viaHtml = '';
    if(!has){
      // 【变更日志_17】未点击过的通道：不显示任何解释/引导文字（页签已表明来源），
      // 正文留空、来源行不渲染，避免出现「API 翻译 未请求」这类误导性提示
      bodyCls += ' dv-idle';
      bodyTxt = '';
      viaHtml = '';
    }else if(r.pending){
      bodyCls += ' dv-pending';
      bodyTxt = String(r.err || '正在获取…') + (r.elapsed ? '（已等待 ' + r.elapsed + 's）' : '');
      viaHtml = '';
    }else if(r.ok){
      bodyTxt = String(r.text == null ? '' : r.text);
      viaHtml = this.esc(this.viaText(key, r));
    }else{
      bodyCls += ' dv-err';
      bodyTxt = String(r.err || '未获取到译文');
      viaHtml = '';
      if(r.retryable){
        viaHtml += `<button type="button" class="dv-retry" onclick="${retryFn}('${this.esc(key)}')">重试</button>`;
      }
    }
    // 来源行为空时不渲染（保持极简，不出现空白说明行）
    const viaBlock = viaHtml ? `<div class="dv-via">${viaHtml}</div>` : '';
    return `<div class="dv-pane" data-ch="${this.esc(key)}">
        <div id="${tid}" class="${tcls} ${bodyCls}">${this.esc(bodyTxt)}</div>
        ${viaBlock}
      </div>`;
  },
  /* 整块卡片：页签栏 + 单内容区（默认激活通道由调用方传入，通常为 off 离线词库） */
  html(dual, active, opts){
    const o = opts || {};
    const d = dual || {};
    const keys = this.keysOf(d, o);
    const cur = keys.indexOf(active) >= 0 ? active : keys[0];
    return `<div class="dv-tabs">${keys.map(k=>this.tabHtml(d, k, cur)).join('')}</div>`
      + this.paneHtml(d, cur, o);
  },
  /* 局部更新：只替换「该页签 + 当前内容区」，不重建整块容器
     通道未激活时只刷新页签标记；激活通道更新时同时替换正文区 */
  patch(host, dual, key, active, opts){
    if(!host || !key) return false;
    const d = dual || {};
    const cur = host.dataset.dvActive || active || key;
    const handler = host._dvHandler;
    const o = opts || host._dvOpts || {};
    const tab = host.querySelector('.dv-tab[data-ch="' + key + '"]');
    if(tab){
      const box = document.createElement('div');
      box.innerHTML = this.tabHtml(d, key, cur);
      const fresh = box.firstElementChild;
      if(fresh){
        tab.replaceWith(fresh);
        if(typeof handler === 'function'){
          fresh.onclick = ()=>{ host.dataset.dvActive = fresh.dataset.ch; handler(fresh.dataset.ch); };
        }
      }
    }
    if(cur === key){
      const pane = host.querySelector('.dv-pane');
      if(pane){
        const box2 = document.createElement('div');
        box2.innerHTML = this.paneHtml(d, key, o);
        const fresh2 = box2.firstElementChild;
        if(fresh2) pane.replaceWith(fresh2);
      }
    }
    return true;
  },
  // 绑定页签点击：点击即切通道，并按需向调用方发起懒加载（handler 负责实际请求）
  bind(host, handler, opts){
    if(!host) return;
    const o = opts || {};
    host.querySelectorAll('.dv-tab').forEach(btn=>{
      btn.onclick = ()=>{
        host.dataset.dvActive = btn.dataset.ch;
        if(typeof handler === 'function') handler(btn.dataset.ch);
      };
    });
    host._dvHandler = handler;
    host._dvOpts = o;
    const activeTab = host.querySelector('.dv-tab.active');
    host.dataset.dvActive = activeTab ? activeTab.dataset.ch : (o.active || '');
  }
};
window.TransDual = TransDual;


