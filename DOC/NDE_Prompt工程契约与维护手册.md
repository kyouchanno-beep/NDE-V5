# NDE Prompt 工程契约与维护手册

> **适配引擎版本**：`NDE V5.4.0-phase3`  
> **定位**：与《[NDE_Prompt设计宪法.md](./NDE_Prompt设计宪法.md)》配套的**代码基座硬契约文档**。凡修改 Prompt 结构、段标题、字段名、枚举值、上下文拼接顺序或状态机耦合逻辑前，必须核对本手册；**代码迭代若变更了下列任意契约，须在同一变更中同步更新本手册与版本号**。  
> **红线提醒**：本手册记录的是**维护者必须暗中对齐的代码契约**，绝不要把正则、扫描器或阈值实现细节写成注释塞进给模型看的 Prompt 正文里。

---

## 一、故事状态存储分层与保真契约（`nde-v5/state.ts`）

区分**持久化数据分层**与**单次推理上下文组装**，兼顾长程保真与备份体积可控：

| 状态层 | 对应字段 / 数据 | 维护方式（代码层） | 设计理由与 Prompt 层配合边界 |
| :--- | :--- | :--- | :--- |
| **冷事实层** | 永久锚点碑 `coldMilestones`（不设叙事容量上限，长期全量保留）、已落微痕实录 `plantedTraces`（不设容量淘汰，全量保留）、外部事实台账/编年史、近轮事实流 `recentFacts`（滚动窗口 `MAX_RECENT_FACTS = 48`） | 系统持久化只增/滚动维护，编剧只读不抄；`mergeBrainPayload` 对 `new_milestones` 设有 `!isInit` 守卫及极性感知去重（防正反事实误吞） | 永久锚点仅在 Tick 路径下于 `导演便签` 输出 1 句新因果；严禁把待命微痕当既成事实 |
| **热盘面层** | 后台底牌 `backstageVault` ①~④ 区（题材底色、远景主轴、当前一幕、各方力场/热账与火候） | 每次 Brain 落盘整块覆写（保留 `>=400 → <80` 极端异常缩水保护阀，不限制合法长底牌字数） | 每 5~8 轮盘面本就动态演化，整块重写比碎片 patch 更鲜活连贯，且打回/换幕不留脏数据；Prompt 侧要求保留具体锚点（人名/物件/数字/未决代价）、结清即核销，防跨轮抽象压缩衰减 |
| **休眠闲笔层** | 后台底牌 `backstageVault` ⑤【休眠闲笔仓】 | **现行 V5.3.0 实现**：仍存储在 `backstageVault` 文本内，由 `stripDormantVaultForWorldbookScan`（`nde-v5/harvester.ts`）在世界书扫描时按段屏蔽 | 原样保留仍有效旧条、按需追加新条、仅删已兑现/失效旧条；单行写成 `- 名称：具体细节与出处`，勿带独立全角方头括号非休眠分区标题（`【...】`）或跳号大标题，防扫描屏蔽提前退出 |
| **L3 叙事基调与焦点层** | 分聊天独立配置 `state.narrativeProfileOverride`（不在 `macro` 内，免疫楼层回滚；兼容保留 `apiSettings.defaultNarrativeProfile` 读取） | 默认 `tone="auto", focuses=[], customNote=""` 时零注入；激活时以 `<active_narrative_modules>` 挂载于 `userPrompt` 最尾部（`【近轮真实正文】` 之后、最后一句行动指令之前），既 100% 不击穿前面全部 KV 前缀缓存，又吃满尾部近因注意力；`dark_pressure` 硬编码禁止任何自动/LLM 路径开启 | 故事基调与附注作整盒底色常驻并折入 `场域气压`；多选重点加强模块按当下盘面自然借力（可单用或交融 1~2 项、严禁逐条打卡塞满），所有机制锁死 NPC 与世界侧；同步向 `buildWritersRoomPrompt`（含未启用 L3 按需轻提清单）与 `auto` 档 `buildSyncPrompt` 透传轻量摘要 |
| **三维度节奏、单存档覆盖与 `@D0` 审计层** | `apiSettings.rhythmProfile` / `d0PressureMode`（全局默认）+ `state.rhythmProfileOverride` / `state.d0PressureModeOverride`（单存档覆盖，随聊天持久化、免疫回滚、可一键恢复继承全局）；`apiSettings.d0MaxPlotSparks`（`1 \| 2 \| 3`，收于高级设置）；逐轮审计环 `state.d0AuditTrail`（滚动 24 轮） | 三维度默认档均语义对齐为**真正自适应**（由 Brain/Sync 按题材、场景与玩家近期行为自主定速，全自适应默认时不额外注入固定节奏条）；`d0AuditTrail` 在 `GENERATION_STARTED` 记录实际注入 `@D0` 快照并于 `runMicroSync` 回填消费/落空结果，回滚/分支分叉自动按楼层裁剪 | 诊断报告 4.1 节提供真实 `@D0` 因果回放，并标明节奏/主动性来源为当前存档覆盖或全局默认 |
| **精简兜底备份** | `buildSlimBackupState`（写入 `localStorage` 单槽兜底） | 剥离 `checkpoints`、`cpVaults`、`debugLogs`、`d0AuditTrail` 及纯展示用的 `macro.latestBrainNotes` | 无（引擎运行不依赖 `latestBrainNotes` 或 `d0AuditTrail`） |

