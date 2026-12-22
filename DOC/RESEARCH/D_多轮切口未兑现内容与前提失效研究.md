# D 路独立研究报告：多轮切口未兑现内容与前提失效问题

> **状态与边界声明**
> - **状态**：独立离线研究 + 隔离副本最小候选补丁验证完成；**暂未合入生产源码**，生产源码（`nde-v5/*`）、冻结发布包（`NDE-V5.3.3.json`、`NDE-V5.4.0-playtest1.json`）、A 路 Eval/草稿与其他组文档均保持 100% 原样未改动。
> - **零实时模型调用**：全程未发起任何 LLM API 调用，全部离线复现基于现行生产源码与 `eval/datasets/l1-brain-snapshots.ts` 中的真实 `BRAIN-11`（钟表铺，F34）快照实跑。
> - **证据口径严格分层**：
>   - **`[生产源码定位]`**：直接来自 `nde-v5/*` 现有实现与文件行号；
>   - **`[离线生产管线实跑]`**：在现行生产函数 `parseBrainProseOutput` / `validateBrainCommitPayload` / `mergeBrainPayload` / `buildSyncPrompt` / `applySyncResult` / `compileAdvisoryCompass` / `selectDefaultFirstTurnSparks` 上实跑得到的逐字产物；
>   - **`[隔离候选补丁验证]`**：在隔离 Git 副本上应用候选补丁 `DOC/RESEARCH/D_多轮切口权限与续演候选.patch` 后的离线单测、全量 382 项回归、类型检查与构建结果；
>   - **`[设计假设·待真实正文与Sync验证]`**：涉及真实正文模型对 `@D0` 续演提示的遵从度、或真实 Sync 模型对条件切口触发前提的语义判别率，**均明确标为未实测假设，不作为已证实结论**。
> - **红线自检**：零故事特定关键词正则、零 TS 自然语言语义伪核验、零按固定字数截断判断进度、零恢复整段旧切口正文、零一刀切取消前置依赖、零新增常驻 LLM 调用、零新增 Sync JSON 字段。

---

## 一、钟表铺（`BRAIN-11` F34）两类问题的独立离线复现 `[离线生产管线实跑]`

复现底座：直接加载 `eval/datasets/l1-brain-snapshots.ts` 中的 `BRAIN-11` 快照（F34，`converged` 焦点 `航海天文钟`），按 `DOC/RESEARCH/A_创作方法设计与流程原型草稿.md` 第 66–70 行与第 166–170 行的钟表铺三卡设计，走完生产 `parseBrainProseOutput` → `validateBrainCommitPayload` → `mergeBrainPayload`：

- `SP_34_1`（`[L1][就绪]`）：周明川弹开暗绿铁盒铜扣、半掩盒盖、抽出旧北湾实测纸并排对齐，指出临摹纸三组水深比实测**多垫了三尺**、写带钩签押者绝不可能算错三尺，欲以此换顾沉说出抄自哪本旧簿；`characterStance` 为“急于弄清这组出错水深数字究竟出自外头哪处旧簿、原簿是否尚全；只要顾沉肯拿出处或实据相换便肯对等深谈，暂不交底也只求借纸誊核、不强行逼问”。
- `SP_34_2`（按 A 方案去掉 `[L2][前置：L1]`，仅标 `[备用]`）：取出三齿开壳扳手提出拆壳核清机芯暗记；`trigger_hint` 为“顾沉透露老码头船期簿被裁或当铺典表来源后”。
- `SP_34_3`（`[退路][随缘]`，`isSafeExit: true`）：顾沉不愿多谈或带表先走时，周明川默默收好实测纸只求借抄数字便送客结账。

### 问题一复现：半拍起手进入 `in_progress` 后，未说出的“三尺差额”从 `@D0` 完全消失

