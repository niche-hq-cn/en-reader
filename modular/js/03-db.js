/* [split] 源 index.html:1680-2246 | 数据层：DB（localStorage 管理） */
/* ========================================================
   数据层 DB - localStorage 管理
========================================================*/
const DB = {
  KEY: 'paperreader_data',
  data: null,
  load(){
    try{
      const raw = localStorage.getItem(this.KEY);
      this.data = raw ? JSON.parse(raw) : null;
    }catch(e){ this.data = null; }
    if(!this.data){
      this.data = { folders:[], documents:[], notes:[], settings:{mode:'intensive', aiConfig:{}} };
      this.save();
    }
    // 确保 aiConfig 存在
    if(!this.data.settings.aiConfig){
      this.data.settings.aiConfig = {};
    }
    // 词根词缀库：旧数据无该字段时补空数组，内置词条由 RootLexicon.init() 合并注入
    if(!Array.isArray(this.data.roots)){
      this.data.roots = [];
    }
    // 复习批次自定义名称（需求2）：{ [batchId]: {name, at} }
    // 只存用户起的名字，分批结果本身依旧是派生数据，可随时由词库重建
    if(!this.data.batchNames || typeof this.data.batchNames !== 'object' || Array.isArray(this.data.batchNames)){
      this.data.batchNames = {};
    }
    // 复习体系元信息：仅记录初始化扫描结果（分批结果本身是派生数据，随时可由词库重建，不落库）
    // 结构 { version, initAt, batchGapMs, imported, skipped }，方便后续升级算法时按 version 迁移
    if(!this.data.reviewMeta || typeof this.data.reviewMeta !== 'object'){
      this.data.reviewMeta = { version:1, initAt:0, batchGapMs:2*60*60*1000, imported:0, skipped:0 };
    }
    return this.data;
  },
  _saveTimer: null,
  _saveWarned: false,
  // 迁移进行中挂起回写：此时内存里还带着待迁移的 pdfData 字符串，写回会立刻撞 localStorage 配额
  _holdSave: false,
  _rawSave(){
    localStorage.setItem(this.KEY, JSON.stringify(this.data));
  },
  save(){
    if(this._holdSave) return;
    this._rawSave();
  },
  _isQuotaError(e){
    return !!(e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      /quota|exceed|空间不足/i.test(String(e.message || ''))));
  },
  _quotaTip(msg){
    if(this._saveWarned) return;
    this._saveWarned = true;
    try{ Toast.show(msg || '存储空间不足，本次改动未能保存，请删除部分文档后再试'); }catch(_){}
    setTimeout(()=>{ this._saveWarned = false; }, 8000);
  },
  // 防抖异步保存：非关键路径（编辑翻译等）使用，避免同步序列化大对象阻塞主线程
  saveSoon(){
    if(this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(()=>{
      this._saveTimer = null;
      try{ this.save(); }
      catch(e){
        // 落库失败（配额满 / 隐私模式）不应把异常抛到全局
        console.warn('数据落库失败:', e);
        if(this._isQuotaError(e)){
          this._quotaTip('存储空间不足，文档列表与笔记未能保存，请删除部分文档后重试');
        }else if(!this._saveWarned){
          this._saveWarned = true;
          try{ Toast.show('本地数据保存失败：' + ((e && e.message) || '未知错误')); }catch(_){}
        }
      }
    }, 300);
  },
  // 立即冲刷待保存数据（页面卸载等即时场景）
  flushSave(){
    if(this._saveTimer){ clearTimeout(this._saveTimer); this._saveTimer = null; }
    if(this._rootsTimer){ clearTimeout(this._rootsTimer); this._rootsTimer = null; }
    try{ this.save(); }
    catch(e){
      console.warn('强制保存失败:', e);
      if(this._isQuotaError(e)) this._quotaTip('存储空间不足，退出前的改动未能保存，请删除部分文档后重试');
    }
  },
  /* ===== PDF 原始二进制：IndexedDB 优先，localStorage 旧 base64 兜底 =====
     元数据字段：pdfStored=1 / pdfKey=IndexedDB 主键 / pdfSize=字节数
     旧数据字段：pdfData=base64 字符串（迁移完成后会被剔除） */
  hasPdf(doc){
    if(!doc) return false;
    if(doc.pdfStored && doc.pdfKey) return true;
    return typeof doc.pdfData === 'string' && doc.pdfData.length > 0;
  },
  pdfKeyOf(doc){
    if(!doc) return '';
    if(doc.pdfKey) return doc.pdfKey;
    return 'pdf:' + (doc.docKey || this.computeDocKey(doc) || doc.id || '');
  },
  base64ToBlob(b64, mime){
    const pure = String(b64 || '').replace(/^data:[^,]*,/, '');
    const bin = atob(pure);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for(let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || 'application/pdf' });
  },
  // ===== OCR 结果持久化（扫描页文字层）=====
  // 设计：与 PDF 二进制共用 FStore（IndexedDB / files store），不新开 store、不升版本，
  //       key = 'ocr:<docId>'，value 为 JSON Blob。删除文档时随 PDF 一并清理。
  // 结构：{ v:1, dpi:300, at:时间戳, pages:{ "页码": { lines:[{t:整行文本, b:[x0,y0,x1,y1],
  //       w:[{w:词, x0,y0,x1,y1}, ...]}], at:时间戳 } } }
  //       b / x0..y1 均为 OCR 栅格图像的像素坐标，读取时按 72/dpi*viewport.scale 映射到屏幕。
  // 体积：单页约 8~14KB JSON（300dpi A4 约 300 词），200 页约 2MB，远低于 IndexedDB 配额。
  ocrKeyOf(doc){ return (doc && doc.id) ? ('ocr:' + doc.id) : ''; },
  async putOcrData(doc, data){
    if(!doc || !doc.id) return false;
    if(!FStore.supported()) return false;
    try{
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      await FStore.put(this.ocrKeyOf(doc), blob);
      // 【v29】写入成功即同步更新启动自检用的缓存键集合，避免徽标一直停在「缓存缺失」
      try{ if(typeof OcrAuto !== 'undefined') OcrAuto.noteCache(doc.id, true); }catch(e){}
      return true;
    }catch(e){ console.warn('OCR 结果写入 IndexedDB 失败:', e); return false; }
  },
  async getOcrData(doc){
    if(!doc || !doc.id || !FStore.supported()) return null;
    try{
      const blob = await FStore.getBlob(this.ocrKeyOf(doc));
      if(!blob) return null;
      const obj = JSON.parse(await blob.text());
      if(!obj || typeof obj !== 'object') return null;
      // 【v27 修复】旧实现要求 obj.v 严格 === 1（数字），一旦缓存里的版本号是字符串 "1"
      // 或缺失 v 字段，整份缓存就被判为无效而静默丢弃 → 重开文档必须重新识别。
      // 这里改为对版本宽容（缺失/字符串按 1 处理），只要 pages 是对象就复用。
      const ver = Number(obj.v == null ? 1 : obj.v);
      if(!(ver >= 1) || !obj.pages || typeof obj.pages !== 'object') return null;
      if(ver !== 1) obj.v = ver;
      return obj;
    }catch(e){ console.warn('OCR 结果读取失败:', e); return null; }
  },
  async deleteOcrData(doc){
    if(!doc || !doc.id || !FStore.supported()) return false;
    try{ await FStore.delete(this.ocrKeyOf(doc)); try{ if(typeof OcrAuto !== 'undefined') OcrAuto.noteCache(doc.id, false); }catch(e2){} return true; }catch(e){ return false; }
  },
  // 写入 PDF 二进制并回填元数据字段（调用方负责 save）
  async putPdfBlob(doc, blob){
    if(!doc) throw new Error('文档不存在');
    if(!blob) throw new Error('PDF 数据为空');
    if(!FStore.supported()) throw new Error('当前浏览器不支持 IndexedDB');
    const key = this.pdfKeyOf(doc);
    await FStore.put(key, blob);
    doc.pdfKey = key;
    doc.pdfSize = blob.size || 0;
    doc.pdfStored = 1;
    return key;
  },
  // 读取 PDF 原始数据（ArrayBuffer）；IndexedDB 不可用时回落旧 base64
  async getPdfBuffer(doc){
    if(!doc) return null;
    if(doc.pdfStored && doc.pdfKey){
      try{
        const blob = await FStore.getBlob(doc.pdfKey);
        if(blob) return await blob.arrayBuffer();
        console.warn('IndexedDB 中未找到 PDF 二进制，尝试旧数据兜底:', doc.pdfKey);
      }catch(e){ console.warn('从 IndexedDB 读取 PDF 失败:', e); }
    }
    if(typeof doc.pdfData === 'string' && doc.pdfData){
      try{ return FolderView.base64ToArrayBuffer(doc.pdfData); }
      catch(e){ console.warn('解析 localStorage 旧 base64 失败:', e); }
    }
    return null;
  },
  async deletePdfBlob(doc){
    const key = doc && (doc.pdfKey || '');
    if(!key || !FStore.supported()) return false;
    try{ await FStore.delete(key); return true; }
    catch(e){ console.warn('清理 IndexedDB 中的 PDF 失败:', e); return false; }
  },
  // 导入前配额预检：剩余空间不足时返回 ok:false，调用方必须中止导入
  async precheckQuota(bytes){
    const need = Number(bytes) || 0;
    // 预留：二进制本体 + 25% 余量 + 512KB（文本、词库、进度等元数据同样要落盘）
    const reserve = Math.round(need * 1.25) + 512 * 1024;
    const info = await FStore.usage();
    if(!info.supported || !info.quota) return { ok:true, info, need: reserve, reason:'no-quota-api' };
    return { ok: info.free >= reserve, info, need: reserve };
  },
  async getStorageInfo(){
    const info = await FStore.usage();
    let lsBytes = 0;
    try{ const raw = localStorage.getItem(this.KEY); lsBytes = raw ? raw.length * 2 : 0; }catch(e){}
    let idbKeys = 0;
    try{ if(FStore.supported()) idbKeys = (await FStore.keys()).length; }catch(e){}
    let persisted = false;
    try{ if(navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted(); }catch(e){}
    return Object.assign({}, info, { lsBytes, idbKeys, idbSupported: FStore.supported(), persisted });
  },
  /* 旧数据自动迁移：localStorage 内带 pdfData(base64) 的文档逐条写入 IndexedDB，
     每成功一条才剔除旧字段（先写成功再删，失败可回退且不丢原数据），
     全部成功并落盘后写标记，避免重复迁移 */
  async migratePdfToFs(){
    const FLAG = 'paperreader_fs_migrated_v1';
    try{ if(localStorage.getItem(FLAG) === '1') return { skipped:true }; }catch(e){}
    const docs = (this.data && this.data.documents || []).filter(d => d && typeof d.pdfData === 'string' && d.pdfData.length);
    if(!docs.length){ try{ localStorage.setItem(FLAG, '1'); }catch(e){} return { skipped:true, total:0 }; }
    if(!FStore.supported()) return { ok:false, reason:'no-idb', total:docs.length };
    this._holdSave = true;
    let ok = 0, fail = 0;
    for(const d of docs){
      try{
        const key = this.pdfKeyOf(d);
        const blob = this.base64ToBlob(d.pdfData);
        await FStore.put(key, blob);
        d.pdfStored = 1;
        d.pdfKey = key;
        d.pdfSize = blob.size || 0;
        delete d.pdfData;
        ok++;
      }catch(e){
        // 单条失败只回退该条：保留 localStorage 中的 pdfData，阅读原版视图仍可用
        console.warn('PDF 迁移失败，保留原数据:', e);
        fail++;
      }
    }
    this._holdSave = false;
    let saved = true;
    try{ this.save(); }
    catch(e){ saved = false; console.warn('迁移后保存元数据失败（下次加载会重试迁移）:', e); }
    if(fail === 0 && saved){ try{ localStorage.setItem(FLAG, '1'); }catch(e){} }
    return { ok, fail, total: docs.length, flag: fail === 0 && saved };
  },
  /* ===== 文档稳定标识 docKey =====
     进度/收藏等持久化必须按「文档内容指纹」而不是临时 id 来区分：
     原实现用 'd'+Date.now() 作为 id，同一份文件重新导入就会换 id，
     历史阅读进度因此全部失效（需求1的核心断点）。
     指纹 = 类型 + 文件名 + 内容长度 + 首尾内容哈希（纯字符串运算，微秒级，不阻塞） */
  fnv1a(str){
    let h = 0x811c9dc5;
    const s = String(str || '');
    const step = s.length > 8192 ? 7 : 1;   // 长文本抽样，保证大文件也不卡
    for(let i = 0; i < s.length; i += step){
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(36);
  },
  computeDocKey(doc){
    if(!doc) return '';
    if(doc.docKey) return doc.docKey;
    const type = doc.type || 'txt';
    const name = String(doc.name || doc.title || '').toLowerCase();
    let basis = '';
    if(doc.pdfData && typeof doc.pdfData === 'string'){
      basis = 'pdf:' + doc.pdfData.length + ':' + this.fnv1a(doc.pdfData.slice(0, 2048));
    }else if(doc.rawHtml){
      basis = 'html:' + doc.rawHtml.length + ':' + this.fnv1a(doc.rawHtml.slice(0, 2048));
    }else{
      const c = String(doc.content || '');
      basis = 'txt:' + c.length + ':' + this.fnv1a(c.slice(0, 4096)) + ':' + this.fnv1a(c.slice(-4096));
    }
    return 'k:' + type + ':' + name + ':' + basis;
  },
  findDocByKey(key){
    if(!key) return null;
    return (this.data.documents || []).find(d => this.computeDocKey(d) === key) || null;
  },
  /* ===== 词根词缀库存储：防抖异步落库 + 写前快照（失败可回滚，不丢用户条目） ===== */
  // v32 修复：原实现在 roots 缺失时返回一个临时空数组，后续 push 会写进这个一次性数组并丢失，
  // 导致「内置词条补齐」静默失败、库里只剩残缺条目。改为先落字段引用再返回。
  getRoots(){
    if(!Array.isArray(this.data.roots)) this.data.roots = [];
    return this.data.roots;
  },
  _rootsTimer:null,
  _rootsSnapshot:null,
  addRootEntry(entry){
    this._rootsSnapshot = this.getRoots().map(r => Object.assign({}, r));
    this.getRoots().push(entry);
    this.saveRootsSoon();
    return entry;
  },
  updateRootEntry(id, patch){
    const r = this.getRoots().find(x => x.id === id);
    if(!r) return null;
    this._rootsSnapshot = this.getRoots().map(x => Object.assign({}, x));
    Object.assign(r, patch);
    this.saveRootsSoon();
    return r;
  },
  deleteRootEntry(id){
    this._rootsSnapshot = this.getRoots().map(x => Object.assign({}, x));
    this.data.roots = this.getRoots().filter(x => x.id !== id);
    this.saveRootsSoon();
  },
  // 400ms 防抖：连续添加多个词根只落库一次，不阻塞输入/匹配
  saveRootsSoon(){
    if(this._rootsTimer) clearTimeout(this._rootsTimer);
    this._rootsTimer = setTimeout(() => {
      this._rootsTimer = null;
      try{
        this.save();
        this._rootsSnapshot = null;
      }catch(e){
        console.warn('词根词缀库保存失败，已回滚本次改动:', e);
        const snapLen = this._rootsSnapshot ? this._rootsSnapshot.length : 0;
        if(this._rootsSnapshot){
          this.data.roots = this._rootsSnapshot;
          this._rootsSnapshot = null;
        }
        // v32：回滚后重建索引；rebuild 内部会补齐内置词条（内存生效、不落盘），
        // 保证存储空间不足时词根库仍能完整查看与检索，不会退化成残缺库
        if(window.RootLexicon) { try{ RootLexicon.rebuild(); }catch(err){} }
        if(window.Toast) Toast.show('词根库保存失败' + (snapLen ? '，已回滚到 ' + snapLen + ' 条' : '') + '，请检查存储空间');
      }
    }, 400);
  },
  // 统一更新设置
  updateSettings(partial){
    this.data.settings = { ...this.data.settings, ...partial };
    this.save();
  },
  // 文件夹
  getFolders(){ return this.data.folders; },
  addFolder(name){
    const f = { id:this.nextId('f'), name, createdAt:Date.now() };
    this.data.folders.push(f); this.save(); return f;
  },
  updateFolder(id, name){
    const f = this.data.folders.find(x=>x.id===id);
    if(f){ f.name=name; this.save(); }
  },
  deleteFolder(id){
    this.data.folders = this.data.folders.filter(x=>x.id!==id);
    this.data.documents = this.data.documents.filter(x=>x.folderId!==id);
    this.save();
  },
  // 文档
  getDocs(folderId){ return this.data.documents.filter(x=>x.folderId===folderId); },
  getDoc(id){ return this.data.documents.find(x=>x.id===id); },
  // 唯一 id 生成器：Date.now() 在批量导入/同一毫秒内会重复，追加自增序号保证唯一
  _idSeq: 0,
  nextId(prefix){
    this._idSeq = (this._idSeq + 1) % 10000;
    return (prefix || 'd') + Date.now() + String(this._idSeq).padStart(3, '0');
  },
  addDoc(doc){
    // 同一份文件（类型+文件名+内容指纹一致）重复导入时复用旧记录：
    // 保留旧 id 与 readProgress/sentenceData，使历史阅读进度不会因重新导入而失效
    const key = this.computeDocKey(doc);
    const same = this.data.documents.find(d => this.computeDocKey(d) === key);
    if(same){
      // pdfData 只作为迁移兜底字段，重复导入时不再回写（二进制已交 IndexedDB 保管）
      ['content','paragraphs','rawHtml','type','title','wordCount','pdfStored','pdfKey','pdfSize',
       'pageCount','isScanned','hasTextLayer','pageTextLayer','textPageCount','isMixedPdf','ocr'].forEach(k => {
        if(doc[k] !== undefined) same[k] = doc[k];
      });
      if(doc.folderId) same.folderId = doc.folderId;
      same.docKey = key;
      same.updatedAt = Date.now();
      this.saveSoon();
      return same;
    }
    doc.id = DB.nextId('d');
    doc.createdAt = Date.now();
    doc.docKey = key;
    doc.readProgress = { paraIdx:0, sentIdx:0, percent:0 };
    // 文档元数据：年份、标题
    if(doc.year === undefined) doc.year = '';
    if(doc.studyType === undefined) doc.studyType = '';
    if(doc.titleCn === undefined) doc.titleCn = '';
    this.data.documents.push(doc);
    try{
      this.save();
    }catch(e){
      // 元数据落库失败：回滚内存中的新文档，绝不留「看似导入成功、刷新即丢失」的假象
      this.data.documents = this.data.documents.filter(x => x !== doc);
      if(this._isQuotaError(e)){
        this._quotaTip('存储空间不足，请删除部分文档后再导入');
        throw new Error('存储空间不足，请删除部分文档后再导入');
      }
      throw e;
    }
    return doc;
  },
  updateDoc(id, patch){
    const d = this.getDoc(id);
    if(d){ Object.assign(d, patch); this.save(); }
  },
  deleteDoc(id){
    const d = this.getDoc(id);
    this.data.documents = this.data.documents.filter(x=>x.id!==id);
    this.save();
    // 删除文档时同步清理 IndexedDB 中的 PDF 二进制，避免孤儿数据长期占用配额
    if(d && (d.pdfStored || d.pdfKey)){
      this.deletePdfBlob(d).then(ok=>{ if(!ok) console.warn('PDF 二进制清理未成功:', d.pdfKey); });
    }
    // 同步清理该文档的 OCR 词框缓存（key='ocr:<id>'，与 PDF 生命周期一致）
    if(d){
      this.deleteOcrData(d).then(ok=>{ if(!ok) console.warn('OCR 缓存清理未成功:', d.id); });
    }
  },
  // 生词本
  getNotes(docId){
    return docId ? this.data.notes.filter(x=>x.documentId===docId) : this.data.notes;
  },
  findNote(word){
    return this.data.notes.find(x=>x.word.toLowerCase()===String(word||'').toLowerCase());
  },
  /* ===== 词汇录入时间（精准到毫秒，展示层取到分钟）=====
     取值优先级：note.ts（新数据显式写入）→ id 内嵌的 Date.now()（历史数据 addNote 生成
     'n'+Date.now()+序号，天然带时间）→ note.createdAt 兜底。
     解析结果必须落在 [2010-01-01, 明天] 区间，否则视为「无时间信息」——
     避免 'legacy-1' 这类非时间型 id 被误解析成 1970 年。返回 0 表示无时间。 */
  noteTime(n){
    if(!n) return 0;
    const MIN_TS = 1262304000000;              // 2010-01-01 00:00:00
    const MAX_TS = Date.now() + 86400000;      // 允许一天内的时钟误差
    const pick = (v)=>{
      const t = parseInt(v, 10);
      return (t > MIN_TS && t < MAX_TS) ? t : 0;
    };
    // id 形如 'n' + Date.now()(13位) + 序号(3位)，必须只取时间那一段 13 位，
    // 否则整串 16 位数字超出时间区间会被误判成「无时间信息」
    const idTs = (String(n.id || '').match(/\d{13}/) || [])[0];
    return pick(n.ts) || pick(idTs) || pick(n.createdAt);
  },
  // 词汇来源文件快照：优先实时解析文档 docKey/标题，文档已删时退回收藏时写入的快照字段
  noteSource(n){
    const doc = n && n.documentId ? this.getDoc(n.documentId) : null;
    if(doc){
      return { key: this.computeDocKey(doc), name: doc.title || doc.name || '未命名文档' };
    }
    if(n && n.docKey){
      // 'k:<type>:<name>:<指纹>' → 取 name 段
      const parts = String(n.docKey).split(':');
      return { key: n.docKey, name: n.srcName || (parts.length > 2 ? parts[2] : '未记录来源') };
    }
    return { key: n && n.documentId ? ('doc:' + n.documentId) : '__nosrc__', name: n && n.srcName ? n.srcName : '未记录来源' };
  },
  addNote(word, translation, context, docId, type, firstPos){
    // 已存在则更新（保留原 firstPos 即全局首次收藏位置；仅收藏动作写入位置）
    const existing = this.findNote(word);
    if(existing){
      if(translation) existing.translation = translation;
      if(context) existing.context = context;
      if(type) existing.type = type;
      if(!existing.examples) existing.examples = [];
      if(firstPos && !existing.firstPos) existing.firstPos = firstPos;
      // 历史条目补齐录入时间与来源快照（仅补缺，绝不覆盖已有值）
      this._stampNoteMeta(existing, docId, true);
      this.saveSoon();
      if(window.ReviewSystem) ReviewSystem.onNoteChanged(existing);
      return existing;
    }
    const n = { id:this.nextId('n'), word, translation:translation||'', context:context||'', documentId:docId||'', type:type||'word', examples:[], category:'', firstPos: firstPos||null };
    this._stampNoteMeta(n, docId, false);
    this.data.notes.push(n); this.saveSoon();
    // 增量通知复习体系：只插一条，不重建全表（阅读页内收藏保持零卡顿）
    if(window.ReviewSystem) ReviewSystem.onNoteChanged(n);
    return n;
  },
  // 写入/补齐 note.ts（录入时间）与来源快照；onlyFill=true 时只补空值
  _stampNoteMeta(n, docId, onlyFill){
    if(!n) return;
    if(!onlyFill || !this.noteTime(n)) n.ts = this.noteTime(n) || Date.now();
    if(!n.createdAt) n.createdAt = this.noteTime(n);
    if(docId && (!onlyFill || !n.documentId)) n.documentId = docId;
    const src = this.noteSource(n);
    if(!onlyFill || !n.docKey) n.docKey = src.key;
    if(!onlyFill || !n.srcName) n.srcName = src.name;
  },
  // 修改词汇拼写（同步影响阅读页已收藏标记）；冲突（词库已有同名词）时返回原因
  renameNote(id, newWord){
    const n = this.data.notes.find(x=>x.id===id);
    if(!n) return { ok:false, msg:'词条不存在' };
    const w = String(newWord || '').trim();
    if(!w) return { ok:false, msg:'单词不能为空' };
    if(w === n.word) return { ok:true, unchanged:true };
    const dup = this.data.notes.find(x=>x.id!==id && x.word.toLowerCase()===w.toLowerCase());
    if(dup) return { ok:false, msg:'词库中已存在「' + dup.word + '」，无需重复录入' };
    n.word = w;
    this.saveSoon();
    if(window.ReviewSystem) ReviewSystem.onNoteChanged(n);
    if(window.WordManager) WordManager.syncViews();
    return { ok:true, word:w };
  },
  // 修改释义 / 词根词缀覆盖（rootsOverride: [{f:形态,g:释义,t:类型}]，null 表示恢复自动识别）
  setNoteFields(id, patch){
    const n = this.data.notes.find(x=>x.id===id);
    if(!n) return { ok:false, msg:'词条不存在' };
    if(patch && Object.prototype.hasOwnProperty.call(patch, 'pos')){
      const pv = String(patch.pos || '').trim();
      if(pv) n.pos = pv; else delete n.pos;
    }
    if(patch && Object.prototype.hasOwnProperty.call(patch, 'translation')) n.translation = String(patch.translation || '');
    if(patch && Object.prototype.hasOwnProperty.call(patch, 'rootsOverride')){
      if(Array.isArray(patch.rootsOverride) && patch.rootsOverride.length) n.rootsOverride = patch.rootsOverride;
      else delete n.rootsOverride;
    }
    this.saveSoon();
    if(window.ReviewSystem) ReviewSystem.onNoteChanged(n, true);
    if(window.WordManager) WordManager.syncViews();
    return { ok:true, note:n };
  },
  /* 人工修订的词根词缀 → 展示文本（统一入口）
     rootsOverride 存 {f:形态, v:[变体], g:释义, t:类型}，解析时前/后缀连字符被剥离，
     展示时按类型还原 'pre-' / '-ium'；有变体时并入括号，如 cyt(细胞；变体 cyte)
     【变更日志_17】数据归属：词根库为全局事实来源——展示前先按库解析（resolveOv），
     库里有该形态就用库的释义/性质/变体，库改完后复习表/生词本显示随之更新；
     库里没有该形态时才沿用笔记里保存的旧值（笔记只负责「怎么切分」）。 */
  rootsOvText(ov){
    if(!Array.isArray(ov) || !ov.length) return '';
    let rows = ov;
    try{
      // _loaded 为 false 时不触发 init，避免首屏渲染反向改动存储；此时按原值展示，加载后再刷新
      if(window.RootLexicon && RootLexicon.resolveOv && RootLexicon._loaded) rows = RootLexicon.resolveOv(ov);
    }catch(e){ rows = ov; }
    if(!rows || !rows.length) return '';
    return rows.map(r=>{
      const f = r && r.f || '';
      if(!f) return '';
      const g = String((r && r.g) || '').trim();
      const vs = (Array.isArray(r && r.v) ? r.v : []).map(x=>String(x||'').trim()).filter(Boolean);
      let inner = g;
      if(vs.length) inner = (g ? g + '；变体 ' : '变体 ') + vs.join('/');
      return (r.t === 'suffix' ? '-' : '') + f + (inner ? '(' + inner + ')' : '') + (r.t === 'prefix' ? '-' : '');
    }).filter(Boolean).join('+');
  },
  // 给单词笔记添加例句（句子+翻译）
  addExample(noteId, sentence, translation){
    const n = this.data.notes.find(x=>x.id===noteId);
    if(!n) return;
    if(!n.examples) n.examples = [];
    // 去重：相同句子不重复添加
    const exists = n.examples.find(e=>e.sentence.toLowerCase()===sentence.toLowerCase());
    if(exists){
      // 已存在则更新翻译
      if(translation) exists.translation = translation;
      this.save();
      return exists;
    }
    const ex = { id:'e'+Date.now(), sentence, translation:translation||'' };
    n.examples.push(ex);
    this.save();
    return ex;
  },
  deleteNote(id){
    this.data.notes = this.data.notes.filter(x=>x.id!==id);
    this.save();
  },
  getAllNotes(){ return this.data.notes; },
  /* ===== 复习批次命名（需求2）=====
     batchId 与分批结果绑定（来源文件 + 2h 窗口起点），因此改名后不会因为
     重新扫描词库而错位；名字为空即恢复「第 N 批」的默认展示。 */
  batchNames(){ return this.data.batchNames || (this.data.batchNames = {}); },
  batchNameOf(batchId){ const r = this.batchNames()[batchId]; return r && r.name ? r.name : ''; },
  setBatchName(batchId, name){
    if(!batchId) return { ok:false, msg:'批次标识缺失，无法命名' };
    const nm = String(name || '').trim().replace(/\s+/g, ' ');
    if(nm.length > 40) return { ok:false, msg:'批次名称最多 40 个字符' };
    if(!nm){ delete this.batchNames()[batchId]; this.saveSoon(); return { ok:true, cleared:true }; }
    this.batchNames()[batchId] = { name: nm, at: Date.now() };
    this.saveSoon();
    return { ok:true, name: nm };
  }
};

