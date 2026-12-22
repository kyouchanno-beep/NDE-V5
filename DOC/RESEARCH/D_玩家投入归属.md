# D · 谁在推进哪件事（玩家投入归属修复与复核报告）

> **任务单**：`DOC/BUILD/D.md` / `DOC/BUILD/README.md`  
> **角色**：Build D（本轮生产代码独占改动，仅限 `nde-v5/funnel.ts`、`nde-v5/state.ts`、`nde-v5/prompts.ts` + 新增测试与本报告）  
> **证据分层约定**：下文严格区分 `[实玩观察]`、`[源码确认]`、`[离线复现]`、`[确定性修复]`、`[待真模型验证]`。

---

## 一、玩家最先感受到的变化

1. **同桌聊两件事时，后台不再把 NPC 自顾自推卡当成玩家已经“拍板入坑”**：
   当 NPC 正在推进筹备接单（A），而玩家把食物推回去、只追问父母为何离开（B）时：
   - 观察对象不再错写成“在便利店吧台或返家后”这种地点前提，而是准确锚定到具体事项本身（如“接单建档问卷与样片清单”或“商量建档、拍照和接单”）；
   - Sync（场记）现在能同时看见“本次究竟在观察哪一张具体切口卡、前序仅是正文起手尚未确认玩家投入”，并被要求直接对照 `【本轮玩家输入】` 区分“同场认真追问另一件事”与“真的投入这张卡”；
   - 若 Sync 判 `uninvolved`，未确认的候选 A 会立刻退回多向铺开（Spread），不击穿 Brain 冷静期；若证据不足判 `observing`，候选 A 停在观察位、既不累加投入轮次也不升级锁线；若 NPC 临走单方面定下方案并核销卡片而玩家仍只旁观（F7–F8），候选 A 会直接干净释放回 Spread，不会留下“僵尸候选”也不会误锁线。
2. **玩家换地点、换载体真的去谈 A，依然能顺滑收束**：
   即使原卡写着“便利店吧台递问卷”，玩家改成“去河边拍外景、口头谈分成”，只要确实围绕 A 展开互动，系统仍能准确识别为对 A 的真实投入，自然进入 Converged 纵深模式并把真实事项交给下一轮 Brain。
3. **不强行替玩家锁死 B，也允许 NPC 继续避重就轻**：
   NPC 仍有权回避伤心话题、继续惦记生计；玩家提一次父母去向只会自然留存在近期实绩中供下一轮承接，不会被系统自作主张扩成必须追完的“寻亲长线”。

---

## 二、工作区基线与改动清单

> **环境诚实说明**：当前沙箱工作区 `/app/applet` 不存在 `.git` 目录，因此未执行也未虚报 `git fetch` / `git pull` / `git commit`。以下以实际文件清单与 SHA-256 校验记录可辨认基线。

### 本轮改动与新增文件（严格遵守 `DOC/BUILD/D.md` 文件归属）

| 类型 | 路径 | 职责摘要 | SHA-256 |
| --- | --- | --- | --- |
| 修改（生产） | `nde-v5/funnel.ts` | 修正 `deriveFocusLabel` 地点/时间状语错位；收紧 `advanceFunnelOnSync` 对跨话题 `improv_seed`、被动 `observing`、单方核销与 Converged 冷盒计数器的确定性守卫；修复 `evaluateSparkEventRelevance` 同人物泛化误归；修正未确认候选的看板表述 | `ee438313c309322ad2eb81bc1f805291ff6e8f6f44cc56f26cc6e1fcb9a38f6` |
| 修改（生产） | `nde-v5/state.ts` | 在 `applySyncResult` 增加防御性兜底：当漏斗最终态不是 `converged` 时清除残留 `pendingConvergePierce` / `convergePierceReason` | `9155baae0e0cde139042a57498438f7cfe5930c1bfd47e563a58f678830c0e7e` |
| 修改（生产） | `nde-v5/prompts.ts` | 在 `buildSyncPrompt` 为 Candidate 绑定具体 `sourceSparkIds` 与未确认起手标记，要求先核对 `【本轮玩家输入】` 并显式区分同桌多话题；在 `fact_line` / `consumed_spark_ids` / `in_progress_spark_ids` 澄清人物单方决定与玩家同意的区分；严格守住 Spread L0 稀疏门控（0 字节泄漏 `player_stance`）；在 `buildBrainTickPrompt` 诚实标示未确认起手候选 | `181b54e17d5d4d0942eda904fc572304007d0f0f9ad818ffe86a1cbee32ec6b8` |
| 新增（测试） | `nde-v5/focus-attribution.test.ts` | 6 组离线回归（`D-1` ~ `D-6`），覆盖 F2–F8 复现、只改玩家动作对照、F7–F8 单方收尾与边界姿态、跨题材武侠驿站迁移、Swipe/回滚原子性、以及保留的同形边界反例 | `3560c293683224f2c3e8d157fac3ec576548e1bc3e1d2492373392c77bc8ffdf` |
| 新增（报告） | `DOC/RESEARCH/D_玩家投入归属.md` | 本报告 | — |

