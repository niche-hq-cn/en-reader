/* [split] 源 index.html:1513-1679 | 数据层：文件存储 FStore（IndexedDB 承载 PDF 二进制） */
/* ========================================================
   文件存储层 FStore - IndexedDB 承载 PDF 原始二进制
   - 库 paperreader_fs / 表 files，记录结构 { key, blob, size, at }
   - localStorage 只保留轻量元数据（文档列表 / 词库 / 设置 / 进度）
   - IndexedDB 不可用（隐私模式、被禁用）时由调用方回落旧 base64 方案
========================================================*/
const FStore = {
  DB_NAME: 'paperreader_fs',
  STORE: 'files',
  VERSION: 1,
  _dbPromise: null,
  supported(){
    try{ return typeof indexedDB !== 'undefined' && !!indexedDB; }catch(e){ return false; }
  },
  open(){
    if(!this.supported()) return Promise.reject(new Error('IndexedDB 不可用'));
    if(this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      let req;
      try{ req = indexedDB.open(this.DB_NAME, this.VERSION); }
      catch(e){ return reject(e); }
      req.onupgradeneeded = () => {
        const db = req.result;
        if(!db.objectStoreNames.contains(this.STORE)){
          db.createObjectStore(this.STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // 其他标签页升级版本时主动释放连接，避免阻塞
        db.onversionchange = () => { try{ db.close(); }catch(e){} FStore._dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
      req.onblocked = () => reject(new Error('IndexedDB 被其他标签页占用'));
    });
    return this._dbPromise;
  },
  async put(key, blob){
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx;
      try{ tx = db.transaction(this.STORE, 'readwrite'); }
      catch(e){ return reject(e); }
      tx.oncomplete = () => resolve({ key, size: (blob && blob.size) || 0 });
      tx.onerror = () => reject(tx.error || new Error('IndexedDB 写入失败'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 写入被中断'));
      try{
        tx.objectStore(this.STORE).put({ key, blob, size: (blob && blob.size) || 0, at: Date.now() });
      }catch(e){ try{ tx.abort(); }catch(_){} reject(e); }
    });
  },
  async get(key){
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx, rec = null;
      try{ tx = db.transaction(this.STORE, 'readonly'); }
      catch(e){ return reject(e); }
      let req;
      try{ req = tx.objectStore(this.STORE).get(key); }
      catch(e){ return reject(e); }
      req.onsuccess = () => { rec = req.result || null; };
      req.onerror = () => reject(req.error || new Error('IndexedDB 读取失败'));
      tx.oncomplete = () => resolve(rec);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 读取中断'));
    });
  },
  async getBlob(key){
    const rec = await this.get(key);
    return (rec && rec.blob) ? rec.blob : null;
  },
  async has(key){
    try{ const rec = await this.get(key); return !!(rec && rec.blob); }
    catch(e){ return false; }
  },
  async delete(key){
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx;
      try{ tx = db.transaction(this.STORE, 'readwrite'); }
      catch(e){ return reject(e); }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB 删除失败'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 删除被中断'));
      try{ tx.objectStore(this.STORE).delete(key); }
      catch(e){ try{ tx.abort(); }catch(_){} reject(e); }
    });
  },
  async keys(){
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx, out = [];
      try{ tx = db.transaction(this.STORE, 'readonly'); }
      catch(e){ return reject(e); }
      let req;
      try{ req = tx.objectStore(this.STORE).getAllKeys(); }
      catch(e){ return reject(e); }
      req.onsuccess = () => { out = req.result || []; };
      req.onerror = () => reject(req.error || new Error('IndexedDB 列举失败'));
      tx.oncomplete = () => resolve(out);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 列举中断'));
    });
  },
  async clear(){
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx;
      try{ tx = db.transaction(this.STORE, 'readwrite'); }
      catch(e){ return reject(e); }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB 清空失败'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 清空被中断'));
      try{ tx.objectStore(this.STORE).clear(); }
      catch(e){ try{ tx.abort(); }catch(_){} reject(e); }
    });
  },
  /* 持久化存储授权：申请 navigator.storage.persist()，
     避免浏览器在磁盘紧张时按 LRU 清理 IndexedDB（PDF 原版、扫描页 OCR 缓存均在其中）。
     幂等：已授权直接返回 already:true；不支持或用户拒绝时静默降级，不影响任何功能。

     实机结论（2026-11-27，Edge headless，源 http://127.0.0.1:8790 与 file:// 均同）：
     两种源都返回 denied —— Chromium 的 persist 判定取决于站点参与度/安装状态，
     本地页面拿不到授权。因此不能依赖它保护 OCR 缓存，只作尽力申请。
     申请结果记录在 _persistState，供 OCR 提示条做一次低调风险告知。 */
  async requestPersist(){
    try{
      if(typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist){
        this._persistState = 'unsupported';
        return { ok:false, reason:'unsupported' };
      }
      let already = false;
      try{ if(navigator.storage.persisted) already = await navigator.storage.persisted(); }catch(e){}
      if(already){ this._persistState = 'granted'; return { ok:true, already:true, persisted:true }; }
      const granted = await navigator.storage.persist();
      this._persistState = granted ? 'granted' : 'denied';
      return { ok: !!granted, already:false, persisted: !!granted, reason: granted ? '' : 'denied' };
    }catch(e){
      this._persistState = 'error';
      return { ok:false, reason:'error', error:String((e && e.message) || e) };
    }
  },
  // 持久化授权状态：pending（尚未申请）/ granted / denied / unsupported / error
  getPersistState(){ return this._persistState || 'pending'; },
  // 容量估算：navigator.storage.estimate()，不可用时返回 supported:false
  async usage(){
    const MB = 1024 * 1024;
    try{
      if(!navigator.storage || !navigator.storage.estimate){
        return { supported:false, usage:0, quota:0, free:0, usageMB:0, quotaMB:0, freeMB:0 };
      }
      const est = await navigator.storage.estimate();
      const quota = est.quota || 0;
      const usage = est.usage || 0;
      const free = Math.max(quota - usage, 0);
      return {
        supported: quota > 0,
        usage, quota, free,
        usageMB: +(usage / MB).toFixed(2),
        quotaMB: +(quota / MB).toFixed(2),
        freeMB: +(free / MB).toFixed(2)
      };
    }catch(e){
      return { supported:false, usage:0, quota:0, free:0, usageMB:0, quotaMB:0, freeMB:0, error:String((e && e.message) || e) };
    }
  }
};

