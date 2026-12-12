/* [split] 源 index.html:5742-5877 | 词根词缀结构化编辑器 RootEdit */
/* ========================================================
   词根词缀结构化编辑器 RootEdit（需求3 / 需求5 共用）
   - 一行 = 一个构词片段：形态（本身）/ 变体 / 释义 / 性质
   - 使用方：复习表内联编辑、复习词条编辑弹窗、单词本编辑弹窗
   - 只负责渲染与取值，落库统一走 DB.setNoteFields(id, {rootsOverride})
======================================================== */
const RootEdit = {
  TYPES: [{ v:'root', label:'词根' }, { v:'prefix', label:'前缀' }, { v:'suffix', label:'后缀' }],
  // 转义口径与 ReviewSystem / WordManager 一致，避免单元格结构被内容破坏
  esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },
  blank(){ return { f:'', v:[], g:'', t:'root' }; },
  /* 形态归一：'pre-' → {f:'pre', t:'prefix'}；'-ium' → {f:'ium', t:'suffix'}
     连字符只是连接方向提示，存储时一律剥离（与词根库匹配口径保持一致） */
  normForm(str, type){
    let f = String(str==null?'':str).trim().replace(/\s+/g,'');
    let t = type || 'root';
    const lead = /^-+/.test(f);
    const trail = /-+$/.test(f);
    if(lead) f = f.replace(/^-+/, '');
    if(trail) f = f.replace(/-+$/, '');
    // 需求1/需求3：两端都带连字符（-cyt-）说明是「可出现在词中的词根」，
    // 只剥一端会留下 'cyt-' 这类脏形态、且把词根误判成后缀，导致 granulocyte 标不上 cyt
    if(lead && trail) t = 'root';
    else if(lead) t = 'suffix';
    else if(trail) t = 'prefix';
    return { f: f, t: t };
  },
  // 变体归一：逗号 / 顿号 / 斜杠分隔，去重去连字符，最多 8 个
  normVars(v){
    const arr = Array.isArray(v) ? v : String(v==null?'':v).split(/[,，、/|]+/);
    const out = [];
    arr.forEach(x=>{
      const s = String(x==null?'':x).trim().replace(/^-+/, '').replace(/-+$/, '');
      if(s && out.indexOf(s) < 0) out.push(s);
    });
    return out.slice(0, 8);
  },
  /* 文本形态 → 行：'pre-(前)+cyt(细胞)+-ium(组织)' 这类展示串反解析，
     用于「未人工修订时」把自动识别结果填进编辑器，保证所见即所编 */
  parseText(str){
    return String(str||'').split(/[+＋]/).map(s=>s.trim()).filter(Boolean).map(seg=>{
      const m = seg.match(/^(.*?)[（(](.*)[）)]\s*$/);
      const nf = this.normForm(m ? m[1] : seg, 'root');
      if(!nf.f) return null;
      let g = m ? m[2].trim() : '';
      g = g.replace(/⇒.*$/, '').replace(/[；;]\s*$/,'').trim();   // 去掉词义后缀标记
      const row = { f: nf.f, v: [], g: g, t: nf.t };
      return row;
    }).filter(Boolean);
  },
  /* 词条 → 编辑行：人工修订优先；否则用词根库自动识别的展示文本兜底 */
  rowsFromNote(n){
    if(n && Array.isArray(n.rootsOverride) && n.rootsOverride.length){
      return n.rootsOverride.map(r=>({
        f: String((r && r.f) || '').trim(),
        v: Array.isArray(r && r.v) ? r.v.slice() : [],
        g: String((r && r.g) || '').trim(),
        t: (r && r.t) || 'root'
      })).filter(r=>r.f);
    }
    let text = '';
    if(window.RootLexicon && n && n.word){
      try{ text = RootLexicon.summaryOf(n.word, '') || ''; }catch(e){ text = ''; }
    }
    return this.parseText(text);
  },
  rowHtml(r){
    const row = r || this.blank();
    const opts = this.TYPES.map(t=>`<option value="${t.v}"${row.t === t.v ? ' selected' : ''}>${t.label}</option>`).join('');
    return `<div class="re-row">
      <input class="re-f" placeholder="myo / -ium / pre-" value="${this.esc(row.f||'')}">
      <input class="re-v" placeholder="逗号分隔" value="${this.esc((row.v||[]).join(','))}">
      <input class="re-g" placeholder="中文释义" value="${this.esc(row.g||'')}">
      <select class="re-t">${opts}</select>
      <button type="button" class="re-del" title="删除该行" onclick="RootEdit.delRow(this)">×</button>
    </div>`;
  },
  // 编辑器外壳：blockId 必须唯一（同一页面可能同时存在多个编辑器）
  blockHtml(rows, opts){
    const o = opts || {};
    const id = o.id || 're-block';
    const list = (rows && rows.length) ? rows : [this.blank()];
    return `<div class="re-block" id="${this.esc(id)}">
      <div class="re-head"><span>形态（本身）</span><span>变体</span><span>释义</span><span>性质</span><span></span></div>
      <div class="re-rows">${list.map(r=>this.rowHtml(r)).join('')}</div>
      <div class="re-foot">
        <button type="button" class="re-add" onclick="RootEdit.addRow('${this.esc(id)}')">＋ 添加一行</button>
        <span class="re-tip">${this.esc(o.tip || '形态写 -ium、pre- 会自动识别后缀/前缀；变体多个用逗号分隔')}</span>
      </div>
    </div>`;
  },
  addRow(blockId){
    const box = document.getElementById(blockId);
    const host = box && box.querySelector('.re-rows');
    if(!host) return;
    host.insertAdjacentHTML('beforeend', this.rowHtml(this.blank()));
    const last = host.lastElementChild;
    const input = last && last.querySelector('.re-f');
    if(input) input.focus();
  },
  delRow(btn){
    const row = btn && btn.closest ? btn.closest('.re-row') : null;
    if(!row) return;
    const host = row.parentElement;
    row.remove();
    if(host && !host.querySelector('.re-row')) host.insertAdjacentHTML('beforeend', this.rowHtml(this.blank()));
  },
  /* 取值 → rootsOverride 数组；全空返回 []（调用方据此恢复自动识别） */
  read(blockId){
    const box = typeof blockId === 'string' ? document.getElementById(blockId) : blockId;
    if(!box) return [];
    const out = [];
    box.querySelectorAll('.re-row').forEach(row=>{
      const fEl = row.querySelector('.re-f');
      const vEl = row.querySelector('.re-v');
      const gEl = row.querySelector('.re-g');
      const tEl = row.querySelector('.re-t');
      const rawF = fEl ? fEl.value : '';
      const rawG = gEl ? gEl.value : '';
      const rawV = vEl ? vEl.value : '';
      if(!String(rawF||'').trim() && !String(rawG||'').trim() && !String(rawV||'').trim()) return;
      const nf = this.normForm(rawF, tEl ? tEl.value : 'root');
      if(!nf.f) return;
      const item = { f: nf.f, t: nf.t };
      const g = String(rawG||'').trim();
      if(g) item.g = g;
      const vs = this.normVars(rawV);
      if(vs.length) item.v = vs;
      out.push(item);
    });
    return out;
  }
};
window.RootEdit = RootEdit;