> 注：若后续 V5.3.1 将 ⑤【休眠闲笔仓】升级为代码托管的独立增量列表（如 `+新增 / -核销` 协议），须在代码解析器落地后再同步修订本表与 Brain 落盘格式。

---

## 二、API Prefix Cache（KV 前缀缓存）组装规范（`nde-v5/prompts.ts`）

`Brain` 的 `userPrompt` 必须严格遵守**“静态与仅追加内容置顶、每轮漂移内容沉底”**，防止单行变动击穿后面数万 Token 的长程前缀缓存。

### 2.1 `buildBrainTickPrompt`（多轮核心缓存路径）现行组装顺序
1. **顶部稳定前缀（尽量不跨轮抖动，吃满 KV Cache）**：
   - 角色卡设定 `charCardBio`
   - **蓝灯纯静态常驻世界书 `staticWorldbookLore`**（标题保持静态固定，**绝不把动态生效标题 `controllerActiveTitles` 拼在此处**）
   - 外部长程编年史 `formatExternalMemoryChronicleSection`
   - 早年剧情编年史 `historyText`（仅追加摘要）
   - 冷层永久锚点碑 `coldMilestones`（仅追加）
   - 相对稳定的场外区：废案禁区 `rejectedText`、玩家场外愿望与红线钉板 `directivesText`
2. **底部动态尾部（每轮或每次换盒必变）**：
   - 当前楼层与当前卷名（`【当前楼层】Fxx | 【当前卷】...`）
   - 系统节拍器 `metronomeLine`（含本卷楼数、距上次换盒轮数与近 6 轮张力轨迹）
   - 上一版长期底牌与关系水位 `priorSection`
   - **绿灯动态触发世界书与动态控制器 `dynamicWorldbookLore`**（动态生效标题 `controllerActiveTitles` 拼在此处）
   - **世界书其余未展开词条目录 `worldbookCatalogText`**（激活词条的补集，绿灯一变目录必变，必须放动态区）
   - MVU 硬状态变量 `formatMvuPromptSection` / 外部实时事实台账 `formatExternalMemoryLedgerSection`
   - 搭档场记交接包 `handoffBundle`（**触发说明 `① 本次唤醒原因` 位于此处**，以及近期事实、即兴苗头、未落切口、微痕回执，以及活跃/休眠/本阶段刚结案或失效的硬底账与时钟台账；本阶段 `resolved`/`invalidated` 且 `lastUpdatedFloor > lastBrainFloor` 的硬底账会以 `【✅ 本阶段已结案/失效硬底账】` 显式透传，防止换盒后复活旧限制）
   - 近轮真实正文 `recentText` + 可选 `<conditional_director_lenses>`（V5.4 起由 `formatTailConditionalOperatorsSection` 按盘面自动挂载 1~2 枚情境化提问透镜，涵盖开局点火/打回破案/无外冲突日常/多方因果与博弈/转向重估/纵深防倒带/余波回收/行为旧痕/群像回响；严格区分冲突张力与高强度亲密/余波情绪、区分普通 `objective_deadline` 时钟与 `event_pressure` 时钟、区分普通人情 `social_depth` 与对抗向 `scheme_tactics`/`dark_pressure`，避免仅凭“有世界书”“平静日常+普通到期时钟”“高强亲密+普通到期时钟”或“平静日常+`social_depth`”误挂 `C04`/`A03` 或错误挤掉 `C03`；各条件追问均显式允许否定前提并区分“已实质兑现→写 `[伏笔回收]`”与“准备后续呼应”，严禁移至顶部静态前缀）+ 可选三维度节奏偏好行 `formatRhythmPromptLine`（仅自定义非默认时挂载，静态前缀下方零缓存击穿）+ 可选 `<active_narrative_modules>` + 结尾落盘引导句