| 复现场景 | F35 正文进展与 Sync 结算输入 | `sp.inProgressSummary` | 续演 `@D0` 是否含 `三尺` / `多垫` / `带钩签押` | 结论 |
|---|---|---|---|---|
| **Repro 1A（半拍起手，Gate 1+2 全过）** | F35 仅演到“弹开铜扣、抽出旧实测纸压在台灯下对齐，尚未说明发现”；`fact_holders: []`；`in_progress_spark_ids: ["SP_34_1"]`，`d0_pick_ids: ["SP_34_1"]` | `"周明川弹开暗绿色铁盒铜扣，半掩盒盖单抽出一张发黄旧实测纸压在台灯下与临摹纸并排对齐，尚未点出具体发现。"` | **`false` / `false` / `false`** | 原切口正文被防倒带机制撤下，`characterStance` 仅保留“急于弄清出处”的追查意愿，**“多垫三尺 / 带钩签押者绝不会算错”彻底从 `@D0` 消失**。 |
| **Repro 1B（半拍起手 + 真实快照常见的非空 `fact_holders`）** | 同上，但 Sync 按 `BRAIN-11` F30/F32/F34 习惯填了 `fact_holders: ["周明川", "顾沉"]` | **`undefined`**（被 V5.3.3 Gate 1 认知隔离拦截：`state.ts:1177-1180` 要求 `fact_holders.length === 0`） | **`false`** | `@D0` 退回泛化占位句“沿前文已起手的「航海天文钟」互动继续顺势推进一步或自然收尾”，**连抽纸进展摘要也一并丢失**，未说出的三尺差额同样彻底消失。 |
| **Repro 1C（对照 A 路起点）** | F35 正文**已经**演到“周明川指出水深多垫了三尺”，仅剩顾沉未答出处；`fact_holders: []` | `"周明川抽出旧北湾实测纸与临摹纸并排对照，指出水深多垫了三尺，顾沉俯身细看尚未说出出处。"` | `true`（仅因 `fact_line` 复述了已发生的“差三尺”） | **证实顾问质疑**：若测试起点已让正文先说出“差三尺”，只能检验“已演出信息进入 `inProgressSummary`”，**完全不能证明未兑现互动内容在跨轮中得以保留**。 |

**Repro 1A 实跑 `@D0` 关键段落原文**：
```text
💡【台前当轮切口（勿打断玩家当下焦点）】
  1. [进行中承接 | 顺势续演或自然收尾] 沿前文已展开互动继续推进一步（最新公开进展：周明川弹开暗绿色铁盒铜扣，半掩盒盖单抽出一张发黄旧实测纸压在台灯下与临摹纸并排对齐，尚未点出具体发现。）；只演眼前一拍，若双方已告一段落可直接顺势收束让戏，勿倒带重演开场起手。
     ↳ 原切口行为分寸参考（以最新正文与已确认进展为最高依据，已翻篇的起手情绪或一次性动作请直接顺最新进展更新）：周明川急于弄清这组出错水深数字究竟出自外头哪处旧簿、原簿是否尚全；只要顾沉肯拿出处或实据相换便肯对等深谈，暂不交底也只求借纸誊核、不强行逼问
```

**源码根因定位 `[生产源码定位]`**：
1. `nde-v5/types.ts:436-462` 与 `nde-v5/firewall.ts:744-761`：现行 `SparkItem` 把**一次性开场动作载体**（弹开铜扣、抽出旧纸、拿镊子尖点数字）与**可跨拍/换载体成立的公开新信息抓手**（多垫三尺、写带钩签押者绝不可能算错）混装在同一个 `onstage_spark` 字段中；一旦 `sp.inProgress === true`，`compileAdvisoryCompass` 整段撤下 `sp.onstage_spark`，只输出 `inProgressSummary` + `characterStance`。
2. `nde-v5/state.ts:1177-1204, 1267-1272`：`inProgressSummary` 的语义定位是**“已经发生的公开进展（`sync.fact_line`）”**，且受 V5.3.3 Gate 1（`fact_holders.length === 0`）与 Gate 2 相关性双重门禁保护；它在结构上只能记录“已演到哪”，**不可能承载“还没来得及说的新发现”**。

---

### 问题二复现：去掉 `[L2][前置：L1]` 后，玩家拒绝透露出处时，TS 在多条自动回退路径下强行选中未满足前提的第二张卡

