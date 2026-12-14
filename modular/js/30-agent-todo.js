/* [split] 源 v33 单文件尾部内联段 / 独立 agent_todo.js | v33 Agent 待办核验模块（旁路增强，不改宿主翻译链路） */
/* ============================================================================
 * Agent 待办核验模块  agent_todo.js
 * ----------------------------------------------------------------------------
 * 版本   : v1.0  (2026-12-08)
 * 定位   : 英语学习阅读器的「旁路增强模块」，为单词提供 Marvis 深度核验流程
 *
 * 设计红线（对应需求原文）：
 *   1) 原本的集中翻译方式不动 —— 本模块不修改 TransDual / 点词卡片 / 收藏 的任何逻辑
 *   2) 零侵入接入 —— 主 HTML 仅新增 1 行 <script>，所有 UI 入口由本模块 DOM 注入
 *   3) 写库统一走 DB.addNote / DB.setNoteFields —— 复用其内置广播，
 *      天然保证「修改对本项目任何场景生效」（复习体系 + 生词本 + 翻译卡片）
 *
 * 分区目录：
 *   A. Adapter    宿主能力适配层（安全探测，任一缺失只降级不崩溃）
 *   B. TaskStore  队列持久化（localStorage 'marvis:taskdock:v1'）
 *   C. Snapshot   原词信息快照采集（离线词库 / API / 词根 / 语境）
 *   D. Machine    状态机（pending → processing → review → done）
 *   E. Bridge     与本地桥接服务 127.0.0.1:8792 通信
 *   F. AgentTodo  业务层（入队 / 受理 / 采纳 / 批量）
 *   G. UI         入口注入 + 待办处理中心 + 双栏审核页
 * ========================================================================== */

