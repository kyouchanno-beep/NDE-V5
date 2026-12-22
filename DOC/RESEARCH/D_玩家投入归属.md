# D · 谁在推进哪件事（玩家投入归属修复、返工修正与复核报告）

> **任务单**：`DOC/BUILD/D.md`（返工版：*NPC 把事办完了，玩家答应了吗？*）/ `DOC/BUILD/README.md`  
> **角色**：Build D（生产代码改动严格限定于 `nde-v5/funnel.ts`、`nde-v5/state.ts`、`nde-v5/prompts.ts` + `nde-v5/focus-attribution.test.ts` 与本报告）  
> **证据分层约定**：下文严格区分 `[实玩观察]`、`[源码确认]`、`[离线复现]`、`[确定性修复]`、`[待真模型验证]`。  
> **版本演进说明**：本文保留首轮复现脉络，并在各节明确标出**返工版修正**（移除焦点词表 + 修复未确认核销误算投入），不覆盖历史发现、不模糊首轮与返工差异。

---

## 一、玩家最先感受到的变化

1. **NPC 单方面把事办完、把卡核销，后台不再擅自当成“玩家已经答应入坑”**：
   - 当同桌吃饭时 NPC 一边应承一边顺手把接单拍摄方案定下（或临走拍板），Sync 为了不重复推送旧切口而将卡片标记 `consumed_spark_ids=[spA]` 并记账 `fact_line`——即便 Sync 在该轮漏传 `player_stance` 或输出了非法字符串（如 `"engaging"` 等，经清洗后立场缺失），**卡片照常退场、事实照常留档，但后台绝不再凭这次核销给玩家补记投入、升级为 `converged`、击穿 Brain 冷静期、向 Brain 宣称“玩家持续投入”，也不再误挂 `A09_CONVERGE_DEPTH`**。
   - 无论当前处于减速换气（`decelerate`）还是常规节奏（`play_picks`），也无论此前是 Candidate 起手还是从 Spread 起步单方核销，都不会凭一次无立场核销提前锁线或为下一轮预存错误投入依据。
2. **焦点名称不再靠猜词表截句，也不再把地点前提当成事项本身**：
   - 彻底移除首轮引入的前导状语词表以及焦点路径上的既有场景/时间词表；既不再把顾问反例「借款人终于答应提前还款，林晚却迟迟不肯收钱」因句首“借”字误跳过还款承诺，也不再退回首逗号截断把「在便利店吧台或返家后」当成观察焦点。
   - 有可信 `focusTag` / `sourceId` 时优先沿用；没有可靠短标签时，直接保留足以辨认事项的完整原卡上下文（配合 `sourceSparkIds` 与绑定原文），同时明确**标签文本、共享地点、动作词或同桌人物共现绝不构成玩家投入证明**。
3. **不误伤真正想玩的正例，也不强行替玩家锁死 B**：
   - 玩家换地点、换载体主动去谈 A（如去河边拍外景并谈分成），只要 Sync 确认 `player_stance="investing"`，依然顺滑收束进 Converged 并把真实事项交给 Brain；
   - 玩家前序已确认过真实投入（`hasStructuredHook=true`）的候选，不会因后续某轮 Sync 漏传一个 `player_stance` 就把既有投入证据一笔抹掉；
   - 缺失 `player_stance` 不会被一刀切当成拒绝（`withdrawing`），不会吞掉整轮，也不会屏蔽冷却到期等其他正当 Brain 唤醒；
   - 玩家随口追问一次父母去向（B），只留在近期实绩里自然承接，不会被系统强行扩成必须追完的“寻亲长线”。

---

## 二、工作区基线与改动清单

> **环境诚实说明**：当前沙箱工作区 `/app/applet` 不存在 `.git` 目录，因此未执行也未虚报 `git fetch` / `git pull` / `git commit`。以下以实际文件清单与 SHA-256 校验记录可辨认基线。

### 本轮改动与新增文件（严格遵守 `DOC/BUILD/D.md` 文件归属）