在 `SP_34_2` 去掉 `funnelLayer` 与 `requiresSparkIds`、仅靠 `trigger_hint` 描述前提时，实跑生产管线确认：
- `buildSyncPrompt` 中 `SP_34_2` 立即可见（`Card 2 visible in Sync prompt: true`），确实消除了 `xp7z` 式的首轮不可见延迟；
- **但玩家拒绝透露出处时，以下四条 TS 自动选卡路径全部触发前提失效误注入**：

| 复现编号 | 模拟条件（玩家拒绝透露出处） | `nextD0Action` | `nextD0PickIds` | `@D0` 是否强行注入“三齿开壳扳手拆壳核机芯” | 命中源码路径 `[生产源码定位]` |
|---|---|---|---|---|---|
| **Repro 2A-1** | `SP_34_1` 核销（`consumed`），Sync 返回 `play_picks` + `[]`（`observing`/`neutral`） | **`pick`** | **`["SP_34_2"]`** | **是（`true`）** | `nde-v5/state.ts:1567-1569, 1645-1653`（`autoFallbackPlotSparks[0]`） |
| **Repro 2A-2** | `SP_34_1` 过期（`expired`），Sync 返回 `play_picks` + `[]`（`investing` 或 `observing`；或在 `spread` 态下哪怕 `withdrawing`） | **`pick`** | **`["SP_34_2"]`** | **是（`true`）** | 同上（注：仅在 `converged` + `withdrawing` 巧合触发 `retireExitedFocusSparks` 时才会误打误撞掩盖，见 `state.ts:1929-1938`） |
| **Repro 2B（更严重）** | `SP_34_1` 核销，**Sync 明确判断前提未成立并主动返回 `next_stage_mode: "replan_now"` + `d0_pick_ids: []`**，但仍处冷静期内（`turnsSinceBrain = 1 < 5`） | **`pick`** | **`["SP_34_2"]`** | **是（`true`）** | `nde-v5/state.ts:1720-1746`（`softHeldByCooldownWithOrdinary` 越权覆盖了 Sync 的 `replan_now`，把 `SP_34_2` 塞进 `@D0`！） |
| **Repro 2C** | `SP_34_1` 核销，Sync 返回 `climax_blank` + `[]` 且 `d0RespectClimaxBlank = false` | **`pick`** | **`["SP_34_2"]`** | **是（`true`）** | `nde-v5/state.ts:1814-1821` |
| **Turn-0 路径** | 若首卡不可用或二卡优先级打平，尚未跑 Sync 前调用默认首轮选卡 | — | **`["SP_34_2"]`** | **是（`true`）** | `nde-v5/firewall.ts:254-260`（`selectDefaultFirstTurnSparks`） |

**对照实验 Repro 2D（保留 `[L2][前置：L1]` 为何也不能根治问题二？）**：
1. **Repro 2D-1（玩家在 F35 主动交出全部出处）**：F35 Sync 看不到 `SP_34_2`（`visible: false`）；`SP_34_1` 核销后，`SP_34_2` 落入 `unreviewedUnlockedSparkIds: ["SP_34_2"]`，F35 只能 `keep_blank` 空等一轮（即 `xp7z` 延迟问题）。
2. **Repro 2D-2（玩家在 F35 拒绝透露出处，但 `SP_34_1` 已被核销 `consumed`）**：`isSparkPrerequisiteMet`（`nde-v5/funnel.ts:675`）只判断前置卡是否 `consumed`，**并不等价于“玩家已透露出处”这一语义前提成立**。因此到了 F36，`SP_34_2` 自动进入 `preTurnEligibleSparkIds`，一旦 Sync 返回 `play_picks + []`（或冷静期内软 `replan_now`），**TS 在 F36 照样会把 `SP_34_2` 自动回退注入 `@D0`**（实跑结果：`nextD0Action: "pick"`, `nextD0PickIds: ["SP_34_2"]`）！

