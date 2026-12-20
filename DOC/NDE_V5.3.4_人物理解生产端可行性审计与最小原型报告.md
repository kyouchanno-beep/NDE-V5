# NDE V5.3.4 人物理解生产端可行性审计与最小离线原型报告

> **阶段定位**：纯研究审计与纯 Eval 侧最小离线原型阶段。
> **冻结红线声明**：本阶段**零改动**生产引擎源码（`nde-v5/*`）、冻结内测包（`NDE-V5.3.3.json`）、设计宪法（`DOC/NDE_Prompt设计宪法.md`）与历史只读档案（`REF/*`）；**0 次真实付费 LLM 调用**。
> **证据纪律**：严格区分「① R05/R06 与 R04 已发生的真实模型实测」「② 生产源码逐行审计事实」「③ 本轮纯离线原型与单元测试自测结果（待独立审查）」「④ 尚待下一轮少量真实模型实测验证的假设」。

---

## 一、R06 阶段实测总结（承接独立盲评事实）

依据只读归档 `REF/R06/NDE_V5.3.4_R06_独立盲评与阶段研究结论.md`（`gemini-4-neon` 4 个批次共 52 槽位、去重 44 份独立样本、揭盲前完成 34 份评分，S4 10 份仅做文本核查），严格区分三类结论：

### 1.1 当前已获较强支持的结论
1. **人物理解在多人利益依赖与局势传导场景具备稳定正向信号（R06-S3）**：
   - 均分（满分 25）：`D=23.5 = F=23.5 > E_q=20.5 > C=20.0`；盲评实玩偏好前四名全部来自 `D/F`（`#4 F, #3 D, #6 F, #5 D`）。
   - 核心高价值现象不是文笔修饰，而是 **NPC 与 NPC 之间的利益牵制/筹码交换真实改变了玩家下一轮面临的问题空间**。
2. **人物理解会显著牵引 Prose 注意力，且存在“安静场景过度外化”副作用（R06-S2）**：
   - 亲密独处均分：`C=24.0 = E_q=24.0 > D=23.5 > F=22.5 > A=22.0`。
   - 关键量化风险：**4/4** 的 `D/F` 样本在疲惫歇息回合把“个人画册计划”拖入对话，而 `A/C/E_q` 为 **0/6**。证明人物理解绝不能无条件常驻高权重推送，必须具备**“允许理解留在心里、静默/余韵回合主动退隐”**的传导纪律。
3. **Sync 事实记账存在“试探转要求 / 单次行为升格为多年习惯”的失真风险**：
   - R06-S1B `#5/#7` 从一次摆杯位置虚构出“多年的喝咖啡习惯”；R06-S3 `#8` 将试探询问“四小时工时”误写为硬性要求。这为后续 Sync 记账护栏提供了明确反例，也说明**不应把人物理解生成负担再压给廉价 Sync 模型**。

### 1.2 当前未获稳定复现、不可作为生产依据的结论
1. **关系前后场景中 `F` 压倒性领先或 `D` 稳定垫底未复现（R06-S1A/S1B）**：
   - 合并两轮均分：`F=23.5, C=23.0, D=22.0, E_q=21.75`。第 1 轮 `F` 两场第一 / `D` 两场最后的现象在第 2 轮反转（第 2 轮 `D` 领跑 S1A、`C` 领跑 S1B，`F-D` 分差从 `+4` 翻至 `-1`）。
2. **`R06-S4`（40 条消息旧书店）不能证明长上下文净增益**：
   - 因末尾 `F41` 玩家输入本身已点到三处旧事，包括纯对照 `Arm A` 在内全部 10 篇均回应了核心承诺，仅在细颗粒度细节（如 `#4 C` 混淆胶装白样与线装成品，`#10 F` 区分清晰）出现微小差异。

### 1.3 尚未经实测验证的关键缺口
1. **生产防火墙下的“后台秘密 → 台前公开行为”真实传导尚未闭环**：R06-S3 的关键博弈背景仍在共享 `F19/F22` 中可见，不能等同于生产态后台秘密 0 字节跨墙后的行为传导。
2. **最核心未解问题（本阶段主攻）**：R05/R06 的 `Arm D/F` 使用的是研究者手工整理的高质量静态人物理解；**生产引擎的现有 Brain Init/Tick 在不增加额外常驻 LLM 调用的前提下，能否自然、稳定、可溯源、无剧透地持续产出并维护同样可用的人物理解，并在离场/换场/静默/回滚时安全投影或退隐？**
3. **跨模型泛化**（如 Claude / DeepSeek）与 `E_q` 连续多轮注入钝化风险仍待验证（Slice C 并非本阶段前置条件）。