> 注：`buildBrainInitPrompt` 为单次冷启动路径（顶部依次为主角/玩家名与角色卡 → 蓝灯静态世界书 → 外部编年史 → 早年摘要 → 触发说明/钉板/废案 → 动态世界书与目录 → MVU/外部台账 → 近轮正文 → 可选 `<conditional_director_lenses>` / 节奏偏好 / L3 模块 + 结尾引导句），与 Tick 同源保持静上动下分层。

---

## 三、`Brain` 解析器、扫描屏蔽与工具壳硬契约

### 3.1 三段自然分隔符（`parseBrainProseOutput` in `nde-v5/llm.ts`）
解析器通过 `headerRe` 扫描独立成行的段标题切分三段，Prompt 输出模板须维持标准写法。**特别注意：`headerRe` 无需 `===` 也会切段**，正文内部哪怕出现不带 `===` 的独立行（如 `【后台底牌】`、`【台前引子】`、`【编剧手记】`、`【宏观推演】`）都会直接截断当前段落。

- `===【导演便签】===`
  - 字段头：`卷名：`（开启新卷可写 `新卷：新标题` 或 `卷名：新卷：新标题`）、`潮汐：`（映射到 `TidalPhase`：`seeding` / `rising` / `peak` / `aftermath`）、`当前主调：`、`永久锚点：`（仅 Tick；空或写“无/暂无/留空”等会被 `EMPTY_MILESTONE_RE` 忽略）。
- `===【后台底牌与后手】===`
  - 五区结构，⑤【休眠闲笔仓】置于最末区。
- `===【当期台前风向与引子】===`
  - **括号说明句过滤白名单**：模板首行括号说明若被模型原样回显，仅命中内置关键词白名单（`提纲骨架|一次写成|草样骨架|精炼输出|不含任何后台秘密|反向剧透禁令|仅你自己下次可见`）时才会被自动剥离；修改该提示句文案时务必保留其中关键词，否则回显文本会污染 `onstageDirection` 漏进 `@D0`。
  - 顶层字段：`场域气压：`、`关系与分寸：`（兼容 `TOP_GUARD_RE` 白名单别名）。
  - 切口条目：**强依赖行首列表前缀且前缀后必须至少有 1 个空格（`\s+`）**（支持 `1. ` / `1、 ` / `1) ` / `- ` / `* ` / `• `，亦兼容 `【引子1】 `、`[SP1] `；若紧贴写成 `1.正文` 或 `【引子1】正文` 会解析失败被吞为普通行）。竖线分隔字段：
    `1. 切口正文｜适用时机：...｜角色当下态度：...`
    （`角色当下态度` 与 `适用时机` 分别匹配 `STANCE_PIPE_RE` / `STANCE_SUB_RE` 与 `HINT_PIPE_RE` / `HINT_SUB_RE` 白名单；若重命名 Prompt 字段，须确认命中白名单或同步扩展正则）。当 Brain 明确需要清空旧盒且暂无新切口时，可写 `- 暂无新切口` / `- 清空旧切口`，解析器显式产出 `sparks: []`（与“漏写切口区导致 `sparks: undefined`”严格区分）。
  - 低重力微痕（可选）：`- [微痕] 焦点：...｜意象：...｜载体：...`（匹配 `TRACE_LINE_RE`、`TRACE_FOCUS_RE`、`TRACE_MOTIF_RE`、`TRACE_CARRIER_RE`；留空或命中 `EMPTY_MILESTONE_RE` 即撤下）。

### 3.2 休眠闲笔仓的世界书扫描屏蔽（`stripDormantVaultForWorldbookScan` in `nde-v5/harvester.ts`）
- 扫描 `backstageVault` 触发世界书关键词前，会按状态机逐段跳过 ⑤【休眠闲笔仓】（仅屏蔽进入扫描器的副本，不改动存储原文）。
- 遇到以下 4 类特征行时，状态机会判定“已进入下一个正式分区”并**退出休眠屏蔽**：
  1. 任意带圈序号标题（`VAULT_EXIT_CIRCLED_RE`，匹配 `①~⑩` 带圈分区头，不限于 `⑥`）；
  2. Markdown 标题（`VAULT_EXIT_MARKDOWN_RE`，`#`~`######` 开头）；
  3. 三段式自然分隔符标题（`VAULT_EXIT_DELIMITER_RE`，`===【...】===`，**注：普通 Markdown 水平线 `---` 不会退出**）；
  4. 独立成行的**中文全角方头括号标题 `【...】`**且命中非休眠分区关键词白名单（`VAULT_EXIT_STANDALONE_BRACKET_RE`，如 `题材底色 / 远景主轴 / 各方力场 / 补记 / 备注` 等，且不含休眠/伏线/旧账词；列表项内的 `- 【...】` 或 `【物件名】：正文` 已被兼容，不会误退出）；
  5. 当休眠区标题本身以**阿拉伯数字大标题**开头（如 `5.【休眠闲笔仓】`，`⑤` 不触发此支）时，后续遇到大于该序号且非连续子条目的 `N.【...】` 标题。