**源码根因定位 `[生产源码定位]`**：
现行系统将**“允许进入 Sync 审视（Tier 1）”**与**“允许被 TS 在 Sync 未选卡时自动回退选中（Tier 2）”**混为同一个判定条件（`isSparkPrerequisiteMet && !isSafeExit && preTurnEligibleSparkIds`）。`requiresSparkIds` 表达的是“不可逆时序/防剧透前置依赖”，`isSafeExit` 表达的是“低重力退路/换气卡”，系统恰恰缺少对**“前提依赖玩家特定响应的条件分支推进卡”**的权限表达。

---

## 二、四个核心架构问题的拆解与方案对比

### 1. 如何区分四类内容：已演出 / 仍有机会演出 / 因玩家选择失效 / 换载体仍成立

必须先划清**确定性 TS、Sync、Brain、正文模型**四层的职责边界，绝不让 TS 用关键词/字数/自然语言匹配去做“正文演到了第几句”的语义伪核验：

| 内容状态 | 真实语义 | 谁有信息做出判断 | 在管线中应如何表达与流转 |
|---|---|---|---|
| **① 已演出内容** | 正文已明确落笔的动作、对白或公开发现（如“弹开铜扣抽出旧纸”） | **Sync**（读本轮正文）+ **正文模型**（天然在对话上下文里看到前文） | Sync 写入 `fact_line`（进账本；满足 Gate 1+2 时同步到 `inProgressSummary`）；若整卡收束则标 `consumed`。**无需 TS 对 `onstage_spark` 做子串扣减。** |
| **② 仍有机会演出的内容** | 本拍尚未说出、但前提未破且对后续互动有价值的公开新信息/抓手（如“水深多垫三尺”） | **Brain**（立项时把“一次性开场动作”与“核心公开抓手”拆清）→ **Sync**（确认卡仍在 `in_progress`）→ **正文模型**（对照前文查漏，未说出才自然带出） | 进入 `in_progress` 后，**继续撤下含开场动作的 `onstage_spark`**（防倒带），同时仅在 `in_progress` 续演态向 `@D0` 提供一段极短、**无开场动作绑定的公开核心抓手参考** + 明确查漏指令（“前文已说勿复述，玩家已转向即放弃”）。 |
| **③ 因玩家选择而失效的内容** | 玩家明确拒绝、绕开、离场或推翻前提（如顾沉拒绝透露出处、合纸起身），导致原切口或后续条件分支不再成立 | **Sync**（读玩家本轮言行）+ **TS 权限护栏**（防未选中的条件卡被误回退） | 正在进行的旧卡由 Sync 标 `expired`（或 `consumed`）退场；尚未触发的后续条件分支卡（如 `SP_34_2`）**被 TS 严禁自动回退选中**，保持在 Tier 1 候选池等待或随换盒自然淘汰。 |
| **④ 换载体仍成立的内容** | 原定开场动作载体已过时或被玩家改写（如玩家自己先掀开纸页，没走“周明川弹开铜扣拿镊子指”），但核心公开发现（“多垫三尺”）换当下载体依然成立 | **Brain**（剥离载体写清抓手）+ **正文模型**（按当下现场实物顺手承接） | 因为跨轮传递的是**去载体化的公开核心抓手**（不含“弹开铜扣、拿镊子尖”）+ **持续角色态度**（`characterStance`），正文模型可自然改用当下已在桌面的纸页或对话承接，不会僵化重演旧动作。 |

> **关键认知边界**：正文模型在 F36 本就持有完整的 F35 原文上下文，它**天然知道 ① 已演出内容**，缺的只是**②/④ 尚未落地的 Brain 公开抓手**；而 V5.3.3 撤下 `onstage_spark` 是为了阻断**带动作编排的开场倒带**，并非正文不能参考任何去载体化的未落抓手。

---

### 2. 问题一方案对比：如何在不恢复整段旧切口的前提下，跨轮传递必要新信息与持续意愿