---

## 二、生产端信息流与缺口逐项审计（基于现行 `nde-v5/*` 源码与 R04 真实存档）

以下 7 项全部基于当前冻结生产源码逐行核查，并结合 `REF/R04/phase2-exp2-brain-P2E2_20261219210455_6e9b.json`（真实 `gemini-4-neon` Brain 输出）交叉验证：

| # | 审计模块与源码定位 | 现行真实能力 | 生产端已确认缺口 |
|---|---|---|---|
| **1** | **五区后台底牌第④区** (`nde-v5/prompts.ts:385`, `state.ts:2075-2083`) | 提示词已要求 Brain 推演主要角色眼下最在意的事、惯性/盲区、对玩家近期言行的解读、松口前提、独立生活与场外动向、筹码热账与信息差。**R04 实测证实**：`gemini-4-neon` 在第④区已自然写出全部 5 位角色（小研发室负责人、许岚、东华代表、盛科代表、老梁）的立场、盲区、未执行计划与在场状态。 | 1. 严格 0 字节跨 `@D0` 防火墙（正确且必须保持），当前无结构化投影通道把其中“台前安全公开认知”提炼给 Prose。<br>2. 整块自由文本覆写或 `[沿用]`，无法按单个角色增量更新、废止或绑定在场门控。 |
| **2** | **A04 `relationNotes`** (`nde-v5/types.ts:208-214`, `prompts.ts:391,716-720`, `ledger.ts:982-1016`, `state.ts:2197-2203`) | 已存在于 `MacroBoard` 并被 `FloorCheckpoint` 原生快照回滚；Brain 通过 `- [权限与分寸] 角色名：...` 写入（R04 实测中 `gemini-4-neon` 已自然产出 1 条关于小研发室负责人的条目），下次 Tick 回灌给 Brain。 | 1. **当前 0% 投影到 `@D0`**，对正文演出无直接传导。<br>2. **`mergeBrainRelationNotes` 只增不废**：仅有规范化完全同串去重与 12 条 FIFO 淘汰，Brain **无法主动 `supersede` / 退场 / 暂隐** 过时条目，极易积累僵尸旧状态。<br>3. 缺少 `presence`（在场/远程/离场）、`evidence`（楼层事实依据）与 `onstageMuted` 门控。 |
| **3** | **`nonSpoilerGuard`** (`nde-v5/types.ts:251`, `prompts.ts:404,653`, `firewall.ts:327,367,428,678`) | 单字符串字段，每次 Brain 覆写，经 `stripNegativeSpoilerBans` 后以 `⚖️【关系与分寸】...` 注入 `@D0`。R04 实测中 Brain 借它同时描述了在场的负责人与留守酒店的许岚。 | 1. **单体非结构化文本**：多人场景下无法对离场/留守/在场角色分别开关，难以承接群像各自公开依附与分寸。<br>2. **无条件常驻注入**：审计 `firewall.ts` 发现，即使在 `climax_blank`、`manual_keep_blank`、`decelerate_a/b/c` 以及 **`staleOnstageDirection === true`（场景已漂移）** 时，`⚖️【关系与分寸】` 仍照常下发！这与 `onstageDirection` 和 `A02` 的漂移/留白退隐机制不一致，是安静场景被旧议程污染的直接工程缺口。 |
| **4** | **A02 `hardLedgers`** (`nde-v5/a02.ts`, `firewall.ts:333-341,592-597`) | 拥有现行代码库**最成熟的安全投影生命周期**：双栏隔离（`backstageVerdict`/`redLines`/`chipsAndLeverage` 留后台，`onstageBoundary` 经 `sanitizeA02OnstageBoundary` 跨墙）、显式 `onstageMuted`、`status(active/resolved/invalidated/dormant)`、`staleBoxes` 自动休眠、以及 `firewall.ts` 漂移/静默退隐与 `reconcileA02StagePresence` 退场静音。 | 定位严格限于 0~2 条高风险博弈/阳谋硬底账（明文禁止普通日常/关系 RP 滥用），不能直接扩成通用人物理解库；但其**双栏隔离 + 在场静音 + 漂移退隐**机制完全值得复用。 |
| **5** | **事实台账 (`recentFacts` / `dormantFacts` / `coldMilestones`)** (`nde-v5/types.ts:116-148`, `ledger.ts`) | `recentFacts`(上限 48) 与 `dormantFacts`(无损冷库，Tick 按相关性召回 12 条) 已具备 `epistemicType(fact/belief/hypothesis/plan)`、`certainty`、`involvedEntities`、`holders`、`evidence`、`supersededById` 与分支隔离。 | `coldMilestones` 缺少认知类型、知情者与废止字段；更重要的是事实台账记录的是“发生了什么事件”，而非“事件对某个角色当下公开分寸/立场的收敛理解”，两者互补而非替代。 |
| **6** | **角色卡 / 世界书 / 正文历史 vs NDE 真实增量价值** | 角色卡提供静态人设底色，世界书提供背景设定，近轮正文提供眼前对话现场。 | NDE 的真实增量价值**不是复述人设或复述上一轮台词**，而是承接三类最易在长篇中漂移的信息：① **跨 10~30 轮沉淀的关系分寸与已确立公开边界**；② **多方局势下各角色基于已知公开事实形成的当前立场、依赖与顾虑**；③ **人物离场后的后台连贯与重入时的新旧状态衔接**。 |
| **7** | **两次 Brain 唤醒之间的陈旧、漂移与污染风险** | 两次 Brain 之间通常相隔 3~5 轮（Sync 负责逐轮场记）。若期间发生场景切换（`scene_shifted` → `staleOnstageDirection=true`）、玩家抽身（`withdrawing`）、进入温存/喘息（`climax_blank`/`decelerate`）或角色中途离场，旧切口与旧 A02 已有退隐保护。 | 现行 `nonSpoilerGuard` **完全缺乏漂移退隐**；且若未来把人物理解投影进 `@D0`，一旦缺乏“场景漂移自动暂隐 / 静默让戏退隐 / 玩家显式改道退让 / 同角色新旧 `supersede`”，就会把上一场面的旧戒心或旧议程硬拖进新场面。 |

