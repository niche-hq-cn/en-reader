/* [split] 源 index.html:2650-2719 | 首页视图 HomeView */
/* ========================================================
   首页视图 HomeView
======================================================== */
const HomeView = {
  render(){
    const folders = DB.getFolders();
    const grid = document.getElementById('folder-grid');
    const empty = document.getElementById('home-empty');

    if(folders.length===0){
      grid.innerHTML=''; empty.style.display='block'; return;
    }
    empty.style.display='none';
    grid.innerHTML = folders.map(f=>{
      const docs = DB.getDocs(f.id);
      const readingCount = docs.length;
      let folderIcon = '📁'; let metaText = `${readingCount} 篇文档`;
      const actionsHtml = `<div class="folder-actions">
          <button class="btn-icon" onclick="event.stopPropagation();HomeView.rename('${f.id}')" title="重命名">✏</button>
          <button class="btn-icon" onclick="event.stopPropagation();HomeView.remove('${f.id}')" title="删除">🗑</button>
        </div>`;
      return `<div class="folder-card" onclick="FolderView.open('${f.id}')">
        ${actionsHtml}
        <div class="folder-icon">${folderIcon}</div>
        <div class="folder-name">${this.esc(f.name)}</div>
        <div class="folder-meta">${metaText}</div>
      </div>`;
    }).join('');
  },
  newFolder(){
    Modal.show('新建文件夹', `
      <input type="text" class="modal-input" id="modal-folder-name" placeholder="文件夹名称" autofocus>
    `, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'创建', class:'btn btn-primary', action:()=>{
        const name = document.getElementById('modal-folder-name').value.trim();
        if(!name){ return; }
        DB.addFolder(name); Modal.hide(); this.render(); Toast.show('文件夹已创建');
      }}
    ]);
    setTimeout(()=>document.getElementById('modal-folder-name')?.focus(),100);
  },
  rename(id){
    const f = DB.getFolders().find(x=>x.id===id);
    Modal.show('重命名文件夹', `
      <input type="text" class="modal-input" id="modal-folder-name" value="${this.esc(f.name)}">
    `, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'保存', class:'btn btn-primary', action:()=>{
        const name = document.getElementById('modal-folder-name').value.trim();
        if(!name){ return; }
        DB.updateFolder(id, name); Modal.hide(); this.render();
      }}
    ]);
  },
  remove(id){
    const f = DB.getFolders().find(x=>x.id===id);
    if(!f){ Toast.show('文件夹不存在'); this.render(); return; }
    const docs = DB.getDocs(id);
    const warning = `<p style="color:var(--danger);font-size:13px;margin-top:8px;">文件夹内 ${docs.length} 篇文档将一并删除。</p>`;
    Modal.show('删除文件夹', `<p>确定删除文件夹「${this.esc(f.name)}」吗？</p>${warning}`, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'删除', class:'btn btn-danger', action:()=>{
        DB.deleteFolder(id); Modal.hide(); this.render(); Toast.show('已删除');
      }}
    ]);
  },
  esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
};

