/* [split] 源 index.html:4975-5741 | 词根词缀库 RootLexicon（含内置词根 ROOT_BUILTIN） */
/* ========================================================
   词根词缀库 RootLexicon（需求3 / 需求4）
   词条结构：{ id, root:'myo-', variants:['myo','my'], meaning:'肌',
              type:'prefix'|'root'|'suffix', builtin:false, createdAt }
   匹配规则：词条里写的 "-" 只是提示连接方向，参与匹配时一律剥离，
            统一按纯英文字母串比较（myo- / -card- / -ium → myo / card / ium）
   匹配算法：DP 最优切分（优先命中字母最多 → 片段数最少 → 长片段优先），带结果缓存
   库更新：增量索引 + 防抖异步落库 + 失败回滚，任何更新都不触发列表全量重渲染
======================================================== */
const ROOT_BUILTIN = [
  // ---- 前缀 ----
  { root:'a-',        variants:['a'],        meaning:'无/缺',        type:'prefix' },
  { root:'an-',       variants:['an'],       meaning:'无/缺',        type:'prefix' },
  { root:'anti-',     variants:['anti','ant'], meaning:'抗/反',      type:'prefix' },
  { root:'auto-',     variants:['auto'],     meaning:'自身/自动',    type:'prefix' },
  { root:'brady-',    variants:['brady'],    meaning:'慢',           type:'prefix' },
  { root:'tachy-',    variants:['tachy'],    meaning:'快',           type:'prefix' },
  { root:'hyper-',    variants:['hyper'],    meaning:'过高/过度',    type:'prefix' },
  { root:'hypo-',     variants:['hypo'],     meaning:'过低/不足',    type:'prefix' },
  { root:'dys-',      variants:['dys'],      meaning:'异常/障碍',    type:'prefix' },
  { root:'eu-',       variants:['eu'],       meaning:'正常/良好',    type:'prefix' },
  { root:'multi-',    variants:['multi'],    meaning:'多',           type:'prefix' },
  { root:'poly-',     variants:['poly'],     meaning:'多',           type:'prefix' },
  { root:'mono-',     variants:['mono'],     meaning:'单',           type:'prefix' },
  { root:'bi-',       variants:['bi'],       meaning:'双/二',        type:'prefix' },
  { root:'tri-',      variants:['tri'],      meaning:'三',           type:'prefix' },
  { root:'hemi-',     variants:['hemi'],     meaning:'半',           type:'prefix' },
  { root:'semi-',     variants:['semi'],     meaning:'半',           type:'prefix' },
  { root:'sub-',      variants:['sub'],      meaning:'下/次',        type:'prefix' },
  { root:'supra-',    variants:['supra'],    meaning:'上/超',        type:'prefix' },
  { root:'inter-',    variants:['inter'],    meaning:'之间',         type:'prefix' },
  { root:'intra-',    variants:['intra'],    meaning:'内部',         type:'prefix' },
  { root:'extra-',    variants:['extra'],    meaning:'外部/额外',    type:'prefix' },
  { root:'endo-',     variants:['endo'],     meaning:'内',           type:'prefix' },
  { root:'ecto-',     variants:['ecto'],     meaning:'外',           type:'prefix' },
  { root:'exo-',      variants:['exo'],      meaning:'外',           type:'prefix' },
  { root:'peri-',     variants:['peri'],     meaning:'周围',         type:'prefix' },
  { root:'para-',     variants:['para'],     meaning:'旁/副',        type:'prefix' },
  { root:'pre-',      variants:['pre'],      meaning:'前/预先',      type:'prefix' },
  { root:'post-',     variants:['post'],     meaning:'后',           type:'prefix' },
  { root:'retro-',    variants:['retro'],    meaning:'向后',         type:'prefix' },
  { root:'trans-',    variants:['trans'],    meaning:'跨越/转换',    type:'prefix' },
  { root:'meta-',     variants:['meta'],     meaning:'之后/变化',    type:'prefix' },
  { root:'neo-',      variants:['neo'],      meaning:'新',           type:'prefix' },
  { root:'pseudo-',   variants:['pseudo'],   meaning:'假',           type:'prefix' },
  { root:'macro-',    variants:['macro'],    meaning:'大',           type:'prefix' },
  { root:'micro-',    variants:['micro'],    meaning:'小/微',        type:'prefix' },
  { root:'oligo-',    variants:['oligo'],    meaning:'少',           type:'prefix' },
  { root:'pan-',      variants:['pan'],      meaning:'全/泛',        type:'prefix' },
  { root:'allo-',     variants:['allo'],     meaning:'异',           type:'prefix' },
  { root:'iso-',      variants:['iso'],      meaning:'等/同',        type:'prefix' },
  { root:'proto-',    variants:['proto'],    meaning:'原始',         type:'prefix' },
  { root:'non-',      variants:['non'],      meaning:'非/不',        type:'prefix' },
  { root:'un-',       variants:['un'],       meaning:'不/否定',      type:'prefix' },
  // ---- 词根 ----
  { root:'myo-',      variants:['myo','my'],         meaning:'肌',        type:'root' },
  { root:'-card-',    variants:['card','cardi','cardio'], meaning:'心',    type:'root' },
  { root:'-neur-',    variants:['neur','neuro'],     meaning:'神经',      type:'root' },
  { root:'-nephr-',   variants:['nephr','nephro'],   meaning:'肾',        type:'root' },
  { root:'-hepat-',   variants:['hepat','hepato'],   meaning:'肝',        type:'root' },
  { root:'-gastr-',   variants:['gastr','gastro'],   meaning:'胃',        type:'root' },
  { root:'-enter-',   variants:['enter','entero'],   meaning:'肠',        type:'root' },
  { root:'-oste-',    variants:['oste','osteo'],     meaning:'骨',        type:'root' },
  { root:'-chondr-',  variants:['chondr','chondro'], meaning:'软骨',      type:'root' },
  { root:'-derm-',    variants:['derm','derma','dermo'], meaning:'皮/皮肤', type:'root' },
  { root:'-cyt-',     variants:['cyt','cyto'],       meaning:'细胞',      type:'root' },
  { root:'-hist-',    variants:['hist','histo'],     meaning:'组织',      type:'root' },
  { root:'-hem-',     variants:['hem','hema','hemo','hemat'], meaning:'血', type:'root' },
  { root:'-angi-',    variants:['angi','angio'],     meaning:'血管',      type:'root' },
  { root:'-arteri-',  variants:['arteri','arterio'], meaning:'动脉',      type:'root' },
  { root:'-ven-',     variants:['ven','veno'],       meaning:'静脉',      type:'root' },
  { root:'-lymph-',   variants:['lymph','lympho'],   meaning:'淋巴',      type:'root' },
  { root:'-pulmon-',  variants:['pulmon','pulmo'],   meaning:'肺',        type:'root' },
  { root:'-pneumon-', variants:['pneumon','pneumo'], meaning:'肺/气',     type:'root' },
  { root:'-bronch-',  variants:['bronch','broncho'], meaning:'支气管',    type:'root' },
  { root:'-rhin-',    variants:['rhin','rhino'],     meaning:'鼻',        type:'root' },
  { root:'-ot-',      variants:['ot','oto'],         meaning:'耳',        type:'root' },
  { root:'-ophthalm-',variants:['ophthalm','ophthalmo'], meaning:'眼',    type:'root' },
  { root:'-encephal-',variants:['encephal','encephalo'], meaning:'脑',    type:'root' },
  { root:'-myel-',    variants:['myel','myelo'],     meaning:'髓',        type:'root' },
  { root:'-sarc-',    variants:['sarc','sarco'],     meaning:'肉/肌肉',   type:'root' },
  { root:'-fibr-',    variants:['fibr','fibro'],     meaning:'纤维',      type:'root' },
  { root:'-lip-',     variants:['lip','lipo'],       meaning:'脂/脂肪',   type:'root' },
  { root:'-glyc-',    variants:['glyc','glyco'],     meaning:'糖',        type:'root' },
  { root:'-prote-',   variants:['prote','proteo'],   meaning:'蛋白',      type:'root' },
  { root:'-plasm-',   variants:['plasm','plasma'],   meaning:'浆/形成物', type:'root' },
  { root:'-blast-',   variants:['blast'],            meaning:'胚/母细胞', type:'root' },
  { root:'-path-',    variants:['path','patho'],     meaning:'疾病',      type:'root' },
  { root:'-therm-',   variants:['therm','thermo'],   meaning:'热/温',     type:'root' },
  { root:'-bar-',     variants:['bar','baro'],       meaning:'压力',      type:'root' },
  { root:'-troph-',   variants:['troph','tropho'],   meaning:'营养',      type:'root' },
  { root:'-gen-',     variants:['gen','geno'],       meaning:'产生/起源', type:'root' },
  { root:'-graph-',   variants:['graph','grapho'],   meaning:'记录/成像', type:'root' },
  { root:'-metr-',    variants:['metr','metro'],     meaning:'测量',      type:'root' },
  { root:'-scop-',    variants:['scop','scopo'],     meaning:'观察/镜',   type:'root' },
  { root:'-tom-',     variants:['tom','tomo'],       meaning:'切/切开',   type:'root' },
  { root:'-scler-',   variants:['scler','sclero'],   meaning:'硬/硬化',   type:'root' },
  { root:'-sten-',    variants:['sten','steno'],     meaning:'狭窄',      type:'root' },
  { root:'-pod-',     variants:['pod','podo'],       meaning:'足',        type:'root' },
  { root:'-dent-',    variants:['dent','dento','odont'], meaning:'牙',    type:'root' },
  { root:'-psych-',   variants:['psych','psycho'],   meaning:'精神/心理', type:'root' },
  { root:'-pharmac-', variants:['pharmac','pharmaco'], meaning:'药',     type:'root' },
  { root:'-tox-',     variants:['tox','toxi','toxico'], meaning:'毒',     type:'root' },
  { root:'-bio-',     variants:['bio'],              meaning:'生命',      type:'root' },
  { root:'-mega-',    variants:['mega','megaly'],    meaning:'大/增大',   type:'root' },
  { root:'-hydr-',    variants:['hydr','hydro'],     meaning:'水',        type:'root' },
  { root:'-cyan-',    variants:['cyan','cyano'],     meaning:'青紫/蓝',   type:'root' },
  // ---- 后缀 ----
  { root:'-ium',      variants:['ium'],              meaning:'组织/结构', type:'suffix' },
  { root:'-itis',     variants:['itis'],             meaning:'炎症',      type:'suffix' },
  { root:'-oma',      variants:['oma'],              meaning:'肿瘤/肿块', type:'suffix' },
  { root:'-osis',     variants:['osis'],             meaning:'病变/状态', type:'suffix' },
  { root:'-emia',     variants:['emia'],             meaning:'血症',      type:'suffix' },
  { root:'-uria',     variants:['uria'],             meaning:'尿症',      type:'suffix' },
  { root:'-algia',    variants:['algia'],            meaning:'疼痛',      type:'suffix' },
  { root:'-plegia',   variants:['plegia'],           meaning:'瘫痪',      type:'suffix' },
  { root:'-lysis',    variants:['lysis'],            meaning:'溶解/分解', type:'suffix' },
  { root:'-ectom-',   variants:['ectomy','ectom'],   meaning:'切除术',    type:'suffix' },
  { root:'-rrhea',    variants:['rrhea','rrhea'],    meaning:'流出/漏',   type:'suffix' },
  { root:'-iatry',    variants:['iatry'],            meaning:'治疗学',    type:'suffix' },
  { root:'-logy',     variants:['logy'],             meaning:'学科/学',   type:'suffix' },
  // 血液/免疫细胞系后缀：basophil（嗜碱性粒细胞）、eosinophil（嗜酸性粒细胞）、
  // neutrophil（中性粒细胞）、hemophilia（血友病）都靠它统一识别，不依赖人工逐词标注
  { root:'-phil',     variants:['phil','phile','philia','philic'], meaning:'粒细胞/嗜亲', type:'suffix' },
  { root:'-blast',    variants:['blast','blasts'],   meaning:'母细胞/成…细胞', type:'suffix' },
  { root:'-cyte',     variants:['cyte','cytes'],     meaning:'细胞',      type:'suffix' },

  /* ===== P1 补录（变更日志_22）=====
     两条约束，改这里之前务必先读：
       ① 只能往数组**末尾追加**。内置词条 id 是 'rb' + 数组下标，
          插在中间会让后续条目的 id 与用户库里既有的同 id 条目撞车。
       ② 变体长度 ≥2 且尽量避开高频通用词的子串（如 mast/gram/ox/col），
          DP 是「命中字母最多」优先，一个 3 字母变体足以把无关单词整段标错。
     分组顺序：错配修正 → 前缀 → 词根 → 后缀。 */

  // ---- 错配修正 ----
  // asymptom / symptom / symptomatology 过去会切成 sympt + tom（tom 是「切开」词根，
  // 只因 t-o-m 恰好出现在 s-y-m-p-t-o-m 里）。加全长形态后 DP 覆盖率 7 > 3，压住 tom。
  { root:'-symptom-', variants:['symptom','symptomat'], meaning:'症状', type:'root' },

  // ---- 前缀 ----
  { root:'contra-',  variants:['contra'],          meaning:'对抗/对侧',   type:'prefix' },
  { root:'syn-',     variants:['syn','sym'],       meaning:'共同/融合',   type:'prefix' },
  { root:'dia-',     variants:['dia'],             meaning:'通过/贯穿',   type:'prefix' },
  { root:'ana-',     variants:['ana'],             meaning:'再/向上',     type:'prefix' },
  { root:'epi-',     variants:['epi'],             meaning:'上/表面',     type:'prefix' },
  { root:'ortho-',   variants:['ortho','orth'],    meaning:'正常/直',     type:'prefix' },
  { root:'xero-',    variants:['xero'],            meaning:'干燥',        type:'prefix' },
  { root:'idio-',    variants:['idio'],            meaning:'自身/特发',   type:'prefix' },
  { root:'hetero-',  variants:['hetero','heter'],  meaning:'异/不同',     type:'prefix' },
  { root:'homeo-',   variants:['homeo'],           meaning:'恒定/相同',   type:'prefix' },
  { root:'electro-', variants:['electro'],         meaning:'电',          type:'prefix' },
  { root:'radio-',   variants:['radio'],           meaning:'放射/射线',   type:'prefix' },

  // ---- 词根：感觉与认知（精神/神经/眼科）----
  // diplo 会让 diploma 切成 diplo + ma 或 dipl + oma(肿瘤)，故只留整词形态
  { root:'-diplopia-', variants:['diplopic','diplococci'],   meaning:'双/重复',      type:'root' },
  // 必须带整词 glaucoma：否则会被切成 glauc + oma(肿瘤)
  { root:'-glauc-',  variants:['glauc','glauco','glaucoma'], meaning:'青/青光眼',    type:'root' },
  { root:'-gnos-',   variants:['gnos','gnosia'],             meaning:'认知/认识',    type:'root' },
  { root:'-osm-',    variants:['osm','osmo','osmia'],        meaning:'嗅觉/渗透',    type:'root' },
  { root:'-esthes-', variants:['esthes','esthesia','aesth','aesthe'], meaning:'感觉', type:'root' },
  { root:'-kines-',  variants:['kines','kinesi','kinesio'],  meaning:'运动',        type:'root' },
  { root:'-mnes-',   variants:['mnes','mnesia','mnem','mnemo'], meaning:'记忆',     type:'root' },
  { root:'-phren-',  variants:['phren','phreno'],            meaning:'精神/膈',      type:'root' },
  { root:'-somn-',   variants:['somn','somni','somnia'],     meaning:'睡眠',        type:'root' },
  { root:'-prax-',   variants:['prax','praxis','praxia'],    meaning:'运用/动作',    type:'root' },
  // phas 会误伤 phase，只用 phasia/phasic 两个长形态
  { root:'-phasia-', variants:['phasic'],                    meaning:'言语',        type:'root' },
  // audi 会误伤 audit，保留 audio / audito 两个长形态
  { root:'-audio-',  variants:['audito'],                    meaning:'听',          type:'root' },
  { root:'-cerebr-', variants:['cerebr','cerebro'],          meaning:'大脑',        type:'root' },
  { root:'-crani-',  variants:['crani','cranio'],            meaning:'颅',          type:'root' },

  // ---- 词根：病理与诊疗 ----
  { root:'-carcin-',  variants:['carcin','carcino'],         meaning:'癌',          type:'root' },
  { root:'-onco-',    variants:['onco','oncog'],             meaning:'肿瘤/肿块',    type:'root' },
  { root:'-necr-',    variants:['necr','necro'],             meaning:'坏死',        type:'root' },
  { root:'-lith-',    variants:['lith','litho'],             meaning:'石/结石',      type:'root' },
  { root:'-edem-',    variants:['edem','edema','edemat','oedema'], meaning:'水肿',   type:'root' },
  { root:'-phag-',    variants:['phag','phago','phagia'],    meaning:'吞噬/吞食',    type:'root' },
  { root:'-ptosis-',  variants:['ptosis','ptotic'],          meaning:'下垂',        type:'root' },
  { root:'-cyst-',    variants:['cyst','cysto','cystic'],    meaning:'囊/膀胱',      type:'root' },
  // vir 会误伤 virtual，改用 virus 承载整词
  { root:'-virus-',   variants:['viral','viro'],             meaning:'病毒',        type:'root' },
  { root:'-myc-',     variants:['myc','myco','mycet'],       meaning:'真菌',        type:'root' },
  { root:'-bacteri-', variants:['bacteri','bacterio'],       meaning:'细菌',        type:'root' },
  { root:'-immun-',   variants:['immun','immuno','immune'],  meaning:'免疫',        type:'root' },

  // ---- 词根：器官与系统 ----
  { root:'-pancreat-', variants:['pancreat','pancreato'],    meaning:'胰',          type:'root' },
  { root:'-chol-',     variants:['chol','chole','cholo'],    meaning:'胆/胆汁',      type:'root' },
  { root:'-thyr-',     variants:['thyr','thyro','thyroid'],  meaning:'甲状腺',      type:'root' },
  { root:'-adren-',    variants:['adren','adreno','adrenal'], meaning:'肾上腺',     type:'root' },
  { root:'-gonad-',    variants:['gonad','gonado'],          meaning:'性腺',        type:'root' },
  { root:'-mamm-',     variants:['mamm','mammo'],            meaning:'乳房',        type:'root' },
  { root:'-cortic-',   variants:['cortic','cortico','cortex','cortical'], meaning:'皮质', type:'root' },
  { root:'-medull-',   variants:['medull','medulla','medullo'], meaning:'髓/延髓',   type:'root' },
  { root:'-hormon-',   variants:['hormon','hormono'],        meaning:'激素',        type:'root' },
  { root:'-arthr-',    variants:['arthr','arthro'],          meaning:'关节',        type:'root' },
  { root:'-muscul-',   variants:['muscul','musculo'],        meaning:'肌肉',        type:'root' },
  { root:'-thorac-',   variants:['thorac','thoraco'],        meaning:'胸',          type:'root' },
  { root:'-abdomin-',  variants:['abdomin','abdomino'],      meaning:'腹',          type:'root' },
  { root:'-pelv-',     variants:['pelv','pelvi','pelvo'],    meaning:'骨盆',        type:'root' },
  { root:'-proct-',    variants:['proct','procto'],          meaning:'肛/直肠',      type:'root' },
  { root:'-laryng-',   variants:['laryng','laryngo'],        meaning:'喉',          type:'root' },
  { root:'-pharyng-',  variants:['pharyng','pharyngo'],      meaning:'咽',          type:'root' },
  { root:'-trache-',   variants:['trache','tracheo'],        meaning:'气管',        type:'root' },
  { root:'-alveol-',   variants:['alveol','alveolo'],        meaning:'肺泡/小泡',    type:'root' },
  { root:'-pleur-',    variants:['pleur','pleuro'],          meaning:'胸膜',        type:'root' },
  // stom 形态用于 xerostomia / anastomosis 这类词中口部
  { root:'-stoma-',    variants:['stomat','stomato','stom'], meaning:'口',          type:'root' },
  { root:'-somat-',    variants:['somat','somato'],          meaning:'躯体',        type:'root' },
  { root:'-viscer-',   variants:['viscer','viscero'],        meaning:'内脏',        type:'root' },
  { root:'-capill-',   variants:['capill','capillo'],        meaning:'毛细血管',    type:'root' },
  // muc 会误伤 much，改用 mucos / muco 两个形态
  { root:'-mucos-',    variants:['mucin','muco'],            meaning:'黏液',        type:'root' },
  { root:'-adip-',     variants:['adip','adipo'],            meaning:'脂肪',        type:'root' },
  { root:'-chrom-',    variants:['chrom','chromo','chromat'], meaning:'色/染色',    type:'root' },

  // ---- 词根：年龄与代谢 ----
  { root:'-geront-', variants:['geront','geronto','geriatric','geria'], meaning:'老年', type:'root' },
  // calc 会误伤 calculate，改用 calci / calcemia / calcin 覆盖高钙低钙与降钙素
  { root:'-calci-',  variants:['calcemia','calcin','calcemic'], meaning:'钙',       type:'root' },
  { root:'-natr-',   variants:['natr','natri'],              meaning:'钠',          type:'root' },
  { root:'-ferr-',   variants:['ferr','ferro','ferri'],      meaning:'铁',          type:'root' },

  // ---- 后缀 ----
  { root:'-penia',  variants:['penia'],                      meaning:'减少/缺乏',    type:'suffix' },
  { root:'-plasia', variants:['plasia'],                     meaning:'增生/形成',    type:'suffix' },
  { root:'-plasty', variants:['plasty'],                     meaning:'成形术',      type:'suffix' },
  { root:'-ostomy', variants:['ostomy','ostom'],             meaning:'造口术',      type:'suffix' },
  { root:'-scopy',  variants:['scopy'],                      meaning:'镜检查',      type:'suffix' },
  { root:'-tomy',   variants:['tomy'],                       meaning:'切开术',      type:'suffix' },
  { root:'-spasm',  variants:['spasm','spasmo','spastic'],   meaning:'痉挛',        type:'suffix' },
  { root:'-pnea',   variants:['pnea','pnoea','pneic'],       meaning:'呼吸',        type:'suffix' },
  { root:'-stasis', variants:['stasis'],                     meaning:'停滞/淤滞',    type:'suffix' },
  { root:'-peps',   variants:['peps','pepsia','pepsin'],     meaning:'消化',        type:'suffix' },
  { root:'-emesis', variants:['emesis','emetic'],            meaning:'呕吐',        type:'suffix' },
  { root:'-rrhage', variants:['rrhage','rrhagia','rrhagic'], meaning:'出血/涌出',    type:'suffix' },

  // ---- 词根：老年视听（老年医学高频，追加在末位）----
  { root:'-presby-', variants:['presby','presbyo'],          meaning:'老年/老视',    type:'root' },
  { root:'-cusis-',  variants:['cusis','acusia','acasis'],   meaning:'听力',        type:'root' },
  { root:'-opia-',   variants:['opia','opic'],               meaning:'视力/眼',      type:'root' }
];

