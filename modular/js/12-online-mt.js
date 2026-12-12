/* [split] 源 index.html:4401-4862 | 在线机翻多源引擎 OnlineMT + 翻译方向判定 MTDir */
/* ========================================================
   在线机翻多源引擎 OnlineMT（变更日志_18：API 通道稳定性 + 速度）
   1) 多源竞速 hedging：Google → MyMemory → Lingva，主源 550ms 未回即并发下一源，
      首个有效译文立即采用，其余请求 abort；单源失败不再直接报错。
   2) 短超时 3.2s + 有限重试 1 轮 + 指数退避（320ms/640ms），单次总预算 5.8s 封顶。
   3) 失败原因分级：限流 / 网络 / 超时 / 空译文 / 原文回显 → 界面一句话原因 + 重试按钮。
   4) 分源熔断：连续 2 次硬失败冷却 20s；手动「重试」跳过熔断与缓存。
   5) 双层缓存：内存 LRU（成功 6h / 失败 30s，300 条）+ localStorage 持久化
      （7 天、最多 300 条，跨刷新复用），读写失败一律静默降级为纯内存。
   6) 预热预取：仅当用户此前用过 API 通道（warm 标记）后，悬停/选中才后台预取；
      首次使用前不发任何请求，保持「未点击 API 页签不联网」语义。
======================================================== */
/* =========================================================
   MTDir —— 翻译方向判定（悬浮翻译窗 P0 新增）
   规则：去掉空白/标点/符号/数字后，CJK 汉字占比 > 30% 判为中译英，否则英译中。
   方向取值统一为 'zh>en' / 'en>zh'，供 OnlineMT / Translator / FreeTrans 复用。
   ========================================================= */
const MTDir = {
  ZH: 'zh>en',
  EN: 'en>zh',
  /* 统计参与判定的"实义字符"数量（排除空白、标点、符号、数字） */
  _units(text){
    const s = String(text == null ? '' : text);
    let n = 0;
    for(const ch of s){
      if(/[\s\p{P}\p{S}\d]/u.test(ch)) continue;
      n++;
    }
    return n;
  },
  cjkRatio(text){
    const s = String(text == null ? '' : text);
    const units = this._units(s);
    if(!units) return 0;
    let cjk = 0;
    for(const ch of s){
      if(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch)) cjk++;
    }
    return cjk / units;
  },
  detect(text){
    return this.cjkRatio(text) > 0.30 ? this.ZH : this.EN;
  },
  isZh(dir){ return dir === this.ZH; },
  label(dir){ return dir === this.ZH ? '中 → 英' : '英 → 中'; },
  /* 规范化外部传入的方向值，非法值返回 null */
  norm(dir){
    if(dir === this.ZH || dir === 'zh>en' || dir === 'zh2en') return this.ZH;
    if(dir === this.EN || dir === 'en>zh' || dir === 'en2zh') return this.EN;
    return null;
  },
  /* 供渲染层使用：原文含 CJK 即视为中文输入 */
  hasCJK(text){ return this.cjkRatio(text) > 0; }
};

