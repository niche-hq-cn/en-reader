/* [split] 源 index.html:10997-11513 | 复习体系 ReviewSystem */
/* ========================================================
   复习体系 ReviewSystem
   - 核心算法：先按「词汇来源文件」分文件，再在文件内按「录入时间」升序扫描，
     相邻两词录入时间差 > 2h 即切新批（差 ≤2h 归同一批）。O(n log n)，纯内存派生。
   - 数据来源直接读取 DB.notes（词库唯一真相源），分批结果不落库：
     词库一变（收藏/改名/改释义/删除）即失效重建或局部插入，绝不同步两份数据。
   - 初始化：首次进入自动全量扫描词库，有时间的词全部纳入，无时间信息的词跳过并计数。
   - 增量：每次收藏新词 → onNoteChanged() 仅标记失效；当且仅当用户正停留在复习页时才重渲染，
     阅读页收藏零渲染开销，不打断阅读体验。
======================================================== */
const ReviewSystem = {
  GAP_MS: 2*60*60*1000,   // 分批时间阈值：2 小时
  PAGE: 200,              // 单页渲染行数（超出「加载更多」，避免上千行一次性建 DOM）
  _index: null,
  _dirty: true,
  _renderTimer: null,
  _searchTimer: null,
  state: { batchId:'', q:'', page:1, collapsed:{} },

  /* ===== 工具 ===== */
  esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },
  pad2(v){ return String(v).padStart(2,'0'); },
  // 时间戳 → 「HH:mm」（同日）或「MM-DD HH:mm」（跨日）
  fmtMin(ts, refTs){
    if(!ts) return '';
    const d = new Date(ts);
    const ref = new Date(refTs || ts);
    const sameDay = d.getFullYear()===ref.getFullYear() && d.getMonth()===ref.getMonth() && d.getDate()===ref.getDate();
    const hm = this.pad2(d.getHours()) + ':' + this.pad2(d.getMinutes());
    if(sameDay) return hm;
    const ymd = (d.getFullYear()!==new Date().getFullYear() ? d.getFullYear() + '-' : '') + this.pad2(d.getMonth()+1) + '-' + this.pad2(d.getDate());
    return ymd + ' ' + hm;
  },
  // 时间戳 → 「YYYY-MM-DD」（始终带完整年月日，用于批次时间与录入时间列）
  fmtDate(ts){
    if(!ts) return '';
    const d = new Date(ts);
    return d.getFullYear() + '-' + this.pad2(d.getMonth()+1) + '-' + this.pad2(d.getDate());
  },
  // 时间戳 → 「YYYY-MM-DD HH:mm」（完整年月日 + 时分，便于跨天定位）
  fmtYmd(ts){
    if(!ts) return '';
    const d = new Date(ts);
    return this.fmtDate(ts) + ' ' + this.pad2(d.getHours()) + ':' + this.pad2(d.getMinutes());
  },
  // 批次时间范围文案：始终带年月日；跨天两端各标各自日期，同日只在起点标一次
  fmtRange(start, end){
    if(!start) return '';
    if(!end || end === start) return this.fmtYmd(start);
    const s = new Date(start), e = new Date(end);
    const sameDay = s.getFullYear()===e.getFullYear() && s.getMonth()===e.getMonth() && s.getDate()===e.getDate();
    return sameDay
      ? this.fmtYmd(start) + '–' + this.pad2(e.getHours()) + ':' + this.pad2(e.getMinutes())
      : this.fmtYmd(start) + ' → ' + this.fmtYmd(end);
  },
  // 词根词缀文本：人工修订优先，其次自动识别（不带 ⇒ 词义后缀，便于编辑）
  rootsText(n){
    if(n && Array.isArray(n.rootsOverride) && n.rootsOverride.length){
      return DB.rootsOvText(n.rootsOverride);
    }
    if(window.RootLexicon && n && n.word){
      try{ return RootLexicon.summaryOf(n.word, '') || ''; }catch(e){ /* 词根库异常不影响复习表 */ }
    }
    return '';
  },
  // 解析编辑框里的词根文本：myo(肌)+card(心)+-ium(组织) / pre-(前)
  parseRoots(str){
    return String(str||'').split(/[+＋]/).map(s=>s.trim()).filter(Boolean).map(seg=>{
      const m = seg.match(/^(.*?)[（(](.*)[）)]\s*$/);
      let f = (m ? m[1] : seg).trim();
      const g = m ? m[2].trim() : '';
      let t = 'root';
      if(/^-+/.test(f)){ t = 'suffix'; f = f.replace(/^-+/, ''); }
      else if(/-+$/.test(f)){ t = 'prefix'; f = f.replace(/-+$/, ''); }
      return { f: f, g: g, t: t };
    }).filter(r=>r.f);
  },

  /* 【变更日志_17】复习体系里编辑的构词片段 → 同步进全局词根库
     归属：词根库＝形态/释义/性质/变体的全局事实来源，笔记 rootsOverride 只留「怎么切分」。
     返回 RootLexicon.syncFromRows 的结果（含 added / updated / skipped），供提示文案使用。 */
  syncRootsToLibrary(rows){
    if(!Array.isArray(rows) || !rows.length) return null;
    try{
      if(!window.RootLexicon || !RootLexicon.syncFromRows) return null;
      return RootLexicon.syncFromRows(rows);
    }catch(e){
      console.warn('[ReviewSystem] 词根同步到词根库失败:', e);
      return null;
    }
  },
  // 同步结果 → 提示后缀文案（如「，词根库新增 1 / 修订 2」）
  syncMsg(res){
    if(!res) return '';
    const parts = [];
    if(res.added) parts.push('新增 ' + res.added);
    if(res.updated) parts.push('修订 ' + res.updated);
    if(res.skipped && res.skipped.length) parts.push('跳过 ' + res.skipped.length);
    return parts.length ? ('，词根库已同步（' + parts.join(' / ') + '）') : '，词根库无变化';
  },
  // 词根库变更后的反向刷新：复习页正在看时立即按新库重渲染整表
  onRootsChanged(){
    this._dirty = true;
    if(Router.current === 'review') this.renderSoon();
  },

  /* ===== 核心算法：分批 =====
     items 已按 ts 升序；相邻间隔 > GAP_MS 视为新批 */
  splitBatches(key, name, items){
    const out = [];
    let cur = null, prevTs = 0;
    for(let i = 0; i < items.length; i++){
      const it = items[i];
      if(!cur || (it.ts - prevTs) > this.GAP_MS){
        cur = { id: key + '@' + it.ts, key: key, name: name, start: it.ts, end: it.ts, items: [it] };
        out.push(cur);
      }else{
        cur.items.push(it);
        cur.end = it.ts;
      }
      prevTs = it.ts;
    }
    return out;
  },
  // 全量构建：一次遍历词库 → 分文件桶 → 桶内排序 → 切批
  build(){
    const notes = DB.getAllNotes() || [];
    const buckets = new Map();
    let skipped = 0;
    for(let i = 0; i < notes.length; i++){
      const n = notes[i];
      const ts = DB.noteTime(n);
      if(!ts){ skipped++; continue; }        // 无时间信息：不纳入、不猜时间
      const src = DB.noteSource(n);
      let b = buckets.get(src.key);
      if(!b){ b = { key: src.key, name: src.name, items: [] }; buckets.set(src.key, b); }
      b.items.push({ n: n, ts: ts, key: src.key, name: src.name });
    }
    const groups = [];
    buckets.forEach(b=>{
      b.items.sort((x,y)=> x.ts - y.ts);
      const batches = this.splitBatches(b.key, b.name, b.items);
      batches.sort((x,y)=> y.start - x.start);   // 最新批在前
      // 组内正序编号（第 1 批最早），供列表展示「第 N 批」
      const ordered = batches.slice().sort((x,y)=> x.start - y.start);
      ordered.forEach((bt, i)=> { bt.no = i + 1; });
      groups.push({ key: b.key, name: b.name, batches: batches, count: b.items.length, lastTs: batches.length ? batches[0].end : 0 });
    });
    groups.sort((x,y)=> y.lastTs - x.lastTs);   // 最近在学的文件在前
    let batchCount = 0;
    groups.forEach(g=> batchCount += g.batches.length);
    return { groups: groups, skipped: skipped, total: notes.length, batchCount: batchCount };
  },
  // 取索引：脏则重建（构建是纯内存 O(n log n)，千级词库 < 10ms）
  getIndex(){
    if(!this._index || this._dirty){
      this._index = this.build();
      this._dirty = false;
    }
    return this._index;
  },
  invalidate(){ this._dirty = true; },
  findBatch(batchId){
    const idx = this.getIndex();
    for(let i = 0; i < idx.groups.length; i++){
      const bs = idx.groups[i].batches;
      for(let j = 0; j < bs.length; j++) if(bs[j].id === batchId) return bs[j];
    }
    return null;
  },
  // 收藏/编辑发生后调用：仅标记失效；用户在复习页时才合并重渲染
  onNoteChanged(){ this.markDirty(); },
  markDirty(){
    this._dirty = true;
    if(Router.current === 'review') this.renderSoon();
  },
  renderSoon(){
    if(this._renderTimer) return;
    this._renderTimer = setTimeout(()=>{ this._renderTimer = null; this.render(); }, 60);
  },

  /* ===== 初始化 / 重扫 ===== */
  init(){
    // 空闲时后台扫描，避免与首屏渲染抢主线程
    const run = ()=>{
      try{
        const idx = this.getIndex();
        const meta = DB.data.reviewMeta || (DB.data.reviewMeta = { version:1, initAt:0, batchGapMs:this.GAP_MS, imported:0, skipped:0 });
        if(!meta.initAt){
          meta.initAt = Date.now();
          meta.imported = idx.total - idx.skipped;
          meta.skipped = idx.skipped;
          DB.saveSoon();
        }
      }catch(e){ console.warn('复习体系初始化失败:', e); }
    };
    if(window.requestIdleCallback) requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 800);
  },
  rescan(){
    const before = this._index ? (this._index.total - this._index.skipped) : null;
    this._dirty = true;
    const idx = this.getIndex();
    const now = idx.total - idx.skipped;
    const meta = DB.data.reviewMeta || (DB.data.reviewMeta = {});
    meta.initAt = meta.initAt || Date.now();
    meta.imported = now;
    meta.skipped = idx.skipped;
    meta.batchGapMs = this.GAP_MS;
    DB.saveSoon();
    this.state.page = 1;
    if(Router.current === 'review') this.render(); else Router.go('review');
    Toast.show(before == null
      ? ('已扫描词库：纳入 ' + now + ' 条，跳过无时间信息 ' + idx.skipped + ' 条')
      : ('重新扫描完成：纳入 ' + now + ' 条' + (before!=null && now>before ? '（新增导入 ' + (now-before) + ' 条）' : '') + '，跳过无时间信息 ' + idx.skipped + ' 条'));
  },

  /* ===== 视图 ===== */
  onSearch(v){
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(()=>{
      this.state.q = String(v||'').trim();
      this.state.page = 1;
      this.render();
    }, 120);
  },
  selectBatch(id){
    this.state.batchId = id;
    this.state.page = 1;
    this.state.q = '';
    const q = document.getElementById('rv-search');
    if(q) q.value = '';
    this.render();
  },
  toggleGroup(key){
    this.state.collapsed[key] = !this.state.collapsed[key];
    this.renderBatches();
  },
  render(){
    this.getIndex();
    const idx = this._index;
    const stat = document.getElementById('rv-stat');
    if(stat){
      stat.textContent = '共 ' + (idx.total - idx.skipped) + ' 词 · ' + idx.batchCount + ' 批 · '
        + idx.groups.length + ' 个文件' + (idx.skipped ? ' · 跳过无时间 ' + idx.skipped + ' 词' : '');
    }
    const sub = document.getElementById('rv-side-sub');
    if(sub) sub.textContent = idx.batchCount + ' 批';
    this.renderBatches();
    this.renderMain();
  },
  renderBatches(){
    const box = document.getElementById('rv-batch-list');
    if(!box) return;
    const idx = this.getIndex();
    if(!idx.groups.length){
      box.innerHTML = '<div class="rv-empty">复习体系暂无词汇<br>阅读时收藏生词后自动按来源文件与录入时间分批</div>';
      return;
    }
    if(!this.state.batchId || !this.findBatch(this.state.batchId)){
      this.state.batchId = idx.groups[0].batches.length ? idx.groups[0].batches[0].id : '';
    }
    const html = idx.groups.map(g=>{
      const collapsed = !!this.state.collapsed[g.key];
      const rows = collapsed ? '' : g.batches.map(bt=>{
        const active = bt.id === this.state.batchId ? ' active' : '';
        const rangeText = this.fmtRange(bt.start, bt.end);
        const safeId = this.esc(bt.id).replace(/'/g, "\\'");
        const custom = DB.batchNameOf(bt.id);
        const titleAttr = (custom ? custom + ' · ' : '') + '第 ' + bt.no + ' 批：' + rangeText + '（' + bt.items.length + ' 词）';
        return `<div class="rv-batch${active}" onclick="ReviewSystem.selectBatch('${safeId}')" title="${this.esc(titleAttr)}">
          <div class="rv-b-top">
            <span class="rv-b-no">第${bt.no}批</span>
            ${custom ? `<span class="rv-b-name" title="${this.esc(custom)}">${this.esc(custom)}</span>` : ''}
            <button class="rv-b-rename" title="重命名第 ${bt.no} 批（按学习主题命名）" onclick="event.stopPropagation();ReviewSystem.renameBatch('${safeId}')">✎</button>
            <span class="rv-b-n">${bt.items.length}</span>
          </div>
          <span class="rv-b-time">${this.esc(rangeText)}</span>
        </div>`;
      }).join('');
      return `<div class="rv-group">
        <div class="rv-group-head" onclick="ReviewSystem.toggleGroup('${this.esc(g.key).replace(/'/g, "\\'")}')">
          <span>${collapsed ? '▸' : '▾'}</span>
          <span class="rv-g-name" title="${this.esc(g.name)}">${this.esc(g.name)}</span>
          <span class="rv-g-count">${g.count} 词 / ${g.batches.length} 批</span>
        </div>
        <div class="rv-group-body" style="${collapsed ? 'display:none;' : ''}">${rows}</div>
      </div>`;
    }).join('');
    box.innerHTML = html;
  },
  // 检索：跨全部批次匹配单词/释义/语境/词根
  searchItems(q){
    const idx = this.getIndex();
    const ql = q.toLowerCase();
    const out = [];
    idx.groups.forEach(g=>{
      g.batches.forEach(bt=>{
        bt.items.forEach(it=>{
          const n = it.n;
          const roots = this.rootsText(n);
          const hit = String(n.word||'').toLowerCase().includes(ql)
            || String(n.translation||'').toLowerCase().includes(ql)
            || String(n.context||'').toLowerCase().includes(ql)
            || String(roots||'').toLowerCase().includes(ql);
          if(hit) out.push({ n: n, ts: it.ts, batch: bt });
        });
      });
    });
    out.sort((a,b)=> b.ts - a.ts);
    return out;
  },
  renderMain(){
    const head = document.getElementById('rv-main-head');
    const wrap = document.getElementById('rv-table-wrap');
    if(!head || !wrap) return;
    const q = this.state.q;
    if(q){
      const list = this.searchItems(q);
      head.innerHTML = `<h4>检索结果</h4><span class="rv-chip blue">${list.length} 条</span><span class="rv-chip">关键词：${this.esc(q)}</span>`;
      wrap.innerHTML = list.length ? this.tableHtml(list.map(x=>({ n:x.n, ts:x.ts, batch:x.batch })), true) : '<div class="rv-empty">没有匹配的词汇<br>试试单词、中文释义、语境或词根</div>';
      return;
    }
    const bt = this.findBatch(this.state.batchId);
    if(!bt){
      head.innerHTML = '<h4>请选择左侧批次</h4>';
      wrap.innerHTML = '<div class="rv-empty">左侧按「来源文件 → 批次」列出全部可复习词汇<br>批次规则：同一文件中录入时间相邻不超过 2 小时</div>';
      return;
    }
    const span = bt.end > bt.start ? ('跨度 ' + Math.round((bt.end - bt.start)/60000) + ' 分钟') : '单条';
    // 批次自定义名称（需求2）：未命名时只显示文件名 + 序号，命名后额外给出蓝色标题片
    const customName = DB.batchNameOf(bt.id);
    const safeBatchId = this.esc(bt.id).replace(/'/g, "\\'");
    head.innerHTML = `<h4>${this.esc(bt.name)} · 第 ${bt.no} 批</h4>
      ${customName ? `<span class="rv-chip blue" title="自定义批次名">${this.esc(customName)}</span>` : ''}
      <span class="rv-chip blue">${bt.items.length} 词</span>
      <span class="rv-chip">${this.esc(this.fmtRange(bt.start, bt.end))}</span>
      <span class="rv-chip">${span}</span>
      <button class="rv-hbtn" onclick="ReviewSystem.renameBatch('${safeBatchId}')" title="给第 ${bt.no} 批起一个学习主题名，如「心血管药理」">重命名批次</button>`;
    wrap.innerHTML = this.tableHtml(bt.items.map(it=>({ n:it.n, ts:it.ts, batch:bt })), false);
  },
  // 表格渲染：limit 分页，避免大词表一次性建 DOM
  tableHtml(rows, showBatch){
    const total = rows.length;
    const limit = this.state.page * this.PAGE;
    const view = rows.slice(0, limit);
    const trs = view.map((r, i)=>{
      const n = r.n;
      const isPhrase = n.type === 'phrase';
      const roots = this.rootsText(n);
      const overridden = !!(n.rootsOverride && n.rootsOverride.length);
      const safeId = this.esc(n.id).replace(/'/g, "\\'");
      const batchTag = showBatch && r.batch
        ? `<div class="rv-ctx">${this.esc(r.batch.name)} · 第${r.batch.no}批</div>` : '';
      return `<tr>
        <td style="width:44px;color:var(--text-3);">${i+1}</td>
        <td style="width:150px;"><span class="rv-w">${this.esc(n.word||'')}</span>${isPhrase?'<span class="rv-phrase-tag">词组</span>':''}${batchTag}</td>
        <td><div class="rv-trans">${n.translation ? this.esc(n.translation) : '<span class="rv-roots-empty">(无释义)</span>'}</div></td>
        <td style="width:200px;"><div class="rv-roots-wrap"><div class="rv-roots${overridden?' override':''}" title="${overridden?'人工修订的词根词缀':'自动识别'}">${roots ? this.esc(roots) : '<span class="rv-roots-empty">—</span>'}</div><button class="rv-root-edit" title="编辑词根词缀的性质与变体" onclick="ReviewSystem.editRoots('${safeId}')">✎</button></div></td>
        <td style="width:200px;"><div class="rv-ctx">${n.context ? this.esc(n.context) : '—'}</div></td>
        <td style="width:120px;"><div class="rv-src">${this.esc(r.batch ? r.batch.name : '')}</div></td>
        <td style="width:134px;"><div class="rv-time">${this.esc(this.fmtYmd(r.ts))}</div></td>
        <td class="rv-row-actions" style="width:66px;"><button onclick="ReviewSystem.editNote('${safeId}')">编辑</button></td>
      </tr>`;
    }).join('');
    const more = total > limit
      ? `<div class="rv-more"><button class="wm-btn" onclick="ReviewSystem.loadMore()">加载更多（已显示 ${view.length} / ${total}）</button></div>`
      : '';
    return `<table class="rv-table">
      <thead><tr>
        <th>#</th><th>单词</th><th>释义</th><th>词根词缀</th><th>语境</th><th>来源文件</th><th>录入时间</th><th>操作</th>
      </tr></thead>
      <tbody>${trs}</tbody>
    </table>${more}`;
  },
  loadMore(){
    this.state.page++;
    const wrap = document.getElementById('rv-table-wrap');
    const scrollTop = wrap ? wrap.scrollTop : 0;
    this.renderMain();
    if(wrap) wrap.scrollTop = scrollTop;
  },

  /* ===== 批次重命名（需求2）：只改展示名，不影响分批结果与词条数据 ===== */
  renameBatch(batchId){
    let target = null;
    try{
      this.getIndex().groups.forEach(g=>g.batches.forEach(bt=>{ if(bt.id === batchId) target = bt; }));
    }catch(e){ target = null; }
    if(!target){ Toast.show('批次不存在或已失效'); return; }
    const cur = DB.batchNameOf(batchId) || '';
    Modal.show('重命名批次', `
      <div class="rv-edit-row">
        <label>批次名称 <span class="rv-hint">给第 ${target.no} 批起个便于记忆的学习主题，如「心血管药理」「内分泌系统」；留空恢复默认</span></label>
        <input type="text" id="rv-batch-name" maxlength="24" value="${this.esc(cur)}" placeholder="如：心血管药理">
      </div>
      <div class="rv-edit-meta">
        默认展示：${this.esc(target.name)} · 第 ${target.no} 批<br>
        词汇数量：${target.items.length} 词<br>
        时间范围：${this.esc(this.fmtRange(target.start, target.end))}
      </div>
    `, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'保存', class:'btn btn-primary', action:()=>{
        const v = (document.getElementById('rv-batch-name')?.value || '').trim();
        try{
          const r = DB.setBatchName(batchId, v);
          if(r && r.ok === false){ Toast.show(r.msg || '保存失败'); return; }
        }catch(e){ Toast.show('保存失败：' + ((e && e.message) || e)); return; }
        Modal.hide();
        this._dirty = true;
        this.render();
        Toast.show(v ? ('批次已重命名为「' + v + '」') : '已恢复默认批次名');
      }}
    ]);
    setTimeout(()=>{ const el = document.getElementById('rv-batch-name'); if(el){ el.focus(); el.select(); } }, 100);
  },

  /* ===== 词根词缀内联编辑（需求3 / 变更日志_17）：在复习表里直接改性质 / 变体 / 释义 =====
     与点词卡片的词根解析同源（RootEdit 结构化编辑器）；保存时：
       ① 写回本词条 rootsOverride（切分口径）；
       ② 同步进全局词根库（新形态建条目、已有形态就地修订），词根库管理界面可见、可再编辑，
          并对全站点词解析立即生效（RootLexicon.syncFromRows → rebuild + notify）。 */
  editRoots(id){
    const n = (DB.getAllNotes() || []).find(x=>x.id === id);
    if(!n){ Toast.show('词条不存在'); return; }
    if(!window.RootEdit){ Toast.show('词根编辑器未加载'); return; }
    const blockId = 'rv-edit-roots';
    const rows = RootEdit.rowsFromNote(n);
    Modal.show('词根词缀 · ' + (n.word || ''), `
      <div class="rv-edit-row">
        <label>构词拆解 <span class="rv-hint">一行一个片段：形态 / 变体 / 释义 / 性质；形态写 -ium、pre- 会自动识别后缀与前缀，变体多个用逗号分隔；保存后同步进词根词缀库，对全站词汇生效</span></label>
        ${RootEdit.blockHtml(rows, { id: blockId, tip: '全部留空并保存 = 本词条恢复自动识别（词根库不改动）' })}
      </div>
      <div class="rv-edit-meta">
        释义：${this.esc(n.translation || '(无释义)')}<br>
        当前显示：${this.esc(this.rootsText(n) || '—')}<br>
        来源：${this.esc(DB.noteSource(n).name)}
      </div>
    `, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'恢复自动识别', class:'btn', action:()=>{
        DB.setNoteFields(id, { rootsOverride: [] });
        this._dirty = true;
        Modal.hide();
        this.render();
        Toast.show('已恢复自动识别（词根库条目保留不改动）');
      }},
      {text:'保存', class:'btn btn-primary', action:()=>{
        const ov = RootEdit.read(blockId);
        DB.setNoteFields(id, { rootsOverride: ov });
        const sync = ov.length ? this.syncRootsToLibrary(ov) : null;
        this._dirty = true;
        Modal.hide();
        this.render();
        Toast.show(ov.length ? ('词根词缀已更新' + this.syncMsg(sync)) : '已恢复自动识别（词根库条目保留不改动）');
      }}
    ]);
  },

  /* ===== 编辑：拼写 / 释义 / 词根词缀（同步回词库）===== */
  editNote(id){
    const n = (DB.getAllNotes() || []).find(x=>x.id === id);
    if(!n){ Toast.show('词条不存在'); return; }
    const ts = DB.noteTime(n);
    const src = DB.noteSource(n);
    const rootsNow = this.rootsText(n);
    const exs = (n.examples || []).map(e=>e && e.sentence).filter(Boolean);
    Modal.show('编辑词汇', `
      <div class="rv-edit-row">
        <label>单词拼写</label>
        <input type="text" id="rv-edit-word" value="${this.esc(n.word||'')}">
      </div>
      <div class="rv-edit-row">
        <label>中文释义</label>
        <textarea id="rv-edit-trans" rows="3">${this.esc(n.translation||'')}</textarea>
      </div>
      <div class="rv-edit-row">
        <label>词根词缀 <span class="rv-hint">一行一个片段：形态 / 变体 / 释义 / 性质；形态写 -ium、pre- 自动识别后缀与前缀，全部留空恢复自动识别</span></label>
        ${window.RootEdit
          ? RootEdit.blockHtml(RootEdit.rowsFromNote(n), { id:'rv-edit-roots', tip:'变体用于同义拼写（如 cyte），多个用逗号分隔；保存后本条词根链按人工修订整体生效，点「恢复自动识别」回到自动解析' })
          : `<input type="text" id="rv-edit-roots-old" value="${this.esc(rootsNow)}" placeholder="myo(肌)+card(心)+-ium(组织)">`}
      </div>
      <div class="rv-edit-meta">
        来源文件：${this.esc(src.name)}<br>
        录入时间：${ts ? this.esc(new Date(ts).toLocaleString('zh-CN', {hour12:false})) : '无时间信息'}<br>
        语境：${this.esc(n.context || '(无)')}${exs.length ? '<br>例句：' + this.esc(exs.join(' / ')) : ''}
      </div>
    `, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'保存并同步', class:'btn btn-primary', action:()=>{
        const w = (document.getElementById('rv-edit-word')?.value || '').trim();
        const t = document.getElementById('rv-edit-trans')?.value ?? '';
        if(!w){ Toast.show('单词拼写不能为空'); return; }
        // 词根：结构化编辑器优先（可编性质与变体），退化为单行文本解析
        let ov = [];
        if(window.RootEdit && document.getElementById('rv-edit-roots')){
          ov = RootEdit.read('rv-edit-roots');
        }else{
          ov = this.parseRoots(document.getElementById('rv-edit-roots-old')?.value || '');
        }
        const r = DB.renameNote(id, w);
        if(!r.ok){ Toast.show(r.msg); return; }       // 冲突时保留弹窗，便于改正
        DB.setNoteFields(id, { translation: t, rootsOverride: ov });
        // 变更日志_17：词根词缀同样同步进全局词根库（释义/性质/变体以库为准，笔记只留切分口径）
        const sync = ov.length ? this.syncRootsToLibrary(ov) : null;
        this._dirty = true;
        Modal.hide();
        this.render();
        Toast.show('已保存并同步到词汇库' + this.syncMsg(sync));
      }}
    ]);
    setTimeout(()=>{ const el = document.getElementById('rv-edit-word'); if(el) el.focus(); }, 100);
  }
};
window.ReviewSystem = ReviewSystem;

