/* [split] 源 index.html:2720-3176 | 文件夹视图 FolderView */
/* ========================================================
   文件夹视图 FolderView
======================================================== */
const FolderView = {
  currentFolderId:null,
  open(folderId){
    this.currentFolderId = folderId;
    Router.context.folderId = folderId;
    Router.go('folder');
  },
  render(){
    const f = DB.getFolders().find(x=>x.id===this.currentFolderId);
    if(!f){ Router.go('home'); return; }
    document.getElementById('folder-view-title').textContent = f.name;
    const docs = DB.getDocs(this.currentFolderId);
    const list = document.getElementById('doc-list');
    const empty = document.getElementById('folder-empty');
    if(docs.length===0){
      list.innerHTML='';
      empty.style.display='block';
      return;
    }
    empty.style.display='none';
    list.innerHTML = docs.map(d=>{
      const percent = d.readProgress?.percent || 0;
      let docIcon; let docTypeLabel; let clickHandler;
      docIcon = d.type === 'html' ? '🌐' : (d.type === 'pdf' ? '📕' : '📄');
      docTypeLabel = d.type === 'html' ? '<span style="font-size:11px;color:var(--primary);font-weight:400;">HTML</span>' : (d.type === 'pdf' ? '<span style="font-size:11px;color:#d35400;font-weight:400;">PDF</span>' : '');
      clickHandler = `ReaderView.open('${d.id}')`;
      return `<div class="doc-card" onclick="${clickHandler}">
        <div class="doc-icon">${docIcon}</div>
        <div class="doc-info">
          <div class="doc-name">${HomeView.esc(d.title || d.name)} ${docTypeLabel}${(typeof OcrAuto !== 'undefined') ? OcrAuto.badgeOf(d) : ''}</div>
          ${d.titleCn ? `<div class="doc-subname">${HomeView.esc(d.titleCn)}</div>` : ''}
          <div class="doc-meta">${d.paragraphs?.length||0} 段${d.pageCount?` · ${d.pageCount}页`:''} · ${new Date(d.createdAt).toLocaleDateString()}</div>
        </div>
        <div class="progress-bar"><div class="progress-fill" style="width:${percent}%"></div></div>
        <span style="font-size:12px;color:var(--text-3);width:36px;">${percent}%</span>
        <div class="doc-actions">
          <button class="btn-icon" onclick="event.stopPropagation();ReaderView.rename('${d.id}')" title="重命名">✏️</button>
          <button class="btn-icon" onclick="event.stopPropagation();FolderView.remove('${d.id}')" title="删除">🗑</button>
        </div>
      </div>`;
    }).join('');
    // 【v29 第3条】渲染后按元数据刷新一次 OCR 状态徽标（纯内存判断，不读 PDF）
    try{ if(typeof OcrAuto !== 'undefined') OcrAuto.refreshBadges(); }catch(e){}
  },
  importDoc(){
    const input = document.getElementById('file-input');
    if(!input) return;
    // 每次点击前重置，保证安卓上连续选择同一文件也能触发 onchange
    input.value = '';
    // 部分安卓浏览器对 accept 多格式支持有差异（可能显示空文件列表），
    // 这里不设 accept 让文件管理器显示全部文件，实际格式在 onchange 里按扩展名校验并提示。
    if(input.hasAttribute('accept')) input.removeAttribute('accept');
    input.onchange = (e)=>{
      const file = e.target.files && e.target.files[0];
      if(!file) return;
      const name = file.name || '';
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      if(ext==='pdf'){
        this.parsePdf(file);
      }else if(ext==='docx'){
        this.parseDocx(file);
      }else if(ext==='txt' || ext==='text'){
        this.parseTxt(file);
      }else if(ext==='doc'){
        Toast.show('.doc 格式不支持直接解析，请先转换为 .docx 或 .txt');
      }else if(ext==='html' || ext==='htm'){
        this.parseHtml(file);
      }else{
        Toast.show('仅支持 pdf / docx / txt / html 格式（已选择：' + (ext ? '.'+ext : '无扩展名') + '）');
      }
    };
    // 用户手势内同步调用 click()：安卓 Chrome/Edge 可正常唤起系统文件管理器
    try{
      input.click();
    }catch(err){
      Toast.show('无法打开文件选择器，请重试或在系统浏览器中打开');
    }
  },
  async parseDocx(file){
    Toast.show('正在解析文档...');
    try{
      const arrayBuffer = await file.arrayBuffer();
      const result = await mammoth.extractRawText({arrayBuffer});
      const content = result.value;
      if(!content.trim()){ Toast.show('文档内容为空'); return; }
      this.saveDoc(file.name, content, 'txt');
    }catch(err){
      Toast.show('解析失败: '+err.message);
    }
  },
  parseTxt(file){
    Toast.show('正在读取文档...');
    const reader = new FileReader();
    reader.onload = (e)=>{
      const content = e.target.result;
      if(!content.trim()){ Toast.show('文档内容为空'); return; }
      this.saveDoc(file.name, content);
    };
    reader.readAsText(file, 'UTF-8');
  },
  // 解析HTML文件
  parseHtml(file){
    Toast.show('正在读取文档...');
    const reader = new FileReader();
    reader.onload = (e)=>{
      const content = e.target.result;
      if(!content.trim()){ Toast.show('文档内容为空'); return; }
      // 提取纯文本用于段落分析
      const textContent = Parser.extractTextFromHtml(content);
      if(!textContent.trim()){
        // 如果HTML没有可提取的文本，用原始内容占位
        const paragraphs = ['[HTML 文档]'];
        const doc = DB.addDoc({
          folderId: this.currentFolderId,
          name: file.name.replace(/\.(html?|docx?|txt)$/i,''),
          content,
          rawHtml: content,
          type: 'html',
          paragraphs
        });
        this.render();
        Toast.show('文档导入成功（纯HTML，无文本段落）');
        return;
      }
      const paragraphs = Parser.splitParagraphs(textContent);
      const doc = DB.addDoc({
        folderId: this.currentFolderId,
        name: file.name.replace(/\.(html?|docx?|txt)$/i,''),
        content,
        rawHtml: content,
        type: 'html',
        paragraphs
      });
      this.render();
      Toast.show('文档导入成功');
    };
    reader.readAsText(file, 'UTF-8');
  },
  // 解析PDF文件
  async parsePdf(file){
    Toast.show('正在解析PDF文档...');
    try{
      if(typeof pdfjsLib === 'undefined'){
        Toast.show('PDF解析库未加载，请刷新页面重试');
        return;
      }
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';
      // 导入前配额预检：剩余空间不足时立刻中止，绝不出现「提示导入成功、刷新后丢失」
      if(FStore.supported()){
        const pre = await DB.precheckQuota(file.size);
        if(!pre.ok){
          console.warn('导入中止：剩余空间不足', pre.info, '需要', pre.need);
          Toast.show('存储空间不足，请删除部分文档后再导入');
          return;
        }
      }
      const arrayBuffer = await file.arrayBuffer();
      // 克隆一份 arrayBuffer，因为 pdf.js 会 detach 原始 buffer（传输给 Worker）
      const arrayBufferClone = arrayBuffer.slice(0);
      const pdf = await PdfLib.open(arrayBuffer).promise; // 【v30】统一走 PdfLib（含 CMap / 标准字体配置）
      const pageCount = pdf.numPages;
      Toast.show(`正在解析PDF... 共${pageCount}页`);
      let allLines = [];
      let prevPageLastY = null;
      // 逐页文本层统计：下标 0 对应第 1 页；true=该页有可提取文本，false=无文本层（扫描页）
      const pageTextFlags = [];
      for(let i = 1; i <= pageCount; i++){
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const viewport = page.getViewport({ scale: 1 });
        const pageHeight = viewport.height;
        const pageWidth = viewport.width;
        const lines = [];
        let lastY = null;
        for(const item of textContent.items){
          if(item.str && item.str.trim()){
            const x = item.transform[4];
            const w = item.width || 0;
            lines.push({
              text: item.str.trim(),
              x: x,
              y: item.transform[5],
              width: w,
              endX: x + w,
              pageNum: i,
              pageWidth: pageWidth,
              pageHeight: pageHeight
            });
          }
        }
        lines.sort((a,b)=> b.y - a.y);
        pageTextFlags.push(lines.length > 0);
        allLines = allLines.concat(lines);
      }
      let textPageCount = pageTextFlags.filter(Boolean).length;
      /* 【v30】兜底诊断：不再把「提取不到文本」直接等同于「扫描件」。
         缺 CMap / 字体映射资源时 pdf.js 会静默返回 0 个 items，这里对「全空」结果再取首页
         的 operatorList，只要存在文本绘制指令（OPS.showText），就判定为资源加载失败，
         按「含文本层」处理并明确提示，绝不排入 OCR。 */
      let cMapFailed = false;
      if(pageCount > 1 && textPageCount === 0){
        try{
          const diagPage = await pdf.getPage(1);
          cMapFailed = await PdfLib.hasShowTextLayer(diagPage);
        }catch(e){ console.warn('[v30] 文本层兜底诊断失败:', e); }
      }
      let pageFlagsForDoc = pageTextFlags;
      if(cMapFailed){
        pageFlagsForDoc = new Array(pageCount).fill(true);
        textPageCount = pageCount;
        Toast.show('该 PDF 含文本层，但字体映射资源（CMap）加载失败，已按「含文本层」处理、不触发 OCR；请检查网络或本地 pdfjs/cmaps 目录是否完整');
      }
      // 扫描件放行：全部页面都取不到文本层时不再拒绝导入，
      // 改为按「待 OCR 文档」入库，并记录 isScanned / hasTextLayer 标记，供后续按页 OCR 与提示使用
      const isScanned = allLines.length === 0 && !cMapFailed;
      const hasTextLayer = !isScanned;
      let content = '';
      let paragraphs = [];
      if(!isScanned){
        content = this.groupPdfLinesToParagraphs(allLines);
        if(!content.trim()){
          Toast.show('PDF解析失败：未能提取有效文本');
          return;
        }
        paragraphs = this.splitPdfParagraphs(content);
      }
      const docName = file.name.replace(/\.pdf$/i,'');
      const useFs = FStore.supported();
      // IndexedDB 可用时只存元数据；不可用时回落旧方案（base64 塞 localStorage，容量受限）
      const doc = DB.addDoc({
        folderId: this.currentFolderId,
        name: docName,
        content,
        type: 'pdf',
        paragraphs,
        pageCount,
        // 扫描件标记：isScanned=无任何文本层；hasTextLayer=至少有一页可提取文本
        isScanned,
        hasTextLayer,
        // 逐页文本层情况（下标 0 对应第 1 页），供后续按页 OCR 与无文本层页提示使用
        pageTextLayer: pageFlagsForDoc, // 【v30】用兜底诊断修正后的逐页标记
        textPageCount,
        // 混合文档：部分页有文本层、部分页为扫描页
        isMixedPdf: !isScanned && textPageCount < pageCount,
        // OCR 状态占位：本次不接任何 OCR 引擎，仅登记状态，待后续版本按页回填
        ocr: {
          engine: null,
          status: (isScanned || textPageCount < pageCount) ? 'pending' : 'not-needed',
          donePages: [],
          pageResults: {}
        },
        pdfData: useFs ? undefined : this.arrayBufferToBase64(arrayBufferClone)
      });
      let pdfStoredOk = !useFs;
      if(useFs){
        try{
          await DB.putPdfBlob(doc, new Blob([arrayBufferClone], { type: 'application/pdf' }));
          DB.save();
          pdfStoredOk = true;
        }catch(err2){
          // 文本已落库，仅原版视图数据缺失：明确提示，不留静默失败
          console.warn('PDF 原版数据写入 IndexedDB 失败:', err2);
          Toast.show('PDF 文本已保存，原版视图数据未能保存（存储空间不足）');
        }
      }else{
        Toast.show('当前浏览器不支持 IndexedDB，PDF 原版数据改存本地存储，容量受限');
      }
      this.render();
      if(pdfStoredOk){
        if(isScanned){
          Toast.show(`扫描版PDF导入成功：${pageCount}页 · 无文本层，已标记待OCR（可在原版视图查看页面）`);
        }else if(textPageCount < pageCount){
          Toast.show(`PDF导入成功：${pageCount}页 · ${paragraphs.length}段 · 其中${pageCount - textPageCount}页无文本层`);
        }else{
          Toast.show(`PDF导入成功：${pageCount}页 · ${paragraphs.length}段`);
        }
      }
      // 【v29 第1条】导入即判定扫描件：无文本层页占比达阈值（默认 30%）即自动排入 OCR 队列并开始识别；
      // 纯文本层 PDF（missing=0）绝不触发任何 OCR。
      try{
        if(typeof OcrAuto !== 'undefined') OcrAuto.onDocImported(doc, { total: pageCount, missing: pageCount - textPageCount });
      }catch(e){ console.warn('自动 OCR 触发失败:', e); }
    }catch(err){
      console.error('PDF解析错误:', err);
      if(err && (err.name === 'QuotaExceededError' || err.message?.includes('quota') || err.message?.includes('exceeded') || err.message?.includes('存储空间不足'))){
        Toast.show('存储空间不足，请删除部分文档后再导入');
      }else{
        Toast.show('PDF解析失败: ' + (err.message || '未知错误'));
      }
    }
  },
  // ArrayBuffer转Base64（用于存储PDF原始数据）
  arrayBufferToBase64(buffer){
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const chunk = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, chunk);
    }
    return btoa(binary);
  },
  // Base64转ArrayBuffer（用于恢复PDF原始数据）
  base64ToArrayBuffer(base64){
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  },
  // 将PDF的逐行文本智能分组成段落（支持多列排版）
  groupPdfLinesToParagraphs(lines){
    if(lines.length === 0) return '';
    // 按页分组
    const byPage = {};
    for(const line of lines){
      if(!byPage[line.pageNum]) byPage[line.pageNum] = [];
      byPage[line.pageNum].push(line);
    }
    const pageNumbers = Object.keys(byPage).map(Number).sort((a,b)=>a-b);
    let result = [];
    let currentPara = [];
    for(const pageNum of pageNumbers){
      const pageLines = byPage[pageNum];
      const pageWidth = pageLines[0]?.pageWidth || 600;
      // 检测多列排版，返回按列分组的行（列从左到右）
      const columns = this.detectPdfColumns(pageLines, pageWidth);
      for(let ci = 0; ci < columns.length; ci++){
        // 列内按 y 从上到下排序
        const col = [...columns[ci]].sort((a,b)=> b.y - a.y);
        for(let li = 0; li < col.length; li++){
          const line = col[li];
          const nextLine = col[li + 1]; // 只与同列下一行比较
          currentPara.push(line.text);
          if(!nextLine){
            // 列末尾：强制断段（避免跨列合并）
            if(currentPara.length) result.push(currentPara.join(' '));
            currentPara = [];
            break;
          }
          // 同列内：用 y 间距 + 句子结束符判断段落边界
          const gap = line.y - nextLine.y;
          const avgY = (line.y + nextLine.y) / 2;
          const relativeGap = gap / Math.max(avgY, 100);
          const lineLen = line.text.length;
          const isEndOfSentence = /[.!?;:]$/.test(line.text.trim());
          const isHeaderLike = lineLen < 8 && !/[.!?]$/.test(line.text) && /^[A-Z]/.test(line.text);
          const significantGap = relativeGap > 0.06;
          if(significantGap && (isEndOfSentence || lineLen > 40 || isHeaderLike)){
            result.push(currentPara.join(' '));
            currentPara = [];
          }
        }
      }
    }
    return result.join('\n\n');
  },
  // 检测PDF页面的多列排版：基于x坐标占用直方图寻找垂直空白通道
  // 返回按列分组的行数组（每列内未排序，由调用方排序）
  detectPdfColumns(pageLines, pageWidth){
    if(pageLines.length === 0) return [pageLines];
    const resolution = 4; // 4px 一个桶
    const buckets = Math.ceil(pageWidth / resolution) + 2;
    const histogram = new Array(buckets).fill(0);
    for(const line of pageLines){
      const startB = Math.max(0, Math.floor((line.x || 0) / resolution));
      const endX = line.endX || (line.x + (line.width || 0));
      const endB = Math.min(buckets - 1, Math.floor(endX / resolution));
      for(let b = startB; b <= endB; b++) histogram[b]++;
    }
    // 找内容区域边界
    let firstNonZero = -1, lastNonZero = -1;
    for(let i = 0; i < buckets; i++){
      if(histogram[i] > 0){
        if(firstNonZero === -1) firstNonZero = i;
        lastNonZero = i;
      }
    }
    if(firstNonZero === -1) return [pageLines];
    // 在内容区域寻找垂直空白通道（至少占页面宽度 4%）
    // 使用相对阈值而非严格为0，以容忍页眉/页脚/跨栏标题穿越列分隔线
    const nonZeroValues = histogram.slice(firstNonZero, lastNonZero + 1).filter(v => v > 0);
    const avgOccupancy = nonZeroValues.reduce((s,v)=>s+v,0) / Math.max(1, nonZeroValues.length);
    const gapThreshold = Math.max(1, avgOccupancy * 0.15); // 低于平均占用15%视为空白
    const minGapBuckets = Math.max(2, Math.floor(buckets * 0.04));
    const gaps = [];
    let gapStart = -1;
    for(let i = firstNonZero; i <= lastNonZero + 1; i++){
      const isEmpty = i <= lastNonZero && histogram[i] <= gapThreshold;
      if(isEmpty){
        if(gapStart === -1) gapStart = i;
      }else{
        if(gapStart !== -1){
          const gapEnd = i - 1;
          if(gapEnd - gapStart + 1 >= minGapBuckets){
            gaps.push({
              start: gapStart * resolution,
              end: gapEnd * resolution,
              mid: (gapStart + gapEnd + 1) / 2 * resolution,
              width: (gapEnd - gapStart + 1) * resolution
            });
          }
          gapStart = -1;
        }
      }
    }
    if(gaps.length === 0) return [pageLines];
    // 过滤掉过窄的间隙（噪声），保留真正的列分隔
    // 列分隔间隙通常较宽，按宽度降序取前几个
    gaps.sort((a,b)=> b.width - a.width);
    // 最多取3个间隙（4列），足够覆盖绝大多数论文排版
    const cutPoints = gaps.slice(0, 3).map(g => g.mid).sort((a,b)=>a-b);
    const columns = [];
    for(let i = 0; i <= cutPoints.length; i++){
      const left = i === 0 ? -Infinity : cutPoints[i-1];
      const right = i === cutPoints.length ? Infinity : cutPoints[i];
      const col = pageLines.filter(l => (l.x || 0) >= left && (l.x || 0) < right);
      if(col.length > 0) columns.push(col);
    }
    return columns.length > 0 ? columns : [pageLines];
  },
  // PDF段落分割（带智能容错）
  splitPdfParagraphs(content){
    const paras = content.split(/\n\s*\n/).map(p=>p.trim()).filter(p=>p.length>0);
    if(paras.length <= 1){
      return content.split(/\n/).map(p=>p.trim()).filter(p=>p.length>0);
    }
    return paras;
  },
  saveDoc(name, content, type){
    const paragraphs = Parser.splitParagraphs(content);
    const doc = DB.addDoc({
      folderId: this.currentFolderId,
      name: name.replace(/\.(docx?|txt|pdf)$/i,''),
      content,
      type: type || 'txt',
      paragraphs
    });
    this.render();
    Toast.show('文档导入成功');
  },
  remove(id){
    const d = DB.getDoc(id);
    Modal.show('删除文档', `<p>确定删除「${HomeView.esc(d.name)}」吗？</p>`, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'删除', class:'btn btn-danger', action:()=>{
        DB.deleteDoc(id); Modal.hide(); this.render(); Toast.show('已删除');
      }}
    ]);
  },
};

