/* [split] 源 index.html:4175-4400 | 离线翻译引擎接入层 OfflineMT */
/* ========================================================
   离线翻译引擎接入层 OfflineMT（路径A + 路径B 并存）
   - 引擎组件：同目录「离线翻译引擎\」，双击 output 目录下的「一键启动阅读器.bat」后（该脚本会自动拉起本引擎）
     本地静态服务 http://127.0.0.1:8790 提供页面与模型资源
   - 该服务只托管静态文件、没有 HTTP 翻译 API，所以真正的推理放在它页面内的
     隐藏 iframe（offline-worker.html）里跑 transformers.js，主页面用
     postMessage 通信：ping/pong 握手 + translate/result 请求应答
   - 探测全程静默：失败只把状态标为「未启动」，绝不阻塞首屏/阅读/收藏/编辑
   - 状态机：idle | probing | loading | ready | failed | off
======================================================== */
const OfflineMT = {
  URL: 'http://127.0.0.1:8790/offline-worker.html',
  KEY: 'reader:offlineMT:enabled',
  D_MODEL_LOAD: 90000,   // 模型加载上限（单线程实测 24s，4 线程 3s）
  state: 'idle',
  enabled: true,
  loadMs: 0,
  lastMs: 0,
  error: '',
  _frame: null,
  _waiters: {},
  _seq: 0,
  _probing: false,
  _pong: false,
  _bound: false,
  _loadTimer: null,
  _pend: null,

  init(){
    try{
      const v = localStorage.getItem(this.KEY);
      this.enabled = (v === null ? true : v === '1');
    }catch(e){}
    this._bindMsg();
    if(!this.enabled){ this.state = 'off'; this.syncUI(); return; }
    const self = this;
    const run = ()=>{ self.probe(); };
    // 空闲后再探测，绝不占用首屏时间
    if(window.requestIdleCallback) requestIdleCallback(run, { timeout: 4000 });
    else setTimeout(run, 2500);
  },
  _bindMsg(){
    if(this._bound) return;
    this._bound = true;
    const self = this;
    window.addEventListener('message', (ev)=>{
      const d = ev.data || {};
      if(d.type === 'offline-mt-pong'){
        self._pong = true;
        if(d.ready && !(self.state === 'ready')){ self.state = 'ready'; self.loadMs = d.loadMs || 0; }
        else if(self.state !== 'ready'){ self.state = d.error ? 'failed' : 'loading'; if(d.error) self.error = d.error; }
        self.syncUI();
        return;
      }
      if(d.type === 'offline-mt-ready'){
        self.state = 'ready'; self.loadMs = d.loadMs || 0; self.error = '';
        self._clearLoadTimer(); self.syncUI(); return;
      }
      if(d.type === 'offline-mt-failed'){
        self.state = 'failed'; self.error = d.error || '引擎加载失败';
        self._clearLoadTimer(); self.syncUI(); return;
      }
      if(d.type === 'offline-mt-result'){
        const w = self._waiters[d.id];
        if(!w) return;
        delete self._waiters[d.id];
        clearTimeout(w.timer);
        if(d.error) w.res({ ok:false, error:d.error });
        else { self.lastMs = d.ms || 0; w.res({ ok:true, text:String(d.text || ''), ms:d.ms || 0 }); }
      }
    });
  },
  _clearLoadTimer(){ if(this._loadTimer){ clearTimeout(this._loadTimer); this._loadTimer = null; } },
  isReady(){ return this.state === 'ready'; },
  _ensureFrame(){
    if(this._frame && this._frame.parentNode) return;
    const f = document.createElement('iframe');
    f.id = 'offline-mt-frame';
    f.title = '离线翻译引擎工作页（隐藏）';
    f.setAttribute('aria-hidden', 'true');
    f.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;border:0;pointer-events:none;';
    f.src = this.URL + (this.URL.indexOf('?') < 0 ? '?' : '&') + '_t=' + Date.now();
    document.body.appendChild(f);
    this._frame = f;
  },
  _dropFrame(){
    if(this._frame && this._frame.parentNode) this._frame.parentNode.removeChild(this._frame);
    this._frame = null;
  },
  _ping(){
    const f = this._frame;
    if(!f || !f.contentWindow) return;
    try{ f.contentWindow.postMessage({ type:'offline-mt-ping' }, '*'); }catch(e){}
  },
  // 静默探测 127.0.0.1:8790：3.2s 内无任何回应即判定「未启动」，不抛错
  probe(){
    if(!this.enabled){ this.state = 'off'; this.syncUI(); return Promise.resolve(false); }
    if(this._probing) return this._pend || Promise.resolve(this.state === 'ready');
    this._probing = true;
    this._pong = false;
    this.error = '';
    this.state = 'probing';
    this.syncUI();
    try{ this._ensureFrame(); }catch(e){ this.state = 'failed'; this.error = '无法创建引擎容器'; this._probing = false; this.syncUI(); return Promise.resolve(false); }
    this._ping();
    this._clearLoadTimer();
    this._loadTimer = setTimeout(()=>{
      if(this.state === 'loading' || this.state === 'probing'){ this.state = 'failed'; this.error = '引擎加载超时'; this.syncUI(); }
    }, this.D_MODEL_LOAD);
    this._pend = new Promise((res)=>{
      let ticks = 0;
      const finish = (ok)=>{ this._probing = false; res(ok); };
      const tick = ()=>{
        if(this.state === 'ready'){ finish(true); return; }
        if(this.state === 'failed' && this._pong){ finish(false); return; }
        if(ticks++ >= 8){
          if(!this._pong){
            this.state = 'failed';
            this.error = '本地服务未响应';
            this._clearLoadTimer();
            this.syncUI();
          }
          finish(this.state === 'ready');
          return;
        }
        this._ping();
        setTimeout(tick, 400);
      };
      tick();
    });
    return this._pend;
  },
  _waitReady(ms){
    const self = this;
    return new Promise((res)=>{
      const t0 = Date.now();
      const chk = ()=>{
        if(self.state === 'ready'){ res(true); return; }
        if(self.state === 'failed' || self.state === 'off' || self.state === 'idle'){ res(false); return; }
        if(Date.now() - t0 >= ms){ res(false); return; }
        setTimeout(chk, 200);
      };
      chk();
    });
  },
  // 调用离线 MT；任何异常/超时都返回 {ok:false}，绝不抛错、绝不卡住上层
  async translate(text, timeout){
    timeout = timeout || 9000;
    if(!this.enabled) return { ok:false, error:'离线引擎已关闭' };
    if(this.state === 'loading' || this.state === 'probing' || this.state === 'idle'){
      await this._waitReady(Math.min(8000, timeout));
    }
    if(this.state !== 'ready') return { ok:false, error: this.error || '离线引擎未就绪' };
    const f = this._frame;
    if(!f || !f.contentWindow) return { ok:false, error:'引擎容器不可用' };
    const id = ++this._seq;
    const self = this;
    return new Promise((res)=>{
      let settled = false;
      const finish = (r)=>{ if(settled) return; settled = true; res(r); };
      const timer = setTimeout(()=>{
        delete self._waiters[id];
        finish({ ok:false, error:'离线翻译超时（' + Math.round(timeout/1000) + 's）' });
      }, timeout);
      this._waiters[id] = { res: finish, timer };
      try{
        f.contentWindow.postMessage({ type:'offline-mt-translate', id, text:String(text) }, '*');
      }catch(e){
        delete this._waiters[id];
        clearTimeout(timer);
        finish({ ok:false, error:'发送失败' });
      }
    });
  },
  // 失败提示文案（含启动指引），供 Translator / FreeTrans 共用
  hint(){
    if(this.state === 'ready') return '（在线翻译不可用，离线引擎也未返回有效译文，请稍后重试）';
    return '（未获取到译文：在线翻译不可用，且离线引擎未启动。双击 output 目录下的「一键启动阅读器.bat」即可启用完全离线的句子翻译）';
  },
  label(){
    switch(this.state){
      case 'ready':   return '离线引擎：已就绪' + (this.loadMs ? '（加载 ' + (this.loadMs/1000).toFixed(1) + 's）' : '');
      case 'loading': return '离线引擎：加载中…';
      case 'probing': return '离线引擎：检测中…';
      case 'off':     return '离线引擎：已关闭';
      case 'failed':  return '离线引擎：未启动';
      default:        return '离线引擎：未探测';
    }
  },
  dotClass(){
    if(this.state === 'ready') return 'ready';
    if(this.state === 'loading' || this.state === 'probing') return 'loading';
    if(this.state === 'failed') return 'failed';
    return 'off';
  },
  toggle(on){
    this.enabled = !!on;
    try{ localStorage.setItem(this.KEY, this.enabled ? '1' : '0'); }catch(e){}
    if(!this.enabled){
      this.state = 'off';
      this._clearLoadTimer();
      this._dropFrame();
      this.syncUI();
      return;
    }
    this.state = 'idle';
    this.syncUI();
    this.probe();
  },
  // 同步「悬浮窗一行状态」与「设置区状态」
  syncUI(){
    const cls = this.dotClass();
    const dot = document.getElementById('ft-eng-dot');
    if(dot) dot.className = 'ft-eng-dot ' + cls;
    const txt = document.getElementById('ft-eng-text');
    if(txt) txt.textContent = this.label();
    const sw = document.getElementById('settings-off-enable');
    if(sw) sw.checked = this.enabled;
    const sst = document.getElementById('settings-off-status');
    if(sst){ sst.textContent = this.label(); sst.className = 'settings-hint off-state-' + cls; }
    const rb = document.getElementById('settings-off-retry');
    if(rb) rb.disabled = !this.enabled || this.state === 'probing';
  }
};
window.OfflineMT = OfflineMT;

