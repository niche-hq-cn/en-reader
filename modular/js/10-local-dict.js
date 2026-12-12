/* [split] 源 index.html:3994-4174 | 本地词典 LocalDict（ECDICT） */
/* ========================================================
   本地词典 LocalDict（ECDICT，MIT License）
   - 数据源：同目录 ecdict.js（221k 词条：考试/词频核心词 + 生物医学术语）
   - 加载方式：经典 <script src> 注入全局 window.ECDICT_PACKED。
     file:// 实测：fetch / XHR / 动态 import 全部被 CORS 拦截（Failed to fetch），
                  仅经典 script 标签可用，故此模块只走 script 注入。
   - 索引：首次查词时扫描换行符建 词数组 + 行偏移数组，二分查找
     实测：script 加载 ≈210ms（11.7MB）、建索引 ≈50ms、单次查词 ≈0.0013ms
   - 全部失败/未加载时静默降级（lookup 返回 null），由上层继续走在线机翻
======================================================== */
const LocalDict = {
  state: 'idle',            // idle | loading | ready | failed
  entries: 0,
  loadMs: 0,
  indexMs: 0,
  SOURCE: 'ECDICT',
  _promise: null,
  _s: '', _words: null, _offs: null,

  _url(){
    try{ return new URL('ecdict.js', location.href).href; }catch(e){ return 'ecdict.js'; }
  },
  // 懒加载：返回 Promise<boolean>，ms 为超时（超时视为未就绪，但不阻塞调用方）
  ensure(ms){
    if(this.state === 'ready') return Promise.resolve(true);
    if(this.state === 'failed') return Promise.resolve(false);
    if(this._promise) return this._race(this._promise, ms);
    if(typeof window.ECDICT_PACKED === 'string' && window.ECDICT_PACKED.length){
      try{ this._build(); this.state = 'ready'; return Promise.resolve(true); }
      catch(e){ this.state = 'failed'; return Promise.resolve(false); }
    }
    const self = this;
    this.state = 'loading';
    this._promise = new Promise((resolve)=>{
      const t0 = performance.now();
      const s = document.createElement('script');
      s.src = this._url();
      s.async = true;
      s.onload = ()=>{
        self.loadMs = Math.round(performance.now() - t0);
        try{ self._build(); self.state = 'ready'; }
        catch(e){ self.state = 'failed'; console.warn('[LocalDict] 解析失败，降级在线翻译:', e); }
        resolve(self.state === 'ready');
      };
      s.onerror = ()=>{
        self.state = 'failed';
        console.info('[LocalDict] ecdict.js 未找到（与 HTML 同目录缺失），已降级在线翻译');
        resolve(false);
      };
      document.head.appendChild(s);
    });
    return this._race(this._promise, ms);
  },
  _race(p, ms){
    if(!ms) return p;
    const self = this;
    return Promise.race([p, new Promise(r=>setTimeout(()=>r(self.state === 'ready'), ms))]);
  },
  // 首次查词/空闲预载时构建索引
  _build(){
    const s = window.ECDICT_PACKED;
    if(typeof s !== 'string' || s.length < 100) throw new Error('ECDICT_PACKED 数据为空');
    const t0 = performance.now();
    const n = s.length, words = [], offs = [];
    let i = 0, lineStart = 0;
    while(i < n){
      if(s.charCodeAt(i) === 10){
        const tab = s.indexOf('\t', lineStart);
        if(tab > lineStart){ words.push(s.slice(lineStart, tab)); offs.push(lineStart); }
        lineStart = i + 1;
      }
      i++;
    }
    if(lineStart < n){
      const tab = s.indexOf('\t', lineStart);
      if(tab > lineStart){ words.push(s.slice(lineStart, tab)); offs.push(lineStart); }
    }
    this._s = s; this._words = words; this._offs = offs;
    this.entries = words.length;
    this.indexMs = +(performance.now() - t0).toFixed(1);
  },
  _find(w){
    const words = this._words;
    let lo = 0, hi = words.length - 1;
    while(lo <= hi){
      const mid = (lo + hi) >> 1;
      const cur = words[mid];
      if(cur === w){
        const st = this._offs[mid];
        let en = this._s.indexOf('\n', st);
        if(en < 0) en = this._s.length;
        const p = this._s.slice(st, en).split('\t');
        return { word: p[0], phonetic: p[1] || '', trans: p[2] || '', tags: p[3] || '' };
      }
      if(cur < w) lo = mid + 1; else hi = mid - 1;
    }
    return null;
  },
  // 词形变体（医学文献里复数/分词很多：arrhythmias / hemorrhages / randomized）
  _variants(w){
    const out = [w];
    const add = (x)=>{ if(x && x.length >= 3 && out.indexOf(x) < 0) out.push(x); };
    if(w.endsWith("'s") || w.endsWith('’s')) add(w.slice(0, -2));
    if(w.endsWith('ies')) add(w.slice(0, -3) + 'y');
    if(w.endsWith('ves')){ add(w.slice(0, -3) + 'f'); add(w.slice(0, -3) + 'fe'); }
    if(w.endsWith('es')) add(w.slice(0, -2));
    if(w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1));
    if(w.endsWith('ied')) add(w.slice(0, -3) + 'y');
    if(w.endsWith('ed')){ add(w.slice(0, -2)); add(w.slice(0, -1)); add(w.slice(0, -3)); }
    if(w.endsWith('ing')){
      const b = w.slice(0, -3);
      add(b); add(b + 'e');
      if(/(.)\1$/.test(b)) add(b.slice(0, -1));
    }
    if(w.endsWith('ly')) add(w.slice(0, -2));
    if(w.endsWith('ier')) add(w.slice(0, -3) + 'y');
    if(w.endsWith('er')){ add(w.slice(0, -2)); add(w.slice(0, -1)); }
    if(w.endsWith('est')){ add(w.slice(0, -3)); add(w.slice(0, -2)); }
    return out;
  },
  // 同步查词（词典就绪后 <1ms）；未就绪/未命中返回 null
  lookup(word){
    if(this.state !== 'ready' || !this._words) return null;
    const raw = String(word == null ? '' : word).trim();
    if(!raw || raw.length > 40) return null;
    const wl = raw.toLowerCase().replace(/^[^a-z]+/, '').replace(/[^a-z'’-]+$/, '');
    if(!wl) return null;
    const vs = this._variants(wl);
    for(let i = 0; i < vs.length; i++){
      const e = this._find(vs[i]);
      if(e) return e;
    }
    return null;
  },
  // 异步查词：词典尚未加载完时等待最多 ms 毫秒
  async lookupAsync(word, ms){
    const hit = this.lookup(word);
    if(hit) return hit;
    if(this.state === 'ready') return null;
    await this.ensure(ms || 1200);
    return this.lookup(word);
  },
  // 考试 / 词频标签 → 中文徽标
  tagLabels(tags){
    if(!tags) return [];
    const map = { ox:'牛津3000', zk:'中考', gk:'高考', cet4:'CET-4', cet6:'CET-6', ky:'考研',
                  toefl:'TOEFL', ielts:'IELTS', gre:'GRE', med:'医学' };
    const out = [];
    String(tags).split(/\s+/).forEach(t=>{
      if(!t) return;
      if(map[t]) out.push(map[t]);
      else if(/^c[1-5]$/.test(t)) out.push('柯林斯' + '★'.repeat(+t[1]));
      else if(/^f\d+$/.test(t)) out.push('词频前列');
    });
    return out;
  },
  // 卡片用：音标 + 标签徽标 HTML（无内容返回 ''）
  infoHtml(entry, esc){
    if(!entry) return '';
    esc = esc || ((s)=> (window.HomeView && HomeView.esc) ? HomeView.esc(s) : String(s == null ? '' : s));
    let html = '';
    if(entry.phonetic) html += `<div class="tm-dict-phon">/${esc(entry.phonetic)}/</div>`;
    const tags = this.tagLabels(entry.tags);
    if(tags.length){
      html += '<div class="tm-dict-tags">' + tags.map(t=>
        `<span class="tm-dict-tag${t === '医学' ? ' med' : ''}">${esc(t)}</span>`).join('') + '</div>';
    }
    return html;
  },
  // 空闲时预载，避免阻塞首屏
  preload(){
    if(this.state !== 'idle') return;
    const self = this;
    const run = ()=>{ self.ensure(15000); };
    if(window.requestIdleCallback) requestIdleCallback(run, { timeout: 3000 });
    else setTimeout(run, 1500);
  }
};
// 顶层 const 不会挂到 window 上，显式暴露给其它模块与调试使用
window.LocalDict = LocalDict;

