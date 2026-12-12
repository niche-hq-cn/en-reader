/* [split] 源 index.html:12139-12154 | Toast 提示 */
/* ========================================================
   Toast 提示
======================================================== */
const Toast = {
  timer:null,
  show(msg){
    const el = document.getElementById('toast');
    // 某些视图（如独立弹层）里可能没有 toast 节点，这里容错，避免抛错中断调用链
    if(!el){ console.warn('[Toast]', msg); return; }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this.timer);
    this.timer = setTimeout(()=>el.classList.remove('show'), 2500);
  }
};

