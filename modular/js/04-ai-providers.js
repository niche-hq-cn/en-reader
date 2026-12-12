/* [split] 源 index.html:2247-2627 | AI 服务：AI_PROVIDERS 配置模板 + AIHelper API 调用 */
// AI 提供商配置模板
const AI_PROVIDERS = {
  siliconflow: {
    name: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: ['Qwen/Qwen3-8B', 'Qwen/Qwen2.5-7B-Instruct', 'Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V2.5', 'THUDM/glm-4-9b-chat'],
    defaultModel: 'Qwen/Qwen3-8B',
    authType: 'bearer',
    description: '国内稳定的AI API平台，支持多种模型'
  },
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-coder', 'deepseek-r1', 'deepseek-r2'],
    defaultModel: 'deepseek-chat',
    authType: 'bearer',
    description: '深度求索，高性能中文模型'
  },
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'],
    defaultModel: 'gpt-4o-mini',
    authType: 'bearer',
    description: 'OpenAI官方API'
  },
  gemini: {
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-1.0-pro'],
    defaultModel: 'gemini-1.5-flash',
    authType: 'api-key',
    apiKeyParam: 'key',
    description: 'Google Gemini API'
  },
  anthropic: {
    name: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-3-5-sonnet-20241022', 'claude-3-opus-20240229', 'claude-3-sonnet-20240229'],
    defaultModel: 'claude-3-5-sonnet-20241022',
    authType: 'bearer',
    description: 'Anthropic Claude 系列模型'
  },
  custom: {
    name: '自定义',
    baseUrl: '',
    models: [],
    defaultModel: '',
    authType: 'bearer',
    description: '自定义API端点'
  }
};