const OnlineMT = {
  CFG: {
    srcTimeout: 3200, hedge: 550, budget: 5800,
    retry: 1, backoff: 320,
    breakerCool: 20000, breakerFail: 2,
    memTtl: 6 * 60 * 60 * 1000, failTtl: 30 * 1000, memMax: 300,
    lsTtl: 7 * 24 * 60 * 60 * 1000, lsMax: 300,
    warmKey: 'reader_omt_warm', lsKey: 'reader_omt_cache_v1'
  },
  SOURCES: [
    {
      id: 'google', label: 'Google',
      /* 按方向参数化：d='zh>en' 时中译英，否则英译中 */
      url: (t, d)=>'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + (d === 'zh>en' ? 'zh-CN&tl=en' : 'en&tl=zh-CN') + '&dt=t&q=' + encodeURIComponent(t),
      parse: (d)=>{
        if(!Array.isArray(d) || !Array.isArray(d[0])) return '';
        return d[0].map(seg=>Array.isArray(seg) ? String(seg[0] == null ? '' : seg[0]) : '').join('').trim();
      }
    },
    {
      id: 'mymemory', label: 'MyMemory',
      /* 中译英主通道：langpair=zh-CN|en */
      /* 中译英主通道：langpair=zh-CN|en（竖线按 URL 规范编码为 %7C，避免部分网关丢参数） */
      url: (t, d)=>'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(t) + '&langpair=' + (d === 'zh>en' ? 'zh-CN%7Cen' : 'en%7Czh-CN'),
      parse: (d)=>{
        const s = String((d && d.responseData && d.responseData.translatedText) || '').trim();
        if(/MYMEMORY WARNING|QUOTA|TOO MANY|INVALID/i.test(s)){
          const e = new Error('rate'); e.kind = 'rate'; throw e;
        }
        return s;
      }
    },
    {
      id: 'lingva', label: 'Lingva',
      url: (t, d)=>'https://lingva.ml/api/v1/' + (d === 'zh>en' ? 'zh/en/' : 'en/zh/') + encodeURIComponent(t),
      parse: (d)=>String((d && d.translation) || '').trim()
    }
  ],
  _cache: new Map(),
  _inflight: new Map(),
  _brk: {},
  _prefetching: {},
  _prefetchActive: 0,
  _forceUntil: 0,
  _lsLoaded: false,
  _lsTimer: null,
  _hoverBound: false,
  _lastVia: '',
  _stats: { req:0, ok:0, fail:0, hit:0, dedupe:0, retry:0, prefetch:0, bySource:{} },
  _now(){ try{ return performance.now(); }catch(e){ return Date.now(); } },
  /* 缓存键含方向，避免中译英/英译中互相污染 */
  _key(t, dir){ return (dir === 'zh>en' ? 'zh>en' : 'en>zh') + '>' + String(t == null ? '' : t).trim().toLowerCase(); },
  lastVia(){ return this._lastVia || ''; },

  /* ---------- 预热开关（持久化：用过一次 API 通道后才允许预取） ---------- */
  warmEnabled(){
    try{ return localStorage.getItem(this.CFG.warmKey) === '1'; }catch(e){ return false; }
  },
  markUsed(){
    try{ if(localStorage.getItem(this.CFG.warmKey) !== '1') localStorage.setItem(this.CFG.warmKey, '1'); }catch(e){}
  },
  skipCacheOnce(){ this._forceUntil = Date.now() + 2000; },   // 手动重试：跳过缓存 + 熔断一次

  /* ---------- 预取：命中并发上限/已有缓存/inflight 时直接放弃 ---------- */
  prefetch(text, opts){
    const o = opts || {};
    const w = String(text == null ? '' : text).trim();
    if(!w || w.length > 120) return null;
    if(!this.warmEnabled()) return null;
    /* 方向感知：预取同样按方向建键；中文原文（中译英）只在显式要求时预取，避免无谓流量 */
    const dir = MTDir.norm(o.dir) || MTDir.detect(w);
    if(dir === 'zh>en' && !o.dir) return null;
    const key = this._key(w, dir);
    if(this._cacheGet(key)) return null;
    if(this._inflight.get(key)) return null;
    if(this._prefetching[key]) return null;
    if(this._prefetchActive >= 2) return null;      // 预取并发上限，不抢用户主动请求的带宽
    this._prefetching[key] = 1;
    this._prefetchActive++;
    this._stats.prefetch++;
    const fin = ()=>{
      this._prefetchActive = Math.max(0, this._prefetchActive - 1);
      setTimeout(()=>{ try{ delete this._prefetching[key]; }catch(e){} }, 1500);
    };
    return this.translate(w, { isWord: !!o.isWord, prefetch: true, dir: dir }).then(r=>{ fin(); return r; }, ()=>{ fin(); return null; });
  },
  /* 悬停 / 选中即后台预取（被动监听，不改变任何既有交互） */
  installHover(){
    if(this._hoverBound) return;
    this._hoverBound = true;
    let hTimer = null, lastWord = '';
    document.addEventListener('mouseover', (e)=>{
      if(!this.warmEnabled()) return;
      const el = (e.target && e.target.closest) ? e.target.closest('.word-bubble[data-word]') : null;
      if(!el) return;
      const w = String(el.dataset.word || '').trim();
      if(!w || w === lastWord) return;
      lastWord = w;
      if(hTimer) clearTimeout(hTimer);
      hTimer = setTimeout(()=>{ hTimer = null; this.prefetch(w, { isWord:true }); }, 160);
    }, { passive:true });
    let sTimer = null;
    document.addEventListener('selectionchange', ()=>{
      if(!this.warmEnabled()) return;
      if(sTimer) clearTimeout(sTimer);
      sTimer = setTimeout(()=>{
        let sel = '';
        try{ sel = String(window.getSelection ? window.getSelection().toString() : '').trim(); }catch(e){ sel = ''; }
        if(sel.length < 2 || sel.length > 120) return;
        if(/[\u4e00-\u9fa5]/.test(sel)) return;
        this.prefetch(sel, { isWord:false });
      }, 450);
    });
  },

  /* ---------- 主入口：缓存 → 去重 → 多源竞速（含重试退避） ---------- */
  async translate(text, opts){
    const o = opts || {};
    const w = String(text == null ? '' : text).trim();
    if(!w) return { ok:false, kind:'empty', err:'内容为空', retryable:false, ms:0, via:'' };
    if(navigator.onLine === false) return { ok:false, kind:'offline', err:'当前离线', retryable:false, ms:0, via:'' };
    this._lsLoad();
    if(!o.prefetch) this.markUsed();
    /* 方向：opts.dir 优先（自动判定结果由调用方传入），否则内部再判一次 */
    const dir = MTDir.norm(o.dir) || MTDir.detect(w);
    const key = this._key(w, dir);
    const force = !!o.force || Date.now() < this._forceUntil;
    if(!force){
      const hit = this._cacheGet(key);
      if(hit){
        this._stats.hit++;
        if(hit.ok) this._lastVia = hit.via || '';
        return Object.assign({}, hit, { fromCache:true, ms:0 });
      }
    }
    const pend = this._inflight.get(key);
    if(pend && !force){ this._stats.dedupe++; return pend; }
    const p = this._run(w, force, dir).then(r=>{ this._inflight.delete(key); return r; },
                                       e=>{ this._inflight.delete(key); throw e; });
    this._inflight.set(key, p);
    return p;
  },
  async _run(text, force, dir){
    const t0 = this._now();
    this._stats.req++;
    let last = { ok:false, kind:'network', err:'在线接口未返回有效译文', retryable:true, via:'' };
    const rounds = Math.max(1, (this.CFG.retry || 0) + 1);
    for(let i = 0; i < rounds; i++){
      if(i > 0){
        const wait = this.CFG.backoff * Math.pow(2, i - 1);       // 指数退避 320 / 640 / ...
        if(this._now() - t0 + wait > this.CFG.budget) break;
        this._stats.retry++;
        await new Promise(r=>setTimeout(r, wait));
      }
      last = await this._race(text, force, dir);
      if(last.ok){
        last.ms = Math.round(this._now() - t0);
        last.dir = dir;
        this._stats.ok++;
        this._lastVia = last.via || '';
        this._cacheSet(this._key(text, dir), last, true);
        return last;
      }
      if(!last.retryable) break;
      if(this._now() - t0 >= this.CFG.budget) break;
    }
    last.ms = Math.round(this._now() - t0);
    if(!last.err) last.err = this._errText(last.kind);
    this._stats.fail++;
    last.dir = dir;
    this._cacheSet(this._key(text, dir), Object.assign({}, last, { ok:false }), false);
    return last;
  },
  /* 竞速：按 hedge 间隔依次并发；首个有效译文胜出，其余 abort */
  _race(text, force, dir){
    const t0 = this._now();
    const list = this._order(force, dir);
    if(!list.length){
      return Promise.resolve({ ok:false, retryable:true, kind:'rate',
        err:'在线接口限流，请稍后重试', via:'', ms:0 });
    }
    return new Promise((resolve)=>{
      let settled = false, launched = 0, pending = 0;
      const ctrls = [], timers = [], fails = [];
      const finish = (res)=>{
        if(settled) return;
        settled = true;
        timers.forEach(t=>clearTimeout(t));
        ctrls.forEach(c=>{ try{ c.abort(); }catch(e){} });
        res.ms = Math.round(this._now() - t0);
        resolve(res);
      };
      const allFail = ()=>{
        const kind = this._pickKind(fails);
        finish({ ok:false, retryable:true, kind:kind, err:this._errText(kind), via:'', detail:fails.slice(0, 3) });
      };
      timers.push(setTimeout(()=>{
        if(settled) return;
        fails.push({ id:'budget', kind:'timeout' });
        allFail();
      }, this.CFG.budget));
      const launch = ()=>{
        if(settled) return;
        const src = list[launched++];
        if(!src) return;
        pending++;
        const ctrl = { abort(){ try{ c.abort(); }catch(e){} } };
        this._fetchOne(src, text, ctrl, dir).then(r=>{
          pending--;
          if(settled) return;
          if(r && r.ok){
            const st = this._stats.bySource[src.id] || (this._stats.bySource[src.id] = { ok:0, fail:0 });
            st.ok++;
            this._brkOk(src.id);
            finish({ ok:true, text:r.text, source:src.id, via:src.label, kind:'', err:'', retryable:false });
            return;
          }
          const st2 = this._stats.bySource[src.id] || (this._stats.bySource[src.id] = { ok:0, fail:0 });
          st2.fail++;
          fails.push({ id:src.id, kind:(r && r.kind) || 'network' });
          this._brkFail(src.id, (r && r.kind) || 'network');
          if(pending === 0 && launched >= list.length) allFail();
        }, ()=>{
          pending--;
          if(settled) return;
          fails.push({ id:src.id, kind:'network' });
          if(pending === 0 && launched >= list.length) allFail();
        });
        if(launched < list.length) timers.push(setTimeout(launch, this.CFG.hedge));
      };
      launch();
    });
  },
  _fetchOne(src, text, holder, dir){
    return new Promise((resolve)=>{
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      if(ctrl && holder) holder.abort = ()=>{ try{ ctrl.abort(); }catch(e){} };
      let finished = false;
      const timer = setTimeout(()=>{
        if(finished) return;
        finished = true;
        try{ if(ctrl) ctrl.abort(); }catch(e){}
        resolve({ ok:false, kind:'timeout' });
      }, this.CFG.srcTimeout);
      const done = (r)=>{
        if(finished) return;
        finished = true;
        clearTimeout(timer);
        resolve(r);
      };
      let req;
      try{
        req = fetch(src.url(text, dir), ctrl ? { signal: ctrl.signal, cache:'no-store' } : { cache:'no-store' });
      }catch(e){ done({ ok:false, kind:'network' }); return; }
      Promise.resolve(req).then((resp)=>{
        if(!resp){ done({ ok:false, kind:'network' }); return; }
        if(!resp.ok){
          done({ ok:false, kind:(resp.status === 429 || resp.status === 403) ? 'rate' : 'http', status:resp.status });
          return;
        }
        return Promise.resolve(resp.json()).then((data)=>{
          let out = '';
          try{ out = String(src.parse(data) || '').trim(); }
          catch(e){ done({ ok:false, kind:(e && e.kind) || 'invalid' }); return; }
          if(!out){ done({ ok:false, kind:'empty' }); return; }
          if(out.toLowerCase() === String(text).trim().toLowerCase()){ done({ ok:false, kind:'echo' }); return; }
          if(out.length > 2000){ done({ ok:false, kind:'invalid' }); return; }
          done({ ok:true, text:out });
        }, ()=>{ done({ ok:false, kind:'invalid' }); });
      }, (e)=>{
        done({ ok:false, kind:(e && e.name === 'AbortError') ? 'timeout' : 'network' });
      });
    });
  },
  /* 熔断中的源排到队尾；全部熔断且非强制 → 快速失败（不空等） */
  _order(force, dir){
    if(force){ this._brk = {}; }
    const now = Date.now();
    const list = this.SOURCES.filter(s=>{
      const b = this._brk[s.id];
      return !(b && b.until > now);
    });
    /* 中译英：MyMemory 为主通道置首位（Google/Lingva 仍按方向参数化作为备份源） */
    if(dir === 'zh>en'){
      const i = list.findIndex(s=>s.id === 'mymemory');
      if(i > 0){ const my = list.splice(i, 1)[0]; list.unshift(my); }
    }
    return list;
  },
  _brkFail(id, kind){
    if(kind === 'empty' || kind === 'echo' || kind === 'invalid') return;   // 软失败不计入熔断
    const b = this._brk[id] || (this._brk[id] = { fail:0, until:0 });
    b.fail++;
    if(b.fail >= this.CFG.breakerFail){ b.until = Date.now() + this.CFG.breakerCool; b.fail = 0; }
  },
  _brkOk(id){ const b = this._brk[id]; if(b){ b.fail = 0; b.until = 0; } },
  _pickKind(fails){
    const ks = (fails || []).map(f=>f && f.kind);
    if(ks.indexOf('rate') >= 0) return 'rate';
    if(ks.indexOf('network') >= 0) return 'network';
    if(ks.indexOf('timeout') >= 0) return 'timeout';
    if(ks.indexOf('http') >= 0) return 'http';
    if(ks.indexOf('echo') >= 0) return 'echo';
    return 'empty';
  },
  _errText(kind){
    switch(kind){
      case 'rate': return '在线接口限流，请稍后重试';
      case 'network': return '网络异常，未能连接在线接口';
      case 'timeout': return '在线接口超时，未获取到译文';
      case 'http': return '在线接口暂时不可用，请稍后重试';
      case 'echo': return '在线接口未返回有效译文';
      case 'empty': return '在线接口未返回有效译文';
      default: return '在线接口未返回有效译文';
    }
  },
  /* ---------- 缓存：内存 LRU + localStorage ---------- */
  _cacheGet(key){
    const it = this._cache.get(key);
    if(!it) return null;
    if(it.exp && it.exp <= Date.now()){ this._cache.delete(key); return null; }
    this._cache.delete(key); this._cache.set(key, it);   // LRU：命中挪到队尾
    return it.val;
  },
  _cacheSet(key, val, persist){
    const ttl = (val && val.ok) ? this.CFG.memTtl : this.CFG.failTtl;
    this._cache.delete(key);
    this._cache.set(key, { val:val, exp: Date.now() + ttl });
    while(this._cache.size > this.CFG.memMax){
      const first = this._cache.keys().next();
      if(first.done) break;
      this._cache.delete(first.value);
    }
    if(persist && val && val.ok) this._lsSaveSoon();
  },
  _lsLoad(){
    if(this._lsLoaded) return;
    this._lsLoaded = true;
    let raw = null, obj = null;
    try{ raw = localStorage.getItem(this.CFG.lsKey); }catch(e){ return; }
    if(!raw) return;
    try{ obj = JSON.parse(raw); }catch(e){ return; }
    const items = (obj && obj.items) || {};
    const now = Date.now();
    Object.keys(items).forEach(k=>{
      const it = items[k] || {};
      const exp = Number(it.x || 0);
      if(!it.t || !exp || exp <= now) return;
      if(this._cache.size >= this.CFG.memMax) return;
      this._cache.set(k, {
        val:{ ok:true, text:String(it.t), via:String(it.s || '在线接口'), source:String(it.sc || ''), persisted:true },
        exp: Math.min(exp, now + this.CFG.memTtl)
      });
    });
  },
  _lsSaveSoon(){
    if(this._lsTimer) return;
    this._lsTimer = setTimeout(()=>{ this._lsTimer = null; this._lsSaveNow(); }, 900);
  },
  _lsSaveNow(){
    try{
      const now = Date.now(), rows = [];
      this._cache.forEach((it, k)=>{
        if(!it || !it.val || !it.val.ok) return;
        if(!it.exp || it.exp <= now) return;
        rows.push([k, it.val, it.exp]);
      });
      rows.sort((a, b)=>b[2] - a[2]);
      const items = {};
      rows.slice(0, this.CFG.lsMax).forEach(r=>{
        items[r[0]] = { t:r[1].text, s:r[1].via || '', sc:r[1].source || '', x:r[2] };
      });
      localStorage.setItem(this.CFG.lsKey, JSON.stringify({ v:1, items:items }));
    }catch(e){ /* 配额/隐私模式：静默降级为纯内存缓存 */ }
  },
  clearCache(){
    this._cache.clear();
    try{ localStorage.removeItem(this.CFG.lsKey); }catch(e){}
  },
  stats(){
    const bySource = {};
    Object.keys(this._stats.bySource).forEach(k=>{ bySource[k] = Object.assign({}, this._stats.bySource[k]); });
    const brk = {};
    Object.keys(this._brk).forEach(k=>{
      brk[k] = { fail:this._brk[k].fail, coolLeft:Math.max(0, this._brk[k].until - Date.now()) };
    });
    return {
      req:this._stats.req, ok:this._stats.ok, fail:this._stats.fail, hit:this._stats.hit,
      dedupe:this._stats.dedupe, retry:this._stats.retry, prefetch:this._stats.prefetch,
      cache:this._cache.size, inflight:this._inflight.size, warm:this.warmEnabled(),
      bySource:bySource, breaker:brk
    };
  },
  resetStats(){
    this._stats = { req:0, ok:0, fail:0, hit:0, dedupe:0, retry:0, prefetch:0, bySource:{} };
    this._brk = {}; this._forceUntil = 0;
    return this.stats();
  }
};
window.OnlineMT = OnlineMT;
(function(){
  try{
    if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ()=>OnlineMT.installHover());
    else setTimeout(()=>OnlineMT.installHover(), 0);
  }catch(e){}
})();