- **Prompt 对齐要求**：休眠仓条目模板保持单行 `- 名称：具体细节与出处`，并将 ⑤ 维持在底牌最末区。

### 3.3 防拒绝工具壳 `tool_armor`（`nde-v5/llm.ts`）
- 当 `antiRefusalMode === "tool_armor"` 且为非 JSON 任务时，代码会用精确句尾正则替换 `userPrompt` 末句：
  ```js
  /请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘[:：]?$/
  ```
- 同时 `deliveryGoal`、`contextPayload` 与 `deliverSchema`（`analysis` / `result`）的说明文案均锚定了**《幕后编剧手记》创作推演**与 `===【导演便签】===` 起始协议。
- **硬要求**：修改 `Brain` 的**手记描述锚点**或**结尾引导句**时，必须同步更新 `nde-v5/llm.ts` 的替换正则与 `deliverSchema` 文案，否则工具壳替换会静默失效。

---

## 四、`Sync` / `State` / `Firewall @D0` / `WritersRoom` 协同契约

### 4.1 卡片盒容量、单轮递卡与冷却阈值（`nde-v5/state.ts` & `nde-v5/firewall.ts`）
- **引擎容量保护与模型创作指导解耦（主切口与微痕分桶限流 + 主动空盒冷静期保护）**：
  - **模型创作指导（Prompt 侧）**：不设硬性最小/固定条数配额（如旧版“2~3 个候选 / 3~6 条切口 / 1~2 条退路”），由 Brain 按当下局面真实价值决定推几条活切口上台——绝不为凑数硬塞平庸点子或落选废案，也不以留白为借口省略本应主动提供的鲜活切面；当确认需要清空旧盒且暂不递新卡时显式输出 `- 暂无新切口`。
  - **引擎确定性容量上限（代码防溢出护栏）**：状态机仍将主切口与微痕拆桶限流：`SLOT_CAPS.MAX_AVAILABLE_PLOT_SPARKS = 6` + `SLOT_CAPS.MAX_AVAILABLE_TRACE_SPARKS = 1`，总池上限 `MAX_AVAILABLE_SPARKS = 7`，主切口绝不会挤掉微痕卡。
  - **稀疏盒与主动空盒唤醒语义（`macro.intentionalEmptyBox`）**：Brain 输出稀疏盒（如 1~2 条切口）时，冷静期内只要余卡未耗尽便保持克制，余卡被玩家真实消耗完后正常唤醒补给；Brain 显式输出主动空盒（`- 暂无新切口` → `freshSparks.length === 0`）时，置 `macro.intentionalEmptyBox = true`，在冷静期内**不把主动留白误判为“切口用尽”而逐轮击穿冷静期**（但紧急转折、新钉板、动态世界书切换与首次收束穿盾仍照常即时穿透；冷静期满后按常规节奏重新唤醒评估）。
- **单轮自动递卡口径（`d0MaxPlotSparks` 实时生效且尊重手动多选）**：`buildSyncPrompt`、`applySyncResult` 与 `compileAdvisoryCompass` 均动态遵循 `apiSettings.d0MaxPlotSparks`（支持 `1 | 2 | 3`，默认 `1`，收于高级设置）；自动选卡在设置调低时会即时裁切生效（记入 `capped_by_max_plot_sparks:...`），但**绝不截断玩家在台前主动勾选的多张切口**（`toggleManualPickSpark` 保留最多 3 张自由度）；`subtle` 档下多主切口时协议措辞自动切换为“可顺势自然串联共融”。
- **换盒首轮默认投放与排序隐坑**：`turnsSinceBrain === 0` 且非 `keep_blank` 且非激活态 `decelerate` 且无显式 pick 时，`selectDefaultFirstTurnSparks` 自动投放排序第 1 的非 `trace` 切口。**注意**：排序依据为 `urgency`（`ready > brewing > casual`）+ `shownCount` 升序；因此不要在 Prompt 中诱导模型给后排切口加 `[就绪]` 标签（会被解析为 `ready`），否则会劫持首顺位“敞开的门”。
- **微痕三重冷却与上限**：① 落地冷却 `SLOT_CAPS.TRACE_COOLDOWN_FLOORS = 4`（约 2 个对话回合）；② 单卡刚登台次轮冷却（`lastShownFloor === floor`）；③ 单卡最多登台 2 次封顶（`shownCount >= 2`）。
- **蓝图保底寿命与冷静期**：默认 `brainCooldownTurns = 5`（高级设置可调 `2~20`），实际最长寿命按 `maxLifespan = Math.max(cooldownTurns, SLOT_CAPS.BLUEPRINT_MAX_LIFESPAN)` 计算（`BLUEPRINT_MAX_LIFESPAN = 12`）。