| 类型 | 路径 | 返工版职责摘要 | SHA-256 |
| --- | --- | --- | --- |
| 修改（生产） | `nde-v5/funnel.ts` | ① 彻底删除首轮焦点词表（`FRAMING_CLAUSE_START_RE`、`FRAMING_TEMPORAL_COND_END_RE`、`isFramingLeadClause`、`finalizeFocusClause`、`extractCoreEventClause`）及既有场景/时间词表（`GENERIC_SCAFFOLD_LEAD_RE`、`extractLeadingAnchor`）；② 用无词表结构化逻辑 `compactFocusContext(72)` + `extractCrossFieldSubjectAnchor` 替代；③ 修复 `advanceFunnelOnSync` 中 Candidate 态、Candidate 交接与 Spread 态对 `matchedConsumedSparks` / `attributedConsumedPlotSparks` 的投入归属判定，令核销成立与投入确认彻底脱钩，并保护已有 `hasStructuredHook=true` 不被单次缺字段抹掉 | `98e36d62c63c251dba09ab305a105860e507c217f99bb15567c8e2865391ab57` |
| 修改（生产） | `nde-v5/state.ts` | 保留首轮防御性兜底：当漏斗最终态不是 `converged` 时清除残留 `pendingConvergePierce` / `convergePierceReason`（返工无额外变更） | `9155baae0e0cde139042a57498438f7cfe5930c1bfd47e563a58f678830c0e7e` |
| 修改（生产） | `nde-v5/prompts.ts` | 保留首轮观察卡绑定、玩家原话核验、同桌多话题区分与 Spread L0 零泄漏门控；新增区分“绑定切口已核销但尚未确认玩家投入”（`（已核销）` + `前序切口已核销，尚未确认玩家本人投入`）与“正文已起手尚未确认玩家投入”，确保下一次 `buildBrainTickPrompt` 与 `buildSyncPrompt` 均诚实反映不确定状态 | `17eae1380676fb830f8ad2a43057298b8d80860ce0b8d5cdc16a58ed66f643e7` |
| 修改（测试） | `nde-v5/focus-attribution.test.ts` | 重写并扩展 6 组离线回归（`D-1` ~ `D-6`）：覆盖无词表焦点上下文（含顾问反例「借款人终于答应提前还款，林晚却迟迟不肯收钱」与条件开头样本）、共享地点/人物非证明检查、完整 `validateAndSanitizeSyncResult -> applySyncResult -> evaluateBrainWakeup -> buildBrainTickPrompt` 矩阵（`observing`/`uninvolved`/省略/非法值 × `decelerate`/`play_picks` + Spread 单方核销 + 已有投入保留 + 不屏蔽正当唤醒）、跨题材武侠驿站、旧档/Swipe/回滚，以及保留的 `D-6` 同形反例 | `bdd1a3ff5d1dda77e42aa4c33a7add88117b662457c934f9beb54975d6d9e9f3` |
| 更新（报告） | `DOC/RESEARCH/D_玩家投入归属.md` | 本报告 | — |

### 冻结发布包与越界文件核验（严格未动）

