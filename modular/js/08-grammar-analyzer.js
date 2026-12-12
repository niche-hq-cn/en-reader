/* [split] 源 index.html:3177-3887 | 本地语法分析引擎 GrammarAnalyzer */
/* ========================================================
   本地语法分析引擎 GrammarAnalyzer
   - 基于规则的英语句法成分识别（无需AI）
   - 适配英文文本常见句式
======================================================== */
const GrammarAnalyzer = {
  // 连系动词
  COPULAS: new Set(['is','are','was','were','be','been','being','am','seem','seems','appeared','appears','remain','remains','become','becomes','became','prove','proves','proved']),
  // 助动词（含情态）
  AUX_VERBS: new Set(['has','have','had','do','does','did','will','would','can','could','shall','should','may','might','must','ought']),
  // 从句引导词
  SUBORD_CONJ: /\b(that|which|who|whom|whose|where|when|why|because|although|though|while|whereas|if|unless|since|until|before|after|once|as|than|whether)\b/gi,
  // 英文文本常见过去分词（作定语/表语）
  MEDICAL_PARTICIPLES: new Set(['randomized','assigned','received','treated','diagnosed','defined','classified','associated','related','compared','adjusted','stratified','derived','obtained','collected','measured','assessed','evaluated','reported','included','excluded','enrolled','recruited','followed','observed','detected','found','shown','demonstrated','based','categorized','divided','grouped','selected','completed','performed','conducted','analyzed','calculated','estimated','predicted','modeled','simulated']),
  // 介词
  PREPOSITIONS: new Set(['in','on','at','to','for','of','with','by','from','as','into','through','during','before','after','above','below','between','among','across','against','within','without','upon','toward','towards','until','about','under','over','behind','beyond','despite','except','per','via','versus','vs','amongst']),
  // 冠词
  ARTICLES: new Set(['the','a','an','this','that','these','those']),
  // 常见名词（英文文本+通用词汇）
  COMMON_NOUNS: new Set([
    // 医学基础
    'patients','patient','disease','diseases','treatment','therapy','therapies','drug','drugs','dose','dosage','doses','response','responses','reduction','increase','decrease','mortality','morbidity','incidence','prevalence','diagnosis','prognosis','symptom','symptoms','syndrome','medicine','medication','medications','decline','impairment','placebo','placebos','cognitive',
    // 专有名词/药物
    'lecanemab','alzheimer','alzheimers','apolipoprotein','antibody','antibodies','antigen','antigens','receptor','receptors','enzyme','enzymes','hormone','hormones','peptide','peptides','vaccine','vaccines','pathogen','pathogens',
    // 遗传学
    'carrier','carriers','heterozygote','heterozygotes','non-carriers','non-carrier','homozygote','homozygotes','genotype','genotypes','phenotype','phenotypes','allele','alleles','variant','variants','mutation','mutations','polymorphism','polymorphisms','gene','genes','protein','proteins',
    // 疾病
    'cancer','cancers','carcinoma','carcinomas','sarcoma','sarcomas','lymphoma','lymphomas','leukemia','melanoma','tumor','tumors','neoplasm','neoplasms','adenoma','glioma','meningioma',
    'diabetes','diabetic','diabetics','mellitus','nephropathy','retinopathy','neuropathy','cardiomyopathy','atherosclerosis','hypertension','hypotension','ischemia','infarction','infarctions','thrombosis','embolism','aneurysm','aneurysms','stenosis','sclerosis','sepsis','septicemia',
    'dementia','dementias','parkinson','parkinsonism','epilepsy','epilepsies','seizure','seizures','stroke','migraine','migraines','headache','headaches','paralysis','paresis','tremor','tremors',
    'infection','infections','inflammation','bacteria','virus','viruses','pneumonia','hepatitis','nephritis','colitis','arthritis','osteoporosis','anemia','leukopenia','thrombocytopenia',
    // 研究
    'study','studies','results','result','findings','finding','data','sample','samples','group','groups','case','cases','control','controls','cohort','population','method','methods','analysis','conclusion','conclusions','report','reports','research','author','authors','participant','participants','subject','subjects','volunteer','volunteers','size','design',
    // 生物学
    'cell','cells','tissue','tissues','organ','organs','system','systems','model','models','marker','markers','biomarker','biomarkers','target','targets','mechanism','mechanisms','pathway','pathways','activity','activities','function','functions','expression','expressions','level','levels','concentration','concentrations',
    // 临床终点/安全性
    'endpoint','endpoints','criterion','criteria','score','scores','scale','scales','index','indices','questionnaire','questionnaires','assessment','assessments','severity','efficacy','safety','tolerability','adverse','event','events','reaction','reactions','side','complication','complications','comorbidity','comorbidities','prognostic','predictor','predictors','surrogate','indicator','indicators',
    // 通用
    'rate','rates','risk','factor','factors','outcome','outcomes','effect','effects','change','changes','difference','differences','significance','value','values','time','period','phase','stage','step','part','portion','section','area','region','field','type','kind','sort','form','structure','component','element','feature','characteristic','property','quality','quantity','number','amount','volume','length','width','height','weight','age','year','years','month','months','day','days','hour','hours','trial','trials',
    // 人/动物
    'woman','women','man','men','child','children','infant','infants','adult','adults','people','person','persons','individual','individuals','mouse','mice','rat','rats','human','humans'
  ]),
  // 常见动词（过去式/过去分词/原形）
  COMMON_VERBS: new Set([
    'showed','shown','show','shows','showing','demonstrated','demonstrate','demonstrates','demonstrating','received','receive','receives','receiving','had','have','has','having','did','do','does','doing','done','found','find','finds','finding','reported','report','reports','reporting','included','include','includes','including','compared','compare','compares','comparing','randomized','randomize','randomizes','randomizing','assigned','assign','assigns','assigning','treated','treat','treats','treating','diagnosed','diagnose','diagnoses','diagnosing','measured','measure','measures','measuring','assessed','assess','assesses','assessing','analyzed','analyze','analyzes','analyzing','performed','perform','performs','performing','conducted','conduct','conducts','conducting','observed','observe','observes','observing','associated','associate','associates','associating','remained','remain','remains','remaining','became','become','becomes','becoming','seemed','seem','seems','seeming','proved','prove','proves','proving','appeared','appear','appears','appearing','indicated','indicate','indicates','indicating','revealed','reveal','reveals','revealing','suggests','suggest','suggested','suggesting','supports','support','supported','supporting','increased','increase','increases','increasing','decreased','decrease','decreases','decreasing','reduced','reduce','reduces','reducing','improved','improve','improves','improving','caused','cause','causes','causing','led','lead','leads','leading','made','make','makes','making','gave','give','gives','giving','given','took','take','takes','taking','taken','used','use','uses','using','produced','produce','produces','producing','resulted','result','results','resulting','occurred','occur','occurs','occurring','developed','develop','develops','developing','presented','present','presents','presenting','described','describe','describes','describing','considered','consider','considers','considering','examined','examine','examines','examining','investigated','investigate','investigates','investigating','evaluated','evaluate','evaluates','evaluating','determined','determine','determines','determining','established','establish','establishes','establishing','identified','identify','identifies','identifying','detected','detect','detects','detecting'
  ]),

  // 判断是否为名词
  isLikelyNoun(token){
    const w = token.lower;
    if(this.ARTICLES.has(w)) return true;
    if(this.COMMON_NOUNS.has(w)) return true;
    if(/(?:tion|ment|ness|ity|ism|ist|ship|hood|ance|ence|dom|sis|ure)$/.test(w) && w.length > 4) return true;
    if(/(?:er|or)$/.test(w) && w.length > 4 && !this.COMMON_VERBS.has(w)) return true;
    if(/s$/.test(w) && !/ss$|us$|is$|as$/.test(w) && w.length > 3){
      if(!this.COMMON_VERBS.has(w) && !this.AUX_VERBS.has(w) && !this.COPULAS.has(w)) return true;
    }
    return false;
  },

  // 判断是否为动词
  isLikelyVerb(token){
    const w = token.lower;
    if(this.COMMON_VERBS.has(w)) return true;
    if(this.AUX_VERBS.has(w) || this.COPULAS.has(w)) return true;
    if(/(?:ed|ing)$/.test(w) && w.length > 4){
      if(!this.COMMON_NOUNS.has(w)) return true;
    }
    if(/(?:ize|ise|ify|ate)$/.test(w) && w.length > 4) return true;
    return false;
  },

  // 判断是否为形容词
  isLikelyAdjective(token){
    const w = token.lower;
    if(/(?:al|ive|ous|ful|less|able|ible|ic|ish)$/.test(w) && w.length > 4) return true;
    if(/(?:er|est)$/.test(w) && w.length > 4) return true;
    return false;
  },

  // 判断是否为"核心名词"（可作为短语中心语的候选）
  _isCoreNoun(token){
    const w = token.lower;
    const baseWord = w.replace(/'s$/, '');
    if(baseWord.length <= 1) return false;
    if(/[0-9]/.test(w)) return false;
    if(this.ARTICLES.has(w)) return false;
    if(this.PREPOSITIONS.has(w)) return false;
    if(this.COPULAS.has(w) || this.AUX_VERBS.has(w)) return false;
    if(this.COMMON_NOUNS.has(baseWord) || this.COMMON_NOUNS.has(w)) return true;
    if(this.COMMON_VERBS.has(w) && !this.COMMON_NOUNS.has(w)) return false;
    if(/(?:tion|ment|ness|ity|ism|ist|ship|hood|ance|ence|dom|sis|ure|age|cy)$/.test(baseWord) && baseWord.length > 3) return true;
    if(/(?:er|or|ee)$/.test(baseWord) && baseWord.length > 3 && !this.COMMON_VERBS.has(baseWord)) return true;
    if(/s$/.test(baseWord) && !/ss$|us$|is$|as$/.test(baseWord) && baseWord.length > 3){
      if(!this.COMMON_VERBS.has(baseWord)) return true;
    }
    if(baseWord.length > 3 && !this.isLikelyVerb(token) && !this.isLikelyAdjective(token)) return true;
    return false;
  },

  // 从tokens中找下一个谓语动词索引（辅助splitClauses）
  _findNextVerb(tokens, start){
    for(let i = start; i < tokens.length; i++){
      const w = tokens[i].lower;
      if(this.COPULAS.has(w) || this.AUX_VERBS.has(w)) return i;
      if(this.COMMON_VERBS.has(w) && !this.COMMON_NOUNS.has(w)) return i;
      if(/ed$/.test(w) && w.length > 4 && this.COMMON_VERBS.has(w) && !this.COMMON_NOUNS.has(w)) return i;
    }
    return -1;
  },

  // 提取名词短语的中心语（head word）
  extractHeadWord(text){
    if(!text || text.length < 2) return null;
    let cleaned = text.replace(/\s*\([^)]*\)/g, '');
    cleaned = cleaned.replace(/\s*\[[^\]]*\]/g, '');
    if(!cleaned.trim()) cleaned = text;
    const tokens = [];
    const regex = /([A-Za-z][A-Za-z'-]*(?:\.[A-Za-z]+)?)|([0-9]+(?:\.[0-9]+)?%)|([0-9]+(?:\.[0-9]+)?)|([,;:()\-–—.])|(\s+)/g;
    let match;
    while((match = regex.exec(cleaned)) !== null){
      if(match[5]) continue;
      const word = match[0];
      tokens.push({ text: word, start: match.index, end: match.index + word.length, lower: word.toLowerCase() });
    }
    if(tokens.length === 0) return null;
    let effectiveTokens = tokens;
    for(let i = 0; i < tokens.length; i++){
      const w = tokens[i].lower;
      if(['who','which','whom','whose','that'].includes(w) && i > 0 && this._isCoreNoun(tokens[i-1])){
        effectiveTokens = tokens.slice(0, i);
        break;
      }
    }
    const prepIndices = [];
    for(let i = 0; i < effectiveTokens.length; i++){
      if(this.PREPOSITIONS.has(effectiveTokens[i].lower)) prepIndices.push(i);
    }
    const getNearestPrepLeft = (idx) => {
      let nearest = -1;
      for(const pIdx of prepIndices){
        if(pIdx < idx) nearest = pIdx;
        else break;
      }
      return nearest;
    };
    let rightmostNounIdx = -1;
    for(let i = effectiveTokens.length - 1; i >= 0; i--){
      const t = effectiveTokens[i];
      if(/[,;:.]/.test(t.text)) continue;
      const nearestPrep = getNearestPrepLeft(i);
      if(nearestPrep >= 0) continue;
      if(this._isCoreNoun(t)){ rightmostNounIdx = i; break; }
    }
    if(rightmostNounIdx < 0) return null;
    let startIdx = rightmostNounIdx;
    while(startIdx - 2 >= 0){
      const conj = effectiveTokens[startIdx - 1].lower;
      if(!['and','or','nor'].includes(conj)) break;
      if(!this._isCoreNoun(effectiveTokens[startIdx - 2])) break;
      startIdx -= 2;
    }
    const startPos = effectiveTokens[startIdx].start;
    const endPos = effectiveTokens[rightmostNounIdx].end;
    return cleaned.substring(startPos, endPos);
  },

  // 主分析入口
  analyze(sentence){
    const text = sentence.trim();
    if(!text) return this.emptyResult();
    this.originalText = text;  // 供reconstructText使用

    // 1. 词元化（保留位置）
    const tokens = this.tokenize(text);
    if(tokens.length < 3) return this.simpleResult(text, tokens);

    // 2. 识别从句边界
    const clauses = this.splitClauses(text, tokens);

    // 3. 对每个从句做成分分析
    const components = [];
    // clausedepth基于从句数量：1个从句=简单句，多个=复合句
    let clausedepth = clauses.length > 1 ? 2 : 1;
    for(const clause of clauses){
      const analyzed = this.analyzeClause(clause);
      if(analyzed){
        components.push(analyzed);
      }
    }

    // 4. 提取主干
    const main = this.extractMainClause(components);
    const structure = this.describeStructure(components, clausedepth);
    const tip = this.generateTip(text, components, clausedepth);

    return { main, structure, components, clausedepth, tip };
  },

  // 词元化：保留原文片段 + 词性标注
  tokenize(text){
    const tokens = [];
    // 捕获组: 1=单词 2=百分比 3=数字 4=标点 5=空白
    const regex = /([A-Za-z][A-Za-z'-]*(?:\.[A-Za-z]+)?)|([0-9]+(?:\.[0-9]+)?%)|([0-9]+(?:\.[0-9]+)?)|([,;:()\-–—.])|(\s+)/g;
    let match;
    while((match = regex.exec(text)) !== null){
      if(match[5]) continue; // 跳过纯空白（第5组）
      const word = match[0];
      tokens.push({
        text: word,
        start: match.index,
        end: match.index + word.length,
        lower: word.toLowerCase()
      });
    }
    return tokens;
  },

  // 从句切分：基于从属连词、逗号和关系代词
  splitClauses(text, tokens){
    const conjPositions = [];
    const conjRegex = new RegExp(this.SUBORD_CONJ.source, 'gi');
    let m;
    while((m = conjRegex.exec(text)) !== null){
      conjPositions.push({ start: m.index, conj: m[0].toLowerCase() });
    }

    if(conjPositions.length === 0){
      return [{ text: text, type: 'main', conj: null }];
    }

    // 特殊处理：句首是状语从句引导词（although/while/because/if/when等）
    // 在第一个逗号处切分从句和主句
    const ADV_CONJS = ['although','though','while','whereas','because','since','as','if','unless','when','before','after','until','once','where'];
    const firstConj = conjPositions[0];
    if(firstConj.start === 0 && ADV_CONJS.includes(firstConj.conj)){
      const commaIdx = text.indexOf(',');
      if(commaIdx > 0){
        const advText = text.substring(0, commaIdx).trim();
        const mainText = text.substring(commaIdx + 1).trim();
        const clauses = [];
        if(advText) clauses.push({ text: advText, type: 'adverbial', conj: firstConj.conj });
        if(mainText) clauses.push({ text: mainText, type: 'main', conj: null });
        return clauses;
      }
    }

    // 一般情况：按从属连词切分
    // 策略：that引导宾语从句延伸到句末；who/which引导定语从句延伸到句末或逗号
    const clauses = [];
    let lastEnd = 0;
    // 跟踪上一个that/whether宾语从句的范围，避免嵌套的who/which重复切分
    let lastThatRange = null;
    for(let i = 0; i < conjPositions.length; i++){
      const cp = conjPositions[i];
      // 如果who/which嵌套在that宾语从句内且无逗号分隔，跳过（作为宾语从句的嵌套子成分）
      if(['who','which','whom','whose'].includes(cp.conj) && lastThatRange &&
         cp.start > lastThatRange.start && cp.start < lastThatRange.end){
        const commaBefore = text.lastIndexOf(',', cp.start);
        if(commaBefore < lastThatRange.start){
          continue;
        }
      }
      // 主句部分（从上一个切分点到这个连词前）
      if(cp.start > lastEnd){
        let mainText = text.substring(lastEnd, cp.start).replace(/[,;]\s*$/, '').trim();
        if(mainText) clauses.push({ text: mainText, type: 'main', conj: null, start: lastEnd });
      }
      // 从句部分
      let nextStart;
      if(['that','whether'].includes(cp.conj)){
        nextStart = text.length;
        lastThatRange = { start: cp.start, end: nextStart };
      } else if(['who','which','whom','whose','where','when','why'].includes(cp.conj)){
        const commaAfter = text.indexOf(',', cp.start + 1);
        const nextConj = i + 1 < conjPositions.length ? conjPositions[i+1].start : text.length;
        let defaultEnd = (commaAfter > 0 && commaAfter < nextConj) ? commaAfter : nextConj;
        // 特殊处理：定语从句who/which后若出现第二个谓语，切分在第二个谓语前
        if(['who','which','whom','whose'].includes(cp.conj)){
          const subText = text.substring(cp.start, defaultEnd);
          const subTokens = this.tokenize(subText);
          const firstVerb = this._findNextVerb(subTokens, 1);
          if(firstVerb > 0){
            const secondVerb = this._findNextVerb(subTokens, firstVerb + 1);
            if(secondVerb > 0){
              defaultEnd = cp.start + subTokens[secondVerb].start;
            }
          }
        }
        nextStart = defaultEnd;
      } else {
        nextStart = i + 1 < conjPositions.length ? conjPositions[i+1].start : text.length;
      }
      let clauseText = text.substring(cp.start, nextStart).replace(/[,;]\s*$/, '').trim();
      if(clauseText) clauses.push({ text: clauseText, type: 'subordinate', conj: cp.conj, start: cp.start });
      lastEnd = nextStart;
    }
    if(lastEnd < text.length){
      const rest = text.substring(lastEnd).replace(/[,;]\s*$/, '').trim();
      if(rest) clauses.push({ text: rest, type: 'main', conj: null, start: lastEnd });
    }

    // 标记句首状语从句
    if(clauses.length > 0 && clauses[0].type === 'subordinate'){
      const fc = clauses[0].conj;
      if(ADV_CONJS.includes(fc) || ['than'].includes(fc)){
        clauses[0].type = 'adverbial';
      }
    }

    return clauses;
  },

  // 分析单个从句的成分
  analyzeClause(clause){
    const text = clause.text.trim();
    if(!text) return null;

    // 为当前从句创建独立的token上下文（位置相对于从句文本）
    const tokens = this.tokenize(text);
    if(tokens.length === 0) return null;

    // 临时保存当前从句原文，供reconstructText使用
    const savedOriginal = this.originalText;
    this.originalText = text;

    // 识别谓语动词短语
    const verbPhrase = this.findVerbPhrase(tokens);
    let subject = null, object = null, adverbials = [];
    if(verbPhrase){
      // 识别主语（谓语前的名词短语）
      subject = this.findSubject(tokens, verbPhrase);
      // 识别宾语/表语（谓语后的名词短语）
      object = this.findObject(text, tokens, verbPhrase, subject);
      // 识别状语（介词短语、副词等）
      adverbials = this.findAdverbials(text, tokens, [subject, verbPhrase, object].filter(Boolean));
    } else {
      // 无动词句子：作为名词短语处理（整体作主语/名词短语）
      subject = { text: text };
    }

    // 恢复原文引用
    this.originalText = savedOriginal;

    const component = {
      text: text,
      role: '',
      type: '',
      desc: '',
      children: []
    };

    // 根据从句类型设置角色
    if(clause.type === 'subordinate' || clause.type === 'adverbial'){
      const conjLabel = this.getConjLabel(clause.conj);
      component.role = conjLabel;
      component.type = this.getConjType(clause.conj);
      component.desc = `由${clause.conj}引导的${conjLabel}，修饰主句`;
    } else {
      component.role = '主句';
      component.type = 'MainClause';
      component.desc = '句子的核心主干';
    }

    // 填充children（含中心语提取）
    if(subject){
      const headWord = this.extractHeadWord(subject.text);
      component.children.push({
        text: subject.text,
        role: '主语',
        type: 'Subject',
        desc: '动作的执行者或被描述对象',
        head: headWord,
        children: []
      });
    }
    if(verbPhrase){
      const isCopula = this.COPULAS.has(verbPhrase.mainVerb.lower);
      component.children.push({
        text: verbPhrase.text,
        role: isCopula ? '系动词' : '谓语',
        type: 'Verb',
        desc: isCopula ? '连接主语和表语' : '表示动作或状态',
        children: []
      });
    }
    if(object){
      const isCopula = verbPhrase && this.COPULAS.has(verbPhrase.mainVerb.lower);
      const headWord = this.extractHeadWord(object.text);
      component.children.push({
        text: object.text,
        role: isCopula ? '表语' : '宾语',
        type: isCopula ? 'Predicative' : 'Object',
        desc: isCopula ? '说明主语的特征或状态' : '动作的承受者',
        head: headWord,
        children: []
      });
    }
    for(const adv of adverbials){
      component.children.push(adv);
    }

    return component;
  },

  // 查找谓语动词短语（优先识别助动词/系动词）
  findVerbPhrase(tokens){
    let startIdx = 0;
    if(tokens[0] && this.isSubordConj(tokens[0].lower)){
      startIdx = 1;
    }

    // 跳过定语从句 who/which + had/have/has + been + 过去分词
    let skipEnd = -1;
    for(let i = startIdx; i < tokens.length - 3; i++){
      if(['who','which','that'].includes(tokens[i].lower) &&
         ['had','have','has'].includes(tokens[i+1].lower) &&
         tokens[i+2].lower === 'been'){
        let j = i + 3;
        while(j < tokens.length && /ly$/.test(tokens[j].lower) && tokens[j].lower.length > 3) j++;
        if(j < tokens.length && /ed$/.test(tokens[j].lower) && tokens[j].lower.length > 4) j++;
        skipEnd = j;
        break;
      }
    }

    // 策略1：寻找助动词或系动词（最可靠）
    let auxIdx = -1;
    for(let i = startIdx; i < tokens.length; i++){
      if(i < skipEnd) continue;
      const w = tokens[i].lower;
      if(this.AUX_VERBS.has(w) || this.COPULAS.has(w)){
        auxIdx = i;
        break;
      }
      if(tokens[i].text === ',') break;
    }

    if(auxIdx >= 0){
      const auxWord = tokens[auxIdx].lower;
      const isCopula = this.COPULAS.has(auxWord);

      // 系动词：检查是否是被动语态（系动词 + 过去分词）
      if(isCopula){
        if(auxIdx + 1 < tokens.length){
          const nextTok = tokens[auxIdx + 1];
          const nextWord = nextTok.lower;
          const isPastParticiple = (/ed$/.test(nextWord) && nextWord.length > 4 && this.COMMON_VERBS.has(nextWord)) || nextWord === 'been';
          if(isPastParticiple){
            const phraseEnd = auxIdx + 2;
            const text = this.reconstructText(tokens, auxIdx, phraseEnd);
            return { text, mainVerb: nextTok, start: auxIdx, end: phraseEnd };
          }
        }
        const text = this.reconstructText(tokens, auxIdx, auxIdx + 1);
        return { text, mainVerb: tokens[auxIdx], start: auxIdx, end: auxIdx + 1 };
      }

      // 助动词：继续找实义动词
      let mainVerbIdx = auxIdx;
      for(let i = auxIdx + 1; i < tokens.length; i++){
        const t = tokens[i];
        const w = t.lower;
        if(this.AUX_VERBS.has(w)) { mainVerbIdx = i; continue; }
        if(w === 'not' || w === "n't") continue;
        if(/ly$/.test(w) && w.length > 3) continue;
        if(t.text === '-' || t.text === '–' || t.text === '—') continue;
        if(this.ARTICLES.has(w)) break;
        if(this.PREPOSITIONS.has(w)) break;
        if(this.isSubordConj(w)) break;
        if(t.text === ',') break;
        mainVerbIdx = i;
        break;
      }
      const phraseStart = auxIdx;
      const phraseEnd = mainVerbIdx + 1;
      const text = this.reconstructText(tokens, phraseStart, phraseEnd);
      return { text, mainVerb: tokens[mainVerbIdx], start: phraseStart, end: phraseEnd };
    }

    // 策略2：没有助动词/系动词，扫描找第一个动词
    for(let i = startIdx; i < tokens.length; i++){
      if(i < skipEnd) continue;
      const t = tokens[i];
      const w = t.lower;
      if(this.ARTICLES.has(w)) continue;
      if(this.isLikelyAdjective(t)) continue;
      if(/ly$/.test(w) && w.length > 3) continue;
      if(this.PREPOSITIONS.has(w)) continue;
      if(this.isLikelyNoun(t)) continue;
      if(this.isSubordConj(w)) continue;
      if(/[0-9]/.test(t.text)) continue;
      if(t.text === ',') break;
      if(t.text === '-' || t.text === '–' || t.text === '—') continue;

      // 严格判断：仅当确实是动词时才接受（排除名词、形容词等）
      if(this.isLikelyVerb(t)){
        const phraseStart = i;
        let phraseEnd = i + 1;
        while(phraseEnd < tokens.length){
          const next = tokens[phraseEnd];
          if(next.lower === 'not' || next.lower === "n't" || /ly$/.test(next.lower)){
            phraseEnd++;
          } else {
            break;
          }
        }
        const text = this.reconstructText(tokens, phraseStart, phraseEnd);
        return { text, mainVerb: t, start: phraseStart, end: phraseEnd };
      }
    }

    return null;
  },

  // 查找主语（谓语前的部分）
  findSubject(tokens, verbPhrase){
    let start = 0;
    if(tokens[0] && this.isSubordConj(tokens[0].lower)){
      start = 1;
    }
    if(verbPhrase.start <= start) return null;
    const text = this.reconstructText(tokens, start, verbPhrase.start);
    if(!text || text.length < 2) return null;
    return { text };
  },

  // 查找宾语/表语（谓语后的部分，到下一个状语或句末）
  findObject(fullText, tokens, verbPhrase, subject){
    let start = verbPhrase.end;
    // 跳过谓语后的副词和连字符
    while(start < tokens.length){
      const w = tokens[start].lower;
      if(/ly$/.test(w) && w.length > 3) { start++; continue; }
      if(tokens[start].text === '-' || tokens[start].text === '–' || tokens[start].text === '—') { start++; continue; }
      break;
    }
    if(start >= tokens.length) return null;

    let end = tokens.length;
    for(let i = start; i < tokens.length; i++){
      if(this.PREPOSITIONS.has(tokens[i].lower) && i > start){
        end = i;
        break;
      }
      if(this.isSubordConj(tokens[i].lower) && i > start){
        end = i;
        break;
      }
    }

    const text = this.reconstructText(tokens, start, end);
    if(!text || text.length < 2) return null;
    return { text };
  },

  // 查找状语（介词短语等）
  findAdverbials(fullText, tokens, usedComponents){
    const adverbials = [];
    // 用原文位置判断介词是否在已用成分内（避免空格导致的token累加错误）
    const usedRanges = usedComponents.map(c => {
      const idx = this.originalText.indexOf(c.text);
      if(idx < 0) return null;
      return { start: idx, end: idx + c.text.length };
    }).filter(Boolean);

    for(let i = 0; i < tokens.length; i++){
      if(this.PREPOSITIONS.has(tokens[i].lower)){
        const prepPos = tokens[i].start;
        const inUsed = usedRanges.some(r => prepPos >= r.start && prepPos < r.end);
        if(inUsed) continue;
        let end = tokens.length;
        for(let j = i + 1; j < tokens.length; j++){
          if(tokens[j].text === ','){
            end = j;
            break;
          }
          if(this.isSubordConj(tokens[j].lower)){
            end = j;
            break;
          }
        }
        const text = this.reconstructText(tokens, i, end);
        if(text && text.length > 3){
          adverbials.push({
            text: text,
            role: '状语',
            type: 'Adverbial',
            desc: '介词短语作状语，补充说明时间、地点、方式等',
            children: []
          });
        }
        i = end - 1;
      }
    }
    return adverbials;
  },

  // 辅助：从tokens重建原文片段
  reconstructText(tokens, start, end){
    if(start >= end || start >= tokens.length) return '';
    // 从原文中直接截取，保留原始空格
    const startPos = tokens[start].start;
    const endPos = tokens[Math.min(end - 1, tokens.length - 1)].end;
    return this.originalText.substring(startPos, endPos);
  },

  // 辅助：判断是否为从属连词
  isSubordConj(word){
    return ['that','which','who','whom','whose','where','when','why','because','although','though','while','whereas','if','unless','since','until','before','after','once','as','than','whether'].includes(word.toLowerCase());
  },

  // 获取连词标签
  getConjLabel(conj){
    const map = {
      'because':'原因状语从句','since':'原因状语从句','as':'原因状语从句',
      'although':'让步状语从句','though':'让步状语从句','while':'让步状语从句','whereas':'让步状语从句',
      'if':'条件状语从句','unless':'条件状语从句',
      'when':'时间状语从句','before':'时间状语从句','after':'时间状语从句','until':'时间状语从句','once':'时间状语从句',
      'where':'地点状语从句',
      'that':'宾语从句','which':'定语从句','who':'定语从句','whom':'定语从句','whose':'定语从句',
      'why':'定语从句','than':'比较状语从句','whether':'宾语从句'
    };
    return map[(conj||'').toLowerCase()] || '从句';
  },

  // 获取连词类型
  getConjType(conj){
    const map = {
      'because':'AdverbialClause','since':'AdverbialClause','as':'AdverbialClause',
      'although':'AdverbialClause','though':'AdverbialClause','while':'AdverbialClause','whereas':'AdverbialClause',
      'if':'AdverbialClause','unless':'AdverbialClause',
      'when':'AdverbialClause','before':'AdverbialClause','after':'AdverbialClause','until':'AdverbialClause','once':'AdverbialClause',
      'where':'AdverbialClause',
      'that':'ObjectClause','which':'AttributiveClause','who':'AttributiveClause','whom':'AttributiveClause','whose':'AttributiveClause',
      'why':'AttributiveClause','than':'AdverbialClause','whether':'ObjectClause'
    };
    return map[(conj||'').toLowerCase()] || 'AdverbialClause';
  },

  // 提取主干
  extractMainClause(components){
    const main = components.find(c => c.type === 'MainClause' || c.type === '');
    if(!main) return components.map(c => c.text).join(' ');
    const parts = [];
    for(const child of (main.children || [])){
      if(['Subject','Verb','Object','Predicative'].includes(child.type)){
        parts.push(child.text);
      }
    }
    return parts.join(' ').trim() || main.text;
  },

  // 描述句子结构
  describeStructure(components, depth){
    if(depth === 1) return '简单句（主谓宾/主系表结构）';
    const types = components.map(c => c.role).filter(r => r);
    if(types.some(t => t.includes('定语从句')) && types.some(t => t.includes('状语从句'))){
      return '主句 + 定语从句 + 状语从句（复合句）';
    }
    if(types.some(t => t.includes('定语从句'))) return '主句 + 定语从句（复合句）';
    if(types.some(t => t.includes('宾语从句'))) return '主句 + 宾语从句（复合句）';
    if(types.some(t => t.includes('状语从句'))) return '主句 + 状语从句（复合句）';
    return '复合句结构';
  },

  // 生成阅读建议
  generateTip(text, components, depth){
    if(depth === 1){
      if(text.length > 80){
        return '长简单句，注意找准主谓宾主干，状语和定语为修饰成分';
      }
      return '简单句，结构清晰，注意主谓一致';
    }
    const hasRelCluase = components.some(c => c.role.includes('定语从句'));
    const hasAdvClause = components.some(c => c.role.includes('状语从句'));
    if(hasRelCluase){
      return '包含定语从句，先找主句主干，再分析从句修饰关系，注意which/that的先行词';
    }
    if(hasAdvClause){
      return '包含状语从句，注意逻辑关系（因果/让步/条件/时间），主句为核心信息';
    }
    return '复合句，建议先拆分主从句，分别理解后再整合句意';
  },

  // 空结果
  emptyResult(){
    return { main: '', structure: '空句子', components: [], clausedepth: 0, tip: '请选择有效句子' };
  },

  // 简单结果（句子太短）
  simpleResult(text, tokens){
    return {
      main: text,
      structure: '简单句',
      components: [{
        text: text,
        role: '主句',
        type: 'MainClause',
        desc: '句子较短，整体作为主句',
        children: []
      }],
      clausedepth: 1,
      tip: '短句，结构简单'
    };
  },

  // 存储原文引用（供reconstructText使用）
  originalText: ''
};