---

## 三、最小架构路线比较与单一推荐方案

严格在**不新增常驻 LLM 调用、不新建独立人物引擎/Situation Engine/完整 Curator、不增加 Sync 生成负担**的前提下，按 12 项工程与叙事指标客观比较三条候选路线：

| 评估维度 | 路线 A：直接升级 `nonSpoilerGuard`（单体字符串） | **路线 B（推荐）：升级 A04 `relationNotes` 为带溯源/在场/废止生命周期的按需安全投影（双栏隔离 + 治理 `nonSpoilerGuard` 退隐）** | 路线 C：新增独立 `macro.characterUnderstanding[]` 最小结构 |
|---|---|---|---|
| **1. 理解质量** | 弱：单句难承载多人差异与公开依赖，易退化为笼统套话 | **高**：直接承接第④区已有深层推演，只提炼 0~3 条非显而易见的公开分寸/立场 | 高：结构表达力与路线 B 相当 |
| **2. 新鲜度** | 中：每次整段覆写，无楼层锚与逐角色过期判定 | **高**：每条带 `updatedFloor` + `evidence` + `supersede` + `staleOnstageDirection` 自动暂隐 | 高：与路线 B 相当 |
| **3. 泄密风险** | 中高：与场景风向混写，易出现“不要点破/尚不知晓”白熊泄漏 | **低**：第④区 0 字节留后台；投影条经 `stripNegativeSpoilerBans` + `sanitizeA02OnstageBoundary` + 独立反白熊/反菜单校验 | 低：与路线 B 相当 |
| **4. 人物覆盖面** | 差：单段难以清晰分账 3~5 名角色 | **优**：按角色数组（0~3 条活跃投影，最多存 12 条），天然兼容单人/双人/多人博弈 | 优：与路线 B 相当 |
| **5. 退场与重入** | 差：单段无法单独关掉已离场角色而保留在场角色 | **优**：显式 `presence(onstage/remote/offstage)` + `onstageMuted`，离场留后台、重入即恢复 | 优：与路线 B 相当 |
| **6. 局势切换适应性** | 差：现行 `firewall.ts` 漂移态仍强制输出 | **优**：复用 A02 门控范式——漂移/静默/玩家抽身/显式 OOC 指令时确定性退隐 | 优：与路线 B 相当 |
| **7. 长线稳定性** | 中：易反复遗忘早期权限边界 | **优**：修复 A04 只增不废缺口，支持 `active / dormant / superseded` 与 12 条封顶 + 3 盒复核阀 | 优：但需额外处理与旧 A04 并存的冲突 |
| **8. 回滚兼容性** | 优：`macro.arcWave` 原生在 `FloorCheckpoint` 内 | **优**：直接落在 `macro.relationNotes` 内，**100% 原生兼容 `saveFloorCheckpoint` / Swipe / `rollbackToFloor`** | 良：需同步扩充类型、迁移、清洗与存档导出 |
| **9. 对 Prose 注意力影响** | 差：常驻无退隐，易重演 R06-S2 画册抢戏 | **优**：低 Token（0~3 行，平淡可 0 字节），静默/降速 A/B 轨自动退隐，带“允许留在心里、不必主动提及”被动提示，并与 `nonSpoilerGuard` 去重避免重复 | 中：若与旧 `nonSpoilerGuard`/A04 并存易造成三处重复与注意力膨胀 |
| **10. 对 Brain 输出负担** | 最低：不增槽位 | **低**：仅替换现有 `- [权限与分寸]` 槽位（Prompt 净增约 ~180–220 tokens），非强制、无变化可写 0 条 | 中高：在 `关系与分寸`、A04 `权限与分寸` 之外再开第 3 个角色重叠槽位 |
| **11. 对 Sync 负担** | **0 新增** | **0 新增**：Sync 不撰写、不总结人物理解，仅复用现有 `scene_shifted` / `next_stage_mode` / `player_stance` 信号触发确定性暂隐 | **0 新增**（同路线 B） |
| **12. 未来移交 Curator 成本** | 高：非结构化整段文本难增量修补 | **极低**：按 `subject` 索引、带 `evidence` / `updatedFloor` / `status` / `presence`，未来 Curator 可直接读写同一数组零迁移 | 极低：与路线 B 相当 |

