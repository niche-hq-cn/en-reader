/* [split] 源 index.html:11514-11556 | 弹窗 Modal */
/* ========================================================
   弹窗 Modal
======================================================== */
const Modal = {
  show(title, html, buttons){
    const overlay = document.getElementById('modal-overlay');
    const box = document.getElementById('modal-box');
    let btnHtml = '';
    if(buttons && buttons.length){
      btnHtml = '<div class="modal-actions">'+buttons.map((b,i)=>`<button class="${b.class}" id="modal-btn-${i}">${b.text}</button>`).join('')+'</div>';
    }
    box.innerHTML = (title?`<h3>${title}</h3>`:'') + html + btnHtml;
    overlay.classList.add('active');
    // 绑定按钮
    if(buttons){
      buttons.forEach((b,i)=>{
        const el = document.getElementById('modal-btn-'+i);
        if(el) el.onclick = b.action;
      });
    }
    // 点击遮罩关闭
    overlay.onclick = (e)=>{ if(e.target===overlay) this.hide(); };
    // 输入框回车触发主按钮（最后一个按钮）
    if(buttons && buttons.length){
      box.querySelectorAll('input.modal-input, textarea.tm-edit').forEach(inp=>{
        inp.addEventListener('keydown', (e)=>{
          if(e.key==='Enter' && !e.shiftKey){
            e.preventDefault();
            const primaryBtn = document.getElementById('modal-btn-'+(buttons.length-1));
            if(primaryBtn) primaryBtn.click();
          }
        });
      });
    }
  },
  hide(){
    const overlay = document.getElementById('modal-overlay');
    overlay.classList.remove('active');
    document.getElementById('modal-box').classList.remove('modal-lg');
  }
};