| 候选方案 | 核心做法 | 能解决什么 | 牺牲 / 风险 / 局限 |
|---|---|---|---|
| **方案 1A：纯现行字段创作分工（零改代码，即 A 路现行草稿）** | `onstage_spark` 放开场动作 + 新发现；`characterStance` 只放持续意愿（不抄情报）。 | 零代码、零协议改动；适合单轮已把核心发现说完、仅剩态度承接的情况。 | **无法解决 Repro 1A 与 1B**：一旦 F35 仅演到开盒抽纸，未说出的“多垫三尺”在 F36 `@D0` 中 **100% 丢失**。若反过来逼 Brain 把具体事实全抄进 `characterStance`，则既破坏姿态栏精炼度，又在事实已说出后造成次轮冗余复述。 |
| **方案 1B（推荐最小结构候选）：`SparkItem` 新增可选轻量字段 `carryoverPayload`（Brain 侧 `｜核心抓手：...`）+ 仅在 `in_progress` 态条件渲染** | • Brain 可选在多轮互动切口上附 1 句**去载体化的公开核心抓手**（不含开场动作、不含幕后秘密）。<br>• **首轮（`!inProgress`）**：`@D0` **完全不渲染** `carryoverPayload`（零重复、零旧测试字节变动）。<br>• **续演轮（`inProgress === true`）**：继续**完整撤下 `onstage_spark`**（零开场倒带），保留 `inProgressSummary` + `characterStance`，并把 `carryoverPayload` 经 `stripNegativeSpoilerBans` 净化后，放进防复述/防硬推的查漏参考行；同时向 Sync 的 `inProgress` 项暴露 `carryover` 便于 Sync 核验核心抓手是否已落地。 | • 离线管线同时解决 **Repro 1A（半拍起手）**、**Repro 1B（Gate 1 拦截 `inProgressSummary` 时公开抓手仍不丢）** 与 **状态 ④（换载体仍成立）**。<br>• **0 个新 Sync JSON 字段**、**0 次新增 LLM 调用**、**0 TS 语义核验**。<br>• 老存档与无该字段切口 100% 零变化向后兼容。 | • 增加 1 个 Brain 可选槽位（若 Brain 偷懒把开场动作也抄进 `核心抓手`，会削弱去载体化效果，后续需靠创作引导约束）。<br>• `[设计假设·待真实正文验证]`：当 F35 **已经**说出“多垫三尺”且 Sync 仍判 `in_progress` 时，需依赖正文模型遵从“前文已说出则勿复述、玩家已转向则直接放弃”的指令，避免重复念白或过度执着旧抓手。 |
| **方案 1C：由 Sync 新增字段输出 `in_progress_remaining`（动态差集摘要）** | Sync 比对 F35 正文与 `onstage_spark`，新输出一个“尚未演出的剩余要点”字段写入 `@D0`。 | 理论上可在入 `@D0` 前把已说部分过滤掉，减少正文查漏负担。 | • 直接新增 Sync JSON 字段，加重轻量/廉价 Sync 模型的生成负担（Sync 已有 15+ 字段）；<br>• 廉价 Sync 编写台前抓手容易引入幻觉、跑偏 Brain 原意，且同样面临 Gate 1 隐私门禁冲突（难区分公开抓手与私密认知）。 |
| **方案 1D（反例，明确排除）：在 `in_progress` 恢复整段 `onstage_spark`** | 直接重投原 `onstage_spark`，仅加提示词“勿重演已演部分”。 | 零字段改动且不丢信息。 | V5.3.3（`p1-pizza`）已证实会诱发开场动作倒带、重复起手、载体僵化与双任务完成偏置，明确不可取。 |

---

### 3. 问题二方案对比：三层候选权限分离（Sync 审视 / TS 自动回退 / 直接进 `@D0`）

核心诊断：**`requiresSparkIds`（硬前置）**、**`isSafeExit`（退路换气）** 与 **条件分支权限（`conditionalOnly`）** 是三个正交维度，不应互相替代：