### 结论：选定 **Route B（复用 A04 `relationNotes` 槽位）** 作为最小离线原型方向（含 `d249699` 审查后的边界收口）
- **不选路线 A**：单字符串无法解决多人分账、单角色离场暂隐、逐角色溯源与废止问题。
- **不选路线 C**：在现行 `MacroBoard` 已存在半接通的 A04 `relationNotes` 时另起第三套角色槽位，会造成 Brain 输出冗余与新旧通道打架；复用 A04 字段可原生继承 `FloorCheckpoint` / `rollbackToFloor`，并为未来 Curator 留出干净的结构化接口。
- **经 `d249699` 独立审查修正后的关键设计原则（撤回此前过宽表述）**：
  1. **不以整段删除冒充语义去重**：无法靠脆弱文本切分证明若干条实验条目已覆盖原 `⚖️【关系与分寸】` 中的全部角色，故默认采用**可审计共存（`coexist_auditable`）**，仅提供显式标注的消融对照开关（`ablation_suppress_guard`），绝不因暂隐单条而导致原行反复闪现。
  2. **分层退隐而非整场一刀切**：按条目语义类型区分 `relationship_boundary`（持久关系分寸）、`situational_stance`（当下姿态）与 `agenda_or_goal`（临时场景议程）；静默/降速态下仅退隐临时议程/姿态，保留确认在场的持久关系边界。
  3. **不以数组前 3 条截断冒充相关性排序**：工程防失控上限与叙事简洁参考线（3 条）分离；超过 3 条时给出简洁告警而不静默丢弃第 4 位角色。

---

## 四、最小离线原型实现与 `d249699` 独立审查 5 项可信度修正

纯 Eval 侧离线原型（零改动 `nde-v5/*`、`NDE-V5.3.3.json`、`REF/*` 与宪法）：
- **核心模块**：`eval/character-understanding-proto.ts`
- **本地 API**：`server.ts` `/api/eval/cu-proto/*`
- **工作台面板**：`src/components/eval/EvalCharacterUnderstandingLab.tsx`

