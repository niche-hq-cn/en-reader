/* [split] 源 index.html:13512-13723 | 设置界面 SettingsView */
/* ========================================================
   设置界面 SettingsView
========================================================*/
const SettingsView = {
  open(){
    const config = DB.data.settings.aiConfig || {};
    const providerKey = config.provider || 'siliconflow';
    const provider = AI_PROVIDERS[providerKey] || AI_PROVIDERS.siliconflow;
    
    // 生成提供商选项
    const providerOptions = Object.entries(AI_PROVIDERS).map(([key, p]) => 
      `<option value="${key}" ${key === providerKey ? 'selected' : ''}>${p.name}</option>`
    ).join('');
    
    Modal.show('', `
      <div class="settings-modal">
        <div class="settings-modal-header">
          <h3>⚙️ 设置</h3>
        </div>
        <div class="settings-modal-body">
          <div class="settings-section">
            <h4>🤖 AI助手配置</h4>
            
            <label>API 提供商</label>
            <select id="settings-provider" onchange="SettingsView.onProviderChange()">
              ${providerOptions}
            </select>
            <div class="settings-hint" id="settings-provider-hint">${provider.description}</div>
            
            <label>API Key</label>
            <input type="password" id="settings-api-key" placeholder="输入你的 API Key" value="${HomeView.esc(config.apiKey || '')}" />
            
            <label>自定义端点（仅自定义模式）</label>
            <input type="text" id="settings-base-url" placeholder="https://api.example.com/v1" value="${HomeView.esc(config.baseUrl || provider.baseUrl)}" style="display: ${providerKey === 'custom' ? 'block' : 'none'}" />
            
            <label>模型选择</label>
            <input type="text" id="settings-model" list="settings-model-list" placeholder="输入或选择模型名称" value="${HomeView.esc(config.model || provider.defaultModel)}" />
            <datalist id="settings-model-list">
              ${(provider.models.length ? provider.models : ['']).map(m => `<option value="${m}">`).join('')}
            </datalist>
            
            <label>温度（Temperature）<span id="settings-temp-value" style="margin-left:10px;font-weight:600;">${config.temperature || 0.7}</span></label>
            <input type="range" id="settings-temp" min="0" max="2" step="0.1" value="${config.temperature || 0.7}" oninput="document.getElementById('settings-temp-value').textContent=this.value" />
            
            <label>最大长度</label>
            <input type="number" id="settings-max-tokens" value="${config.maxTokens || 2048}" min="100" max="8192" />
            
            <div class="settings-actions">
              <button class="btn" onclick="SettingsView.testConnection()">🔍 测试连接</button>
              <button class="btn btn-primary" onclick="SettingsView.save()">💾 保存设置</button>
            </div>
            <div id="settings-test-result"></div>
          </div>
          
          <div class="settings-section">
            <h4>🎨 显示设置</h4>
            <label style="display:flex;align-items:center;gap:8px;font-weight:400;">
              <input type="checkbox" id="settings-streaming" ${config.streaming !== false ? 'checked' : ''} /> 启用流式输出
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-weight:400;margin-top:8px;">
              <input type="checkbox" id="settings-auto-collapse" ${config.autoCollapse !== false ? 'checked' : ''} /> 自动折叠思考过程
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-weight:400;margin-top:8px;">
              <input type="checkbox" id="settings-quick-save" ${(!DB.data.settings || DB.data.settings.quickSave !== false) ? 'checked' : ''} onchange="SettingsView.setQuickSave(this.checked)" /> 双击单词 = 翻译并收藏（快捷收藏）
            </label>
            <div class="settings-hint" style="margin-top:4px;">开启后双击阅读区任意单词即翻译并加入生词本；关闭后双击只查看释义，不再自动收藏。已收藏单词双击仅提示并展示释义。</div>
          </div>

          <div class="settings-section">
            <h4>🔌 离线翻译引擎（完全离线，不需要 API Key）</h4>
            <label style="display:flex;align-items:center;gap:8px;font-weight:400;">
              <input type="checkbox" id="settings-off-enable" ${(window.OfflineMT && OfflineMT.enabled) ? 'checked' : ''} onchange="OfflineMT.toggle(this.checked)" /> 启用离线引擎兜底（在线翻译失败时自动改用本地引擎）
            </label>
            <div class="settings-hint" id="settings-off-status" style="margin-top:8px;">${window.OfflineMT ? OfflineMT.label() : '离线引擎：未探测'}</div>
            <div class="settings-actions" style="margin-top:8px;">
              <button class="btn" id="settings-off-retry" onclick="OfflineMT.probe()">🔄 重新探测本地引擎</button>
            </div>
            <div class="settings-hint" style="margin-top:10px;line-height:1.7;">
              1. 用法：双击 output 目录下的 <b>一键启动阅读器.bat</b>，脚本会自动拉起本地服务并打开阅读器；看到 http://127.0.0.1:8790 即离线引擎已就绪（首次加载模型约 3–5 秒）。<br>
              2. 关闭：双击 output 目录下的 <b>停止本地服务.bat</b> 释放 8791 / 8790 端口即可，本阅读器会自动回到「在线 + 明确失败提示」模式。<br>
              3. 翻译顺序：本地 ECDICT 词典 → 在线机翻 → 离线引擎 → 明确失败提示，任一环失败都不会卡住阅读。<br>
              4. 体积：模型 117MB + 运行时 21MB ≈ 139MB，全部在本机运行，不联网、不上传任何文本。
            </div>
          </div>

          <div class="settings-section">
            <h4>🔍 OCR 自动化与缓存持久化</h4>
            <label style="display:flex;align-items:center;gap:8px;font-weight:400;">
              <input type="checkbox" id="settings-ocr-auto" ${(DB.data.settings.ocrAuto && DB.data.settings.ocrAuto.enabled === false) ? '' : 'checked'} onchange="OcrAuto.setEnabled(this.checked)" /> 导入扫描件时自动识别（无文本层页占比 ≥ 30%，纯文本 PDF 不触发）
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-weight:400;margin-top:8px;">
              <input type="checkbox" id="settings-ocr-boot" ${(DB.data.settings.ocrAuto && DB.data.settings.ocrAuto.bootScan === false) ? '' : 'checked'} onchange="OcrAuto.setBootScan(this.checked)" /> 每次启动自检缺失页并自动排队补扫（不打开 PDF，仅读元数据）
            </label>
            <div class="settings-hint" id="settings-ocr-status" style="margin-top:8px;line-height:1.7;">统计中…</div>
            <div class="settings-actions" style="margin-top:8px;">
              <button class="btn" onclick="OcrAuto.scanNow()">⚡ 立即自检并补扫</button>
              <button class="btn" onclick="OcrAuto.showQueueBar()">📋 查看补扫进度</button>
              <button class="btn" id="settings-ocr-recheck" onclick="OcrAuto.fixTextLayerMisjudge()">🩺 重新检测文本层（修复误判）</button>
            </div>
            <div class="settings-hint" id="settings-ocr-persist" style="margin-top:10px;line-height:1.7;">读取持久化状态…</div>
            <div class="settings-actions" style="margin-top:8px;">
              <button class="btn" onclick="FStore.requestPersist().then(()=>OcrAuto.refreshSettingsPanel())">🔐 申请持久化授权</button>
              <button class="btn" onclick="OcrCacheBackup.exportAll()">⬇ 导出 OCR 缓存</button>
            </div>
          </div>

          <div class="settings-section">
            <h4>💾 OCR 缓存备份（导出 / 导入 JSON）</h4>
            <div class="settings-hint" style="line-height:1.7;">
              扫描页的识别结果存在浏览器 IndexedDB 里，浏览器被深度清理或换电脑时可能丢失（重跑每页约 2~3 秒）。这里可把全部 OCR 缓存导出成一份 <b>ocr-cache.json</b>，需要时再导入还原。<br>
              导入按 docKey（文件内容指纹）校验：只有能匹配上当前文档库的条目才写回，且按页合并；不改动 PDF、笔记与阅读进度。
            </div>
            <div class="settings-actions" style="margin-top:8px;">
              <button class="btn" onclick="OcrCacheBackup.exportAll()">⬇ 导出 OCR 缓存</button>
              <button class="btn" onclick="OcrCacheBackup.triggerImport()">⬆ 导入 OCR 缓存</button>
              <input type="file" id="ocr-cache-file" accept=".json,application/json" style="display:none;" onchange="OcrCacheBackup.importFile(this)" />
            </div>
            <div class="settings-hint" id="ocr-cache-status" style="margin-top:8px;">尚未导出 / 导入</div>
          </div>
        </div>
      </div>
    `, [
      {text:'关闭', class:'btn', action:()=>Modal.hide()}
    ]);
    // 【v29】面板渲染后异步填充 OCR 自动化统计与持久化状态（不阻塞打开）
    setTimeout(()=>{ try{ OcrAuto.refreshSettingsPanel(); }catch(e){} }, 0);
  },
  
  onProviderChange(){
    const providerKey = document.getElementById('settings-provider').value;
    const provider = AI_PROVIDERS[providerKey] || AI_PROVIDERS.siliconflow;
    
    // 更新提示
    document.getElementById('settings-provider-hint').textContent = provider.description;
    
    // 更新自定义端点显示
    document.getElementById('settings-base-url').style.display = providerKey === 'custom' ? 'block' : 'none';
    
    // 更新模型列表（datalist）
    const modelInput = document.getElementById('settings-model');
    const modelList = document.getElementById('settings-model-list');
    modelList.innerHTML = provider.models.map(m => 
      `<option value="${m}">`
    ).join('');
    modelInput.value = provider.defaultModel;
    
    // 更新端点输入框默认值
    document.getElementById('settings-base-url').value = provider.baseUrl;
  },
  
  save(){
    const provider = document.getElementById('settings-provider').value;
    const apiKey = document.getElementById('settings-api-key').value.trim();
    const model = document.getElementById('settings-model').value;
    const baseUrl = document.getElementById('settings-base-url').value.trim();
    const temperature = parseFloat(document.getElementById('settings-temp').value);
    const maxTokens = parseInt(document.getElementById('settings-max-tokens').value);
    const streaming = document.getElementById('settings-streaming').checked;
    const autoCollapse = document.getElementById('settings-auto-collapse').checked;
    
    DB.data.settings.aiConfig = {
      provider,
      apiKey,
      model,
      baseUrl: provider === 'custom' ? baseUrl : '',
      temperature,
      maxTokens,
      streaming,
      autoCollapse
    };
    DB.save();
    Toast.show('设置已保存');
    Modal.hide();
  },
  // v31 双击快捷收藏开关：即时生效并落盘（不依赖「保存设置」按钮）
  setQuickSave(on){
    if(!DB.data.settings) DB.data.settings = {};
    DB.data.settings.quickSave = !!on;
    DB.save();
    Toast.show(on ? '已开启双击快捷收藏' : '已关闭双击快捷收藏');
  },
  
  async testConnection(){
    const provider = document.getElementById('settings-provider').value;
    const apiKey = document.getElementById('settings-api-key').value.trim();
    const model = document.getElementById('settings-model').value;
    const baseUrl = document.getElementById('settings-base-url').value.trim();
    
    if(!apiKey){
      Toast.show('请先输入 API Key');
      return;
    }
    const result = document.getElementById('settings-test-result');
    result.innerHTML = '<span style="color:var(--warning)">⏳ 测试中...</span>';
    
    const config = {
      provider,
      apiKey,
      model,
      baseUrl: provider === 'custom' ? baseUrl : AI_PROVIDERS[provider].baseUrl,
      authType: AI_PROVIDERS[provider].authType
    };
    
    const testResult = await AIHelper.testConnection(config);
    if(testResult.success){
      result.innerHTML = '<span style="color:var(--success)">✅ ' + testResult.message + '</span>';
    }else{
      result.innerHTML = '<span style="color:var(--danger)">❌ ' + testResult.message + '</span>';
    }
  }
};