| 切口类型 | Tier 1：允许进入 Sync 审视（`eligibleSparksForSync`） | Tier 2：允许被 TS 自动回退 & 首轮默认选中（`autoFallbackPlotSparks` / `selectDefaultFirstTurnSparks`） | Tier 3：如何进入 `@D0` 与压力/冷静期行为 |
|---|---|---|---|
| **常规推进卡**（无特殊标，前置已满足） | ✅ 允许（`spark(台前切口)`） | ✅ 允许（仅限 `preTurnEligibleSparkIds` 已审卡） | Sync 显式选 / 手动选 / 首轮默认 / TS 自动回退；保持正常压力档 |
| **条件分支推进卡（新增 `conditionalOnly`，Brain 标 `[条件]`）** | ✅ **立即可见**（`spark(条件切口·仅当适用时机已在正文成立时显式选用)`），**零一轮延迟** | ❌ **严格禁止！**（4 条 TS 自动选卡路径全部排除） | **仅限 Sync 显式 `d0_pick_ids` 选中或玩家手动选中**；Sync 选中后保留正常/guided 推进压力（**不像退路卡被强压回 `subtle`**）；Sync 未选中时冷静期内走 `cooldown_reserve_hold` 干净留白，冷静期满后不伪装成常规弹药阻挡换盒 |
| **低重力退路卡（`isSafeExit`，Brain 标 `[退路]`）** | ✅ 允许（`spark(低重力退路/换气切口)`） | ❌ 禁止（V5.3.4 既有不变量） | 仅限 Sync 显式选或手动选；Sync 自动选时强制降档为 `subtle` 轻托 |
| **硬前置锁定卡（`requiresSparkIds` / `funnelLayer` 未满足）** | ❌ 隐藏（防提前剧透或未完成硬依赖） | ❌ 禁止（解锁当轮再经 1 轮 `unreviewedUnlockedSparkIds` 审查） | 仅在硬前置 `consumed` 且经 Sync 审视后进入上列三类之一；**可与 `[条件]` 自由组合**（如 `[L2][前置：L1][条件]`） |

**三种问题二处理路线诚实对比**：

| 候选方案 | 核心做法 | 能解决什么 | 牺牲 / 风险 / 局限 |
|---|---|---|---|
| **方案 2A：纯靠现行机制（保留 `[L2][前置：L1]` 或借用 `[退路]`）** | 不改代码，二号卡继续挂 `[前置：L1]`，或临时标 `[退路]` 躲避自动回退。 | 零代码改动。 | • 挂 `[前置：L1]`：**双输**——玩家真交出出处时卡 1 轮（Repro 2D-1 / `xp7z`）；玩家拒绝但首卡 `consumed` 时，F36 照样被自动回退误选（Repro 2D-2）。<br>• 借用 `[退路]`：**语义错位**——Sync 提示词把 `[退路]` 专门指向“玩家抽身/换气”，且选中后会被强制降档 `subtle`，破坏正当纵深推进。 |
| **方案 2B（推荐最小结构候选）：新增可选 `[条件]` 权限标签（`conditionalOnly?: boolean`），复用 V5.3.4 `cooldown_reserve_hold` 储备态** | • 仅在 `types/llm/state/firewall/prompts` 增 1 个可选布尔位 `conditionalOnly`（总净增 59 行 / 删 11 行）。<br>• Tier 1 立即可见并向 Sync 标明条件语义；Tier 2 四条 TS 自动选卡路径（`play_picks+[]`、冷静期内软 `replan_now`、`climax_blank && !respectClimaxBlank`、首轮 `selectDefaultFirstTurnSparks`）全部排除；冷静期满后 `evaluateBrainWakeup` 的 `usableOrdinarySparks` 同步排除，避免死卡阻挡换盒。<br>• 完整保留 `requiresSparkIds` / `funnelLayer` 供真正不可逆前置使用，且支持与 `[条件]` 组合。 | • 彻底消除 **Repro 2A-1 / 2A-2 / 2B / 2C / Turn-0 / 2D-2** 六类前提失效误注入；<br>• 同时保留零延迟正向推进（玩家交出出处当轮即选、全档位压力）；<br>• 0 新 Sync JSON 字段，100% 兼容 V5.3.2–V5.3.4 全部 376 项回归测试与旧存档。 | • 依赖 Brain 在写作条件分支卡时正确标注 `[条件]`（若 Brain 漏标，该卡仍按常规卡行为）；<br>• `[设计假设·待真实Sync验证]`：该机制消除的是 **TS 层误回退**；若真实 Sync 模型自身读错正文、在玩家未透露出处时**主动**把 `SP_34_2` 填入 `d0_pick_ids`，TS 不会做自然语言复审，仍需靠 Sync 对 `trigger_hint` 与 `spark(条件切口...)` 标签的语义遵守（后续实测应专门采样 Sync 的误选率）。 |
| **方案 2C：全局取消 `play_picks + []` 与冷静期内 TS 自动回退** | 删除 `autoFallbackPlotSparks` 逻辑，只要 Sync 没显式填 `d0_pick_ids` 一律留白或换盒。 | 无需新增任何卡面标签即可杜绝所有自动回退误选。 | **破坏 V5.3.3/V5.3.4 多项已验证工程护栏**：例如当 Sync 仅选了处于冷却期的微痕卡被过滤（`suppressedTraceOnlyPick`）、或冷静期内软 `replan_now` 但盒内仍有无条件常规弹药时，全局废除回退会导致无故空转、提前耗尽冷静期或打断节奏（违背 `v534-deterministic-fixes.test.ts` 中 WP-A-1/WP-A-3 不变量）。 |

