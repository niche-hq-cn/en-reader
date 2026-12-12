/* [split] 源 index.html:12155-12587 | AI 聊天面板 AIChatPanel */
/* ========================================================
   AI聊天面板 AIChatPanel（仿Trae风格）
========================================================*/
const AIChatPanel = {
  isOpen: false,
  messages: [],
  isStreaming: false,
  contextSelection: '', // 当前选中的文本

  toggle(){
    if(this.isOpen) this.close(); else this.open();
  },
  open(){
    this.isOpen = true;
    document.getElementById('ai-panel').classList.add('open');
    document.getElementById('ai-orb').style.display = 'none';
    this.updateStatus();
    if(this.messages.length === 0){
      const config = DB.data.settings.aiConfig || {};
      const apiKey = config.apiKey?.trim();
      const welcome = apiKey
        ? '你好！AI已连接，可以帮你查词翻译、解释文本、总结要点。有什么我可以帮你的吗？'
        : '你好！当前为离线模式，请在首页点击"⚙️ 设置"配置硅基流动 API Key 后使用真实AI。';
      this.addAssistantMessage(welcome, false);
    }
    document.getElementById('ai-input')?.focus();
  },
  updateStatus(){
    const config = DB.data.settings.aiConfig || {};
    const apiKey = config.apiKey?.trim();
    const statusEl = document.getElementById('ai-panel-status');
    if(!statusEl) return;
    if(apiKey){
      statusEl.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:currentColor;"></span>真实AI已连接';
      statusEl.classList.remove('offline');
    }else{
      statusEl.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:currentColor;"></span>离线模式';
      statusEl.classList.add('offline');
    }
  },
  close(){
    this.isOpen = false;
    document.getElementById('ai-panel').classList.remove('open');
    document.getElementById('ai-orb').style.display = 'flex';
  },
  send(){
    const input = document.getElementById('ai-input');
    const text = input.value.trim();
    if(!text || this.isStreaming) return;
    input.value = '';
    this.addUserMessage(text);
    this.processQuery(text);
  },
  quickAction(type){
    const sel = this.getSelectionText();
    let query = '';
    switch(type){
      case 'explain': query = sel ? `请解释：${sel}` : '请选中文本后再点击此按钮'; break;
      case 'translate': query = sel ? `请翻译：${sel}` : '请选中文本后再点击此按钮'; break;
      case 'summarize': query = '请总结当前文档的要点'; break;
    }
    if(!sel && (type==='explain' || type==='translate')){
      this.addUserMessage(query);
      this.addAssistantMessage('请先在阅读区选中文本，然后再点击此按钮，我会为你进行分析。');
      return;
    }
    this.addUserMessage(query);
    this.processQuery(query);
  },
  explainSelection(){
    const sel = this.getSelectionText();
    if(!sel){ Toast.show('请先选中需要解释的文本'); return; }
    if(!this.isOpen) this.open();
    const query = `请解释：${sel}`;
    this.addUserMessage(query);
    this.processQuery(query);
  },
  explainContextMenu(){
    this.hideContextMenu();
    const sel = this.contextSelection || this.getSelectionText();
    if(!sel){ Toast.show('请先选中需要解释的文本'); return; }
    if(!this.isOpen) this.open();
    const query = `请解释：${sel}`;
    this.addUserMessage(query);
    this.processQuery(query);
  },
  translateContextMenu(){
    this.hideContextMenu();
    const sel = this.contextSelection || this.getSelectionText();
    if(!sel){ Toast.show('请先选中需要翻译的文本'); return; }
    if(!this.isOpen) this.open();
    const query = `请翻译：${sel}`;
    this.addUserMessage(query);
    this.processQuery(query);
  },
  getSelectionText(){
    const selection = window.getSelection();
    return selection ? selection.toString().trim() : '';
  },
  addUserMessage(text){
    this.messages.push({ role:'user', text });
    this.renderMessages();
  },
  addAssistantMessage(text, stream=false){
    this.messages.push({ role:'assistant', text, streaming: stream });
    this.renderMessages();
  },
  renderMessages(){
    const container = document.getElementById('ai-messages');
    container.innerHTML = this.messages.map((msg, idx) => {
      if(msg.role === 'user'){
        return `<div class="ai-msg user">${HomeView.esc(msg.text)}</div>`;
      }else{
        return `<div class="ai-msg assistant" id="ai-msg-${idx}">${this.renderMarkdown(msg.text)}</div>`;
      }
    }).join('');
    container.scrollTop = container.scrollHeight;
  },
  renderMarkdown(text){
    if(!text) return '';
    let html = HomeView.esc(text);
    // 代码块
    html = html.replace(/```([\s\S]*?)```/g, '<div class="ai-code-block">$1</div>');
    // 行内代码
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    // 加粗
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    // 无序列表
    html = html.replace(/^[-*]\s+(.+)$/gm, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');
    // 换行
    html = html.replace(/\n/g, '<br>');
    return html;
  },
  async processQuery(query){
    this.isStreaming = true;
    // 显示思考中动画
    this.addAssistantMessage('', true);
    const msgIdx = this.messages.length - 1;
    const container = document.getElementById('ai-messages');
    const msgEl = document.getElementById('ai-msg-' + msgIdx);
    if(msgEl) msgEl.innerHTML = '<div class="ai-thinking-dots"><span></span><span></span><span></span></div>';

    // 检查是否有API配置
    const config = DB.data.settings.aiConfig || {};
    const apiKey = config.apiKey?.trim();
    
    if(apiKey){
      try{
        // 调用真实API
        await this.callRealAPI(query, msgIdx, config);
        this.isStreaming = false;
        return;
      }catch(e){
        console.error('AI API调用失败:', e);
        el.innerHTML = `<div class="ai-error-message">❌ API调用失败：${e.message}<br><small>请检查设置中的API Key是否正确</small></div>`;
        this.messages[msgIdx].text = `API调用失败：${e.message}`;
        this.isStreaming = false;
        return;
      }
    }

    // 无API配置，使用模拟响应
    // 判断查询类型
    const lowerQ = query.toLowerCase();
    let response = '';
    let thinking = '';

    if(lowerQ.includes('翻译') || lowerQ.includes('translate')){
      // 翻译请求
      const textToTrans = query.replace(/^(请)?翻译[：:]\s*/i, '').replace(/^please translate[：:]\s*/i, '');
      thinking = `正在分析文本：${textToTrans.substring(0,50)}...\n识别语言：英文 → 中文\n调用翻译API...`;
      try{
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(textToTrans)}&langpair=en|zh-CN`;
        const resp = await fetch(url);
        const data = await resp.json();
        const trans = data.responseData?.translatedText || '(翻译失败)';
        response = `**翻译结果：**\n\n${trans}\n\n---\n💡 以上为机器翻译结果，专业文档建议结合语境理解。`;
      }catch(e){
        response = '翻译请求失败，请检查网络连接后重试。';
      }
    }else if(lowerQ.includes('解释') || lowerQ.includes('explain')){
      const textToExplain = query.replace(/^(请)?解释[：:]\s*/i, '').replace(/^please explain[：:]\s*/i, '');
      thinking = `正在分析文本含义...\n生成解释...`;
      response = `**解释：**\n\n${textToExplain}\n\n这段文本的主要含义如下：\n\n该内容出现在当前文档的语境中，需要结合上下文理解。\n\n---\n💡 如需更详细的解释，请提供更多上下文。`;
    }else if(lowerQ.includes('总结') || lowerQ.includes('summarize')){
      thinking = `正在分析文档结构...\n提取关键段落...\n生成总结...`;
      const doc = ReaderView.currentDoc;
      const paras = doc?.paragraphs || [];
      let summaryParts = [];
      if(paras.length){
        summaryParts.push(`本文共 ${paras.length} 个段落。`);
      }
      response = `**文档总结：** ${doc?.name || '当前文档'}\n\n` + summaryParts.join('\n\n') + `\n\n---\n💡 共 ${paras.length} 段，可进一步询问具体章节的详细内容。`;
    }else{
      // 通用问答
      thinking = `正在理解问题...\n检索文档上下文...\n生成回答...`;
      const doc = ReaderView.currentDoc;
      response = `关于你的问题"${query}"：\n\n基于当前文档"${doc?.name || '未知'}"的上下文，我来尝试回答。\n\n这是一个通用性问题。如果你有具体的文档段落需要分析，可以选中文本后使用"解释选中文本"或"翻译选中文本"功能获取更精准的回答。\n\n---\n💡 你也可以尝试：\n- 📋 总结全文\n- 选中文字后点击快捷按钮`;
    }

    // 模拟流式输出
    await this.streamResponse(msgIdx, response, thinking);
    this.isStreaming = false;
  },
  async streamResponse(msgIdx, fullText, thinking){
    const el = document.getElementById('ai-msg-' + msgIdx);
    if(!el) return;

    // 先显示折叠的思考过程
    let fullHtml = '';
    if(thinking){
      const thinkingId = 'ai-think-' + msgIdx;
      fullHtml += `<div class="ai-thinking-fold" id="${thinkingId}">
        <div class="ai-thinking-fold-header" onclick="this.parentElement.classList.toggle('expanded')">▶ 思考过程</div>
        <div class="ai-thinking-fold-body">${this.renderMarkdown(thinking)}</div>
      </div>`;
    }

    // 逐步输出正文
    const contentEl = document.createElement('span');
    contentEl.className = 'ai-stream-content';
    el.innerHTML = fullHtml;
    el.appendChild(contentEl);

    let charIdx = 0;
    const speed = 20; // ms per char
    return new Promise(resolve => {
      const type = () => {
        if(charIdx < fullText.length){
          contentEl.innerHTML = this.renderMarkdown(fullText.substring(0, charIdx + 1));
          charIdx++;
          const container = document.getElementById('ai-messages');
          container.scrollTop = container.scrollHeight;
          setTimeout(type, speed);
        }else{
          // 流式输出完成，添加结论摘要
          this.messages[msgIdx].text = fullText;
          this.messages[msgIdx].streaming = false;
          // 提取结论
          const conclusion = this.extractConclusion(fullText);
          if(conclusion){
            const concEl = document.createElement('div');
            concEl.className = 'ai-conclusion';
            concEl.textContent = '📌 ' + conclusion;
            el.appendChild(concEl);
          }
          resolve();
        }
      };
      type();
    });
  },
  extractConclusion(text){
    // 简单提取：取最后一句或总结性内容
    const lines = text.split('\n').filter(l => l.trim());
    for(let i = lines.length - 1; i >= 0; i--){
      const line = lines[i].replace(/\*\*/g, '').replace(/^[▪•-]\s*/, '').trim();
      if(line.length > 10 && line.length < 120 && !line.startsWith('---') && !line.startsWith('💡')){
        return line;
      }
    }
    return '';
  },
  hideContextMenu(){
    const menu = document.getElementById('context-menu');
    if(menu) menu.classList.remove('show');
  },

  async callRealAPI(query, msgIdx, config){
    const el = document.getElementById('ai-msg-' + msgIdx);
    if(!el) return;

    try{
      const helperConfig = AIHelper.getConfig();
      const endpoint = AIHelper.getChatEndpoint();
      const headers = AIHelper.getHeaders();
      
      const requestBody = AIHelper.buildRequestBody(
        [{role:'user', content: query}],
        {
          model: helperConfig.model,
          temperature: helperConfig.temperature,
          maxTokens: helperConfig.maxTokens,
          stream: helperConfig.streaming
        }
      );
      
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody)
      });

      if(!response.ok){
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error?.message || err.message || '请求失败');
      }

      if(helperConfig.streaming){
        el.innerHTML = '<span class="ai-stream-content"></span>';
        const contentEl = el.querySelector('.ai-stream-content');
        let fullText = '';

        for await (const delta of AIHelper.parseStream(response)){
          fullText += delta;
          contentEl.innerHTML = this.renderMarkdown(fullText);
          const container = document.getElementById('ai-messages');
          container.scrollTop = container.scrollHeight;
        }
        
        this.messages[msgIdx].text = fullText;
        this.messages[msgIdx].streaming = false;

        const userMsg = this.messages[msgIdx - 1]?.text || '';
        if(this.isTranslationMessage(userMsg, fullText)){
          const actionsEl = document.createElement('div');
          actionsEl.className = 'ai-message-actions';
          actionsEl.innerHTML = `<button class="btn btn-sm" onclick="AIChatPanel.saveTranslationAsNote(${msgIdx})">📥 收藏到生词本</button>`;
          el.appendChild(actionsEl);
        }
      }else{
        const aiText = await AIHelper.getFullResponse(response);
        
        el.innerHTML = this.renderMarkdown(aiText);
        this.messages[msgIdx].text = aiText;
        this.messages[msgIdx].streaming = false;

        const userMsg = this.messages[msgIdx - 1]?.text || '';
        if(this.isTranslationMessage(userMsg, aiText)){
          const actionsEl = document.createElement('div');
          actionsEl.className = 'ai-message-actions';
          actionsEl.innerHTML = `<button class="btn btn-sm" onclick="AIChatPanel.saveTranslationAsNote(${msgIdx})">📥 收藏到生词本</button>`;
          el.appendChild(actionsEl);
        }
      }
    }catch(e){
      el.innerHTML = `<span style="color:var(--danger)">❌ 请求失败: ${e.message}</span>`;
      this.messages[msgIdx].text = '请求失败: ' + e.message;
      this.messages[msgIdx].streaming = false;
    }
  },

  // 判断是否为翻译消息
  isTranslationMessage(userMessage, aiResponse){
    const transKeywords = ['翻译', 'translate', '意思是', 'what does', 'how to say'];
    return transKeywords.some(kw => userMessage.toLowerCase().includes(kw));
  },

  // 收藏翻译到笔记（弹出翻译卡片）
  saveTranslationAsNote(msgIdx){
    const msg = this.messages[msgIdx];
    if(!msg) return;

    const userMsg = this.messages[msgIdx - 1]?.text || '';
    const originalText = userMsg.replace(/^(翻译|请翻译|translate)[:：\s]*/i, '').trim();
    const translation = msg.text;

    const existing = DB.findNote(originalText);
    const isSaved = !!existing;
    const wordCount = originalText.split(/\s+/).length;
    const type = wordCount > 1 ? 'phrase' : 'word';
    const context = ReaderView.currentDoc && ReaderView.getContextForWord ? 
      ReaderView.getContextForWord(originalText.split(/\s+/)[0]) : '';

    Modal.show(isSaved ? '翻译详情' : 'AI翻译结果', `
      <div class="translate-modal" id="ai-translate-modal">
        <div class="tm-word" style="color:var(--primary);">${HomeView.esc(originalText)}</div>
        <div class="tm-status" id="ai-tm-status">${isSaved ? '已收藏' : 'AI翻译结果'}</div>
        <textarea class="tm-edit" id="ai-tm-edit" rows="4" placeholder="编辑翻译...">${isSaved ? HomeView.esc(existing.translation) : HomeView.esc(translation)}</textarea>
        <div class="tm-trans" id="ai-tm-trans" style="display:none;">${HomeView.esc(translation)}</div>
        ${context ? `<div style="font-size:12px;color:var(--text-3);margin-top:8px;padding:8px;background:var(--surface-2);border-radius:6px;">语境：${HomeView.esc(context)}</div>` : ''}
        <div style="font-size:11px;color:var(--text-4);margin-top:6px;">类型：${type === 'word' ? '单词' : '词组'}</div>
        <div class="modal-actions" id="ai-tm-actions"></div>
      </div>
    `, []);

    const actions = document.getElementById('ai-tm-actions');
    let btns = `<button class="btn" onclick="Modal.hide()">关闭</button>`;
    if(isSaved){
      btns += `<button class="btn btn-danger" onclick="AIChatPanel.removeTranslationNote('${existing.id}')">删除收藏</button>`;
      btns += `<button class="btn btn-primary" onclick="AIChatPanel.updateTranslationNote('${existing.id}')">保存修改</button>`;
    }else{
      btns += `<button class="btn btn-primary" onclick="AIChatPanel.doSaveTranslation('${HomeView.esc(originalText).replace(/'/g,"\\'")}', '${type}')">收藏到生词本</button>`;
    }
    actions.innerHTML = btns;
  },

  // 执行保存翻译到笔记
  doSaveTranslation(originalText, type){
    const translation = document.getElementById('ai-tm-edit').value.trim();
    if(!translation){
      Toast.show('请输入翻译内容');
      return;
    }
    const context = ReaderView.currentDoc && ReaderView.getContextForWord ? 
      ReaderView.getContextForWord(originalText.split(/\s+/)[0]) : '';
    const firstPos = ReaderView.buildFirstPos(ReaderView._lastPos || ReaderView.currentPos());
    DB.addNote(originalText, translation, context, ReaderView.currentDocId, type, firstPos);
    Modal.hide();
    Toast.show('已收藏到生词本');
    ReaderView.refreshSavedMarks();
  },

  // 更新已收藏的翻译
  updateTranslationNote(noteId){
    const translation = document.getElementById('ai-tm-edit').value.trim();
    if(!translation){
      Toast.show('请输入翻译内容');
      return;
    }
    const note = DB.data.notes.find(n => n.id === noteId);
    if(note){
      note.translation = translation;
      DB.saveSoon();
      Modal.hide();
      Toast.show('已更新翻译');
      ReaderView.refreshSavedMarks();
    }
  },

  // 删除笔记
  removeTranslationNote(noteId){
    if(confirm('确定要删除这条收藏吗？')){
      DB.data.notes = DB.data.notes.filter(n => n.id !== noteId);
      DB.save();
      Modal.hide();
      Toast.show('已删除生词记录');
      ReaderView.refreshSavedMarks();
    }
  }
};