### 4.1 针对 `d249699` 独立审查复现的 5 项实验可信度缺陷逐项修复
1. **修复实验 Prompt 槽位替换失效与静默 fallback**：
   - 将 `PROD_A04_MARKER` 修正为与生产 `nde-v5/prompts.ts:391` 逐字一致的 `- [权限与分寸] 角色名：一句可观测的当前行为边界或已开放权限（禁用数值好感打分）`。
   - **取消静默 fallback**：当唯一槽位缺失或重复时明确报错中止，严禁静默追加并标为通过；对 `init` 与 `tick` 分别断言最终派发 System Prompt 中残留 `[权限与分寸] = 0` 且仅保留单一实验契约。
   - 明确区分 4 类输出格式：`new_cu_format`（真实新格式产出）、`legacy_a04_compat`（旧 A04 兼容只读解析，绝不冒充新格式）、`valid_empty`（合法零条）、`format_malformed`（畸形标签解析失败）。
2. **修复 R04 历史回放的 F102 未来污染并建立全量时间线审计**：
   - 废弃此前克隆 `BRAIN-07 (F102)` 仅改楼层号的做法，改为直接复用 `eval/phase2-exp0.ts` 的 `buildCrossSceneSyncR2PairFixtures()` 还原 `EXP2-P1A` 真实 `F100` `stateBeforeTick` 与 `ctxAfterT2`，并逐字节比对 `REF/R04/phase2-exp2-brain-P2E2_20261219210455_6e9b.json` 的 `userPrompt`（实测 `4431/4431` 字节 100% 一致，零 F102 未来污染）与 `systemPrompt`（因现行冻结 V5.3.4 `prompts.ts` 较 R04 归档期多了 14 字节标签剥离说明，程序如实标注为 `exact_r04_f100_input_current_sys`，绝不强行宣称 System Prompt 字节相同）。
   - 新增 `auditFutureFloorContamination` 全量扫描全部 `state` 数组（`micro.recentFacts`/`macro.dormantFacts`/`coldMilestones`/`relationNotes`/`hardLedgers`/`sparks`/`checkpoints`/`funnel`）、`ctx` 及编译后完整 `systemPrompt`/`userPrompt`，严禁出现任何 `> baseFloor` 的楼层引用。
3. **修复旧 A04 / 未知在场 / 远程非在联 / 缺失与未来依据被误升格为已核验 `[在场]`**：
   - 扩展 `CuPresence = "onstage" | "remote" | "offstage" | "unknown"`；未知/模糊在场文本（如 `"不确定"`、空串）一律解析为 `"unknown"`，严禁默认 `"onstage"` 并禁止投影。
   - 历史原生 A04 备注（`legacy_a04_relation_note`）保留原内容供审计，但一律标为 `presence="unknown"`、`evidenceStatus="unverified_legacy"`、`trustTier="legacy_unverified"`，**禁止自动升格为已核验 `[在场]` 投影**（R04 留守酒店的许岚不再被误投为 `[在场]`）。
   - 区分普通 `远程`（`remoteChannelLive=false`，默认不自动投影）与显式确认实时通话/连线的 `远程在联`（`remoteChannelLive=true`）。
   - 依据缺少历史楼层号（`missing`）或引用未来楼层（如 F100 出现 `F999` → `future_floor_invalid`）一律拒绝核验与投影；在审计结果显式标注「禁词未命中不代表内容可公开；存在历史楼层依据文本不代表事实真伪已完成全量核验」，且不扩充剧情专用关键词表。
4. **修复 `nonSpoilerGuard` 整段删除与暂隐后闪现不一致**：
   - 默认 `nonSpoilerGuardPolicy = "coexist_auditable"`，完整保留原 `⚖️【关系与分寸】` 与实验块并置，消除局部覆盖误删他角分寸与手动暂隐时原行反复闪现的问题；仅提供显式标明的 `ablation_suppress_guard` 消融开关。
   - 同角色按 `(subject, entryKind)` 独立演进，在 `climax_blank` / `decelerate_a/b` 下保留已核验在场的持久关系边界，仅退隐临时议程与场内姿态。
5. **取消数组前 3 条截断并明确区分自然输入真实自动传导 vs 给定模拟状态门控**：
   - 取消硬编码 `>= 3` 按数组顺序截断（4 位合格角色甲/乙/丙/丁不再误丢末位角色丁），改为工程安全上限（8 条）+ 超 3 条简洁提醒（不冒充相关性排序）。
   - 每个分支对比对象显式输出 `inputConductionScope`，严格区分：
     - **(A) 原始自然输入真实自动传导**：仅通过现行生产检测器 `detectExplicitDirectorNote` / `detectHighConfidenceStrongAction` 捕获显式括号指令（如 `（OOC：...）`、`[直接推进]`）；对普通自然语言（如「我现在只问丁」「我转身离开」）**明确不做**关键词意图猜测或点名路由。
     - **(B) 给定外部模拟状态的条件门控**：`staleOnstageDirection`、`stageModeOverride`、`playerWithdrawing`、`mutedSubjects` 仅验证“已结算状态给定后的确定性门控逻辑”，不代表系统能自动从自然语言文本识别这些状态。