---

## 三、现行能力与最小结构改动边界总结

1. **现有字段与调度已经能承接的部分（无需推倒重来）**：
   - `sp.inProgress` + 撤下 `onstage_spark`：防开场动作倒带机制本身完全正确，必须保留。
   - `characterStance`：继续承载“人物此刻持续成立的意愿与行为分寸”（不抄情报、不绑动作）。
   - `inProgressSummary` + V5.3.3 Gate 1/2 认知隔离：继续负责“已确认的公开进度摘要”，严禁为救问题一而放松隐私隔离。
   - `requiresSparkIds` / `funnelLayer`：继续负责不可逆的跨阶硬前置与防剧透隐藏，绝不一刀切取消。
   - `isSafeExit` + V5.3.4 `cooldown_reserve_hold`：已经搭好了“Tier 1 可见、Tier 2 禁用、冷静期内不污染 `staleOnstageDirection` 也不恐慌穿盾、冷静期满正常换盒”的整套状态机底座。
2. **确实需要最小结构补齐的两处缺口**：
   - **缺口 A（问题一）**：缺少一个**仅在 `in_progress` 态生效、去载体化的公开核心抓手槽位**（`carryoverPayload` / `｜核心抓手：`），让未说出的关键新信息在撤下开场动作后仍有合规出口。
   - **缺口 B（问题二）**：缺少一个**独立于 `isSafeExit` 与 `requiresSparkIds` 的条件分支权限位**（`conditionalOnly` / `[条件]`），让条件分支卡拥有“Tier 1 Sync 立即可见 + Tier 2 TS 自动选卡禁用 + Tier 3 显式选用保留完整推进压力”的三层权限分离。

---

## 四、隔离候选补丁与离线回归验证记录 `[隔离候选补丁验证]`

已在独立隔离副本（`/tmp/nde-build-d-multiturn`，基于最新 `main` 工作区完整快照）实现方案 **1B + 2B** 并导出标准 Git 补丁：

- **候选补丁路径**：`DOC/RESEARCH/D_多轮切口权限与续演候选.patch`（**暂不合入主生产，待独立审查决策**）
- **改动规模**：5 个核心源码文件共 **+59 / -11 行** + 1 个独立离线测试文件（`nde-v5/multiturn-carryover-and-permissions.test.ts`，6 组测试）
  - `nde-v5/types.ts`（+6）：`SparkItem` 与 `BrainUpdatePayload["sparks"]` 新增可选 `carryoverPayload` / `conditionalOnly`
  - `nde-v5/llm.ts`（+26/-1）：解析可选 `[条件]` 前置标签与 `｜核心抓手：`（含缩进子行），并防御性清洗防元标签漏入正文
  - `nde-v5/state.ts`（+25/-7）：`mergeBrainPayload` 透传字段；`applySyncResult` 从 `remainingOrdinaryPlotSparks` 与 `autoFallbackPlotSparks` 排除 `conditionalOnly` 并纳入 `remainingReserveSparks` 走 `cooldown_reserve_hold`；`evaluateBrainWakeup` 的 `usableOrdinarySparks` 同步排除 `conditionalOnly`
  - `nde-v5/firewall.ts`（+8/-2）：`selectDefaultFirstTurnSparks` 排除 `conditionalOnly`；`compileAdvisoryCompass` 仅在 `sp.inProgress && sp.sourceType !== "trace"` 时附带经 `stripNegativeSpoilerBans` 净化的 `carryoverPayload` 查漏参考行（首轮零重复、续演继续撤下 `onstage_spark`）
  - `nde-v5/prompts.ts`（+5/-1）：仅在 `activeSparks` 序列化单张带标记切口时透出条件类型说明与 `inProgress` 态 `carryover`（**零修改任何静态 Prompt 文本，不影响 R05–R08 任何历史 Prompt 指纹**）