### 4.2 `Sync` 路由五档与状态机语义（`nde-v5/prompts.ts` & `nde-v5/state.ts`）
- `next_stage_mode` 五档互斥枚举（V5.3.0 三轨舞台协议）：
  - `"play_picks"`：正常递牌（最多 `d0MaxPlotSparks` 主切口 + 1 微痕），不唤醒大脑。温存/日常期若盒内恰有贴合当下互动的贴身/情绪/日常延续卡，照常走此项。若同时报 `scene_shifted === true`，仅置 `staleOnstageDirection = true`（不置 `pendingTopologyChange`，满冷静期后唤醒）。
  - `"decelerate"`（V5.3.0 新增正向降速轨）：非白热高潮、且本轮需要放慢事件流速让人物呼吸/余波/内在旧痕/桌面侧写自然沉淀时选此项；设 `nextD0Action = "decelerate"`、`lastPartnerWakeDecision = "no"`，携带 `decelerate_lens`（`"air_aftermath" | "inward_trace" | "tabletop_profile"`，台前以人话展示「留白与余波 / 人物留韵与旧痕 / 临场铺垫与侧写」，诊断保留 A/B/C 轨代号）与可选 `non_event_anchor`（单句无事件临场抓手，≤45 字）；卡片盒内旧卡暂留不作废。玩家点击「恢复自然节奏」（`clearDecelerateMode`）仅解除降速、恢复 `auto` 常规判断，不强行塞入新事件。
  - `"climax_blank"`：高潮白热化，或温存/交心/日常沉浸且盒内剩余卡全是打断气氛的外线/转场卡时选此项；设 `nextD0Action = "keep_blank"` 与 `lastPartnerWakeDecision = "no"`，卡片暂留不作废。若同时报 `scene_shifted === true`，同样仅置 `staleOnstageDirection = true`，不击穿冷静期。
  - `"replan_now"`：常规换盒（盒空或本幕核心事件自然落定）。在冷静期内若盒内仍有可用主切口且未 `scene_shifted`：
    - 若 `intensity === "peak"`：转为 `lastPartnerWakeDecision = "no"` + `nextD0Action = "keep_blank"` 静默让戏（**不唤醒大脑**）；
    - 若 `intensity !== "peak"`：以 `lastPartnerWakeDecision = "soft"` 暂存换盒意愿并暂推 1 张余卡，待冷静期满或盒空后唤醒；
    - 若伴随 `scene_shifted === true`（或已满冷静期/盒空）：直接置 `pendingTopologyChange = true`（仅当 `scene_shifted` 或 `urgent` 时）或立即放行唤醒。
  - `"replan_urgent"`：紧急硬换盒（大跨度转场/掀桌导致余卡全脱节，或连续两轮原地复读死循环），设 `lastPartnerWakeDecision = "urgent"` 并置 `pendingTopologyChange = true` 击穿冷静期。
- **V5.3.0 JSON Schema 字段口径（12 字段 / 14 字段）与物理门控**：
  - 固定侵入档位（`subtle` / `guided` / `assertive`）输出 **12 字段 JSON**（在原 9 字段基础上新增 `tension_mood`: `"conflict" | "intimate" | "aftermath" | "calm"`、`decelerate_lens`、`non_event_anchor`）；
  - `buildSyncPrompt` 同步透传当前生效的玩家钉板（`directives`）摘要，便于场记直接核销与新钉板冲突的旧切口；
  - 当 `d0RespectClimaxBlank === false` 时，仅在 `climax_blank` 说明下追加 1 行提示告知用户已关闭高潮让戏；
  - 仅当有效侵入度为 `"auto"` 时，Prompt 按需注入 `【当前潮汐阶段】` 与动态定档规则，JSON Schema 扩为 **14 字段**，追加 `d0_pressure`（`"subtle" | "guided" | "assertive"`）与 `d0_pressure_reason`（≤16 字极简理由，**仅限 UI 悬停与诊断日志，严禁渗入 `@D0`**）。在非 `play_picks`、固定档位、`mergeBrainPayload` 换盒或 Sync 降级时均自动归零为 `"subtle"` / `""`。
  - 已知卡片 ID 门控与防空洞核销：`validateAndSanitizeSyncResult` 会校验 `d0_pick_ids` / `consumed_spark_ids` 是否为当前卡片盒有效 ID，拦截仅返 `play_picks` 空壳或全无效 ID 的空洞成功，同时放行合法纯 `climax_blank` / `decelerate` / `replan_*` 路由。