### 4.2 基于 R04 精确 F100 输入态的 0 调用回放诚实结论
对 `R04-EXP2-P1A`（`exact_r04_f100_input_current_sys`，`userPrompt` 4431/4431 字节逐字吻合 `REF/R04`，0 处 `> F100` 污染）执行 0 调用回放可见：
1. 生产 Brain 在第④区确实自然推理了 5 位角色并标注私有底牌/盲区；但该存档中 A04 输出属于旧格式 `legacy_a04_compat`（`presence=unknown`，`legacy_unverified`），因此在严格规则下**不会被自动投影进实验 `@D0`**（避免了此前将留守酒店的许岚误标为 `[在场]` 的假阳性）。
2. `BRAIN-02` 与 `BRAIN-03` 离线回放属于 `reconstructed_experiment`（协议结构、门控、分层让戏与原生 `FloorCheckpoint` 回滚联调），**绝不作为真实 Brain 模型遵从新格式或提升正文文学质量的实证**。

### 4.3 针对 `4be6c42` 独立审查复现的 6 项原型缺陷逐项修复
在 `4be6c42` 独立复核中发现的 6 项原型代码缺陷已全部在 `eval/character-understanding-proto.ts` 中定点修复并补齐自动化回归测试（仍严格冻结 `nde-v5/*`）：
1. **统一 `[角色理解退场]` 契约、解析与生命周期语义**：
   - 将实验 Prompt 契约与解析器统一为 3 段格式 `- [角色理解退场] 角色名｜人物离场或边界或立场或议程｜简短客观原因`（移除 `0~3 条` 等机械数字限制）；
   - `人物离场` 仅将该角色活跃条目转为后台 `offstage + onstageMuted=true`，保留长期 `relationship_boundary` 以便人物重入时恢复；`边界`/`立场`/`议程` 仅废止对应语义层；`全部` 显式废止全部活跃条目；兼容旧 2 段无范围写法（如 `[角色理解退场] 许岚｜原件已完成核对。`）时默认仅废止临时 `agenda_or_goal` / `situational_stance`，**绝不误删长期 `relationship_boundary`**。
2. **不新建第二套角色库的前提下统一同角色 `presence` 状态**：
   - 解析合并与 `@D0` 编译阶段以该角色最新活跃楼层的显式在场态为准：若某角色因最新议程更新为 `offstage`（离场），同角色早期旧 `onstage` 持久边界亦自动同步静音并保留在后台，防止出现“议程已离场、旧边界却继续投影在场”的分裂状态。
3. **修复 `merged.slice(-12)` FIFO 淘汰导致历史条目挤掉活跃长期条目**：
   - 改为 `boundProtoEntriesPreservingActive` 活跃优先保留策略：活跃条目独立保底（上限 `CU_MAX_ACTIVE_LEDGER_ENTRIES=24`），`superseded` 历史记录单独受限（上限 `CU_MAX_SUPERSEDED_HISTORY_ENTRIES=8`），复现连续更新 11 次以上议程后，早期长期签字边界 100% 保留不丢失。
4. **移除 `inferEntryKind` 中全部案例专用自由文本关键词补丁**：
   - 删除 `试探底价`/`空间占场`/`只陈述依据`/`拍板权` 等自由文本正则猜测；`inferEntryKind` 仅解析显式 5 段分类 token，缺失时返回 `"unknown"` 并在静默/降速场景下保守退让，彻底避免 `"她计划今晚争取拍板权"` 被误判为 `relationship_boundary`。
5. **未来楼层污染与契约异常在 HTTP 派发前硬拦截**：
   - `buildRouteBPromptComparison` 遇到未来楼层污染或槽位替换失败时直接返回 `ok: false`；`runCuProtoSingleLiveSimulation` 在任何网络准备与 HTTP 派发之前前置执行校验，命中污染即返回 `validation_failed` 且真实 HTTP 调用次数严格为 `0`（已通过 Mock `fetchImpl` 回归验证），同时保留 `falsePositiveAuditNote` 说明楼层扫描存在正文中数字编号误报可能。
