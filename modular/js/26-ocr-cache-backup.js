/* [split] 源 index.html:12588-12935 | OCR 缓存备份 OcrCacheBackup */
/* ========================================================
   OCR 缓存备份 OcrCacheBackup（方案A：导出 / 导入 JSON）
   - 导出：把 IndexedDB 中全部 'ocr:<docId>' 记录打包为 ocr-cache.json 下载
   - 导入：先校验文件标识与版本，再按 docKey（文件内容指纹）匹配现有文档，
           命中才逐份回写缓存（按页合并）与逐页文本层标记
   - 边界：只读写 OCR 缓存与 doc 的 ocr / pageTextLayer 元数据，
           不触碰 PDF 二进制、笔记与阅读进度；匹配不上、数据损坏的条目一律跳过并计数
   - 提示：全部结果通过 Toast + 设置面板状态行回显，任何异常都落到可读文案，不抛到控制台了事
========================================================*/
const OcrCacheBackup = {
  PREFIX: 'ocr:',
  KIND: 'ocr-cache',
  VERSION: 1,
  FILE_NAME: 'ocr-cache.json',
  MAX_IMPORT_BYTES: 64 * 1024 * 1024,
  _busy: false,

  _status(text){
    const el = document.getElementById('ocr-cache-status');
    if(el) el.textContent = text;
  },

  _size(bytes){
    const n = Number(bytes) || 0;
    if(n < 1024) return n + ' B';
    if(n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  },

  _shortList(list, max){
    const arr = Array.isArray(list) ? list : [];
    const n = max || 3;
    const shown = arr.slice(0, n).join('、');
    return arr.length > n ? (shown + ' 等 ' + arr.length + ' 份') : shown;
  },

  /* ==================== 导出 ==================== */
  async exportAll(){
    if(this._busy){ Toast.show('OCR 缓存操作正在进行，请稍候'); return; }
    if(typeof FStore === 'undefined' || !FStore.supported()){
      Toast.show('当前浏览器不支持 IndexedDB，无法读写 OCR 缓存');
      return;
    }
    this._busy = true;
    this._status('正在读取 OCR 缓存…');
    try{
      let keys = [];
      try{ keys = await FStore.keys(); }
      catch(e){ console.warn('读取 IndexedDB 键失败:', e); }
      const ocrKeys = (keys || []).filter(k => typeof k === 'string' && k.indexOf(this.PREFIX) === 0);
      if(!ocrKeys.length){
        this._status('没有可导出的 OCR 缓存：本机尚未对任何扫描页做过识别');
        Toast.show('当前没有可导出的 OCR 缓存');
        return;
      }
      const entries = [];
      let skipRead = 0, pageTotal = 0, rawBytes = 0;
      for(let i = 0; i < ocrKeys.length; i++){
        const key = ocrKeys[i];
        const docId = key.slice(this.PREFIX.length);
        let data = null, size = 0;
        try{
          const blob = await FStore.getBlob(key);
          if(!blob){ skipRead++; continue; }
          size = blob.size || 0;
          const txt = await blob.text();
          const obj = JSON.parse(String(txt || ''));
          if(!obj || obj.v !== 1 || !obj.pages || typeof obj.pages !== 'object'){ skipRead++; continue; }
          data = obj;
        }catch(e){
          console.warn('OCR 缓存读取失败:', key, e);
          skipRead++;
          continue;
        }
        const doc = DB.getDoc(docId);
        const pageN = Object.keys(data.pages).length;
        pageTotal += pageN;
        rawBytes += size;
        entries.push({
          docKey: doc ? DB.computeDocKey(doc) : '',
          docId: docId,
          docName: doc ? (doc.title || doc.name || '未命名文档') : '（该文档已不在文档库）',
          docType: doc ? (doc.type || '') : '',
          orphan: !doc,
          pageCount: doc ? (doc.pageCount || 0) : 0,
          pageTextLayer: (doc && Array.isArray(doc.pageTextLayer)) ? doc.pageTextLayer.slice() : [],
          ocr: (doc && doc.ocr) ? doc.ocr : null,
          dpi: data.dpi || (doc && doc.ocr && doc.ocr.dpi) || 300,
          pages: pageN,
          // 词框数据本体：导入端 _validate / _writeEntries 依赖 e.data.v / e.data.pages，
          // 缺失会导致导出文件被判为“条目全部损坏”，备份不可用
          data: data
        });
      }
      if(!entries.length){
        this._status('OCR 缓存读取失败，未能生成备份文件');
        Toast.show('OCR 缓存读取失败，未能生成备份文件');
        return;
      }
      const orphan = entries.filter(e => e.orphan).length;
      const payload = {
        app: '英语学习阅读器',
        kind: this.KIND,
        version: this.VERSION,
        exportedAt: new Date().toISOString(),
        count: entries.length,
        orphanCount: orphan,
        pageTotal: pageTotal,
        sourceBytes: rawBytes,
        entries: entries
      };
      let json = '';
      try{ json = JSON.stringify(payload); }
      catch(e){
        this._status('备份内容序列化失败：' + ((e && e.message) || e));
        Toast.show('备份内容序列化失败');
        return;
      }
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = this.FILE_NAME;
      document.body.appendChild(a);
      a.click();
      setTimeout(()=>{ try{ URL.revokeObjectURL(url); a.remove(); }catch(e){} }, 1500);
      const msg = '已导出 ' + entries.length + ' 份文档 / ' + pageTotal + ' 页 OCR 缓存（' + this._size(blob.size) + '）'
        + (skipRead ? '，跳过 ' + skipRead + ' 条读取失败' : '')
        + (orphan ? '，其中 ' + orphan + ' 份已无对应文档（仅作留存）' : '');
      this._status(msg + '。文件名：' + this.FILE_NAME);
      Toast.show(msg);
    }catch(e){
      console.warn('导出 OCR 缓存失败:', e);
      this._status('导出失败：' + ((e && e.message) || e));
      Toast.show('导出失败：' + ((e && e.message) || e));
    }finally{
      this._busy = false;
    }
  },

  /* ==================== 导入 ==================== */
  triggerImport(){
    const f = document.getElementById('ocr-cache-file');
    if(!f){ Toast.show('导入入口未就绪，请关闭设置后重新打开'); return; }
    f.value = '';
    f.click();
  },

  importFile(input){
    const file = input && input.files && input.files[0];
    if(!file) return;
    if(typeof FStore === 'undefined' || !FStore.supported()){
      Toast.show('当前浏览器不支持 IndexedDB，无法导入 OCR 缓存');
      if(input) input.value = '';
      return;
    }
    if(file.size > this.MAX_IMPORT_BYTES){
      Toast.show('文件过大（' + this._size(file.size) + '），已取消导入');
      if(input) input.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onerror = ()=>{
      Toast.show('文件读取失败，请重试');
      if(input) input.value = '';
    };
    reader.onload = ()=>{ this._applyPayload(String(reader.result || ''), input); };
    reader.readAsText(file);
  },

  // 文件级校验：只看结构，不做写入
  _validate(payload){
    if(!payload || typeof payload !== 'object' || Array.isArray(payload)){
      return { ok:false, msg:'文件内容不是 OCR 缓存备份（JSON 对象）' };
    }
    if(payload.kind !== this.KIND){
      return { ok:false, msg:'这不是本阅读器的 OCR 缓存备份文件（标识不匹配）' };
    }
    const ver = Number(payload.version) || 0;
    if(ver > this.VERSION){
      return { ok:false, msg:'备份文件版本 v' + ver + ' 高于当前支持的 v' + this.VERSION + '，请先升级阅读器版本' };
    }
    const list = Array.isArray(payload.entries) ? payload.entries : [];
    if(!list.length) return { ok:false, msg:'备份文件里没有任何 OCR 缓存条目' };
    const usable = list.filter(e => e && typeof e === 'object' && e.data && e.data.v === 1 && e.data.pages && typeof e.data.pages === 'object');
    if(!usable.length) return { ok:false, msg:'备份文件里的 OCR 缓存条目全部损坏，无法导入' };
    return { ok:true, list:usable };
  },

  async _applyPayload(text, input){
    const zero = { ok:0, miss:0, bad:0, fail:0, pages:0, missNames:[], failNames:[] };
    try{
      let payload = null;
      try{ payload = JSON.parse(text); }
      catch(e){
        this._status('导入失败：不是有效的 JSON 文件');
        Toast.show('导入失败：不是有效的 JSON 文件');
        return;
      }
      const check = this._validate(payload);
      if(!check.ok){
        this._status('导入失败：' + check.msg);
        Toast.show('导入失败：' + check.msg);
        return;
      }
      this._status('正在导入 ' + check.list.length + ' 条 OCR 缓存…');
      const stat = await this._writeEntries(check.list);
      const parts = ['成功 ' + stat.ok + ' 份（' + stat.pages + ' 页）'];
      if(stat.miss) parts.push('文档不匹配 ' + stat.miss + ' 份');
      if(stat.bad) parts.push('条目无效 ' + stat.bad + ' 份');
      if(stat.fail) parts.push('写入失败 ' + stat.fail + ' 份');
      let msg = 'OCR 缓存导入：' + parts.join(' / ');
      if(!stat.ok){
        msg += '。没有条目能匹配当前文档库（docKey 不一致），请确认备份文件与本机是否来自同一份 PDF';
        if(stat.miss) msg += '；未匹配：' + this._shortList(stat.missNames, 3);
        if(stat.fail) msg += '；写入失败：' + this._shortList(stat.failNames, 3);
      }else{
        msg += '。重新打开对应文档即生效';
        if(stat.miss){
          msg += '；未匹配：' + this._shortList(stat.missNames, 3);
        }
        if(stat.fail){
          msg += '；写入失败：' + this._shortList(stat.failNames, 3);
        }
      }
      this._status(msg + '。来源文件导出时间：' + (payload.exportedAt || '未记录'));
      Toast.show(msg);
    }catch(e){
      console.warn('导入 OCR 缓存失败:', e);
      this._status('导入失败：' + ((e && e.message) || e));
      Toast.show('导入失败：' + ((e && e.message) || e));
    }finally{
      if(input) input.value = '';
    }
  },

  // 逐条回写：docKey 匹配 → 按页合并 → 回写逐页标记
  async _writeEntries(list){
    const stat = { ok:0, miss:0, bad:0, fail:0, pages:0, missNames:[], failNames:[] };
    // 一次性建立 docKey → 文档 索引，避免逐条重复计算内容指纹
    const byKey = Object.create(null);
    (DB.data.documents || []).forEach(d => {
      try{
        const k = DB.computeDocKey(d);
        if(k && !byKey[k]) byKey[k] = d;
      }catch(e){}
    });
    let currentHit = null;
    for(let i = 0; i < list.length; i++){
      const raw = list[i];
      if(!raw || typeof raw !== 'object'){ stat.bad++; continue; }
      const docKey = String(raw.docKey || '').trim();
      const data = raw.data;
      // docKey 为空说明导出时该文档已不在库，无法安全定位，跳过而不是猜
      if(!docKey){ stat.bad++; continue; }
      if(!data || data.v !== 1 || !data.pages || typeof data.pages !== 'object'){ stat.bad++; continue; }
      const doc = byKey[docKey] || null;
      if(!doc){
        stat.miss++;
        stat.missNames.push(raw.docName || '未知文档');
        continue;
      }
      const name = raw.docName || doc.title || doc.name || docKey;
      try{
        // 按页合并：本机已有页保留，备份同页以备份为准（导入 = 恢复旧结果）
        const old = await DB.getOcrData(doc);
        let pages = data.pages;
        if(old && old.pages && typeof old.pages === 'object'){
          pages = Object.assign({}, old.pages, data.pages);
        }
        const merged = {
          v: 1,
          dpi: data.dpi || (old && old.dpi) || (doc.ocr && doc.ocr.dpi) || 300,
          at: Date.now(),
          pages: pages
        };
        const wrote = await DB.putOcrData(doc, merged);
        if(!wrote) throw new Error('IndexedDB 写入失败');
        this._restoreMeta(doc, raw, merged);
        stat.ok++;
        stat.pages += Object.keys(data.pages).length;
        if(ReaderView.currentDoc && ReaderView.currentDoc.id === doc.id) currentHit = merged;
      }catch(e){
        console.warn('导入 OCR 缓存失败:', docKey, e);
        stat.fail++;
        stat.failNames.push(name);
      }
    }
    // 文档元数据统一落库一次，避免逐条 save 触发多次全量序列化
    if(stat.ok > 0){
      try{ DB.save(); }
      catch(e){
        console.warn('导入后保存文档元数据失败:', e);
        Toast.show('OCR 缓存已写入，但文档元数据保存失败（可能是存储空间不足），请刷新后确认');
      }
      // 当前正在阅读的文档：同步内存里的 OCR 状态，切页 / 重开即按缓存重建文本层
      if(currentHit){
        try{
          const st = ReaderView._ocrState();
          st.pages = Object.assign({}, st.pages, currentHit.pages);
          st.dirty = true;
          ReaderView._refreshOcrNotice();
        }catch(e){ console.warn('同步当前文档 OCR 状态失败:', e); }
      }
    }
    return stat;
  },

  // 回写页面文本层标记与 doc.ocr 概要（与 ReaderView._syncOcrMeta 的语义保持一致）
  _restoreMeta(doc, raw, merged){
    if(!doc || !merged || !merged.pages) return;
    const pageNums = Object.keys(merged.pages).map(n => parseInt(n, 10)).filter(n => n > 0);
    const maxPage = pageNums.length ? Math.max.apply(null, pageNums) : 0;
    const total = doc.pageCount || raw.pageCount || maxPage || 0;
    let flags = Array.isArray(doc.pageTextLayer) ? doc.pageTextLayer.slice() : [];
    if(total > 0){
      while(flags.length < total) flags.push(false);
      if(flags.length > total) flags = flags.slice(0, total);
    }
    if(Array.isArray(raw.pageTextLayer)){
      const src = raw.pageTextLayer;
      for(let i = 0; i < src.length && i < flags.length; i++){
        if(src[i]) flags[i] = true;
      }
    }
    pageNums.forEach(n => { if(n - 1 >= 0 && n - 1 < flags.length) flags[n - 1] = true; });
    doc.pageTextLayer = flags;
    const donePages = flags.filter(Boolean).length;
    const base = (raw.ocr && typeof raw.ocr === 'object') ? raw.ocr : (doc.ocr || {});
    doc.ocr = Object.assign({}, base, {
      engine: base.engine || 'rapidocr',
      dpi: merged.dpi || base.dpi || 300,
      donePages: donePages,
      totalPages: total || base.totalPages || 0,
      updatedAt: Date.now(),
      importedAt: Date.now()
    });
    if(total > 0 && donePages >= total){
      doc.isScanned = false;
      doc.hasTextLayer = true;
      doc.isMixedPdf = false;
    }else if(donePages > 0){
      doc.isScanned = false;
      doc.isMixedPdf = true;
    }
  }
};