const RootLexicon = {
  _index: new Map(),   // 剥离后的纯字母形态 -> 词条
  _maxLen: 0,
  _stamp: 0,           // 库版本号（新增条目时自增，用于缓存失效）
  _cache: new Map(),   // word -> match 结果缓存
  _CACHE_MAX: 3000,
  _loaded: false,

  // 剥离 "-" 等提示符，只保留英文字母（匹配口径统一）
  strip(s){ return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); },

  // 词条参与匹配的全部形态：本身 + 所有变体
  _formsOf(entry){
    const forms = [];
    const push = v => { const f = this.strip(v); if(f && f.length >= 2 && !forms.includes(f)) forms.push(f); };
    push(entry.root);
    (entry.variants || []).forEach(push);
    return forms;
  },

  /* v32 内置词条补齐：把缺失的内置词条并入用户库（按 strip(root) 去重，单条容错）。
     opts.noSave=true 时只补内存不落库（重建索引等内部调用用，避免反复写库）。
     返回新增条数。设计意图：内置库是「确定可用的下限」，任何情况下都不能缺席——
     即使 localStorage 满、旧版数据被截断、某条内置数据异常，也只能少落盘、不能少显示/少检索。 */
  _ensureLock: false,
  ensureBuiltin(opts){
    const o = opts || {};
    if(this._ensureLock) return 0;
    this._ensureLock = true;
    let added = 0;
    try{
      const roots = DB.getRoots();
      const have = new Set();
      const usedIds = new Set();
      roots.forEach(r => {
        if(!r) return;
        const f = this.strip(r.root); if(f) have.add(f);
        if(r.id != null) usedIds.add(String(r.id));
      });
      ROOT_BUILTIN.forEach((r, i) => {
        try{
          const key = this.strip(r && r.root);
          if(!key || have.has(key)) return;
          have.add(key);
          // id 冲突兜底（内置 id 形如 rb0/rb1…，与自建 id 理论上不重，仍做防御）
          let id = 'rb' + i;
          if(usedIds.has(id)) id = 'rb' + i + '_' + Date.now();
          usedIds.add(id);
          roots.push(Object.assign({ id:id, builtin:true, createdAt:0 }, r));
          added++;
        }catch(e){ console.warn('[RootLexicon] 内置词条补齐失败:', i, e); }
      });
      if(added && !o.noSave){
        try{ DB.saveRootsSoon(); }
        catch(e){ console.warn('[RootLexicon] 内置词条落库失败（内存已生效，本次不落盘）:', e); }
      }
    }catch(e){ console.warn('[RootLexicon] 补齐内置词条异常:', e); }
    finally{ this._ensureLock = false; }
    return added;
  },

  // 初始化：内置词条并入用户库（按 root 去重）+ 建索引。幂等，可重复调用。
  init(){
    if(this._loaded) return this.stats();
    this._loaded = true;
    this.ensureBuiltin();
    this.rebuild();
    return this.stats();
  },

  // 全量重建索引（仅初始化 / 回滚 / 外部批量导入时使用）
  rebuild(){
    // v32：建索引前先补齐内置（noSave，落库交给调用方），保证索引必然覆盖完整内置库
    this.ensureBuiltin({ noSave:true });
    this._index = new Map();
    this._maxLen = 0;
    DB.getRoots().forEach(e => {
      this._formsOf(e).forEach(f => {
        if(!this._index.has(f)) this._index.set(f, e);   // 先入者优先（内置优先）
        if(f.length > this._maxLen) this._maxLen = f.length;
      });
    });
    this._stamp++;
    this._cache.clear();
    return this._index.size;
  },

  // 增量索引：新增单条词根只插入自己的形态，不重建全表（需求4：库增长后仍 O(1) 级开销）
  _indexEntry(entry){
    let touched = false;
    this._formsOf(entry).forEach(f => {
      if(!this._index.has(f)){ this._index.set(f, entry); touched = true; }
      if(f.length > this._maxLen) this._maxLen = f.length;
    });
    if(touched){ this._stamp++; this._cache.clear(); }
  },

  // 合并相邻未匹配片段，避免出现逐字母碎片
  _mergeSegs(segs){
    const out = [];
    (segs || []).forEach(s => {
      if(s.matched){ out.push(Object.assign({}, s)); return; }
      const last = out[out.length - 1];
      if(last && !last.matched){
        last.text += s.text;
        if(s.end != null) last.end = s.end;
      } else {
        out.push(Object.assign({}, s));
      }
    });
    return out;
  },

  // 核心匹配：DP 最优切分。评分口径见 better()：碎片惩罚 → 命中字母数 → 片长降序 → 片段数
  match(word){
    // 需求1：点词解析不依赖「先打开词根面板」——首次匹配前自动并入内置词条并建索引，
    // 保证 phil / cyt 这类后缀对任意词汇（basophil、eosinophil…）当场统一生效。init 幂等。
    if(!this._loaded) this.init();
    const raw = String(word || '').trim();
    const low = raw.toLowerCase().replace(/[^a-z]/g, '');
    if(low.length < 2){
      return { word: raw, segments: raw ? [{ text: raw, matched:false, entry:null }] : [], hits:0, covered:0 };
    }
    const cached = this._cache.get(low);
    if(cached) return cached;
    const n = low.length;
    const best = new Array(n + 1).fill(null);
    best[0] = { segs:[], lens:[], covered:0, count:0, short:0, tail:0 };
    // 评分口径（v10，按实测数据定序）：
    //   ① ≤2 字母命中片段最少（碎片惩罚）—— 压制 bi+ot 这类两字母组合抢走 bio
    //   ② 词尾碎片最少（tail）—— 让切分尽量收在词尾的完整片段上：
    //      neutrophil 不会再切成 neu+troph(营养)+il，而是 neu+tro+-phil(粒细胞)；
    //      basophils / eosinophilic 这类带屈折尾的词也能靠后缀+尾巴命中收敛
    //   ③ 命中字母最多（covered）—— 不牺牲覆盖率，避免长片段反而漏字母
    //   ④ 片长降序逐位比较（长片段优先）—— 同覆盖率下偏好长词根而非多而碎
    //   ⑤ 片段数最少
    const insertLenDesc = (arr, L) => {
      const out = arr.slice();
      let k = 0;
      while(k < out.length && out[k] >= L) k++;
      out.splice(k, 0, L);
      return out;
    };
    const cmpLenDesc = (a, b) => {
      const m = Math.min(a.length, b.length);
      for(let k = 0; k < m; k++){ if(a[k] !== b[k]) return a[k] > b[k] ? 1 : -1; }
      return a.length === b.length ? 0 : (a.length > b.length ? 1 : -1);
    };
    const better = (a, b) => {
      if(!b) return true;
      if(a.short !== b.short) return a.short < b.short;
      if((a.tail || 0) !== (b.tail || 0)) return (a.tail || 0) < (b.tail || 0);
      if(a.covered !== b.covered) return a.covered > b.covered;
      const c = cmpLenDesc(a.lens, b.lens);
      if(c !== 0) return c > 0;
      return a.count < b.count;
    };
    for(let i = 0; i < n; i++){
      const cur = best[i];
      if(!cur) continue;
      // 分支1：该字母不构成任何词根 → 单字母跳过（未匹配），词尾碎片计数 +1
      const skip = { segs: cur.segs.concat([{ start:i, end:i+1, text: low[i], matched:false }]), lens: cur.lens, covered: cur.covered, count: cur.count, short: cur.short, tail: (cur.tail || 0) + 1 };
      if(better(skip, best[i+1])) best[i+1] = skip;
      // 分支2：从长到短尝试命中词根/词缀
      const maxL = Math.min(this._maxLen, n - i);
      for(let L = maxL; L >= 2; L--){
        const piece = low.substr(i, L);
        const entry = this._index.get(piece);
        if(!entry) continue;
        // 位置约束（v9）：后缀只能贴在词尾。oma/itis 之类出现在词中一律不算命中，
        // 修掉 asymptomatic → asympt[oma]tic 这种把词干当肿瘤的假阳性
        // 后缀位置约束（v2）：后缀须贴词尾，但允许其后跟 ≤2 个字母的屈折/复数尾巴，
        // 修掉 basophils / granulocytes / eosinophilic 这类后缀整体失配的问题；
        // 即便放宽 2 个字母，也不会让「asympt[oma]tic」这类词中误命中复活。
        if(entry.type === 'suffix' && (n - (i + L)) > 2) continue;
        const isShort = L <= 2;
        const nxt = {
          segs: cur.segs.concat([{ start:i, end:i+L, text: piece, matched:true, entry }]),
          lens: insertLenDesc(cur.lens, L),
          covered: cur.covered + L,
          count: cur.count + 1,
          // 惩罚只针对词中的两字母片段：词首两字母多为合法前缀（an-/bi-/my-/ot-），词中的多为巧合
          short: cur.short + ((isShort && i > 0) ? 1 : 0),
          tail: 0
        };
        if(better(nxt, best[i+L])) best[i+L] = nxt;
      }
    }
    const segs = (best[n] && best[n].segs) || [{ text: low, matched:false }];
    const merged = this._mergeSegs(segs);
    const hits = merged.filter(s => s.matched);
    const result = {
      word: raw,
      segments: merged.map(s => ({ text: s.text, matched: !!s.matched, entry: s.entry || null })),
      hits: hits.length,
      covered: hits.reduce((a, s) => a + s.text.length, 0),
      unmatched: merged.filter(s => !s.matched).map(s => s.text),
      full: hits.length > 0 && merged.every(s => s.matched)
    };
    if(this._cache.size > this._CACHE_MAX) this._cache.clear();
    this._cache.set(low, result);
    return result;
  },

  // 词根词缀的展示写法：前缀补尾部 -，后缀补首部 -
  _label(entry, text){
    if(entry.type === 'suffix') return '-' + text;
    if(entry.type === 'prefix') return text + '-';
    return text;
  },

  // 翻译卡片用：返回 { html, plain, hasUnmatched, unmatched }
  formatCard(word, hint){
    const r = this.match(word);
    const esc = (s) => (window.HomeView && HomeView.esc) ? HomeView.esc(s) : String(s == null ? '' : s);
    if(!r.hits){
      return { html:'', plain:'', hasUnmatched:true, unmatched: r.unmatched || [], full:false };
    }
    const parts = r.segments.map(s => {
      if(s.matched){
        const label = this._label(s.entry, s.text);
        return {
          html: `<span class="root-hit">${esc(label)}<i>（${esc(s.entry.meaning || '')}）</i></span>`,
          plain: `${label}(${s.entry.meaning || ''})`,
          meaning: s.entry.meaning || ''
        };
      }
      return { html: `<span class="root-miss" title="未收录，可点击添加">${esc(s.text)}</span>`, plain: s.text, meaning: '' };
    });
    const meanings = parts.map(p => p.meaning).filter(Boolean);
    // 释义衔接：已知该词译文（hint，如点词卡片的词典译文、生词本里的翻译）时优先展示真实词义；
    // 否则退化为词根释义的顺序拼合，并用 ≈ 而非 → 提示这是字面推断，避免误导
    const hintText = String(hint || '').trim();
    const tail = (hintText && hintText.length <= 24)
      ? ` <span class="root-arrow">→</span> <b>${esc(hintText)}</b>`
      : (meanings.length ? ` <span class="root-arrow">≈</span> <b>${esc(meanings.join('+'))}</b>` : '');
    // 只把「连续未匹配片段」作为可添加的候选（长度≥2，单词内 ≤ 24 字母的片段）
    const unmatched = r.segments.filter(s => !s.matched && this.strip(s.text).length >= 2).map(s => s.text);
    const plainText = parts.map(p => p.plain).join(' + ');
    return {
      html: parts.map(p => p.html).join('<span class="root-plus">+</span>') + tail,
      plain: plainText,
      text: plainText,
      hasUnmatched: r.segments.some(s => !s.matched),
      unmatched,
      full: !!r.full
    };
  },

  // 生词本/导出用紧凑串：myo(肌)+card(心)+ium(组织)
  summaryOf(word, hint){
    const r = this.match(word);
    if(!r.hits) return '';
    const parts = r.segments.filter(s => s.matched)
      .map(s => `${this._label(s.entry, s.text)}(${s.entry.meaning || ''})`)
      .join('+');
    // 生词本/导出里已知该词译文时，紧跟「⇒ 译文」，让拆分与词义一眼对应
    const hintText = String(hint || '').trim();
    return (hintText && hintText.length <= 24) ? `${parts}⇒${hintText}` : parts;
  },

  // 新增词条：先校验→写库（异步防抖）→增量索引；失败不影响已有库
  add({ root, variants, meaning, type }){
    const cleanRoot = String(root || '').trim();
    const base = this.strip(cleanRoot);
    if(!base) return { ok:false, msg:'请填写词根/词缀本身（英文字母）' };
    if(base.length < 2) return { ok:false, msg:'词根/词缀至少需要 2 个英文字母' };
    // 已存在同形态条目：不重复建条目，但允许把新变体并进去、修订释义（内置条目也可被用户补充）
    if(this._index.has(base)){
      const exist = this._index.get(base);
      const extra = (variants || []).map(v => this.strip(v)).filter(v => v && v.length >= 2);
      const merged = Array.from(new Set([].concat(exist.variants || [], extra)));
      const patch = { variants: merged };
      const m = String(meaning || '').trim();
      if(m && m !== exist.meaning) patch.meaning = m;
      // 类型也必须可修订：用户可能先把 phil 存成「词根/前缀」，之后才知道它是后缀。
      // 旧实现只合并 variants/meaning，旧类型继续生效（前缀只认词首），
      // 表现就是「新增/修改后缀后，basophil 这类词依然标不上」。
      const t = String(type || '').trim();
      if(t && t !== exist.type) patch.type = t;
      try{
        DB.updateRootEntry(exist.id, patch);
        this._indexEntry(exist);
        this._stamp++; this._cache.clear();
        this.notify({ word: (variants && variants[0]) || base });
        return { ok:true, updated:true, entry:exist, msg:'已合并到已有条目：' + (exist.root || base) };
      }catch(e){
        return { ok:false, msg:'更新失败：' + (e.message || e) };
      }
    }
    const varList = [];
    const pushVar = v => { const f = this.strip(v); if(f && f.length >= 2 && !varList.includes(f) && f !== base) varList.push(f); };
    (variants || []).forEach(pushVar);
    const entry = {
      id: 'ru' + Date.now() + Math.floor(Math.random() * 1000),
      root: cleanRoot,
      variants: [base].concat(varList),
      meaning: String(meaning || '').trim() || '（未填写释义）',
      type: type || 'root',
      builtin: false,
      createdAt: Date.now()
    };
    try{
      DB.addRootEntry(entry);
      this._indexEntry(entry);
      // 新词条落库后广播：复习体系整表 + 生词本 + 当前翻译卡片按新库重渲染，
      // 保证「新增后缀 → 同批其它词汇（basophil/eosinophil…）立即按新规则标出」
      this.notify({ word: base, entry });
      return { ok:true, entry };
    }catch(e){
      return { ok:false, msg:'保存失败：' + (e.message || e) };
    }
  },

  /* ===== 词条维护（需求3 / 需求5）：就地修订「本身 / 变体 / 释义 / 类型」 =====
     与 add() 的「新建或合并」不同，update() 是明确的就地修订：
     形态集合可能整体变化（如 phil → phile），因此走 rebuild() 全量重建索引，
     避免旧形态残留在索引里造成「改了没用」。 */
  update(id, patch){
    const e = DB.getRoots().find(x => x.id === id);
    if(!e) return { ok:false, msg:'词条不存在' };
    const clean = {};
    if(patch && Object.prototype.hasOwnProperty.call(patch, 'root')){
      const r = String(patch.root || '').trim();
      if(!this.strip(r)) return { ok:false, msg:'词根/词缀本身不能为空' };
      clean.root = r;
    }
    if(patch && Object.prototype.hasOwnProperty.call(patch, 'variants')){
      const list = [];
      const raw = Array.isArray(patch.variants) ? patch.variants : String(patch.variants || '').split(/[,，;；\s]+/);
      raw.forEach(v => { const f = this.strip(v); if(f && f.length >= 2 && !list.includes(f)) list.push(f); });
      const b = this.strip(clean.root || e.root);
      if(b && b.length >= 2 && !list.includes(b)) list.unshift(b);
      clean.variants = list;
    }
    if(patch && Object.prototype.hasOwnProperty.call(patch, 'meaning')){
      clean.meaning = String(patch.meaning || '').trim() || '（未填写释义）';
    }
    if(patch && Object.prototype.hasOwnProperty.call(patch, 'type')){
      const t = String(patch.type || '').trim();
      if(['root','prefix','suffix'].indexOf(t) < 0) return { ok:false, msg:'类型只能是 词根 / 前缀 / 后缀' };
      clean.type = t;
    }
    try{
      DB.updateRootEntry(e.id, clean);
    }catch(err){
      return { ok:false, msg:'保存失败：' + (err.message || err) };
    }
    this.rebuild();
    this.notify({ entry:e, word: this._formsOf(e)[0] || '' });
    return { ok:true, entry:e };
  },
  remove(id){
    const e = DB.getRoots().find(x => x.id === id);
    if(!e) return { ok:false, msg:'词条不存在' };
    if(e.builtin) return { ok:false, msg:'内置词条不参与删除，可修改释义后保存' };
    try{ DB.deleteRootEntry(id); }
    catch(err){ return { ok:false, msg:'删除失败：' + (err.message || err) }; }
    this.rebuild();
    this.notify({});
    return { ok:true };
  },
  /* 需求2：恢复默认 —— 内置词条回滚为 ROOT_BUILTIN 初始值，并补齐被删/缺失的内置条目；
     用户自建条目一律保留（不清库、不覆盖自建释义）。返回 { ok, reset, added, keep }。 */
  restoreBuiltin(){
    const list = DB.getRoots();
    const byForm = new Map();
    list.forEach(e => { const f = this.strip(e.root); if(f && !byForm.has(f)) byForm.set(f, e); });
    let reset = 0, added = 0;
    ROOT_BUILTIN.forEach((b, i)=>{
      const f = this.strip(b.root);
      const exist = byForm.get(f);
      if(exist){
        const changed = exist.root !== b.root
          || String(exist.meaning || '') !== String(b.meaning || '')
          || (exist.type || 'root') !== b.type
          || JSON.stringify(exist.variants || []) !== JSON.stringify(b.variants || [])
          || !exist.builtin;
        if(changed){
          try{
            DB.updateRootEntry(exist.id, {
              root: b.root, variants: (b.variants || []).slice(),
              meaning: b.meaning, type: b.type, builtin: true
            });
            exist.builtin = true;
            reset++;
          }catch(e){ console.warn('恢复内置词条失败:', b.root, e); }
        }
        return;
      }
      const entry = Object.assign({ id:'rb' + i, builtin:true, createdAt:0 }, b);
      if(list.some(x => x.id === entry.id)) entry.id = 'rb' + i + '_' + Date.now();
      try{ DB.addRootEntry(entry); byForm.set(f, entry); added++; }
      catch(e){ console.warn('补回内置词条失败:', b.root, e); }
    });
    this.rebuild();
    this.notify({});
    return { ok:true, reset:reset, added:added, keep: DB.getRoots().filter(e=>!e.builtin).length };
  },
  /* ===== 与笔记级 rootsOverride 的双向同步（变更日志_17）=====
     数据归属规则（唯一事实来源，避免两处打架）：
       ① 词根库（DB.roots + RootLexicon 索引）＝「形态 → 释义 / 性质 / 变体」的全局事实来源，
          对全站点所有词解析、词根库管理界面统一生效；
       ② 笔记 note.rootsOverride ＝「这个单词怎么切分」的口径（片段顺序与所选形态），
          不是释义的副本；展示时释义/性质/变体一律以库为准（resolveOv），库里没有该形态时才用笔记里的旧值。
     由此：复习体系/单词本编辑词根 → syncFromRows 写库（新形态建条目、已有形态就地修订）；
           词根库管理界面改词条 → notify → 复习表/生词本按库重渲染，两边永远一致。 */

  // 按形态（可带 - 提示符，含变体）取库条目；不含则返回 null
  entryOfText(s){
    if(!this._loaded) this.init();
    const f = this.strip(s);
    return f ? (this._index.get(f) || null) : null;
  },

  /* 把编辑器行 [{f,v,g,t}] 吸收进词根库：
     - 形态未收录 → 新建条条目（builtin:false，createdAt 记录来源时间）
     - 形态已收录 → 变体并集、释义/性质按编辑值就地修订（内置条目也允许修订）
     - 形态非法（不足 2 字母）→ 跳过并在 skipped 里说明原因，不影响其余片段落库
     返回 { ok, added, updated, entries, skipped }，供调用方拼提示文案。 */
  syncFromRows(rows){
    const out = { ok:true, added:0, updated:0, entries:[], skipped:[] };
    if(!Array.isArray(rows) || !rows.length) return out;
    if(!this._loaded) this.init();
    let dirty = false;
    rows.forEach(r=>{
      const form = String((r && r.f) || '').trim();
      const base = this.strip(form);
      if(!base || base.length < 2){
        out.skipped.push({ form: form, reason:'形态不足 2 个英文字母' });
        return;
      }
      const meaning = String((r && r.g) || '').trim();
      const type = ['root','prefix','suffix'].indexOf(r && r.t) >= 0 ? r.t : 'root';
      const vars = (Array.isArray(r && r.v) ? r.v : []).map(v=>this.strip(v)).filter(v=>v && v.length >= 2 && v !== base);
      const exist = this._index.get(base);
      try{
        if(exist){
          const patch = {};
          const merged = Array.from(new Set([].concat(exist.variants || [], vars)));
          if(merged.length !== (exist.variants || []).length) patch.variants = merged;
          if(meaning && meaning !== String(exist.meaning || '')) patch.meaning = meaning;
          if(type !== (exist.type || 'root')) patch.type = type;
          if(!Object.keys(patch).length){ out.entries.push({ action:'keep', entry: exist }); return; }
          DB.updateRootEntry(exist.id, patch);
          Object.assign(exist, patch);
          out.updated++;
          out.entries.push({ action:'update', entry: exist, patch: patch });
        }else{
          const entry = {
            id: 'rs' + Date.now() + Math.floor(Math.random() * 1000),
            root: form,
            variants: [base].concat(vars),
            meaning: meaning || '（未填写释义）',
            type: type,
            builtin: false,
            createdAt: Date.now()
          };
          DB.addRootEntry(entry);
          out.added++;
          out.entries.push({ action:'add', entry: entry });
        }
        dirty = true;
      }catch(e){
        out.skipped.push({ form: form, reason:'写入词根库失败：' + ((e && e.message) || e) });
      }
    });
    // 形态集合可能整体变化（新建/改性质），统一走 rebuild + notify，保证对全站点解析立即生效
    if(dirty){ this.rebuild(); this.notify({}); }
    return out;
  },

  /* 反向解析：展示笔记 rootsOverride 时按「库为准」返回
     [{f,v,g,t,src}]，src='lexicon' 表示释义/性质取自词根库，'note' 表示库未收录、沿用笔记旧值。
     只读不写，不触发 init（避免首屏期间为渲染而改动存储）。 */
  resolveOv(ov){
    if(!Array.isArray(ov) || !ov.length) return [];
    return ov.map(r=>{
      const f = String((r && r.f) || '').trim();
      if(!f) return null;
      const g0 = String((r && r.g) || '').trim();
      const t0 = (r && r.t) || 'root';
      const vs0 = (Array.isArray(r && r.v) ? r.v : []).map(v=>String(v || '').trim()).filter(Boolean);
      const e = this._loaded ? this._index.get(this.strip(f)) : null;
      if(!e) return { f: f, v: vs0, g: g0, t: t0, src:'note' };
      const extra = (e.variants || []).map(v=>String(v || '').trim()).filter(v=>v && this.strip(v) !== this.strip(f));
      return {
        f: f,
        v: Array.from(new Set([].concat(vs0, extra))).slice(0, 8),
        g: String(e.meaning || '').trim() || g0,
        t: e.type || t0,
        src:'lexicon'
      };
    }).filter(Boolean);
  },

  // 词根库变更广播：复习体系 / 生词本 / 当前点词卡片 都按新库重渲染
  notify(ctx){
    const info = ctx || {};
    this._stamp++;
    this._cache.clear();
    try{ if(window.ReviewSystem && ReviewSystem.onRootsChanged) ReviewSystem.onRootsChanged(); }catch(e){}
    try{ if(window.WordManager && WordManager.onRootsChanged) WordManager.onRootsChanged(info.word); }catch(e){}
    try{
      const w = info.word || (document.querySelector('.tm-word') ? document.querySelector('.tm-word').textContent : '');
      const bar = document.getElementById('tm-roots-body');
      if(w && bar && window.ReaderView && ReaderView.renderRootBar){
        const t = document.getElementById('tm-trans');
        ReaderView.renderRootBar(w, t ? t.textContent : '');
      }
    }catch(e){}
  },

  stats(){
    return { entries: DB.getRoots().length, forms: this._index.size, maxLen: this._maxLen, stamp: this._stamp, cache: this._cache.size };
  }
};
// 词根词缀库是 const 声明，不会自动挂到 window；显式导出，供翻译卡片 / 生词本 / 导出等模块按 window.RootLexicon 探测
window.RootLexicon = RootLexicon;