- **状态机关键防踩坑提醒（含新钉板自动重编与防旧卡复活闭环）**：
  - **新钉板签名驱动冻结与自动重编**：复用 `computeDirectivesSig(state.directives)` 与 `state.macro.appliedDirectivesSig`（单一真相函数 `hasUnappliedDirectiveChange(state)`），不维护重复布尔位。凡存在未落实的钉板变更：① `applySyncResult` 与 `runMicroSync` 失败降级均持续保持 `directive_freeze_blank`（不解冻旧切口）；② `evaluateBrainWakeup` 在自动模式下自动击穿冷静期唤醒 Brain（遵守每签名最多 2 次自动重试保护与调用熔断，避免失败死循环烧额度）；③ `buildBrainTickPrompt` 自动注入 `⚠️【钉板已变更 · 必须重审切口盒】` 提示；④ `mergeBrainPayload` 在确认 `appliedDirectivesSig` 前先处理 `NO-OP` 与切口处置校验——若 Brain 返回 `NO-OP`、仅改台前风向却遗漏 `sparks`（而盒内仍有旧可用卡）、请求失败或重编途中玩家再次修改了钉板，**均拒绝推进 `appliedDirectivesSig` 且继续保持旧切口冻结**，严防冲突旧卡复活。
  - `evaluateBrainWakeup` 中 `keep_blank` 静默锁仅在 `nextD0Action === "keep_blank" && lastPartnerWakeDecision === "no" && !isDirectiveFreezeBlank` 且（`d0RespectClimaxBlank !== false` 或为玩家手动清空留白）时拦截（且达到 `maxLifespan` 且非 `peak` 时仍会放行同步）；**新钉板暂缓（`isDirectiveFreezeBlank`）必须穿透静默锁**，避免误报 `climax_blank`。当用户关闭 `d0RespectClimaxBlank` 且 Sync `climax_blank` 遇盒空时，`applySyncResult` 直接转为 `"soft"` 放行补卡，避免锁死。
  - `runMicroSync` 接口超时/解析失败降级时，若当前无未落实钉板冻结，则仅在 `isNewAssistantFloor || nextD0Action === "pick" || nextD0Action === "decelerate"` 时重置为 `nextD0Action = "auto"` + `nextD0PickIds = []` 并清空 `nextDecelerateLens` / `nextNonEventAnchor` / `nextDecelerateReason`，同时重置 `lastD0Pressure = "subtle"` / `lastD0PressureReason = ""`。
  - `pendingTopologyChange`（在 `replan_now + scene_shifted` 或 `replan_urgent` 时置真）与 `controllerChanged`（动态世界书单条词条增减或同标题分支变更即置真）的触发口径仍偏宽，仅表示“需尽快唤醒大脑同步盘面”，**绝不可被 Brain Prompt 当成“必然大换幕/强制换卷”的硬开关**。

### 4.3 `Firewall @D0` 输出槽位、三轨协议与审计契约（`nde-v5/firewall.ts`）
- **三轨舞台路由与协议模式（`<director_guidance version="5.0" mode="...">`）**：
  - 轨 1 递牌推进：`subtle` → `mode="advisory_compass"`、`guided` → `mode="active_direction"`、`assertive` → `mode="director_push"`；`auto` 档通过 `resolveEffectiveD0Pressure` 读取 `lastD0Pressure`；遇玩家本轮显式指令（`hasExplicitDirectorNote`）时全部档位均单轮临时软化为 `"subtle"`；所有档位下的 `trace` 卡均保持低重力写法（严禁出现「伏笔/埋线」）；常规 `使用原则` 已内建停笔留白与节奏配合原则，不依赖玩家手工修改酒馆主预设。
  - 轨 2 正向降速留韵（`mode="decelerate"`，与切口推牌互斥）：输出**条件化**的 A/B/C 三镜建议（仅在玩家未主动开启新动作/冲突/转场时作为参考，玩家行为绝对优先）+ 焊死在头段的 Tier-3 `【⚡ 玩家抢占最高优先】` + 可选 `⏱️【节奏偏好】` + `⚖️【关系与分寸】` + 独立扫描槽 `d0CuesText` 内的可选 `🍃【可选临场锚点（非事件 · 用不用皆可）】`。三级反抢占护栏：Tier-1 玩家显式小纸条抢占、Tier-2 `GENERATION_STARTED` 仅对**确定性的显式括号 OOC 节奏指令**（`detectHighConfidenceStrongAction`，绝不用宽泛动作词正则扫叙事正文）让位退场、Tier-3 `@D0` 头段正文模型实时语义兜底。
  - **手动 `assertive` 仲裁（共享断言 `isDecelerateASuppressedByAssertive`）**：用户手动锁定 `assertive` 时压制纯空气余波降速（A 轨 `air_aftermath`）并自动续推首顺位切口（防火墙、台前 UI 与 `toggleManualPickSpark` 共用同一判定保持完全一致），B 轨（`inward_trace`）与 C 轨（`tabletop_profile`）仍予保留。
  - 轨 3 静默让戏（`getKeepBlankState` 统一驱动）：严格区分 `manual_keep_blank`（玩家手动清空）、`directive_freeze_blank`（新增/启用/编辑钉板自动暂缓旧切口，无视 `d0RespectClimaxBlank` 始终暂缓）、`replan_keep_blank`（换盒窗口）与 `climax_blank`（高潮/温存让戏，受 `d0RespectClimaxBlank` 开关控制）。
