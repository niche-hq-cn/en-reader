/* [split] 源 index.html:9946-10496 | 生词篮视图 BufferView */
/* ========================================================
   生词篮视图 BufferView
   - 左侧缓冲区，单词点击后自动加入
   - 后台并发翻译，状态实时更新（待译/翻译中/完成/失败/已收藏）
   - 翻译完成后用户自主决定是否收藏
   - 复用 Translator 缓存，避免重复请求
======================================================== */
const BufferView = {
  // items: { word, translation, context, status, error, saved }
  // status: 'pending' | 'translating' | 'done' | 'failed' | 'saved'
  items: [],
  collapsed: false,

  init(){
    // 从localStorage恢复折叠状态；窄屏（触屏移动端）且从未设置过时默认折叠
    const saved = localStorage.getItem('buffer_collapsed');
    this.collapsed = (saved === null && window.matchMedia && window.matchMedia('(max-width:640px)').matches) || saved === 'true';
    this.applyCollapseState();
  },
  toggleCollapse(){
    this.collapsed = !this.collapsed;
    localStorage.setItem('buffer_collapsed', this.collapsed);
    this.applyCollapseState();
  },
  applyCollapseState(){
    const panel = document.getElementById('buffer-panel');
    const btn = document.getElementById('buffer-collapse-btn');
    if(!panel || !btn) return;

    if(this.collapsed){
      panel.classList.add('collapsed');
      btn.textContent = '▶';
      btn.title = '生词篮（点击展开）';
    }else{
      panel.classList.remove('collapsed');
      btn.textContent = '◀';
      btn.title = '折叠';
    }
  },
  // 记录正在翻译中的词，避免重复发起请求
  inflight: new Set(),
  initBuffer(){
    // 打开新文档时清空篮子（可选：保留。这里选择清空，避免混乱）
    this.items = [];
    this.inflight = new Set();
    this.render();
    // 恢复折叠状态；窄屏（触屏移动端）且从未设置过时默认折叠
    const saved = localStorage.getItem('buffer_collapsed');
    this.collapsed = (saved === null && window.matchMedia && window.matchMedia('(max-width:640px)').matches) || saved === 'true';
    this.applyCollapseState();
  },
  // 添加单词到篮子
  addWord(word, context){
    word = word.trim();
    if(!word) return;
    const key = word.toLowerCase();
    // 已在篮子中：不重复添加，仅更新语境
    const existing = this.items.find(it=>it.type==='word' && it.text.toLowerCase()===key);
    if(existing){
      if(!existing.context && context) existing.context = context;
      this.renderItem(existing);
      return;
    }
    // 检查是否已收藏
    const note = DB.findNote(word);
    const item = {
      id: 'b'+Date.now()+Math.random().toString(36).slice(2,6),
      type: 'word',
      text: word,
      word: word,
      translation: note?.translation || '',
      // 三通道独立字段：dict=离线词库（本地 ECDICT/离线引擎）/ api=网络 API / ai=大模型，互不冒充
      dictTrans: note?.translation || '', dictVia: note?.translation ? '生词本已收藏译文' : '', dictErr: '',
      apiTrans: '', apiVia: '', apiErr: '',
      aiTranslation: '',
      aiStatus: 'idle',
      preferred: note?.translation ? 'dict' : 'api',
      context: context || '',
      status: note ? 'saved' : 'pending',
      error: '',
      _posBase: ReaderView._lastPos || ReaderView.currentPos()
    };
    this.items.push(item);
    this.render();
    if(item.status === 'pending'){
      this.translateOne(item);
    }
  },
  // 添加词组到篮子
  addPhrase(phrase, context){
    phrase = phrase.trim();
    if(!phrase) return;
    const key = phrase.toLowerCase();
    // 已在篮子中
    const existing = this.items.find(it=>it.type==='phrase' && it.text.toLowerCase()===key);
    if(existing){
      if(!existing.context && context) existing.context = context;
      this.renderItem(existing);
      return;
    }
    // 检查是否已收藏（词组也走 note 系统，用 type:phrase 区分）
    const note = DB.findNote(phrase);
    const item = {
      id: 'b'+Date.now()+Math.random().toString(36).slice(2,6),
      type: 'phrase',
      text: phrase,
      word: phrase,
      translation: note?.translation || '',
      // 三通道独立字段：dict=离线词库（本地 ECDICT/离线引擎）/ api=网络 API / ai=大模型，互不冒充
      dictTrans: note?.translation || '', dictVia: note?.translation ? '生词本已收藏译文' : '', dictErr: '',
      apiTrans: '', apiVia: '', apiErr: '',
      aiTranslation: '',
      aiStatus: 'idle',
      preferred: note?.translation ? 'dict' : 'api',
      context: context || '',
      status: note ? 'saved' : 'pending',
      error: '',
      _posBase: ReaderView._lastPos || ReaderView.currentPos()
    };
    this.items.push(item);
    this.render();
    if(item.status === 'pending'){
      this.translateOne(item);
    }
  },
  // 从选区添加文本到生词篮（浮动菜单使用）
  addSelectedText(){
    const sel = window.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if(text.length < 2){ Toast.show('请选择至少2个字符'); return; }
    // 判断是单词还是词组
    const isPhrase = /\s/.test(text);
    if(isPhrase){
      this.addPhrase(text, '');
    }else{
      this.addWord(text, '');
    }
    sel.removeAllRanges();
  },
  // —— 通道取值工具：三通道严格分离，任一通道为空即视为「该通道未获取」 ——
  channelText(item, key){
    if(!item) return '';
    if(key === 'dict') return item.dictTrans || '';
    if(key === 'api') return item.apiTrans || '';
    if(key === 'ai') return item.aiTranslation || '';
    return '';
  },
  channelLabel(key){
    // 通道名统一走 TransDual 注册表，避免各处文案漂移（如「API翻译 / API 翻译」并存）
    if(key === 'dict') return TransDual.label('off');
    return TransDual.label(key);
  },
  // 主译文（用于收藏、页面悬浮释义兼容）：按 preferred → api → dict → ai 顺序取第一个非空
  primaryText(item){
    if(!item) return '';
    const order = [item.preferred, 'api', 'dict', 'ai'].filter(Boolean);
    for(const k of order){
      const t = this.channelText(item, k);
      if(t) return t;
    }
    return item.translation || '';
  },
  /* 生词篮同步「页签单显 + 懒加载」交互：
     - 入篮 / 翻译全部 只取离线词库（本地、不联网）
     - API / AI 由用户点击对应页签才请求，未点击不发请求、不显示「未获取」
     - 每个通道独立字段：dictTrans / apiTrans / aiTranslation，互不冒充 */
  async translateOne(item, opts){
    const o = opts || {};
    if(!item) return;
    if(item.dictLoading) return;
    // 已有离线结果且非强制 → 直接复用，不重复请求
    if(item.dictTrans && !o.force){
      item.status = item.translation ? (item.status === 'saved' ? 'saved' : 'done') : item.status;
      this.renderItem(item);
      return;
    }
    item.dictLoading = true;
    item.status = 'translating';
    item.error = '';
    this.renderItem(item);
    try{
      const isWord = item.type === 'word';
      const res = await TransDual.offline(item.text, isWord)
        .catch(e=>({ ok:false, err:'离线词库异常：' + ((e && e.message) || e), via:'离线词库' }));
      item.dictTrans = res && res.ok ? String(res.text) : '';
      item.dictVia = (res && res.via) || '';
      item.dictErr = (res && res.ok) ? '' : ((res && res.err) || '离线词库未收录该词');
      item.translation = this.primaryText(item);
      if(item.translation) item.status = (item.status === 'saved' ? 'saved' : 'done');
      else { item.status = 'failed'; item.error = '离线词库未获取到译文（可点 API / AI 页签联网获取）'; }
    }catch(e){
      item.status = 'failed';
      item.error = (e && e.message) || '错误';
    }finally{
      item.dictLoading = false;
      this.renderItem(item);
      this.updateToolbar();
    }
  },
  // API 通道：仅在线接口，不掺离线结果（点击页签才触发；已有结果直接复用）
  async apiTranslateOne(item){
    if(!item || item.apiLoading) return;
    if(item.apiTrans){ item.preferred = 'api'; item.translation = this.channelText(item,'api') || item.translation; this.renderItem(item); return; }
    const cfg = DB.data.settings.aiConfig || {};
    item.apiLoading = true;
    item.apiErr = 'API 通道获取中…';
    this.renderItem(item);
    try{
      const res = await TransDual.api(item.text, item.type === 'word', {
        ai: cfg.apiKey ? (t)=>this.aiTranslate(t) : null,
        online: (t)=>Translator.translateOnline(t)
      }).catch(e=>({ ok:false, err:'API 通道异常：' + ((e && e.message) || e), via:'API 通道（网络）' }));
      item.apiTrans = res && res.ok ? String(res.text) : '';
      item.apiVia = (res && res.via) || '';
      item.apiErr = (res && res.ok) ? '' : ((res && res.err) || 'API 通道未获取到译文');
      if(item.apiTrans){
        item.preferred = 'api';
        item.translation = this.channelText(item,'api') || item.translation;
        if(item.status !== 'saved') item.status = 'done';
      }
    }finally{
      item.apiLoading = false;
      this.renderItem(item);
      this.updateToolbar();
    }
  },
  // 批量取离线词库译文（纯本地、不联网）；API / AI 通道仍由用户逐个点页签触发
  async translateAll(){
    const pending = this.items.filter(it=>!it.dictTrans);
    if(pending.length===0){ Toast.show('所有单词已有离线词库译文'); return; }
    Toast.show('正在查询离线词库 ' + pending.length + ' 个单词（不联网）…');
    const CONCURRENCY = 4;
    let idx = 0;
    const run = async ()=>{
      while(idx < pending.length){
        const it = pending[idx++];
        await this.translateOne(it);
      }
    };
    const workers = [];
    for(let i=0;i<Math.min(CONCURRENCY, pending.length);i++) workers.push(run());
    await Promise.all(workers);
    this.updateToolbar();
    Toast.show('离线词库查询完成（API / AI 需点击对应页签按需获取）');
  },
  // AI 翻译（仅当已配置 Key 时可用），返回译文；失败/未配置返回空串，由调用方如实标注未获取
  async aiTranslate(text){
    const config = DB.data.settings.aiConfig || {};
    if(!config.apiKey) return '';
    try{
      const helperConfig = AIHelper.getConfig();
      const endpoint = AIHelper.getChatEndpoint();
      const headers = AIHelper.getHeaders();
      const requestBody = AIHelper.buildRequestBody(
        [{role:'user', content:`请将以下英文单词/词组翻译成中文，并给出简短解释。只返回翻译结果，不要多余内容：\n\n${text}`}],
        { model: helperConfig.model, temperature: 0.3, maxTokens: 512, stream: false }
      );
      const response = await fetch(endpoint, {
        method: 'POST', headers, body: JSON.stringify(requestBody)
      });
      if(!response.ok) throw new Error('请求失败');
      const result = await AIHelper.getFullResponse(response);
      return String(result || '').trim();
    }catch(e){
      return '';
    }
  },
  // AI翻译单个（独立 🤖 AI翻译 通道）
  async aiTranslateOne(item){
    const config = DB.data.settings.aiConfig || {};
    if(!config.apiKey){
      item.aiStatus = 'failed';
      this.renderItem(item);
      return;
    }
    item.aiStatus = 'loading';
    this.renderItem(item);
    const t = await this.aiTranslate(item.text);
    if(t){
      item.aiTranslation = t;
      item.aiStatus = 'done';
      item.aiError = '';
      if(item.preferred === 'ai') item.translation = t;
    }else{
      item.aiStatus = 'failed';
      item.aiError = 'AI 通道未获取到译文';
    }
    this.renderItem(item);
  },
  /* 页签点击：切换「当前查看通道」（同时作为收藏采用的通道）
     未请求过的通道在这里才按需懒加载：dict → 本地词库；api → 在线接口；ai → 大模型接口 */
  selectTrans(itemId, ch){
    const item = this.items.find(it=>it.id===itemId);
    if(!item) return;
    const key = (ch === 'dict' || ch === 'api' || ch === 'ai') ? ch : 'dict';
    item.preferred = key;
    const t = this.channelText(item, key);
    if(t){
      item.translation = t;
      if(item.status !== 'saved') item.status = 'done';
    }
    this.renderItem(item);
    if(key === 'api') this.apiTranslateOne(item);
    else if(key === 'ai'){
      if(item.aiStatus !== 'done' && item.aiStatus !== 'loading') this.aiTranslateOne(item);
    }else if(!item.dictTrans){
      this.translateOne(item);
    }
  },
  // 兼容历史调用名（旧版「选为收藏通道」按钮）
  setPreferredTrans(itemId, mode){ this.selectTrans(itemId, mode); },
  // 收藏单个到笔记（采用主通道译文）
  async saveToNotes(itemId){
    const item = this.items.find(it=>it.id===itemId);
    if(!item) return;
    const trans = this.primaryText(item);
    if(!trans){
      Toast.show('尚未获取到可用译文'); return;
    }
    const firstPos = ReaderView.buildFirstPos(item._posBase || ReaderView._lastPos);
    const note = DB.addNote(item.text, trans, item.context, ReaderView.currentDocId, item.type, firstPos);
    item.status = 'saved';
    this.renderItem(item);
    ReaderView.refreshSavedMarks();
    this.updateToolbar();
    // 单词类型：自动保存所在句子为例句并翻译
    if(item.type==='word' && item.context){
      await this.saveExampleForWord(note, item.context);
    }
  },
  // 收藏篮中所有已翻译（done）的项
  async saveAllToNotes(){
    const toSave = this.items.filter(it=>it.status==='done');
    if(toSave.length===0){
      Toast.show('没有可收藏的项（需先翻译完成）'); return;
    }
    const wordItems = [];
    toSave.forEach(it=>{
      const trans = this.primaryText(it);
      if(!trans) return;   // 通道全空的不收藏，避免写入空释义
      const firstPos = ReaderView.buildFirstPos(it._posBase || ReaderView._lastPos);
      const note = DB.addNote(it.text, trans, it.context, ReaderView.currentDocId, it.type, firstPos);
      it.status = 'saved';
      if(it.type==='word' && it.context) wordItems.push({note, context:it.context});
    });
    this.render();
    ReaderView.refreshSavedMarks();
    this.updateToolbar();
    Toast.show('已收藏 '+toSave.length+' 项到生词本');
    // 后台为每个单词保存例句
    for(const {note, context} of wordItems){
      await this.saveExampleForWord(note, context);
    }
  },
  // 为单词笔记保存例句（句子+翻译）
  async aiTranslateSentence(text){
    const config = DB.data.settings.aiConfig || {};
    if(!config.apiKey) return null;
    try{
      const helperConfig = AIHelper.getConfig();
      const endpoint = AIHelper.getChatEndpoint();
      const headers = AIHelper.getHeaders();
      const requestBody = AIHelper.buildRequestBody(
        [{role:'user', content:`请将以下英文句子翻译成中文，保持原意，语言通顺自然。只返回译文，不要解释：\n\n${text}`}],
        { model: helperConfig.model, temperature: 0.3, maxTokens: 1024, stream: false }
      );
      const response = await fetch(endpoint, {
        method: 'POST', headers, body: JSON.stringify(requestBody)
      });
      if(!response.ok) return null;
      const result = await AIHelper.getFullResponse(response);
      return result.trim() || null;
    }catch(e){
      return null;
    }
  },
  async saveExampleForWord(note, sentence){
    if(!sentence || !note) return;
    try{
      let sentTrans = '';
      const aiTrans = await this.aiTranslateSentence(sentence);
      if(aiTrans){
        sentTrans = aiTrans;
      }else{
        sentTrans = await Translator.translate(sentence);
      }
      DB.addExample(note.id, sentence, sentTrans);
    }catch(e){
      DB.addExample(note.id, sentence, '');
    }
  },
  // 从篮子移除单个
  remove(itemId){
    this.items = this.items.filter(it=>it.id!==itemId);
    this.render();
  },
  // 清空篮子
  clearAll(){
    if(this.items.length===0) return;
    Modal.show('清空生词篮', '<p>确定清空生词篮中的所有项吗？</p><p style="color:var(--text-3);font-size:13px;margin-top:8px;">已收藏的不受影响。</p>', [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'清空', class:'btn btn-danger', action:()=>{
        this.items = []; this.inflight.clear(); Modal.hide(); this.render(); Toast.show('已清空');
      }}
    ]);
  },
  // 编辑某个项的译文（点击某通道文本 → 只编辑该通道，避免改动串到别的通道）
  editTranslation(itemId, channel){
    const item = this.items.find(it=>it.id===itemId);
    if(!item) return;
    const typeLabel = item.type==='phrase' ? '词组' : '单词';
    const ch = (channel === 'dict' || channel === 'api' || channel === 'ai') ? channel : (item.preferred || 'api');
    const chLabel = this.channelLabel(ch);
    Modal.show('编辑翻译 · ' + chLabel + ' - ' + typeLabel, `
      <div style="font-size:15px;font-weight:600;color:var(--primary);margin-bottom:8px;word-break:break-word;">${HomeView.esc(item.text)}</div>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:8px;">当前编辑通道：${HomeView.esc(chLabel)}（只影响该通道译文）</div>
      <textarea class="modal-input" id="buffer-edit-trans" rows="3" style="margin-bottom:8px;resize:vertical;">${HomeView.esc(this.channelText(item, ch) || '')}</textarea>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:12px;">语境：${HomeView.esc(item.context||'(无)')}</div>
    `, [
      {text:'取消', class:'btn', action:()=>Modal.hide()},
      {text:'保存', class:'btn btn-primary', action:()=>{
        const v = (document.getElementById('buffer-edit-trans').value || '').trim();
        if(ch === 'dict'){ item.dictTrans = v; item.dictVia = v ? '离线词库 · 手动编辑' : ''; item.dictErr = v ? '' : '离线词库未收录该词'; }
        else if(ch === 'ai'){ item.aiTranslation = v; item.aiStatus = v ? 'done' : 'idle'; }
        else { item.apiTrans = v; item.apiVia = v ? 'API 通道 · 手动编辑' : ''; item.apiErr = v ? '' : 'API 通道未获取到译文'; }
        item.translation = this.primaryText(item) || v;
        item.status = item.translation ? 'done' : 'pending';
        Modal.hide();
        this.renderItem(item);
        this.updateToolbar();
      }}
    ]);
    setTimeout(()=>document.getElementById('buffer-edit-trans')?.focus(),100);
  },
  // ===== 渲染 =====
  render(){
    document.getElementById('buffer-count').textContent = this.items.length;
    const list = document.getElementById('buffer-list');
    if(this.items.length===0){
      list.innerHTML = '<div class="buffer-empty">点击文中单词加入生词篮<br>拖动选中词组翻译<br><br>💡 单击入篮 · 双击详情 · 拖动选词组</div>';
      this.updateToolbar();
      return;
    }
    list.innerHTML = this.items.map(it=>this.itemHtml(it)).join('');
    this.updateToolbar();
  },
  // 仅刷新某个项的 DOM
  renderItem(item){
    const el = document.querySelector(`[data-buf-id="${item.id}"]`);
    if(el){
      el.outerHTML = this.itemHtml(item);
    }else{
      this.render();
    }
    this.updateToolbar();
  },
  itemHtml(it){
    const statusText = {
      pending:'待翻译', translating:'翻译中<span class="loading-dots"></span>',
      done:'已翻译', failed:'失败', saved:'已收藏'
    }[it.status] || '';
    const statusClass = {
      pending:'', translating:'loading', done:'done', failed:'failed', saved:'saved'
    }[it.status] || '';
    const itemClass = {
      pending:'', translating:'translating', done:'done', failed:'failed', saved:'saved'
    }[it.status] || '';
    const idAttr = it.id;
    const isPhrase = it.type==='phrase';
    const typeIcon = isPhrase ? '🔤' : '📝';
    const typeLabel = isPhrase ? '词组' : '单词';
    let actions = '';
    if(it.status==='saved'){
      actions = `<button class="act-saved" disabled>已收藏</button>
        <button class="act-remove" onclick="BufferView.remove('${idAttr}')">移除</button>`;
    }else if(it.status==='done'){
      actions = `<button class="act-save" onclick="BufferView.saveToNotes('${idAttr}')">收藏</button>
        <button class="act-remove" onclick="BufferView.remove('${idAttr}')">移除</button>`;
    }else if(it.status==='failed'){
      actions = `<button class="act-save" onclick="BufferView.translateOne(BufferView.items.find(i=>i.id==='${idAttr}'))">重试</button>
        <button class="act-remove" onclick="BufferView.remove('${idAttr}')">移除</button>`;
    }else{
      actions = `<button class="act-remove" onclick="BufferView.remove('${idAttr}')">移除</button>`;
    }
    // 页签单显：默认「离线词库」，正文只渲染当前页签内容；
    // 未点击过的通道只留页签、正文不出现「未获取」字样（避免视觉噪音与误解）
    let transTabs = '';
    let transContent = '';
    if(it.status==='done' || it.status==='saved' || it.status==='failed' || it.status==='translating'){
      const active = (it.preferred==='api' || it.preferred==='ai') ? it.preferred : 'dict';
      const chDefs = [
        { key:'dict', icon:'📖', label:this.channelLabel('dict'), ok:!!it.dictTrans, text:it.dictTrans,
          state:(it.dictLoading || it.status==='translating') ? 'loading' : (it.dictTrans?'ok':'idle'),
          via:it.dictVia, err:it.dictErr || '离线词库未收录该词', loaded:true },
        { key:'api',  icon:'🌐', label:this.channelLabel('api'), ok:!!it.apiTrans, text:it.apiTrans,
          state:it.apiLoading ? 'loading' : (it.apiTrans ? 'ok' : 'idle'),
          via:it.apiVia, err:it.apiErr || 'API 通道未获取到译文', loaded:!!(it.apiTrans || it.apiLoading || it.apiErr) },
        { key:'ai',   icon:'🤖', label:this.channelLabel('ai'), ok:!!it.aiTranslation, text:it.aiTranslation,
          state:it.aiStatus==='loading' ? 'loading' : (it.aiTranslation ? 'ok' : 'idle'),
          via:'AI 接口（需配置 Key）', err:it.aiError || 'AI 通道未获取到译文',
          loaded:!!(it.aiTranslation || it.aiStatus==='loading' || it.aiStatus==='failed' || it.aiStatus==='done') }
      ];
      transTabs = `<div class="buffer-trans-tabs">${chDefs.map(c=>{
        const mark = c.state==='ok' ? '' : (c.state==='loading' ? ' <span class="loading-dots"></span>' : (c.loaded ? ' ✕' : ''));
        return `<span class="buffer-trans-tab ${active===c.key?'active':''} ${c.state==='idle'&&!c.loaded?'idle':''}" data-ch="${c.key}"
          title="${HomeView.esc(c.label)}"
          onclick="BufferView.selectTrans('${idAttr}','${c.key}')">${c.icon} ${c.label}${mark}</span>`;
      }).join('')}</div>`;
      const cur = chDefs.find(c=>c.key===active) || chDefs[0];
      let body;
      if(cur.state === 'loading'){
        body = `<div class="buffer-ch-b"><span class="loading-dots"></span> 正在获取「${cur.label}」…</div>`;
      }else if(cur.ok){
        body = `<div class="buffer-ch-b">${HomeView.esc(String(cur.text))}</div>`;
      }else if(cur.loaded){
        body = `<div class="buffer-ch-b miss">${HomeView.esc(cur.err)}</div>`;
      }else{
        // 【变更日志_17】未点击过的通道：正文留空，不再显示「点击上方页签即可获取…」这类解释
        body = `<div class="buffer-ch-b idle"></div>`;
      }
      // 来源行：已获取时按 viaText 过滤掉纯来源说明；未点击过时留空（不出现「未请求」字样）
      const viaTxt = cur.ok ? TransDual.viaText(cur.key === 'dict' ? 'off' : cur.key, { via: cur.via }) : (cur.loaded ? '未获取' : '');
      transContent = `<div class="buffer-ch ${cur.ok?'primary':''}" data-ch="${cur.key}"
        onclick="BufferView.editTranslation('${idAttr}','${cur.key}')" title="点击编辑当前页签译文">
        <div class="buffer-ch-t"><span>${cur.icon} ${cur.label}</span>
          <span class="buffer-ch-via">${HomeView.esc(viaTxt)}</span></div>
        ${body}
      </div>`;
    }
    return `<div class="buffer-item ${itemClass} ${isPhrase?'is-phrase':''}" data-buf-id="${idAttr}">
      <div class="buffer-word-row">
        <span class="buffer-word">${typeIcon} ${HomeView.esc(it.text)}</span>
        <span class="buffer-status ${statusClass}">${statusText}</span>
      </div>
      ${transTabs}
      ${transContent}
      <div class="buffer-actions">${actions}</div>
    </div>`;
  },
  updateToolbar(){
    const pendingCount = this.items.filter(it=>it.status==='pending'||it.status==='failed').length;
    const doneCount = this.items.filter(it=>it.status==='done').length;
    const translateBtn = document.getElementById('buffer-translate-btn');
    const saveBtn = document.getElementById('buffer-save-btn');
    translateBtn.textContent = pendingCount>0 ? `翻译全部 (${pendingCount})` : '翻译全部';
    translateBtn.disabled = pendingCount===0;
    saveBtn.textContent = doneCount>0 ? `全部收藏 (${doneCount})` : '全部收藏';
    saveBtn.disabled = doneCount===0;
  }
};

