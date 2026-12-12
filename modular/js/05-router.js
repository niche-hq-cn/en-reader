/* [split] 源 index.html:2628-2649 | 路由 Router */
/* ========================================================
   路由 Router
======================================================== */
const Router = {
  current:'home',
  context:{},
  go(view){
    // 离开阅读器（回文件夹/首页/切换文档）前先把当前阅读位置落盘，
    // 避免"退出后重进回到开头"（beforeunload 只在真正关页面时触发，切换视图不触发）
    if(this.current === 'reader' && view !== 'reader' && window.ReaderView){
      try{ ReaderView.flushProgressSave(); }catch(e){ console.warn('退出阅读器保存进度失败:', e); }
    }
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    document.getElementById('view-'+view).classList.add('active');
    this.current = view;
    if(view==='home') HomeView.render();
    if(view==='folder') FolderView.render();
    if(view==='reader') ReaderView.render();
    if(view==='review' && window.ReviewSystem) ReviewSystem.render();
  }
};