### 冻结发布包完整性核验（未做任何改动）

- `NDE-V5.3.3.json`：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`（原样未动）
- `NDE-V5.4.0-playtest1.json`：`b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`（原样未动）
- 未改动 `DOC/BUILD/*`、`AGENTS.md`、`DOC/NDE_顾问换会话交接.md`、Brain 创作策略、宿主预设或 `eval/*`。

---

## 三、完整离线复现与根因拆解（F2 → F8 → 下一次 Brain 输入）

### 3.1 `[实玩观察]` 脱敏事故主线

- **场景**：同一名 NPC（林晚）、同一张桌子，同时存在两件事：**A = 筹备接单/建档/拍照**，**B = 父母不告而别/家庭变故**。
- **F2**：Brain 开卷生成 `SP_2_2`，首句是地点条件（`在便利店吧台或返家后，……`），后文才是商量建档、拍照和接单。
- **F3–F4（Gemini 3.8 Flash 结算）**：玩家打趣还没签约（可能是轻度接球，保留该解释）并要求改去面馆；NPC 分出食物并主动递来接单资料（A）。Sync 报 `in_progress_spark_ids=["SP_2_2"]`、`consumed_spark_ids=[]`、`improv_seed=""`、`next_stage_mode="play_picks"`，省略 `player_stance`。
- **F5–F6（Gemini 3.8 Flash 结算）**：玩家把食物分回一半，只问父母还会不会回来（B）；NPC 简短回答后自行转回拍照（A）。Sync 的 `fact_line` 已区分双方动作，场记理由也提到“探问心防”，却仍报 `in_progress_spark_ids=["SP_2_2"]` + `player_stance="investing"`。
- **F7–F8（DeepSeek Flash 结算）**：玩家澄清在意父母走前没见面（B）；NPC 认真回应后，临走单方面定了拍摄办法（A）；Sync 核销拍照卡。
- **边界声明**：F4/F6 由 Gemini 3.8 Flash 结算，F8 才换 DeepSeek Flash，不能据此断言 DeepSeek 在同样条件下必然误判；原预设亦存在切口重复注入，不能把最终正文全部归因于漏斗。

### 3.2 `[源码确认]` + `[离线复现]` 修复前生产调用链到底发生了什么

按任务单第 2 步，从 Spread 经生产函数 `mergeBrainPayload` → `applySyncResult`（F4）→ `buildSyncPrompt`（F6）→ `applySyncResult`（F6）→ `evaluateBrainWakeup` → `buildBrainTickPrompt` 全链离线复现，发现**四层相互叠加但性质完全不同的断点**：

#### 断点 1：`[源码确认]` `[确定性修复]` 标签错位（`deriveFocusLabel`）

- **修复前**：`nde-v5/funnel.ts` 旧 `deriveFocusLabel` 直接执行 `first.onstage_spark.split(/[，。；！？、]/)[0]`。
  - 对 `"在便利店吧台或返家后，林晚顺手递出接单建档问卷与样片清单……"`，首段直接截出 `"在便利店吧台或返家后"`；
  - 对 `"便利店吧台或返家后，商量建档、拍照和接单。"`，更会把顿号并列也截碎。
- **级联后果**：这个错误的地点标签一路污染了：
  1. F4 `candidate.focus = "在便利店吧台或返家后"`；
  2. F6 `buildSyncPrompt` 里的 `【当前观察焦点（未收束）】`；
  3. F6 误晋级后的 `converged.focus` 与 `convergePierceReason`；
  4. 下一次 `buildBrainTickPrompt` 的 `⑦ 自然收束焦点（大披萨纵深模式）`。
- **修复后（`nde-v5/funnel.ts:624–688`）**：
  - 引入与题材无关的纯语法/结构前导状语识别（`FRAMING_CLAUSE_START_RE` + `FRAMING_TEMPORAL_COND_END_RE`），跳过纯地点/时间/条件前导分句，提取核心事件分句；
  - 对非前导动作句（如 `"玄骨把血玉蜘蛛放进石匣里，神色莫测"`）不做误跳；
  - `finalizeFocusClause` 保留 `<= 20` 字的紧凑顿号并列（`"商量建档、拍照和接单"`），仅对超长列举句（`> 20` 字，如 `r03-research` 用例）按首顿号截短。

#### 断点 2：`[源码确认]` `[待真模型验证]` 为什么已有“仅针对当前焦点”的要求，F6 Sync 仍会弄错？

检查修复前的 `nde-v5/prompts.ts`（`buildSyncPrompt`）：
1. **观察对象没有绑定具体卡片**：`syncConvergedHint` 只写 `正在观察玩家是否对「${candidate.focus}」产生持续兴趣`，既没有列出 `candidate.sourceSparkIds` 对应的具体切口卡 ID 与正文（如 `SP_2_2「在便利店吧台或返家后，林晚顺手递出接单建档问卷……」`），也没有告知模型前序只是“正文起手，尚未确认玩家本人投入”。叠加断点 1 的错误地点标签后，模型在 F6 看到的观察焦点实质上是“便利店吧台或返家后”+ F4 餐桌片段，与“玩家把半份面推回、盯着林晚认真追问心防”处于同一张桌子，极易把**玩家在同场对 B 的高强度投入**当成对当前观察对象的 `investing`！
2. **未强制把 `player_stance` 锚定到 `【本轮玩家输入】`**：`buildSyncPrompt` 虽在底部提供了 `【本轮玩家输入】`，但 `player_stance` 规则与 `syncConvergedHint` 均未要求先核对 `【本轮玩家输入】` 中玩家究竟在回应哪件事，也未正面拆解最容易混淆的三分法：**① NPC 自己在演/单方面拉回** vs **② 玩家在同场认真投入另一件事** vs **③ 玩家本人真正投入当前观察对象（含改换地点/载体）**。
3. **核销与进展口径未与“玩家同意/投入”显式脱钩**：在 F7–F8 中，NPC 临走单方面定下拍摄办法，Sync 为防止切口重推而核销卡片本是合理防重推操作，但旧规则未明确说明“核销只防重推、不等于玩家已同意或主动投入”，易把人物单方提议写成双方共识。

- **修复后（`nde-v5/prompts.ts:1715–1744, 1790–1794, 1849–1854, 1892–1896`）**：
  - `buildSyncPrompt` 在 Candidate 态直接解析 `candidate.sourceSparkIds`，展示 `绑定观察切口：${s.id}「...」` 与 `（前序仅正文起手，尚未确认玩家本人投入）`；
  - 保留原有 `【当前聚焦焦点】` / `【当前观察焦点（未收束）】` 标题前缀（兼容既有评测与旧档）；
  - 显式锚定 `【本轮玩家输入】` 与同桌多话题三分法；
  - **严格守住 Spread L0 稀疏门控**：所有 `player_stance` 字样严格包裹在 `if (needsPlayerStance)` 内，普通 Spread RP（无 Candidate/Converged/Directed/硬底账）仍然保持 0 字节 `player_stance` 污染（`D-1e` + `v533-directed-a02` 已验证）；
  - `buildBrainTickPrompt`（`nde-v5/prompts.ts:1370–1375`）与 `formatFunnelBoardSummary`（`nde-v5/funnel.ts:1883–1893`）对未确认起手的 Candidate 诚实表述为“正文已起手，尚未确认玩家本人投入”，不再暗示“已投入 1/2 轮”。

#### 断点 3：`[源码确认]` `[确定性修复]` TypeScript 状态机中 4 处真实确定性漏洞

即便抛开弱模型误标，纯 TypeScript 侧在本次调查中也查出 4 处确定性问题并已修复：

1. **跨话题 `improv_seed` 误确认 Candidate A（`nde-v5/funnel.ts:1060–1099, 1179–1199`）**：
   - 修复前：`hasStructuredSignal` 和 `unconfirmedSparkRepetition` 只检查 `Boolean(improvSeed)`，不检验该即兴种子是否与 Candidate A 语义重合。结果玩家在 F6 聊出 B（`improv_seed="父母不告而别且两周未留音讯"`）时，即使 `player_stance` 省略，也会触发 `hasStructuredSignal = true` 并绕过 `unconfirmedSparkRepetition`，把 Candidate A 误推进为 Converged A！
   - 修复后：增加 `improvMatchesCandidate = Boolean(improvSeed) && hasSemanticOverlap(cand.focus, cand.entities, improvSeed, factInvolved, cand.evidenceExcerpts, 3)`。跨话题 `improv_seed` 不再为无关的 Candidate A 背书或绕过未确认拦截（同时在 `holdFocusDuringBreather` 保留纯 `improv_seed` 非卡候选的既有行为，确保 `r04-exp1` 正向基线 `P2B` 100% 保留）。
2. **被动 `player_stance === "observing"` 泄漏计数、制造僵尸候选并破坏 Converged 冷盒退场（`nde-v5/funnel.ts:1001–1013, 1142–1174`）**：
   - 修复前：
     - 在 Candidate 中，若 `player_stance === "observing"` 且正文里 NPC 消费了绑定卡（如 F7–F8 单方面定方案并核销），`overlapsCandidate` 仍会继续递增 `engagedTurns` 甚至升级 `hasStructuredHook` / 晋级 Converged；即使不晋级，也会留下已核销卡片的僵尸 Candidate；
     - 在 Converged 中，`player_stance === "observing"` 仍会因 `matchedTurnProse` 把 `engagedInCurrentBox` 设为 `true` 并清零 `unengagedBoxes`，使 2 盒无痛放手安全阀失效。
   - 修复后：
     - Candidate 遇到 `observing` 绝不递增 `engagedTurns`、绝不升级 `hasStructuredHook`；若 `!cand.hasStructuredHook` 且绑定卡片已全部核销关闭（F7–F8 单方收尾），直接干净释放回 `spread`；
     - Converged 遇到 `observing`（与 `uninvolved` 一致）不再把 NPC 续演计作玩家本盒活跃，保护 2 盒无痛放手阀门。
3. **同人物不同话题污染 `inProgressSummary`（`nde-v5/funnel.ts:478–559`）**：
   - 修复前：`evaluateSparkEventRelevance` 中存在 `hasBothParticipants = matchedAllEntities.length >= 2`。在 1v1 角色卡（主角 + 唯一常驻 NPC）上，只要 `fact_involved` 是 `[陈默, 林晚]`，即使一条纯 B 实绩（`"陈默盯着林晚追问父母为什么连消息都没留就离开"`）与 A 卡毫无话题重合，也会因为两人都在场而被判 `relevant = true`，把纯 B 实绩写进 A 卡的 `inProgressSummary`！
   - 修复后：统计盒内跨卡高频主语（`allBoxPlot.length >= 2` 的共享首位锚点并入 `ubiquitous`），移除把“同桌两人共现”当作话题相关的 `hasBothParticipants`，保留 `hasTopicEvidence || hasExclusiveCounterparty || leadAnchorMatch`（既防止 1v1 同人物跨话题污染，又不破坏单卡非泛化专名归因如 `L0-10`）。
4. **状态落盘防御性清理（`nde-v5/state.ts:1938–1941`）**：
   - 当 `next.macro.funnel.mode !== "converged"` 时清除任何残留的 `pendingConvergePierce` / `convergePierceReason`，保证未收束态绝不意外触发冷却击穿。

#### 断点 4：`[离线复现]` 精确信息丢失边界与“为什么不直接扩生产 JSON”

按任务单第 3、4 步，明确给出 **TypeScript 侧信息完全同形（isomorphic）的精确边界**（已在 `nde-v5/focus-attribution.test.ts` 的 `D-6` 中固化为可复现测试）：

| 字段（进入 `advanceFunnelOnSync` 的结构化信号） | 意图 X（弱 Sync 误标：玩家只问 B，NPC 推 A） | 意图 Y（真实投入 A：玩家改河边外景并谈分成） |
| --- | --- | --- |
| `consumed_spark_ids` | `[]` | `[]` |
| `in_progress_spark_ids` | `[spA]` | `[spA]` |
| `improv_seed` | `""` | `""` |
| `next_stage_mode` | `"play_picks"` | `"play_picks"` |
| `d0_pick_ids` | `[spA]` | `[spA]` |
| `fact_involved` | `["陈默", "林晚"]` | `["陈默", "林晚"]` |
| `player_stance` | **`"investing"`（误标）** | **`"investing"`（准确）** |

- **信息在哪里丢失**：`SyncCheckResult` 当前只有一个标量 `player_stance`（无按卡片/按事件分拆的 `actor` 字段），且 TypeScript 坚持不在自由文本 `fact_line` 上做脆弱的开放自然语言词表/真假裁定（这是此前微痕专项已验证过的红线）。一旦上游 Sync 模型无视绑定观察对象、把同场对 B 的投入误标成 `player_stance: "investing"`，意图 X 与意图 Y 到达 TypeScript 时**在所有结构化字段上 100% 同形**。
- **为何本轮不扩大生产 JSON、不加词表、不机械加轮**：
  1. 修复前 Sync Prompt 甚至没把具体切口卡和“尚未确认玩家投入”喂给模型，且焦点标签是错的（地点前提）；尚未验证“修好焦点标签 + 绑定具体切口 + 锚定本轮玩家输入”后真模型的真实准确率，此时盲目扩大生产 JSON 会增加 Flash 模型的字段负担与解析风险；
  2. 机械要求 3 轮才能收束会拖慢玩家真正想玩的线，违背“大披萨”及时响应原则；
  3. 强制切到 B 会把“玩家随口问一次父母”强锁成寻亲长线，违背 `README.md` “别把一次询问扩成一条必须追完的主线”。
- **如果真模型复测后仍有残余误判，下一轮最小隔离协议演进方向（本轮未合入生产 JSON）**：
  - 仅在 `needsPlayerStance` 激活时，在隔离分支验证将标量 `player_stance` 附带一个极轻量的可选归因校验（例如仅在 Candidate 态要求 Sync 写明 `stance_target_confirmed: boolean` 或 `player_action_on_focus: "none" | "passive" | "active"`），旧档与缺省值向后兼容退回当前 `observing` 保守路径。

---

### 3.3 `[离线复现]` 修复前后对照（一路追踪到下一次 `buildBrainTickPrompt` 输入）

在同一脱敏 F2→F4→F6 序列上对比：

| 观测点 | 修复前（F4/F6 复现基线） | 修复后：同场只问 B，Sync 判 `uninvolved`（`D-2a-i`） | 修复后：同场只问 B，证据不足判 `observing`（`D-2a-ii`） | 修复后：同场改去河边拍外景谈分成（`D-2b`） |
| --- | --- | --- | --- | --- |
| F4 Candidate `focus` | `"在便利店吧台或返家后"`（错位） | `"林晚顺手递出接单建档问卷与样片清单"` | `"林晚顺手递出接单建档问卷与样片清单"` | `"林晚顺手递出接单建档问卷与样片清单"` |
| F4 Candidate 看板表述 | `"已投入 1/2 轮"` | `"正文已起手，待确认玩家是否投入，转移即自然散开不锁线"` | 同左 | 同左 |
| F6 `buildSyncPrompt` 观察对象 | 仅旧地点标签，无绑定切口 ID | 明确列出 `绑定观察切口：SP_2_1「...」` + `尚未确认玩家本人投入` + 核对 `【本轮玩家输入】` + 同桌多话题辨析 | 同左 | 同左 |
| F6 漏斗状态 | `converged`（误晋级，关联 F4、F6） | `spread`（干净散开，不锁 A） | `candidate`（`engagedTurns=1`, `hasStructuredHook=false`，保持观察） | `converged`（`focus` 为真实事项 A） |
| `pendingConvergePierce` / 唤醒 | `true`（击穿 5 轮冷却立即唤 Brain） | `false` / `shouldWake=false` | `false` / `shouldWake=false` | `true` / `shouldWake=true`（`自然收束`） |
| 下次 `buildBrainTickPrompt` 看到的重点 | `⑦ 自然收束焦点（大披萨纵深模式）：当前聚焦「在便利店吧台或返家后」` + 挂载 `A09_CONVERGE_DEPTH` | 无“自然收束焦点”，不挂 `A09`；`近期实绩` 完整保留 `"父母是否还会回来"` 供自由承接 | `⑦ 当前观察焦点（尚未收束）：…（正文已起手，尚未确认玩家本人投入）`；无 `A09`；保留多向铺开 | `⑦ 自然收束焦点（大披萨纵深模式）：当前聚焦「林晚顺手递出接单建档问卷与样片清单」` + 挂载 `A09_CONVERGE_DEPTH` |

---

## 四、边界场景判断能力清单

| 玩家行为场景 | 系统如何归属与流转 | 能判断到什么程度（诚实边界） | 对应离线验证 |
| --- | --- | --- | --- |
| **同场 NPC 催 A，玩家只追问 B** | `uninvolved` → Candidate A 退回 Spread；`observing` → 保持 Candidate 不加轮；即便附带 B 的 `improv_seed` 也不为 A 背书，纯 B `fact_line` 不污染 A 卡 `inProgressSummary` | TS 侧对 `uninvolved`/`observing`/跨话题 `improv_seed`/同人物实绩污染为**确定性保证**；上游 Sync 是否准确给出 `uninvolved`/`observing` 需真模型验证 | `D-2a-i` ~ `D-2a-iv` |
| **同场玩家主动谈 A（换地点 + 换载体）** | 玩家改去河边拍外景、口头谈分成 → Sync 识别对观察对象 A 投入（`investing`）→ 顺滑进入 Converged 并以真实事项 A 唤醒 Brain | 支持脱离原地点与原载体仍认出同一事项；前提是 Sync 正确将 `investing` 归属到绑定切口 A | `D-2b` |
| **借 A 试探 B（例如嘴上接一句问卷实则在套父母消息）** | 规则要求在证据不足或借此探问别事时填 `observing`（不给 A 记足投入，也不提前强行判退） | 属于自然语言意图灰区：系统允许停在 `observing` 保留观察，不靠硬编码判断潜台词；真实灰区命中率需真模型采样观察 | `D-2a-ii` + Prompt 规则 |
| **只想尽快办完（工具性顺手应付 A）** | 未表现出持续深挖意愿时填 `observing` 或单轮核销结束；若玩家真的走完交易节点并随后转移话题，不锁线 | 若玩家主动提要求改方案推进 A，当前机制会视作当拍参与；后续若在 Converged 里转去别处，有安全退路与 2 盒冷盒放手兜底 | `D-3a`、`D-3d` |
| **沉默旁观（NPC 单方面继续演/定方案）** | Candidate 中 `observing` 不加轮、不升 `hasStructuredHook`；NPC 单方核销绑定卡则释放回 Spread；Converged 中 `observing` 不重置 `unengagedBoxes` | 确定性保护已落地；仍依赖 Sync 诚实填 `observing` 而非误填 `investing` | `D-3a`、`D-3d` |
| **明确拒绝 / 搁置 A** | `withdrawing` 立刻解散 Candidate 回 Spread，`pendingConvergePierce = false` | 确定性立即释放，零冷却击穿 | `D-3b` |
| **单次询问 B（父母去向）** | 从 Spread 仅在本地进入 1 轮 Candidate 观察，不唤醒 Brain；下一轮玩家吃饭拆包裹转移话题即静默散回 Spread | 确定性保证“一次询问不自动授权开启寻亲长线” | `D-3c` |
| **跨题材迁移（武侠/悬疑雨夜驿站）** | `待更夫打完二更后，老掌柜从柜底摸出半枚带血铜牌推到桌边，商议押镖暗账与交接路线` → 自动跳过时间状语提取 `带血铜牌` 核心事项；问师姐（B）不误收束押镖（A）；改破庙口头谈抽成（A）正常收束 | 零领域词表耦合，纯结构语法 + 状态机机制可跨现代日常/武侠悬疑复用 | `D-4` |
| **重抽（Swipe）与回滚（Rollback）** | F4 存档 → F6 Swipe 0 收束 → 回滚 F4 恢复未确认 Candidate → F6 Swipe 1 改问 B 退回 Spread | 确定性原子恢复，无残留 `pendingConvergePierce` | `D-5` |

---

## 五、明确保留的无法保证反例（`D-6`）

- **反例内容**：假设在真实对局 F6，玩家依然只问“爸妈还会不会回来”（意图 X），但上游某弱 Sync 模型在看到绑定切口 `SP_2_1` 和 `【本轮玩家输入】` 后，依然把玩家对父母话题的高情绪投入误填成了 `in_progress_spark_ids: ["SP_2_1"]` + `player_stance: "investing"`。
- **实际结果（已由 `D-6` 断言验证）**：
  - `weakMisattributedSync`（意图 X）与 `genuineASync`（意图 Y：玩家改去河边拍外景谈分成）到达 `advanceFunnelOnSync` 时的全部结构化字段完全一致；
  - 本修复**有意拒绝**在 TypeScript 里用自然语言关键词黑名单去强行推翻 `player_stance: "investing"`；因此在此弱模型违规前提下，系统仍会晋级 Converged 并触发一次唤醒。
- **为什么保留此反例**：它清晰划出了**确定性代码修复**与**模型语义遵从**的边界，避免用测试里的“假 Sync 填对立场”制造“问题已 100% 彻底杜绝”的假象。

---

## 六、可复现验证命令与实际结果

所有命令均在仓库根目录 `/app/applet` 执行（0 HTTP、0 真实模型请求）：

```sh
# 1. 本次新增专项回归 + 相关历史回归（37/37 全部通过）
node_modules/.bin/tsx --test --test-concurrency=1 \
  nde-v5/focus-attribution.test.ts \
  eval/eval.test.ts \
  eval/r03-research.test.ts \
  eval/r04-exp1-study.test.ts \
  eval/r04-exp2-regression.test.ts \
  src/utils/evalBrowserEngine.test.ts

# 2. 全量离线回归套件
node_modules/.bin/tsx --test --test-concurrency=1 \
  nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts

# 3. 类型检查与生产构建
npm run lint
npm run build
```

### 实际执行结果汇总

| 检查项 | 结果 | 说明 |
| --- | --- | --- |
| `nde-v5/focus-attribution.test.ts` | **6 / 6 通过** | `D-1` ~ `D-6` 全部通过 |
| 全部 `nde-v5/*.test.ts` + `curator/*.test.ts` + `src/utils/*.test.ts` + 其余 `eval/*.test.ts` | **417 / 418 通过** | 所有与 NDE 核心引擎、漏斗、微痕、A02、圆桌、R03/R04 评测相关的用例 100% 通过 |
| 唯一失败项：`eval/workbench-launcher.test.ts:749` | **1 项既有环境无关失败** | 容器本地遗留 `.eval` 记录 `CUP_20261220141242_6k6i` 混入 ZIP 迁移测试预期列表 `['CU_B', 'CU_A']`，与 `nde-v5/*` 改动完全无关 |
| `npm run lint`（`tsc --noEmit`） | **通过（0 错误）** | 严格类型检查通过 |
| `npm run build`（Vite 构建） | **通过** | 生产构建成功 |

---

## 七、尚未解决与 `[待真模型验证]` 清单

1. **真实 Flash 模型对绑定目标 `player_stance` 的遵从率（`[待真模型验证]`）**：
   - 离线验证证明了 `buildSyncPrompt` 已准确送出绑定切口、未确认标记、`【本轮玩家输入】` 核验要求与同桌多话题三分法，但 **Gemini 3.8 Flash** 与 **DeepSeek Flash** 在真实 F4/F6/F8 连续酒馆对话中是否会稳定输出 `uninvolved` / `observing`（而不是继续误填 `investing`），必须由顾问/作者在真实对局或离线单轮真模型采样中实测确认。
2. **宿主预设切口重复注入干扰（不在 Build D 范围）**：
   - 实玩中观察到原预设曾出现切口重复注入，可能导致即使漏斗未锁线、正文仍反复提及旧方案。需在真机复核时与漏斗行为区分归因。
3. **如真模型复测仍复现 `D-6` 误标时的后续预案**：
   - 若真模型在修正后的 `buildSyncPrompt` 下对“同桌 NPC 推 A / 玩家问 B”仍有明显误判，再启动下一轮独立小试验：在隔离分支测试给 Candidate 态增加极轻量的单字段结构化核验（而非词表拦截），并与本轮版本做真模型对照。
