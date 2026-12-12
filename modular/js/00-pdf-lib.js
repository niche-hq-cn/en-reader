/* [split] 源 index.html:10-91 | PDF 打开配置统一入口 PdfLib（window.PdfLib） */
/* 【v30】PDF 打开配置统一入口——全站唯一允许调用 pdfjsLib.getDocument 的地方
   背景：pdf.js 3.11.174 在未配置 cMapUrl / standardFontDataUrl 时，Identity-H 等
   使用预定义 CMap 的 CID 字体因缺少映射表而翻译失败，page.getTextContent() 会逐页
   「静默返回 0 个 items」——文本层其实存在却读不到，下游据此把整本 PDF 误判成扫描件
   并触发全量 OCR。实测缺失配置时 118 页文档 117 页判空，补上配置后空页降为 0。
   约定：两处（导入解析 parsePdf / 原版视图 renderPdfOriginal）一律走 PdfLib.open(data)，
   禁止再直接调用 pdfjsLib.getDocument，避免配置再次漂移。 */
window.PdfLib = (function(){
  const VER = '3.11.174';
  const CDN_BASE = 'libs/';  // 桌面版本地化   // cdnjs 不含 cmaps / standard_fonts，只能走 unpkg
  const WORKER = 'libs/pdf.worker.min.js';  // 桌面版本地化

  function isHttp(){
    const p = String((window.location && window.location.protocol) || '').toLowerCase();
    return p === 'http:' || p === 'https:';
  }
  // http(s)（如本地服务 http://127.0.0.1:8790）优先取同源静态资源，保证离线可用；
  // file:// 直接打开页面时同源相对路径无效，回落 unpkg CDN。
  function assetBase(){
    return isHttp()
      ? { cMap: 'pdfjs/cmaps/', font: 'pdfjs/standard_fonts/' }
      : { cMap: CDN_BASE + '/cmaps/', font: CDN_BASE + '/standard_fonts/' };
  }
  function openOptions(data){
    const b = assetBase();
    return { data: data, cMapUrl: b.cMap, cMapPacked: true, standardFontDataUrl: b.font };
  }
  function open(data){
    if(typeof pdfjsLib === 'undefined') throw new Error('PDF 解析库未加载，请刷新页面重试');
    try{ pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER; }catch(e){}
    return pdfjsLib.getDocument(openOptions(data));
  }
  // 诊断：页面里是否存在「文本绘制指令」。存在即说明文本层在，只是字体/CMap 资源没加载上。
  async function hasShowTextLayer(page){
    if(!page || typeof page.getOperatorList !== 'function') return false;
    let showText = 44, showTextRenderingMode = 45;
    try{
      if(typeof pdfjsLib !== 'undefined' && pdfjsLib.OPS){
        if(typeof pdfjsLib.OPS.showText === 'number') showText = pdfjsLib.OPS.showText;
        if(typeof pdfjsLib.OPS.showTextRenderingMode === 'number') showTextRenderingMode = pdfjsLib.OPS.showTextRenderingMode;
      }
    }catch(e){}
    try{
      const ol = await page.getOperatorList();
      const fns = (ol && ol.fnArray) || [];
      for(let i = 0; i < fns.length; i++){
        if(fns[i] === showText || fns[i] === showTextRenderingMode) return true;
      }
    }catch(e){ console.warn('[v30] getOperatorList 文本指令诊断失败:', e); }
    return false;
  }
  // 逐页文本层审计（存量文档自愈入口使用）
  // 返回 { pageCount, pageTextLayer:[bool], textPageCount, cMapFailed }
  async function scanTextLayer(pdf, opt){
    opt = opt || {};
    const pc = pdf.numPages || 0;
    const flags = [];
    for(let i = 1; i <= pc; i++){
      let has = false;
      try{
        const page = await pdf.getPage(i);
        const tc = await page.getTextContent();
        const items = (tc && tc.items) || [];
        for(let k = 0; k < items.length; k++){
          const it = items[k];
          if(it && it.str && String(it.str).trim()){ has = true; break; }
        }
      }catch(e){ console.warn('[v30] 第 ' + i + ' 页文本层审计失败:', e); }
      flags.push(has);
      if(typeof opt.onProgress === 'function'){ try{ opt.onProgress(i, pc, has); }catch(e){} }
    }
    let textPageCount = flags.filter(Boolean).length;
    let cMapFailed = false;
    if(pc > 1 && textPageCount === 0){
      try{ cMapFailed = await hasShowTextLayer(await pdf.getPage(1)); }catch(e){}
    }
    return { pageCount: pc, pageTextLayer: flags, textPageCount: textPageCount, cMapFailed: cMapFailed };
  }
  return { VER: VER, WORKER: WORKER, isHttp: isHttp, assetBase: assetBase,
           openOptions: openOptions, open: open, hasShowTextLayer: hasShowTextLayer,
           scanTextLayer: scanTextLayer };
})();