- `NDE-V5.3.3.json`：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`（原样未动）
- `NDE-V5.4.0-playtest1.json`：`b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`（原样未动）
- 未改动 `eval/*`、`nde-v5/v54-phase3-replay.test.ts`、`DOC/BUILD/*`、`AGENTS.md`、`DOC/NDE_顾问换会话交接.md`、Brain 创作策略或宿主预设；未新增任何 Sync JSON 字段、LLM 调用、用户开关、固定轮数或卡数。

---

## 三、返工核心交付一：移除了什么，依据还剩什么？

### 3.1 移除了什么（零词表审计结论）

1. **移除首轮引入的全部焦点分句词表与启发式截句函数（`nde-v5/funnel.ts`）**：
   - 删除 `FRAMING_CLAUSE_START_RE`（曾因句首 `"借"` 字误跳过顾问反例「借款人终于答应提前还款，林晚却迟迟不肯收钱」）；
   - 删除 `FRAMING_TEMPORAL_COND_END_RE`、`isFramingLeadClause`、`finalizeFocusClause`、`extractCoreEventClause`；
   - 不做任何前后缀、单字表、分散条件、同义替换或 Prompt 动作清单的变相替代。
2. **一并清除焦点归属路径上的既有场景/时间词表（`nde-v5/funnel.ts`）**：
   - 复查原代码发现 `extractLeadingAnchor` 中存在既有场景/时间词表 `GENERIC_SCAFFOLD_LEAD_RE`（`这里|那里|此时|此刻|随后|忽然|突然|片刻|一旁|殿内|屋内`）；
   - 已整块删除 `GENERIC_SCAFFOLD_LEAD_RE` 与 `extractLeadingAnchor`，替换为完全无词表的跨字段结构一致提取 `extractCrossFieldSubjectAnchor(spark)`：仅当 `spark.characterStance` 句首 2 字中文主体同时出现在 `spark.onstage_spark` 中时，才将其作为结构锚点（无任何领域/场景/时间/动作词表，且保持 `eval/eval.test.ts` 中 `L0-10` 等既有归因不变）。
3. **复核 `nde-v5/funnel.ts` 其余仅存正则**：
   - `hasSharedContiguousTopic`（行 165–168）与 `normalizeTopicFragments`（行 342–349）仅含通用标点、空白、人称代词与结构助词分词，只作为次级主题重叠辅助，**永远不能单独构成玩家投入证明**；
   - 全文件 `nde-v5/funnel.ts` 焦点路径与 `nde-v5/prompts.ts` 变更段均已确认 **0 个领域/场景/时间/动作词表**。

### 3.2 依据还剩什么（三层严格分离）

| 层级 | 唯一合法依据 | 明确禁止充当的角色 |
| --- | --- | --- |
| **① 卡片身份（来源定位）** | `candidate.sourceSparkIds`（及 `sp.id`） | 仅定位“哪张切口卡被观察或被核销”，绝不等于玩家本人同意或投入 |
| **② 给模型看的观察对象** | 优先级：`sp.focusTag`（结构化显式标签）→ `sp.sourceId` → `compactFocusContext(first.onstage_spark, 72)`（去除括号注记并在超 72 字时仅按结构标点收尾，完整保留可辨认事项上下文，适配 `sanitizeFunnelState` 80 字上限）→ `compactFocusContext(improvSeed, 72)` → `compactFocusContext(factLine, 72)`；并在 `buildSyncPrompt` 同时附上绑定切口原文与 `【本轮玩家输入】`；在 `buildBrainTickPrompt` 与看板明确标出“前序切口已核销，尚未确认玩家本人投入 / 正文已起手，尚未确认玩家本人投入” | 标签截片、共享地点、动作词或同桌共现人物**绝不作为玩家投入证据**；无可靠短标签时宁可保留完整可辨认上下文与“待确认”标记，也不靠猜词截句 |
| **③ 玩家本人投入的证据** | 仅允许三类结构化依据确认投入：① Sync 显式给出 `player_stance === "investing"` 且与本候选重合；② 本轮出现与本候选主题重合的新 `improv_seed`（`improvMatchesCandidate`）；③ 前序已确认过的有效投入（`cand.hasStructuredHook === true`）。 | 单方 `consumed_spark_ids`、`in_progress_spark_ids`、跨话题 `improv_seed`、缺省/非法 `player_stance`、共享地点或同人物共现，**一律不能确认投入、不能累加有效投入轮次、不能晋级 Converged、不能击穿冷却** |

### 3.3 焦点上下文对照（条件开头 vs 实质行动开头）

| 样本卡片 `onstage_spark` | 退回首逗号旧逻辑 | 首轮词表版 | 返工无词表版（`deriveFocusLabel`） |
| --- | --- | --- | --- |
| `在便利店吧台或返家后，林晚顺手递出接单建档问卷与样片清单，试探着把接单流程定下来。` | `在便利店吧台或返家后`（错退为纯地点） | `林晚顺手递出接单建档问卷与样片清单`（依赖状语词表） | `在便利店吧台或返家后，林晚顺手递出接单建档问卷与样片清单，试探着把接单流程定下来`（保留完整可辨事项，无词表） |
| `借款人终于答应提前还款，林晚却迟迟不肯收钱。`（顾问反例） | `借款人终于答应提前还款` | `林晚却迟迟不肯收钱`（**Bug**：句首“借”命中 `FRAMING_CLAUSE_START_RE` 被误跳过！） | `借款人终于答应提前还款，林晚却迟迟不肯收钱`（完整保住“借款人答应提前还款”与“林晚不肯收钱”） |
| `带 focusTag: "筹备接单建档与样片"` | 忽略/首逗号 | 优先 `focusTag` | `筹备接单建档与样片`（优先可信结构化 `focusTag`） |
| `待更夫打完二更后，老掌柜从柜底摸出半枚带血铜牌推到桌边，商议押镖暗账与交接路线。`（武侠跨题材） | `待更夫打完二更后`（纯时间） | 依赖 `待...后` 词表 | `待更夫打完二更后，老掌柜从柜底摸出半枚带血铜牌推到桌边，商议押镖暗账与交接路线`（完整保住“半枚带血铜牌”与“押镖暗账”，无词表） |

---

## 四、返工核心交付二：核销可以成立，投入仍待确认

### 4.1 `[离线复现]` 顾问反例的真实根因

顾问在 `buildDesensitizedF2ToF4Baseline()`（F4 未确认 Candidate：`hasStructuredHook=false`，`sourceSparkIds=[spA]`）上复用 F6 单方收尾回包（`consumed_spark_ids=[spA]`、`in_progress_spark_ids=[]`、`improv_seed=""`、`scene_shifted=false`、`next_stage_mode="decelerate"`），依次走 `validateAndSanitizeSyncResult` → `applySyncResult` → `evaluateBrainWakeup` → `buildBrainTickPrompt`：

- **修复前为何漏过**：
  1. `validateAndSanitizeSyncResult` 正确地把缺省值与非法值（如 `"engaging"`、`"unsure_stance"`）清洗为 `player_stance: undefined`；
  2. 但进入 `advanceFunnelOnSync` 的 Candidate 分支时：
     - `hasStructuredSignal` 直接写了 `matchedConsumedSparks.length > 0`；
     - `isBreatherWithoutHook` 直接用 `matchedConsumedSparks.length === 0` 豁免了减速保护；
     - `unconfirmedSparkRepetition` 也把 `matchedConsumedSparks.length === 0` 当成拦截前提；
  3. 于是只要 `player_stance` 缺失（`undefined`），NPC 单方核销 `spA` 就绕过了全部守卫：`hasStructuredSignal = true` → `engagedTurns = 2` → `canPromote = true` → 晋级 `converged` → `convergePierceTriggered = true` → 击穿 5 轮冷静期立刻唤醒 Brain 并挂载 `A09_CONVERGE_DEPTH`！
  4. **同步查出的同类隐患（Spread 起步）**：从 Spread 出发时，若某轮 NPC 单方核销了一张未确认切口且 `player_stance` 省略，旧代码直接把新 Candidate 的 `hasStructuredHook` 设为 `attributedConsumedPlotSparks.length > 0`（即 `true`），等于**给下一轮提前预存了伪造的投入证据**，导致下一轮即使依然省略 `player_stance` 也会直接晋级 `converged`！

### 4.2 `[确定性修复]` 生产改动要点（`nde-v5/funnel.ts` + `nde-v5/prompts.ts`）

1. **Candidate 分支（`nde-v5/funnel.ts:1041–1250`）**：
   - 将核销拆分为两类语义：`consumedWithPlayerInvesting = matchedConsumedSparks.length > 0 && input.playerStance === "investing"` 与 `consumedWithPriorConfirmedHook = matchedConsumedSparks.length > 0 && Boolean(cand.hasStructuredHook) && input.playerStance === undefined`；
   - `hasStructuredSignal` 不再把无立场 `matchedConsumedSparks` 算作投入信号；
   - `isBreatherWithoutHook` 不再因无立场核销豁免减速保护：在 `decelerate`/`climax_blank` 下，未确认候选被单方核销且立场缺失时，卡片照常 `status = "consumed"` 并记入 `fact_line`，候选释放回 `spread`，零击穿；而若前序已确认过投入（`consumedWithPriorConfirmedHook`），则经 `holdFocusDuringBreather` 保留在 `candidate`（`hasStructuredHook=true` 不被单次缺字段抹掉，也不在换气拍强行击穿）；
   - `unconfirmedSparkRepetition` 在常规节奏（`play_picks`）下检查 `!consumedWithPlayerInvesting`：未确认候选被单方核销且立场缺失/非法时，卡片照常 `status = "consumed"`、`fact_line` 正常记账，候选停留在未确认 `candidate`（`engagedTurns = 1`、`hasStructuredHook = false`、`convergePierceTriggered = false`），既**不晋级、不击穿、不宣称持续投入**，也**不把缺字段强行当成拒绝（`withdrawing`）或吞掉整轮**；
   - 若后续一轮玩家真的围绕该焦点回应且 Sync 给出 `player_stance === "investing"`，仍可通过 `confirmedByInvesting = input.playerStance === "investing" && overlapsCandidate` 正常晋级 `converged`。
2. **Candidate 交接与 Spread 起步分支（`nde-v5/funnel.ts:1309–1316, 1403–1411`）**：
   - `hasStructuredHook` 不再凭 `attributedConsumedPlotSparks.length > 0` 在 `playerStance !== "investing"` 时预置为 `true`；
   - Spread 起步遇到无立场单方核销时，卡片正常核销退场、来源保留在 `sourceSparkIds`，但 `hasStructuredHook = false`，绝不给下一轮预存错误投入依据。
3. **Brain / Sync Prompt 诚实呈现（`nde-v5/prompts.ts:1370–1380, 1720–1745`）**：
   - 当未确认 Candidate 绑定的切口已经全部核销时，向下一轮 Brain 和 Sync 明确展示 `（已核销）` 与 `前序切口已核销，尚未确认玩家本人投入`，绝不宣称玩家已持续投入，也绝不挂载 `A09_CONVERGE_DEPTH`。

### 4.3 `[离线复现]` 修复前后对照（全链追踪到下一次 `buildBrainTickPrompt`）

基线：F4 未确认 Candidate（`hasStructuredHook=false`, `sourceSparkIds=[spA]`），F6 单方核销 `consumed_spark_ids=[spA]`、`in_progress_spark_ids=[]`、`improv_seed=""`、`scene_shifted=false`，先经 `validateAndSanitizeSyncResult`，再走 `applySyncResult` → `evaluateBrainWakeup` → `buildBrainTickPrompt`（已全部在 `D-3` 断言验证）：

| 测试矩阵（F6 `player_stance` × 节奏） | 返工前 | 返工后（卡片 & 记账） | 返工后（漏斗 & 唤醒） | 返工后（下一次 `buildBrainTickPrompt` 实际变化） |
| --- | --- | --- | --- | --- |
| `observing` / `uninvolved` × `decelerate` | 退回 `spread`，无唤醒 | `spA.status="consumed"`，`fact_line` 留档 | `spread`，`shouldWake=false` | 无 `⑦ 自然收束焦点`、无 `A09_CONVERGE_DEPTH`（保持） |
| **省略（`undefined`）** × `decelerate` | **误晋级 `converged` + 击穿冷静期 + 挂 `A09` + 报持续投入** | `spA.status="consumed"`，`fact_line` 留档 | `spread`，`pendingConvergePierce=false`，`shouldWake=false` | **彻底移除 `⑦ 自然收束焦点` 与 `A09_CONVERGE_DEPTH`**，保留 `fact_line` 记账，普通冷静期到期仍可正当唤醒 |
| **非法值（`"engaging"` / `"unsure_stance"`）** × `decelerate` | 同上（清洗为 `undefined` 后**误晋级 + 击穿**） | `spA.status="consumed"`，`fact_line` 留档 | `spread`，`pendingConvergePierce=false`，`shouldWake=false` | 同上，完全阻断误晋级与误挂载 |
| **省略 / 非法值** × **正常节奏 `play_picks`** | **误晋级 `converged` + 击穿冷静期 + 挂 `A09`** | `spA.status="consumed"`，`fact_line` 留档 | 留在未确认 `candidate`（`engagedTurns=1`, `hasStructuredHook=false`），`shouldWake=false`（既不误晋级，也不误判拒绝） | 显示 `⑦ 当前观察焦点（尚未收束）：…（前序切口已核销，尚未确认玩家本人投入）`，**无 `⑦ 自然收束焦点`、无 `A09_CONVERGE_DEPTH`** |
| **Spread 起步无立场单方核销**（T1 `play_picks` → T2 省略立场） | T1 预存 `hasStructuredHook=true` → **T2 无立场直接误晋级 `converged`** | T1 核销退场、记账；T2 记账 | T1 `hasStructuredHook=false`；T2 仍停留在未确认 `candidate`（`engagedTurns=1`），无击穿；若 T2 改为真实 `investing` 则正常晋级 `converged` | T2 无立场时绝不向 Brain 宣称持续投入、不挂 `A09`；T2 真正 `investing` 时正常给出 `⑦ 自然收束焦点` + `A09` |
| **已有投入证据（`hasStructuredHook=true`）+ 单次缺 `player_stance`** | 正常节奏直接晋级 / 减速易丢失 | 正常核销与记账 | `play_picks` 正常延续并保留 `hasStructuredHook`；`decelerate` 保留已确认 `candidate`（`hasStructuredHook=true` 未被抹掉）且不在换气拍强行击穿 | 已有玩家投入证据完好保留，不因单次缺字段归零 |
| **真实正例（换地点+换载体谈 A，`player_stance="investing"`）** | 正常收束（但旧焦点曾为错位地点） | 正常记账 | 晋级 `converged`，`convergePierceTriggered=true`，`shouldWake=true` | `⑦ 自然收束焦点（大披萨纵深模式）` 准确指向可辨事项 A + 挂载 `A09_CONVERGE_DEPTH` |

**哪条证据真正改变了下一次 Brain 输入**：
- 在生产链中，直接决定下一次 `buildBrainTickPrompt` 是否注入 `⑦ 自然收束焦点（大披萨纵深模式）` 并挂载 `A09_CONVERGE_DEPTH`、以及 `evaluateBrainWakeup` 是否触发 `convergePierceTriggered` 的，是 `funnel.mode === "converged"`（由 `advanceFunnelOnSync` 综合 `hasStructuredHook` 与 `player_stance` 裁定）。
- 返工前，**单方 `consumed_spark_ids`（无 `player_stance`）** 本身就充当了 `hasStructuredSignal = true` 的证据，直接把未确认 Candidate 推入 `converged` 并改写下一次 Brain 输入；返工后，**只有 `player_stance === "investing"`、与本候选重合的 `improv_seed`、或前序已确认的 `hasStructuredHook === true`** 才能将候选推向 `converged` 并改写 Brain 纵深聚焦输入——单纯核销不再具有任何“证明玩家投入”的效力。

---

## 五、严格分开报告：缺字段/非法值反例 vs 上局实玩弱模型显式误标（`D-6`）

两类现象性质完全不同，本报告严格拆开核算、互不混淆：

1. **缺字段 / 非法值单方核销反例（`[离线复现]` → `[确定性修复]`，已 100% 离线关闭）**：
   - 场景：Sync 省略 `player_stance` 或输出枚举外非法值（如 `"engaging"`、`"unsure_stance"`），经 `validateAndSanitizeSyncResult` 清洗为 `undefined` 后携带 `consumed_spark_ids=[spA]` 进入 `applySyncResult`。
   - 结论：**属于纯 TypeScript 状态机缺陷，已在 `nde-v5/funnel.ts` + `nde-v5/prompts.ts` 完成确定性修复**，覆盖 `decelerate` / `play_picks` / Spread 起步全路径，由 `D-3` 全链验证通过。
2. **上局实玩中的弱模型显式误标反例（`D-6`，`[实玩观察]` / `[离线复现]` → `[待真模型验证]`，刻意保留为能力边界）**：
   - 场景：玩家在 F6 仅追问父母去向（意图 X），但上游弱 Sync 模型在看到绑定切口原文与 `【本轮玩家输入】` 后，依然**显式**输出了合法枚举值 `player_stance: "investing"` + `in_progress_spark_ids: [spA]`。
   - 结论：此时到达 `advanceFunnelOnSync` 的全部结构化字段与意图 Y（玩家改去河边拍外景并谈分成）**100% 同形（isomorphic）**。本修复严格遵守词表禁用原则与职责分工，**有意拒绝**在 TypeScript 里用自然语言关键词或词表强行推翻显式 `player_stance: "investing"`。`buildSyncPrompt` 的绑定切口原文 + 未确认提示 + 玩家原话核验能显著减少上游误标，但真实 Flash 模型（Gemini 3.8 Flash / DeepSeek Flash）的遵从率必须由真实对局或单轮真模型采样核实。

---

## 六、可复现验证命令与完整回归结果（含外部越界测试诚实说明）

所有命令均在 `/app/applet` 根目录离线执行（0 HTTP、0 真实模型请求）：

```sh
# 1. Build D 专项回归（6/6 全过）
node_modules/.bin/tsx --test --test-concurrency=1 nde-v5/focus-attribution.test.ts

# 2. 共用说明要求的完整离线回归套件
node_modules/.bin/tsx --test --test-concurrency=1 \
  nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts scripts/brain-playtest/*.test.ts

# 3. 类型检查与生产构建
npm run lint
npm run build
```

### 6.1 分目录实测汇总（共 428 项：418 通过 / 10 失败）

| 套件 | 结果 | 说明 |
| --- | --- | --- |
| `nde-v5/focus-attribution.test.ts` | **6 / 6 通过** | `D-1` ~ `D-6` 全部通过（含顾问两项复现用例） |
| 其余 `nde-v5/*.test.ts` | **214 / 215 通过** | `engine.test.ts`、`v532-hardening.test.ts`、`v533-directed-a02.test.ts`、`v533-p1-pizza.test.ts`、`v534-wp-a.test.ts`、`trace-provenance.test.ts`、`user-input-timing.test.ts` 全部 100% 通过；仅 1 处既有外部用例失败（见下表） |
| `curator/*.test.ts` | **27 / 27 通过** | 100% 通过 |
| `src/utils/*.test.ts` | **16 / 16 通过** | 100% 通过 |
| `scripts/brain-playtest/*.test.ts` | **7 / 7 通过** | 100% 通过 |
| `eval/*.test.ts` | **148 / 157 通过** | `eval/eval.test.ts`（含 `L0-10`）等 148 项通过；9 项失败均为既有历史截句/核销假设或容器环境遗留，因严格遵守 `DOC/BUILD/D.md` 文件归属边界未擅自修改 `eval/*`（逐项明细见下表） |
| `npm run lint`（`tsc --noEmit`） | **通过（0 错误）** | 严格类型检查通过 |
| `npm run build`（Vite 构建） | **通过** | 生产构建成功 |

### 6.2 全部 10 项未修改的越界失败用例明细（供顾问定夺是否随合入同步更新）

因 `DOC/BUILD/D.md` 明确限定 Build D 仅允许改动 `nde-v5/funnel.ts`、`state.ts`、`prompts.ts`、`focus-attribution.test.ts` 与本报告，以下 10 项均属于归属范围之外的文件，故**保持原样未修改**，逐一如实报告成因：

1. **已有测试拼写非法值暴露（1 项，直接印证返工任务 2 生效）**：
   - `nde-v5/v54-phase3-replay.test.ts:429`（`V5.4-P3-2`，源码第 388 行与第 419 行）：测试固定传入了非法枚举值 `player_stance: "engaging"`（合法枚举为 `"investing" | "observing" | "withdrawing" | "uninvolved"`），经 `validateAndSanitizeSyncResult` 清洗为 `undefined`。返工前该测试仅因“无立场核销误晋级”的 Bug 而侥幸通过；返工修复该 Bug 后，此历史拼写错误被正确暴露出来。
2. **历史 `eval/` 断言写死旧首逗号截句/退化现象（7 项，直接印证返工任务 1 生效）**：
   - `eval/phase2-experiments.test.ts`（3 项：行 132、630、750）：硬编码断言 `SP_96_4` 的 `focus` 必须被首逗号截成载体碎片 `"扣在桌面的私人手机亮起屏幕"`；
   - `eval/r04-exp1-study.test.ts`（2 项：行 80、121）：行 80 硬编码断言 `SP_96_4` 退化为 `"扣在桌面的私人手机亮起屏幕"`、`SP_96_1` 退化为 `"桌面摊开的底价核对表旁"`；行 121 硬编码断言 `P2B` 的 `improv_seed` 按首逗号截断为 `"周叙与许岚当晚的小约定：不谈盛科也不看表"`（返工后完整保留至 `"先吃顿热乎的"`）；
   - `eval/r04-exp2-regression.test.ts`（1 项：行 356）：硬编码断言 `SP_100_1` 首逗号截断为 `"摊在实验台上的原始测试日志密密麻麻"`；
   - `eval/single-brain.test.ts`（1 项：行 1904，`REF BRAIN-02`）：其测试自身注释就写着验证旧逻辑 `falls back to pure transitional clause "顺着电梯口那一面" (missing "老梁")`，返工保留完整上下文后不再丢失 `"老梁"`。
3. **历史研究用例依赖旧版 Spread 无立场核销预存 `hasStructuredHook=true`（1 项，直接印证返工任务 2 生效）**：
   - `eval/r03-research.test.ts:452`（`R03 Audit Counterexample`）：Turn 1 在 Spread 态消费卡片且省略 `player_stance`，随后 Turn 3 再次省略 `player_stance` 并断言触发 `"自然收束纵深"` 冷静期击穿；返工禁止 Spread 无立场核销预存投入钩子后，该隐式晋级被正确拦截。
4. **与本改动无关的容器环境遗留（1 项）**：
   - `eval/workbench-launcher.test.ts:749`：容器本地 `.eval` 目录残留 `CUP_20261220141242_6k6i`，混入 ZIP 迁移测试预期数组 `['CU_B', 'CU_A']`，与 `nde-v5/*` 改动无关。

---

## 七、尚未解决与 `[待真模型验证]` 清单

1. **越界旧测试断言同步更新（待顾问确认或由统一合入处理）**：
   - `nde-v5/v54-phase3-replay.test.ts` 第 388/419 行的 `"engaging"` → `"investing"` 拼写修正；
   - 上述 8 项 `eval/` 历史截句/旧 Spread 预存钩子断言（按 `DOC/BUILD/D.md` 原则改验“事项是否可辨、归属是否正确”而非写死旧首逗号退化）。
2. **真实 Flash 模型对绑定观察对象的 `player_stance` 遵从率（`[待真模型验证]`）**：
   - 离线验证证明了无词表上下文与核销脱钩的确定性闭环，但真实酒馆连续对话下 **Gemini 3.8 Flash** 与 **DeepSeek Flash** 是否不再触发 `D-6` 显式误标 `investing`，仍需真模型采样核实。
3. **宿主预设切口重复注入干扰（不在 Build D 范围）**：
   - 真机复核时需继续把宿主预设注入层与漏斗状态机层分开观察归因。
