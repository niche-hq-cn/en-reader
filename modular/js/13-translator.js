/* [split] 源 index.html:4863-4974 | 翻译器 Translator（本地优先，未命中走在线机翻） */
/* ========================================================
   翻译器 Translator
   - 优先查本地笔记 / 本地词库，未命中才走在线机翻（OnlineMT 多源竞速）
======================================================== */
const Translator = {
  cache: {}, // 内存缓存，避免重复请求
  async translate(word){
    word = word.trim();
    if(!word) return '';
    // 0. 查医学缩写字典
    const medAbbr = MEDICAL_ABBREVIATIONS[word] || MEDICAL_ABBREVIATIONS[word.toUpperCase()];
    if(medAbbr){ this.cache[word.toLowerCase()] = medAbbr; return medAbbr; }
    // 1. 查内存缓存
    if(this.cache[word.toLowerCase()]) return this.cache[word.toLowerCase()];
    // 2. 查本地笔记
    const note = DB.findNote(word);
    if(note && note.translation){
      this.cache[word.toLowerCase()] = note.translation;
      return note.translation;
    }
    // 3. 本地词典（ECDICT）：命中即返回，未就绪最多等 1200ms，仍未就绪/未命中则降级在线机翻
    if(window.LocalDict){
      let entry = LocalDict.lookup(word);
      if(!entry && LocalDict.state === 'loading') entry = await LocalDict.lookupAsync(word, 1200);
      if(entry && entry.trans){
        this.cache[word.toLowerCase()] = entry.trans;
        return entry.trans;
      }
    }
    // 4. 在线机翻：多源竞速 + 短超时（断网直接跳过，不空等网络超时）
    let onlineErr = '';
    if(navigator.onLine === false){
      onlineErr = 'offline';
    }else{
      try{
        const trans = await this.translateOnline(word);
        if(trans){
          this.cache[word.toLowerCase()] = trans;
          return trans;
        }
        onlineErr = 'empty';
      }catch(e){
        onlineErr = 'fail';
      }
    }
    // 5. 离线引擎兜底（路径A）：本地 127.0.0.1:8790 可用则走完全离线的 opus-mt 翻译
    if(window.OfflineMT){
      const off = await OfflineMT.translate(word, 9000);
      if(off && off.ok && off.text){
        this.cache[word.toLowerCase()] = off.text;
        return off.text;
      }
    }
    // 6. 都不行 → 明确失败提示（路径B），绝不静默返回原文或空白
    if(navigator.onLine === false){
      return '(离线：本地词典未收录该词/句，' + (window.OfflineMT ? OfflineMT.hint().replace(/^（|）$/g, '') : '请联网后重试') + ')';
    }
    // 6.1 离线引擎未就绪时，失败文案必须带上「怎么启用」的指引，否则用户只看到失败两个字
    if(window.OfflineMT && !OfflineMT.isReady()){
      return '(翻译失败：在线翻译不可用，离线引擎' + OfflineMT.label().replace('离线引擎：', '') +
             '。双击 output 目录下的「一键启动阅读器.bat」可启用完全离线的句子翻译)';
    }
    return '(翻译失败，请检查网络' + (window.OfflineMT ? '，离线引擎也未取得译文' : '') + ')';
  },
  async translateBatch(words){
    const results = {};
    await Promise.all(words.map(async w=>{
      results[w] = await this.translate(w);
    }));
    return results;
  },
  /* 最近一次在线接口失败原因（供 TransDual 判定硬失败、并在界面如实说明）
     取值：'' / '离线' / '超时' / '限流' / 'HTTP 5xx' / '空译文' / '网络错误: ...' */
  _onlineErr: '',
  _onlineKind: '',
  _onlineVia: '',
  onlineLastError(){ return this._onlineErr || ''; },
  onlineLastKind(){ return this._onlineKind || ''; },
  onlineLastVia(){ return this._onlineVia || (window.OnlineMT ? OnlineMT.lastVia() : '') || ''; },
  _setOnlineErr(msg){ this._onlineErr = String(msg || ''); },
  /* 仅走在线接口的翻译（变更日志_18）：不读本地笔记、不读离线词典、不兜底离线引擎
     底层交给 OnlineMT：多源竞速 + 短超时 + 有限重试 + 双层缓存，失败返回空串并记录原因 */
  async translateOnline(text, opts){
    const w = String(text == null ? '' : text).trim();
    if(!w){ this._setOnlineErr('空内容'); this._onlineKind = 'empty'; return ''; }
    if(navigator.onLine === false){ this._setOnlineErr('离线'); this._onlineKind = 'offline'; return ''; }
    if(!window.OnlineMT){ this._setOnlineErr('网络异常'); this._onlineKind = 'network'; return ''; }
    /* 方向透传：opts.dir 决定源/目标语言（'zh>en' 中译英 / 'en>zh' 英译中），缺省按原文自动判定 */
    const o = Object.assign({}, opts || {});
    const dir = MTDir.norm(o.dir) || MTDir.detect(w);
    o.dir = dir;
    try{
      const r = await OnlineMT.translate(w, o);
      if(r && r.ok){
        this._setOnlineErr('');
        this._onlineKind = '';
        this._onlineVia = r.via || '';
        this._onlineDir = dir;
        return String(r.text || '');
      }
      this._onlineKind = (r && r.kind) || 'network';
      this._onlineVia = '';
      this._setOnlineErr((r && r.err) || '在线接口未返回有效译文');
      return '';
    }catch(e){
      this._onlineKind = 'network';
      this._setOnlineErr('网络错误：' + ((e && e.message) || e));
      return '';
    }
  }
};