- **验证结果（隔离副本 + 二次干净副本 `git apply --check` / `git apply` 双重验证）**：
  1. `nde-v5/multiturn-carryover-and-permissions.test.ts`：**6/6 通过**（覆盖标签解析与防漏、Repro 1A/1B、首轮零重复、Repro 2A-1/2A-2/2B/2C/Turn-0、正向零延迟 `guided` 选用、冷静期满后换盒、`[L2][前置：L1][条件]` 组合、旧档零变化与楼层回滚还原）；
  2. 全量离线测试串行复跑：**382/382 通过，0 失败**（原有 376 项全绿 + 新增 6 项全绿）；
  3. TypeScript 类型检查（`npm run lint` / `tsc --noEmit`）：**通过（0 错误）**；
  4. 生产构建（`npm run build` / `vite build`）：**通过**；
  5. 第二份干净隔离副本执行 `git apply --check` + `git apply` + 测试 + `lint` + `build`：**全绿通过**，验证后已清理全部 `/tmp` 临时副本。

---

## 五、事实与待验证假设清单（防越界声明）

| 条目 | 性质分类 | 说明 |
|---|---|---|
| Repro 1A/1B 中现行 `@D0` 丢失“三尺差额”、Repro 1C 起点掩盖该问题 | **已证实（离线生产管线实跑）** | 直接由现行 `applySyncResult` + `compileAdvisoryCompass` 输出逐字证实。 |
| Repro 2A-1/2A-2/2B/2C/Turn-0/2D-2 中现行 TS 自动回退误选 `SP_34_2` | **已证实（离线生产管线实跑）** | 直接由现行 `state.ts` 与 `firewall.ts` 实跑证实，尤其 Repro 2B 显示冷静期内软 `replan_now` 亦被覆盖。 |
| 候选补丁在离线管线中消除上述全部回退误选、保留未落抓手且 382 项回归全绿 | **已证实（隔离候选补丁验证）** | 仅证明确定性管线（解析、合并、Sync 候选池、状态路由、`@D0` 编译、唤醒、回滚）行为成立。 |
| 真实正文模型看到 `carryoverPayload` 查漏参考行后，在“前文未说出时自然换载体带出、前文已说出时不复述、玩家转向时主动放弃”的实际遵从率 | **`[设计假设·待真实正文与Sync验证]`** | **尚未做真实正文采样**；若后续进入实测，应专门对比“前文未说差额 / 前文已说差额 / 玩家明确改道”三组真实正文输出。 |
| 真实 Sync 模型看到 `spark(条件切口·仅当适用时机已在正文成立时显式选用)` 后，在玩家拒绝透露出处时是否仍可能主动误选 `SP_34_2` | **`[设计假设·待真实正文与Sync验证]`** | **尚未做真实 Sync 采样**；TS 权限分离能 100% 阻断 TS 自动回退误选，但 Sync 自身的语义误选率仍需离线反事实 Sync 评测实测确认。 |
| Brain 在创作中能否稳定写出“无开场动作污染的精炼 `核心抓手`”并准确标注 `[条件]` | **`[设计假设·待真实正文与Sync验证]`** | 依赖后续与 A 路创作流程原型的协同设计与实测（本候选补丁刻意未修改 Brain 创作 Prompt）。 |
