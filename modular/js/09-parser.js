/* [split] 源 index.html:3888-3993 | 解析器 Parser（分段 / 分句 / 关键段落识别） */
/* ========================================================
   解析器 Parser
   - 分段、分句、关键段落识别
======================================================== */
const Parser = {
  // 分段：按空行或换行分割
  splitParagraphs(content){
    const paras = content.split(/\n\s*\n/).map(p=>p.trim()).filter(p=>p.length>0);
    // 如果没有空行分隔，按单换行也分
    if(paras.length<=1){
      return content.split(/\n/).map(p=>p.trim()).filter(p=>p.length>0);
    }
    return paras;
  },
  // 分句：按句号、问号、感叹号分割（保留缩写处理）
  splitSentences(text){
    if(!text) return [];
    // 简单分句：在 . ! ? 后分割，但排除常见缩写
    const abbreviations = ['e.g','i.e','etc','vs','cf','al','Fig','Eq','No','Vol','pp','Dr','Mr','Mrs','Ms','Prof'];
    let result = [];
    let current = '';
    let words = text.split(' ');
    for(let i=0; i<words.length; i++){
      let w = words[i];
      current += (current?' ':'') + w;
      // 检查是否句末
      if(/[.!?]$/.test(w)){
        // 检查是否缩写
        const cleanW = w.replace(/[.!?]$/,'').toLowerCase();
        const isAbbrev = abbreviations.some(a => cleanW===a.toLowerCase());
        const nextW = words[i+1]||'';
        // 缩写 或 下一个词以小写开头（非句末）则不分
        if(isAbbrev){ continue; }
        if(nextW && /^[a-z]/.test(nextW) && !/^[a-z]*$/.test(nextW)===false){
          // 下一个词小写开头，可能不是新句子（如数字.5）
        }
        result.push(current.trim());
        current = '';
      }
    }
    if(current.trim()) result.push(current.trim());
    // 兜底：如果没有分句成功，整段作为一句
    if(result.length===0 && text.trim()) result = [text.trim()];
    return result;
  },
  // 从HTML中提取纯文本
  extractTextFromHtml(html){
    const temp = document.createElement('div');
    temp.innerHTML = html;
    // 移除 script 和 style
    temp.querySelectorAll('script, style, nav, header, footer, aside, .menu, .nav, .header, .footer').forEach(el=>el.remove());
    // 用换行替换块级元素
    temp.querySelectorAll('br, p, div, h1, h2, h3, h4, h5, h6, li, tr, td, th, blockquote, section, article, figure, figcaption').forEach(el=>{
      el.insertAdjacentText('afterend', '\n');
    });
    const text = temp.textContent || '';
    return text.replace(/\n{3,}/g, '\n\n').trim();
  },
  // 净化HTML，去除与主页面冲突的代码
  sanitizeHtml(html){
    const temp = document.createElement('div');
    temp.innerHTML = html;
    
    // 1. 移除所有 script 标签及内容
    temp.querySelectorAll('script').forEach(el => el.remove());
    
    // 2. 移除所有 style 标签和 link 样式表
    temp.querySelectorAll('style, link[rel="stylesheet"]').forEach(el => el.remove());
    
    // 3. 移除所有 on* 事件属性（onclick, onload, onerror 等）
    const allElements = temp.querySelectorAll('*');
    allElements.forEach(el => {
      const attrs = el.attributes;
      if(!attrs) return;
      const toRemove = [];
      for(let i = 0; i < attrs.length; i++){
        const name = attrs[i].name;
        if(name.startsWith('on') || name === 'on') toRemove.push(name);
      }
      toRemove.forEach(name => el.removeAttribute(name));
    });
    
    // 4. 移除 id 属性避免与主页面冲突（保留 class 用于样式）
    allElements.forEach(el => el.removeAttribute('id'));
    
    // 5. 移除 iframe（可能引入外部内容）
    temp.querySelectorAll('iframe').forEach(el => el.remove());
    
    // 6. 移除 base 标签（会干扰相对路径）
    temp.querySelectorAll('base').forEach(el => el.remove());
    
    // 7. 提取 <body> 内内容（浏览器解析时 <body> 在 div 内可能被忽略，兜底处理）
    const body = temp.querySelector('body');
    if(body && body !== temp){
      // 把 body 的子节点移到 temp
      while(body.firstChild) temp.appendChild(body.firstChild);
      body.remove();
    }
    
    // 8. 移除空的 <html> <head>
    temp.querySelectorAll('html, head').forEach(el => el.remove());
    
    return temp;
  }
};