- **100% 轮次输出头段**：`🧭【使用原则】`（降速轨则输出条件化的对应镜原则）；自定义非自适应 `rhythmProfile` 时在头段追加单行 `⏱️【节奏偏好】`。
- **条件最高优先段**：`【⚡ 玩家本轮显式指令最高优先】`（仅 `hasExplicitDirectorNote === true` 时输出，并同步压制本轮 `trace` 微痕投放与 `decelerate`）。
- **常驻关系段与多轮延迟最新事实优先协议**：`⚖️【关系与分寸】`（只要 `stripNegativeSpoilerBans(arcWave.nonSpoilerGuard)` 非空即输出，包括 `keep_blank` 与 `decelerate` 轨）。当 Brain 尚未重编、但自 `lastBrainFloor` 后已沉淀 `>=2` 条已确认事实（或在 `climax_blank` 下连续 `turnsSinceBrain >= 2` 且已沉淀 `>=1` 条已确认事实）时，确定性防火墙**严禁做自然语言关键词裁剪或直接清空长期底线**，而是完整保留 `safeGuard` 原文并附加前序参考基线与最新已确认正文优先声明（记入 `suppressionReasons: "relation_guard_aged_precedence"`）：双向覆盖称谓/态度变更、权限放宽与边界收紧，同时明示“单次亲近或松口不自动视为永久授权，仍在生效的长期底线照常保留”；待 Brain 下次重编推进 `lastBrainFloor` 后自动恢复常规形态。
- **可选规则重力段**：`⛰️【规则与成长重力】`（来自 Brain 台前可选字段 `世界重力：` → `arcWave.worldGravity`；`keep_blank` 与 `decelerate` 自动静音，非静默期仅当非空且经 `stripNegativeSpoilerBans` 过滤后仍有内容时输出；纯日常/纯情感本留空 0 字输出）。
- **非常驻段与情感/冲突解耦**：
  - `🌊【宏观气压】`：`keep_blank` / `decelerate` 自动静音；正常期按 `onstageDirection → pacingNote → TIDAL_LABELS` 回退；`staleOnstageDirection === true` 时屏蔽旧风向回退至 `TIDAL_LABELS`；连续 3 轮 `peak`/`friction` 时按 `tensionHistory.mood` 解耦——冲突僵局追 `needsConflictBreathingDip`（建议暂缓外线压迫），亲密/余波情感高潮追 `needsEmotionalImmersionDip`（不插无关外线，顺势留温存余温）。
  - `💡【台前当轮切口】`：正常递牌时输出可选切口与角色局内姿态指向。
  - `🍃【低重力背景微痕】`：未触发玩家显式指令覆盖且选中有效 `trace` 卡时输出，刻意规避“伏笔/埋线”字眼以保持低重力。
- **全量台前白熊剥离与进行中姿态保守透传**：`stripNegativeSpoilerBans` 覆盖 `onstageDirection`、`pacingNote`、`nonSpoilerGuard`、`worldGravity`、`onstage_spark`、`characterStance`、`trigger_hint`（切口/时钟/微痕）、`trace motif`、`non_event_anchor` 与 legacy `readyClocks` 全部台前字段，仅清除明确的“严禁点破/不要揭穿”类负向剧透句。对于 `inProgress` 进行中切口，`characterStance` 在白熊剥离后**完整保守透传**，并以「原切口行为分寸参考（以最新正文与已确认进展为最高依据，已翻篇的起手情绪或一次性动作请直接顺最新进展更新）」标明优先级——确定性代码绝不切句改写自然语言中的条件、否定、权限与主谓关系。
- **逐轮 `@D0` 审计闭环**：`compileAdvisoryCompass` 输出结构化 `stageMode`、`plannedSparkIds`、`selectedSparkIds`、`suppressionReasons`、`injectedD0Summary`，由 `orchestrator.ts` 在 `GENERATION_STARTED` 写入 `state.d0AuditTrail` 并在 `runMicroSync` 回填真实核销结果，输出于诊断报告 4.1 节。
- `TIDAL_LABELS` 兜底文案会在旧风向静音或未填风向时直接暴露给正文写手，维护时须保持跨题材中性，避免权谋偏置。