// AI API 调用助手
const AIHelper = {
  // 获取完整的API配置
  getConfig(){
    const config = DB.data.settings.aiConfig || {};
    const providerKey = config.provider || 'siliconflow';
    const provider = AI_PROVIDERS[providerKey] || AI_PROVIDERS.siliconflow;
    
    return {
      provider: providerKey,
      apiKey: config.apiKey || '',
      model: config.model || provider.defaultModel,
      baseUrl: config.baseUrl || provider.baseUrl,
      authType: config.authType || provider.authType,
      apiKeyParam: config.apiKeyParam || provider.apiKeyParam,
      temperature: config.temperature || 0.7,
      maxTokens: config.maxTokens || 2048,
      streaming: config.streaming !== false,
      autoCollapse: config.autoCollapse !== false
    };
  },
  
  // 获取聊天完成API端点
  getChatEndpoint(){
    const config = this.getConfig();
    const baseUrl = config.baseUrl.replace(/\/$/, '');
    
    if(config.provider === 'gemini'){
      return `${baseUrl}/models/${config.model}:generateContent`;
    }
    
    if(config.provider === 'anthropic'){
      return `${baseUrl}/messages`;
    }
    
    return `${baseUrl}/chat/completions`;
  },
  
  // 构建请求头
  getHeaders(){
    const config = this.getConfig();
    const headers = {
      'Content-Type': 'application/json'
    };
    
    if(!config.apiKey) return headers;
    
    if(config.authType === 'bearer'){
      headers['Authorization'] = `Bearer ${config.apiKey}`;
    }else if(config.authType === 'api-key'){
      // API key作为查询参数或特殊header
    }
    
    if(config.provider === 'anthropic'){
      headers['anthropic-version'] = '2023-06-01';
    }
    
    return headers;
  },
  
  // 构建请求体
  buildRequestBody(messages, options = {}){
    const config = this.getConfig();
    const {
      model = config.model,
      temperature = config.temperature,
      maxTokens = config.maxTokens,
      stream = config.streaming,
      system = ''
    } = options;
    
    if(config.provider === 'gemini'){
      return {
        contents: messages.map(m => {
          // 数组内容（vision）：转为文本 + inline_data
          const parts = [];
          if(Array.isArray(m.content)){
            m.content.forEach(p => {
              if(p.type === 'text') parts.push({ text: p.text });
              else if(p.type === 'image_url' && p.image_url?.url){
                const mm = p.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
                if(mm) parts.push({ inline_data: { mime_type: mm[1], data: mm[2] } });
              }
            });
          }else{
            parts.push({ text: String(m.content || '') });
          }
          return {
            role: m.role === 'user' ? 'user' : 'model',
            parts
          };
        }),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens
        }
      };
    }

    if(config.provider === 'anthropic'){
      return {
        model,
        messages: messages.slice(-10).map(m => {
          // 数组内容（vision）：转为 anthropic 格式
          if(Array.isArray(m.content)){
            const blocks = m.content.map(p => {
              if(p.type === 'text') return { type: 'text', text: p.text };
              if(p.type === 'image_url' && p.image_url?.url){
                const mm = p.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
                if(mm) return { type: 'image', source: { type: 'base64', media_type: mm[1], data: mm[2] } };
              }
              return { type: 'text', text: '' };
            });
            return { role: m.role, content: blocks };
          }
          return { role: m.role, content: m.content };
        }),
        max_tokens: maxTokens,
        temperature,
        stream
      };
    }
    
    const body = {
      model,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream
    };
    
    if(system && messages[0]?.role !== 'system'){
      body.messages.unshift({ role: 'system', content: system });
    }

    return body;
  },

  // 判断当前模型是否可能支持视觉（多模态图片输入）
  // 启发式：模型名包含 gpt-4o / gpt-4-vision / gpt-4-turbo / vision / vl / image / qwen-vl / glm-4v / claude-3 / gemini 等关键字
  supportsVision(){
    const config = this.getConfig();
    const m = (config.model || '').toLowerCase();
    if(/gpt-4o|gpt-4\.o|gpt-4-vision|gpt-4-turbo|gpt-4\.\d|vision|multimodal|\bvl\b|qwen-vl|qwen2-vl|qwenvl|glm-4v|glm-4\.6|claude-3|claude-sonnet|claude-opus|claude-haiku|gemini|deepseek-vl|step-1v|step-1x|yi-vl|llava|internvl|cogvlm/i.test(m)){
      return true;
    }
    return false;
  },

  // 构建带图片的 user 消息内容（OpenAI vision 格式）
  // figures: [{dataUrl, caption, mime}]
  // 返回数组内容（若模型不支持视觉或无图，则返回纯文本字符串）
  buildVisionContent(text, figures){
    if(!figures || figures.length === 0 || !this.supportsVision()){
      return text; // 纯文本
    }
    const content = [];
    if(text) content.push({ type: 'text', text });
    // 限制图片数量，避免请求过大
    const maxImgs = 6;
    figures.slice(0, maxImgs).forEach((f, i) => {
      if(!f.dataUrl) return;
      content.push({
        type: 'text',
        text: `（文档图表 ${i + 1}：${f.caption || ''}）`
      });
      content.push({
        type: 'image_url',
        image_url: { url: f.dataUrl }
      });
    });
    return content;
  },

  // 从message/delta中提取文本（兼容字符串、数组、对象格式）
  extractMsgText(msg){
    if(!msg) return '';
    if(typeof msg === 'string') return msg;
    if(Array.isArray(msg)){
      return msg.map(p => {
        if(typeof p === 'string') return p;
        if(p?.text) return p.text;
        if(p?.output_text) return p.output_text;
        if(p?.reasoning_content) return p.reasoning_content;
        return '';
      }).join('');
    }
    if(typeof msg === 'object'){
      return msg.text || msg.output_text || msg.reasoning_content || '';
    }
    return String(msg);
  },

  // 解析流式响应
  async *parseStream(response){
    const config = this.getConfig();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    
    while(true){
      const { done, value } = await reader.read();
      if(done) break;
      buffer += decoder.decode(value, { stream: true });
      
      if(config.provider === 'gemini'){
        // Gemini SSE格式
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for(const part of parts){
          if(part.startsWith('data: ')){
            const jsonStr = part.slice(6);
            if(jsonStr === '[DONE]') continue;
            try{
              const json = JSON.parse(jsonStr);
              const text = this.extractMsgText(json.candidates?.[0]?.content?.parts);
              if(text) yield text;
            }catch(e){}
          }
        }
      }else{
        // 标准OpenAI兼容格式
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for(const line of lines){
          const trimmed = line.trim();
          if(!trimmed || !trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if(data === '[DONE]') continue;
          try{
            const json = JSON.parse(data);
            const delta = json.choices?.[0]?.delta;
            if(delta){
              const text = this.extractMsgText(delta.content);
              if(text) yield text;
            }
          }catch(e){}
        }
      }
    }
  },
  
  // 获取完整响应
  async getFullResponse(response){
    const config = this.getConfig();
    const data = await response.json();
    
    if(config.provider === 'gemini'){
      return this.extractMsgText(data.candidates?.[0]?.content?.parts);
    }
    
    if(config.provider === 'anthropic'){
      return this.extractMsgText(data.content);
    }
    
    return this.extractMsgText(data.choices?.[0]?.message?.content);
  },
  
  // 测试连接
  async testConnection(config){
    const finalConfig = config || this.getConfig();
    if(!finalConfig.apiKey) return { success: false, message: '请输入API Key' };
    
    let endpoint;
    let body;
    
    if(finalConfig.provider === 'gemini'){
      endpoint = `${finalConfig.baseUrl.replace(/\/$/, '')}/models/${finalConfig.model}:generateContent?key=${finalConfig.apiKey}`;
      body = JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
        generationConfig: { maxOutputTokens: 10 }
      });
    }else{
      const helperConfig = { ...this.getConfig(), ...finalConfig };
      endpoint = AIHelper._getEndpoint(helperConfig);
      body = JSON.stringify({
        model: helperConfig.model,
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 10
      });
    }
    
    try{
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: AIHelper._getHeaders(finalConfig),
        body
      });
      
      if(response.ok){
        return { success: true, message: '连接成功！' };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, message: err.error?.message || err.message || `请求失败: ${response.status}` };
    }catch(e){
      return { success: false, message: e.message };
    }
  },
  
  // 内部方法：获取端点
  _getEndpoint(config){
    const baseUrl = config.baseUrl.replace(/\/$/, '');
    if(config.provider === 'gemini'){
      return `${baseUrl}/models/${config.model}:generateContent`;
    }
    if(config.provider === 'anthropic'){
      return `${baseUrl}/messages`;
    }
    return `${baseUrl}/chat/completions`;
  },
  
  // 内部方法：获取headers
  _getHeaders(config){
    const headers = { 'Content-Type': 'application/json' };
    if(!config.apiKey) return headers;
    
    if(config.authType === 'bearer'){
      headers['Authorization'] = `Bearer ${config.apiKey}`;
    }
    
    if(config.provider === 'anthropic'){
      headers['anthropic-version'] = '2023-06-01';
    }
    
    return headers;
  }
};