(function () {
  'use strict';

  // 防重复加载（脚本可能被多次注入）
  if (window.AgentTodo && window.AgentTodo.__version === '1.0') {
    console.info('[AgentTodo] 已加载，跳过重复初始化');
    return;
  }

  /* ==========================================================================
   * A. Adapter —— 宿主能力适配层
   * --------------------------------------------------------------------------
   * 主文件的对象均为 <script> 顶层 const，同一全局词法环境下可直接引用；
   * 但为避免加载顺序问题导致 ReferenceError，统一用 typeof 探测后取值。
   * ========================================================================== */
  const A = {
    get DB() { return (typeof DB !== 'undefined') ? DB : window.DB; },
    get RootLexicon() { return (typeof RootLexicon !== 'undefined') ? RootLexicon : window.RootLexicon; },
    get LocalDict() { return (typeof LocalDict !== 'undefined') ? LocalDict : window.LocalDict; },
    get OfflineMT() { return (typeof OfflineMT !== 'undefined') ? OfflineMT : window.OfflineMT; },
    get OnlineMT() { return (typeof OnlineMT !== 'undefined') ? OnlineMT : window.OnlineMT; },
    get FreeTrans() { return (typeof FreeTrans !== 'undefined') ? FreeTrans : window.FreeTrans; },
    get Modal() { return (typeof Modal !== 'undefined') ? Modal : window.Modal; },
    get Toast() { return (typeof Toast !== 'undefined') ? Toast : window.Toast; },
    get Router() { return (typeof Router !== 'undefined') ? Router : window.Router; },
    get ReaderView() { return (typeof ReaderView !== 'undefined') ? ReaderView : window.ReaderView; },
    get WordManager() { return (typeof WordManager !== 'undefined') ? WordManager : window.WordManager; },
    // 收藏栏（生词篮）视图：卡片级「待办核验」入口需要读取 items 与 render 钩子
    get BufferView() { return (typeof BufferView !== 'undefined') ? BufferView : window.BufferView; },

    // 统一转义（与宿主 esc 口径保持一致）
    esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    },

    toast(msg) {
      try { if (this.Toast && Toast.show) return Toast.show(msg); } catch (e) {}
      console.info('[AgentTodo]', msg);
    },

    // 宿主是否已完成首屏初始化（DB 可用）
    ready() { return !!(this.DB && this.DB.data); }
  };

  /* ==========================================================================
   * B. TaskStore —— 队列持久化
   * --------------------------------------------------------------------------
   * 独立存储键，不塞进 DB.data：DB 走 localStorage 单键 JSON，
   * 待办快照文本量较大（含词根分段/语境原文），混入会推高 paperreader_data
   * 的体积并放大 QuotaExceeded 风险。独立键便于单独清理与版本迁移。
   * ========================================================================== */
  const TaskStore = {
    KEY: 'marvis:taskdock:v1',
    _mem: null,

    blank() {
      return { version: 1, tasks: [], seq: 0, bridge: { lastOk: 0, lastErr: '' } };
    },

    load() {
      if (this._mem) return this._mem;
      let d = null;
      try {
        const raw = localStorage.getItem(this.KEY);
        if (raw) d = JSON.parse(raw);
      } catch (e) {
        console.warn('[AgentTodo] 队列读取失败，将重建:', e);
      }
      if (!d || !Array.isArray(d.tasks)) d = this.blank();
      if (!d.bridge) d.bridge = { lastOk: 0, lastErr: '' };
      // 兼容旧版本：补齐缺失字段
      d.tasks.forEach(t => {
        if (!t.status) t.status = 'pending';
        if (!t.snap) t.snap = {};
        if (!t.agent) t.agent = {};
        if (!t.human) t.human = {};
        if (!t.result) t.result = { applied: false };
      });
      this._mem = d;
      return d;
    },

    // 落盘。超出配额时抛出，由调用方提示，绝不静默丢数据
    flush() {
      const d = this.load();
      try {
        localStorage.setItem(this.KEY, JSON.stringify(d));
        return { ok: true };
      } catch (e) {
        console.error('[AgentTodo] 队列落盘失败:', e);
        return { ok: false, msg: (e && e.name === 'QuotaExceededError')
          ? '本地存储已满，待办无法保存，请先清理部分办理记录'
          : ('待办保存失败：' + (e.message || e)) };
      }
    },

    all() { return this.load().tasks; },

    byStatus(st) {
      const arr = this.all().filter(t => t.status === st);
      // 统一按「时间顺序」推进：入队时间升序，保证 Agent 逐条处理顺序稳定
      arr.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      return arr;
    },

    find(id) { return this.all().find(t => t.id === id) || null; },

    findByWord(word) {
      const w = String(word || '').toLowerCase();
      // 同一单词只保留一条活动待办（done 不在此列，便于复核历史）
      return this.all().find(t => String(t.word || '').toLowerCase() === w
        && t.status !== 'done') || null;
    },

    nextId() {
      const d = this.load();
      d.seq = (d.seq || 0) + 1;
      return 'at' + Date.now() + String(d.seq).padStart(3, '0');
    },

    add(task) {
      const d = this.load();
      d.tasks.push(task);
      const r = this.flush();
      if (!r.ok) {
        // 回滚内存，避免「界面有、实际没存」
        d.tasks.pop();
        return r;
      }
      return { ok: true, task };
    },

    update(id, patch) {
      const t = this.find(id);
      if (!t) return { ok: false, msg: '待办不存在' };
      Object.assign(t, patch);
      t.updatedAt = Date.now();
      return this.flush();
    },

    remove(id) {
      const d = this.load();
      const i = d.tasks.findIndex(t => t.id === id);
      if (i < 0) return { ok: false, msg: '待办不存在' };
      d.tasks.splice(i, 1);
      return this.flush();
    },

    // 清空已办理记录（仅 done），保留在办的
    clearDone() {
      const d = this.load();
      d.tasks = d.tasks.filter(t => t.status !== 'done');
      return this.flush();
    },

    stats() {
      const s = { pending: 0, processing: 0, review: 0, done: 0, failed: 0 };
      this.all().forEach(t => { if (s[t.status] != null) s[t.status]++; });
      s.total = this.all().length;
      return s;
    }
  };

  /* ==========================================================================
   * C. Snapshot —— 原词信息快照采集
   * --------------------------------------------------------------------------
   * 采集 4 路证据，任一路失败只标注「未获取」，不阻断入队：
   *   ① offline  离线词库（LocalDict / ECDICT，本机词库，不联网）
   *   ② api      网络翻译接口（OnlineMT，不掺离线结果）
   *   ③ roots    词根词缀匹配（RootLexicon.match）
   *   ④ context  语境（原文句子 + 来源文档）
   * 设计依据：本项目「翻译准确度来自证据」——左栏必须给 Agent 完整证据链。
   * ========================================================================== */
  const Snapshot = {

    // —— ① 离线词库 ——
    async collectOffline(word) {
      const out = { ok: false, text: '', phonetic: '', tag: '', engine: '离线词库' };
      try {
        const LD = A.LocalDict;
        if (!LD || !LD.lookup) return out;
        let entry = null;
        if (LD.state === 'ready') {
          entry = LD.lookup(word);
        } else if (LD.lookupAsync) {
          // 未就绪时最多等 1200ms，与宿主点词卡片口径一致
          entry = await LD.lookupAsync(word, 1200);
        }
        if (!entry) return out;
        out.ok = true;
        out.text = entry.translation || entry.trans || '';
        out.phonetic = entry.phonetic || '';
        out.tag = entry.tag || '';
        out.pos = entry.pos || '';
        out.raw = {
          word: entry.word || word,
          translation: entry.translation || '',
          phonetic: entry.phonetic || '',
          tag: entry.tag || '',
          exchange: entry.exchange || ''
        };
      } catch (e) {
        console.warn('[AgentTodo] 离线词库采集失败:', e);
      }
      return out;
    },

    // —— ② 网络 API 翻译 ——
    async collectApi(word) {
      const out = { ok: false, text: '', engine: '', raw: null };
      try {
        const OMT = A.OnlineMT;
        if (!OMT || typeof OMT !== 'object') return out;
        // 宿主 OnlineMT 对外主入口为 translate/prefetch，按可用性择一
        let r = null;
        if (typeof OMT.translate === 'function') {
          r = await OMT.translate(word, 'auto');
        } else if (typeof OMT.query === 'function') {
          r = await OMT.query(word, 'auto');
        }
        if (!r) return out;
        const txt = (typeof r === 'string') ? r
          : (r.text || r.translation || r.result || (r.ok === false ? '' : ''));
        if (!txt) return out;
        out.ok = true;
        out.text = String(txt);
        out.engine = (r.engine || r.via || '网络API');
        out.raw = r;
      } catch (e) {
        console.warn('[AgentTodo] API 翻译采集失败:', e);
      }
      return out;
    },

    // —— ③ 词根词缀匹配 ——
    collectRoots(word) {
      const out = { ok: false, segs: [], plain: '', unmatched: [], text: '' };
      try {
        const RL = A.RootLexicon;
        if (!RL || !RL.match) return out;
        const m = RL.match(word);
        if (!m) return out;
        out.ok = true;
        out.unmatched = Array.isArray(m.unmatched) ? m.unmatched.slice() : [];
        out.full = !!m.full;
        // 宿主 match 返回：{word, segments:[{text, entry|null, matched}], hits, covered, unmatched, full}
        // 注意：segments 不直接带 label，需经 RootLexicon._label(entry, text) 换算展示形态
        // 旧版误传一个参数导致 label 变成 "undefined-"，这里补齐第二个参数并做非法值兜底
        out.segs = (m.segments || m.segs || []).map(s => {
          const e = s.entry || null;
          const raw = s.text || '';
          let label = '';
          // 词根库里存的是 '-cyt-' / '-penia' 这类带连字符写法，直接喂给 _label 会出现 '--penia'
          // 先剥掉首尾连字符，再由 _label 按前缀/后缀规则统一补连字符
          const base = e ? String(e.root || e.form || e.f || raw).replace(/^-+|-+$/g, '') : raw;
          try { if (e && RL._label) label = RL._label(e, base) || ''; } catch (err) {}
          if (!label || label.indexOf('undefined') >= 0 || label.indexOf('null') >= 0) {
            label = base || raw;
          }
          return {
            text: raw,
            matched: !!(e || s.matched),
            label: label || raw,
            meaning: e ? (e.meaning || e.g || '') : (s.meaning || ''),
            type: e ? (e.type || e.t || 'root') : (s.type || 'root'),
            variants: (e && e.variants) || s.variants || []
          };
        });
        // 与点词卡片同源的展示文本，保证左右栏口径一致
        if (RL.formatCard) {
          const fc = RL.formatCard(word);
          if (fc) { out.text = fc.plain || ''; out.hasUnmatched = !!fc.hasUnmatched; }
        }
        if (!out.text && RL.summaryOf) {
          const sm = RL.summaryOf(word);
          if (sm) out.text = sm.hintText || (sm.parts || []).join('+');
        }
      } catch (e) {
        console.warn('[AgentTodo] 词根匹配采集失败:', e);
      }
      return out;
    },

    // —— ④ 语境 ——
    // fallback：调用方已知的原文片段（如收藏栏卡片 item.context），阅读器取不到时兜底
    collectContext(word, docId, fallback) {
      const out = { ok: false, text: '', docName: '', sentence: '' };
      try {
        const RV = A.ReaderView;
        if (RV && typeof RV.getContextForWord === 'function') {
          const c = RV.getContextForWord(word);
          if (c) { out.ok = true; out.text = String(c); out.sentence = String(c); }
        }
        if (!out.text && fallback) { out.ok = true; out.text = String(fallback); out.sentence = String(fallback); }
        if (docId) {
          const DBi = A.DB;
          const doc = DBi && DBi.getDoc ? DBi.getDoc(docId) : null;
          if (doc) out.docName = doc.title || doc.name || '未命名文档';
        }
      } catch (e) {
        console.warn('[AgentTodo] 语境采集失败:', e);
      }
      return out;
    },

    /* 汇总采集。ctx 可带 { docId, source, translation, note }
     * 说明：已收藏词条的译文优先取 DB.notes 现值（词库是唯一真相源） */
    async collect(word, ctx) {
      const c = ctx || {};
      const DBi = A.DB;
      const existing = (DBi && DBi.findNote) ? DBi.findNote(word) : null;

      const [offline, api] = await Promise.all([
        this.collectOffline(word),
        this.collectApi(word).catch(() => ({ ok: false, text: '' }))
      ]);

      return {
        word: word,
        at: Date.now(),
        offline: offline,
        api: api,
        roots: this.collectRoots(word),
        context: this.collectContext(word, c.docId || (existing && existing.documentId), c.context),
        // 采集时的词库既有状态：决定采纳时「新增」还是「更新」
        existed: !!existing,
        noteId: existing ? existing.id : '',
        translation: existing ? (existing.translation || '') : (c.translation || ''),
        pos: existing ? (existing.pos || '') : '',
        rootsOverride: existing ? (existing.rootsOverride || null) : null,
        type: (existing && existing.type) || 'word',
        category: (existing && existing.category) || ''
      };
    }
  };

  /* ==========================================================================
   * D. Machine —— 状态机
   * --------------------------------------------------------------------------
   * pending(未办理) → processing(正在办理) → review(待核验) → done(已办理)
   * 失败不丢数据：置 failed 并记录原因，可重新入队。
   * ========================================================================== */
  const Machine = {
    FLOW: ['pending', 'processing', 'review', 'done'],
    LABEL: {
      pending: '未办理', processing: '正在办理',
      review: '待核验办理', done: '已办理', failed: '办理失败'
    },

    can(from, to) {
      if (from === to) return true;
      if (to === 'failed') return from !== 'done';
      const i = this.FLOW.indexOf(from), j = this.FLOW.indexOf(to);
      return i >= 0 && j >= 0 && j === i + 1;
    },

    set(id, to, extra) {
      const t = TaskStore.find(id);
      if (!t) return { ok: false, msg: '待办不存在' };
      if (!this.can(t.status, to)) {
        return { ok: false, msg: '状态不可从「' + this.LABEL[t.status] + '」直接变为「' + this.LABEL[to] + '」' };
      }
      const patch = Object.assign({ status: to }, extra || {});
      if (to === 'processing') patch.startedAt = Date.now();
      if (to === 'done') patch.finishedAt = Date.now();
      return TaskStore.update(id, patch);
    }
  };

  /* ==========================================================================
   * E. Bridge —— 本地桥接服务通信
   * --------------------------------------------------------------------------
   * 事实依据：本项目已在 file:// 下成功 fetch 到 127.0.0.1:8790 / 8791
   *（离线翻译引擎、OCR 服务），因此 fetch 本地端口方案在生产环境已被验证。
   * 本模块沿用同一模式，端口 8792（mcp_bridge/server.py）。
   * 通信不可用时不影响本地队列，仅退化为「手动推进状态」。
   * ========================================================================== */
  const Bridge = {
    BASE: 'http://127.0.0.1:8792',
    TIMEOUT: 3000,
    _online: null,
    _lastCheck: 0,

    async _fetch(path, opts) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.TIMEOUT);
      try {
        const r = await fetch(this.BASE + path, Object.assign({ signal: ctrl.signal, cache: 'no-store' }, opts || {}));
        return r;
      } finally {
        clearTimeout(timer);
      }
    },

    async health(force) {
      const now = Date.now();
      if (!force && this._online !== null && now - this._lastCheck < 10000) return this._online;
      this._lastCheck = now;
      try {
        const r = await this._fetch('/health');
        const j = await r.json();
        // 桥接服务 /health 返回 {status:'ok'}，兼容 ok:true 两种写法
        this._online = !!(j && (j.ok === true || j.status === 'ok'));
      } catch (e) {
        this._online = false;
      }
      try {
        const d = TaskStore.load();
        d.bridge = { lastOk: this._online ? now : (d.bridge && d.bridge.lastOk) || 0, lastErr: this._online ? '' : '连不上 127.0.0.1:8792' };
        TaskStore.flush();
      } catch (e) {}
      return this._online;
    },

    // 把一条待办推送进桥接队列，供 Marvis 读取处理
    async submit(task) {
      try {
        const body = {
          rid: task.id,
          text: task.snap && task.snap.context ? (task.snap.context.text || task.word) : task.word,
          word: task.word,
          context: (task.snap && task.snap.context && task.snap.context.text) || '',
          docId: task.docId || '',
          // 证据包：与左栏完全一致的全量词条信息，供 Marvis 核验时逐项对照
          // 结构统一为对象，避免下游再做类型判断（旧版为纯字符串）
          evidence: (function () {
            const s = task.snap || {};
            const off = s.offline || {};
            const api = s.api || {};
            const rt = s.roots || {};
            const cx = s.context || {};
            return {
              offline: {
                ok: !!off.ok,
                text: off.text || '',
                phonetic: off.phonetic || '',
                pos: off.pos || '',
                tag: off.tag || '',
                engine: off.engine || '离线词库',
                raw: off.raw || null
              },
              api: {
                ok: !!api.ok,
                text: api.text || '',
                engine: api.engine || ''
              },
              roots: {
                ok: !!rt.ok,
                text: rt.text || '',
                plain: rt.plain || '',
                segs: (rt.segs || []).map(function (g) {
                  return { text: g.text || '', matched: !!g.matched, label: g.label || '', meaning: g.meaning || '', type: g.type || '' };
                }),
                unmatched: rt.unmatched || []
              },
              context: {
                text: cx.text || '',
                docId: task.docId || '',
                docName: task.docName || ''
              },
              existed: !!s.existed,
              note: s.existed ? {
                translation: s.translation || '',
                pos: s.pos || '',
                rootsOverride: s.rootsOverride || null,
                noteId: s.noteId || ''
              } : null
            };
          })()
        };
        const r = await this._fetch('/api/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const j = await r.json();
        if (j && j.ok) return { ok: true, requestId: j.requestId };
        return { ok: false, msg: (j && j.error) || '桥接服务拒绝了请求' };
      } catch (e) {
        return { ok: false, msg: '桥接服务不可用（' + (e.message || e) + '）' };
      }
    },

    // 拉取桥接侧已产出的结果，回填待办
    async pullResult(rid) {
      try {
        const r = await this._fetch('/api/result?rid=' + encodeURIComponent(rid));
        const j = await r.json();
        return j || { status: 'unknown' };
      } catch (e) {
        return { status: 'unknown', error: String(e.message || e) };
      }
    },

    // 批量同步本地 pending → 8792（Marvis「处理待办」时读的是这一侧）
    async syncPending() {
      const ok = await this.health();
      if (!ok) return { ok: false, synced: 0, msg: '桥接服务未启动' };
      const list = TaskStore.byStatus('pending');
      let n = 0;
      for (const t of list) {
        if (t.submittedAt) continue;          // 已提交过，不重复占坑
        const r = await this.submit(t);
        if (r.ok) {
          n++;
          TaskStore.update(t.id, { submittedAt: Date.now(), requestId: r.requestId || '' });
        }
      }
      return { ok: true, synced: n };
    },

    /* ---------------------------------------------------------------
     * 轮询回填：把 Marvis 侧的「认领 / 完成」状态同步回本地四列
     *   队列 status=processing → 本地 pending 转 processing（移到「正在办理」）
     *   队列 status=done       → 写入 agent 结果并转 review（移到「待核验办理」）
     *   队列 status=expired/failed → 打标记，保留在未办理等人工处理
     * --------------------------------------------------------------- */
    async pollOnce() {
      const list = TaskStore.all().filter(t =>
        t.submittedAt && (t.status === 'pending' || t.status === 'processing'));
      if (!list.length) return { ok: true, changed: 0 };
      const online = await this.health();
      if (!online) return { ok: false, changed: 0, msg: '桥接服务未启动' };

      let changed = 0;
      for (const t of list) {
        let j = null;
        try { j = await this.pullResult(t.id); } catch (e) { continue; }
        if (!j || !j.status) continue;
        const st = j.status;

        if (st === 'processing') {
          if (t.status === 'pending') {
            const r = Machine.set(t.id, 'processing');
            if (r && r.ok !== false) changed++;
          }
        } else if (st === 'done' && j.result) {
          if (t.status === 'pending') Machine.set(t.id, 'processing');
          // 兼容两种回写载荷：
          //   A) { by, result:{translation,...} }         —— 标准
          //   B) { by, result:{ by, result:{...} } }      —— 外部脚本多包一层时自动解包
          let payload = j.result;
          if (payload && payload.result && typeof payload.result === 'object'
              && !payload.translation && !payload.rootsOverride) {
            payload = Object.assign({ by: payload.by || j.by || 'marvis' }, payload.result);
          } else {
            payload = Object.assign({ by: j.by || 'marvis' }, payload);
          }
          const r = AgentTodo.submitReview(t.id, payload);
          if (r && r.ok !== false) changed++;
        } else if (st === 'expired' || st === 'failed') {
          TaskStore.update(t.id, { bridgeError: st });
        }
      }

      if (changed) {
        try { UI.refresh(); A.toast('Marvis 已更新 ' + changed + ' 条待办'); } catch (e) {}
      }
      return { ok: true, changed: changed };
    },

    // 定时轮询（页面隐藏时自动暂停，避免无效请求）
    startPoll() {
      if (this._timer) return;
      const tick = async () => {
        if (document.hidden) return;
        try { await this.pollOnce(); } catch (e) {}
      };
      this._timer = setInterval(tick, 8000);
      setTimeout(tick, 1500);
    },

    stopPoll() {
      if (this._timer) { clearInterval(this._timer); this._timer = null; }
    }
  };

  /* ==========================================================================
   * F. AgentTodo —— 业务层
   * --------------------------------------------------------------------------
   * 职责：入队 / 受理 / 回填核验结果 / 采纳写库 / 批量采纳
   * 写库原则（需求原文）：
   *   · 未收藏词 → 采纳后直接存入单词库（含词根修改）
   *   · 已收藏词 → 采纳后直接修改原词条信息
   *   · 所有修改必须对项目任何场景生效
   * 实现依据：DB.setNoteFields 内部已广播
   *   ReviewSystem.onNoteChanged(n,true) + WordManager.syncViews()
   *   → 复习体系 / 生词本 / 点词卡片全部按新库重渲染，无需额外处理
   * ========================================================================== */
  const AgentTodo = {
    __version: '1.0',
    STORE: TaskStore,
    SNAPSHOT: Snapshot,
    MACHINE: Machine,
    BRIDGE: Bridge,

    /* ---------------------------------------------------------------
     * F1. 入队
     * ctx: { source, docId, translation, silent }
     *   source 取值：translate-card / wordbook / detail / freetrans / manual
     * --------------------------------------------------------------- */
    async enqueue(word, ctx) {
      const w = String(word || '').trim();
      if (!w) return { ok: false, msg: '单词为空' };
      const c = ctx || {};

      // 去重：同一单词只允许一条在办待办（避免重复占用审核队列）
      const dup = TaskStore.findByWord(w);
      if (dup) {
        return { ok: false, dup: true, msg: '「' + w + '」已在待办中（' + Machine.LABEL[dup.status] + '）' };
      }

      // 采集快照：4 路证据并行，任一路失败只标注，不阻断
      let snap;
      try {
        snap = await Snapshot.collect(w, c);
      } catch (e) {
        console.error('[AgentTodo] 快照采集异常:', e);
        snap = { word: w, at: Date.now(), offline: { ok: false }, api: { ok: false },
                 roots: { ok: false, segs: [] }, context: { ok: false, text: '' },
                 existed: false, noteId: '', translation: c.translation || '' };
      }

      const task = {
        id: TaskStore.nextId(),
        word: w,
        status: 'pending',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        source: c.source || 'manual',
        docId: c.docId || '',
        docName: (snap.context && snap.context.docName) || '',
        snap: snap,
        agent: {},   // 由 Marvis 回填
        human: {},   // 用户修改后
        result: { applied: false }
      };

      const r = TaskStore.add(task);
      if (!r.ok) return r;

      // 异步推送桥接（不阻塞用户操作）
      this._pushQuiet(task);

      // 任何已打开的 UI 立即刷新
      UI.refresh();

      if (!c.silent) {
        A.toast('已加入 Agent 待办核验：' + w
          + (snap.existed ? '（已在词库，采纳后更新原词条）' : '（采纳后存入词库）'));
      }
      return { ok: true, task: task, existed: snap.existed };
    },

    // 静默推送桥接，失败不影响本地队列
    async _pushQuiet(task) {
      try {
        const online = await Bridge.health();
        if (!online) return;
        const r = await Bridge.submit(task);
        if (r.ok) TaskStore.update(task.id, { submittedAt: Date.now(), requestId: r.requestId || '' });
        UI.refresh();
      } catch (e) { /* 静默 */ }
    },

    /* ---------------------------------------------------------------
     * F2. 受理：pending → processing
     * 需求：Agent 说「处理待办」后按时间顺序一条一条处理，
     *       第一步就是把正在处理的单词从未办理放到正在办理列
     * --------------------------------------------------------------- */
    startByOrder(limit) {
      const list = TaskStore.byStatus('pending').slice(0, limit || 1);
      return list.map(t => {
        const r = Machine.set(t.id, 'processing');
        return { id: t.id, word: t.word, ok: r.ok, msg: r.msg };
      });
    },

    /* ---------------------------------------------------------------
     * F3. 回填核验结果：processing → review
     * payload: { translation, pos, rootsOverride:[{f,v,g,t}], reason,
     *            rootLibOps:[{op:'add'|'update', id?, root, variants, meaning, type}] }
     * Agent 拥有词根修改权限：既可在词条级 rootsOverride 改，
     * 也可通过 rootLibOps 提出词根库变更（后者需用户勾选才落库，防止波及全库）
     * --------------------------------------------------------------- */
    submitReview(id, payload) {
      const t = TaskStore.find(id);
      if (!t) return { ok: false, msg: '待办不存在' };
      const p = payload || {};
      const agent = {
        translation: String(p.translation || '').trim(),
        pos: String(p.pos || '').trim(),
        rootsOverride: Array.isArray(p.rootsOverride) ? p.rootsOverride : null,
        reason: String(p.reason || ''),
        rootLibOps: Array.isArray(p.rootLibOps) ? p.rootLibOps : [],
        confidence: (typeof p.confidence === 'number') ? p.confidence : null,
        at: Date.now(),
        by: p.by || 'marvis'
      };
      // 人工初始值 = Agent 结果（用户可在此基础上改）
      const human = {
        translation: agent.translation,
        pos: agent.pos,
        rootsOverride: agent.rootsOverride ? JSON.parse(JSON.stringify(agent.rootsOverride)) : null,
        rootLibOps: agent.rootLibOps.map(x => Object.assign({ checked: true }, x)),
        dirty: false
      };
      const r = Machine.set(id, 'review', { agent: agent, human: human });
      UI.refresh();
      return r;
    },

    // 用户修改审核页内容（不落库，仅暂存）
    patchHuman(id, patch) {
      const t = TaskStore.find(id);
      if (!t) return { ok: false };
      t.human = Object.assign({}, t.human || {}, patch, { dirty: true });
      return TaskStore.flush();
    },

    /* ---------------------------------------------------------------
     * F4. 采纳写库（核心）
     * 返回 { ok, action:'insert'|'update', noteId, msg }
     * --------------------------------------------------------------- */
    applyToLibrary(id) {
      const t = TaskStore.find(id);
      if (!t) return { ok: false, msg: '待办不存在' };
      if (t.status !== 'review') return { ok: false, msg: '只有「待核验」的待办才能采纳' };

      const DBi = A.DB;
      if (!DBi || !DBi.data) return { ok: false, msg: '词库未就绪' };

      const h = t.human || {};
      const g = t.agent || {};
      const word = t.word;
      // 已有词条快照：用于「空值保护」——采用时若人工/Agent 未给出有效值，
      // 不得把已收藏词条原有的释义/词性清空（避免误采纳造成数据丢失）
      const existingNote = DBi.findNote ? DBi.findNote(word) : null;
      let finalTrans = String(h.translation != null ? h.translation : (g.translation || '')).trim();
      if (!finalTrans && existingNote && existingNote.translation) finalTrans = String(existingNote.translation).trim();
      let finalPos = String(h.pos != null ? h.pos : (g.pos || '')).trim();
      if (!finalPos && existingNote && existingNote.pos) finalPos = String(existingNote.pos).trim();
      let finalRoots = h.rootsOverride != null ? h.rootsOverride : (g.rootsOverride || null);
      // 词根空值保护：仅当用户显式选择「恢复自动识别」(rootsReset) 时才清空已有人工词根
      if ((!finalRoots || (Array.isArray(finalRoots) && !finalRoots.length))
        && h.rootsReset !== true
        && existingNote && Array.isArray(existingNote.rootsOverride) && existingNote.rootsOverride.length) {
        finalRoots = JSON.parse(JSON.stringify(existingNote.rootsOverride));
      }
      // 清洗：去掉空形态，保持 RootEdit 口径 {f,v[],g,t}
      if (Array.isArray(finalRoots)) {
        finalRoots = finalRoots
          .filter(r => r && String(r.f || '').trim())
          .map(r => ({
            f: String(r.f || '').trim(),
            v: Array.isArray(r.v) ? r.v.filter(x => String(x || '').trim()) : [],
            g: String(r.g || '').trim(),
            t: (r.t === 'prefix' || r.t === 'suffix') ? r.t : 'root'
          }));
        if (!finalRoots.length) finalRoots = null;
      } else {
        finalRoots = null;
      }

      // —— 词根库变更（Agent 提议、用户勾选）——
      const libOps = (h.rootLibOps || []).filter(x => x && x.checked);
      const libResult = [];
      libOps.forEach(op => {
        try {
          const RL = A.RootLexicon;
          if (!RL) return;
          if (op.op === 'add' && RL.add) {
            const r = RL.add({ root: op.root, variants: op.variants || [], meaning: op.meaning || '', type: op.type || 'root' });
            libResult.push({ op: 'add', root: op.root, ok: !!(r && r.ok), msg: r && r.msg });
          } else if (op.op === 'update' && op.id && RL.update) {
            const r = RL.update(op.id, { root: op.root, variants: op.variants, meaning: op.meaning, type: op.type });
            libResult.push({ op: 'update', root: op.root, ok: !!(r && r.ok), msg: r && r.msg });
          }
        } catch (e) {
          libResult.push({ op: op.op, root: op.root, ok: false, msg: String(e.message || e) });
        }
      });

      // —— 写词条 ——
      let action = 'update', noteId = '', note = null;
      try {
        const existing = existingNote;
        if (!existing) {
          // 未收藏 → 直接存入单词库
          const ctxText = (t.snap && t.snap.context && t.snap.context.text) || '';
          note = DBi.addNote(word, finalTrans, ctxText, t.docId || '', (t.snap && t.snap.type) || 'word', null);
          noteId = note && note.id;
          action = 'insert';
        } else {
          note = existing;
          noteId = existing.id;
          action = 'update';
        }
        // 统一入口写入 释义 / 词性 / 词根覆盖
        // 说明：setNoteFields 内部会广播 ReviewSystem + WordManager，
        //      即「对本项目任何场景生效」由宿主既有机制保证
        const w2 = DBi.setNoteFields(noteId, {
          translation: finalTrans,
          pos: finalPos,
          rootsOverride: finalRoots || []
        });
        if (w2 && w2.ok === false) throw new Error(w2.msg || '写入失败');
      } catch (e) {
        console.error('[AgentTodo] 采纳写库失败:', e);
        return { ok: false, msg: '写入词库失败：' + (e.message || e) };
      }

      // —— 状态推进 ——
      const r = Machine.set(id, 'done', {
        result: {
          applied: true,
          at: Date.now(),
          action: action,
          noteId: noteId,
          translation: finalTrans,
          pos: finalPos,
          rootsOverride: finalRoots,
          libResult: libResult
        }
      });

      // 确保全局视图一致（双保险：宿主广播 + 本模块显式同步）
      try { UI.syncBufferItem(word, note); } catch (e) {}
      try { if (window.WordManager && WordManager.syncViews) WordManager.syncViews(); } catch (e) {}
      try { if (window.ReviewSystem && ReviewSystem.refresh) ReviewSystem.refresh(); } catch (e) {}
      try { if (window.RootLexicon && RootLexicon.notify) RootLexicon.notify({ word: word }); } catch (e) {}

      UI.refresh();
      return {
        ok: r.ok, action: action, noteId: noteId,
        msg: (action === 'insert' ? '已存入单词库' : '已更新原词条') + '：' + word
      };
    },

    // 批量采纳：多选后一次办理
    applyBatch(ids) {
      const list = (ids || []).filter(Boolean);
      if (!list.length) return { ok: false, msg: '未选择待办' };
      const ok = [], fail = [];
      list.forEach(id => {
        const r = this.applyToLibrary(id);
        (r.ok ? ok : fail).push(r.ok ? (r.msg || id) : (id + '：' + (r.msg || '失败')));
      });
      return { ok: fail.length === 0, okCount: ok.length, failCount: fail.length, okList: ok, failList: fail };
    },

    /* ---------------------------------------------------------------
     * F5. 撤回 / 重办 / 删除
     * --------------------------------------------------------------- */
    reopen(id) {
      const t = TaskStore.find(id);
      if (!t) return { ok: false, msg: '待办不存在' };
      return TaskStore.update(id, { status: 'pending', submittedAt: 0, requestId: '', agent: {}, human: {} });
    },

    drop(id) { return TaskStore.remove(id); },

    isWordInQueue(word) {
      const t = TaskStore.findByWord(word);
      return t ? t.status : null;
    }
  };

  /* ==========================================================================
   * G. UI —— 入口注入 + 待办处理中心 + 双栏审核页
   * --------------------------------------------------------------------------
   * 全部由本模块自建 DOM（独立 overlay），不改动宿主任何既有元素结构：
   *   · 首页：topbar 追加「待办处理中心」按钮
   *   · 翻译卡/详情页：#modal-box 变化时向 .modal-actions 追加「加入待办」按钮
   *   · 自由翻译悬浮窗：.ft-window 标题栏追加「待办」入口
   *   · 词库：WordManager 表格内注入「待办」入口
   * ========================================================================== */
  const esc = A.esc.bind(A);

  const CSS = `
  .at-overlay{position:fixed;inset:0;background:rgba(15,18,24,.55);z-index:9600;display:none;align-items:center;justify-content:center;padding:24px;}
  .at-overlay.open{display:flex;}
  .at-center{background:var(--bg,#fff);color:var(--text,#1c2029);border:1px solid var(--border,#dfe3ea);border-radius:14px;width:min(1180px,96vw);height:min(760px,92vh);display:flex;flex-direction:column;box-shadow:0 18px 60px rgba(0,0,0,.28);overflow:hidden;}
  .at-center-head{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--border,#dfe3ea);flex:0 0 auto;}
  .at-center-head h3{margin:0;font-size:16px;font-weight:700;}
  .at-center-head .at-stat{font-size:12px;color:#8a93a3;font-weight:400;margin-left:4px;}
  .at-center-head .at-sp{flex:1;}
  .at-cols{flex:1;display:grid;grid-template-columns:repeat(4,1fr);gap:0;overflow:hidden;}
  .at-col{border-right:1px solid var(--border,#dfe3ea);display:flex;flex-direction:column;min-width:0;overflow:hidden;}
  .at-col:last-child{border-right:none;}
  .at-col-head{padding:10px 12px;font-size:13px;font-weight:600;display:flex;align-items:center;gap:6px;border-bottom:1px solid var(--border,#dfe3ea);flex:0 0 auto;background:rgba(127,127,127,.04);}
  .at-col-head .n{background:var(--primary,#3b6ef0);color:#fff;border-radius:9px;padding:1px 7px;font-size:11px;font-weight:700;}
  .at-col-head .n.zero{background:#c3c9d4;}
  .at-col-body{flex:1;overflow-y:auto;padding:8px;}
  .at-empty{color:#9aa3b2;font-size:12px;text-align:center;padding:24px 8px;line-height:1.7;}
  .at-card{border:1px solid var(--border,#dfe3ea);border-radius:9px;padding:9px 10px;margin-bottom:7px;background:var(--bg,#fff);cursor:pointer;transition:.14s;position:relative;}
  .at-card:hover{border-color:var(--primary,#3b6ef0);box-shadow:0 2px 10px rgba(59,110,240,.12);}
  .at-card .w{font-weight:700;font-size:14px;color:var(--primary,#3b6ef0);word-break:break-all;}
  .at-card .t{font-size:12px;color:#6b7484;margin-top:3px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.5;}
  .at-card .m{font-size:11px;color:#9aa3b2;margin-top:5px;display:flex;gap:6px;flex-wrap:wrap;}
  .at-tag{background:rgba(127,127,127,.12);border-radius:5px;padding:1px 5px;}
  .at-tag.ok{background:rgba(34,164,94,.14);color:#1c8a4f;}
  .at-tag.no{background:rgba(220,60,60,.12);color:#c33;}
  .at-card .at-ck{position:absolute;top:8px;right:8px;width:15px;height:15px;cursor:pointer;}
  .at-card.done{opacity:.72;}
  .at-rvb{width:min(1120px,97vw);height:min(800px,93vh);background:var(--bg,#fff);border-radius:14px;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--border,#dfe3ea);box-shadow:0 18px 60px rgba(0,0,0,.3);}
  .at-rv-head{display:flex;align-items:center;gap:10px;padding:13px 18px;border-bottom:1px solid var(--border,#dfe3ea);flex:0 0 auto;}
  .at-rv-head .word{font-size:17px;font-weight:700;color:var(--primary,#3b6ef0);}
  .at-rv-body{flex:1;display:grid;grid-template-columns:1fr 1fr;overflow:hidden;}
  .at-pane{overflow-y:auto;padding:14px 16px;min-width:0;}
  .at-pane.left{border-right:1px solid var(--border,#dfe3ea);background:rgba(127,127,127,.03);}
  .at-sec{margin-bottom:15px;}
  .at-sec h5{margin:0 0 6px;font-size:12px;font-weight:700;color:#5b6472;letter-spacing:.3px;display:flex;align-items:center;gap:6px;}
  .at-sec h5 .badge{font-size:10px;font-weight:500;padding:1px 6px;border-radius:5px;background:rgba(127,127,127,.14);color:#6b7484;}
  .at-sec .val{font-size:13px;line-height:1.7;color:var(--text,#1c2029);word-break:break-word;background:var(--bg,#fff);border:1px solid var(--border,#dfe3ea);border-radius:7px;padding:8px 10px;min-height:34px;}
  .at-sec .val.miss{color:#aab1bd;font-style:italic;}
  .at-sec .ctx{font-size:13px;line-height:1.8;background:rgba(59,110,240,.05);border-left:3px solid var(--primary,#3b6ef0);padding:8px 10px;border-radius:0 7px 7px 0;}
  .at-seg{display:inline-block;padding:1px 3px;border-radius:4px;margin:0 1px;}
  .at-seg.hit{background:rgba(34,164,94,.16);box-shadow:inset 0 -2px 0 rgba(34,164,94,.5);}
  .at-seg.miss{background:rgba(220,60,60,.1);box-shadow:inset 0 -2px 0 rgba(220,60,60,.35);}
  .at-in,.at-ta,.at-sel{width:100%;box-sizing:border-box;border:1px solid var(--border,#dfe3ea);border-radius:7px;padding:7px 9px;font-size:13px;font-family:inherit;background:var(--bg,#fff);color:var(--text,#1c2029);}
  .at-ta{resize:vertical;min-height:62px;line-height:1.6;}
  .at-in:focus,.at-ta:focus{outline:none;border-color:var(--primary,#3b6ef0);box-shadow:0 0 0 3px rgba(59,110,240,.1);}
  .at-rootrow{display:grid;grid-template-columns:76px 1fr 1fr 62px 26px;gap:5px;margin-bottom:5px;align-items:center;}
  .at-rootrow .at-in{padding:5px 7px;font-size:12px;}
  .at-rootrow .at-sel{padding:5px 4px;font-size:12px;}
  .at-del{border:none;background:rgba(220,60,60,.1);color:#c33;border-radius:6px;height:26px;cursor:pointer;font-size:14px;line-height:1;}
  .at-del:hover{background:rgba(220,60,60,.2);}
  .at-rv-foot{flex:0 0 auto;padding:11px 18px;border-top:1px solid var(--border,#dfe3ea);display:flex;gap:9px;align-items:center;background:rgba(127,127,127,.03);}
  .at-rv-foot .at-sp{flex:1;}
  .at-btn{border:1px solid var(--border,#dfe3ea);background:var(--bg,#fff);color:var(--text,#1c2029);border-radius:8px;padding:7px 14px;font-size:13px;cursor:pointer;font-family:inherit;transition:.14s;}
  .at-btn:hover{border-color:var(--primary,#3b6ef0);color:var(--primary,#3b6ef0);}
  .at-btn.pri{background:var(--primary,#3b6ef0);border-color:var(--primary,#3b6ef0);color:#fff;font-weight:600;}
  .at-btn.pri:hover{filter:brightness(1.08);color:#fff;}
  .at-btn:disabled{opacity:.5;cursor:not-allowed;}
  .at-hint{font-size:11px;color:#9aa3b2;}
  .at-libop{display:flex;gap:7px;align-items:flex-start;font-size:12px;padding:6px 8px;border:1px dashed rgba(220,150,30,.4);border-radius:7px;margin-bottom:5px;background:rgba(240,180,60,.06);}
  .at-libop input{margin-top:2px;}
  .at-busy{opacity:.6;pointer-events:none;}
  /* 收藏栏（.buffer-item 卡片）内的待办核验入口：贴合宿主 .buffer-actions 按钮尺寸 */
  .at-buf-btn{padding:3px 10px;font-size:12px;border-radius:6px;border:1px solid var(--border,#dfe3ea);
    background:var(--surface-2,#f5f7fa);color:var(--primary,#3b6ef0);cursor:pointer;line-height:1.5;}
  .at-buf-btn:hover{background:rgba(59,110,240,.1);}
  .at-buf-btn[disabled]{opacity:.65;cursor:default;color:var(--text-3,#9aa3b2);border-color:var(--border,#dfe3ea);background:transparent;}
  @media (max-width:900px){
    .at-cols{grid-template-columns:1fr 1fr;}
    .at-rv-body{grid-template-columns:1fr;}
    .at-pane.left{border-right:none;border-bottom:1px solid var(--border,#dfe3ea);}
  }
  `;

  /* ------------------------------ 状态（UI 私有） ------------------------------ */
  const _ui = {
    centerOpen: false,
    reviewId: null,
    checked: new Set(),     // 批量采纳勾选
    injected: { home: false, ft: false }
  };

  const UI = {

    /* ---------------------- G1. 样式注入 ---------------------- */
    injectCSS() {
      if (document.getElementById('at-style')) return;
      const st = document.createElement('style');
      st.id = 'at-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    },

    /* ---------------------- G2. 待办处理中心 ---------------------- */
    ensureCenter() {
      if (document.getElementById('at-center-overlay')) return;
      const el = document.createElement('div');
      el.id = 'at-center-overlay';
      el.className = 'at-overlay';
      el.innerHTML =
        '<div class="at-center">' +
          '<div class="at-center-head">' +
            '<h3>🧪 待办处理中心</h3>' +
            '<span class="at-stat" id="at-center-stat"></span>' +
            '<span class="at-sp"></span>' +
            '<button class="at-btn" id="at-sync-btn" title="把未办理的待办推送到本地桥接服务 127.0.0.1:8792，供 Marvis 读取">🔗 同步给 Marvis</button>' +
            '<button class="at-btn pri" id="at-batch-btn" disabled>✅ 批量采纳选中</button>' +
            '<button class="at-btn" id="at-close-btn">关闭</button>' +
          '</div>' +
          '<div class="at-cols">' +
            this._colHtml('pending', '未办理单词') +
            this._colHtml('processing', '正在办理') +
            this._colHtml('review', '待核验办理') +
            this._colHtml('done', '已办理 / 记录') +
          '</div>' +
        '</div>';
      document.body.appendChild(el);

      // 点击遮罩关闭
      el.addEventListener('click', (e) => { if (e.target === el) this.closeCenter(); });
      el.querySelector('#at-close-btn').onclick = () => this.closeCenter();
      el.querySelector('#at-sync-btn').onclick = () => this._onSync();
      el.querySelector('#at-batch-btn').onclick = () => this._onBatchApply();
    },

    _colHtml(st, title) {
      return '<div class="at-col" data-st="' + st + '">' +
        '<div class="at-col-head">' + esc(title) +
          '<span class="n zero" id="at-n-' + st + '">0</span></div>' +
        '<div class="at-col-body" id="at-body-' + st + '"></div>' +
      '</div>';
    },

    openCenter() {
      this.injectCSS();
      this.ensureCenter();
      document.getElementById('at-center-overlay').classList.add('open');
      _ui.centerOpen = true;
      this.refresh();
    },

    closeCenter() {
      const el = document.getElementById('at-center-overlay');
      if (el) el.classList.remove('open');
      _ui.centerOpen = false;
    },

    /* ---------------------- G3. 刷新 ---------------------- */
    refresh() {
      if (!_ui.centerOpen) return;
      const stat = TaskStore.stats();
      const stEl = document.getElementById('at-center-stat');
      if (stEl) {
        stEl.textContent = '未办理 ' + stat.pending + ' · 办理中 ' + stat.processing
          + ' · 待核验 ' + stat.review + ' · 已办理 ' + stat.done;
      }
      ['pending', 'processing', 'review', 'done'].forEach(st => this._renderCol(st));
      this._syncBatchBtn();
    },

    _renderCol(st) {
      const body = document.getElementById('at-body-' + st);
      const nEl = document.getElementById('at-n-' + st);
      if (!body) return;
      const list = TaskStore.byStatus(st);
      if (nEl) { nEl.textContent = list.length; nEl.className = 'n' + (list.length ? '' : ' zero'); }

      if (!list.length) {
        const tips = {
          pending: '还没有待办。<br>在收藏卡片、单词详情页、词库或自由翻译悬浮窗里点「加入 Agent 待办核验」。',
          processing: 'Agent 尚未开始办理。<br>对 Marvis 说「处理待办」即可按时间顺序逐条推进。',
          review: '暂无待核验结果。<br>Agent 办完会自动进入此列。',
          done: '还没有办理记录。'
        };
        body.innerHTML = '<div class="at-empty">' + tips[st] + '</div>';
        return;
      }

      body.innerHTML = list.map(t => {
        const snap = t.snap || {};
        const offOk = snap.offline && snap.offline.ok;
        const apiOk = snap.api && snap.api.ok;
        const rtOk = snap.roots && snap.roots.ok;
        const trans = (t.human && t.human.translation) || (t.agent && t.agent.translation)
          || (snap.translation || '') || (offOk ? snap.offline.text : '');
        const time = new Date(t.createdAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        const ck = st === 'review'
          ? '<input type="checkbox" class="at-ck" data-id="' + t.id + '"' + (_ui.checked.has(t.id) ? ' checked' : '') + '>'
          : '';
        return '<div class="at-card' + (st === 'done' ? ' done' : '') + '" data-id="' + t.id + '">' +
          ck +
          '<div class="w">' + esc(t.word) + '</div>' +
          '<div class="t">' + esc(String(trans || '（暂无译文）').slice(0, 80)) + '</div>' +
          '<div class="m">' +
            '<span class="at-tag">' + esc(t.source || 'manual') + '</span>' +
            '<span class="at-tag' + (offOk ? ' ok' : ' no') + '">词库' + (offOk ? '✓' : '✗') + '</span>' +
            '<span class="at-tag' + (apiOk ? ' ok' : ' no') + '">API' + (apiOk ? '✓' : '✗') + '</span>' +
            '<span class="at-tag' + (rtOk ? ' ok' : ' no') + '">词根' + (rtOk ? '✓' : '✗') + '</span>' +
            '<span class="at-tag">' + esc(time) + '</span>' +
            (st === 'done' && t.result && t.result.action
              ? '<span class="at-tag ok">' + (t.result.action === 'insert' ? '已入库' : '已更新') + '</span>' : '') +
          '</div>' +
        '</div>';
      }).join('');

      // 卡片点击：review → 审核页；pending/processing → 提示；done → 只读回看
      body.querySelectorAll('.at-card').forEach(card => {
        card.onclick = (e) => {
          if (e.target && e.target.classList.contains('at-ck')) return;
          const id = card.getAttribute('data-id');
          if (st === 'review' || st === 'done') this.openReview(id, st === 'done');
          else {
            const t = TaskStore.find(id);
            A.toast('「' + (t ? t.word : '') + '」' + Machine.LABEL[st] + '，对 Marvis 说「处理待办」开始办理');
          }
        };
      });

      body.querySelectorAll('.at-ck').forEach(ck => {
        ck.onchange = () => {
          const id = ck.getAttribute('data-id');
          if (ck.checked) _ui.checked.add(id); else _ui.checked.delete(id);
          this._syncBatchBtn();
        };
      });
    },

    _syncBatchBtn() {
      const btn = document.getElementById('at-batch-btn');
      if (!btn) return;
      const n = _ui.checked.size;
      btn.disabled = n === 0;
      btn.textContent = n ? ('✅ 批量采纳选中（' + n + '）') : '✅ 批量采纳选中';
    },

    /* ---------------------- G4. 批量采纳 ---------------------- */
    _onBatchApply() {
      const ids = Array.from(_ui.checked);
      if (!ids.length) return;
      if (!confirm('确认采纳选中的 ' + ids.length + ' 条核验结果并写入词库？\n\n采纳后：未收藏的词会存入单词库，已收藏的词会更新原词条，修改立即全项目生效。')) return;
      const r = AgentTodo.applyBatch(ids);
      _ui.checked.clear();
      this.refresh();
      if (r.ok) A.toast('已采纳 ' + r.okCount + ' 条，全部写入词库');
      else A.toast('采纳完成：成功 ' + r.okCount + ' 条，失败 ' + r.failCount + ' 条');
    },

    /* ---------------------- G5. 同步桥接 ---------------------- */
    async _onSync() {
      const btn = document.getElementById('at-sync-btn');
      if (btn) { btn.disabled = true; btn.textContent = '同步中…'; }
      const r = await Bridge.syncPending();
      if (btn) { btn.disabled = false; btn.textContent = '🔗 同步给 Marvis'; }
      if (!r.ok) A.toast('同步失败：' + r.msg + '（本地队列不受影响，可先启动桥接服务）');
      else A.toast(r.synced ? ('已推送 ' + r.synced + ' 条待办，可对 Marvis 说「处理待办」') : '没有需要新推送的待办');
    },

    /* ---------------------- G6/G7 具体实现见 UI 对象外部赋值 ---------------------- */
  };

  /* ==========================================================================
   * G6. 双栏审核页
   * --------------------------------------------------------------------------
   * 左：原词信息（离线词库 + API + 词根匹配 + 语境）——只读证据
   * 右：Agent 核验结果 —— 全部可编辑（含词根），用户改完点「采用」
   * 一对一对应：左右两侧章节顺序与标题保持一致
   * ========================================================================== */

  UI._leftHtml = function (t) {
    const s = t.snap || {};
    const off = s.offline || {}, api = s.api || {}, rt = s.roots || {}, ct = s.context || {};
    const H = [];

    H.push('<div class="at-sec"><h5>① 离线词库翻译 <span class="badge">LocalDict / ECDICT</span></h5>');
    if (off.ok) {
      H.push('<div class="val">' + esc(off.text || '（该词无词库释义）'));
      if (off.phonetic) H.push('<div style="color:#8a93a3;font-size:12px;margin-top:3px">/' + esc(off.phonetic) + '/</div>');
      if (off.tag) H.push('<div style="color:#8a93a3;font-size:11px;margin-top:2px">' + esc(off.tag) + '</div>');
      H.push('</div>');
    } else {
      H.push('<div class="val miss">未获取到离线词库释义</div>');
    }
    H.push('</div>');

    H.push('<div class="at-sec"><h5>② 网络 API 翻译 <span class="badge">' + esc(api.engine || 'API') + '</span></h5>');
    H.push(api.ok
      ? '<div class="val">' + esc(api.text) + '</div>'
      : '<div class="val miss">未获取到 API 译文（可能未配置或网络不可用）</div>');
    H.push('</div>');

    H.push('<div class="at-sec"><h5>③ 词根匹配结果 <span class="badge">RootLexicon</span></h5>');
    if (rt.ok && Array.isArray(rt.segs) && rt.segs.length) {
      const segHtml = rt.segs.map(g => '<span class="at-seg ' + (g.matched ? 'hit' : 'miss') + '">'
        + esc(g.text || '') + '</span>').join('');
      H.push('<div class="val">' + segHtml + '</div>');
      const detail = rt.segs.filter(g => g.matched).map(g =>
        '<div style="font-size:12px;margin-top:5px;color:#5b6472">'
        + '<b class="at-seg hit" style="font-family:monospace">' + esc(g.label || g.text) + '</b>'
        + ' → ' + esc(g.meaning || '（无释义）')
        + '<span class="at-tag" style="margin-left:5px">' + esc(g.type === 'prefix' ? '前缀' : (g.type === 'suffix' ? '后缀' : '词根')) + '</span></div>'
      ).join('');
      if (detail) H.push('<div>' + detail + '</div>');
      if (Array.isArray(rt.unmatched) && rt.unmatched.length)
        H.push('<div class="at-hint" style="margin-top:5px">未匹配片段：' + esc(rt.unmatched.join(' / ')) + '</div>');
    } else {
      H.push('<div class="val miss">未匹配到词根词缀</div>');
    }
    H.push('</div>');

    H.push('<div class="at-sec"><h5>④ 语境 <span class="badge">' + esc(ct.docName || '当前文档') + '</span></h5>');
    H.push(ct.ok && ct.text
      ? '<div class="ctx">' + esc(ct.text) + '</div>'
      : '<div class="val miss">未采集到语境（该词可能来自非阅读场景）</div>');
    H.push('</div>');

    H.push('<div class="at-sec"><h5>⑤ 词库现状 <span class="badge">写库目标</span></h5>');
    H.push('<div class="val">' + (s.existed
      ? '此词已在单词本中，采纳后将<b>更新原词条</b>（' + esc(s.translation || '无译文') + '）'
      : '此词未收藏，采纳后将<b>存入单词库</b>') + '</div>');
    H.push('</div>');

    return H.join('');
  };

  UI._rightHtml = function (t, readonly) {
    const g = t.agent || {}, h = t.human || {};
    const dis = readonly ? ' disabled' : '';
    const H = [];

    H.push('<div class="at-sec"><h5>① 最终释义（采纳后写库）</h5>');
    H.push('<textarea class="at-ta" id="at-e-trans" placeholder="填写最终释义"' + dis + '>'
      + esc(h.translation != null ? h.translation : (g.translation || '')) + '</textarea></div>');

    H.push('<div class="at-sec"><h5>② 词性</h5>');
    H.push('<input class="at-in" id="at-e-pos" placeholder="如 n. / v. / adj."' + dis + ' value="'
      + esc(h.pos != null ? h.pos : (g.pos || '')) + '"></div>');

    H.push('<div class="at-sec"><h5>③ 词根拆分（可修改，采纳后覆盖词条词根）</h5>');
    H.push('<div id="at-roots"></div>');
    if (!readonly) H.push('<button class="at-btn" id="at-add-root" style="margin-top:4px;padding:5px 11px;font-size:12px">+ 添加词根行</button>');
    H.push('<div class="at-hint" style="margin-top:6px">形态=该词中的实际片段；变体用逗号分隔；留空表示恢复自动识别</div>');
    H.push('</div>');

    if (g.reason) {
      H.push('<div class="at-sec"><h5>④ Agent 核验说明</h5><div class="val">' + esc(g.reason) + '</div></div>');
    }

    const ops = (h.rootLibOps || []);
    if (ops.length) {
      H.push('<div class="at-sec"><h5>⑤ 词根库变更建议 <span class="badge">勾选后写入词根库，影响全局</span></h5>');
      ops.forEach((op, i) => {
        H.push('<label class="at-libop"><input type="checkbox" data-opi="' + i + '"'
          + (op.checked ? ' checked' : '') + (readonly ? ' disabled' : '') + '>'
          + '<span><b>' + (op.op === 'add' ? '新增' : '修改') + '</b> '
          + esc(op.root || '') + ' → ' + esc(op.meaning || '（无释义）')
          + (op.variants && op.variants.length ? '（变体：' + esc(op.variants.join(', ')) + '）' : '')
          + '</span></label>');
      });
      H.push('</div>');
    }

    if (t.result && t.result.applied) {
      H.push('<div class="at-sec"><h5>办理结果</h5><div class="val">'
        + (t.result.action === 'insert' ? '已存入单词库' : '已更新原词条')
        + '　' + new Date(t.result.at).toLocaleString('zh-CN')
        + '</div></div>');
    }

    return H.join('');
  };

  UI._rootRowHtml = function (r, readonly) {
    const type = (r.t === 'prefix' || r.t === 'suffix') ? r.t : 'root';
    const variants = Array.isArray(r.v) ? r.v.join(', ') : String(r.v || '');
    return '<div class="at-rootrow">' +
      '<input class="at-in" data-k="f" placeholder="形态" value="' + esc(r.f || '') + '"' + (readonly ? ' disabled' : '') + '>' +
      '<input class="at-in" data-k="v" placeholder="变体,逗号分隔" value="' + esc(variants) + '"' + (readonly ? ' disabled' : '') + '>' +
      '<input class="at-in" data-k="g" placeholder="释义" value="' + esc(r.g || '') + '"' + (readonly ? ' disabled' : '') + '>' +
      '<select class="at-sel" data-k="t"' + (readonly ? ' disabled' : '') + '>' +
        '<option value="root"' + (type === 'root' ? ' selected' : '') + '>词根</option>' +
        '<option value="prefix"' + (type === 'prefix' ? ' selected' : '') + '>前缀</option>' +
        '<option value="suffix"' + (type === 'suffix' ? ' selected' : '') + '>后缀</option>' +
      '</select>' +
      '<button class="at-del"' + (readonly ? ' disabled' : '') + '>×</button>' +
    '</div>';
  };

  UI._renderRoots = function (t, readonly) {
    const box = document.getElementById('at-roots');
    if (!box) return;
    const h = t.human || {}, g = t.agent || {};
    let rows = h.rootsOverride != null ? h.rootsOverride : (g.rootsOverride || null);
    // 无 Agent 结果时，用快照里的词根分段预填，方便用户直接改
    if (!rows || !rows.length) {
      const segs = (t.snap && t.snap.roots && t.snap.roots.segs) || [];
      rows = segs.map(s => ({ f: s.text || '', v: s.variants || [], g: s.meaning || '', t: s.type || 'root' }));
    }
    if (!rows.length) rows = [{ f: '', v: [], g: '', t: 'root' }];
    box.innerHTML = rows.map(r => this._rootRowHtml(r, readonly)).join('');
    if (!readonly) {
      box.querySelectorAll('.at-del').forEach(b => {
        b.onclick = () => { const row = b.closest('.at-rootrow'); if (row) row.remove(); };
      });
    }
  };

  UI._collectRoots = function () {
    const out = [];
    document.querySelectorAll('#at-roots .at-rootrow').forEach(row => {
      const f = (row.querySelector('[data-k="f"]') || {}).value || '';
      const v = (row.querySelector('[data-k="v"]') || {}).value || '';
      const g = (row.querySelector('[data-k="g"]') || {}).value || '';
      const t = (row.querySelector('[data-k="t"]') || {}).value || 'root';
      if (!f.trim()) return;
      out.push({
        f: f.trim(),
        v: v.split(/[,，;；]/).map(x => x.trim()).filter(Boolean),
        g: g.trim(),
        t: t
      });
    });
    return out;
  };

  UI.openReview = function (id, readonly) {
    const t = TaskStore.find(id);
    if (!t) { A.toast('待办不存在'); return; }
    this.injectCSS();

    let ov = document.getElementById('at-review-overlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'at-review-overlay';
      ov.className = 'at-overlay';
      ov.style.zIndex = '9700';
      document.body.appendChild(ov);
      ov.addEventListener('click', (e) => { if (e.target === ov) this.closeReview(); });
    }
    ov.classList.add('open');

    const canApply = (t.status === 'review') && !readonly;
    ov.innerHTML =
      '<div class="at-rvb">' +
        '<div class="at-rv-head">' +
          '<span class="word">' + esc(t.word) + '</span>' +
          '<span class="at-tag">' + esc(Machine.LABEL[t.status]) + '</span>' +
          '<span class="at-tag">来自 ' + esc(t.source || 'manual') + '</span>' +
          (t.docName ? '<span class="at-tag">' + esc(t.docName) + '</span>' : '') +
          '<span class="at-sp" style="flex:1"></span>' +
          '<button class="at-btn" id="at-rv-close">关闭</button>' +
        '</div>' +
        '<div class="at-rv-body">' +
          '<div class="at-pane left"><div style="font-size:12px;font-weight:700;color:#8a93a3;margin-bottom:11px">左栏 · 原词信息（证据）</div>'
            + this._leftHtml(t) + '</div>' +
          '<div class="at-pane right"><div style="font-size:12px;font-weight:700;color:#8a93a3;margin-bottom:11px">右栏 · Agent 核验结果（可修改）</div>'
            + this._rightHtml(t, !canApply) + '</div>' +
        '</div>' +
        '<div class="at-rv-foot">' +
          '<span class="at-hint">' + (canApply
            ? '确认无误后点「采用」，结果将写入词库并对全项目生效'
            : (readonly ? '此条已办理，仅供回看' : 'Agent 尚未完成核验')) + '</span>' +
          '<span class="at-sp" style="flex:1"></span>' +
          (canApply ? '<button class="at-btn" id="at-rv-skip">跳过此条</button>' +
                      '<button class="at-btn pri" id="at-rv-apply">✔ 采用并写入词库</button>' : '') +
        '</div>' +
      '</div>';

    this._renderRoots(t, !canApply);
    ov.querySelector('#at-rv-close').onclick = () => this.closeReview();
    if (canApply) {
      const addBtn = ov.querySelector('#at-add-root');
      if (addBtn) addBtn.onclick = () => {
        const box = document.getElementById('at-roots');
        const d = document.createElement('div');
        d.innerHTML = this._rootRowHtml({ f: '', v: [], g: '', t: 'root' }, false);
        const row = d.firstChild;
        box.appendChild(row);
        row.querySelector('.at-del').onclick = () => row.remove();
      };
      ov.querySelector('#at-rv-skip').onclick = () => {
        AgentTodo.reopen(id);
        A.toast('已退回「未办理」，可让 Marvis 重新办理');
        this.closeReview(); this.refresh();
      };
      ov.querySelector('#at-rv-apply').onclick = () => this._onApply(id);
    }
  };

  UI.closeReview = function () {
    const ov = document.getElementById('at-review-overlay');
    if (ov) ov.classList.remove('open');
    _ui.reviewId = null;
  };

  UI._onApply = function (id) {
    const t = TaskStore.find(id);
    if (!t) return;
    // 1) 收集人工修改
    const trans = (document.getElementById('at-e-trans') || {}).value || '';
    const pos = (document.getElementById('at-e-pos') || {}).value || '';
    const roots = this._collectRoots();
    const libOps = (t.human && t.human.rootLibOps || []).map((op, i) => {
      const cb = document.querySelector('#at-review-overlay input[data-opi="' + i + '"]');
      return Object.assign({}, op, { checked: !!(cb && cb.checked) });
    });
    AgentTodo.patchHuman(id, { translation: trans, pos: pos, rootsOverride: roots, rootLibOps: libOps });

    // 2) 采纳写库
    const r = AgentTodo.applyToLibrary(id);
    if (!r.ok) { A.toast('采纳失败：' + (r.msg || '')); return; }
    A.toast(r.msg + '，已全项目生效');
    this.closeReview();
    this.refresh();
  };

  /* ==========================================================================
   * G7. 入口注入
   * --------------------------------------------------------------------------
   * 采用「包装既有函数 + 插入自建按钮」的零侵入方式：
   *   宿主原函数先行执行（apply 原参数），本模块只在结果 DOM 上追加按钮，
   *   不改变任何原有逻辑与返回值。
   * ========================================================================== */

  // —— 首页 topbar ——
  // 宿主结构：<div class="topbar"><div class="topbar-title">…</div><div style="display:flex;gap:8px">按钮组</div></div>
  // 按钮必须插进内层 flex 容器，因此以「设置」按钮的 parentNode 为准，而非 topbar 本身
  UI.injectHome = function () {
    if (_ui.injected.home) return;
    const bar = document.querySelector('#view-home .topbar');
    if (!bar) return;
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.id = 'at-home-entry';
    btn.textContent = '🧪 待办处理中心';
    btn.title = '查看未办理 / 正在办理 / 待核验 / 已办理的 Agent 待办';
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); this.openCenter(); };
    // 放在「设置」之前，保持原有按钮顺序观感
    const st = Array.from(bar.querySelectorAll('button')).find(b => /设置/.test(b.textContent || ''));
    if (st && st.parentNode) st.parentNode.insertBefore(btn, st);
    else (bar.querySelector('div[style*="flex"]') || bar).appendChild(btn);
    _ui.injected.home = true;
  };

  // —— 自由翻译悬浮窗入口 ——
  UI.injectFreeTrans = function () {
    if (_ui.injected.ft) return;
    const head = document.querySelector('.ft-window .ft-head');
    if (!head) return;
    if (head.querySelector('#at-ft-entry')) { _ui.injected.ft = true; return; }
    const btn = document.createElement('button');
    btn.id = 'at-ft-entry';
    btn.className = 'at-ft-btn';
    btn.textContent = '🧪 待办';
    btn.title = '待办处理中心 / 把已翻译的词加入 Agent 待办核验';
    // 防止点击触发悬浮窗拖拽
    ['mousedown', 'pointerdown', 'touchstart'].forEach(ev =>
      btn.addEventListener(ev, e => e.stopPropagation(), true));
    btn.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      this._ftMenu();
    };
    head.appendChild(btn);
    _ui.injected.ft = true;
  };

  // 悬浮窗内的小菜单：打开中心 / 把悬浮窗当前词加入待办
  UI._ftMenu = function () {
    const ov = document.createElement('div');
    ov.className = 'at-overlay open';
    ov.style.zIndex = '9800';
    ov.innerHTML =
      '<div class="at-center" style="width:min(380px,92vw);height:auto;">' +
        '<div class="at-center-head"><h3>🧪 Agent 待办</h3><span class="at-sp"></span>' +
          '<button class="at-btn" id="at-ft-close">关闭</button></div>' +
        '<div style="padding:14px 18px;display:flex;flex-direction:column;gap:9px;">' +
          '<button class="at-btn pri" id="at-ft-open">打开待办处理中心</button>' +
          '<button class="at-btn" id="at-ft-add">把悬浮窗当前词加入待办核验</button>' +
          '<div class="at-hint">加入后对 Marvis 说「处理待办」即可开始核验</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    ov.querySelector('#at-ft-close').onclick = close;
    ov.querySelector('#at-ft-open').onclick = () => { close(); this.openCenter(); };
    ov.querySelector('#at-ft-add').onclick = async () => {
      const w = this._readFreeTransWord();
      if (!w) { A.toast('没读到悬浮窗里的单词，请先输入或选中一个词'); return; }
      close();
      // 语境：悬浮窗输入框原文（整句/整段即该词的真实语境），与词本身相同时不重复带入
      let ftCtx = '';
      try {
        const fi = document.getElementById('ft-input');
        const raw = fi ? String(fi.value || '').trim() : '';
        if (raw && raw.toLowerCase() !== String(w).toLowerCase()) ftCtx = raw;
      } catch (err) {}
      const r = await AgentTodo.enqueue(w, { source: 'freetrans', context: ftCtx });
      if (!r.ok) A.toast(r.msg);
      else this.openCenter();
    };
  };

  UI._readFreeTransWord = function () {
    const win = document.querySelector('.ft-window');
    if (!win) return '';
    const sels = ['.ft-input', 'input[type="text"]', 'textarea', '.ft-src', '.ft-word'];
    for (const s of sels) {
      const el = win.querySelector(s);
      if (el && el.value && el.value.trim()) return el.value.trim().split(/\s+/).slice(0, 2).join(' ');
    }
    const hl = win.querySelector('.ft-result, .ft-out');
    if (hl) {
      const txt = (hl.textContent || '').trim();
      const m = txt.match(/[A-Za-z][A-Za-z-]{1,30}/);
      if (m) return m[0];
    }
    return '';
  };

  // —— 翻译卡 / 单词详情页注入 ——
  UI.injectModal = function () {
    const box = document.getElementById('modal-box');
    if (!box) return;
    const isTrans = !!box.querySelector('#translate-modal') || !!box.querySelector('.tm-word');
    if (!isTrans) return;
    if (box.querySelector('#at-add-todo')) return;   // 已注入
    const wEl = box.querySelector('.tm-word');
    const word = wEl ? (wEl.textContent || '').trim() : '';
    if (!word) return;

    const btn = document.createElement('button');
    btn.id = 'at-add-todo';
    btn.className = 'btn';
    btn.style.cssText = 'font-size:13px;';
    btn.textContent = '🧪 加入 Agent 待办核验';
    btn.title = '把该词的词库释义 / API 译文 / 语境 / 词根匹配一并加入待办，交给 Marvis 深度核验';
    btn.onclick = async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = '采集中…';
      // 现词库译文优先于快照，保证证据链与用户所见一致
      const cur = (box.querySelector('.tm-trans-text') || {}).textContent
        || (box.querySelector('.tm-edit') || {}).value || '';
      const r = await AgentTodo.enqueue(word, { source: 'translate-card', translation: cur, docId: this._currentDocId(), context: UI._ctxOfWord(word) });
      btn.disabled = false;
      if (!r.ok) { btn.textContent = '🧪 加入Agent待办核验'; A.toast(r.msg); return; }
      btn.textContent = '已在待办中 ✓';
      btn.style.opacity = '.7';
    };

    // 插入位置（关键）：宿主的 renderActions() / editTranslation() 会整体重写 #tm-actions 的
    // innerHTML，因此绝不能把本按钮塞进 #tm-actions，否则随时被覆盖。
    // 改为在 #tm-actions 之后挂一个独立容器 #at-tm-holder，只由本模块维护。
    const tm = box.querySelector('#translate-modal') || box;
    let holder = box.querySelector('#at-tm-holder');
    if (!holder) {
      holder = document.createElement('div');
      holder.id = 'at-tm-holder';
      holder.className = 'modal-actions';
      holder.style.cssText = 'margin-top:8px;padding-top:8px;border-top:1px dashed var(--border,#e5e7eb);align-items:center;gap:8px;';
      const acts = box.querySelector('#tm-actions');
      if (acts && acts.parentNode) acts.parentNode.insertBefore(holder, acts.nextSibling);
      else tm.appendChild(holder);
    }
    holder.appendChild(btn);
  };

  UI._currentDocId = function () {
    try { if (window.ReaderView && ReaderView.currentDocId) return ReaderView.currentDocId; } catch (e) {}
    try { const d = A.DB && A.DB.data && A.DB.data.settings; if (d && d.lastDocId) return d.lastDocId; } catch (e) {}
    return '';
  };

  // 采纳写库后：把词库最新释义回写到收藏篮（生词篮）卡片，保证「任何场景生效」
  // 说明：宿主 setNoteFields 只广播 ReviewSystem + WordManager，BufferView 卡片上仍是收藏时的旧译文，
  //      此处按 word 匹配 items 并重绘；重绘后 injectBufferCards 会自动补回按钮。
  UI.syncBufferItem = function (word, note) {
    try {
      const BV = A.BufferView;
      if (!BV || !Array.isArray(BV.items) || !note) return;
      const w = String(word || '').trim().toLowerCase();
      if (!w) return;
      let changed = false;
      BV.items.forEach(it => {
        if (String(it.text || '').trim().toLowerCase() !== w) return;
        if (note.translation && it.translation !== note.translation) { it.translation = note.translation; changed = true; }
        if (it.status !== 'saved') { it.status = 'saved'; changed = true; }
      });
      if (changed && typeof BV.render === 'function') BV.render();
    } catch (e) {}
  };

  // 语境兜底链：阅读器当前定位 > 词库既有词条的 context > 翻译卡内可见语境块
  // 说明：入队快照要求带「语境」，不同入口的语境可得性不同，统一由此处补齐
  UI._ctxOfWord = function (word) {
    const w = String(word || '').trim();
    if (!w) return '';
    try {
      const RV = A.ReaderView;
      if (RV && typeof RV.getContextForWord === 'function') {
        const c = RV.getContextForWord(w);
        if (c) return String(c);
      }
    } catch (e) {}
    try {
      const DBi = A.DB;
      const note = DBi && DBi.findNote ? DBi.findNote(w) : null;
      if (note && note.context) return String(note.context);
    } catch (e) {}
    try {
      // 翻译卡内的例句句块（宿主真实类名 tm-ex-sentence / tm-ex-item）
      const el = document.querySelector('#modal .tm-ex-sentence, #modal .tm-ex-item, #modal .tm-ex-trans');
      if (el && el.textContent && el.textContent.trim()) return el.textContent.trim();
    } catch (e) {}
    return '';
  };

  // —— 词库（WordManager）行内入口 ——
  // —— 词库（单词本）入口 ——
  // 宿主真实结构（WordManager.panelHtml / render）：
  //   顶部工具条 .wm-toolbar（搜索/排序/导出/清空…）
  //   表格 #wm-table > tbody#wm-tbody，列序：①勾选 ②序号 ③单词 span.wm-word + 类型标签
  //        ④词性 ⑤释义 ⑥词根 ⑦来源 ⑧例数 ⑨日期 ⑩td.wm-row-actions（编辑/删除）
  // 要点1：单词必须取 span.wm-word，不能取首个 td（那是勾选框）
  // 要点2：tbody.innerHTML 由 render() 整体重写，行按钮只能在每次 render 后补挂
  UI.injectWordbookBar = function () {
    const box = document.getElementById('modal-box');
    if (!box) return;
    if (box.querySelector('#at-wb-all')) return;
    const bar = box.querySelector('.wm-toolbar');
    if (!bar) return;
    const allBtn = document.createElement('button');
    allBtn.id = 'at-wb-all';
    allBtn.className = 'wm-btn';
    allBtn.textContent = '🧪 待办处理中心';
    allBtn.title = '打开待办处理中心：未办理 / 正在办理 / 待核验 / 已办理';
    allBtn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); this.openCenter(); };
    bar.appendChild(allBtn);
  };

  UI.injectWordbookRows = function () {
    const tbody = document.getElementById('wm-tbody');
    if (!tbody) return;
    Array.prototype.forEach.call(tbody.querySelectorAll('tr'), tr => {
      if (tr.querySelector('.at-wb-row')) return;
      const wEl = tr.querySelector('.wm-word');
      const word = wEl ? (wEl.textContent || '').trim() : '';
      if (!word) return;
      const holder = tr.querySelector('td.wm-row-actions') || tr.querySelector('td:last-child');
      if (!holder) return;
      const inQ = AgentTodo.isWordInQueue(word);
      const b = document.createElement('button');
      b.className = 'at-wb-row';
      b.textContent = inQ ? '🧪✓' : '🧪';
      b.title = inQ ? '「' + word + '」已在待办队列中（点击查看）' : '将「' + word + '」加入 Agent 待办核验';
      b.style.cssText = (inQ ? 'color:#b45309;font-weight:700;' : '');
      b.onclick = async (e) => {
        e.preventDefault(); e.stopPropagation();
        if (AgentTodo.isWordInQueue(word)) { UI.openCenter(); return; }
        b.disabled = true;
        const r = await AgentTodo.enqueue(word, { source: 'wordbook', context: UI._ctxOfWord(word) });
        b.disabled = false;
        if (!r.ok) A.toast(r.msg);
        else { b.textContent = '🧪✓'; b.style.cssText = 'color:#b45309;font-weight:700;'; b.title = '已在待办队列中'; }
      };
      holder.appendChild(b);
    });
  };

  UI.injectWordbook = function () {
    this.injectWordbookBar();
    this.injectWordbookRows();
  };

  /* --------------------------------------------------------------------------
   * 收藏栏卡片入口（宿主 BufferView：.buffer-panel → .buffer-list → .buffer-item）
   * - 每张卡片右下操作区追加「🧪 待办核验」，点击把该卡片的词/词组送入 Agent 待办
   * - BufferView.render()/renderItem() 会重写卡片 innerHTML，故由钩子 + MutationObserver 双重补挂
   * - 事件用委托（document 级、只绑一次），避免卡片重绘后回调丢失
   * ------------------------------------------------------------------------ */
  UI.injectBufferCards = function () {
    const BV = A.BufferView;
    const list = document.querySelector('.buffer-list') || document.getElementById('buffer-list');
    if (!BV || !Array.isArray(BV.items) || !list) return;

    BV.items.forEach((it) => {
      if (!it || !it.id || !it.text) return;
      const card = list.querySelector('[data-buf-id="' + it.id + '"]');
      if (!card || card.querySelector('.at-buf-btn')) return;
      const actions = card.querySelector('.buffer-actions');
      if (!actions) return;

      const inQ = AgentTodo.isWordInQueue(it.text);
      const b = document.createElement('button');
      b.className = 'at-buf-btn';
      b.setAttribute('data-at-buf', it.id);
      b.setAttribute('data-at-word', it.text);
      b.textContent = inQ ? '🧪 已在待办' : '🧪 待办核验';
      b.title = inQ ? '「' + it.text + '」已在待办队列中（点击查看）' : '把「' + it.text + '」加入 Agent 待办核验';
      if (inQ) b.disabled = false;
      actions.appendChild(b);
    });
  };

  // 收藏栏卡片的委托点击：只注册一次
  UI._bindBufferCardClick = function () {
    if (UI.__bufClickBound) return;
    UI.__bufClickBound = true;
    document.addEventListener('click', async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.at-buf-btn') : null;
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
      const card = btn.closest('[data-buf-id]');
      const bufId = btn.getAttribute('data-at-buf');
      let word = btn.getAttribute('data-at-word') || '';
      // 优先用 BufferView.items 的真实数据（含译文、上下文），DOM 文本仅兜底
      const BV = A.BufferView;
      let item = null;
      if (BV && Array.isArray(BV.items)) {
        item = BV.items.filter((x) => x && String(x.id) === String(bufId))[0] || null;
      }
      if (item && item.text) word = item.text;
      if (!word && card) {
        const wEl = card.querySelector('.buffer-word');
        word = wEl ? String(wEl.textContent || '').replace(/^[^\w\u4e00-\u9fa5]+/, '').trim() : '';
      }
      if (!word) { A.toast('未识别到单词'); return; }
      if (AgentTodo.isWordInQueue(word)) { UI.openCenter(); return; }

      // 卡片已有的首选译文与语境作为初值（Agent 之后仍会重新采集全量证据）
      let curTrans = '';
      try {
        if (item && BV.primaryText) curTrans = BV.primaryText(item) || '';
      } catch (err) {}

      // 语境：收藏项自身记录的原文片段（选词入篮时写入），无则留空由详情页补
      const ctxText = item && item.context ? String(item.context) : '';

      btn.disabled = true;
      const old = btn.textContent;
      btn.textContent = '采集中…';
      const r = await AgentTodo.enqueue(word, {
        source: 'buffer-card', translation: curTrans, context: ctxText, docId: UI._currentDocId()
      });
      btn.disabled = false;
      if (!r.ok) { btn.textContent = old; A.toast(r.msg); return; }
      btn.textContent = '🧪 已在待办';
      btn.title = '已在待办队列中';
      try { UI.injectBufferCards(); } catch (err) {}
    }, true);
  };

  UI.injectAll = function () {
    try { this.injectHome(); } catch (e) {}
    try { this.injectFreeTrans(); } catch (e) {}
    try { this.injectModal(); } catch (e) {}
    try { this.injectWordbook(); } catch (e) {}
    try { this.injectBufferCards(); } catch (e) {}
  };

  // —— 钩子：包装 Modal.show / WordManager.open，零侵入追加 ——
  UI._hook = function () {
    // Modal.show：翻译卡与词库都由此渲染
    try {
      const M = A.Modal;
      if (M && typeof M.show === 'function' && !M.__atHooked) {
        const orig = M.show.bind(M);
        M.show = function () {
          const r = orig.apply(null, arguments);
          setTimeout(() => { UI.injectModal(); UI.injectWordbook(); }, 40);
          return r;
        };
        M.__atHooked = true;
      }
    } catch (e) { console.warn('[AgentTodo] Modal 钩子失败:', e); }

    // WordManager：
    //   render —— 每次都会整体重写 #wm-tbody 的 innerHTML，必须在其后补挂行级按钮（排序/搜索/勾选都会走 render）
    //   open   —— 打开时补挂顶部工具条入口
    try {
      const WM = A.WordManager;
      if (WM && typeof WM.render === 'function' && !WM.__atRenderHooked) {
        const origRender = WM.render.bind(WM);
        WM.render = function () {
          const r = origRender.apply(null, arguments);
          try { UI.injectWordbookRows(); } catch (e) {}
          return r;
        };
        WM.__atRenderHooked = true;
      }
      if (WM && typeof WM.open === 'function' && !WM.__atHooked) {
        const origOpen = WM.open.bind(WM);
        WM.open = function () {
          const r = origOpen.apply(null, arguments);
          setTimeout(() => UI.injectWordbook(), 80);
          return r;
        };
        WM.__atHooked = true;
      }
    } catch (e) { console.warn('[AgentTodo] WordManager 钩子失败:', e); }

    // BufferView（收藏栏卡片）：
    //   render     —— innerHTML 整体重写，必须在其后补挂卡片按钮（增删词、清空都会走）
    //   renderItem —— 单项 outerHTML 重写（翻译状态变化高频触发）
    try {
      const BV = A.BufferView;
      if (BV && typeof BV.render === 'function' && !BV.__atRenderHooked) {
        const origBvRender = BV.render.bind(BV);
        BV.render = function () {
          const r = origBvRender.apply(null, arguments);
          try { UI.injectBufferCards(); } catch (e) {}
          return r;
        };
        BV.__atRenderHooked = true;
      }
      if (BV && typeof BV.renderItem === 'function' && !BV.__atItemHooked) {
        const origBvItem = BV.renderItem.bind(BV);
        BV.renderItem = function () {
          const r = origBvItem.apply(null, arguments);
          try { UI.injectBufferCards(); } catch (e) {}
          return r;
        };
        BV.__atItemHooked = true;
      }
    } catch (e) { console.warn('[AgentTodo] BufferView 钩子失败:', e); }
  };

  // —— DOM 变化兜底（首页 topbar / 悬浮窗由宿主异步渲染）——
  UI._observe = function () {
    let timer = null;
    const mo = new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        try { UI.injectHome(); } catch (e) {}
        try { UI.injectFreeTrans(); } catch (e) {}
        try { UI.injectWordbookRows(); } catch (e) {}
        try { UI.injectBufferCards(); } catch (e) {}
      }, 180);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  };

  /* ==========================================================================
   * H. 初始化
   * ========================================================================== */
  UI.init = function () {
    this.injectCSS();
    this._hook();
    this._observe();
    this._bindBufferCardClick();
    this.injectAll();
    // 宿主渲染完成后再补一次（FreeTrans.init 等在脚本尾部执行）
    setTimeout(() => this.injectAll(), 400);
    setTimeout(() => this.injectAll(), 1200);
    // 桥接健康检查（不阻塞）
    Bridge.health(true).catch(() => {});
    // 启动结果轮询：Marvis 认领/完成后，四列状态自动流转
    Bridge.startPoll();
    console.info('%c[AgentTodo] v1.0 已就绪', 'color:#3b6ef0;font-weight:bold',
      '\n  入口：收藏卡片 / 单词详情页 / 词库 / 自由翻译悬浮窗 / 首页「待办处理中心」' +
      '\n  队列：localStorage["' + TaskStore.KEY + '"]' +
      '\n  桥接：' + Bridge.BASE + '（未启动时本地队列照常工作）' +
      '\n  API：window.AgentTodo');
  };

  // 暴露全局
  AgentTodo.UI = UI;
  window.AgentTodo = AgentTodo;
  window.AgentTodoCore = { A, TaskStore, Snapshot, Machine, Bridge, AgentTodo, UI };

  // 启动（等宿主脚本初始化完成）
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => UI.init());
  } else {
    setTimeout(() => UI.init(), 260);
  }
})();
