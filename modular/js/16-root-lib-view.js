/* [split] 源 index.html:5878-6198 | 词根词缀库管理界面 RootLibView */
/* ========================================================
   词根词缀库管理界面 RootLibView（需求2：显性可视、可查看可编辑的学习词根词缀库）
   - 显性入口：首页顶栏「🌱 词根词缀库」/ 阅读工具栏「🌱 词根库」/ 点词卡片「管理」
   - 能力：搜索、按类型（词根/前缀/后缀）与来源（内置/自建）筛选、列表查看、
           新增 / 编辑 / 删除、恢复默认、导入 / 导出
   - 写操作统一走 RootLexicon.add / update / remove：
     落库（DB.saveRootsSoon 防抖 + 快照回滚）→ 立即重建索引 → notify 广播
     复习体系 / 生词本 / 当前点词卡片同步重渲染，做到「改完即时生效」
======================================================== */
// 局部转义：RootLibView 的 HTML 拼接统一走这里（顶层 esc 仅存在于其它方法作用域内）
const rlEsc = (s) => (window.HomeView && HomeView.esc) ? HomeView.esc(s) : String(s == null ? '' : s);

const RootLibView = {
  state: { search:'', type:'all', scope:'all' },
  TYPE_LABEL: { root:'词根', prefix:'前缀', suffix:'后缀' },
  TYPE_ORDER: { prefix:0, root:1, suffix:2 },

  // opts.returnWord：从点词卡片「⚙ 管理」进入时记录该词，关闭后自动回到原单词卡片
  open(opts){
    const o = opts || {};
    if(o.returnWord !== undefined) this._returnWord = String(o.returnWord || '');
    // v32：打开面板前做一次库完整性自检 —— 缺失的内置词条就地补齐并重建索引，
    // 避免旧版/异常数据导致「面板只显示前若干条、检索也搜不到其余条目」
    try{
      if(window.RootLexicon){
        const fixed = RootLexicon.ensureBuiltin() || 0;
        if(fixed){
          try{ RootLexicon.rebuild(); }catch(e){ console.warn('[RootLibView] 补齐后重建索引失败:', e); }
          if(window.Toast) Toast.show('词根库已自动补齐 ' + fixed + ' 条内置词条');
        }
      }
    }catch(e){ console.warn('[RootLibView] 库完整性自检失败:', e); }
    const box = document.getElementById('modal-box');
    if(box) box.classList.add('modal-lg','modal-rootlib');
    Modal.show('🌱 词根词缀库', this.panelHtml(), [
      { text:'关闭', class:'btn', action:()=>{ this.close(); }}
    ]);
    this.render();
    setTimeout(()=>{ const el = document.getElementById('rl-search'); if(el) el.focus(); }, 100);
  },
  // 关闭管理界面：清理弹窗尺寸类；若由点词卡片进入，则回到该词卡片（改完即时看到解析结果）
  close(){
    const b = document.getElementById('modal-box');
    if(b) b.classList.remove('modal-lg','modal-rootlib');
    const w = this._returnWord || '';
    this._returnWord = '';
    Modal.hide();
    if(w && window.ReaderView && typeof ReaderView.showTranslation === 'function'){
      try{ ReaderView.showTranslation(w); }catch(e){ console.warn('[RootLibView] 返回单词卡片失败:', e); }
    }
  },
  // 从子弹窗返回时重建面板，保留搜索/筛选状态与返回词
  reopen(){ this.open({ returnWord: this._returnWord || '' }); },

  all(){ try{ return (DB.getRoots() || []).slice(); }catch(e){ return []; } },

  getFiltered(){
    const st = this.state;
    let list = this.all();
    if(st.scope === 'builtin') list = list.filter(e => !!e.builtin);
    else if(st.scope === 'user') list = list.filter(e => !e.builtin);
    if(st.type !== 'all') list = list.filter(e => (e.type || 'root') === st.type);
    const q = String(st.search || '').trim().toLowerCase();
    if(q){
      list = list.filter(e =>
        String(e.root || '').toLowerCase().indexOf(q) >= 0
        || (e.variants || []).join(',').toLowerCase().indexOf(q) >= 0
        || String(e.meaning || '').toLowerCase().indexOf(q) >= 0);
    }
    const ord = this.TYPE_ORDER;
    return list.sort((a, b)=>{
      const ra = ord[a.type || 'root'], rb = ord[b.type || 'root'];
      const va = ra === undefined ? 9 : ra, vb = rb === undefined ? 9 : rb;
      if(va !== vb) return va - vb;
      return String(a.root || '').localeCompare(String(b.root || ''), 'en');
    });
  },

  panelHtml(){
    const total = this.all().length;
    const builtin = this.all().filter(e=>e.builtin).length;
    return `
    <div class="rl-wrap">
      <div class="rl-intro">
        词根词缀库共 <b>${total}</b> 条（内置 ${builtin} 条 / 自建 ${total - builtin} 条）。
        解析点词、复习体系、生词本与导出共用同一套库，<b>修改后立即生效</b>；内置条目可改释义与类型，但不可删除。
      </div>
      <div class="rl-toolbar">
        <input type="text" class="rl-search" id="rl-search" placeholder="搜索 形态 / 变体 / 释义" oninput="RootLibView.onSearch(this.value)">
        <select class="rl-sel" id="rl-type" onchange="RootLibView.onType(this.value)">
          <option value="all">全部类型</option>
          <option value="root">词根</option>
          <option value="prefix">前缀</option>
          <option value="suffix">后缀</option>
        </select>
        <select class="rl-sel" id="rl-scope" onchange="RootLibView.onScope(this.value)">
          <option value="all">全部来源</option>
          <option value="builtin">仅内置</option>
          <option value="user">仅自建</option>
        </select>
        <div style="flex:1;"></div>
        <button class="btn btn-primary" onclick="RootLibView.editRow(null)">＋ 新增词根</button>
        <button class="btn" onclick="RootLibView.restoreDefaults()" title="把内置词条恢复为系统初始值（自建条目保留）">↺ 恢复默认</button>
        <button class="btn" onclick="RootLibView.exportJson()" title="导出为 JSON 文件">⬇ 导出</button>
        <button class="btn" onclick="RootLibView.triggerImport()" title="从 JSON 文件导入（同形态自动合并）">⬆ 导入</button>
        <input type="file" id="rl-file" accept=".json,application/json" style="display:none" onchange="RootLibView.importFile(this)">
      </div>
      <div class="rl-stat" id="rl-stat"></div>
      <div class="rl-table-wrap">
        <table class="rl-table">
          <thead><tr>
            <th style="width:52px;">序号</th>
            <th style="width:130px;">形态</th>
            <th style="width:180px;">变体</th>
            <th>释义</th>
            <th style="width:86px;">类型</th>
            <th style="width:78px;">来源</th>
            <th style="width:120px;">操作</th>
          </tr></thead>
          <tbody id="rl-tbody"></tbody>
        </table>
        <div class="rl-empty" id="rl-empty" style="display:none;"></div>
      </div>
      <div class="rl-foot" id="rl-foot"></div>
    </div>`;
  },

  render(){
    const tbody = document.getElementById('rl-tbody');
    if(!tbody) return;
    const list = this.getFiltered();
    const total = this.all().length;
    const stat = document.getElementById('rl-stat');
    const empty = document.getElementById('rl-empty');
    const foot = document.getElementById('rl-foot');
    if(stat) stat.textContent = `共 ${total} 条，当前显示 ${list.length} 条`;
    // v32：底部固定说明「列表是完整结果、可滚动」——避免把一屏（约 31 行）误认为全部内容
    if(foot){
      foot.innerHTML = total
        ? (list.length === total
            ? `以上为全部 <b>${total}</b> 条词条（列表可上下滚动查看），无分页、无截断。`
            : `筛选后 <b>${list.length}</b> 条 / 全库 <b>${total}</b> 条（列表可上下滚动查看），清空搜索与筛选即恢复全部。`)
        : '词根词缀库为空。';
    }
    if(!list.length){
      tbody.innerHTML = '';
      if(empty){
        empty.style.display = 'block';
        empty.textContent = total
          ? '没有匹配的词条，换个关键词或筛选条件试试'
          : '词根词缀库为空，点击「＋ 新增词根」或「↺ 恢复默认」开始建立';
      }
      return;
    }
    if(empty) empty.style.display = 'none';
    tbody.innerHTML = list.map((e, i)=>{
      const safeId = String(e.id).replace(/\\/g,'\\\\').replace(/'/g, "\\'");
      const type = e.type || 'root';
      const vars = (e.variants || []).filter(v => v && RootLexicon.strip(v) !== RootLexicon.strip(e.root));
      return `<tr>
        <td style="color:var(--text-3);">${i + 1}</td>
        <td><span class="rl-form">${rlEsc(e.root || '')}</span></td>
        <td class="rl-vars">${vars.length ? vars.map(v=>rlEsc(v)).join('、') : '<span style="color:var(--text-3);">—</span>'}</td>
        <td>${rlEsc(e.meaning || '')}</td>
        <td><span class="rl-type ${rlEsc(type)}">${rlEsc(this.TYPE_LABEL[type] || type)}</span></td>
        <td>${e.builtin ? '<span class="rl-src builtin">内置</span>' : '<span class="rl-src user">自建</span>'}</td>
        <td class="rl-actions">
          <button onclick="RootLibView.editRow('${safeId}')">编辑</button>
          ${e.builtin
            ? '<button class="rl-del" disabled title="内置条目不可删除，可改释义/类型">删除</button>'
            : `<button class="rl-del" onclick="RootLibView.deleteRow('${safeId}')">删除</button>`}
        </td>
      </tr>`;
    }).join('');
  },

  // 搜索 / 筛选变化后回到列表顶部，避免用户停留在上一次的滚动位置看不到结果（v32）
  resetScroll(){ const w = document.querySelector('.rl-table-wrap'); if(w) w.scrollTop = 0; },
  onSearch(v){ this.state.search = v || ''; this.render(); this.resetScroll(); },
  onType(v){ this.state.type = v || 'all'; this.render(); this.resetScroll(); },
  onScope(v){ this.state.scope = v || 'all'; this.render(); this.resetScroll(); },

  // 新增 / 编辑表单（id 为空视为新增）
  editRow(id){
    const e = id ? this.all().find(x => x.id === id) : null;
    if(id && !e){ Toast.show('词条不存在'); return; }
    const val = (k, d)=>{ const v = e ? e[k] : d; return v == null ? '' : String(v); };
    const vars = e ? (e.variants || []).filter(v => RootLexicon.strip(v) !== RootLexicon.strip(e.root)).join(', ') : '';
    const type = (e && e.type) ? e.type : 'root';
    const html = `
      <div class="rl-form-wrap">
        <div class="rl-frow"><label>形态</label>
          <input id="rl-f-root" value="${rlEsc(val('root'))}" placeholder="如 myo / -card- / -ium（连字符自动忽略）">
        </div>
        <div class="rl-frow"><label>变体</label>
          <input id="rl-f-vars" value="${rlEsc(vars)}" placeholder="同义拼写，多个用逗号分隔，如 my, mys">
        </div>
        <div class="rl-frow"><label>释义</label>
          <input id="rl-f-mean" value="${rlEsc(val('meaning'))}" placeholder="如 肌 / 心 / 组织">
        </div>
        <div class="rl-frow"><label>类型</label>
          <select id="rl-f-type">
            <option value="root"${type==='root'?' selected':''}>词根（词中或任意位置）</option>
            <option value="prefix"${type==='prefix'?' selected':''}>前缀（词首）</option>
            <option value="suffix"${type==='suffix'?' selected':''}>后缀（词尾）</option>
          </select>
        </div>
        <div class="rl-ftip">保存后立即重建索引，点词解析、复习体系、生词本同步按新库显示。</div>
      </div>`;
    Modal.show(e ? '编辑词根词缀' : '新增词根词缀', html, [
      { text:'取消', class:'btn', action:()=>{ Modal.hide(); this.reopen(); }},
      { text:'保存', class:'btn btn-primary', action:()=>{ this.saveForm(id); }}
    ]);
    setTimeout(()=>{ const el = document.getElementById('rl-f-root'); if(el){ el.focus(); el.select(); } }, 100);
  },

  saveForm(id){
    const g = k => { const el = document.getElementById(k); return el ? String(el.value || '').trim() : ''; };
    const root = g('rl-f-root');
    const varsRaw = g('rl-f-vars');
    const meaning = g('rl-f-mean');
    const type = g('rl-f-type') || 'root';
    if(!RootLexicon.strip(root)){ Toast.show('请填写词根/词缀形态（英文字母）'); return; }
    if(RootLexicon.strip(root).length < 2){ Toast.show('形态至少需要 2 个英文字母'); return; }
    const variants = varsRaw ? varsRaw.split(/[,，;；\s]+/).filter(Boolean) : [];
    let res;
    if(id){
      res = RootLexicon.update(id, { root: root, variants: variants, meaning: meaning, type: type });
    }else{
      res = RootLexicon.add({ root: root, variants: variants, meaning: meaning, type: type });
    }
    if(!res || !res.ok){ Toast.show((res && res.msg) || '保存失败'); return; }
    Modal.hide();
    this.reopen();
    Toast.show(id ? '已更新，解析立即生效' : (res.msg || '已新增，解析立即生效'));
  },

  deleteRow(id){
    const e = this.all().find(x => x.id === id);
    if(!e){ Toast.show('词条不存在'); return; }
    Modal.show('删除词根词缀', `<p>确定删除「<b>${rlEsc(e.root || '')}</b>（${rlEsc(e.meaning || '')}）」吗？</p>
      <p style="color:var(--text-3);font-size:13px;margin-top:8px;">删除后该形态不再参与自动解析；已收藏单词里人工修订过的词根（rootsOverride）不受影响。</p>`, [
      { text:'取消', class:'btn', action:()=>{ Modal.hide(); this.reopen(); }},
      { text:'删除', class:'btn btn-danger', action:()=>{
          const res = RootLexicon.remove(id);
          Modal.hide();
          this.reopen();
          Toast.show(res && res.ok ? '已删除，解析立即生效' : ((res && res.msg) || '删除失败'));
      }}
    ]);
  },

  // 恢复默认：内置词条回滚为 ROOT_BUILTIN 初始值并补齐缺失内置条目；自建条目保留
  restoreDefaults(){
    const builtinCount = this.all().filter(e=>e.builtin).length;
    Modal.show('恢复默认词根库', `<p>将把 <b>${builtinCount}</b> 条内置词根词缀恢复为系统初始值，并补齐被改动的内置条目。</p>
      <p style="color:var(--text-3);font-size:13px;margin-top:8px;">你自建的 ${this.all().length - builtinCount} 条词条会原样保留，不会被删除。</p>`, [
      { text:'取消', class:'btn', action:()=>{ Modal.hide(); this.reopen(); }},
      { text:'恢复默认', class:'btn btn-primary', action:()=>{
          const info = RootLexicon.restoreBuiltin();
          Modal.hide();
          this.reopen();
          Toast.show(info && info.ok ? ('已恢复内置词条：重置 ' + info.reset + ' 条，补回 ' + info.added + ' 条') : ((info && info.msg) || '恢复失败'));
      }}
    ]);
  },

  exportJson(){
    try{
      const data = this.all().map(e=>({
        root: e.root,
        variants: (e.variants || []).slice(),
        meaning: e.meaning || '',
        type: e.type || 'root',
        builtin: !!e.builtin
      }));
      const payload = { app:'英语学习阅读器', kind:'root-lexicon', version:1, exportedAt:new Date().toISOString(), count:data.length, entries:data };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type:'application/json;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '词根词缀库_' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      Toast.show('已导出 ' + data.length + ' 条词根词缀');
    }catch(e){ Toast.show('导出失败：' + (e.message || e)); }
  },

  triggerImport(){ const f = document.getElementById('rl-file'); if(f) f.click(); },

  importFile(input){
    const file = input && input.files && input.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = ()=>{
      let payload;
      try{ payload = JSON.parse(String(reader.result || '')); }
      catch(e){ Toast.show('JSON 解析失败，请检查文件格式'); input.value = ''; return; }
      const entries = Array.isArray(payload) ? payload : (payload && (payload.entries || payload.roots)) || [];
      if(!Array.isArray(entries) || !entries.length){ Toast.show('文件里没有可导入的词条'); input.value = ''; return; }
      let added = 0, updated = 0, skipped = 0;
      const before = new Set(this.all().map(e=>RootLexicon.strip(e.root)));
      entries.forEach(it=>{
        if(!it || typeof it !== 'object'){ skipped++; return; }
        const root = String(it.root || it.f || '').trim();
        if(!RootLexicon.strip(root) || RootLexicon.strip(root).length < 2){ skipped++; return; }
        const vars = Array.isArray(it.variants) ? it.variants : String(it.variants || it.v || '').split(/[,，;；\s]+/).filter(Boolean);
        const res = RootLexicon.add({ root: root, variants: vars, meaning: String(it.meaning || it.g || ''), type: String(it.type || it.t || 'root') });
        if(!res || !res.ok){ skipped++; return; }
        if(res.updated || before.has(RootLexicon.strip(root))) updated++; else added++;
      });
      input.value = '';
      this.reopen();
      Toast.show(`导入完成：新增 ${added} 条，合并 ${updated} 条，跳过 ${skipped} 条`);
    };
    reader.onerror = ()=>{ Toast.show('读取文件失败'); input.value = ''; };
    reader.readAsText(file, 'utf-8');
  }
};
window.RootLibView = RootLibView;