6. **最终 `@D0` 整块安全审计覆盖完整可见文本（含 `subject` 角色名）并 fail-closed**：
   - 单条审计与最终整块审计均覆盖完整可见文本（含 `subject` 名称本身），一旦最终 `@D0` 命中剧透/白熊禁词，立即将 `downstreamUsable` 置为 `false`、`experimentalBlockBlockedByFinalSafety` 置为 `true` 并自动撤回实验人物理解块，确保不安全 `@D0` 绝不作为有效下游产物放行。

---

## 五、实验计划落地：优先实施 R07 `@D0` 投影风格可控实验（21 单元，本轮 0 真实调用）

经 `4be6c42` 独立审查及本阶段设计方向补充确认：继续暂缓原定 4 次真实 Brain 调用，按原定计划实施 **R07 `@D0` 投影风格对照 Prose 实验**，重点检验人物理解与信息传递的真实净收益（完整设计与 Brain 优先分工 / NDE 产品职责边界 / 五项内部评审依据见 `DOC/NDE_V5.3.4_D0信息传递原则与投影机制专题研究.md`，完整实跑前复核材料见 `DOC/NDE_V5.3.4_R07_D0投影风格实验离线复核材料.md`）：
- **范围收口**：不新增独立提问式实验矩阵（不以提问式 vs 陈述式通用胜率为 V5.3.4 核心问题），不新增常驻模型调用，不扩大实验工作台建设范围；适合提前完成的经历理解、因果提炼、关系变化与认知视角优先由 Brain 内部可控推演整理，`@D0` 原则上仅交付安全、动态、有实际价值的理解成果，绝不要求正文输出分析过程或与 SillyTavern 主预设争夺文风与行文权。
- **已完成工程、最终校准与离线自检（0 真实调用）**：5 场景（`R07_Q1`、`R07_Q2`、`R07_M`、`R07_T`、`R07_G`）共 21 单元已接入现有 `v534-prose-pilot` 体系并完成 `c5d4e34` 审查后最终材料校准（指纹 `ceb6c2ee39f7`），支持全量 21 单元与 4 个按场景分批预设包（`r07_q_pair_8` / `r07_m_4` / `r07_t_5` / `r07_g_4`），提供实跑前完整请求、`@D0` 原文、来源标记（`manual_controlled_construct`）与哈希预览，以及 R07 扩展匿名盲评包（`B1–B6` + `N1–N5` + N/A 标注）导出；同时 Route B 原型运行产物默认存储已隔离至 `getEvalLocalDir()/cu-proto-runs`（保留历史 `.nde-eval/cu-proto-runs` 兼容只读回退并已将 `.nde-eval/` 加入 `.gitignore`）。
- **阶段 B 触发条件**：待作者自行完成 R07 真实样本验证、独立盲评与揭盲后，结合结论决定是否微调 Route B 契约并收口 V5.3.4。

---

## 六、待作者与独立审查方决定的后续步骤

1. **R07 离线复核与真实样本验证**：先审阅 `DOC/NDE_V5.3.4_R07_D0投影风格实验离线复核材料.md` 并在工作台检查 21 份实际请求与 `@D0` 原文；确认无误后按场景分批或全量运行并导出匿名盲评包，完成真实样本验证与 V5.3.4 阶段收口。
2. **现行 `characterStance` 与投影风格的实证判断**：依据 R07 场景 `T`（`P0` vs `P0_no_stance`）与 `Q1/Q2/M/G`（`P0/P1/P2/P3`）的盲评实证结果，再决定后续生产 Prompt 与投影策略，不提前预设 `P2` 或 `P3` 胜出，也不将五项内部评审依据直接写入常驻生产 Prompt。
3. **Curator 边界与下一阶段主研究重心**：Curator 维持其低频异步历史治理原本定位；读取玩家最新输入后的正文前实时模型策展列为独立远期研究方向，不作为当前前置依赖。待 V5.3.4 收口后，主研究资源转向**玩家兴趣语义、持续局面与纵深重编**。
4. **生产冻结维持条件**：在 R07 实证与 V5.3.4 阶段收口获批准前，`nde-v5/*`、`NDE-V5.3.3.json`、`DOC/NDE_Prompt设计宪法.md` 与 `REF/*` 继续保持完全冻结。