### 4.4 `WritersRoom` 提案协议与按需 L3 提示（`nde-v5/prompts.ts` & `nde-v5/orchestrator.ts`）
- 编剧圆桌回复末尾可附可执行钉板提案（Prompt 软约定最多 3 条，代码解析器未做硬截断），解析正则强依赖行首前缀：
  ```js
  /^\s*\[PROPOSAL\]\s*(.+)$/i
  ```
- 支持可选前缀 `[替换钉板#序号]`（采纳时自动停用对应旧钉板条目）及多方案标签 `[方案一]` / `[方案二]`，须与正文给出的主要方案一一对应。
- **采纳/新增钉板即时暂缓旧切口**：在已开卷存档中，新增、启用、编辑生效钉板或采纳圆桌提案都会立即触发 `freezeStaleStageForNewDirective`（进入 `directive_freeze_blank` 并同步刷新 `@D0`），防止旧盒切口在重编前与新愿望撞车。
- **未启用 L3 按需轻提与一键应用**：`buildWritersRoomPrompt` 动态注入 `【当前未启用的 L3 可选开关】`（自动过滤已启用模块，标注 `dark_pressure` 仅玩家主动要求暗黑高压时提及），需要建议长期切换基调或玩法侧重时可附 `[SUGGEST_L3] <module_id>`（解析正则 `/^\s*\[SUGGEST_L3\]\s*([a-z_]+)\b/i`），界面自动渲染「应用到当前存档」确认按钮，点击后仅更新当前存档覆盖配置，绝不改动全局默认。

---

## 五、沙盒验证与发版纪律

1. **沙盒与正式包物理隔离**：实验性 Prompt 草案优先维护在 `src/utils/experimentalBrainPrompts.ts`，并在前端预览工坊跑通《[NDE_Prompt设计宪法.md](./NDE_Prompt设计宪法.md)》第五章的「三题材 + 一打回」四场景压力回归，确认 `parseBrainProseOutput`、`stripDormantVaultForWorldbookScan` 与 `tool_armor` 零报错后，再合入 `nde-v5/` 并通过 `node nde-v5/build.mjs` 重新打包根目录 `NDE-V5.x.x.json`。
2. **契约同步义务**：凡新增或重命名任意段标题、字段名、`Sync` JSON 枚举值、手记步数或 `SLOT_CAPS` 关键阈值，必须在同一变更中同步更新代码解析器、单元测试（`nde-v5/engine.test.ts`）以及本手册内容与顶部版本号。

---

## 六、项目级反过拟合与确定性代码职责红线

为防止工程补丁演变为脆弱的样本特化规则，所有 `nde-v5/` 生产代码及 `eval/` 验收用例必须长期遵守以下四条硬红线：

1. **严禁样本过拟合编码**：严禁为了通过某份真实样本、Eval 案例或单次用户反馈，将特定人物、物件、动作、文学措辞、剧情桥段硬编码进通用生产逻辑；亦不得通过改名、迁移文件、替换为关键词数组、词典、权重评分器或等价句法猜测手段变相保留。
2. **样本与生产机制的边界**：真实样本与 Eval 案例的职责是**暴露通用缺陷、提供回归证据与执行反事实验证**；任何进入生产代码的机制都必须能明确解释其**跨题材泛化依据**。
3. **正则与确定性代码的唯一合法职责**：
   - ✅ **允许**：协议分隔符解析、结构化字段与格式校验、显式指令识别（如括号 OOC 指令）、明确的安全兜底（如防白熊负向泄底句剥离、显式后台标签拦截）。
   - ❌ **严禁**：以无限扩展自然语言关键词、切句裁剪、主语提取/拼接或句法猜测的方式替代模型的语义理解职责；严禁确定性代码擅自删改自然语言中的授权条件、否定关系、行为前提、人物归属与主谓关系。
4. **结构能力边界诚实原则**：当现有数据结构（例如单字符串 `characterStance`）无法可靠区分「持久立场」与「一次性起手动作」时，确定性代码只能采取**保守完整透传（并明确以最新正文与已确认进展为最高依据）**或**必要时整段省略**，并如实记录能力边界，留待真实模型样本验证后再决定是否从 Prompt 契约或协议层解决，绝不用脆弱自然语言过滤硬凑验收。

