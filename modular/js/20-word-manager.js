/* [split] 源 index.html:10497-10996 | 单词管理 WordManager */
/* ========================================================
   单词管理 WordManager
   - 集中管理已收藏单词（生词本 DB.notes）：查看/排序/搜索/编辑/单删/批量删/清空
   - 导出可打印 HTML 释义表（A4 + @media print 分页/页码/表头重复）与 CSV
   - 与 DB 无缝衔接：删除后同步页面已收藏标记与生词篮状态，不影响选词收藏/悬浮释义
======================================================== */
const WordManager = {
  state: { search:'', sort:'time-desc', selected:new Set(), selectAll:false },
  // 从翻译文本提取词性前缀（n. v. vt. vi. adj. adv. 等），提取不到返回空
  POS_RE: /^\s*(?:(n|v|vt|vi|adj|adv|prep|pron|conj|num|art|aux|int|abbr|det|modal|pl)\.?)[\s·:：]*(.*)$/i,
  posOf(trans){
    if(!trans) return { pos:'', rest:'' };
    const m = String(trans).match(this.POS_RE);
    if(m) return { pos:(m[1].toLowerCase()==='v'?'v.':m[1].toLowerCase()+'.'), rest:m[2].trim() };
    return { pos:'', rest:String(trans).trim() };
  },
  // 词性解析：人工设置的 n.pos 优先（需求5 单词本可直接编辑词性），否则从释义前缀推断
  // 返回值 rest 始终为「不含词性前缀」的纯释义文本
  posOfNote(n){
    if(!n) return { pos:'', rest:'' };
    const manual = n.pos ? String(n.pos).trim() : '';
    const p = this.posOf(n.translation);
    if(manual) return { pos: manual, rest: p.pos ? p.rest : String(n.translation || '').trim() };
    return p;
  },
  // 时间口径统一走 DB.noteTime（正确处理 16 位 id 的时间段与无时间旧数据）
  noteTime(n){ return DB.noteTime(n); },
  docTitleOf(note){
    if(!note || !note.documentId) return '';
    const d = DB.getDoc(note.documentId);
    return d ? (d.title || d.name || '') : '';
  },
  fmtDate(ts){ if(!ts) return ''; const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; },
  escHtml(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },
  // 面板 HTML（可复用，子弹窗确认后恢复面板）
  panelHtml(){
    return `
      <div class="wm-panel" id="wm-panel">
        <div class="wm-toolbar">
          <input type="text" class="wm-search" id="wm-search" placeholder="搜索单词 / 释义 / 语境..." oninput="WordManager.onSearch(this.value)">
          <select class="wm-select" id="wm-sort" onchange="WordManager.onSort(this.value)">
            <option value="time-desc">按收藏时间 新→旧</option>
            <option value="time-asc">按收藏时间 旧→新</option>
            <option value="alpha-asc">按字母 A→Z</option>
            <option value="alpha-desc">按字母 Z→A</option>
          </select>
          <span class="wm-count" id="wm-count"></span>
          <button class="wm-btn" onclick="WordManager.exportHtml()">⬇ 导出HTML</button>
          <button class="wm-btn" onclick="WordManager.exportCsv()">⬇ 导出CSV</button>
          <button class="wm-btn" onclick="WordManager.printPreview()">🖨 打印释义表</button>
          <button class="wm-btn wm-btn-danger" onclick="WordManager.clearAll()">清空全部</button>
        </div>
        <div class="wm-toolbar" style="border-bottom:none;padding-bottom:0;">
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--text-2);cursor:pointer;">
            <input type="checkbox" class="wm-check" id="wm-check-all" onchange="WordManager.toggleAll(this.checked)"> 全选
          </label>
          <button class="wm-btn wm-btn-danger" id="wm-del-selected" onclick="WordManager.deleteSelected()">删除选中 (<span id="wm-sel-count">0</span>)</button>
          <span class="wm-count">仅删除生词本记录，不影响文档原文</span>
        </div>
        <div class="wm-table-wrap" id="wm-table-wrap">
          <table class="wm-table" id="wm-table">
            <thead>
              <tr>
                <th style="width:32px;"></th>
                <th style="width:52px;">序号</th>
                <th style="width:170px;">单词</th>
                <th style="width:64px;">词性</th>
                <th>中文释义</th>
                <th style="width:178px;">词根词缀</th>
                <th style="width:140px;">来源文档</th>
                <th style="width:52px;">例句</th>
                <th style="width:80px;">收藏时间</th>
                <th style="width:116px;">操作</th>
              </tr>
            </thead>
            <tbody id="wm-tbody"></tbody>
          </table>
          <div class="wm-empty" id="wm-empty" style="display:none;"></div>
        </div>
      </div>`;
  },
  // 单词本面板底部按钮：直达复习体系（按来源文件+录入时间分批复习）
  _panelButtons(box){
    return [
      {text:'🗂 复习体系', class:'btn', action:()=>{ box.classList.remove('modal-lg'); Modal.hide(); Router.go('review'); }},
      {text:'关闭', class:'btn', action:()=>{ box.classList.remove('modal-lg'); Modal.hide(); }}
    ];
  },
  // 打开管理面板
  open(){
    this.state.search=''; this.state.sort='time-desc'; this.state.selected=new Set(); this.state.selectAll=false;
    const box = document.getElementById('modal-box');
    box.classList.add('modal-lg');
    Modal.show('📖 单词管理', this.panelHtml(), this._panelButtons(box));
    this.render();
    setTimeout(()=>document.getElementById('wm-search')?.focus(), 100);
  },
  // 恢复面板（从面板内子弹窗返回时重建内容，保留筛选/排序/勾选状态）
  restorePanel(){
    const box = document.getElementById('modal-box');
    box.classList.add('modal-lg');
    Modal.show('📖 单词管理', this.panelHtml(), this._panelButtons(box));
    const s = document.getElementById('wm-sort'); if(s) s.value = this.state.sort;
    const q = document.getElementById('wm-search'); if(q) q.value = this.state.search;
    this.render();
  },
  getFiltered(){
    let notes = (DB.getAllNotes() || []).slice();
    const q = this.state.search.trim().toLowerCase();
    if(q){
      notes = notes.filter(n => (n.word||'').toLowerCase().includes(q) || (n.translation||'').toLowerCase().includes(q) || (n.context||'').toLowerCase().includes(q));
    }
    const s = this.state.sort;
    notes.sort((a,b)=>{
      if(s==='alpha-asc' || s==='alpha-desc'){
        const c = String(a.word||'').localeCompare(String(b.word||''), 'en');
        return s==='alpha-desc' ? -c : c;
      }
      const ta = this.noteTime(a), tb = this.noteTime(b);
      return s==='time-asc' ? ta-tb : tb-ta;
    });
    return notes;
  },
  render(){
    const notes = this.getFiltered();
    const tbody = document.getElementById('wm-tbody');
    const empty = document.getElementById('wm-empty');
    const table = document.getElementById('wm-table');
    const count = document.getElementById('wm-count');
    const total = (DB.getAllNotes() || []).length;
    if(!tbody) return;
    if(notes.length===0){
      table.style.display='none'; empty.style.display='block';
      empty.innerHTML = (total===0)
        ? '生词本为空<br>阅读时点击单词 → 查词 → 「收藏到生词本」，即可在此集中管理'
        : '没有匹配的单词，试试其他关键词';
      count.textContent = `共 ${total} 条，筛选结果 0 条`;
    }else{
      table.style.display=''; empty.style.display='none';
      tbody.innerHTML = notes.map((n, idx)=>{
        const p = this.posOfNote(n);
        const docTitle = this.docTitleOf(n);
        const isPhrase = (n.type==='phrase');
        const typeLabel = isPhrase ? '词组' : '单词';
        const checked = this.state.selected.has(n.id);
        const exCount = (n.examples && n.examples.length) || 0;
        const safeId = this.escHtml(n.id).replace(/'/g, "\\'");
        return `<tr class="${checked?'selected':''}">
          <td><input type="checkbox" class="wm-check" ${checked?'checked':''} onchange="WordManager.toggleOne('${safeId}', this.checked)"></td>
          <td>${idx+1}</td>
          <td><span class="wm-word">${this.escHtml(n.word||'')}</span> <span class="wm-type-tag ${isPhrase?'phrase':'word'}">${typeLabel}</span></td>
          <td>${p.pos?`<span class="wm-pos">${this.escHtml(p.pos)}</span>`:'<span class="wm-pos empty">—</span>'}</td>
          <td class="wm-trans">${p.rest?this.escHtml(p.rest):'<span style="color:var(--text-3);">(无释义)</span>'}</td>
          <td class="wm-roots-cell" title="${this.escHtml(n._rootsTitle||'')}">${this.rootsCell(n)}</td>
          <td class="wm-src">${docTitle?this.escHtml(docTitle):'—'}</td>
          <td>${exCount}</td>
          <td style="white-space:nowrap;font-size:12px;color:var(--text-3);">${this.fmtDate(this.noteTime(n))}</td>
          <td class="wm-row-actions">
            <button onclick="WordManager.editNote('${safeId}')">编辑</button>
            <button class="wm-del" onclick="WordManager.deleteOne('${safeId}')">删除</button>
          </td>
        </tr>`;
      }).join('');
      count.textContent = `共 ${total} 条，当前显示 ${notes.length} 条`;
    }
    this.updateSelUI();
  },
  onSearch(v){ this.state.search = v; this.render(); },
  onSort(v){ this.state.sort = v; this.render(); },
  toggleAll(checked){
    this.state.selectAll = checked;
    this.state.selected = checked ? new Set(this.getFiltered().map(n=>n.id)) : new Set();
    this.render();
  },
  toggleOne(id, checked){
    if(checked) this.state.selected.add(id); else this.state.selected.delete(id);
    this.render();
  },
  updateSelUI(){
    const selCount = this.state.selected.size;
    const selEl = document.getElementById('wm-sel-count');
    const delBtn = document.getElementById('wm-del-selected');
    const allEl = document.getElementById('wm-check-all');
    if(selEl) selEl.textContent = selCount;
    if(delBtn) delBtn.disabled = selCount===0;
    if(allEl) allEl.checked = this.state.selectAll;
  },
  // 删除后同步页面：刷新已收藏标记 + 生词篮状态（不影响原文与悬浮释义）
  syncViews(){
    if(window.ReaderView && ReaderView.refreshSavedMarks) ReaderView.refreshSavedMarks();
    if(window.BufferView && BufferView.items){
      let changed = false;
      BufferView.items.forEach(it=>{
        if(it.status==='saved' && !DB.findNote(it.text)){
          it.status = it.translation ? 'done' : 'pending';
          changed = true;
        }
      });
      if(changed && BufferView.render) BufferView.render();
    }
  },
  /* 【变更日志_17】词根库变更后的反向刷新：词根库为全局事实来源，
     库改了释义/性质后，生词本的词根列要立刻按新库显示（不重渲染时看到的是旧串） */
  onRootsChanged(){
    try{
      if(document.getElementById('wm-tbody')) this.render();
    }catch(e){ /* 视图不在前台时忽略 */ }
  },
  deleteOne(id){
    const n = (DB.getAllNotes()||[]).find(x=>x.id===id);
    if(!n){ Toast.show('记录不存在'); return; }
    Modal.show('删除单词', `<p>确定删除「<b>${this.escHtml(n.word)}</b>」的收藏记录吗？</p><p style="color:var(--text-3);font-size:13px;margin-top:8px;">仅删除生词本记录，不影响文档原文与悬浮释义触发。</p>`, [
      {text:'取消', class:'btn', action:()=>{ Modal.hide(); this.restorePanel(); }},
      {text:'删除', class:'btn btn-danger', action:()=>{
        DB.deleteNote(id);
        this.state.selected.delete(id);
        Modal.hide(); this.restorePanel();
        this.syncViews();
        Toast.show('已删除');
      }}
    ]);
  },
  deleteSelected(){
    const ids = Array.from(this.state.selected);
    if(ids.length===0) return;
    Modal.show('批量删除', `<p>确定删除选中的 <b>${ids.length}</b> 条单词记录吗？</p><p style="color:var(--text-3);font-size:13px;margin-top:8px;">仅删除生词本记录，不影响文档原文。</p>`, [
      {text:'取消', class:'btn', action:()=>{ Modal.hide(); this.restorePanel(); }},
      {text:'删除', class:'btn btn-danger', action:()=>{
        ids.forEach(id=>DB.deleteNote(id));
        this.state.selected = new Set(); this.state.selectAll=false;
        Modal.hide(); this.restorePanel();
        this.syncViews();
        Toast.show(`已删除 ${ids.length} 条记录`);
      }}
    ]);
  },
  clearAll(){
    const total = (DB.getAllNotes() || []).length;
    if(total===0){ Toast.show('生词本为空'); return; }
    Modal.show('清空生词本', `<p>确定清空全部 <b>${total}</b> 条生词记录吗？</p><p style="color:var(--danger);font-size:13px;margin-top:8px;">此操作不可恢复，仅影响生词本，不影响文档原文。</p>`, [
      {text:'取消', class:'btn', action:()=>{ Modal.hide(); this.restorePanel(); }},
      {text:'清空全部', class:'btn btn-danger', action:()=>{
        DB.data.notes = [];
        DB.save();
        this.state.selected = new Set(); this.state.selectAll=false;
        Modal.hide(); this.restorePanel();
        this.syncViews();
        Toast.show('已清空生词本');
      }}
    ]);
  },
  // 编辑词条（需求5）：拼写 / 词性 / 释义 / 词根词缀 全部可改，保存后同步复习体系与导出
  editNote(id){
    const n = (DB.getAllNotes()||[]).find(x=>x.id===id);
    if(!n) return;
    const p = this.posOfNote(n);
    const posChips = ['n.','v.','vt.','vi.','adj.','adv.','prep.','conj.','pron.','num.','abbr.','phr.'];
    const chipHtml = posChips.map(v=>`<button type="button" class="wm-pos-chip" onclick="WordManager.pickPos('${v}')">${v}</button>`).join('');
    const rootBlock = (window.RootEdit)
      ? RootEdit.blockHtml(RootEdit.rowsFromNote(n), { id:'wm-edit-roots', tip:'形态写 -ium、pre- 自动识别后缀与前缀；全部留空并保存 = 恢复自动识别' })
      : `<div style="font-size:12px;color:var(--text-3);">词根编辑器未加载，请在复习体系中编辑</div>`;
    Modal.show('编辑词条', `
      <div style="font-size:15px;font-weight:600;color:var(--primary);margin-bottom:12px;word-break:break-word;">${this.escHtml(n.word)}</div>
      <div class="wm-edit-field">
        <label>单词拼写</label>
        <input type="text" class="modal-input" id="wm-edit-word" value="${this.escHtml(n.word||'')}">
      </div>
      <div class="wm-edit-field">
        <label>词性 <span class="wm-edit-hint">可点下方按钮快速填入，也可自定义（如「n. 复数」）</span></label>
        <input type="text" class="modal-input" id="wm-edit-pos" value="${this.escHtml(p.pos||'')}" placeholder="如 n. / v. / adj.">
        <div class="wm-pos-chips">${chipHtml}</div>
      </div>
      <div class="wm-edit-field">
        <label>中文释义 <span class="wm-edit-hint">此处只填释义本身，词性由上一栏单独保存</span></label>
        <textarea class="modal-input" id="wm-edit-trans" rows="3" style="resize:vertical;">${this.escHtml(p.rest||'')}</textarea>
      </div>
      <div class="wm-edit-field">
        <label>词根词缀 <span class="wm-edit-hint">一行一个片段：形态 / 变体 / 释义 / 性质；保存后同步进词根词缀库，对全站词汇生效</span></label>
        ${rootBlock}
      </div>
      <div style="font-size:12px;color:var(--text-3);margin:8px 0 4px;">语境：${this.escHtml(n.context||'(无)')}</div>
    `, [
      {text:'取消', class:'btn', action:()=>{ Modal.hide(); this.restorePanel(); }},
      {text:'保存', class:'btn btn-primary', action:()=>{
        const w = (document.getElementById('wm-edit-word')?.value || '').trim();
        const pos = (document.getElementById('wm-edit-pos')?.value || '').trim();
        const rest = (document.getElementById('wm-edit-trans')?.value || '').trim();
        if(!w){ Toast.show('单词拼写不能为空'); return; }
        // 词性 + 释义合并写入 translation，保证旧逻辑（前缀解析）与导出格式统一
        const trans = rest ? (pos ? pos + ' ' + rest : rest) : '';
        let ov = [];
        if(window.RootEdit && document.getElementById('wm-edit-roots')){
          ov = RootEdit.read('wm-edit-roots');
        }
        const cur = (DB.getAllNotes()||[]).find(x=>x.id===id);
        if(!cur){ Toast.show('记录不存在'); return; }
        if(w !== cur.word){
          const r = DB.renameNote(id, w);
          if(!r || r.ok === false){ Toast.show((r && r.msg) || '单词重名，保存失败'); return; }
        }
        DB.setNoteFields(id, { translation: trans, pos: pos, rootsOverride: ov });
        // 变更日志_17：生词本编辑的词根词缀同步进全局词根库，词根词缀库管理界面可见且对全站解析生效
        let sync = null;
        if(ov.length && window.RootLexicon && RootLexicon.syncFromRows){
          try{ sync = RootLexicon.syncFromRows(ov); }catch(e){ console.warn('[WordManager] 词根同步失败', e); }
        }
        DB.saveSoon();
        Modal.hide(); this.restorePanel();
        const parts = [];
        if(sync && sync.added) parts.push('新增 ' + sync.added);
        if(sync && sync.updated) parts.push('修订 ' + sync.updated);
        Toast.show('已保存' + (parts.length ? ('，词根库已同步（' + parts.join(' / ') + '）') : ''));
      }}
    ]);
    setTimeout(()=>document.getElementById('wm-edit-word')?.focus(),100);
  },
  // 词性快捷按钮：点选即填入输入框
  pickPos(v){
    const el = document.getElementById('wm-edit-pos');
    if(!el) return;
    el.value = (el.value.trim() === v) ? '' : v;
    el.focus();
  },
  // ===== 导出 / 打印 =====
  currentNotesForExport(){ return this.getFiltered(); },
  // 生词本行的词根词缀展示：myo(肌)+card(心)+-ium(组织)
  rootsSummary(word, hint){
    if(!window.RootLexicon) return '';
    try{ return RootLexicon.summaryOf(word, hint) || ''; }catch(e){ return ''; }
  },
  rootsCell(n){
    // 复习体系里人工修订过的词根词缀优先（rootsOverride），否则走自动识别
    const ov = (n && Array.isArray(n.rootsOverride) && n.rootsOverride.length)
      ? DB.rootsOvText(n.rootsOverride) : '';
    const s = ov || this.rootsSummary(n.word, n.translation);
    n._rootsTitle = ov ? '人工修订：' + s : s;
    if(!s) return '<span style="color:var(--text-3);">—</span>';
    return `<span class="wm-roots" style="font-size:12px;color:${ov ? '#0f766e' : '#4f6df5'};">${this.escHtml(s)}</span>`;
  },
  buildRows(){
    // 词根列同样尊重人工修订
    const rootsOf = (n)=>{
      if(n && Array.isArray(n.rootsOverride) && n.rootsOverride.length){
        return DB.rootsOvText(n.rootsOverride);
      }
      return this.rootsSummary(n.word, n.translation);
    };
    return this.currentNotesForExport().map((n, idx)=>{
      const p = this.posOfNote(n);
      const docTitle = this.docTitleOf(n);
      const exs = (n.examples || []).map(e=>e && e.sentence).filter(Boolean);
      return {
        idx: idx+1, word: n.word||'', pos: p.pos, trans: p.rest || n.translation || '',
        doc: docTitle, type: (n.type==='phrase'?'词组':'单词'), examples: exs,
        roots: rootsOf(n),
        date: this.fmtDate(this.noteTime(n))
      };
    });
  },
  buildExportHtml(opts){
    const o = Object.assign({ includeSource:true, includeExamples:false, landscape:false, includePhrase:true, includeRoots:true }, opts || {});
    let rows = this.buildRows();
    if(!o.includePhrase) rows = rows.filter(r=>r.type!=='词组');
    let ths = '<th style="width:42px;">序号</th><th>单词</th><th style="width:50px;">词性</th><th>中文释义</th>';
    if(o.includeRoots) ths += '<th style="width:150px;">词根词缀</th>';
    if(o.includeSource) ths += '<th style="width:110px;">来源文档</th>';
    if(o.includeExamples) ths += '<th>例句</th>';
    const trs = rows.map(r=>{
      let tds = `<td style="text-align:center;">${r.idx}</td><td class="w">${this.escHtml(r.word)}</td><td class="pos">${r.pos?this.escHtml(r.pos):'—'}</td><td>${this.escHtml(r.trans)}</td>`;
      if(o.includeRoots) tds += `<td class="roots">${r.roots?this.escHtml(r.roots):'—'}</td>`;
      if(o.includeSource) tds += `<td class="src">${this.escHtml(r.doc)||'—'}</td>`;
      if(o.includeExamples) tds += `<td class="ex">${r.examples.length?this.escHtml(r.examples.join(' / ')):'—'}</td>`;
      return `<tr>${tds}</tr>`;
    }).join('');
    const css = `
      @page { size: A4 ${o.landscape?'landscape':'portrait'}; margin: 14mm 10mm 16mm; }
      *{box-sizing:border-box;}
      body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#222;margin:0;padding:0;line-height:1.5;}
      .doc-head{text-align:center;margin-bottom:12px;}
      .doc-head h1{font-size:18px;margin:0 0 4px;}
      .doc-head p{font-size:11px;color:#555;margin:0;}
      table{width:100%;border-collapse:collapse;font-size:11px;}
      th{background:#f0f2f5;font-weight:600;text-align:left;}
      th,td{border:1px solid #888;padding:4px 6px;vertical-align:top;}
      thead{display:table-header-group;}
      tr{page-break-inside:avoid;}
      .w{font-weight:600;color:#1a3f8f;white-space:nowrap;}
      .pos{text-align:center;white-space:nowrap;color:#555;}
      .src{color:#555;font-size:10px;}
      .roots{color:#1a3f8f;font-size:10px;}
      .ex{color:#333;}
      .no-print{text-align:center;padding:14px 0 8px;}
      .no-print .btn{display:inline-block;padding:8px 18px;border:1px solid #4f6df5;border-radius:6px;background:#4f6df5;color:#fff;font-size:13px;text-decoration:none;}
      .print-footer{display:none;}
      @media print {
        .no-print{display:none;}
        .print-footer{display:block;position:fixed;bottom:0;left:0;right:0;text-align:center;font-size:9px;color:#666;}
        .print-footer::after{content:" — " counter(page) " —";}
      }`;
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>生词本释义表</title>
<style>${css}</style>
</head>
<body>
  <div class="no-print"><a class="btn" href="javascript:window.print()">🖨 打印 / 另存为 PDF</a></div>
  <div class="doc-head">
    <h1>生词本释义表</h1>
    <p>共 ${rows.length} 条 · 生成于 ${new Date().toLocaleString('zh-CN')}</p>
  </div>
  <table>
    <thead><tr>${ths}</tr></thead>
    <tbody>${trs}</tbody>
  </table>
  <div class="print-footer"></div>
</body>
</html>`;
  },
  download(filename, content, mime){
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(()=>{ document.body.removeChild(a); URL.revokeObjectURL(url); }, 300);
  },
  today(){
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
  },
  exportHtml(){
    this.showExportOptions((opts)=>{
      const html = this.buildExportHtml(opts);
      const fn = `生词本释义表_${this.today()}.html`;
      this.download(fn, html, 'text/html;charset=utf-8');
      Toast.show(`已导出 ${fn}`);
    });
  },
  exportCsv(){
    const rows = this.buildRows();
    if(rows.length===0){ Toast.show('没有可导出的单词'); return; }
    const esc = v => '"' + String(v==null?'':v).replace(/"/g,'""').replace(/\r?\n/g,' ') + '"';
    const lines = ['序号,单词,词性,中文释义,词根词缀,来源文档,类型,例句'];
    rows.forEach(r=>{
      lines.push([r.idx, esc(r.word), esc(r.pos), esc(r.trans), esc(r.roots), esc(r.doc), r.type, esc(r.examples.join(' / '))].join(','));
    });
    const fn = `生词本释义表_${this.today()}.csv`;
    this.download(fn, '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    Toast.show(`已导出 ${fn}（${rows.length} 条）`);
  },
  printPreview(){
    this.showExportOptions((opts)=>{
      const html = this.buildExportHtml(opts);
      const w = window.open('', '_blank');
      if(!w){ Toast.show('浏览器拦截了新窗口，请允许弹窗后重试'); return; }
      w.document.open();
      w.document.write(html);
      w.document.close();
      w.onload = ()=>{ setTimeout(()=>{ w.focus(); w.print(); }, 300); };
    });
  },
  // 导出/打印选项：包含来源/例句/词组/纸张方向；完成后恢复管理面板
  showExportOptions(cb){
    const n = this.currentNotesForExport().length;
    Modal.show('导出 / 打印释义表', `
      <p style="font-size:13px;color:var(--text-2);margin-bottom:14px;">将导出当前筛选结果（${n} 条）。默认不包含例句，打印更紧凑。</p>
      <label style="display:flex;align-items:center;gap:8px;font-size:14px;margin-bottom:10px;cursor:pointer;">
        <input type="checkbox" id="wm-opt-source" checked> 包含来源文档列
      </label>
      <label style="display:flex;align-items:center;gap:8px;font-size:14px;margin-bottom:10px;cursor:pointer;">
        <input type="checkbox" id="wm-opt-examples"> 包含例句列
      </label>
      <label style="display:flex;align-items:center;gap:8px;font-size:14px;margin-bottom:10px;cursor:pointer;">
        <input type="checkbox" id="wm-opt-roots" checked> 包含词根词缀列
      </label>
      <label style="display:flex;align-items:center;gap:8px;font-size:14px;margin-bottom:10px;cursor:pointer;">
        <input type="checkbox" id="wm-opt-phrase" checked> 包含词组条目
      </label>
      <label style="display:flex;align-items:center;gap:8px;font-size:14px;margin-bottom:4px;cursor:pointer;">
        <input type="checkbox" id="wm-opt-landscape"> A4 横向
      </label>
    `, [
      {text:'取消', class:'btn', action:()=>{ Modal.hide(); this.restorePanel(); }},
      {text:'确定', class:'btn btn-primary', action:()=>{
        const opts = {
          includeSource: document.getElementById('wm-opt-source').checked,
          includeExamples: document.getElementById('wm-opt-examples').checked,
          includePhrase: document.getElementById('wm-opt-phrase').checked,
          includeRoots: document.getElementById('wm-opt-roots').checked,
          landscape: document.getElementById('wm-opt-landscape').checked
        };
        Modal.hide(); this.restorePanel();
        cb(opts);
      }}
    ]);
  }
};

