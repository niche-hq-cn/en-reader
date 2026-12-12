/* [split] 源 index.html:6726-9945 | 阅读视图 ReaderView（含单词气泡化 bubbleHtmlWords、PDF 原版视图渲染） */
/* ========================================================
   阅读视图 ReaderView
======================================================== */

// 全局函数：将阅读区内英语单词气泡化（点击查词/双击收藏），保留源文件排版
function bubbleHtmlWords(rootContainer){
  const target = rootContainer.querySelector('.html-content') || rootContainer;
  if(!target) return;
  if(target.querySelector('.word-bubble')) return; // 已处理过则跳过
  const notes = DB.getAllNotes();
  const savedWords = new Set(notes.filter(n=>n.type==='word'||!n.type).map(n=>n.word.toLowerCase()));
  const firstMap = {};
  notes.forEach(n=>{ if(n.type==='word'||!n.type){ const w=(n.word||'').toLowerCase(); if(!firstMap[w]) firstMap[w]=n.firstPos||null; } });
  const skipTags = new Set(['SCRIPT','STYLE','CODE','PRE','INPUT','TEXTAREA','BUTTON']);
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if(!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      let parent = node.parentElement;
      while(parent && parent !== target){
        if(skipTags.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if(parent.classList?.contains('word-bubble')) return NodeFilter.FILTER_REJECT;
        parent = parent.parentElement;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  }, false);
  const textNodes = [];
  let currentNode;
  while(currentNode = walker.nextNode()) textNodes.push(currentNode);
  let occIdx = 0;
  for(const node of textNodes){
    const text = node.nodeValue;
    if(!text || !text.trim()) continue;
    const tokens = text.split(/(\s+)/);
    const frag = document.createDocumentFragment();
    let hasWord = false;
    for(const token of tokens){
      if(/^\s+$/.test(token)){ frag.appendChild(document.createTextNode(token)); continue; }
      const match = token.match(/^([^\w]*)([\w'-]+)([^\w]*)$/);
      if(match){
        const [, prefix, word, suffix] = match;
        const wl = word.toLowerCase();
        const isSaved = savedWords.has(wl);
        const fp = firstMap[wl];
        const thisOcc = occIdx++;
        const isFirst = !!(isSaved && fp && fp.docId && fp.docId===ReaderView.currentDocId && fp.view==='html' && fp.occIdx===thisOcc);
        const span = document.createElement('span');
        span.className = 'word-bubble' + (isSaved ? ' saved' : '') + (isFirst ? ' saved-first' : '');
        span.dataset.word = word;
        span.dataset.posView = 'html';
        span.dataset.posOcc = thisOcc;
        span.textContent = prefix + word + suffix;
        span.addEventListener('click', (e)=>{ e.stopPropagation(); ReaderView.onWordClick(e, word); });
        span.addEventListener('dblclick', (e)=>{ e.stopPropagation(); ReaderView.onWordDblClick(e, word); });
        frag.appendChild(span);
        hasWord = true;
      }else{
        frag.appendChild(document.createTextNode(token));
      }
    }
    if(hasWord) node.parentNode.replaceChild(frag, node);
  }
  ReaderView.bindPhraseSelect(target);
}

const ReaderView = {
  currentDocId:null,
  currentDoc:null,
  mode:'intensive',
  paraIdx:0,
  sentIdx:0,
  clickTimer:null,
  _pdfWordIdx:0,
  _tocItems:[],
  _progressTimer:null,
  // 精读模式：将当前句子拆成单词气泡
  render(){
    this.currentDoc = DB.getDoc(this.currentDocId);
    if(!this.currentDoc){ Router.go('folder'); return; }
    document.getElementById('reader-view-title').textContent = this.currentDoc.title || this.currentDoc.name;
    // 恢复进度：优先读取按 docId 持久化的进度（localStorage），兼容旧的 readProgress/settings
    this._restoreTipShown = false;
    const saved = this._getSavedProgress(this.currentDocId);
    const prog = (saved && saved.ts) ? saved : (this.currentDoc.readProgress || {});
    this.paraIdx = (prog.paraIdx != null) ? prog.paraIdx : 0;
    this.sentIdx = (prog.sentIdx != null) ? prog.sentIdx : 0;
    this.mode = prog.mode || DB.data.settings.mode || 'intensive';
    this.pdfViewMode = prog.pdfViewMode || DB.data.settings.pdfViewMode || 'text';
    this._pdfScale = prog.pdfScale || DB.data.settings.pdfScale || 1.4;
    // 扫描版PDF（无文本层）：文本视图无正文可渲染，默认进入原版视图浏览页面图像，
    // 并回落为泛读模式（原版视图只在非精读模式存在）；用户仍可手动切回文本视图查看提示
    if(this.currentDoc && this.currentDoc.type === 'pdf' && this.currentDoc.isScanned && DB.hasPdf(this.currentDoc)){
      this.pdfViewMode = 'original';
      if(this.mode === 'intensive') this.mode = 'skim';
    }
    // PDF「原版视图」只存在于非精读模式：若上次退出时停在原版视图，
    // 强制回落为泛读，否则 renderContent 会走精读分支，保存的页码永远无法恢复
    if(this.currentDoc && this.currentDoc.type === 'pdf' && DB.hasPdf(this.currentDoc) &&
       this.pdfViewMode === 'original' && this.mode === 'intensive'){
      this.mode = 'skim';
    }
    this._restorePdfPage = (prog.pdfPage != null) ? prog.pdfPage : 1;
    this._restoreScrollRatio = (prog.scrollRatio != null) ? prog.scrollRatio : null;
    this._restoreScrollTop = (prog.scrollTop != null) ? prog.scrollTop : null;
    this._hasRestored = !!(saved && saved.ts);
    // 更新模式按钮
    document.querySelectorAll('.mode-btn').forEach(b=>{
      b.classList.toggle('active', b.dataset.mode===this.mode);
    });
    this.renderContent();
    this.buildToc();
    BufferView.initBuffer();
    // 绑定进度跟踪：滚动节流保存 + 关闭页面前兜底保存
    this.bindProgressTracking();
    // 轻量恢复提示（PDF原版视图在渲染完成后另行提示）
    if(this._hasRestored && !(this.currentDoc.type === 'pdf' && this.pdfViewMode === 'original')){
      setTimeout(()=>{ if(Router.current === 'reader') this.showRestoreTip(); }, 300);
    }
  },
  open(docId){
    // 切换文档：先把上一份文档的进度落盘，再切到新文档
    if(this.currentDocId && this.currentDocId !== docId){
      try{ this.flushProgressSave(); }catch(e){ console.warn('切换文档保存进度失败:', e); }
    }
    this.currentDocId = docId;
    Router.go('reader');
  },
  setMode(mode){
    // 扫描件（无文本层）没有可拆词的正文，精读模式无意义：直接拦下并说明原因
    if(mode === 'intensive' && this.currentDoc && this.currentDoc.type === 'pdf' && this.currentDoc.isScanned){
      Toast.show('本文档为扫描件，尚未 OCR，暂无正文可精读');
      return;
    }
    this.mode = mode;
    DB.data.settings.mode = mode; DB.save();
    document.querySelectorAll('.mode-btn').forEach(b=>{
      b.classList.toggle('active', b.dataset.mode===mode);
    });
    document.getElementById('reader-content').className = 'reader-content ' + (mode==='intensive'?'intensive':'');
    this.renderContent();
    this.buildToc();
    // 切换视图模式：即时保存进度
    this.flushProgressSave();
  },
  // 从泛读模式右键菜单跳转到精读模式，定位到选中的段落/句子
  startIntensiveFromHere(){
    if(!this.currentDoc) return;
    const paras = this.currentDoc.paragraphs || [];
    const menu = document.getElementById('context-menu');
    if(menu) menu.classList.remove('show');
    // 1. 确定目标段落
    let targetParaIdx = this._ctxMenuParaIdx;
    if(targetParaIdx == null || targetParaIdx < 0 || targetParaIdx >= paras.length){
      // 如果没拿到段落索引：用锚点文本在所有段落中匹配
      const anchor = (this._ctxMenuAnchor || '').trim().replace(/\s+/g, ' ');
      if(anchor && anchor.length >= 3){
        for(let i = 0; i < paras.length; i++){
          const p = paras[i].replace(/\s+/g, ' ');
          if(p.includes(anchor)){ targetParaIdx = i; break; }
        }
      }
    }
    if(targetParaIdx == null || targetParaIdx < 0){ targetParaIdx = 0; }
    targetParaIdx = Math.max(0, Math.min(paras.length - 1, targetParaIdx));
    // 2. 确定目标句子：用锚点文本在该段落内匹配
    const targetPara = paras[targetParaIdx] || '';
    const sentences = Parser.splitSentences(targetPara);
    let targetSentIdx = 0;
    const anchor = (this._ctxMenuAnchor || '').trim().replace(/\s+/g, ' ');
    if(anchor && anchor.length >= 3 && sentences.length > 0){
      for(let i = 0; i < sentences.length; i++){
        const s = sentences[i].replace(/\s+/g, ' ');
        if(s.includes(anchor)){ targetSentIdx = i; break; }
      }
    }
    // 3. 切换到精读模式并定位
    this.paraIdx = targetParaIdx;
    this.sentIdx = targetSentIdx;
    this.saveProgress();
    // 如果当前已是精读，直接重绘；否则切换模式
    if(this.mode !== 'intensive'){
      this.setMode('intensive');
    }else{
      this.renderContent();
    }
    Toast.show(`已跳转至第${targetParaIdx+1}段第${targetSentIdx+1}句`);
  },
  buildToc(){
    const doc = this.currentDoc;
    this._tocItems = [];
    if(!doc) return;
    const isPdfOriginal = doc.type === 'pdf' && DB.hasPdf(doc) && this.pdfViewMode === 'original';
    const container = document.getElementById('reader-content');
    if(isPdfOriginal){
      // PDF原版视图：目录按页码跳转（支持用户自定义页码名称，localStorage 持久化）
      const pages = container.querySelectorAll('.pdf-page-wrapper');
      const pageNames = this.getTocPageNames(doc.id || this.currentDocId);
      this._tocItems = Array.from(pages).map((el, i)=>{
        const pn = i + 1;
        const custom = pageNames[pn];
        return { type:'page', label: custom || ('第 '+pn+' 页'), pageNum: pn, level: 1, custom: !!custom };
      });
    }else if(doc.type === 'html'){
      // HTML文档：目录按标题(h1-h6)跳转
      const wrapper = container.querySelector('.skim-content, .skim-html');
      if(wrapper){
        wrapper.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h)=>{
          this._tocItems.push({ type:'html', label:(h.textContent||'').trim().substring(0, 42), anchor:h.id, level:parseInt(h.tagName.substring(1)) });
        });
      }
    }else{
      // 纯文本 / PDF文本视图：按标题段落识别目录
      const paras = doc.paragraphs || [];
      paras.forEach((p, idx)=>{
        const tp = (p||'').trim();
        if(tp.length === 0 || tp.length > 80) return;
        const level = this._headingLevel(tp);
        if(level > 0) this._tocItems.push({ type:'para', label:tp.substring(0, 60), paraIdx:idx, level });
      });
    }
    this.renderToc();
  },
  _headingLevel(t){
    if(/^(abstract|introduction|background|methods?|methodology|materials\s*(and|&)?\s*methods?|results?|findings|discussion|conclusions?|summary|references|bibliography|acknowledg(e|ment)s?|funding|keywords?)\b/i.test(t)) return 1;
    const m = t.match(/^\s*(\d+(?:\.\d+)*)[\.\)\s:：]+(.+)$/);
    if(m) return Math.min(3, m[1].split('.').length);
    if(t.length <= 40 && !/[。，；]/.test(t) && /\S/.test(t)) return 2;
    return 0;
  },
  renderToc(){
    const panel = document.getElementById('toc-panel');
    if(!panel) return;
    if(this._tocItems.length === 0){
      panel.innerHTML = '<h4>文档目录</h4><div class="toc-empty">本文档暂无目录结构</div>';
      return;
    }
    const doc = this.currentDoc;
    const isPdfOriginal = doc && doc.type === 'pdf' && DB.hasPdf(doc) && this.pdfViewMode === 'original';
    const hasCustom = this._tocItems.some(it=>it.type === 'page' && it.custom);
    const clearAllBtn = (isPdfOriginal && hasCustom) ? '<button class="toc-clear-all" onclick="ReaderView.clearAllTocPageNames()" title="清除全部自定义页码名称">重置命名</button>' : '';
    panel.innerHTML = '<h4>文档目录' + clearAllBtn + '</h4>' + this._tocItems.map((it, i)=>{
      if(it.type === 'page'){
        const label = HomeView.esc(it.label);
        const num = '<span class="toc-num">'+it.pageNum+'</span>';
        const actions = '<span class="toc-item-actions">' +
          '<button class="toc-rename-btn" onclick="ReaderView.renameTocPage(event,'+it.pageNum+')" title="重命名此页">✎</button>' +
          (it.custom ? '<button class="toc-reset-btn" onclick="ReaderView.resetTocPageName(event,'+it.pageNum+')" title="还原默认名称">↺</button>' : '') +
          '</span>';
        return `<div class="toc-page-item"><button class="toc-item level-${Math.min(3, it.level||1)}" data-toc-idx="${i}" onclick="ReaderView.tocJump(${i})" ondblclick="ReaderView.renameTocPage(event,${it.pageNum})" title="双击可重命名">${num}<span class="toc-label">${label}</span></button>${actions}</div>`;
      }
      const label = HomeView.esc(it.label);
      return `<button class="toc-item level-${Math.min(3, it.level||1)}" data-toc-idx="${i}" onclick="ReaderView.tocJump(${i})">${label}</button>`;
    }).join('');
  },
  // ===== 目录页码重命名（localStorage 持久化，按 docId 分文档保存）=====
  _loadTocPageNames(){
    try{ return JSON.parse(localStorage.getItem('reader:tocPageNames') || '{}') || {}; }
    catch(e){ return {}; }
  },
  _saveTocPageNames(map){
    try{ localStorage.setItem('reader:tocPageNames', JSON.stringify(map)); }
    catch(e){ console.warn('目录命名保存失败', e); }
  },
  getTocPageNames(docId){
    if(!docId) return {};
    const map = this._loadTocPageNames();
    return map[docId] || {};
  },
  setTocPageName(docId, pageNum, name){
    if(!docId) return;
    const map = this._loadTocPageNames();
    if(!map[docId]) map[docId] = {};
    const trimmed = (name || '').trim();
    if(trimmed) map[docId][pageNum] = trimmed;
    else delete map[docId][pageNum];
    if(Object.keys(map[docId]).length === 0) delete map[docId];
    this._saveTocPageNames(map);
  },
  renameTocPage(event, pageNum){
    event.stopPropagation();
    const doc = this.currentDoc;
    if(!doc) return;
    const docId = doc.id || this.currentDocId;
    const current = this.getTocPageNames(docId)[pageNum] || ('第 '+pageNum+' 页');
    const name = prompt('为「'+current+'」设置自定义名称：', current);
    if(name === null) return;
    this.setTocPageName(docId, pageNum, name);
    this.buildToc();
  },
  resetTocPageName(event, pageNum){
    event.stopPropagation();
    const doc = this.currentDoc;
    if(!doc) return;
    this.setTocPageName(doc.id || this.currentDocId, pageNum, '');
    this.buildToc();
  },
  clearAllTocPageNames(){
    const doc = this.currentDoc;
    if(!doc) return;
    const map = this._loadTocPageNames();
    delete map[doc.id || this.currentDocId];
    this._saveTocPageNames(map);
    this.buildToc();
  },
  toggleToc(){
    const panel = document.getElementById('toc-panel');
    if(!panel) return;
    const willShow = panel.style.display === 'none';
    if(willShow) this.renderToc();
    panel.style.display = willShow ? 'block' : 'none';
  },
  tocJump(idx){
    const it = this._tocItems[idx];
    if(!it) return;
    const container = document.getElementById('reader-content');
    const close = ()=>{ const p = document.getElementById('toc-panel'); if(p) p.style.display = 'none'; };
    if(it.type === 'page'){
      const el = container.querySelector(`.pdf-page-wrapper[data-page-num="${it.pageNum}"]`);
      if(el){ el.scrollIntoView({behavior:'smooth', block:'start'}); this.flashEl(el); }
      close();
      return;
    }
    if(it.type === 'html'){
      const h = document.getElementById(it.anchor);
      if(h){ h.scrollIntoView({behavior:'smooth', block:'start'}); this.flashEl(h); }
      close();
      return;
    }
    if(it.type === 'para'){
      // 文本视图：确保处于泛读模式，再滚动到目标段落
      const needRebuild = this.mode !== 'skim';
      if(needRebuild) this.setMode('skim');
      const jump = ()=>{
        const el = container.querySelector(`[data-para-idx="${it.paraIdx}"]`);
        if(el){ el.scrollIntoView({behavior:'smooth', block:'start'}); this.flashEl(el); }
      };
      if(needRebuild) setTimeout(jump, 60); else jump();
      close();
    }
    // 目录跳转：即时保存进度
    this.flushProgressSave();
  },
  flashEl(el){
    el.style.transition = 'box-shadow .3s';
    const orig = el.style.boxShadow;
    el.style.boxShadow = '0 0 0 3px rgba(79,109,245,.55)';
    setTimeout(()=>{ el.style.boxShadow = orig; }, 1200);
  },
  renderContent(){
    const container = document.getElementById('reader-content');
    const isPdf = this.currentDoc && this.currentDoc.type === 'pdf' && DB.hasPdf(this.currentDoc);
    // PDF 在文本视图下没有可读正文的两种情况：
    //   a) 扫描件尚未 OCR；
    //   b) 已 OCR，但识别结果只以页面文本层存在，未重排成 paragraphs。
    // 判定不能只看 isScanned：OCR 完成时 _syncOcrMeta 会把 isScanned 置为 false，
    // 若不放宽条件就会落到 renderSkim 的「文档内容为空」，让用户误以为文档损坏。
    // 两种情况都给出明确说明并引导到原版视图，不使用含糊文案，也不伪造空段落
    const pdfParaCount = ((this.currentDoc && this.currentDoc.paragraphs) || []).length;
    if(isPdf && pdfParaCount === 0 && this.pdfViewMode !== 'original'){
      const info = this.getPdfTextLayerInfo(this.currentDoc);
      const total = this.currentDoc.pageCount || 0;
      const ocrPages = (info.pageTextLayer || []).filter(Boolean).length;
      container.classList.remove('pdf-original');
      container.classList.remove('intensive');
      container.innerHTML = ocrPages
        ? `
        <div class="empty-state pdf-scanned-empty">
          <p><strong>本 PDF 为扫描版，已完成文字识别（${ocrPages}/${total} 页）</strong></p>
          <p>识别结果以页面文本层的形式叠加在原版页面上，暂未重排为可滚动的正文段落，因此文本视图没有正文可显示。</p>
          <p>请切换到「原版PDF」，在页面上直接划词、翻译与标注。</p>
          <p class="pdf-scanned-empty-action"><button class="btn-primary" onclick="ReaderView.switchPdfView('original')">切换到原版PDF</button></p>
        </div>`
        : `
        <div class="empty-state pdf-scanned-empty">
          <p><strong>本 PDF 为扫描版（无文本层）</strong></p>
          <p>共 ${total} 页，尚未进行文字识别（OCR），因此文本视图没有可阅读的正文。</p>
          <p>可先切换到「原版PDF」浏览页面图像；完成 OCR 后即可在此视图划词、翻译与标注。</p>
          <p class="pdf-scanned-empty-action"><button class="btn-primary" onclick="ReaderView.switchPdfView('original')">切换到原版PDF</button></p>
        </div>`;
      this.updateProgress();
      this.updatePdfViewToggle();
      return;
    }
    if(this.mode==='intensive'){
      this.renderIntensive(container);
    }else if(isPdf && this.pdfViewMode === 'original'){
      this.renderPdfOriginal(container);
    }else{
      this.renderSkim(container);
    }
    this.updateProgress();
    this.updatePdfViewToggle();

  },
  // PDF视图切换按钮（工具栏）
  updatePdfViewToggle(){
    let toggle = document.getElementById('pdf-view-toggle');
    const doc = this.currentDoc;
    if(!doc || doc.type !== 'pdf' || !DB.hasPdf(doc) || this.mode === 'intensive'){
      if(toggle) toggle.style.display = 'none';
      return;
    }
    if(!toggle){
      const toolbar = document.querySelector('.reader-toolbar');
      if(!toolbar) return;
      const div = document.createElement('div');
      div.id = 'pdf-view-toggle';
      div.className = 'pdf-view-toggle';
      div.innerHTML = `
        <button class="mode-btn active" data-view="text" onclick="ReaderView.switchPdfView('text')">📝 文本视图</button>
        <button class="mode-btn" data-view="original" onclick="ReaderView.switchPdfView('original')">📄 原版PDF</button>
      `;
      toolbar.appendChild(div);
      // 新建后回填引用：避免首次进入时后续 toggle.style 为空引用
      toggle = div;
    }
    const currentMode = this.pdfViewMode || 'text';
    // 文本视图是否可读：扫描件未 OCR、已 OCR 但正文未重排，两种情况都要在按钮上标注，
    // 避免用户点进去看到空态以为文档损坏。三态标签：无文本层(scan) / 无正文(ocr) / 正常('')
    const isScannedDoc = !!doc.isScanned;
    const noBody = (doc.paragraphs || []).length === 0;
    const labelState = !noBody ? '' : (isScannedDoc ? 'scan' : 'ocr');
    const textBtn = document.querySelector('#pdf-view-toggle .mode-btn[data-view="text"]');
    if(textBtn){
      textBtn.classList.toggle('disabled-view', !!labelState);
      textBtn.title = labelState === 'scan'
        ? '本文档为扫描件，尚未做文字识别（OCR），文本视图暂无正文'
        : (labelState === 'ocr' ? '已完成 OCR，识别结果以页面文本层呈现、正文未重排，建议在原版PDF中阅读' : '');
      if((textBtn.dataset.scanLabel || '') !== labelState){
        if(labelState) textBtn.dataset.scanLabel = labelState;
        else textBtn.removeAttribute('data-scan-label');
        textBtn.innerHTML = labelState === 'scan' ? '📝 文本视图（无文本层）'
          : (labelState === 'ocr' ? '📝 文本视图（无正文）' : '📝 文本视图');
      }
    }
    const buttons = document.querySelectorAll('#pdf-view-toggle .mode-btn');
    buttons.forEach(b => b.classList.toggle('active', b.dataset.view === currentMode));
    toggle.style.display = 'flex';
  },
  switchPdfView(mode){
    this.pdfViewMode = mode;
    DB.updateSettings({ pdfViewMode: mode });
    this.renderContent();
    this.buildToc();
    // 切换PDF视图：即时保存进度（渲染中的旧页码会保留，切回原版时自动恢复）
    this.flushProgressSave();
  },
  // 汇总文档逐页文本层情况（兼容旧数据：没有 pageTextLayer 字段时按 hasTextLayer/content 推断）
  getPdfTextLayerInfo(doc){
    if(!doc) return { isScanned:false, pageCount:0, pageTextLayer:[], missingPages:[], mixed:false };
    const pageCount = doc.pageCount || 0;
    let flags = Array.isArray(doc.pageTextLayer) ? doc.pageTextLayer.slice() : null;
    if(!flags){
      flags = [];
      const has = doc.isScanned ? false : (doc.hasTextLayer !== false && !!String(doc.content || '').trim());
      for(let i = 0; i < pageCount; i++) flags.push(has);
    }
    const missingPages = [];
    flags.forEach((f, i) => { if(!f) missingPages.push(i + 1); });
    return {
      isScanned: !!doc.isScanned || (flags.length > 0 && missingPages.length === flags.length),
      pageCount,
      pageTextLayer: flags,
      missingPages,
      mixed: missingPages.length > 0 && missingPages.length < flags.length
    };
  },
  // 页码列表格式化（过长时截断，避免提示条撑满一行）
  // 【v27 修复】返回值统一自带"页"字，调用方不再追加，避免出现"等共 34 页 页无文本层"的重复字
  _formatPageList(pages, max){
    const list = (pages || []).map(Number).filter(n => n > 0);
    if(!list.length) return '无';
    const limit = max || 12;
    if(list.length <= limit) return list.join('、') + ' 页';
    return list.slice(0, limit).join('、') + ` 等共 ${list.length} 页`;
  },
  // 渲染PDF原版视图（Canvas分页渲染）
  async renderPdfOriginal(container){
    const doc = this.currentDoc;
    if(!DB.hasPdf(doc)){
      container.innerHTML = '<div class="empty-state"><p>PDF原始数据不可用，请重新导入</p></div>';
      return;
    }
    if(typeof pdfjsLib === 'undefined'){
      container.innerHTML = '<div class="empty-state"><p>PDF渲染库未加载</p></div>';
      return;
    }
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';
    // 渲染令牌：用户在同一文档里来回切视图时，旧一轮渲染可能仍在逐页绘制，
    // 若不拦截，旧轮会把页画进新一轮的容器造成页数与角标错乱
    const renderToken = this._pdfRenderToken = (this._pdfRenderToken || 0) + 1;
    this._pdfWordIdx = 0;
    this._pdfScale = this._pdfScale || 1.4;
    container.classList.add('pdf-original');
    container.classList.remove('intensive');
    // 逐页文本层情况（扫描件 / 混合文档）：渲染前先算好，用于顶部提示与逐页提示
    const textInfo = this.getPdfTextLayerInfo(doc);
    let ocrNoticeHtml = '';
    if(textInfo.isScanned){
      ocrNoticeHtml = `<div class="pdf-ocr-notice pdf-ocr-notice-scan" id="pdf-ocr-notice">
          <span class="pdf-ocr-notice-tag">扫描件</span>
          <span class="pdf-ocr-notice-text">本 PDF 共 ${textInfo.pageCount || 0} 页，全部无文本层，尚未进行文字识别（OCR）。页面图像可正常浏览，划词、翻译与标注需等 OCR 完成后才能使用。</span>
        </div>`;
    }else if(textInfo.missingPages.length > 0){
      ocrNoticeHtml = `<div class="pdf-ocr-notice pdf-ocr-notice-mixed" id="pdf-ocr-notice">
          <span class="pdf-ocr-notice-tag">部分页无文本层</span>
          <span class="pdf-ocr-notice-text">第 ${this._formatPageList(textInfo.missingPages)}无文本层（扫描页），这些页面暂不支持划词/翻译/标注，其余页面正常。</span>
        </div>`;
    }
    container.innerHTML = `
      <div class="pdf-original-container" id="pdf-original-container">
        <div class="pdf-zoom-bar">
          <button onclick="ReaderView.changePdfZoom(-0.2)" title="缩小">−</button>
          <span class="pdf-zoom-level" id="pdf-zoom-level">${Math.round(this._pdfScale*100)}%</span>
          <button onclick="ReaderView.changePdfZoom(0.2)" title="放大">+</button>
          <button onclick="ReaderView.resetPdfZoom()" title="重置">1:1</button>
          <span class="pdf-page-indicator" id="pdf-page-indicator" title="点击输入页码跳转"><span class="pdf-page-cur" id="pdf-page-cur">1</span><span class="pdf-page-sep"> / </span><span class="pdf-page-total" id="pdf-page-total">…</span><input type="text" inputmode="numeric" class="pdf-page-input" id="pdf-page-input" style="display:none" title="输入页码后回车跳转"><span class="pdf-page-printed hidden" id="pdf-page-printed"></span></span>
          <div style="flex:1"></div>
          <button onclick="ReaderView.scrollPdfPage(-1)" title="上一页">←</button>
          <button onclick="ReaderView.scrollPdfPage(1)" title="下一页">→</button>
        </div>
        ${ocrNoticeHtml}
        <div id="pdf-pages-container"></div>
      </div>
    `;
    try{
      // 新一轮渲染开始：先清除上一轮的恢复标记，避免中断残留导致提示条长期停在"恢复文字层"
      this._ocrRestore = null;
      // 异步从 IndexedDB 取 Blob（旧数据自动回落 localStorage base64），期间显示加载态
      const pagesPre = document.getElementById('pdf-pages-container');
      if(pagesPre) pagesPre.innerHTML = '<div class="empty-state"><p>正在载入 PDF 原版…</p></div>';
      const arrayBuffer = await DB.getPdfBuffer(doc);
      if(renderToken !== this._pdfRenderToken) return; // 视图已切换，放弃本轮渲染
      if(!arrayBuffer){
        if(pagesPre) pagesPre.innerHTML = '<div class="empty-state"><p>PDF原始数据不可用，请重新导入</p></div>';
        return;
      }
      const pdf = await PdfLib.open(arrayBuffer).promise; // 【v30】统一走 PdfLib（含 CMap / 标准字体配置）
      const pageCount = pdf.numPages;
      const pagesContainer = document.getElementById('pdf-pages-container');
      if(pagesContainer) pagesContainer.innerHTML = '';
      const totalEl0 = document.getElementById('pdf-page-total');
      if(totalEl0) totalEl0.textContent = pageCount;
      // 保留 pdf 实例：按页 OCR 需要 300dpi 重新栅格化，屏幕 canvas（≈100dpi）精度不足
      this._pdfDoc = pdf;
      this._pdfPageRefs = [];
      this._pdfPageTexts = {}; // 存储每页文本，用于章节导航
      this._pdfPageTextFlags = {}; // 存储每页是否存在文本层（扫描页=false），供后续按页 OCR 使用
      this._pdfTextVerified = {}; // 【v30】逐页文本层复核结果缓存（true=有文本层 / false=确认无），换文档即清空
      // 载入该文档已保存的 OCR 结果（IndexedDB），命中缓存的页在渲染时直接重建文本层，不再重复识别
      const ocrState = this._ocrState();
      // 【v27 修复】只有"切到别的文档"才清空内存页表与运行态。
      // 同一文档的重渲染（缩放 / 切视图 / 跳页）以前会无条件清空 ocrState.pages 并置 running=false，
      // 导致批量识别进行到一半时缩放页面 → 内存里已识别但尚未落盘的页全部丢失，且中断队列。
      const sameDoc = !!(ocrState.docId && doc && doc.id && String(ocrState.docId) === String(doc.id));
      if(!sameDoc){
        ocrState.pages = {}; ocrState.busy = false; ocrState.running = false; ocrState.cancel = false; ocrState.abort = false;
      }
      if(doc && doc.id) ocrState.docId = doc.id;
      try{
        const cachedOcr = await DB.getOcrData(doc);
        // 缓存与内存页表合并，内存（更晚识别的结果）优先，避免回读缓存覆盖未落盘的新结果
        if(cachedOcr && cachedOcr.pages) ocrState.pages = Object.assign({}, cachedOcr.pages, ocrState.pages || {});
      }catch(e){ console.warn('读取 OCR 缓存失败:', e); }
      // 【v27 修复】恢复进度标记：缓存页是逐页异步重建文本层的，耗时与页数成正比
      // （118 页实测十余秒）。此间 doc.pageTextLayer 仍是上次落库的旧计数，
      // 若直接拿它渲染提示条，用户会看到"已识别 78 页"却一页都划不了词。
      // 这里记录恢复上下文，让提示条在渲染期间显示真实进度，渲染结束后再交回常规文案。
      const cachedPageCount = Object.keys((ocrState && ocrState.pages) || {}).length;
      this._ocrRestore = cachedPageCount > 0 ? { applying: true, total: cachedPageCount, applied: 0, page: 0 } : null;
      // 预读笔记中已收藏单词
      const notes = DB.getAllNotes();
      const savedWords = new Set(notes.map(n=>(n.word||'').toLowerCase()));
      for(let i = 1; i <= pageCount; i++){
        if(renderToken !== this._pdfRenderToken) return; // 已被新一轮渲染接管
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: this._pdfScale });
        const pageWrapper = document.createElement('div');
        pageWrapper.className = 'pdf-page-wrapper';
        pageWrapper.dataset.pageNum = i;
        pageWrapper.style.width = viewport.width + 'px';
        pageWrapper.style.margin = '0 auto 16px';
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        pageWrapper.appendChild(canvas);
        pagesContainer.appendChild(pageWrapper);
        await page.render({ canvasContext: ctx, viewport }).promise;
        // 叠加透明文本层（实现单词交互）
        await this.renderPdfPageTextLayer(page, viewport, pageWrapper, i, savedWords);
        // 无文本层页面（扫描页）：标记该页状态并给出页内提示，
        // 说明为何本页不能划词/翻译/标注；页面图像本身仍正常显示
        const pageHasTextRaw = !!((this._pdfPageTexts[i] || '').trim());
        this._pdfPageRefs.push({ pageNum: i, element: pageWrapper, canvas, viewport });
        let pageHasText = pageHasTextRaw;
        // 扫描页若已有 OCR 缓存：直接复用缓存重建文本层（silent=渲染中不逐页回写元数据）
        if(!pageHasText && ocrState.pages[i]){
          pageHasText = this._applyOcrPage(i, ocrState.pages[i], savedWords, true);
        }
        // 恢复进度：已成功重建文本层的页数（提示条据此显示真实进度而非旧计数）
        const rc = this._ocrRestore;
        if(rc){
          if(pageHasText && ocrState.pages[i]) rc.applied++;
          rc.page = i;
          if(Date.now() - (this._ocrRestoreTick || 0) > 400){
            this._ocrRestoreTick = Date.now();
            this._refreshOcrNotice();
          }
        }
        this._pdfPageTextFlags[i] = pageHasText;
        if(!pageHasText){
          pageWrapper.classList.add('pdf-page-no-text');
          // 角标改为可点击：单页按需 OCR（服务未启动时给出启动指引）
          this._setPageOcrBadge(i, '本页未OCR · 点击识别');
        }
        const curEl = document.getElementById('pdf-page-cur');
        const totalEl = document.getElementById('pdf-page-total');
        if(curEl) curEl.textContent = i;
        if(totalEl) totalEl.textContent = pageCount;
      }
      // 记录总页数并识别每页内部印刷页码（无法可靠识别时置 null，展示时省略）
      this._pdfPageCount = pageCount;
      // 恢复阶段结束：提示条交回常规文案（计数取自 _reconcileOcrMeta 校正后的真实结果）
      this._ocrRestore = null;
      // 【v27 修复】按本次渲染的真实结果校正 doc.pageTextLayer，
      // 消除"提示条显示已识别 78/118 页、实际却一页都无法划词"的计数错位
      this._reconcileOcrMeta(pageCount);
      try{ if(typeof OcrAuto !== 'undefined') OcrAuto.onDocOpened(this.currentDoc); }catch(e){}
      // 渲染完毕后统一刷新顶部 OCR 提示条（扫描件 / 混合文档 / 已有识别进度）
      this._refreshOcrNotice();
      this._pdfPrintedPages = {};
      for(let n = 1; n <= pageCount; n++){
        this._pdfPrintedPages[n] = this.detectPrintedPageNumber(this._pdfPageTexts[n], pageCount, n) || null;
      }
      // 渲染完成：同步当前页码、绑定滚动跟踪
      this.updatePdfPageIndicator();
      this.bindPdfPageTracking();
      // 内容渲染完成后绑定词组拖选
      this.bindPdfPhraseSelect();
      // PDF页渲染完成后重建目录（按页码）
      this.buildToc();
      // 恢复上次阅读页码（按 docId 进度：进入文档 / 切回原版 / 缩放后均跳回原页）
      const savedProg = this._getSavedProgress(this.currentDocId);
      let restorePage = (savedProg && savedProg.pdfPage) ? savedProg.pdfPage : this._restorePdfPage;
      if(!restorePage || isNaN(restorePage)) restorePage = 1;
      restorePage = Math.max(1, Math.min(pageCount, restorePage));
      const scrollContainer = document.getElementById('reader-content');
      if(restorePage > 1 && scrollContainer){
        const targetEl = pagesContainer.querySelector(`.pdf-page-wrapper[data-page-num="${restorePage}"]`);
        if(targetEl) scrollContainer.scrollTop = targetEl.offsetTop - 20;
      }else if(this._restoreScrollTop && scrollContainer && !(savedProg && savedProg.pdfPage)){
        // 兼容旧进度：无页码时用保存的滚动位置
        scrollContainer.scrollTop = this._restoreScrollTop;
      }
      this.updatePdfPageIndicator();
      // 轻量恢复提示（仅进入文档时提示一次）
      if(this._hasRestored && !this._restoreTipShown && Router.current === 'reader'){
        this.showRestoreTip();
      }
    }catch(err){
      this._ocrRestore = null;
      console.error('PDF渲染失败:', err);
      // 扫描件没有文本视图可退，不能照搬「请切换到文本视图」的建议
      const advice = (doc && doc.isScanned)
        ? '<p style="margin-top:8px;font-size:12px;color:var(--text-3);">本文档为扫描件且暂无文本层，可尝试重新导入文件</p>'
        : '<p style="margin-top:8px;font-size:12px;color:var(--text-3);">请尝试切换到文本视图查看</p>';
      container.innerHTML = `<div class="empty-state"><p>PDF渲染失败: ${err.message || '未知错误'}</p>${advice}</div>`;
    }
  },
  // 渲染PDF单页文本层（叠加在Canvas上的透明可交互文本）
  // 根治方案：改用 pdf.js 官方 TextLayer 机制（renderTextLayer）。
  // 官方以 rawDims(scale=1) 坐标系计算坐标，left/top 用百分比定位、fontSize 用
  // calc(var(--scale-factor)*px)；注意官方 setLayerDimensions 只设置文本层宽高的 calc 表达式，
  // 并不会设置 --scale-factor 变量本身，必须由调用方在 textLayer 上显式 setProperty，
  // 否则 calc() 全部无效、文本层塌陷（选词/点击失效）。
  // 与 Canvas(同 viewport) 共用同一缩放链路；字形 ascent 由官方 getAscent 用 canvas 实测
  // fontBoundingBoxAscent/像素扫描获得，无需任何经验系数，从机制上保证像素级对齐。
  async renderPdfPageTextLayer(page, viewport, pageWrapper, pageNum, savedWords){
    try{
      const _allNotes = DB.getAllNotes();
      const _firstMap = {};
      _allNotes.forEach(n=>{ if(n.type==='word'||!n.type){ const w=(n.word||'').toLowerCase(); if(!_firstMap[w]) _firstMap[w]=n.firstPos||null; } });
      const textLayer = document.createElement('div');
      textLayer.className = 'textLayer pdf-text-layer';
      textLayer.style.width = viewport.width + 'px';
      textLayer.style.height = viewport.height + 'px';
      // 关键：官方 renderTextLayer 依赖 --scale-factor 计算字号(fontSize=calc(var(--scale-factor)*u px))
      // 与文本层宽高(calc(var(--scale-factor)*pageWidth px))；官方 setLayerDimensions 只写 calc 表达式，
      // 不设置变量本身。此处必须显式设置，否则 calc() 全部无效、文本层塌陷导致选词/点击失效。
      textLayer.style.setProperty('--scale-factor', viewport.scale);
      pageWrapper.appendChild(textLayer);
      if(typeof pdfjsLib.renderTextLayer !== 'function'){
        throw new Error('当前 pdf.js 构建未包含官方 TextLayer 模块（renderTextLayer）');
      }
      // 官方文本层渲染：textContentSource 走流式解析，完成后 div 内为 span[role=presentation]
      const task = pdfjsLib.renderTextLayer({
        textContentSource: page.streamTextContent(),
        container: textLayer,
        viewport
      });
      await task.promise;
      let pageText = '';
      // 官方 span 已按 PDF 坐标精确定位（字形顶对齐基线），此处仅做单词交互包装
      textLayer.querySelectorAll('span[role="presentation"]').forEach(div=>{
        const text = div.textContent || '';
        pageText += text + ' ';
        if(!text.trim()) return;
        const tokens = text.split(/(\s+)/);
        let html = '';
        for(const token of tokens){
          if(/^\s+$/.test(token)){ html += token.replace(/\n/g,'&#10;'); continue; }
          const match = token.match(/^([^\w]*)([\w'-]+)([^\w]*)$/);
          if(match){
            const [, prefix, word, suffix] = match;
            const isSaved = savedWords.has(word.toLowerCase());
            const fp = _firstMap[word.toLowerCase()];
            const isFirst = !!(isSaved && fp && fp.docId===this.currentDocId && fp.view==='pdf' && fp.pageNum===pageNum && fp.wIdx===this._pdfWordIdx);
            const wordAttr = HomeView.esc(word).replace(/'/g,"\\'");
            const wIdx = this._pdfWordIdx++;
            html += `<span class="word-bubble pdf-word-bubble ${isSaved?'saved':''} ${isFirst?'saved-first':''}" data-word="${HomeView.esc(word)}" data-w-idx="${wIdx}" data-pos-view="pdf" data-pos-page="${pageNum}" onclick="ReaderView.onWordClick(event,'${wordAttr}')" ondblclick="ReaderView.onWordDblClick(event,'${wordAttr}')">${HomeView.esc(prefix)}${HomeView.esc(word)}${HomeView.esc(suffix)}</span>`;
          }else{
            html += `<span>${HomeView.esc(token)}</span>`;
          }
        }
        div.innerHTML = html;
      });
      this._pdfPageTexts[pageNum] = pageText;
    }catch(err){
      console.warn(`PDF第${pageNum}页文本层渲染失败:`, err);
    }
  },
  // ===== 扫描页 OCR：本地 rapidocr 服务（http://127.0.0.1:8791）=====
  // 链路：离屏 300dpi 栅格化单页 → POST /ocr（词级四点框）
  //       → 按 72/dpi*viewport.scale 映射回页面 CSS 坐标
  //       → 在 pageWrapper 上重建 .pdf-text-layer.ocr-text-layer，复用划词/词典/翻译链路
  //       → 词框结果写入 IndexedDB（DB.putOcrData），重开文档不重复识别。
  // 服务由 output\一键启动阅读器.bat 自动启动（底层仍调用 ocr_service\server.py）；未启动时入口静默降级。
  _ocrState(){
    if(!this._ocr){
      this._ocr = { alive:null, busy:false, abort:false, dpi:300, pages:{}, failed:{}, saving:false, dirty:false, progress:{ done:0, total:0 } };
    }
    return this._ocr;
  },
  _ocrBase(){ return 'http://127.0.0.1:8791'; },
  // 服务可用性探测：3.2s 超时，失败静默返回 false
  async ocrHealth(force){
    const st = this._ocrState();
    if(!force && st.alive !== null) return st.alive;
    const ctrl = new AbortController();
    const timer = setTimeout(()=>ctrl.abort(), 3200);
    try{
      const r = await fetch(this._ocrBase() + '/health', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if(!r.ok){ st.alive = false; return false; }
      const j = await r.json();
      st.alive = !(j && j.ok === false);
      // 【v28】记录服务端推理实例数（/health 的 workers 字段），供批量 OCR 自适应并发路数：
      // 服务端单实例（8 核以下默认）时并发不会更快，多实例时才需要前端多路喂满。
      const w = Number(j && j.workers);
      st.srvWorkers = (isFinite(w) && w > 0) ? Math.min(8, Math.floor(w)) : 1;
      return st.alive;
    }catch(e){ clearTimeout(timer); st.alive = false; return false; }
  },
  // 离屏栅格化：不能复用屏幕 canvas（默认 _pdfScale 1.4 ≈100dpi 精度不足），
  // 单独按 300dpi 渲染，返回 dataURL 与图像尺寸供坐标换算。
  async _ocrRasterize(pdfPage, dpi){
    const d = dpi || this._ocrState().dpi;
    const vp = pdfPage.getViewport({ scale: d / 72 });
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(vp.width));
    cv.height = Math.max(1, Math.round(vp.height));
    const ctx = cv.getContext('2d');
    // 白底：透明背景会让 OCR 把浅色/抗锯齿文字判为空白
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    const dataUrl = cv.toDataURL('image/png');
    const imgW = cv.width, imgH = cv.height;
    cv.width = 0; cv.height = 0;
    return { dataUrl, imgW, imgH, dpi: d };
  },
  // 调用识别接口（单页超时 90s：300dpi A4 实测 2~6s，留足余量）
  async _ocrRecognize(raster, pageNum){
    const ctrl = new AbortController();
    const timer = setTimeout(()=>ctrl.abort(), 90000);
    try{
      const r = await fetch(this._ocrBase() + '/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: raster.dataUrl, lang: 'en', pageNum }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if(!r.ok) throw new Error('OCR 服务返回 HTTP ' + r.status);
      const j = await r.json();
      if(!j || j.ok === false) throw new Error((j && j.error) || 'OCR 识别失败');
      return j;
    }catch(e){ clearTimeout(timer); throw e; }
  },
  // OCR 图像素坐标 → 屏幕 CSS 像素
  // 量纲推导：1 pdf-pt × (dpi/72) = 图像像素；1 pdf-pt × viewport.scale = 屏幕 CSS 像素
  //   ⇒ css = img ÷ (dpi/72) × scale = img × 72 ÷ dpi × scale
  _ocrImgToCss(v, dpi, viewportScale){ return v * 72 / (dpi || 300) * viewportScale; },
  // 用 OCR 词框重建该页文本层（复用 .word-bubble 的点击/词典/翻译链路）；返回整页纯文本
  _buildOcrTextLayer(pageWrapper, viewport, pageNum, pageData, savedWords){
    const old = pageWrapper.querySelector('.ocr-text-layer');
    if(old) old.remove();
    const dpi = (pageData && pageData.dpi) || this._ocrState().dpi;
    const lines = (pageData && pageData.lines) || [];
    if(!lines.length) return '';
    const layer = document.createElement('div');
    layer.className = 'textLayer pdf-text-layer ocr-text-layer';
    layer.style.width = viewport.width + 'px';
    layer.style.height = viewport.height + 'px';
    layer.style.setProperty('--scale-factor', viewport.scale);
    const _allNotes = DB.getAllNotes();
    const _firstMap = {};
    _allNotes.forEach(n=>{
      if(n.type === 'word' || !n.type){
        const w = (n.word || '').toLowerCase();
        if(w && !_firstMap[w]) _firstMap[w] = n.firstPos || null;
      }
    });
    const saved = savedWords || new Set(_allNotes.map(n=>(n.word||'').toLowerCase()));
    const px = v => this._ocrImgToCss(v, dpi, viewport.scale);
    let pageText = '';
    lines.forEach(line=>{
      const b = line.b || [0,0,0,0];
      const lx0 = px(b[0]), ly0 = px(b[1]), lx1 = px(b[2]), ly1 = px(b[3]);
      const lh = Math.max(6, ly1 - ly0);
      pageText += (line.t || '') + ' ';
      const row = document.createElement('div');
      row.className = 'ocr-line';
      row.style.cssText = 'left:' + lx0 + 'px;top:' + ly0 + 'px;width:' + Math.max(1, lx1 - lx0) + 'px;height:' + lh + 'px;';
      (line.w || []).forEach(wd=>{
        const rawWord = (wd && wd.w) || '';
        if(!rawWord.trim()) return;
        // 剥离首尾标点，只把核心词做成可交互单元（与原文本层 Regex 规则一致）
        const mW = rawWord.trim().match(/^([^\w]*)([\w'-]+)([^\w]*)$/);
        if(!mW) return;
        const word = mW[2];
        const wx0 = px(wd.x0 != null ? wd.x0 : b[0]);
        const wy0 = px(wd.y0 != null ? wd.y0 : b[1]);
        const wx1 = px(wd.x1 != null ? wd.x1 : b[2]);
        const wy1 = px(wd.y1 != null ? wd.y1 : b[3]);
        const wh = Math.max(6, wy1 - wy0);
        const lower = word.toLowerCase();
        const fp = _firstMap[lower];
        const wIdx = this._pdfWordIdx++;
        const isSaved = saved.has(lower);
        const isFirst = !!(isSaved && fp && fp.docId === this.currentDocId && fp.view === 'pdf' && fp.pageNum === pageNum && fp.wIdx === wIdx);
        const span = document.createElement('span');
        span.className = 'word-bubble pdf-word-bubble ocr-word' + (isSaved ? ' saved' : '') + (isFirst ? ' saved-first' : '');
        span.textContent = word;
        span.dataset.word = word;
        span.dataset.wIdx = String(wIdx);
        span.dataset.posView = 'pdf';
        span.dataset.posPage = String(pageNum);
        span.style.cssText = 'left:' + (wx0 - lx0) + 'px;top:' + (wy0 - ly0) + 'px;width:' + Math.max(1, wx1 - wx0) + 'px;height:' + wh + 'px;font-size:' + wh + 'px;line-height:' + wh + 'px;';
        span.addEventListener('click', e => { e.stopPropagation(); this.onWordClick(e, word); });
        span.addEventListener('dblclick', e => { e.stopPropagation(); this.onWordDblClick(e, word); });
        // 词框均为 absolute 定位、彼此之间没有文本节点，直接框选整行时 selection.toString()
        // 会把词粘成 "Chapter3PhysicalExaminationoftheHeart"。这里在每个词框前补一个空格文本节点，
        // 只影响选区文本序列（DOM 顺序），不参与布局（span 已脱离文档流），复制/划词还原出正常空格。
        if(row.childNodes.length) row.appendChild(document.createTextNode(' '));
        row.appendChild(span);
      });
      layer.appendChild(row);
    });
    pageWrapper.appendChild(layer);
    if(!layer._phraseBound){ layer._phraseBound = true; this.bindPhraseSelect(layer); }
    this.bindOcrCopy(layer);
    return pageText.trim();
  },
  // 把已识别的页数据应用到当前 DOM：重建文本层、清除角标、更新页标记
  // silent=true 用于渲染循环内复用缓存（跳过元数据回写与提示条刷新，避免逐页写库）
  _applyOcrPage(pageNum, pageData, savedWords, silent){
    const ref = (this._pdfPageRefs || []).find(r=>r.pageNum === pageNum);
    if(!ref || !ref.element) return false;
    const pageText = this._buildOcrTextLayer(ref.element, ref.viewport, pageNum, pageData, savedWords);
    if(!pageText) return false;
    this._pdfPageTexts[pageNum] = pageText;
    this._pdfPageTextFlags[pageNum] = true;
    ref.element.classList.remove('pdf-page-no-text');
    const badge = ref.element.querySelector('.pdf-page-no-text-badge');
    if(badge) badge.remove();
    if(!silent){
      this._syncOcrMeta();
      this._refreshOcrNotice();
    }
    return true;
  },
  // 页内 OCR 状态角标（识别中 / 失败重试）
  _setPageOcrBadge(pageNum, text, retryMode){
    const ref = (this._pdfPageRefs || []).find(r=>r.pageNum === pageNum);
    if(!ref || !ref.element) return;
    let badge = ref.element.querySelector('.pdf-page-no-text-badge');
    if(!badge){
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'pdf-page-no-text-badge pdf-ocr-badge';
      ref.element.appendChild(badge);
    }
    badge.textContent = text || '本页未OCR · 点击识别';
    if(retryMode){
      badge.dataset.retry = '1';
      badge.onclick = ev => { ev.stopPropagation(); this.ocrOnePage(pageNum, { force: true }); };
    }else{
      badge.dataset.retry = '';
      badge.onclick = ev => { ev.stopPropagation(); this.ocrOnePage(pageNum); };
    }
  },
  // OCR 进度回写文档元数据（pageTextLayer / ocr / isScanned），供下次打开直接复用
  _syncOcrMeta(){
    const doc = this.currentDoc;
    if(!doc) return;
    const pc = doc.pageCount || this._pdfPageCount || 0;
    let flags = Array.isArray(doc.pageTextLayer) ? doc.pageTextLayer.slice() : [];
    while(flags.length < pc) flags.push(false);
    for(let i = 1; i <= pc; i++){
      if(this._pdfPageTextFlags[i]) flags[i - 1] = true;
    }
    doc.pageTextLayer = flags;
    const donePages = flags.filter(Boolean).length;
    doc.ocr = Object.assign({}, doc.ocr || {}, { engine: 'rapidocr', dpi: this._ocrState().dpi, donePages: donePages, totalPages: pc, updatedAt: Date.now() });
    if(pc > 0 && donePages >= pc){
      doc.isScanned = false; doc.hasTextLayer = true; doc.isMixedPdf = false;
    }else if(donePages > 0){
      doc.isScanned = false; doc.isMixedPdf = true;
    }
    try{
      DB.updateDoc(doc.id, { pageTextLayer: flags, ocr: doc.ocr, isScanned: doc.isScanned, hasTextLayer: doc.hasTextLayer, isMixedPdf: doc.isMixedPdf });
    }catch(e){ console.warn('OCR 元数据回写失败:', e); }
  },
  // OCR 结果落盘（合并写入，避免逐页反复写大数据）
  // docOverride：批量识别期间即使 currentDoc 漂移（切文档 / 退回列表）也能落到正确的缓存键
  async _saveOcrCache(docOverride){
    const st = this._ocrState();
    // 【v29 修正】优先按识别会话绑定的 docId 定位文档，而不是 currentDoc：
    // 批量识别期间用户切文档 / 导入新文件会让 currentDoc 漂移，旧逻辑会把 A 文档的页结果
    // 合并写进 B 文档的缓存键，造成跨文档缓存污染（B 的 cachePages 甚至超过自身页数）。
    const boundDoc = (st && st.docId && DB.getDoc) ? DB.getDoc(st.docId) : null;
    const doc = docOverride || boundDoc || this.currentDoc;
    if(!doc || !doc.id) return false;
    if(st.saving){ st.dirty = true; return false; }
    st.saving = true;
    try{
      const ok = await DB.putOcrData(doc, { v: 1, dpi: st.dpi, at: Date.now(), pages: st.pages });
      st.dirty = false;
      st.lastSavedAt = Date.now();
      if(!ok) this._warnOcrCacheFail();
      else this._mirrorCacheMeta(doc, st.pages);
      return !!ok;
    }catch(e){
      console.warn('OCR 缓存保存失败:', e);
      this._warnOcrCacheFail();
      return false;
    }finally{
      st.saving = false;
      // 延迟重试（不再同步递归，避免深层调用栈与重复写盘）
      if(st.dirty && !st._retryQueued){
        st._retryQueued = true;
        setTimeout(()=>{ st._retryQueued = false; this._saveOcrCache(docOverride); }, 400);
      }
    }
  },
  // 【v29 第3条】把缓存页数镜像进文档元数据（doc.ocr.cachePages）：
  // 启动自检要判断"识别结果是否还在本地"，但启动时读全量 IndexedDB 数据太重，
  // 因此落库时顺手记下页数；自检只比对元数据 + 一次 keys 扫描，零 PDF 渲染、零重扫。
  _mirrorCacheMeta(doc, pages){
    if(!doc) return;
    const n = pages ? Object.keys(pages).length : 0;
    if(!doc.ocr || typeof doc.ocr !== 'object') doc.ocr = { engine:'rapidocr', status:'pending', donePages:[], pageResults:{} };
    if(Number(doc.ocr.cachePages) === n && doc.ocr.cacheAt){ return; }
    doc.ocr.cachePages = n;
    doc.ocr.cacheAt = Date.now();
    try{ DB.updateDoc(doc.id, { ocr: doc.ocr }); }catch(e){}
    try{ if(typeof OcrAuto !== 'undefined') OcrAuto.onMetaChanged(doc); }catch(e){}
  },
  // 【v27 新增】缓存写入失败的可见提示（只提示一次，避免识别过程中反复刷屏）
  _warnOcrCacheFail(){
    if(this._ocrCacheWarned) return;
    this._ocrCacheWarned = true;
    console.warn('[OCR] 结果写入 IndexedDB 失败：重新打开文档时这些页将无法复用');
    try{ Toast.show('OCR 结果写入本地缓存失败，重新打开文档时可能需重新识别'); }catch(e){}
  },
  // 【v27 新增】批量识别期间的增量落盘：距上次保存超过 1.2s 或累计满 2 页即写一次。
  // 旧版只在整本识别结束的 finally 里写一次，识别到 78 页时关闭 / 刷新浏览器 → 缓存全丢，
  // 而元数据 doc.pageTextLayer 已逐页写盘，于是重开显示"已识别 78/118 页"却无文字层。
  _saveOcrCacheThrottled(doc){
    const st = this._ocrState();
    st._pendSinceSave = (st._pendSinceSave || 0) + 1;
    const idle = Date.now() - (st.lastSavedAt || 0);
    if(idle < 1200 && st._pendSinceSave < 2) return;
    st._pendSinceSave = 0;
    this._saveOcrCache(doc);
  },
  // 【v27 新增】页面隐藏 / 刷新 / 关闭前强制落盘（增量落盘之外的兜底）
  _bindOcrFlushHooks(){
    if(this._ocrFlushBound) return;
    this._ocrFlushBound = true;
    const flush = () => {
      const st = this._ocr;
      if(!st || !st.pages || !Object.keys(st.pages).length) return;
      let doc = this.currentDoc;
      if(!doc || (st.docId && String(doc.id) !== String(st.docId))){
        doc = (st.docId && DB.getDoc) ? DB.getDoc(st.docId) : doc;
      }
      if(!doc || !doc.id) return;
      try{ DB.putOcrData(doc, { v: 1, dpi: st.dpi, at: Date.now(), pages: st.pages }); }catch(e){}
    };
    document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden') flush(); });
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  },
  // 【v27 新增】渲染后校正元数据：以实际渲染出的文本层为准回写 doc.pageTextLayer，
  // 让"已识别 N 页"的计数始终等于真实可划词页数；被丢掉的历史识别页记入 ocr.lostPages 供提示条说明。
  _reconcileOcrMeta(pageCount){
    const doc = this.currentDoc;
    if(!doc) return;
    const pc = pageCount || doc.pageCount || this._pdfPageCount || 0;
    if(!pc) return;
    const realFlags = [];
    for(let i = 1; i <= pc; i++) realFlags.push(!!this._pdfPageTextFlags[i]);
    const oldFlags = Array.isArray(doc.pageTextLayer) ? doc.pageTextLayer : [];
    const realDone = realFlags.filter(Boolean).length;
    const oldDone = oldFlags.filter(Boolean).length;
    let diff = oldFlags.length !== pc;
    if(!diff){
      for(let i = 0; i < pc; i++){ if(!!oldFlags[i] !== realFlags[i]){ diff = true; break; } }
    }
    if(!diff) return;
    doc.pageTextLayer = realFlags;
    const ocrMeta = Object.assign({}, doc.ocr || {}, { donePages: realDone, totalPages: pc, updatedAt: Date.now() });
    const lost = Math.max(0, oldDone - realDone);
    if(lost > 0) ocrMeta.lostPages = Math.max(lost, Number(ocrMeta.lostPages) || 0);
    else if(ocrMeta.lostPages) delete ocrMeta.lostPages;
    doc.ocr = ocrMeta;
    if(realDone === 0){ doc.isScanned = true; doc.hasTextLayer = false; doc.isMixedPdf = false; }
    else { doc.isScanned = false; doc.hasTextLayer = true; doc.isMixedPdf = true; }
    try{
      DB.updateDoc(doc.id, { pageTextLayer: realFlags, ocr: ocrMeta, isScanned: doc.isScanned, hasTextLayer: doc.hasTextLayer, isMixedPdf: doc.isMixedPdf });
    }catch(e){ console.warn('OCR 元数据校正失败:', e); }
    if(lost > 0) console.warn('[OCR] 有 ' + lost + ' 页此前的识别结果未写入本地缓存（重开需重新识别）');
    try{ if(typeof OcrAuto !== 'undefined') OcrAuto.onMetaChanged(doc); }catch(e){}
  },
  // 单页 OCR：命中缓存直接应用，否则栅格化→识别→建层→缓存
  async ocrOnePage(pageNum, opt){
    opt = opt || {};
    const st = this._ocrState();
    if(!this._pdfDoc){ Toast.show('PDF 未就绪，请稍后重试'); return false; }
    // 【v28】批量并发模式下由 ocrAllPages 统一管控（st.running），单页请求不再互斥；
    // 手动单页识别仍走 busy 互斥，避免用户连点造成同一页并发重建文本层。
    if(st.busy && !opt.parallel){ Toast.show('OCR 正在运行，请稍候'); return false; }
    const cached = st.pages[pageNum];
    if(cached && !opt.force){
      // 【v27 修复】缓存命中且能真正重建出文本层才算复用成功；
      // 若缓存残缺（无有效词行 / 空页），必须丢弃该页缓存后重新识别，
      // 否则这页会永远停在"未OCR"状态且点了识别也不会重跑。
      if(this._applyOcrPage(pageNum, cached, opt.savedWords)) return true;
      delete st.pages[pageNum];
      st.dirty = true;
      console.warn('[OCR] 第 ' + pageNum + ' 页缓存无有效文字行，已丢弃并重新识别');
    }
    if(!opt.parallel){ st.busy = true; st.cancel = false; }
    st.currentPage = pageNum;
    this._setPageOcrBadge(pageNum, '识别中… 0%');
    this._refreshOcrNotice();
    const t0 = Date.now();
    try{
      const ready = await this.ocrHealth();
      if(!ready){
        this._setPageOcrBadge(pageNum, 'OCR 服务未启动 · 点此看说明', true);
        this._ocrServiceDownHint();
        return false;
      }
      this._setPageOcrBadge(pageNum, '渲染页面…');
      // 注意：_ocrRasterize 需要 PDFPageProxy（单页对象），不能直接传 PDFDocumentProxy，
      // 否则内部 page.getViewport 未定义会抛错并被上层当成"识别失败"。pageNum 为 1-based。
      const pageProxy = await this._pdfDoc.getPage(pageNum);
      const raster = await this._ocrRasterize(pageProxy, st.dpi);
      this._setPageOcrBadge(pageNum, '识别中…');
      const res = await this._ocrRecognize(raster, pageNum);
      const lines = (res.lines || []).map(l=>({ t: l.text || '', c: (typeof l.conf === 'number' ? l.conf : 0), b: l.bbox || [0,0,0,0], w: (l.words || []).map(w=>({ w: w.w || '', x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 })) }));
      const pageData = { dpi: res.dpi || st.dpi, imw: res.width || raster.imgW, imh: res.height || raster.imgH, lines: lines };
      st.pages[pageNum] = pageData;
      st.lastElapsed = res.elapsed || (Date.now() - t0);
      st.lastConf = lines.length ? (lines.reduce((a,l)=>a + (l.c || 0), 0) / lines.length) : 0;
      this._applyOcrPage(pageNum, pageData, opt.savedWords);
      st.dirty = true;
      if(opt.persist !== false) this._saveOcrCache();
      return lines.length > 0;
    }catch(e){
      console.warn('OCR 单页失败 page=' + pageNum, e);
      const msg = (e && e.name === 'AbortError') ? '识别超时 · 点此重试' : '识别失败 · 点此重试';
      this._setPageOcrBadge(pageNum, msg, true);
      Toast.show('第 ' + pageNum + ' 页 OCR 失败：' + ((e && e.message) || e));
      return false;
    }finally{
      if(!opt.parallel){ st.busy = false; }
      st.currentPage = 0;
      this._refreshOcrNotice();
    }
  },
  // 整本批量 OCR：仅处理"无文本层且未识别"的页，逐页更新进度，可中止
  /* 【v30】OCR 前逐页复核：元数据标记「无文本层」的页，可能来自 v29 及更早版本的误判
     （未配置 CMap 时 getTextContent 静默返回 0 items）。这里用 pdf.js 轻量复核一次，
     结果按页缓存在 _pdfTextVerified，避免同一页重复解析。返回可提取文本（'' 表示确无文本层）。 */
  async _verifyPdfTextLayer(pageNum){
    if(!this._pdfTextVerified) this._pdfTextVerified = {};
    if(this._pdfTextVerified[pageNum] === false) return '';
    if(this._pdfPageTexts && this._pdfPageTexts[pageNum]){
      this._pdfTextVerified[pageNum] = true;
      return this._pdfPageTexts[pageNum];
    }
    if(!this._pdfDoc) return '';
    try{
      const page = await this._pdfDoc.getPage(pageNum);
      const tc = await page.getTextContent();
      const items = (tc && tc.items) || [];
      const texts = [];
      for(let k = 0; k < items.length; k++){
        const it = items[k];
        if(it && it.str && String(it.str).trim()) texts.push(String(it.str).trim());
      }
      if(texts.length){
        this._pdfTextVerified[pageNum] = true;
        return texts.join(' ');
      }
    }catch(e){
      console.warn('[v30] 第 ' + pageNum + ' 页文本层复核失败:', e);
      return '';
    }
    this._pdfTextVerified[pageNum] = false;
    return '';
  },
  /* 【v30】把复核结果回写文档元数据，清掉错误的「无文本层 / 待 OCR」状态 */
  _healPdfTextMeta(fixedPages){
    const doc = this.currentDoc;
    if(!doc || doc.type !== 'pdf') return;
    const pc = this._pdfPageCount || doc.pageCount || 0;
    if(!pc) return;
    const flags = [];
    for(let i = 1; i <= pc; i++) flags.push(!!this._pdfPageTextFlags[i]);
    const textPageCount = flags.filter(Boolean).length;
    doc.pageCount = pc;
    doc.pageTextLayer = flags;
    doc.textPageCount = textPageCount;
    doc.isScanned = textPageCount === 0;
    doc.hasTextLayer = textPageCount > 0;
    doc.isMixedPdf = textPageCount > 0 && textPageCount < pc;
    doc.ocr = doc.ocr || {};
    if(textPageCount >= pc){
      doc.ocr.status = 'not-needed';
      doc.ocr.lostPages = [];
    }else if(doc.ocr.status === 'not-needed' || !doc.ocr.status){
      doc.ocr.status = 'pending';
    }
    DB.updateDoc(doc.id, {
      pageCount: pc,
      pageTextLayer: flags,
      textPageCount: textPageCount,
      isScanned: doc.isScanned,
      hasTextLayer: doc.hasTextLayer,
      isMixedPdf: doc.isMixedPdf,
      ocr: doc.ocr
    });
    try{ this._syncOcrMeta(); this._refreshOcrNotice(); }catch(e){}
    try{ if(typeof OcrAuto !== 'undefined'){ OcrAuto.auditAll(); OcrAuto.refreshBadges(); } }catch(e){}
    console.log('[v30] 文本层元数据自愈：复核修正 ' + (fixedPages || 0) + ' 页');
  },
  async ocrAllPages(opt){
    opt = opt || {};
    const st = this._ocrState();
    if(st.running || st.busy){ Toast.show('OCR 正在运行，请稍候'); return; }
    if(!this._pdfDoc){ Toast.show('PDF 未就绪，请稍后重试'); return; }
    const ready = await this.ocrHealth(true);
    if(!ready){ this._ocrServiceDownHint(); return; }
    const pc = this._pdfPageCount || 0;
    if(!pc){ Toast.show('页数未知，请等页面加载完成'); return; }
    const todo = [];
    let appliedCached = 0;
    let selfHealed = 0; // 【v30】复核判定「其实有文本层」的页数
    // 【v29 修正】识别会话换文档时清空页集合：st.pages 是"当前会话已识别页"的内存合并源，
    // 若不清空，上一本文档的页会被当成本文档页一起落盘/复用，既污染缓存也会误判"已有文本层"。
    // 已落盘的缓存页不靠 st.pages 复用：重开文档由 renderPdfOriginal 从 IndexedDB 重建文本层，
    // _pdfPageTextFlags[i] 已为 true，本循环会直接跳过，因此清空不影响第4条「重开 0 次 OCR」。
    const sessionDoc = this.currentDoc;
    if(sessionDoc && sessionDoc.id && String(st.docId || '') !== String(sessionDoc.id)){
      st.pages = {};
      st.failed = {};
      st.dirty = false;
      st.docId = sessionDoc.id;
    }
    for(let i = 1; i <= pc; i++){
      if(this._pdfPageTextFlags[i] && !opt.forceAll) continue;
      // 【v27 修复】旧判定为 !flags[i] && !st.pages[i]：只要缓存里"有该页"就跳过识别，
      // 但缓存可能残缺（无有效词行）→ 该页被永远跳过，页面上仍不能划词。
      // 这里改为以"能否真正重建文本层"为准：先试着静默应用缓存，成功即视为已具备；
      // 失败说明缓存不可用，丢弃后纳入本批重新识别。
      if(!opt.forceAll && st.pages[i]){
        if(this._applyOcrPage(i, st.pages[i], null, true)){ appliedCached++; continue; }
        delete st.pages[i];
        st.dirty = true;
      }
      /* 【v30】入队前逐页复核：真实扫描页之外，历史上被误判「无文本层」的页不应再跑 OCR。
         复核到文本层即回写内存页表并跳过该页（元数据统一在循环结束后回写）。 */
      if(!opt.forceAll){
        const verifiedTxt = await this._verifyPdfTextLayer(i);
        if(verifiedTxt){
          this._pdfPageTextFlags[i] = true;
          this._pdfPageTexts[i] = verifiedTxt;
          selfHealed++;
          continue;
        }
      }
      todo.push(i);
    }
    // 刚由缓存补齐的页：同步一次元数据与提示条（计数立刻与实际可划词页数一致）
    if(appliedCached > 0){ this._syncOcrMeta(); this._refreshOcrNotice(); }
    if(selfHealed > 0){
      /* 【v30】复核发现有文本层的存量页：回写元数据、清掉错误的 OCR 排队状态 */
      try{ this._healPdfTextMeta(selfHealed); }catch(e){ console.warn('[v30] 回写文本层元数据失败:', e); }
      Toast.show('检测到 ' + selfHealed + ' 页其实有文本层（此前被判为无文本层），已修正元数据并跳过 OCR');
    }
    if(!todo.length){ Toast.show('所有页面均已有文本层，无需 OCR'); return; }
    st.running = true; st.cancel = false;
    // 【v27 修复】锁定本批识别所属文档，并在识别过程中增量落盘 + 绑定关闭/隐藏前落盘，
    // 避免"识别到一半关闭或刷新 → 缓存全丢、只剩元数据计数"的老问题
    const ocrDoc = this.currentDoc;
    if(ocrDoc && ocrDoc.id) st.docId = ocrDoc.id;
    // 用户已主动补齐识别：清掉"历史结果未落盘"标记，避免提示条长期残留
    if(ocrDoc && ocrDoc.ocr && Number(ocrDoc.ocr.lostPages || 0) > 0){
      delete ocrDoc.ocr.lostPages;
      try{ DB.updateDoc(ocrDoc.id, { ocr: ocrDoc.ocr }); }catch(e){}
    }
    this._bindOcrFlushHooks();
    st.progress = { done:0, total:todo.length, page:0, ok:0, fail:0, startedAt:Date.now() };
    this._refreshOcrNotice();
    const notes = DB.getAllNotes();
    const savedWords = new Set(notes.map(n=>(n.word||'').toLowerCase()));
    let ok = 0, fail = 0;
    const failedPages = [];
    // 【v28】并发请求池：路数跟随服务端推理实例数（/health 的 workers），
    // 并允许 opt.concurrency 覆盖（调试用）。默认 1 路的原因：实测本机 8 物理核上
    // RapidOCR 单实例已吃满算力（65.7s/12 页），开 2~4 路反而因线程超订变慢
    // （2×4 线程=94.1s、4×2 线程=83.4s），故仅在服务端真有多实例时才多路并发喂满。
    const srvW = Math.max(1, Math.min(4, Math.floor(st.srvWorkers || 1)));
    const CONC = Math.max(1, Math.min(6, (opt.concurrency || srvW) | 0));
    st.progress.conc = Math.min(CONC, todo.length);
    try{
      let cursor = 0;
      // 每路 worker 循环取号，取完即退出；单页失败重试 1 次，单页失败不中断整批
      const worker = async () => {
        for(;;){
          if(st.cancel) return;
          const k = cursor++;
          if(k >= todo.length) return;
          const p = todo[k];
          st.progress.page = p;
          this._refreshOcrNotice();
          let r = false;
          try{
            r = await this.ocrOnePage(p, { persist:false, savedWords, parallel:CONC > 1 });
          }catch(e){ console.warn('OCR 批量单页异常 page=' + p, e); r = false; }
          if(!r && !st.cancel && st.alive !== false){
            // 失败重试 1 次：可能是服务排队/瞬时超时；force 让 ocrOnePage 跳过缓存强制重识别
            try{ r = await this.ocrOnePage(p, { persist:false, savedWords, parallel:CONC > 1, force:true }); }catch(e2){ r = false; }
          }
          if(r){ ok++; st.dirty = true; this._saveOcrCacheThrottled(ocrDoc); }
          else { fail++; failedPages.push(p); }
          st.progress.done = (st.progress.done || 0) + 1;
          st.progress.ok = ok; st.progress.fail = fail;
          st.progress.elapsedMs = Date.now() - (st.progress.startedAt || Date.now());
          this._refreshOcrNotice();
          if(!r && st.alive === false){ st.cancel = true; return; } // 服务掉线，停止空转
        }
      };
      const lanes = [];
      for(let i = 0; i < Math.min(CONC, todo.length); i++) lanes.push(worker());
      await Promise.all(lanes);
    }finally{
      st.running = false; st.progress.page = 0;
      st.dirty = true;
      await this._saveOcrCache(ocrDoc);
      this._syncOcrMeta();
      this._refreshOcrNotice();
      Toast.show(st.cancel ? ('已中止 OCR，本次完成 ' + ok + ' 页') : ('OCR 完成：成功 ' + ok + ' 页，失败 ' + fail + ' 页'));
      // 整本识别结束后提示条会随 isScanned=false 一并消失，此处补一次性的存储风险告知：
      // 实测本地页面拿不到 persist 授权，OCR 结果存 IndexedDB 仍可能被系统深度清理回收，
      // 而重新识别代价高（每页 2~3 秒）。只提示一次，避免反复打扰。
      if(ok > 0 && !this._ocrPersistTipShown){
        const ps = (typeof FStore !== 'undefined' && FStore.getPersistState) ? FStore.getPersistState() : 'pending';
        if(ps !== 'granted'){
          this._ocrPersistTipShown = true;
          setTimeout(()=>{ try{ Toast.show('提示：浏览器未授予持久化存储权限，OCR 缓存可能被系统清理，届时需重新识别'); }catch(e){} }, 2600);
        }
      }
    }
  },
  // 中止正在进行的批量 OCR（当前页识别完成后停）
  cancelOcr(){
    const st = this._ocrState();
    if(!st.running){ Toast.show('当前没有正在运行的 OCR 任务'); return; }
    st.cancel = true;
    Toast.show('正在中止 OCR…');
  },
  // 刷新顶部 OCR 提示条（无文本层页数 / 识别进度 / 整本 OCR 入口）
  _refreshOcrNotice(){
    const doc = this.currentDoc;
    const host = document.getElementById('pdf-original-container');
    if(!doc || !host) return;
    const st = this._ocrState();
    const info = this.getPdfTextLayerInfo(doc);
    let bar = document.getElementById('pdf-ocr-notice');
    // 【v27 修复】恢复阶段（缓存页逐页重建中）也要显示提示条，否则渲染初期会误删
    const restoring = this._ocrRestore;
    const need = info.isScanned || info.missingPages.length > 0 || st.running || !!(restoring && restoring.applying);
    if(!need){ if(bar) bar.remove(); return; }
    if(!bar){
      bar = document.createElement('div');
      bar.id = 'pdf-ocr-notice';
      const pagesBox = document.getElementById('pdf-pages-container');
      if(pagesBox) host.insertBefore(bar, pagesBox); else host.appendChild(bar);
    }
    bar.className = 'pdf-ocr-notice ' + (info.isScanned ? 'pdf-ocr-notice-scan' : 'pdf-ocr-notice-mixed');
    const total = info.pageCount || 0;
    const done = (info.pageTextLayer || []).filter(Boolean).length;
    let tag = '扫描件', text = '', act = '';
    // 【v27 新增】历史识别结果未落盘时的补充说明，避免"计数说有 78 页、实际一页都不能划词"的困惑
    const lostPages = Number((doc.ocr && doc.ocr.lostPages) || 0);
    const lostNote = lostPages > 0 ? '（其中 ' + lostPages + ' 页此前的识别结果未写入本地缓存，需重新识别）' : '';
    if(st.running){
      const pr = st.progress || {};
      const dN = pr.done || 0, tN = pr.total || 0;
      const elMs = pr.startedAt ? (Date.now() - pr.startedAt) : 0;
      // 【v28】并发下"第几页"已无意义，改为 已完成 X/总数 + 并发路数 + 耗时 + 预计剩余
      const elTxt = elMs >= 1000 ? (Math.round(elMs / 1000) + 's') : (Math.round(elMs / 100) / 10 + 's');
      let etaTxt = '';
      if(dN > 0 && tN > dN){
        const etaS = Math.round(elMs / dN * (tN - dN) / 1000);
        etaTxt = '，预计剩余 ' + (etaS >= 60 ? (Math.floor(etaS / 60) + 'm' + (etaS % 60) + 's') : (etaS + 's'));
      }
      tag = '识别中';
      text = '正在 OCR：已完成 ' + dN + '/' + tN + ' 页（成功 ' + (pr.ok || 0) + '，失败 ' + (pr.fail || 0) + '）'
        + '，并发 ' + (pr.conc || 1) + ' 路，耗时 ' + elTxt + etaTxt + '，正在处理第 ' + (pr.page || 0) + ' 页';
      act = '<button type="button" class="pdf-ocr-btn" onclick="ReaderView.cancelOcr()">中止</button>';
    }else if(restoring && restoring.applying){
      // 恢复期文案：只报真实已恢复页数 / 缓存总页数，不引用旧元数据计数
      tag = '恢复文字层';
      text = '正在应用已保存的识别结果：已恢复 ' + (restoring.applied || 0) + '/' + (restoring.total || 0) + ' 页，页面渲染至第 ' + (restoring.page || 0) + '/' + total + ' 页…';
    }else if(info.isScanned){
      text = '本 PDF 共 ' + total + ' 页，全部无文本层（扫描件）。已识别 ' + done + '/' + total + ' 页；未识别页暂不支持划词、翻译与标注。' + lostNote;
      act = '<button type="button" class="pdf-ocr-btn" onclick="ReaderView.ocrAllPages()">整本 OCR</button>';
    }else{
      tag = '部分页无文本层';
      text = '第 ' + this._formatPageList(info.missingPages) + '无文本层，其余正常。已识别 ' + done + '/' + total + ' 页。' + lostNote;
      act = '<button type="button" class="pdf-ocr-btn" onclick="ReaderView.ocrAllPages()">识别缺失页</button>';
    }
    // 已识别页存在、而缓存未获持久化授权时，追加一句低调风险告知：
    // OCR 成本高（每页 2~3 秒，整本可能十几分钟），用户需要知道系统深度清理后可能要重跑。
    // 实测 file:// 与 http://127.0.0.1 都拿不到 persist 授权，属本地页面常规行为，
    // 因此只在「已有识别结果」时提示，未识别时不打扰。
    const persistState = (typeof FStore !== 'undefined' && FStore.getPersistState) ? FStore.getPersistState() : 'pending';
    const riskTip = (done > 0 && persistState !== 'granted')
      ? '<span class="pdf-ocr-notice-risk">缓存未获持久化授权，系统深度清理后需重新识别</span>'
      : '';
    bar.innerHTML = '<span class="pdf-ocr-notice-tag">' + tag + '</span><span class="pdf-ocr-notice-text">' + text + '</span>' + act + riskTip;
    bar.title = riskTip
      ? '浏览器未授予持久化存储权限（本地页面的常规行为）。OCR 结果保存在 IndexedDB，极端磁盘清理时可能被回收，届时需重新识别。'
      : '';
  },
  // OCR 服务未启动时的引导（服务是本地 Python，需手动拉起 bat）
  _ocrServiceDownHint(){
    Toast.show('OCR 服务未启动：请双击运行 output 目录下的「一键启动阅读器.bat」，待其提示 OCR 服务已就绪后再点击识别');
    console.warn('[OCR] 服务不可用，请双击 output/一键启动阅读器.bat 启动服务（监听 127.0.0.1:8791）');
  },
  // --- OCR 模块 D3 结束 ---
  // --- OCR 模块 D2 结束 ---
  // --- OCR 模块 D1 结束 ---
  // --- OCR 模块 C 结束 ---
  // --- OCR 模块 B 结束 ---
  // --- OCR 模块 A 结束 ---
  // 为PDF文本层绑定词组拖选（跨页生效）
  bindPdfPhraseSelect(){
    const layers = document.querySelectorAll('.pdf-text-layer');
    layers.forEach(layer=>{
      if(layer._phraseBound) return;
      layer._phraseBound = true;
      this.bindPhraseSelect(layer);
    });
  },
  changePdfZoom(delta){
    this._pdfScale = Math.max(0.4, Math.min(3.0, (this._pdfScale || 1.4) + delta));
    this.renderContent();
    // 缩放变更：即时保存进度
    this.flushProgressSave();
  },
  resetPdfZoom(){
    this._pdfScale = 1.4;
    this.renderContent();
    // 缩放重置：即时保存进度
    this.flushProgressSave();
  },
  scrollPdfPage(direction){
    const container = document.getElementById('reader-content');
    const pages = document.querySelectorAll('.pdf-page-wrapper');
    if(!pages.length) return;
    const currentScroll = container.scrollTop;
    let targetPage = 1;
    pages.forEach((p, i) => {
      if(p.offsetTop <= currentScroll + 100) targetPage = i + 1;
    });
    targetPage = Math.max(1, Math.min(pages.length, targetPage + direction));
    this.jumpToPdfPage(targetPage);
  },
  // 计算当前可见的 PDF 页（与上一页/下一页按钮同一判定口径）
  computePdfCurrentPage(){
    const container = document.getElementById('reader-content');
    const pages = container ? container.querySelectorAll('.pdf-page-wrapper') : [];
    if(!pages.length) return 1;
    const scrollTop = container.scrollTop;
    let cur = 1;
    pages.forEach((p, i) => {
      if(p.offsetTop <= scrollTop + 100) cur = i + 1;
    });
    return cur;
  },
  // 跳转到指定物理页（上一页/下一页/输入跳转共用）
  jumpToPdfPage(n){
    const container = document.getElementById('reader-content');
    const pages = container ? container.querySelectorAll('.pdf-page-wrapper') : [];
    if(!pages.length) return;
    n = Math.max(1, Math.min(pages.length, parseInt(n, 10) || 1));
    const target = pages[n - 1];
    if(target) container.scrollTo({ top: target.offsetTop - 20, behavior: 'smooth' });
    // 翻页（上下页按钮 / 输入页码）：即时保存目标页码
    this.saveProgressNow(n);
  },
  // 同步悬浮翻页栏页码：当前页 / 总页数 + 内部印刷页码（辅助）
  updatePdfPageIndicator(){
    const curEl = document.getElementById('pdf-page-cur');
    const totalEl = document.getElementById('pdf-page-total');
    const printedEl = document.getElementById('pdf-page-printed');
    if(!curEl || !totalEl) return;
    const cur = this.computePdfCurrentPage();
    const total = this._pdfPageCount || document.querySelectorAll('.pdf-page-wrapper').length;
    if(curEl.textContent !== String(cur)) curEl.textContent = cur;
    if(totalEl.textContent !== String(total)) totalEl.textContent = total;
    if(printedEl){
      const printed = this._pdfPrintedPages && this._pdfPrintedPages[cur];
      printedEl.textContent = printed ? `文档页码 ${printed}` : '';
      printedEl.classList.toggle('hidden', !printed);
    }
  },
  // 绑定 PDF 滚动跟踪：滚动画布/上一页下一页/目录跳转均触发 scroll，实时同步页码
  bindPdfPageTracking(){
    const container = document.getElementById('reader-content');
    if(!container || container._pdfTrackBound) return;
    container._pdfTrackBound = true;
    let timer = null;
    container.addEventListener('scroll', () => {
      if(!document.getElementById('pdf-page-indicator')) return;
      if(timer) return;
      timer = setTimeout(() => { timer = null; this.updatePdfPageIndicator(); }, 60);
    }, { passive: true });
    window.addEventListener('resize', () => {
      if(document.getElementById('pdf-page-indicator')) this.updatePdfPageIndicator();
    });
    // 悬浮翻页栏点击 → 输入页码跳转（input 自身点击已 stopPropagation）
    const ind = document.getElementById('pdf-page-indicator');
    if(ind && !ind._pdfClickBound){
      ind._pdfClickBound = true;
      ind.addEventListener('click', () => this.startPdfPageInput());
    }
  },
  // 识别 PDF 页内印刷页码（辅助显示）：取文本末尾独立数字 token，
  // 且与物理页偏差 <= 3 才视为可靠（避免把章节编号/尾注数字当页码）
  detectPrintedPageNumber(pageText, pageCount, pageNum){
    if(!pageText) return null;
    const candidates = [];
    const re = /(?:^|[\s\u00A0])(\d{1,4})(?:[\s\u00A0]|$)/g;
    let m;
    while((m = re.exec(pageText)) !== null){
      const v = parseInt(m[1], 10);
      if(v >= 1 && v <= pageCount * 2) candidates.push(v);
    }
    if(!candidates.length) return null;
    const candidate = candidates[candidates.length - 1];
    if(Math.abs(candidate - pageNum) > 3) return null;
    return candidate;
  },
  // 点击页码开始输入跳转
  startPdfPageInput(){
    const ind = document.getElementById('pdf-page-indicator');
    if(!ind) return;
    const cur = document.getElementById('pdf-page-cur');
    const sep = document.getElementById('pdf-page-sep');
    const input = document.getElementById('pdf-page-input');
    if(!input || !cur || !sep) return;
    cur.style.display = 'none'; sep.style.display = 'none';
    input.style.display = 'inline-block';
    input.value = String(this.computePdfCurrentPage());
    input.focus(); input.select();
    input.onkeydown = (e) => {
      if(e.key === 'Enter') this.commitPdfPageInput();
      else if(e.key === 'Escape') this.cancelPdfPageInput();
      e.stopPropagation();
    };
    input.onblur = () => this.commitPdfPageInput();
    input.onclick = (e) => e.stopPropagation();
  },
  commitPdfPageInput(){
    const input = document.getElementById('pdf-page-input');
    if(!input || input.style.display === 'none') return;
    const v = parseInt(input.value, 10);
    this.cancelPdfPageInput();
    if(!isNaN(v)) this.jumpToPdfPage(v);
  },
  cancelPdfPageInput(){
    const input = document.getElementById('pdf-page-input');
    const cur = document.getElementById('pdf-page-cur');
    const sep = document.getElementById('pdf-page-sep');
    if(!input) return;
    input.style.display = 'none';
    if(cur) cur.style.display = '';
    if(sep) sep.style.display = '';
  },
  // 精读模式
  renderIntensive(container){
    const paras = this.currentDoc.paragraphs || [];
    if(paras.length===0){
      container.innerHTML = '<div class="empty-state"><p>文档内容为空</p></div>'; return;
    }
    if(this.paraIdx >= paras.length) this.paraIdx = paras.length - 1;
    const para = paras[this.paraIdx];
    const sentences = Parser.splitSentences(para);
    if(this.sentIdx >= sentences.length) this.sentIdx = 0;
    const sentence = sentences[this.sentIdx] || '';
    container.innerHTML = `
      <div class="intensive-box">
        <div class="intensive-text" id="intensive-sentence"></div>
        <!-- 内联翻译结果 -->
        <div id="intensive-translations" class="intensive-translations"></div>
        <!-- 语法分析结果 -->
        <div id="intensive-grammar" class="intensive-grammar"></div>
        <div style="margin-top:8px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button class="btn" onclick="ReaderView.aiExplainCurrentSentence()" style="font-size:12px;padding:4px 10px;">🤖 AI解释此句</button>
          <button class="btn" onclick="ReaderView.analyzeSentenceGrammar()" style="font-size:12px;padding:4px 10px;background:linear-gradient(135deg,#5b3a8c,#6b4c9a);color:#fff;border:none;">🔬 语法分析</button>
        </div>
        <div class="intensive-nav">
          <button class="btn" onclick="ReaderView.prev()" ${this.paraIdx===0&&this.sentIdx===0?'disabled':''}>← 上一句</button>
          <span class="intensive-counter">段落 ${this.paraIdx+1}/${paras.length} · 句 ${this.sentIdx+1}/${sentences.length}</span>
          <button class="btn btn-primary" onclick="ReaderView.next()">下一句 →</button>
        </div>
        <div style="margin-top:16px;font-size:12px;color:var(--text-3);">
          💡 单击单词翻译 · 双击查看详情 · 拖动选词组 · 已收藏带绿下划线
        </div>
      </div>
    `;
    // 渲染单词气泡
    this.renderWords(document.getElementById('intensive-sentence'), sentence, {view:'intensive', paraIdx:this.paraIdx, sentIdx:this.sentIdx});
    // 渲染内联翻译（已持久保存的）
    this.renderInlineTranslations();
    // 渲染已保存的语法分析（若无缓存则自动异步分析并持久化）
    this.renderGrammarAnalysis();
    this.ensureGrammarAnalyzed(sentence);
    this.saveProgress();
  },
  // 确保当前句子已有语法分析结果；若无则自动分析并保存
  async ensureGrammarAnalyzed(sentence){
    if(!this.currentDoc) return;
    const key = this.paraIdx + ':' + this.sentIdx;
    if(!this.currentDoc.sentenceData) this.currentDoc.sentenceData = {};
    if(!this.currentDoc.sentenceData[key]) this.currentDoc.sentenceData[key] = { words: {} };
    const existing = this.currentDoc.sentenceData[key].grammar;
    if(existing && existing.components && existing.components.length > 0) return;
    if(!sentence){ const paras = this.currentDoc.paragraphs||[]; const p = paras[this.paraIdx]||''; const sents = Parser.splitSentences(p); sentence = sents[this.sentIdx]||''; }
    if(!sentence || sentence.length < 3) return;
    // 显示加载提示
    const container = document.getElementById('intensive-grammar');
    if(container && !container.innerHTML.trim()){
      container.innerHTML = '<div class="grammar-loading">🔬 自动分析句子结构...</div>';
    }
    try{
      const result = GrammarAnalyzer.analyze(sentence);
      // 若已保存过整句翻译，直接复用；否则留空（用户后续手动触发翻译即可，避免自动API请求）
      const existingTrans = this.currentDoc.sentenceData[key].sentenceTrans;
      if(existingTrans) result.sentenceTrans = existingTrans;
      this.currentDoc.sentenceData[key].grammar = result;
      if(result.sentenceTrans) this.currentDoc.sentenceData[key].sentenceTrans = result.sentenceTrans;
      DB.updateDoc(this.currentDocId, { sentenceData: this.currentDoc.sentenceData });
      // 只在当前仍在同一句子时刷新渲染（避免用户切句后覆盖新内容）
      const currentKey = this.paraIdx + ':' + this.sentIdx;
      if(currentKey === key) this.renderGrammarAnalysis();
    }catch(e){
      console.error('自动语法分析失败:', e);
      const container2 = document.getElementById('intensive-grammar');
      if(container2 && container2.querySelector('.grammar-loading')){
        container2.innerHTML = '';
      }
    }
  },
  // 渲染已持久保存的内联翻译（精读模式）
  renderInlineTranslations(){
    const key = this.paraIdx + ':' + this.sentIdx;
    const data = this.currentDoc?.sentenceData?.[key];
    const container = document.getElementById('intensive-translations');
    if(!container) return;
    if(!data || Object.keys(data.words||{}).length === 0){
      container.innerHTML = '';
      return;
    }
    let html = '<div class="int-trans-panel">';
    for(const [word, info] of Object.entries(data.words)){
      const trans = info.translation || '...';
      const cls = info.source === 'loading' ? 'int-trans-loading' : '';
      html += `<div class="int-trans-item ${cls}">
        <span class="int-trans-word">${HomeView.esc(word)}</span>
        <span class="int-trans-arrow">→</span>
        <span class="int-trans-text">${HomeView.esc(trans)}</span>
      </div>`;
    }
    html += '</div>';
    container.innerHTML = html;
  },
  // 精读模式：翻译单词并内联显示（同时持久保存）
  async translateWordInline(word){
    if(!this.currentDoc) return;
    const key = this.paraIdx + ':' + this.sentIdx;
    if(!this.currentDoc.sentenceData) this.currentDoc.sentenceData = {};
    if(!this.currentDoc.sentenceData[key]) this.currentDoc.sentenceData[key] = { words: {} };
    // 如果已经翻译过且不是loading状态，跳过
    const existing = this.currentDoc.sentenceData[key].words[word];
    if(existing && existing.source !== 'loading') return;
    // 从缓存或笔记中获取翻译
    const note = DB.findNote(word);
    if(note && note.translation){
      this.currentDoc.sentenceData[key].words[word] = { translation: note.translation, source: 'note' };
      DB.updateDoc(this.currentDocId, { sentenceData: this.currentDoc.sentenceData });
      this.renderInlineTranslations();
      return;
    }
    // 从 buffer 中找
    const bufItem = BufferView.items.find(it=>it.word.toLowerCase()===word.toLowerCase());
    if(bufItem && (bufItem.status==='done'||bufItem.status==='saved') && bufItem.translation){
      this.currentDoc.sentenceData[key].words[word] = { translation: bufItem.translation, source: 'api' };
      DB.updateDoc(this.currentDocId, { sentenceData: this.currentDoc.sentenceData });
      this.renderInlineTranslations();
      return;
    }
    // 显示加载中
    this.currentDoc.sentenceData[key].words[word] = { translation: '翻译中...', source: 'loading' };
    DB.updateDoc(this.currentDocId, { sentenceData: this.currentDoc.sentenceData });
    this.renderInlineTranslations();
    // 调用API翻译
    const trans = await Translator.translate(word);
    this.currentDoc.sentenceData[key].words[word] = { translation: trans, source: 'api' };
    DB.updateDoc(this.currentDocId, { sentenceData: this.currentDoc.sentenceData });
    this.renderInlineTranslations();
  },
  // 泛读模式
  renderSkim(container){
    const doc = this.currentDoc;
    // HTML 文档：直接渲染原始HTML（净化后）
    if(doc.type === 'html' && doc.rawHtml){
      const safeContent = Parser.sanitizeHtml(doc.rawHtml);
      container.innerHTML = '';
      const wrapper = document.createElement('div');
      wrapper.className = 'skim-content html-content';
      // 把净化后的内容移入 wrapper
      while(safeContent.firstChild) wrapper.appendChild(safeContent.firstChild);
      container.appendChild(wrapper);
      // 限制样式污染
      wrapper.querySelectorAll('img, table, pre, video').forEach(el=>{
        if(el.tagName==='IMG' || el.tagName==='VIDEO'){
          el.style.maxWidth = '100%';
          el.style.height = 'auto';
        }
        if(el.tagName==='TABLE'){
          el.style.maxWidth = '100%';
          el.style.overflowX = 'auto';
        }
        if(el.tagName==='PRE'){
          el.style.overflowX = 'auto';
          el.style.whiteSpace = 'pre-wrap';
          el.style.wordBreak = 'break-word';
        }
      });
      // 提取标题（h1-h6）并打锚点，供文档目录跳转
      const headings = wrapper.querySelectorAll('h1, h2, h3, h4, h5, h6');
      if(headings.length > 0){
        headings.forEach((h, idx)=>{ h.id = 'html-heading-' + idx; });
      }
      // 应用单词气泡
      bubbleHtmlWords(container);
      // 恢复 HTML 文档的滚动位置：此前该分支直接 return，html 文档退出后总是回到顶部
      this._restoreScrollPosition(container, 120);
      return;
    }
    const paras = doc.paragraphs || [];
    if(paras.length===0){
      container.innerHTML = '<div class="empty-state"><p>文档内容为空</p></div>'; return;
    }
    container.innerHTML = '<div class="skim-content">' + paras.map((p, idx)=>{
      return `<div class="paragraph" data-para-idx="${idx}"><span class="para-words" id="para-${idx}"></span></div>`;
    }).join('') + '</div>';
    // 为每个段落渲染单词
    paras.forEach((p, idx)=>{
      const el = document.getElementById('para-'+idx);
      if(el) this.renderWords(el, p, {view:'skim', paraIdx:idx});
    });
    // 滚动到上次位置：优先按保存的滚动比例/位置恢复，其次按上次段落定位
    const savedSkim = this._getSavedProgress(this.currentDocId);
    const restoreRatio = (savedSkim && savedSkim.scrollRatio != null) ? savedSkim.scrollRatio : this._restoreScrollRatio;
    const restoreTop = (savedSkim && savedSkim.scrollTop != null) ? savedSkim.scrollTop : this._restoreScrollTop;
    // 记录渲染瞬间的滚动位置：若 100ms 内用户已自行滚动，则不强行跳转（防止"被拉回"）
    const _sc0 = document.getElementById('reader-content');
    const _topAtRender = _sc0 ? _sc0.scrollTop : 0;
    setTimeout(()=>{
      const scrollContainer = document.getElementById('reader-content');
      if(!scrollContainer) return;
      if(Math.abs(scrollContainer.scrollTop - _topAtRender) > 8) return;
      if(restoreRatio != null && scrollContainer){
        const max = Math.max(scrollContainer.scrollHeight - scrollContainer.clientHeight, 1);
        scrollContainer.scrollTop = Math.round(max * restoreRatio);
      }else if(restoreTop != null && restoreTop > 0 && scrollContainer){
        scrollContainer.scrollTop = restoreTop;
      }else{
        const target = container.querySelector(`[data-para-idx="${this.paraIdx}"]`);
        if(target) target.scrollIntoView({block:'center', behavior:'smooth'});
      }
    }, 100);
  },
  // 渲染单词气泡
  renderWords(container, text, posInfo){
    if(!text) { container.innerHTML=''; return; }
    // 按空格分词，保留标点
    const tokens = text.split(/(\s+)/);
    const notes = DB.getAllNotes();
    const savedWords = new Set(notes.map(n=>n.word.toLowerCase()));
    const firstMap = {};
    notes.forEach(n=>{ if(n.type==='word'||!n.type){ const w=(n.word||'').toLowerCase(); if(!firstMap[w]) firstMap[w]=n.firstPos||null; } });
    const posView = (posInfo && posInfo.view) || '';
    const posPara = (posInfo && posInfo.paraIdx != null) ? posInfo.paraIdx : '';
    const posSent = (posInfo && posInfo.sentIdx != null) ? posInfo.sentIdx : '';
    let html = '';
    let wordIdx = 0;
    for(const token of tokens){
      if(/^\s+$/.test(token)){ html += ' '; continue; }
      const match = token.match(/^([^\w]*)([\w'-]+)([^\w]*)$/);
      if(match){
        const [, prefix, word, suffix] = match;
        const wl = word.toLowerCase();
        const isSaved = savedWords.has(wl);
        const fp = firstMap[wl];
        let isFirst = false;
        if(isSaved && fp && fp.docId && fp.docId===this.currentDocId && posView && fp.view===posView && fp.wIdx===wordIdx){
          if(posView==='intensive') isFirst = (fp.paraIdx===posInfo.paraIdx && fp.sentIdx===posInfo.sentIdx);
          else if(posView==='skim') isFirst = (fp.paraIdx===posInfo.paraIdx);
        }
        const wordAttr = HomeView.esc(word).replace(/'/g,"\\'");
        const cls = isSaved ? (isFirst ? 'saved saved-first' : 'saved') : '';
        html += `<span class="word-bubble ${cls}" data-word="${HomeView.esc(word)}" data-w-idx="${wordIdx}" data-pos-view="${posView}" data-pos-para="${posPara}" data-pos-sent="${posSent}" onclick="ReaderView.onWordClick(event,'${wordAttr}')" ondblclick="ReaderView.onWordDblClick(event,'${wordAttr}')">${HomeView.esc(prefix)}${HomeView.esc(word)}${HomeView.esc(suffix)}</span>`;
        wordIdx++;
      }else{
        html += `<span>${HomeView.esc(token)}</span>`;
      }
    }
    container.innerHTML = html;
    // 绑定词组选择事件
    this.bindPhraseSelect(container);
  },
  // 词组选择（鼠标拖拽）
  phraseSelect: { active:false, startIdx:-1, endIdx:-1, container:null },
  /* OCR 文本层复制守卫（修复框选整行复制成连写词）：
     词框是 position:absolute 且彼此之间没有可渲染的空白，行首空白又被 CSS 折叠，
     浏览器按"渲染文本"生成选区内容，selection.toString() 因此得到
     "Chapter3PhysicalExaminationoftheHeart"。
     这里在 copy 事件里按 dataset.word 重新拼装（词间保留单空格、行间换行），
     只取真正落入选区的词，写入剪贴板并阻止默认行为。
     绑定一次即可（layer 复用 _copyBound 标记）。 */
  bindOcrCopy(layer){
    if(!layer || layer._copyBound) return;
    layer._copyBound = true;
    layer.addEventListener('copy', (e)=>{
      try{
        const sel = window.getSelection();
        if(!sel || sel.isCollapsed || !e.clipboardData) return;
        const rows = Array.from(layer.querySelectorAll('.ocr-line'));
        const touched = rows.some(r => sel.containsNode(r, true));
        if(!touched) return;
        const out = [];
        rows.forEach(r=>{
          const ws = Array.from(r.querySelectorAll('.ocr-word'))
            .filter(w => sel.containsNode(w, true))
            .map(w => w.dataset.word)
            .filter(Boolean);
          if(ws.length) out.push(ws.join(' '));
        });
        if(!out.length) return;
        e.clipboardData.setData('text/plain', out.join('\n'));
        e.preventDefault();
      }catch(err){ console.warn('[OCR] 复制重建失败，回退浏览器默认行为', err && err.message); }
    });
  },
  bindPhraseSelect(container){
    if(container._phraseBound) return;
    container._phraseBound = true;
    container.addEventListener('mousedown', (e)=>{
      const bubble = e.target.closest('.word-bubble');
      if(!bubble) return;
      if(e.button!==0) return;
      // 只有按住 Shift 或右键才启用词组拖拽？不，直接支持拖拽
      // 但要区分单击和拖拽：移动超过阈值才认为是选择
      const idx = parseInt(bubble.dataset.wIdx);
      this.phraseSelect = { active:false, startIdx:idx, endIdx:idx, container, startX:e.clientX, startY:e.clientY, moved:false };
      const onMove = (ev)=>{
        const dist = Math.abs(ev.clientX-this.phraseSelect.startX) + Math.abs(ev.clientY-this.phraseSelect.startY);
        if(dist>4 && !this.phraseSelect.moved){
          this.phraseSelect.moved = true;
          this.phraseSelect.active = true;
        }
        if(this.phraseSelect.active){
          const tgt = document.elementFromPoint(ev.clientX, ev.clientY);
          const b = tgt?.closest('.word-bubble');
          if(b && container.contains(b)){
            this.phraseSelect.endIdx = parseInt(b.dataset.wIdx);
            this.highlightPhrase();
          }
          ev.preventDefault();
        }
      };
      const onUp = ()=>{
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        if(this.phraseSelect.active && this.phraseSelect.startIdx!==this.phraseSelect.endIdx){
          // 有词组选择，显示浮动工具栏
          this.showPhraseToolbar();
          // 阻止后续的 click 事件（避免单词单击入篮）
          const stopClick = (ev)=>{ ev.stopPropagation(); ev.preventDefault(); };
          container.addEventListener('click', stopClick, true);
          setTimeout(()=>container.removeEventListener('click', stopClick, true), 0);
        }else{
          // 未拖拽，重置
          this.clearPhraseHighlight();
        }
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  },
  highlightPhrase(){
    const { container, startIdx, endIdx } = this.phraseSelect;
    if(!container) return;
    const min = Math.min(startIdx, endIdx);
    const max = Math.max(startIdx, endIdx);
    container.querySelectorAll('.word-bubble').forEach(el=>{
      const idx = parseInt(el.dataset.wIdx);
      if(idx>=min && idx<=max){
        el.classList.add('phrase-selected');
      }else{
        el.classList.remove('phrase-selected');
      }
    });
  },
  clearPhraseHighlight(){
    const c = this.phraseSelect.container;
    if(c) c.querySelectorAll('.word-bubble.phrase-selected').forEach(el=>el.classList.remove('phrase-selected'));
    this.phraseSelect.active = false;
  },
  getSelectedPhrase(){
    const { container, startIdx, endIdx } = this.phraseSelect;
    if(!container) return { text:'', words:[] };
    const min = Math.min(startIdx, endIdx);
    const max = Math.max(startIdx, endIdx);
    const words = [];
    container.querySelectorAll('.word-bubble').forEach(el=>{
      const idx = parseInt(el.dataset.wIdx);
      if(idx>=min && idx<=max){
        words.push(el.dataset.word);
      }
    });
    return { text: words.join(' '), words };
  },
  showPhraseToolbar(){
    const sel = this.getSelectedPhrase();
    if(!sel.text) return;
    // 找到选区位置
    const bubbles = document.querySelectorAll('.word-bubble.phrase-selected');
    if(bubbles.length===0) return;
    const firstRect = bubbles[0].getBoundingClientRect();
    const lastRect = bubbles[bubbles.length-1].getBoundingClientRect();
    // 检查是否已在笔记库中
    const existingNote = DB.findNote(sel.text);
    // 显示浮动工具栏
    let toolbar = document.getElementById('phrase-toolbar');
    if(!toolbar){
      toolbar = document.createElement('div');
      toolbar.id = 'phrase-toolbar';
      document.body.appendChild(toolbar);
    }
    if(existingNote){
      // 已存储：直接显示翻译
      toolbar.innerHTML = `
        <span class="pt-saved-badge">已收藏</span>
        <span class="pt-trans">${HomeView.esc(existingNote.translation||'(无翻译)')}</span>
        <button class="pt-btn" onclick="ReaderView.viewPhraseDetail()">详情</button>
        <button class="pt-btn" onclick="ReaderView.jumpToPhraseFromToolbar()">📌原文</button>
        <button class="pt-btn" onclick="ReaderView.aiExplainPhrase()">🤖AI解释</button>
        <button class="pt-btn" onclick="ReaderView.cancelPhrase()">关闭</button>
      `;
    }else{
      toolbar.innerHTML = `
        <span class="pt-count" id="pt-count"></span>
        <button class="pt-btn pt-primary" onclick="ReaderView.translatePhrase()">翻译</button>
        <button class="pt-btn" onclick="ReaderView.jumpToPhraseFromToolbar()">📌原文</button>
        <button class="pt-btn" onclick="ReaderView.aiExplainPhrase()">🤖AI解释</button>
        <button class="pt-btn" onclick="ReaderView.cancelPhrase()">取消</button>
      `;
      const countEl = document.getElementById('pt-count');
      if(countEl) countEl.textContent = sel.words.length + ' 词';
    }
    const top = firstRect.top + window.scrollY - 42;
    const left = (firstRect.left + lastRect.left)/2 + window.scrollX;
    toolbar.style.top = top + 'px';
    toolbar.style.left = left + 'px';
    toolbar.style.transform = 'translateX(-50%)';
    toolbar.classList.add('show');
    // 点击外部关闭
    const close = (e)=>{
      if(!toolbar.contains(e.target) && !(e.target.classList && e.target.classList.contains('word-bubble'))){
        toolbar.classList.remove('show');
        this.clearPhraseHighlight();
        document.removeEventListener('mousedown', close);
        document.removeEventListener('touchstart', close);
      }
    };
    setTimeout(()=>{ document.addEventListener('mousedown', close); document.addEventListener('touchstart', close); }, 10);
  },
  translatePhrase(){
    const sel = this.getSelectedPhrase();
    if(!sel.text) return;
    const context = sel.text; // 词组本身就是语境
    BufferView.addPhrase(sel.text, context);
    this.cancelPhrase();
    Toast.show('词组已加入生词篮');
  },
  // 查看已收藏词组的详情
  viewPhraseDetail(){
    const sel = this.getSelectedPhrase();
    if(!sel.text) return;
    this.cancelPhrase();
    const note = DB.findNote(sel.text);
    if(!note) return;
    const phrase = sel.text;
    // 搜索例句
    const docExamples = this.findPhraseExamples(phrase);
    const hasExamples = (note.examples && note.examples.length > 0) || docExamples.length > 0;
    let html = `<div style="font-size:15px;font-weight:600;color:var(--info,#2196f3);margin-bottom:8px;word-break:break-word;">${HomeView.esc(note.word)}</div>`;
    html += `<div style="font-size:14px;line-height:1.6;padding:10px;background:var(--bg-2,#f5f7fa);border-radius:6px;margin-bottom:8px;">${HomeView.esc(note.translation||'(无翻译)')}</div>`;
    if(note.context) html += `<div style="font-size:12px;color:var(--text-3);margin-bottom:8px;">语境：${HomeView.esc(note.context)}</div>`;
    // 例句
    if(hasExamples){
      html += '<div style="margin-top:6px;font-size:12px;font-weight:600;color:var(--text-2,#666);">📚 例句</div>';
      if(note.examples && note.examples.length > 0){
        note.examples.slice(0, 3).forEach(ex=>{
          html += `<div style="margin-top:4px;padding:6px 8px;background:var(--surface-2,#f5f7fa);border-radius:4px;font-size:13px;line-height:1.5;">`;
          html += `<div>${this.highlightWord(ex.sentence, note.word)}</div>`;
          if(ex.translation) html += `<div style="color:var(--text-3,#999);margin-top:2px;">${HomeView.esc(ex.translation)}</div>`;
          html += `</div>`;
        });
      }
      let shownCount = Math.min(note.examples?.length||0, 3);
      for(const ex of docExamples){
        if(shownCount >= 5) break;
        shownCount++;
        html += `<div style="margin-top:4px;padding:6px 8px;background:var(--surface-2,#f5f7fa);border-radius:4px;font-size:13px;line-height:1.5;">`;
        html += `<div>${this.highlightWord(ex.sentence, note.word)}</div></div>`;
      }
    }
    Modal.show('词组翻译详情', html, [
      {text:'关闭', class:'btn', action:()=>Modal.hide()},
      {text:'📌 跳转原文', class:'btn btn-primary', action:()=>{
        Modal.hide();
        this.jumpToPhrase(phrase);
      }},
      {text:'编辑翻译', class:'btn', action:()=>{
        const newTrans = prompt('修改翻译：', note.translation||'');
        if(newTrans!==null){
          note.translation = newTrans;
          DB.saveSoon();
          Toast.show('已更新');
        }
        Modal.hide();
      }}
    ]);
  },
  // 从词组工具栏跳转到原文
  jumpToPhraseFromToolbar(){
    const sel = this.getSelectedPhrase();
    if(!sel.text) return;
    this.cancelPhrase();
    this.jumpToPhrase(sel.text);
  },
  cancelPhrase(){
    const toolbar = document.getElementById('phrase-toolbar');
    if(toolbar) toolbar.classList.remove('show');
    this.clearPhraseHighlight();
  },
  // AI解释词组
  aiExplainPhrase(){
    const sel = this.getSelectedPhrase();
    if(!sel.text) return;
    this.cancelPhrase();
    if(!AIChatPanel.isOpen) AIChatPanel.open();
    const input = document.getElementById('ai-input');
    if(input) input.value = '请解释：' + sel.text;
    AIChatPanel.send();
  },
  // 单词点击：单击加入生词篮（后台翻译，不打断阅读）
  // 用 250ms 延迟区分单击/双击，避免双击时误加入篮子
  // 精读模式下：直接内联显示翻译结果（持久保存）；双击弹详情
  // 非精读模式：原有逻辑，已收藏/已翻译则弹出模态框
  onWordClick(event, word){
    event.stopPropagation();
    this._lastPos = this.parsePosFromEl(event.target) || this.currentPos();
    if(this.clickTimer){ clearTimeout(this.clickTimer); this.clickTimer=null; }
    this.clickTimer = setTimeout(()=>{
      this.clickTimer = null;
      // 精读模式：内联显示翻译（不弹模态框），双击才弹详情
      if(this.mode === 'intensive'){
        const bufItem = BufferView.items.find(it=>it.word.toLowerCase()===word.toLowerCase());
        if(!bufItem || (bufItem.status!=='done' && bufItem.status!=='saved')){
          BufferView.addWord(word, this.getContextForWord(word));
        }
        this.translateWordInline(word);
        return;
      }
      // 非精读模式：原有逻辑
      const note = DB.findNote(word);
      if(note && note.translation){
        this.showTranslation(word);
        return;
      }
      const bufItem = BufferView.items.find(it=>it.word.toLowerCase()===word.toLowerCase());
      if(bufItem && (bufItem.status==='done' || bufItem.status==='saved')){
        this.showTranslation(word);
        return;
      }
      BufferView.addWord(word, this.getContextForWord(word));
    }, 250);
  },
  /* ===== v31 双击快捷收藏 =====
     双击任意阅读视图（PDF 文本层 / HTML 内容 / 纯文本词渲染）中的单词 = 翻译 + 收藏。
     1) 双击"取代"单击链路：先清掉 onWordClick 排队的 clickTimer，保证一次双击只触发一次动作；
     2) 与文本选择互斥：多词划选交给词组收藏，不抢动作；浏览器双击自带的选词高亮在此清掉；
     3) 已收藏词不重复写入，只提示 + 展示释义（沿用现有词卡气泡 showTranslation）；
     4) 同词并发去重：连点时只有第一次真正翻译/写库，避免重复请求与重复提示；
     5) 开关 settings.quickSave，默认开启（undefined 视为开启），关闭后双击回到"仅查看释义"。 */
  _quickSaveInflight: null,
  quickSaveEnabled(){
    const s = DB.data && DB.data.settings;
    return !(s && s.quickSave === false);
  },
  onWordDblClick(event, word){
    event.stopPropagation();
    if(this.clickTimer){ clearTimeout(this.clickTimer); this.clickTimer=null; }
    const pos = this.parsePosFromEl(event.target) || this.currentPos();
    this._lastPos = pos;
    // 开关关闭：保持旧行为（双击只查看释义，不入生词本）
    if(!this.quickSaveEnabled()){
      this.showTranslation(word);
      return;
    }
    // 词组拖选进行中：不抢动作
    if(this.phraseSelect && this.phraseSelect.active) return;
    // 多词划选交给划选工具条；单词双击的默认选词高亮则清掉，避免与查词冲突
    const sel = window.getSelection();
    if(sel && !sel.isCollapsed){
      const txt = String(sel.toString() || '').trim();
      if(txt && txt.split(/\s+/).length > 1) return;
      try{ sel.removeAllRanges(); }catch(e){}
    }
    this.quickSaveWord(word, event.target, pos).catch(err => {
      console.warn('[双击收藏] 失败:', err);
      Toast.show('快捷收藏失败：' + ((err && err.message) || '未知错误'));
    });
  },
  // 双击 = 翻译 + 收藏；已收藏则提示并展示释义
  async quickSaveWord(word, el, pos){
    const w = String(word || '').trim();
    if(!w) return;
    const exist = DB.findNote(w);
    if(exist){
      Toast.show('「' + w + '」已在生词本中');
      this.showTranslation(w);
      return;
    }
    if(!this._quickSaveInflight) this._quickSaveInflight = new Set();
    const key = w.toLowerCase();
    if(this._quickSaveInflight.has(key)) return;
    this._quickSaveInflight.add(key);
    if(el && el.classList) el.classList.add('qs-busy');
    try{
      let trans = '';
      // 1) 复用已有译文（buffer 已译/已收藏、词句内联缓存），不重复请求
      const bufItem = (BufferView.items || []).find(it => (it.word || '').toLowerCase() === key);
      if(bufItem && bufItem.translation && (bufItem.status === 'done' || bufItem.status === 'saved')) trans = bufItem.translation;
      if(!trans && this.currentDoc && this.currentDoc.sentenceData){
        const sd = this.currentDoc.sentenceData[this.paraIdx + ':' + this.sentIdx];
        const cached = sd && sd.words && sd.words[w];
        if(cached && cached.translation && cached.source !== 'loading') trans = cached.translation;
      }
      // 2) 仍无译文 → 走统一翻译通道（离线词库/API/离线引擎按既有优先级）
      if(!trans){
        try{ trans = await Translator.translate(w); }catch(e){ trans = ''; console.warn('[双击收藏] 翻译失败:', e && e.message); }
      }
      // 3) 写库前再查一次：等待期间可能已被其它入口收藏
      const again = DB.findNote(w);
      if(!again){
        DB.addNote(w, trans || '（暂无译文，可稍后编辑补全）', this.getContextForWord(w), this.currentDocId, undefined, this.buildFirstPos(pos || this._lastPos));
        Toast.show('已收藏「' + w + '」');
      }else{
        Toast.show('「' + w + '」已在生词本中');
      }
      this.refreshSavedMarks();                    // 三种视图统一刷新已收藏标记
      // 精读模式：同步句子内联译文面板，与单击查词同一套展示
      if(this.mode === 'intensive'){ try{ this.translateWordInline(w); }catch(e){} }
      // 结果沿用现有词卡气泡展示（含已收藏状态与释义）
      this.showTranslation(w);
    } finally {
      this._quickSaveInflight.delete(key);
      if(el && el.classList) el.classList.remove('qs-busy');
    }
  },
  // 选中相关（保留兼容，已由 BufferView 接管）
  clearSelection(){
    document.querySelectorAll('.word-bubble.selected').forEach(el=>el.classList.remove('selected'));
  },
  // 获取单词所在语境
  getContextForWord(word){
    const paras = (this.currentDoc && this.currentDoc.paragraphs) || [];
    for(const p of paras){
      if(p.toLowerCase().includes(word.toLowerCase())){
        // 截取包含该词的句子
        const sentences = Parser.splitSentences(p);
        for(const s of sentences){
          if(s.toLowerCase().includes(word.toLowerCase())) return s;
        }
      }
    }
    return '';
  },
  // ===== 全局首次收藏位置辅助 =====
  // 当前视图的粗略位置（无精确词位时兜底；AI面板等场景调用）
  currentPos(){
    const doc = this.currentDoc;
    if(!doc) return null;
    if(doc.type === 'pdf' && DB.hasPdf(doc) && this.pdfViewMode === 'original'){
      return { view:'pdf', pageNum: this.computePdfCurrentPage() };
    }
    if(this.mode === 'intensive'){
      return { view:'intensive', paraIdx:this.paraIdx, sentIdx:this.sentIdx };
    }
    return { view:'skim', paraIdx: (this.paraIdx != null ? this.paraIdx : null) };
  },
  // 从事件目标 DOM 节点解析精确位置（含词序/页码/段落/句索引）
  parsePosFromEl(el){
    if(!el || !el.closest) return null;
    const b = el.closest('.word-bubble');
    if(!b || !b.dataset) return null;
    const p = {};
    if(b.dataset.posView) p.view = b.dataset.posView;
    if(b.dataset.posPage != null && b.dataset.posPage !== '') p.pageNum = parseInt(b.dataset.posPage, 10);
    if(b.dataset.posPara != null && b.dataset.posPara !== '') p.paraIdx = parseInt(b.dataset.posPara, 10);
    if(b.dataset.posSent != null && b.dataset.posSent !== '') p.sentIdx = parseInt(b.dataset.posSent, 10);
    if(b.dataset.posOcc != null && b.dataset.posOcc !== '') p.occIdx = parseInt(b.dataset.posOcc, 10);
    if(b.dataset.wIdx != null && b.dataset.wIdx !== '') p.wIdx = parseInt(b.dataset.wIdx, 10);
    if(!p.view) return null;
    return p;
  },
  // 组装 firstPos（校验可定位性：不满足则返回 null，避免无效位置永久占用"首次"）
  buildFirstPos(base){
    if(!base) return null;
    const fp = { docId:this.currentDocId, view:base.view||null, paraIdx:(base.paraIdx!=null?base.paraIdx:null), sentIdx:(base.sentIdx!=null?base.sentIdx:null), pageNum:(base.pageNum!=null?base.pageNum:null), wIdx:(base.wIdx!=null?base.wIdx:null), occIdx:(base.occIdx!=null?base.occIdx:null) };
    if(!fp.docId) return null;
    if(fp.view==='pdf') return (fp.pageNum!=null && fp.wIdx!=null) ? fp : null;
    if(fp.view==='html') return (fp.occIdx!=null) ? fp : null;
    if(fp.view==='intensive') return (fp.paraIdx!=null && fp.sentIdx!=null && fp.wIdx!=null) ? fp : null;
    if(fp.view==='skim') return (fp.paraIdx!=null && fp.wIdx!=null) ? fp : null;
    return null;
  },
  // AI解释单词
  aiExplainWord(word){
    Modal.hide();
    if(!AIChatPanel.isOpen) AIChatPanel.open();
    const input = document.getElementById('ai-input');
    if(input) input.value = '请解释：' + word;
    AIChatPanel.send();
  },
  aiExplainCurrentSentence(){
    const paras = this.currentDoc.paragraphs || [];
    const para = paras[this.paraIdx] || '';
    const sentences = Parser.splitSentences(para);
    const sentence = sentences[this.sentIdx] || '';
    if(!sentence){ Toast.show('当前没有句子'); return; }
    if(!AIChatPanel.isOpen) AIChatPanel.open();
    const input = document.getElementById('ai-input');
    if(input) input.value = '请解释：' + sentence;
    AIChatPanel.send();
  },
  // 语法分析：本地规则引擎分析句子结构，用彩色括号+上标注解可视化
  async analyzeSentenceGrammar(){
    const paras = this.currentDoc.paragraphs || [];
    const para = paras[this.paraIdx] || '';
    const sentences = Parser.splitSentences(para);
    const sentence = sentences[this.sentIdx] || '';
    if(!sentence){ Toast.show('当前没有句子'); return; }

    const key = this.paraIdx + ':' + this.sentIdx;
    if(!this.currentDoc.sentenceData) this.currentDoc.sentenceData = {};
    if(!this.currentDoc.sentenceData[key]) this.currentDoc.sentenceData[key] = { words: {} };

    const container = document.getElementById('intensive-grammar');
    if(container) container.innerHTML = '<div class="grammar-loading">🔬 正在分析句子结构...</div>';

    try{
      // 使用本地语法分析引擎（无需API）
      const result = GrammarAnalyzer.analyze(sentence);
      // 同时获取句子翻译（优先AI，回退在线翻译）
      if(!this.currentDoc.sentenceData[key].sentenceTrans){
        this.currentDoc.sentenceData[key].sentenceTrans = '';
        try{
          const aiTrans = await BufferView.aiTranslateSentence(sentence);
          result.sentenceTrans = aiTrans || await Translator.translate(sentence);
        }catch(e2){
          result.sentenceTrans = '';
        }
      }else{
        result.sentenceTrans = this.currentDoc.sentenceData[key].sentenceTrans;
      }
      this.currentDoc.sentenceData[key].grammar = result;
      if(result.sentenceTrans) this.currentDoc.sentenceData[key].sentenceTrans = result.sentenceTrans;
      DB.updateDoc(this.currentDocId, { sentenceData: this.currentDoc.sentenceData });
      this.renderGrammarAnalysis();
      Toast.show('语法分析完成');
    }catch(e){
      console.error('语法分析失败:', e);
      if(container) container.innerHTML = `<div class="grammar-error">❌ 分析失败：${HomeView.esc(e.message)}</div>`;
    }
  },
  // 渲染语法分析结果（彩色括号+上标注解）
  renderGrammarAnalysis(){
    const key = this.paraIdx + ':' + this.sentIdx;
    const data = this.currentDoc?.sentenceData?.[key];
    const container = document.getElementById('intensive-grammar');
    if(!container) return;
    if(!data || !data.grammar){
      container.innerHTML = '';
      return;
    }
    const g = data.grammar;
    const colorMap = {
      Subject: '#3b82f6',        // 蓝
      Verb: '#ef4444',            // 红
      Object: '#10b981',          // 绿
      ObjectClause: '#10b981',    // 绿
      Predicative: '#8b5cf6',     // 紫
      Attributive: '#f59e0b',     // 橙
      AttributiveClause: '#f59e0b',
      Adverbial: '#06b6d4',       // 青
      AdverbialClause: '#06b6d4',
      Complement: '#ec4899',      // 粉
      Appositive: '#84cc16'       // 黄绿
    };
    const renderComponent = (comp, depth) => {
      const color = colorMap[comp.type] || '#6b7280';
      const brackets = [['(',')'],['[',']'],['{','}'],['〈','〉'],['《','》']];
      const b = brackets[Math.min(depth, brackets.length-1)];
      let html = `<span class="gram-comp" style="--gc:${color}" data-desc="${HomeView.esc(comp.desc||'')}" data-role="${HomeView.esc(comp.role||'')}">`;
      html += `<span class="gram-bracket">${b[0]}</span>`;
      html += `<span class="gram-label" style="color:${color}">${HomeView.esc(comp.role||'')}</span>`;
      if(comp.head) html += `<span class="gram-head-label" style="color:${color}">⌖${HomeView.esc(comp.head)}</span>`;
      html += `<span class="gram-text">`;
      if(comp.children && comp.children.length > 0){
        // 把原文按children切分，保留非成分的连接词
        let remaining = comp.text;
        let parts = [];
        for(const child of comp.children){
          const idx = remaining.indexOf(child.text);
          if(idx >= 0){
            if(idx > 0) parts.push({ text: remaining.substring(0, idx), type: 'connector' });
            parts.push({ text: child.text, type: 'child', comp: child });
            remaining = remaining.substring(idx + child.text.length);
          }
        }
        if(remaining) parts.push({ text: remaining, type: 'connector' });
        for(const p of parts){
          if(p.type === 'child'){
            html += renderComponent(p.comp, depth + 1);
          }else{
            html += `<span class="gram-connector">${HomeView.esc(p.text)}</span>`;
          }
        }
      }else{
        // 如果有中心语，高亮显示
        if(comp.head && comp.text && comp.text.includes(comp.head)){
          const headIdx = comp.text.indexOf(comp.head);
          if(headIdx >= 0){
            if(headIdx > 0) html += HomeView.esc(comp.text.substring(0, headIdx));
            html += `<span class="gram-head-word">${HomeView.esc(comp.head)}</span>`;
            const tailStart = headIdx + comp.head.length;
            if(tailStart < comp.text.length) html += HomeView.esc(comp.text.substring(tailStart));
          }else{
            html += HomeView.esc(comp.text);
          }
        }else{
          html += HomeView.esc(comp.text);
        }
      }
      html += `</span>`;
      html += `<span class="gram-bracket">${b[1]}</span>`;
      html += `</span>`;
      return html;
    };

    let componentsHtml = '';
    if(g.components && g.components.length > 0){
      componentsHtml = g.components.map(c => renderComponent(c, 0)).join(' ');
    }

    container.innerHTML = `
      <div class="grammar-panel">
        <div class="grammar-header">
          <span class="grammar-title">🔬 句法结构分析</span>
          <button class="grammar-close" onclick="ReaderView.clearGrammarAnalysis()" title="清除">✕</button>
        </div>
        <div class="grammar-structure">
          <div class="grammar-row"><span class="grammar-key">主干</span><span class="grammar-val">${HomeView.esc(g.main||'')}</span></div>
          <div class="grammar-row"><span class="grammar-key">结构</span><span class="grammar-val">${HomeView.esc(g.structure||'')}</span></div>
          ${g.clausedepth?`<div class="grammar-row"><span class="grammar-key">从句深度</span><span class="grammar-val">${g.clausedepth} 层</span></div>`:''}
        </div>
        <div class="grammar-tree">${componentsHtml}</div>
        ${g.sentenceTrans?`<div class="grammar-sentence-trans"><span class="gst-label">译</span>${HomeView.esc(g.sentenceTrans)}</div>`:''}
        ${g.tip?`<div class="grammar-tip">💡 ${HomeView.esc(g.tip)}</div>`:''}
        <div class="grammar-legend">
          ${Object.entries(colorMap).filter(([t])=>g.components?.some(c=>c.type===t || c.children?.some?.(cc=>cc.type===t))).map(([t,c])=>`<span class="legend-item"><i style="background:${c}"></i>${t}</span>`).join('')}
        </div>
      </div>
    `;
  },
  clearGrammarAnalysis(){
    if(!this.currentDoc) return;
    const key = this.paraIdx + ':' + this.sentIdx;
    if(this.currentDoc.sentenceData?.[key]?.grammar){
      delete this.currentDoc.sentenceData[key].grammar;
      DB.updateDoc(this.currentDocId, { sentenceData: this.currentDoc.sentenceData });
    }
    const container = document.getElementById('intensive-grammar');
    if(container) container.innerHTML = '';
  },
  // 显示翻译弹窗
  async showTranslation(word){
    Modal.show('', `
      <div class="translate-modal" id="translate-modal">
        <div class="tm-word">${HomeView.esc(word)}</div>
        <div class="tm-status" id="tm-status">翻译中<span class="loading-dots"></span></div>
        <!-- 本地词典（ECDICT）音标 + 考试标签 -->
        <div class="tm-dict" id="tm-dict"></div>
        <div class="tm-trans" id="tm-trans"></div>
        <!-- 词根词缀栏（需求3）：自动拆分当前单词并匹配库中条目，未匹配片段可手动补充 -->
        <div class="tm-roots" id="tm-roots">
          <div class="tm-roots-head">
            <span>🔤 词根词缀</span>
            <span style="display:flex;gap:6px;">
              <button class="tm-root-addbtn" onclick="RootLibView.open({ returnWord: '${HomeView.esc(word).replace(/'/g, "\\'")}' })" title="打开词根词缀库管理（搜索 / 筛选 / 增删改 / 恢复默认 / 导入导出）">⚙ 管理</button>
              <button class="tm-root-addbtn" onclick="ReaderView.toggleRootForm()">＋ 添加词根</button>
            </span>
          </div>
          <div class="tm-roots-body" id="tm-roots-body"></div>
          <div class="tm-root-form" id="tm-root-form">
            <div class="tm-root-row"><span style="width:34px;">本身</span><input id="tm-root-val" placeholder="如 myo / -card- / -ium"></div>
            <div class="tm-root-row"><span style="width:34px;">变体</span><input id="tm-root-var" placeholder="多个用逗号分隔，如 my, mys"></div>
            <div class="tm-root-row"><span style="width:34px;">释义</span><input id="tm-root-mean" placeholder="如 肌"></div>
            <div class="tm-root-row"><span style="width:34px;">类型</span>
              <select id="tm-root-type">
                <option value="root">词根</option>
                <option value="prefix">前缀</option>
                <option value="suffix">后缀</option>
              </select>
            </div>
            <div class="tm-root-btns">
              <button onclick="ReaderView.toggleRootForm()">取消</button>
              <button class="primary" onclick="ReaderView.saveRootEntry()">保存</button>
            </div>
          </div>
        </div>
        <textarea class="tm-edit" id="tm-edit" rows="3" placeholder="输入翻译..."></textarea>
        <div id="tm-examples" class="tm-examples"></div>
        <div class="modal-actions" id="tm-actions"></div>
      </div>
    `, []);
    // —— 性能修复：绝不先阻塞等网络。先渲染 loading 占位，离线通道结果一到即局部更新，
    //    API 结果（或超时）随后局部刷新，网络与渲染彻底解耦 ——
    const statusEl = document.getElementById('tm-status');
    const transEl = document.getElementById('tm-trans');
    const editEl = document.getElementById('tm-edit');
    if(!statusEl || !transEl || !editEl) return;
    // 请求令牌：快速连续点词时，旧请求的迟到结果一律丢弃，不覆盖当前卡片
    const token = (this._transToken = (this._transToken || 0) + 1);
    const existing = DB.findNote(word);
    const isSaved = !!existing;
    const CH_NAMES = { off:'离线词库', api:'API 翻译', ai:'AI 翻译', note:'我的收藏', mix:'混合兜底' };
    // 单内容区 + 页签懒加载：dual 只保存「已经被请求过」的通道。
    // 未点击过的 api / ai 不在 dual 里 → 页签无 ✕ 标记、正文不显示「未获取」，也绝不发请求。
    const dual = {};
    const VIEW_OPTS = { textId:'tm-trans-text', textClass:'tm-trans-body', retryFn:'ReaderView.retryChannel', active:'off', aiTab:true };
    let activeCh = 'off';                       // 默认激活离线词库页签
    // 已收藏译文单独作为「我的收藏」通道展示：绝不写入离线词库通道，避免冒充词库结果
    if(isSaved && existing.translation){
      dual.note = { ok:true, text:String(existing.translation).trim(), via:'生词本已收藏译文' };
    }
    // 需求1 ①：默认离线优先 —— 本地词库已就绪时同步取词，弹窗第一帧即带离线结果（毫秒级），
    // 不等待任何 await / 网络；API / AI 通道在用户点击页签之前一律不发起请求。
    const seedOff = TransDual.offlineSync(word, true);
    if(seedOff){
      dual.off = { ok:true, text:seedOff.text, via:seedOff.via, sync:true, ms:0, pending:false };
    }else{
      dual.off = { ok:false, pending:true, err:'正在查询本地词库…', via:'离线词库' };
    }
    this._dual = dual;                       // 供复制/收藏取值与自动化测试读取
    // 本地词典命中时补充音标与考试/词频标签；未命中自动隐藏
    let dictEntry = this.renderDictBar(word, (dual.off && dual.off.ok && dual.off.text) || word);
    let lastAuto = '';
    const curCh = ()=> transEl.dataset.dvActive || activeCh;
    const alive = ()=> (token === this._transToken) && !!document.getElementById('tm-trans') && !!document.getElementById('tm-status');
    // 单内容区重绘：页签栏 + 当前页签正文（不再并排 / 上下堆叠多通道）
    const paintChannel = (ch)=>{
      activeCh = ch;
      const cur = dual[ch] || {};
      transEl.innerHTML = TransDual.html(dual, ch, VIEW_OPTS);
      TransDual.bind(transEl, (k)=>{
        if(k === ch) return;
        paintChannel(k);         // 先切到该页签（未请求则显示中性提示）
        ensureChannel(k);        // 关键：只有用户主动点页签时才发请求
      }, VIEW_OPTS);
      const txt = cur.ok ? String(cur.text || '') : '';
      // 仅在编辑框未被用户改动时同步通道译文，避免覆盖正在手动编辑的内容
      if(txt && (editEl.value.trim() === '' || editEl.value === lastAuto)){
        editEl.value = txt;
        lastAuto = txt;
      }
      this.renderRootBar(word, txt || editEl.value || '');
      refreshStatus();
    };
    // 【本轮增强 ③】按钮在弹窗打开即渲染：收藏 / 编辑 / 复制一律不依赖 API 是否返回，
    // 也不因 API 慢加载而禁用或延后出现（历史实现是在 await 之后才渲染，慢网下按钮要等 7s+）
    const wArg = HomeView.esc(word).replace(/'/g, "\\'");
    const renderActions = ()=>{
      const actions = document.getElementById('tm-actions');
      if(!actions) return;
      let btns = `<button class="btn" onclick="Modal.hide()">关闭</button>`;
      btns += `<button class="btn" onclick="ReaderView.copyTranslation()" title="复制当前可用译文（离线词库结果同样可复制）">📋 复制</button>`;
      btns += `<button class="btn" onclick="ReaderView.aiExplainWord('${wArg}')">🤖 AI解释</button>`;
      if(isSaved){
        btns += `<button class="btn btn-danger" onclick="ReaderView.removeNote('${existing.id}')">删除收藏</button>`;
        btns += `<button class="btn btn-primary" onclick="ReaderView.editTranslation()">编辑</button>`;
      }else{
        btns += `<button class="btn" onclick="ReaderView.editTranslation()">编辑译文</button>`;
        btns += `<button class="btn btn-primary" onclick="ReaderView.saveAsNote('${wArg}')">收藏到生词本</button>`;
      }
      actions.innerHTML = btns;
    };
    renderActions();
    this.renderExamples(existing);
    this.renderRootBar(word, '');
    // 状态行：只陈述「当前页签 + 已请求通道」的真实状态；未点击过的通道不会出现「未获取」
    const refreshStatus = ()=>{
      if(!alive()) return;
      const ch = curCh();
      const cur = dual[ch] || {};
      let head;
      if(cur.pending) head = '正在获取「' + CH_NAMES[ch] + '」' + (cur.elapsed ? '（已等待 ' + cur.elapsed + 's）' : '') + '…';
      else if(cur.ok) head = '当前：' + CH_NAMES[ch] + ' 译文已获取';
      else if(Object.prototype.hasOwnProperty.call(dual, ch)) head = '当前：' + CH_NAMES[ch] + (cur.err ? ' · ' + cur.err : ' 暂无内容');
      else head = '当前：' + CH_NAMES[ch];
      // 【变更日志_17】不再输出「未请求：API 翻译 / AI 翻译」这类通道状态解释，状态行只陈述当前页签
      const tails = [];
      if(isSaved) tails.push('已收藏 · 编辑后保存即覆盖收藏译文');
      statusEl.textContent = tails.length ? (head + '　·　' + tails.join('　·　')) : head;
    };
    // 加载计时器：只给「当前 pending 通道」累加已等待秒数，不触碰其他通道
    let tickId = null;
    let tickStart = 0;
    const stopTick = ()=>{ if(tickId){ clearInterval(tickId); tickId = null; } };
    const startTick = ()=>{
      stopTick();
      tickStart = (window.performance && performance.now) ? performance.now() : Date.now();
      tickId = setInterval(()=>{
        const ch = curCh();
        const cur = dual[ch] || {};
        if(!alive() || !cur.pending){ stopTick(); return; }
        const now = (window.performance && performance.now) ? performance.now() : Date.now();
        // 【变更日志_18】亚秒级计时：0.3s 内即可看到「已等待 0.3s」，避免首秒像卡死
        cur.elapsed = Math.max(0.1, Math.round((now - tickStart) / 100) / 10);
        if(!TransDual.patch(transEl, dual, ch, ch, VIEW_OPTS)) stopTick();
        refreshStatus();
      }, 250);
    };
    // 局部更新单个通道：只刷该页签标记 +（若是当前页签）替换正文区
    const applyResult = (key, res)=>{
      if(!alive()) return null;
      dual[key] = Object.assign({}, res || {}, { pending:false });
      const ch = curCh();
      if(!TransDual.patch(transEl, dual, key, ch, VIEW_OPTS)) paintChannel(ch);
      const txt = dual[key].ok ? String(dual[key].text || '') : '';
      if(txt && (editEl.value.trim() === '' || editEl.value === lastAuto)){ editEl.value = txt; lastAuto = txt; }
      if(txt) this.renderRootBar(word, txt);
      if(key === 'off' && dual[key].ok && !dictEntry) dictEntry = this.renderDictBar(word, dual[key].text || word);
      stopTick();
      refreshStatus();
      return dual[key];
    };
    /* 通道懒加载：谁被调用谁才发请求，未点击的通道永远不进 dual、不发请求
       - off：本地词库（不联网），已有结果直接复用
       - api：网络接口（走 TransDual.api 自带缓存 + 同词去重，已有结果不重复请求）
       - ai ：大模型接口，未配置 Key 时如实提示且不发请求 */
    const ensureChannel = (key)=>{
      const cur = dual[key];
      if(cur && cur.pending) return Promise.resolve(cur);   // 请求中：不重复发
      if(cur && cur.ok) return Promise.resolve(cur);         // 已有结果/缓存：直接复显
      if(key === 'off'){
        dual.off = { ok:false, pending:true, err:'正在查询本地词库…', via:'离线词库' };
        if(curCh() === 'off') paintChannel('off'); else TransDual.patch(transEl, dual, 'off', curCh(), VIEW_OPTS);
        refreshStatus();
        return TransDual.offline(word, true)
          .catch(e=>({ ok:false, err:'离线词库异常：' + ((e && e.message) || e), via:'离线词库' }))
          .then(res=>applyResult('off', res));
      }
      if(key === 'ai'){
        const cfg = (DB.data.settings && DB.data.settings.aiConfig) || {};
        if(!cfg.apiKey){
          return Promise.resolve(applyResult('ai', { ok:false, err:'未配置 AI 接口 Key（设置 → AI 配置 后可用）', via:'AI 翻译' }));
        }
        dual.ai = { ok:false, pending:true, err:'正在请求 AI 翻译…', via:'AI 翻译', elapsed:0 };
        if(curCh() === 'ai') paintChannel('ai'); else TransDual.patch(transEl, dual, 'ai', curCh(), VIEW_OPTS);
        startTick(); refreshStatus();
        return this.aiTranslateWord(word)
          .then(t=>{
            const txt = String(t || '').trim();
            if(txt && !TransDual.bad(txt, word)) return applyResult('ai', { ok:true, text:txt, via:'AI 翻译（大模型）' });
            return applyResult('ai', { ok:false, err:'AI 未返回有效译文', via:'AI 翻译', retryable:true });
          })
          .catch(e=>applyResult('ai', { ok:false, err:'AI 翻译失败：' + ((e && e.message) || e), via:'AI 翻译', retryable:true }));
      }
      // 默认分支：api（网络接口）
      const force = !!(cur && cur.retryable && !cur.ok);
      dual.api = { ok:false, pending:true, err:'正在请求在线接口…', via:'API 通道（网络）', elapsed:0 };
      if(curCh() === 'api') paintChannel('api'); else TransDual.patch(transEl, dual, 'api', curCh(), VIEW_OPTS);
      startTick(); refreshStatus();
      return TransDual.api(word, true, { online:(t)=>Translator.translateOnline(t), alive:()=>alive(), force:force })
        .then(res=>applyResult('api', res),
              err=>applyResult('api', { ok:false, retryable:true, err:'请求失败：' + ((err && err.message) || err), via:'API 通道（网络）' }));
    };
    this._ensureChannel = ensureChannel;   // 供「重试」按钮与自动化测试调用
    // 重试当前通道：清掉该通道已有结论后重新懒加载（api 走 force 跳过缓存）
    this._retryHandler = (ch)=>{
      const key = ch || curCh();
      if(!alive()) return;
      const keepForce = !!(dual[key] && dual[key].retryable);
      if(key === 'api') dual.api = { ok:false, retryable:keepForce, err:'' };
      else delete dual[key];
      ensureChannel(key);
    };
    // 首帧：只渲染「离线词库」页签；同步命中即直出，未命中则查本地词库，全程不联网
    paintChannel('off');
    refreshStatus();
    if(dual.off && dual.off.pending) ensureChannel('off');
    // 【变更日志_18】预热预取（同悬浮翻译器口径）：仅已用过 API 通道时后台请求，点开 API 即命中
    if(window.OnlineMT && OnlineMT.prefetch){
      try{ OnlineMT.prefetch(word, { isWord:true }); }catch(e){}
    }
    // 收藏/编辑用初值：优先当前通道译文
    const finalTrans = (dual[curCh()] && dual[curCh()].ok && dual[curCh()].text) || '';
    if(!editEl.value) editEl.value = finalTrans;
    // 按钮/例句/词根栏均已在首帧渲染完毕，不依赖任何网络返回
  },
  // 单词级 AI 翻译（独立「AI 翻译」通道；未配置 Key 返回空串，由调用方如实标注）
  async aiTranslateWord(text){
    const config = (DB.data.settings && DB.data.settings.aiConfig) || {};
    if(!config.apiKey) return '';
    try{
      const helperConfig = AIHelper.getConfig();
      const endpoint = AIHelper.getChatEndpoint();
      const headers = AIHelper.getHeaders();
      const requestBody = AIHelper.buildRequestBody(
        [{role:'user', content:`请将以下英文单词/词组翻译成中文，并给出简短解释。只返回翻译结果，不要多余内容：\n\n${text}`}],
        { model: helperConfig.model, temperature: 0.3, maxTokens: 512, stream: false }
      );
      const response = await fetch(endpoint, { method:'POST', headers, body: JSON.stringify(requestBody) });
      if(!response.ok) throw new Error('请求失败');
      const result = await AIHelper.getFullResponse(response);
      return String(result || '').trim();
    }catch(e){
      return '';
    }
  },
  // 渲染本地词典信息块（音标 + 考试/词频标签），未命中返回 null 并隐藏该块
  renderDictBar(word, trans){
    const box = document.getElementById('tm-dict');
    if(!box) return null;
    let entry = null;
    try{
      if(window.LocalDict && LocalDict.state === 'ready') entry = LocalDict.lookup(word);
    }catch(e){ entry = null; }
    if(!entry){ box.className = 'tm-dict'; box.innerHTML = ''; return null; }
    const html = LocalDict.infoHtml(entry, HomeView.esc);
    if(!html){ box.className = 'tm-dict'; box.innerHTML = ''; return null; }
    box.className = 'tm-dict on';
    box.innerHTML = html;
    return entry;
  },
  // 渲染例句库
  highlightWord(sentence, word){
    if(!sentence || !word) return HomeView.esc(sentence||'');
    const escaped = HomeView.esc(sentence);
    const escapedWord = HomeView.esc(word);
    const regex = new RegExp('(' + escapedWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
    return escaped.replace(regex, '<span style="font-size:115%;font-weight:700;color:var(--primary,#4a90d9);">$1</span>');
  },
  renderExamples(note){
    const container = document.getElementById('tm-examples');
    if(!container) return;
    if(!note || !note.examples || note.examples.length===0){
      container.innerHTML = '';
      return;
    }
    let html = '<div class="tm-ex-title">📚 例句库 ('+note.examples.length+')</div>';
    note.examples.forEach((ex, idx)=>{
      html += `<div class="tm-ex-item">
        <div class="tm-ex-sentence">${this.highlightWord(ex.sentence, note.word)}</div>
        ${ex.translation?`<div class="tm-ex-trans">${HomeView.esc(ex.translation)}</div>`:'<div class="tm-ex-trans" style="color:var(--text-3);font-style:italic;">(暂无翻译)</div>'}
      </div>`;
    });
    container.innerHTML = html;
  },
  // 【本轮增强】列内「重试」按钮入口：API 超时/慢加载降级为可重试后的显式重试通道
  retryChannel(ch){
    if(this._retryHandler) this._retryHandler(ch || 'api');
  },
  // 【本轮增强】复制当前可用译文：优先当前通道，其次任一已成功通道，最后编辑框内容。
  // 完全不依赖 API —— 离线词库结果同样可复制。
  async copyTranslation(){
    const d = this._dual || {};
    const order = ['off','api','mix','note'];
    const cur = document.querySelector('#tm-trans .dv-col[data-ch].on') || null;
    let text = '';
    const curKey = cur ? cur.getAttribute('data-ch') : '';
    if(curKey && d[curKey] && d[curKey].ok) text = String(d[curKey].text || '');
    if(!text){
      for(const k of order){ if(d[k] && d[k].ok && d[k].text){ text = String(d[k].text); break; } }
    }
    if(!text){
      const ed = document.getElementById('tm-edit');
      const tx = document.getElementById('tm-trans-text');
      text = (ed && ed.value ? ed.value : (tx ? tx.textContent : '')) || '';
    }
    text = String(text).trim();
    const tip = (m)=>{ try{ if(typeof Toast !== 'undefined' && Toast.show) Toast.show(m); }catch(e){} };
    if(!text){ tip('暂无可复制的译文'); return; }
    try{
      if(navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
      else{
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      tip('已复制');
    }catch(e){
      tip('复制失败，请手动选择');
    }
  },
  saveAsNote(word){
    const trans = document.getElementById('tm-edit').value.trim() || (document.getElementById('tm-trans-text')?.textContent || '').trim();
    const context = this.getContextForWord(word);
    DB.addNote(word, trans, context, this.currentDocId, undefined, this.buildFirstPos(this._lastPos));
    Modal.hide();
    this.refreshSavedMarks();
    Toast.show('已收藏到生词本');
  },
  editTranslation(){
    document.getElementById('translate-modal').classList.add('editing');
    document.getElementById('tm-actions').innerHTML = `
      <button class="btn" onclick="Modal.hide()">取消</button>
      <button class="btn btn-primary" onclick="ReaderView.saveEdit()">保存</button>
    `;
    document.getElementById('tm-edit').focus();
  },
  saveEdit(){
    const word = document.querySelector('.tm-word').textContent;
    const trans = document.getElementById('tm-edit').value;
    const context = this.getContextForWord(word);
    // 编辑翻译：仅更新数据对象 + 局部标记 + 防抖异步保存，避免全量重渲染与同步大写入阻塞主线程
    const note = DB.findNote(word);
    if(note){
      note.translation = trans;
      if(context) note.context = context;
      DB.saveSoon();
      Modal.hide();
      this.refreshSavedMarks();
      Toast.show('已更新');
      return;
    }
    DB.addNote(word, trans, context, this.currentDocId, undefined, this.buildFirstPos(this._lastPos));
    Modal.hide();
    this.refreshSavedMarks();
    Toast.show('已更新');
  },
  removeNote(noteId){
    DB.deleteNote(noteId);
    Modal.hide();
    this.refreshSavedMarks();
    Toast.show('已删除生词记录');
  },
  // ===== 词根词缀栏（需求3） =====
  _rootFormSeed: '',
  renderRootBar(word, hint){
    const body = document.getElementById('tm-roots-body');
    if(!body) return;
    if(!window.RootLexicon){ body.innerHTML = '<span class="tm-roots-empty">词根词缀库未加载</span>'; return; }
    this._rootBarHint = hint || '';
    const r = RootLexicon.formatCard(word, hint);
    this._rootFormSeed = (r.unmatched && r.unmatched.length) ? r.unmatched[0] : '';
    if(r.html){
      body.innerHTML = r.html + (r.hasUnmatched ? ' <span class="tm-roots-empty">（棕黄色片段未收录，点击可添加）</span>' : '');
    }else{
      // 一个都没命中：把片段作为待收录项给出，点击即可预填表单（避免用户只能手打）
      const miss = (r.unmatched && r.unmatched.length)
        ? r.unmatched.map(t => `<span class="root-miss" title="未收录，点击添加">${(window.HomeView && HomeView.esc) ? HomeView.esc(t) : t}</span>`).join('<span class="root-plus">+</span>')
        : '';
      body.innerHTML = miss
        ? `未匹配到已收录词根词缀：${miss}<span class="tm-roots-empty">（点击片段添加，或点「＋ 添加」）</span>`
        : '<span class="tm-roots-empty">暂未匹配到已收录的词根词缀，可点击右上角「＋ 添加」补充</span>';
    }
    // 未匹配片段点击 → 预填表单，减少输入
    body.querySelectorAll('.root-miss').forEach(el => {
      el.addEventListener('click', () => this.seedRootForm(el.textContent || ''));
    });
  },
  toggleRootForm(seed){
    const form = document.getElementById('tm-root-form');
    if(!form) return;
    const willOpen = !form.classList.contains('open');
    form.classList.toggle('open', willOpen);
    if(!willOpen) return;
    const word = document.querySelector('.tm-word') ? document.querySelector('.tm-word').textContent.trim() : '';
    const valEl = document.getElementById('tm-root-val');
    const seedVal = seed !== undefined && seed !== null ? seed : this._rootFormSeed;
    if(valEl) valEl.value = seedVal || '';
    const varEl = document.getElementById('tm-root-var');
    if(varEl) varEl.value = '';
    const meanEl = document.getElementById('tm-root-mean');
    if(meanEl) meanEl.value = '';
    // 根据词内位置猜类型：开头→前缀，结尾→后缀，否则词根
    const typeEl = document.getElementById('tm-root-type');
    if(typeEl){
      const low = String(word || '').toLowerCase();
      const s = String(valEl ? valEl.value : '').toLowerCase().replace(/[^a-z]/g, '');
      typeEl.value = s && low.indexOf(s) === 0 ? 'prefix' : (s && low.endsWith(s) ? 'suffix' : 'root');
    }
    this._rootFormSeedType = 'root';
    (valEl || meanEl || varEl) && (valEl || meanEl).focus();
  },
  seedRootForm(fragment){
    const form = document.getElementById('tm-root-form');
    if(!form) return;
    if(!form.classList.contains('open')) this.toggleRootForm(fragment);
    else {
      const valEl = document.getElementById('tm-root-val');
      if(valEl) valEl.value = fragment;
      valEl && valEl.focus();
    }
  },
  saveRootEntry(){
    const valEl = document.getElementById('tm-root-val');
    const varEl = document.getElementById('tm-root-var');
    const meanEl = document.getElementById('tm-root-mean');
    const typeEl = document.getElementById('tm-root-type');
    const root = valEl ? valEl.value.trim() : '';
    const meaning = meanEl ? meanEl.value.trim() : '';
    const type = typeEl ? typeEl.value : 'root';
    const variants = varEl ? varEl.value.split(/[,，;；\s]+/).filter(Boolean) : [];
    if(!root){ Toast.show('请填写词根/词缀本身'); valEl && valEl.focus(); return; }
    if(!meaning){ Toast.show('请填写释义'); meanEl && meanEl.focus(); return; }
    // 异步落库（DB.saveRootsSoon 防抖）+ 增量索引，不同步写全库、不触发重渲染
    const res = RootLexicon.add({ root, variants, meaning, type });
    if(!res.ok){ Toast.show(res.msg || '保存失败'); return; }
    Toast.show('已加入词根词缀库');
    const form = document.getElementById('tm-root-form');
    if(form) form.classList.remove('open');
    const word = document.querySelector('.tm-word') ? document.querySelector('.tm-word').textContent.trim() : '';
    const transEl = document.getElementById('tm-trans-text') || document.getElementById('tm-trans');
    if(word) this.renderRootBar(word, this._rootBarHint || (transEl ? transEl.textContent.trim() : ''));
    // 生词本若已打开则局部刷新（不重建面板）
    if(typeof WordManager !== 'undefined' && document.getElementById('wm-tbody')) WordManager.render();
  },
  // 刷新已收藏单词标记
  // 判断某 DOM 节点是否命中该词的全局首次收藏位置（依赖 data-pos-* 反查）
  isFirstMatch(fp, el){
    if(!fp || !fp.docId || !el || !el.dataset) return false;
    if(fp.docId !== this.currentDocId) return false;
    const view = el.dataset.posView;
    if(!view || view !== fp.view) return false;
    if(view === 'pdf') return parseInt(el.dataset.posPage, 10) === fp.pageNum && parseInt(el.dataset.wIdx, 10) === fp.wIdx;
    if(view === 'html') return parseInt(el.dataset.posOcc, 10) === fp.occIdx;
    if(view === 'intensive') return parseInt(el.dataset.posPara, 10) === fp.paraIdx && parseInt(el.dataset.posSent, 10) === fp.sentIdx && parseInt(el.dataset.wIdx, 10) === fp.wIdx;
    if(view === 'skim') return parseInt(el.dataset.posPara, 10) === fp.paraIdx && parseInt(el.dataset.wIdx, 10) === fp.wIdx;
    return false;
  },
  refreshSavedMarks(){
    const notes = DB.getAllNotes();
    const savedWords = new Set(notes.filter(n=>n.type==='word'||!n.type).map(n=>n.word.toLowerCase()));
    const firstMap = {};
    notes.forEach(n=>{ if(n.type==='word'||!n.type){ const w=(n.word||'').toLowerCase(); if(!firstMap[w]) firstMap[w]=n.firstPos||null; } });
    // 单词：虚线标记
    document.querySelectorAll('.word-bubble').forEach(el=>{
      const w = el.dataset.word?.toLowerCase();
      el.classList.remove('phrase-saved');
      if(w){
        const isSaved = savedWords.has(w);
        el.classList.toggle('saved', isSaved);
        el.classList.toggle('saved-first', isSaved && this.isFirstMatch(firstMap[w], el));
      }else{
        el.classList.remove('saved','saved-first');
      }
    });
    // 词组/句子：直线标记
    const savedPhrases = notes.filter(n=>n.type==='phrase').map(n=>n.word.toLowerCase()).filter(p=>p.split(/\s+/).length>1);
    // 精读模式
    this.markSavedPhrases(savedPhrases);
    // 泛读模式词组标记
    this.markSavedPhrasesInSkim(savedPhrases);

  },
  // 精读模式：检查连续单词气泡组合是否匹配已收藏词组
  markSavedPhrases(savedPhrases){
    if(savedPhrases.length===0) return;
    document.querySelectorAll('.sentence-box').forEach(box=>{
      const bubbles = Array.from(box.querySelectorAll('.word-bubble'));
      if(bubbles.length===0) return;
      const words = bubbles.map(b=>(b.dataset.word||'').toLowerCase());
      let hasMatch = false;
      savedPhrases.forEach(phrase=>{
        const phraseWords = phrase.split(/\s+/);
        // 在 words 数组中查找连续匹配
        for(let i=0; i<=words.length-phraseWords.length; i++){
          let match = true;
          for(let j=0; j<phraseWords.length; j++){
            if(words[i+j]!==phraseWords[j]){ match=false; break; }
          }
          if(match){
            for(let j=0; j<phraseWords.length; j++){
              bubbles[i+j].classList.add('phrase-saved');
            }
            hasMatch = true;
          }
        }
      });
      box.classList.toggle('has-phrase-saved', hasMatch);
    });
  },
  // 泛读模式：在段落文本中标记已收藏词组
  markSavedPhrasesInSkim(savedPhrases){
    if(savedPhrases.length===0) return;
    document.querySelectorAll('.read-para').forEach(p=>{
      // 跳过已处理的
      if(p.dataset.phraseMarked) return;
      let html = p.innerHTML;
      // 按词组长度降序，避免短词组先替换破坏长词组
      const sorted = [...savedPhrases].sort((a,b)=>b.split(/\s+/).length-a.split(/\s+/).length);
      sorted.forEach(phrase=>{
        // 转义正则特殊字符
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('\\b('+escaped+')\\b', 'gi');
        // 避免重复包裹
        html = html.replace(re, (m)=>{
          // 如果已经被包裹（上下文有 phrase-mark），跳过
          return `<span class="phrase-mark" onclick="ReaderView.onPhraseMarkClick(event,'${phrase.replace(/'/g,"\\'")}')">${m}</span>`;
        });
      });
      p.innerHTML = html;
      p.dataset.phraseMarked = '1';
    });
  },
  // 点击泛读模式中的已收藏词组标记
  onPhraseMarkClick(event, phrase){
    event.stopPropagation();
    const note = DB.findNote(phrase);
    if(!note) return;
    // 从文档中搜索例句
    const docExamples = this.findPhraseExamples(phrase);
    const hasExamples = (note.examples && note.examples.length > 0) || docExamples.length > 0;
    let html = `<div style="font-size:15px;font-weight:600;color:var(--info,#2196f3);margin-bottom:8px;word-break:break-word;">${HomeView.esc(note.word)}</div>`;
    html += `<div style="font-size:14px;line-height:1.6;padding:10px;background:var(--bg-2,#f5f7fa);border-radius:6px;">${HomeView.esc(note.translation||'(无翻译)')}</div>`;
    // 显示例句
    if(hasExamples){
      html += '<div style="margin-top:10px;font-size:12px;font-weight:600;color:var(--text-2,#666);">📚 例句</div>';
      // 优先显示笔记中已保存的例句
      if(note.examples && note.examples.length > 0){
        note.examples.slice(0, 3).forEach(ex=>{
          html += `<div style="margin-top:6px;padding:6px 8px;background:var(--surface-2,#f5f7fa);border-radius:4px;font-size:13px;line-height:1.5;">`;
          html += `<div>${this.highlightWord(ex.sentence, note.word)}</div>`;
          if(ex.translation) html += `<div style="color:var(--text-3,#999);margin-top:2px;">${HomeView.esc(ex.translation)}</div>`;
          html += `</div>`;
        });
      }
      // 补充文档中的例句（最多2条）
      let shownCount = Math.min(note.examples?.length||0, 3);
      for(const ex of docExamples){
        if(shownCount >= 5) break;
        shownCount++;
        html += `<div style="margin-top:6px;padding:6px 8px;background:var(--surface-2,#f5f7fa);border-radius:4px;font-size:13px;line-height:1.5;">`;
        html += `<div>${this.highlightWord(ex.sentence, note.word)}</div>`;
        html += `</div>`;
      }
    }
    Modal.show('已收藏词组翻译', html, [
      {text:'关闭', class:'btn', action:()=>Modal.hide()},
      {text:'📌 跳转原文', class:'btn btn-primary', action:()=>{
        Modal.hide();
        this.jumpToPhrase(phrase);
      }}
    ]);
  },


  findPhraseExamples(phrase){
    const paras = this.currentDoc?.paragraphs || [];
    const results = [];
    const lowerPhrase = phrase.toLowerCase();
    for(const p of paras){
      const idx = p.toLowerCase().indexOf(lowerPhrase);
      if(idx !== -1){
        const sentences = Parser.splitSentences(p);
        for(const s of sentences){
          if(s.toLowerCase().includes(lowerPhrase)){
            results.push({ sentence: s.trim() });
            if(results.length >= 5) break;
          }
        }
      }
      if(results.length >= 5) break;
    }
    return results;
  },
  // 跳转到词组所在的原文位置
  jumpToPhrase(phrase){
    const doc = this.currentDoc;
    if(!doc) return;
    const paras = doc.paragraphs || [];
    const lowerPhrase = phrase.toLowerCase();
    for(let pi = 0; pi < paras.length; pi++){
      if(paras[pi].toLowerCase().includes(lowerPhrase)){
        const sentences = Parser.splitSentences(paras[pi]);
        for(let si = 0; si < sentences.length; si++){
          if(sentences[si].toLowerCase().includes(lowerPhrase)){
            // 跳转到精读模式
            this.paraIdx = pi;
            this.sentIdx = si;
            this.setMode('intensive');
            return;
          }
        }
      }
    }
    Toast.show('未在原文中找到该词组');
  },
  // 精读导航
  next(){
    const paras = this.currentDoc.paragraphs || [];
    const sentences = Parser.splitSentences(paras[this.paraIdx]||'');
    if(this.sentIdx < sentences.length-1){
      this.sentIdx++;
    }else if(this.paraIdx < paras.length-1){
      this.paraIdx++;
      this.sentIdx = 0;
    }else{
      Toast.show('已读到末尾');
      return;
    }
    this.renderContent();
  },
  prev(){
    if(this.sentIdx > 0){
      this.sentIdx--;
    }else if(this.paraIdx > 0){
      this.paraIdx--;
      const sentences = Parser.splitSentences(this.currentDoc.paragraphs[this.paraIdx]);
      this.sentIdx = Math.max(0, sentences.length-1);
    }else{
      return;
    }
    this.renderContent();
  },
  saveProgress(){
    if(!this.currentDoc) return;
    const paras = this.currentDoc.paragraphs || [];
    const totalParas = paras.length;
    let percent = 0;
    if(totalParas>0){
      const sentences = Parser.splitSentences(paras[this.paraIdx]||'');
      const totalSent = sentences.length || 1;
      percent = Math.round(((this.paraIdx + (this.sentIdx+1)/totalSent) / totalParas) * 100);
    }
    // 只改写内存对象的 readProgress（不再整体 updateDoc+同步 save，避免翻句卡顿）
    this.currentDoc.readProgress = { paraIdx:this.paraIdx, sentIdx:this.sentIdx, percent };
    DB.saveSoon();
    // 精读翻句等即时动作：同步写入按文档指纹持久化的全量进度
    this.saveProgressNow();
  },
  // ===== 阅读进度记忆：按 docId 持久化到 localStorage =====
  _PROGRESS_KEY: 'reader:progress:v2',
  _loadProgressMap(){
    try{ return JSON.parse(localStorage.getItem(this._PROGRESS_KEY) || '{}') || {}; }
    catch(e){ return {}; }
  },
  _saveProgressMap(map){
    try{ localStorage.setItem(this._PROGRESS_KEY, JSON.stringify(map)); }
    catch(e){ console.warn('进度保存失败:', e); }
  },
  // 文档进度键：优先用内容指纹 docKey（重新导入不失效），兼容老的 id 键
  _progressKeyOf(docOrId){
    let doc = (docOrId && typeof docOrId === 'object') ? docOrId : DB.getDoc(docOrId);
    if(!doc) return String(docOrId || '');
    try{ return doc.docKey || DB.computeDocKey(doc) || doc.id || String(docOrId || ''); }
    catch(e){ return doc.id || String(docOrId || ''); }
  },
  _getSavedProgress(docId){
    if(!docId) return null;
    const map = this._loadProgressMap();
    const key = this._progressKeyOf(docId);
    return map[key] || map[docId] || null;
  },
  // 立即保存当前阅读进度（overridePdfPage 用于翻页跳转等已知目标页的场景）
  // 关键点：键用 docKey（内容指纹）而不是临时 id；全程 try/catch，页面卸载时绝不抛错
  saveProgressNow(overridePdfPage){
    try{
      const doc = this.currentDoc || DB.getDoc(this.currentDocId);
      if(!doc || !this.currentDocId) return false;
      const key = this._progressKeyOf(doc);
      const container = document.getElementById('reader-content');
      const isPdf = doc.type === 'pdf' && DB.hasPdf(doc);
      let scrollTop = null, scrollRatio = null;
      if(container){
        scrollTop = Math.round(container.scrollTop);
        const maxScroll = Math.max(container.scrollHeight - container.clientHeight, 1);
        scrollRatio = maxScroll > 0 ? (scrollTop / maxScroll) : 0;
      }
      let pdfPage = null;
      if(overridePdfPage != null){
        pdfPage = overridePdfPage;
      }else if(isPdf && this.pdfViewMode === 'original'){
        // 仅在原版视图渲染就绪（页面已存在）时计算当前页，避免重渲染期间误存为第1页
        if(document.querySelectorAll('.pdf-page-wrapper').length > 0){
          pdfPage = this.computePdfCurrentPage();
        }
      }
      const map = this._loadProgressMap();
      const prev = map[key] || map[this.currentDocId] || {};
      // 非原版视图 / 渲染中：保留已有页码，避免覆盖原版视图记忆
      if(pdfPage == null) pdfPage = prev.pdfPage || null;
      const paras = doc.paragraphs || [];
      let percent = 0;
      if(paras.length > 0){
        const sentences = Parser.splitSentences(paras[this.paraIdx] || '');
        const totalSent = sentences.length || 1;
        percent = Math.round(((this.paraIdx + (this.sentIdx + 1) / totalSent) / paras.length) * 100);
      }
      map[key] = {
        ts: Date.now(),
        docId: doc.id,
        mode: this.mode,
        pdfViewMode: this.pdfViewMode,
        pdfScale: this._pdfScale || 1.4,
        pdfPage,
        scrollTop,
        scrollRatio,
        paraIdx: this.paraIdx,
        sentIdx: this.sentIdx,
        percent
      };
      // 迁移旧的 id 键，避免同一文档两份进度
      if(key !== this.currentDocId && map[this.currentDocId]) delete map[this.currentDocId];
      // 裁剪：只保留最近 300 份文档的进度，防止 localStorage 无限膨胀
      const keys = Object.keys(map);
      if(keys.length > 300){
        keys.sort((a, b) => (map[b].ts || 0) - (map[a].ts || 0));
        keys.slice(300).forEach(k => { delete map[k]; });
      }
      this._saveProgressMap(map);
      // 兼容旧逻辑：readProgress 只改写内存对象，落库交给防抖 save，避免滚动时阻塞主线程
      doc.readProgress = { paraIdx: this.paraIdx, sentIdx: this.sentIdx, percent };
      DB.saveSoon();
      this._lastSavedAt = Date.now();
      return true;
    }catch(e){
      console.warn('保存阅读进度失败:', e);
      return false;
    }
  },
  // 滚动节流保存（300-500ms 防抖）
  scheduleProgressSave(){
    if(this._progressTimer) return;
    this._progressTimer = setTimeout(()=>{ this._progressTimer = null; this.saveProgressNow(); }, 400);
  },
  // 立即冲刷待保存进度（翻页 / 切视图 / 缩放 / 关闭页面等即时场景）
  flushProgressSave(overridePdfPage){
    if(this._progressTimer){ clearTimeout(this._progressTimer); this._progressTimer = null; }
    return this.saveProgressNow(overridePdfPage);
  },
  // 绑定滚动监听与页面卸载兜底保存（幂等，仅绑定一次）
  bindProgressTracking(){
    const container = document.getElementById('reader-content');
    if(!container || container._progressBound) return;
    container._progressBound = true;
    container.addEventListener('scroll', ()=>{ this.scheduleProgressSave(); }, { passive: true });
    const flush = ()=>{
      try{ this.flushProgressSave(); }catch(e){ console.warn('flush 进度失败:', e); }
      if(window.DB && DB.flushSave){ try{ DB.flushSave(); }catch(e){ console.warn('flush 数据失败:', e); } }
    };
    // 关闭/刷新页面
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    // 标签页切到后台 / 最小化（beforeunload 不触发的退出场景，如直接切窗口）
    document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden') flush(); });
    // 浏览器冻结页面（移动端/节能模式）
    window.addEventListener('freeze', flush);
    // 兜底：每 20s 落盘一次，防止极端情况下崩溃丢失
    if(this._progressHeartbeat) clearInterval(this._progressHeartbeat);
    this._progressHeartbeat = setInterval(()=>{ if(Router.current === 'reader') this.saveProgressNow(); }, 20000);
  },
  // 统一的滚动位置恢复（滚动比例优先，其次绝对位置）；二次校正应对图片/字体加载后的高度变化
  _restoreScrollPosition(container, delay){
    const saved = this._getSavedProgress(this.currentDocId);
    const ratio = (saved && saved.scrollRatio != null) ? saved.scrollRatio : this._restoreScrollRatio;
    const top = (saved && saved.scrollTop != null) ? saved.scrollTop : this._restoreScrollTop;
    if(ratio == null && top == null) return false;
    const sc0 = container || document.getElementById('reader-content');
    const topAtCall = sc0 ? sc0.scrollTop : 0;
    const apply = ()=>{
      const sc = container || document.getElementById('reader-content');
      if(!sc) return;
      // 若用户在这段时间内已自行滚动，则放弃程序化恢复，避免"刚滚就被拉回"
      if(Math.abs(sc.scrollTop - topAtCall) > 8) return;
      if(ratio != null){
        const max = Math.max(sc.scrollHeight - sc.clientHeight, 1);
        sc.scrollTop = Math.round(max * ratio);
      }else if(top > 0){
        sc.scrollTop = top;
      }
    };
    setTimeout(apply, delay || 100);
    setTimeout(apply, (delay || 100) + 400);
    return true;
  },
  // 轻量恢复提示
  showRestoreTip(){
    if(!this._hasRestored || this._restoreTipShown) return;
    this._restoreTipShown = true;
    Toast.show('已恢复到上次阅读位置');
  },
  updateProgress(){
    const prog = this.currentDoc.readProgress;
    if(prog){
      document.getElementById('progress-text').textContent = `进度 ${prog.percent||0}%`;
    }
  },
  // 从文件夹视图重命名文档（弹出编辑对话框）
  rename(id){
    const d = DB.getDoc(id);
    if(!d) return;
    Modal.show('编辑文档信息', `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div>
          <label style="font-size:12px;color:var(--text-3);">文档标题</label>
          <input type="text" class="modal-input" id="edit-doc-title" value="${HomeView.esc(d.title||d.name)}" autofocus>
        </div>
        <div>
          <label style="font-size:12px;color:var(--text-3);">中文标题（可选）</label>
          <input type="text" class="modal-input" id="edit-doc-titlecn" value="${HomeView.esc(d.titleCn||'')}" placeholder="中文翻译或原标题">
        </div>
        <div style="display:flex;gap:8px;">
          <div style="flex:1;">
            <label style="font-size:12px;color:var(--text-3);">年份</label>
            <input type="text" class="modal-input" id="edit-doc-year" value="${HomeView.esc(d.year||'')}" placeholder="e.g. 2023">
          </div>
          <div style="flex:1;">
            <label style="font-size:12px;color:var(--text-3);">研究类型</label>
            <input type="text" class="modal-input" id="edit-doc-type" value="${HomeView.esc(d.studyType||'')}" placeholder="e.g. RCT">
          </div>
        </div>
      </div>
    `, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'保存', class:'btn btn-primary', action:()=>{
        const title = document.getElementById('edit-doc-title').value.trim() || d.name;
        const titleCn = document.getElementById('edit-doc-titlecn').value.trim();
        const year = document.getElementById('edit-doc-year').value.trim();
        const studyType = document.getElementById('edit-doc-type').value.trim();
        DB.updateDoc(id, { name: title, title, titleCn, year, studyType });
        Modal.hide();
        if(Router.current === 'folder') FolderView.render();
        Toast.show('文档信息已更新');
      }}
    ]);
  }
};

