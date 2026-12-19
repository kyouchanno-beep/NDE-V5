# NDE V5.3+ 专题研究：玩家兴趣传导、单切口多轮演出、持续局面与纵深重编设计方案

> **文档定位**：前置门控专题正式收尾后的**下一阶段整体链路研究与最小决策级实验设计方案**。  
> **严格施工边界**：本轮仅做全链路源码审计、既有样本盘点与最小实验设计，**0 修改 `nde-v5/*` 生产引擎、0 真实模型调用、0 新增门控框架**。  
> **明确红线（不做的事）**：禁止立即增加强制 Brain 唤醒条件、固定兴趣轮数、关键词识别规则、新 Sync JSON 字段、独立局面引擎、常驻 LLM 调用或用户设置；不将“玩家改变行动方式”直接等同于偏航，不将“原切口失效”直接等同于需要换盒，不将“仍有其他候场切口”直接等同于原规划仍然有效。  
> **证据等级标注**：`[源码确认]`（逐行核对现行生产代码）｜`[审计复现]`（经独立审计或既有离线测试实证）｜`[已有样本]`（来自 `REF/R01~R03` 与 `eval/` 冻结基线）｜`[设计判断]`（基于机理的架构推演）｜`[待真模型验证]`（必须通过真实 Sync / Brain / Prose 调用才能定夺）。

---

## 〇、承上启下：为什么切换至此阶段（来自独立审计的直接背景）

前置门控专题（`R03` 离线研究 + 任务二墓碑修复）已正式收尾，方案 3 维持冻结。独立审计在收尾核验中揭示了一个恰好直指下一阶段核心命题的现象 `[审计复现]`：

- 在 `bypassCarrierMacroStudy` 原有三张切口（旧账房铜钥、值班簿密码、开金库门）之外**额外保留 1 张独立可用候场切口**后，玩家绕过原载体与夜班管事交易取得铜钥并抄下密码，两条 `confirmed` 事实均能顺利进入 `recentFacts`，也能完整传入生产 `buildBrainTickPrompt`；
- **但是**，此时默认 `evaluateBrainWakeup` 返回 **`false`**（原因：`处于冷静发酵保护期（2/5 轮）`），且 `@D0` 自动递出了那张无关的候场切口；原实验能触发重编的直接原因仅是**卡盒耗尽**，而非系统普遍识别了“原载体失效但客观条件已通过其他途径满足”；同时原实验 `hardLedgers` 数量为 `0`，硬底账承接能力并未获实证。

- **补充审计发现 A（跨场持续投入的纵深信号折损）** `[审计复现]`：在 `SYNC-R2` 真实初始合并态上，第 1 轮先经模拟 Sync 形成 `Candidate`，第 2 轮保持同一目标、相同 `fact_line`、`player_stance="investing"`、无新 `improv_seed`，仅对照 `scene_shifted=true/false`：
  - `true`：`Candidate → Spread`，触发拓扑变化唤醒；
  - `false`：`Candidate → Converged`，触发自然收束唤醒；
  - 两者都能唤醒 Brain 且都保留真实事实，但**直接比较实际 `buildBrainTickPrompt` 可见：真实跨场清焦版本在 ⑦ 交接区丢失了大披萨纵深模式、已落地 L0 与对应焦点防倒带专项提示**。（注：`false` 分支仅作机制隔离反事实，**严禁**以要求 Sync 隐瞒真实换场信息作为修复方案。）
- **补充审计发现 B（常规重编意图跨轮覆盖）** `[审计复现]`：同场景、默认冷却期（5 轮）、盒内有多张可用卡时，第 1 轮 `replan_now` 被冷却拦截并记录 `lastPartnerWakeDecision="soft"`（且当轮 `@D0` 选入余卡）；但第 2 轮只要 Sync 返回普通 `play_picks`，`nde-v5/state.ts:1567-1568` 会把 `lastPartnerWakeDecision` 覆盖回 `"no"`。若后续保持普通选卡且余卡充足，到第 5 轮冷却结束也可能不再触发 Brain。需对照连续 `replan_now`、需求自然解除、玩家主动改道、独立余卡与相关余卡等情形，研究重编意图是否仍有意义及现有字段如何传导（**不得**直接新增永久挂起标记或强制唤醒规则）。

这把真正的瓶颈清晰推到台前：**NDE 的核心矛盾已不再是“静态前置锁得够不够细”，而是「玩家在真实投入方向上发出的兴趣、改道与破局信号，在整条 8 级链路里会不会静默丢失、被冷静期和无关候场卡错误替代、在跨场唤醒时丢失纵深规划信号，或因跨轮覆盖而失去原本的重编意图」**。

本阶段研究目标：**提高玩家真实投入方向上的叙事回报，同时维持世界的自主发展能力和多方向可能性。**

---

## 一、问题 1：兴趣信号全链路审计——8 个环节的丢失点与错误替代点

沿现行 V5.3.3 生产源码逐级追踪：**真实玩家输入 → 正文演绎 → Sync 结算 → Funnel 焦点变化 → Brain 唤醒 → Tick Prompt → Brain 重编合并 → 最终 `@D0` 编译**。

### 1.1 8 级链路折损与替代总表 `[源码确认]`

| 链路环节 | 精确生产代码路径 | 信号如何【丢失】 | 信号如何【被错误替代】 | 证据等级 |
|---|---|---|---|---|
| **1. 真实玩家输入** | `orchestrator.ts:4191` (`GENERATION_STARTED`) → `firewall.ts:50-54,298-303,452-477` | `latestUserInput` 仅检测方括号显式 OOC 降速抢占（`detectHighConfidenceStrongAction`）与 `<<<...>>>` 导演小纸条；**普通自然语言的方向投入或方式切换不会触发当轮重选卡**。 | 换盒首轮（`turnsSinceBrain===0`）由 `selectDefaultFirstTurnSparks` 按 `urgency→shownCount→数组序` 固定吐出 `normals[0]`，无论玩家说什么都给第 1 张卡。 | `[源码确认]` `[已有样本]` |
| **2. 正文演绎（客场模型）** | `BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT` + `<director_guidance>` | 若玩家转向盒内另一张未入选卡的方向，该卡里的 Brain 新增局势/实体抓手未进 `@D0`，正文只能靠历史上下文自行补白。 | 若当轮错配的 `@D0` 卡带强走位/强台词（如 `R03 B02-IN2 B` 许岚退步外露批注），正文可能被拉偏、给无关 NPC 硬加戏，稀释玩家主线。 | `[已有样本]` `[待真模型验证]` |
| **3. Sync 结算（`buildSyncPrompt → applySyncResult`）** | `prompts.ts:1297-1301,1377,1397`；`state.ts:997-1024,1392-1401,1434-1468,1567-1568` | **3A（条件挂载字段需分 5 层辨析）**：`player_stance` 仅在 `Directed` / `Candidate` / `Converged` / 活跃 `hardLedgers` 时挂载（普通 `Spread` 且 0 硬底账时未挂载）；`d0_pressure` 仅在 `d0PressureMode="auto"` 时挂载。分析必须严格区分：① 字段未挂载、② 模型未返回、③ 模型判断错误、④ `validateAndSanitizeSyncResult` 清洗、⑤ TS 状态覆盖。<br>**3B（单句 `fact_line` 压缩 + 合法空 `improv_seed`）**：`fact_line` 仅一句（35~50 字），易偏重 NPC 动作而漏掉玩家微弱追问；追查既有世界目标或换方式实现原目标时，Sync 合法留空 `improv_seed`。<br>**3C（私密/转述丢 `inProgressSummary`）**：`state.ts:997-1000` 要求 `fact_holders.length===0` 才写 `inProgressSummary`，一对一私聊/通话（`holders` 非空）或换措辞（`evaluateSparkEventRelevance` 词面未中）会丢失具体进展摘要，退化为泛化提示。 | **3D（`softHeldByCooldown` 条件拦截 + 跨轮覆盖）**：`state.ts:1434-1468` 中，在**满足全部条件**（非 `replan_urgent`、非 `scene_shifted`、非旧盒待重编 `isStaleBoxPendingReplan`、冷却期内、仍有 `autoFallbackPlotSparks`、且非 `peak && respectClimaxBlank` 高潮让戏例外）时，`replan_now` 会记录 `lastPartnerWakeDecision="soft"` 并把 `autoFallbackPlotSparks[0]` 塞进下轮 `@D0`；更进一步，若下一轮 Sync 返回普通 `play_picks`，`state.ts:1567-1568` 会把 `"soft"` 覆盖回 `"no"`（到冷却结束也可能不再唤醒）。<br>**3E（`play_picks` 空选兜底替换）**：`state.ts:1392-1401` 在 `d0_pick_ids=[]` 时同样直接补选 `autoFallbackPlotSparks[0]`。 | `[源码确认]` `[审计复现]` |
| **4. Funnel 焦点变化（`advanceFunnelOnSync`）** | `funnel.ts:229-288,608-645,921-939,995-1048,1192-1250` | **4A（已形成 `Candidate` 后的换场清焦）**：注意 `SYNC-R1`、`SYNC-R2` 初始均为 `Spread`，**尚未形成 `Candidate` 时的换场不能直接算作焦点丢失**；但一旦先形成 `Candidate`，`funnel.ts:1032` 在 `sceneShifted===true` 时会无条件把 `Candidate` 清回 `Spread`——即便玩家换场正是为了追同一目标，导致虽可触发拓扑唤醒，但实际 `buildBrainTickPrompt` 丢失大披萨纵深模式、已落地 L0 与防倒带提示。<br>**4B（`Converged` 跨场缺 `improv_seed` 失焦）**：`funnel.ts:921` 在 `sceneShifted===true` 时仅靠 `matchedConvergedSpark \|\| matchedConvergedImprov` 保活；若旧房间卡失效且无新 `improv_seed`，持续追同一目标仍会解散 `Converged`。<br>**4C（换载体导致结构钩子断裂 + 4 字词面匹配脆弱）**：原卡因换方式标 `expired` 后失去 `inProgress/consumed` 锚点，退回 `hasSemanticOverlap` 3~4 字连续中文串匹配，自然换词即摔回 `Spread`。 | **4D（`deriveFocusLabel` 被走位首句污染）**：`funnel.ts:627-631` 在缺 `focusTag`/`sourceId` 时截取 `onstage_spark` 首分句（如旧屋 B 抓成 `沈宁手里的竹筛顿了顿`），导致后续同焦点匹配失真。 | `[源码确认]` `[审计复现]` |
| **5. Brain 唤醒（`evaluateBrainWakeup`）** | `state.ts:3064-3197` | **5A（冷静期 + 余卡遮蔽 + 常规重编跨轮覆盖）**：`state.ts:3146-3169` 中，非紧急唤醒被 `turnsSinceBrain < cooldownTurns`（默认 5）挡住，且 `usableSparks === 0` 仅在全部候场卡耗尽时触发。只要盒里还剩独立可用候场卡且未发 `scene_shifted`/`replan_urgent`，唤醒返回 `false`；即使第 1 轮记过 `soft`，第 2 轮普通 `play_picks` 即可把 `soft` 覆盖为 `no`。<br>**5B（`climax_blank` 压制与一次性穿盾耗尽）**：`state.ts:3109-3140` 中 `climax_blank` 排在 `pendingConvergePierce` 之前会延后穿盾；且 `pierceConsumed=true` 后，已收束态下的二次纵深拐点不再有穿盾通道。 | 唤醒返回 `false` 后叠加环节 3D/3E，下轮 `@D0` 实际呈现给正文的变成**无关候场卡**，把玩家本来推进中的势头拉向无关侧枝。 | `[源码确认]` `[审计复现]` |
| **6. Brain Tick Prompt（`buildBrainTickPrompt`）** | `prompts.ts:649-695,727-756,807-992` | **6A（近期 `expired` 原载体不入 ⑥ 简目）**：`prompts.ts:807-809` 仅筛选 `status==="available"`，因载体被替代而 `expired` 的原切口不在 ⑥ 中说明“因何失效”；若跨越数轮滑出 `recentTurns` 或 `recentFacts.slice(-8)`，Brain 可能遗忘玩家是用何种方式绕过了原载体。<br>**6B（跨场清焦后 ⑦ 缺失大披萨纵深模式与 L0 防倒带提示）**：`prompts.ts:965-992` 仅在 `funnel.mode==="converged"` 时挂载大披萨纵深与已落地 L0 防倒带提示；一旦因真实换场清焦回 `Spread`，即使唤醒了 Brain，⑦ 也降为空/松手提示。<br>**6C（`dormantFacts` 靠表层词扫描召回 & `hardLedgers` 稀疏）**：普通/中低烈度场景 `hardLedgers` 多为 `0` 条（审计已证实）。 | **6D（`priorSection` 锚定惯性）**：`backstageVault` 位于稳定段 3，允许连续 3 盒 `[沿用]`；若首盒 `②远景主轴` 提前替玩家写死终点（如 `BRAIN-01`“补一场告别”、`BRAIN-02`“完成并购操盘”），跨盒重编容易把玩家新方向拉回旧剧本终点。 | `[源码确认]` `[审计复现]` `[待真模型验证]` |
| **7. Brain 重编与合并（`mergeBrainPayload` / `reconcileFunnelOnBrainMerge`）** | `state.ts:1726-2360`；`funnel.ts:1358-1561` | **7A（旧盒 `in_progress` 换盒即清空）**：新盒替换旧可用卡，跨盒续演 100% 依赖 Brain 读懂 ⑥ 进行中提示并在新盒续写，否则正在热演的交互会断档。<br>**7B（焦点改名丢实体/摘要）**：`funnel.ts:1420-1433` 若 Brain 把同一焦点换了个语义等价但无 3 字重叠的名称，`keepSame=false`，会清空 `converged.entities` 并重置 `landedL0Summary`。 | **7C（线性拆卡惯性）**：Brain 即使收到 `A09` 披萨提示，仍可能把单一主轴拆成隐式线性 5 拍（如 `BRAIN-01`），玩家稍作横向展开即脱节。 | `[源码确认]` `[已有样本]` `[待真模型验证]` |
| **8. 最终 `@D0` 编译（`compileAdvisoryCompass`）** | `firewall.ts:237-243,452-478,668-697` | **8A（重编后首轮再次只露 `normals[0]`）**：哪怕 Brain 刚刚针对玩家兴趣重编出一盒“纵深 + 横向 + 平行”的好卡，换盒首轮 `turnsSinceBrain===0` 仍只注入排序第 1 张卡。<br>**8B（固定规则头偏厚）**：常规单切口 `@D0` 规则头占比高，具体戏肉占比偏低。 | **8C（`inProgress` 透传一次性 `characterStance`）**：`firewall.ts:674-677` 压制了过时 `onstage_spark` 却原样透传 `characterStance`，若其含一次性摆拍/固定口头禅，会跨轮残留干扰正文（`R03 CT-02/03A` 已复现）。 | `[源码确认]` `[审计复现]` |

### 1.2 核心诊断：当前最致命的不是“某单一模块写错”，而是两处结构性串谋

1. **串谋一（冷静期 + 余卡遮蔽 + 非例外情形下的 `softHeldByCooldown` 顶替与跨轮覆盖）**：当玩家在同场景内用非预定方式破局或开启高价值新方向时，`usableSparks >= 1` 遮蔽了唤醒，冷静期挡住了普通 `replan_now`；在不触发高潮留白（`peak && respectClimaxBlank`）、`replan_urgent`、旧盒待重编或 `scene_shifted` 例外的前提下，`state.ts:1454-1460` 会把 `replan_now` 改写为塞入 `autoFallbackPlotSparks[0]`，且下轮一旦普通 `play_picks`，`state.ts:1567-1568` 会把 `"soft"` 覆盖回 `"no"`——导致重编意图静默消失且被无关余卡顶替。
2. **串谋二（`scene_shifted` / 换载体与“持续同一目标”的语义混淆，及唤醒后 Tick Prompt 纵深信号丢失）**：一旦已形成 `Candidate`（注意初始 `Spread` 的首轮换场不算丢焦点），`scene_shifted=true` 会把 `Candidate` 清回 `Spread`，即使随后触发了拓扑变化唤醒，实际 `buildBrainTickPrompt` 也会丢失大披萨纵深模式、已落地 L0 与焦点防倒带专项提示。

---

## 二、问题 2：非预定方式达成目标 / 创造新机会时，为什么现有机制常察觉不到“原规划已实质偏离”？

结合独立审计对 `bypassCarrierMacroStudy + 1 张无关候场卡` 的实证，现行机制在“仍有其他候场切口”的条件下存在 **4 层结构性盲区** `[源码确认]` `[审计复现]`：

1. **指标口径盲区（把“盒内还有能用的卡”混同于“原规划仍然有效”）**：
   - `evaluateBrainWakeup`（`state.ts:3146`）检查的是 `usableSparks === 0`（全局余卡数），而不区分剩余可用卡属于**核心主轴**还是**低优先边角/填充候场卡**。
   - `prompts.ts:1446` 对 `replan_urgent` 的定义写死了**“导致盒内剩余切口卡【全部】与当前场面脱节”**。于是只要盒里还躺着 1 张“大堂侍应端茶 / 旁支寒暄”这类在当前地点仍不违和的候场卡，诚实遵守指令的 Sync 就不会报 `replan_urgent`。
2. **软换盒被条件降级为强推余卡 + 跨轮覆盖（`state.ts:1434-1468,1567-1568`）**：
   - **前提校准**：`softHeldByCooldown` 并非无条件拦截所有软重编——它存在四类明确例外：**高潮留白（`level==="peak" && respectClimaxBlank` → 改走 `keep_blank`）**、**紧急重编（`replan_urgent`）**、**旧盒待重编（`isStaleBoxPendingReplan`）**、以及**`scene_shifted === true`**。
   - 但在**同场景、默认冷却期内、非高潮留白且仍有 `autoFallbackPlotSparks`** 时，即使 Sync 输出 `replan_now`，TS 仍会把下轮动作改写为 `pick(autoFallbackPlotSparks[0])`；且下一轮只要 Sync 回到普通 `play_picks`，`lastPartnerWakeDecision="soft"` 会被直接覆盖为 `"no"`，导致冷却结束时也可能不再唤醒。
3. **跨载体因果与 `A02` 覆盖率脱节**：
   - `A02 hardLedgers` 虽然在 Schema 里设计了 `creative_bypass` / `breakthrough` / `invalidated`（`prompts.ts:1370`），但它**只存在于高对抗、Brain 显式建账的少数场景**（审计已证实常规/解谜/日常盒 `hardLedgers` 往往为 `0`），且即使触发了 `creative_bypass`，它只更新台前行为边界，**并未与“评估原卡盒是否实质偏离”建立信息通道**。
4. **“目标达成 / 新机会出现”的事实留在 `recentFacts`，但缺少消费它的时机**：
   - 审计已证实：两条 `confirmed` 事实确实完好写进了 `recentFacts` 且能传入 Brain Tick Prompt——**事实没有丢，丢的是“在冷却期结束前、或在下轮 `@D0` 选卡前，系统不会因为这些事实已经推翻了原盒核心前提而暂缓投喂无关旧卡”**。

### 必须守住的三条概念边界（反过度矫正）

在设计任何后续改动前，必须严格坚持三条不等式，避免从一个极端滑向另一个极端 `[设计判断]`：

| 错误等价（严禁） | 正确区分 |
|---|---|
| ❌ 玩家改变行动方式 = 偏航 / 需要硬换盒 | 玩家换方式（电话代短信、站门外谈能耗、交易代翻箱）往往**仍是同一核心目标**；若正文与 Header/既有事实能顺畅演完当前拍，根本无需立刻烧 Brain 重编。 |
| ❌ 原切口失效（`expired`）= 需要换盒 | 一张卡因载体过时而 `expired` 完全正常（如短信卡作废）；只有当**原盒核心局势前提被推翻或玩家已实质跨入新阶段、剩余切口均与当下主势脱节**时，才涉及规划偏离。 |
| ❌ 盒内仍有其他候场切口 = 原规划仍然有效 | 留存的候场切口可能只是无关日常/旁支填充，绝不能用“还有余卡”作为否定规划偏离的理由，更不应把 Sync 的软换盒请求强行改写成塞入无关候场卡。 |

> **关键待真模型验证问题（Exp 1 直接回答）**：在“绕载体达成目标 + 盒内尚有无关候场卡”的真实回合中，**真实 Sync 模型**目前究竟会输出什么？是（A）浑然不觉、顺手选了无关候场卡？（B）看懂了并选 `replan_now`，却被 TS `softHeldByCooldown` 拦截并替换成无关候场卡？（C）选 `climax_blank` / `decelerate` 礼貌让戏？（D）写出了高质量 `fact_line` / `improv_seed` / `brief_for_brain`？**只有先测清真实 Sync 的行为分布，才知道根因主要在 Sync 判断、TS 路由降级，还是 Brain 唤醒时机。**

---

## 三、问题 3：玩家持续深化同一互动时，如何区分四种演化状态？（不设固定轮数、不增 Sync 字段）

当玩家围绕同一互动连续展开多轮时，绝不能用“演满 N 轮就换盒”的机械轮数判断，而应依据**现有可观测信号（正文事实增量、载体存续状态、卡盒残余结构、玩家立场）**区分以下四种截然不同的状态 `[设计判断]`：

| 状态 | 本质定义（以故事状态而非轮数界定） | 现有体系内的可观测信号组合（0 新字段） | 台前 `@D0` 与后台的理想响应 | 当前最容易发生的误判 |
|---|---|---|---|---|
| **① 原切口仍有演出价值** | 该切口的核心张力/交易/试探已经开启，原物理或对话载体仍成立，且每轮都在产生新的筹码拉扯或情绪推进，尚未落定阶段结果。 | `in_progress_spark_ids` 命中该卡 + `player_stance="investing"` + `fact_line` 有新实质推进（非原地复读）+ 载体未变。 | `@D0` 走 `[进行中承接]`（隐藏旧起手动作，带最新公开进展 + 耐久 `characterStance`）；若正文自身已白热化则选 `climax_blank` 让戏，不急于换盒。 | ① 私密对话（`fact_holders` 非空）丢 `inProgressSummary`；② `characterStance` 残留一次性摆拍；③ 连续高张力误判为复读。 |
| **② 需要转换演出载体** | 底层局面、对方动机与玩家目标**仍在延续**，但原卡绑定的具体触发载体已失效或被玩家绕过（短信→主动致电/驱车面谈；进内间→站门外谈条件；翻旧账房→找管事交易）。 | 原载体卡标 `expired`（而非 `consumed`）+ `fact_line` / `recentTurns` 指向同一核心人物或目标（`player_stance="investing"`，非 `withdrawing`）+ 可能伴随轻度换场（`scene_shifted`）。 | 干净作废旧载体卡，**绝不倒带回原载体**；不把此状态误判为“退出”或“无关”；当轮若无贴合新载体的卡，**宁可 `climax_blank` / `decelerate` 或纯 Header C 托底让正文自然承接，绝不强塞无关候场卡**；将新载体进展沉淀进 `recentFacts` 供后续顺势重编。 | ① `scene_shifted=true` 直接把 `Candidate`/`Converged` 清零；② 盒内无匹配卡时 TS 自动塞入无关候场卡抢戏；③ 误以为原卡作废 = 玩家拒绝了该支线。 |
| **③ 需要重新规划纵深** | 玩家在当前方向的实质推进已经**越过原卡盒的构思视野**（例如连续深入已落地阶段结果、核心瓶颈已靠意外方式打通、人物立场/筹码格局已发生质变），盒内剩余卡只剩浅层旧起手或无关旁支。 | 关键卡已 `consumed` 或核心前提被 `confirmed` 事实改写 + 盒内不再存在匹配当前深度的可用切口（哪怕仍有无关边角候场卡）+ 玩家持续 `investing` 或刚落定大转折。 | 此时核心价值在于**Brain 以最新世界事实为 L0 重编新纵深（纵向深化 + 横向分支 + 平行 + 退路）**；在重编落地前的空窗轮，应优先留白/顺势托底，而非拿旧旁支卡硬填 `@D0`。 | ① `usableSparks >= 1` + 冷静期把唤醒挡在门外；② `replan_now` 被 `softHeldByCooldown` 改写成递无关候场卡；③ 已 `Converged` 态下一次穿盾已用完，二次深拐点被迫空等冷却。 |
| **④ 玩家已经主动退出** | 玩家明确拒绝该提议、抽身离开、或把话题转向完全独立的新目标（区别于②：连底层目标/意愿也已放弃，不只是换手段）。 | `player_stance="withdrawing"`，或消费 `[退路]` 安全退出卡，或 `scene_shifted=true` 且无同目标推进（如 `SYNC-R4` 明确停谈专利改查三年前排污旧案）。 | 立即释放 `Candidate`/`Converged`（`softExitTriggered`），淘汰旧焦点深度卡，记入 `recentClosedFocuses` 防止 Brain 换皮复活；同时**允许世界侧时钟与他方利益在后台按客观规则继续演化**，但不强拉玩家回局。 | ① 把“同人换目标”（如 `SYNC-R4` 面对老梁改谈旧案）按人名误判为还在原焦点；② 反向误判：把“改变方式”（②）误标为 `withdrawing`（④）。 |

---

## 四、问题 4：五类玩家行为下的「世界自主性 vs 玩家主权」平衡矩阵

R03 盲评的 6 份输入全部属于高主动玩家，**0/6 覆盖被动观望**。下一阶段必须把五类真实玩家行为放在同一张坐标系里对照研究，避免“为了防抢戏把世界阉割成被动回音壁”，也避免“为了保世界活力而强推剧本” `[设计判断]`：

| 玩家行为类型 | 典型输入示例 | 玩家主权底线（绝不可越界） | 世界自主性职责（绝不可缺位） | 现行架构对应机制与主要脆弱点 `[源码确认]` |
|---|---|---|---|---|
| **1. 主动投入** (`Active Investing`) | 连续追问抵押条件、压价试探、顺藤摸瓜查能耗与排期 | 不替玩家代做决定、不一口气演穿多拍、不按编剧预设终点（如“必告别/必操盘”）硬收束。 | 给予**实质叙事回报**：对手/同伴针对玩家的具体出招给出真实反制、信息增量或筹码位移，并在持续投入后由 Brain 倾斜构思权重（大/小披萨）。 | 脆弱点：跨场追同目标时 `scene_shifted` 易清零漏斗；深拐点遇冷静期+余卡易被无关候场卡打断。 |
| **2. 改变方式 / 换载体** (`Changing Method`) | 不回短信改直接拨号/开车上门；不进内间站门外要记录；绕开账房找管事换钥匙 | **对“怎么做”的绝对主权**：严禁倒带回原载体（硬逼回短信/进屋），严禁惩罚性报复玩家绕路。 | **世界因果照常响应新方式**：同一 NPC 带着其既定处境、顾虑与知情边界回应新媒介，原载体自然作废，客观结果如实写入账本。 | 脆弱点：Turn-0 普通自然语言无法语义换卡；原卡 `expired` 后缺载体过渡机制；`softHeldByCooldown` 可能塞入无关候场卡。 |
| **3. 被动观望** (`Passive Observing`) | 沉默端茶、只“嗯”了一声、先不动声色打量对方反应（且世界侧确有正在逼近的诉求/时限） | 不替玩家强行表态或代接任务；**绝不把“玩家被动看了两轮 NPC 演戏”误判为玩家投入而锁死 `Converged`**（`observing` 禁止触发收束）。 | **世界与 NPC 必须主动运转**：依托自身具体诉求、外界来电/敲门、逼近时限或具体实体抓手主动抛出下一球，推进外部局面一拍后停在交还玩家的接球处。 | 脆弱点：**R03 0/6 样本盲区**；若过度把切口抽象成空泛气氛或 `d0_pressure` 升档不灵敏，会陷入“玩家等世界、世界等玩家”的双边冷场。 |
| **4. 明确拒绝** (`Explicit Refusal`) | “不谈专利了”“我退出委托”“转身离开不掺和” | 立即放手、不换皮推销、不靠道德绑架或强行堵门逼玩家回头。 | **世界不会因玩家退出而静止**：NPC 尊重现实调整自身止损方案，第三方势力与既有时钟按客观逻辑继续推进并产生远期后果（`dormantFacts`/`clocks`），只是不再围着玩家强塞入口。 | 脆弱点：同人换目标时须靠事件而非人名解耦；需实测 Brain 在 `recentClosedFocuses` 约束下是否真能不换皮重推。 |
| **5. 无关日常留白** (`Unrelated Daily / Breather`) | 晒药闲聊、做饭歇脚、大战后静默温存、细品相处质感 | 保护呼吸感与生活肌理，不硬插外部危机打断沉浸（`decelerate` / `climax_blank` + `subtle`）。 | 不冻结长线时间与暗流：眼前可沉淀人物关系微痕与日常默契（本身也是高价值叙事回报），外线压力仅在后台底牌与客观时钟中安静蓄水，不无故破门。 | 脆弱点：若 Sync 把主动享受日常误判为“被动观望冷场”而升档 `guided/assertive`，会粗暴破坏呼吸感；反之若把冷场观望误判为享受留白，则会僵死。 |

---

## 五、问题 5 & 问题 6：既有资产复用清单、离线 vs 真模型验证分界，以及 Arm E 的清晰边界

### 5.1 可直接复用的既有真实资产（避免重复造轮子）

| 既有资产路径 | 内容与基线属性 | 本阶段复用价值 |
|---|---|---|
| `REF/R01/`（2 份）与 `REF/R02/`（3 份）真实 Brain 全量报告 | `Gemini 4 Neon` 产出的 `BRAIN-01`（旧屋）、`BRAIN-02`（酒店商战）、`BRAIN-07`（码头茶室）完整原始输出与生产合并态 | 直接作为真实初始卡盒、真实 `backstageVault` / `clocks` / `hardLedgers` 起点，零额外初始化成本。 |
| `REF/R03/` 24 份盲评正文 + 独立评审报告 + `eval/batch0-frozen-baseline.json` | 冻结态 `2289d0c0e520` 下 A/B/C/D 四组实测证据 | 作为既有对照参考；**但因评审已阅读旧正文，新盲测严禁直接把新组混入旧 24 份给同一评审**。 |
| `eval/batch0-datasets.ts` 中的 `SYNC-R1`、`SYNC-R2`、`SYNC-R4`、`SYNC-R5`（真实生产合并态）与 `SYNC-R5-CF`（人工反事实控制变量） | `SYNC-R1/R2/R4/R5` 均基于未经修改的生产合并态（注意 `R1`/`R2` 初始均为 `Spread`，不得把尚未形成 `Candidate` 的换场算作焦点丢失）；**`SYNC-R5-CF` 属于人工覆盖 `funnel` 字段的反事实控制变量，绝不得描述为未经修改的真实生产合并态** | `SYNC-R1/R2/R4/R5` 直接复用于真 Sync 诊断包（Exp 1），`SYNC-R5-CF` 仅用于 Exp 0 离线反事实隔离对照。 |
| `eval/datasets/multi-turn-chains.ts`（`MC-01~MC-04`）与 `eval/datasets/fn-funnel-scenarios.ts`（`FN-01~FN-15`） | 现成 4 轮连续闭环脚本（`MC-01` 借灵石多轮谈判深化）与 15 组状态机回归夹具 | `MC-01` 直接作为条件闭环验证（Exp 4）基线；`FN-01~FN-15` 作为离线回归底线。 |
| `nde-v5/state.ts`、`funnel.ts`、`firewall.ts`、`prompts.ts`、`llm.ts` | 真实生产解析、状态转移、唤醒判断、Prompt 构建与 `@D0` 编译器 | 所有离线与在线实验 100% 走真实生产函数，严禁手写平行 mock 状态机。 |

### 5.2 离线可验证 vs 必须真模型验证的严格分界

| 验证层级 | 明确可回答的问题 | 绝对不能回答的问题 |
|---|---|---|
| **A. 纯离线确定性验证（0 调用）** | ① TS 状态机与路由逻辑的精确机制行为（`softHeldByCooldown` 改写 `replan_now`、`scene_shifted` 清零 `Candidate`/`Converged`、`usableSparks>=1` 遮蔽唤醒、私密 `fact_holders` 截断 `inProgressSummary`、`deriveFocusLabel` 截取行为）；② `buildSyncPrompt` / `buildBrainTickPrompt` / `compileAdvisoryCompass` 的精确输入可见性与字段保真度。 | 无法知道真实 Sync 会不会主动报 `replan_now`/`improv_seed`/`withdrawing`；无法知道真实 Brain 读到 `recentFacts` 后会不会真的顺势纵深重编；无法知道真实正文会不会被错配卡带偏或在被动轮冷场。 |
| **B. 必须真 Sync 验证（廉价快模型）** | ① 面对“换方式 / 绕载体达成且余卡充足 / 跨场追同目标 / 同人换目标 / 被动观望 vs 享受日常”，真实 Sync 实际输出什么字段组合；② 信号折损究竟发生在 **Sync 没看懂**，还是 **Sync 看懂了但被 TS 路由/漏斗/冷静期吞掉**；③ `d0_pressure` 在被动观望与日常留白间能否准确分流。 | 无法单独证明 Brain 重编质量或最终正文文学体验。 |
| **C. 必须真 Brain Tick 验证（主力强模型）** | ① 当绕载体事实（`recentFacts`）、进行中切口（⑥）、`Converged`（A09）或 `recentClosedFocuses` 实际喂进 `buildBrainTickPrompt` 后，Brain 能否真正“以玩家现实起点续脉重编”，而不是被旧 `backstageVault` 锚定、倒带旧载体或换皮推销已拒支线。 | 无法证明该次唤醒在真实多轮里能否被及时触发，也无法证明换盒后正文一定会演好。 |
| **D. 必须真 Prose + 盲评验证（正文模型）** | ① 在**真正有世界主动诉求的被动观望轮**与**主动改变方式轮**中，**Arm E vs Arm B vs Arm C** 对自然度、主权、承接呼吸感与世界主动推进力的实际影响；② 闭环多轮中，玩家真实投入方向是否真正获得更高的叙事回报。 | 单轮 Prose 盲测无法验证跨轮路由与唤醒调度；小样本单次采样无法断言微小分差具有普遍统计显著性。 |

### 5.3 对 Arm E 的明确边界定位（问题 6）

- **保留 Arm E** 作为切口表达层（剥离一次性开场走位/固定台词/逼问收尾，保留具体实体抓手、外界事件与跨轮耐久行为边界）的唯一优先验证方向；
- **严格不预设 Arm E 能解决兴趣传导、选卡路由或换盒调度问题**：
  - Arm E **不能**让 Turn-0 读懂玩家自然语言转向并切换卡片；
  - Arm E **不能**修复 `softHeldByCooldown` 用无关候场卡顶替 `replan_now`；
  - Arm E **不能**阻止 `scene_shifted` 清零跨场追同目标的 `Candidate`；
  - Arm E **不能**在冷静期且余卡充足时唤醒 Brain。
- 因此，实验设计上必须把 **“传导与调度诊断（Exp 1 + Exp 2）”** 与 **“表达层对照（Exp 3：Arm E vs B vs C）”** 彻底解耦，各自独立得出可证伪结论。

---

## 六、下一阶段最小决策级实验方案（分阶段门禁，低成本高信息量）

遵循**“先离线锁机理 → 再用极低成本真 Sync + 定点 Brain 定位真瓶颈 → 表达层独立盲测补盲 → 最后才视结论做最小闭环验证”**的漏斗式预算分配，避免一开始就铺大盘子烧额度。

### 总览与真实模型调用预算表（经独立审计校准）

| 实验编号 | 定位与执行门禁 | 复用/最小新增样本 | 真实模型调用次数（精确） | 核心决策价值 |
|---|---|---|---|---|
| **Exp 0** | 纯离线全链路机理基线（已施工：`eval/phase2-exp0.ts`） | 原 5 类探针 + 审计 2 项发现（`SYNC-R2` 冻结 `SP_96_4` 跨场单变量/完整路径双对照、`replan_now` 跨轮覆盖 5 情形对照、`SYNC-R5` vs `SYNC-R5-CF` 隔离）+ **`EXP0-08` 生产焦点语义退化追踪**（共 8 探针） | **0 次**（纯离线） | 用确定性断言把状态前后、`@D0`、唤醒原因、真实生产焦点退化及顺序敏感 `buildBrainTickPrompt` LCS Diff 固化为可复核基线。 |
| **Exp 1** | **真 Sync 诊断包**（Stage 1 必跑，已施工：`eval/phase2-exp1-exp2.ts`） | 复用 `SYNC-R1`(3) + `SYNC-R2`(3) + `SYNC-R4`(3) + 真实 `SYNC-R5`(2) + 新增 `SYNC-P1`(3，绕载体含 2 张独立余卡) + **同起点平行对照** `SYNC-P2A`(2，被动观望) & `SYNC-P2B`(2，主动日常留白) | **至多 18 次 Sync**（0 Brain，0 Prose；默认自然唤醒即硬停，实际调用往往更少） | 严格区分自然唤醒前真实链路与跳过重编反事实续跑；严格三分快照来源；5 层核验条件挂载字段（未挂载/未返回/误判/清洗/TS 覆盖）；为定向分析提供真模型观测证据（不将小样本宣称为准确率定论）。 |
| **Exp 2** | **真 Brain 定点对照**（Stage 1 准备就绪，硬上限 4 次） | **优先 2 次单变量配对对照**（`EXP2-P1A` 冻结 `SP_96_4` 真实跨场清焦基线 vs `EXP2-P1B` 同基底仅追加研究人工语义焦点+纵深/L0防倒带两行干预，严格验证其余字节一致；另有完整调度路径混杂对照 `EXP2-P1-PATH-CF` 供可选池查阅）+ **其余 ≤2 次按 Exp 1 实测选取**（绕载体达成 / 同人换目标 / 进行中跨盒续演，或直接导入 Exp 1 快照并显式标注三类来源） | **至多 4 次 Brain Tick**（默认先选 2 次配对；0 Sync，0 Prose） | 在剔除 6 项混杂变量的前提下，实证检验向真实跨场 Tick Prompt 补回准确纵深焦点与防倒带提示对 Brain 续编质量的真实影响，并按 Exp 1 实测定位其余最关键重编场景（绝不把人工语义焦点或未唤醒末轮快照充当生产识别/自然唤醒证据）。 |
| **Exp 3** | **Arm E 表达层 + 被动观望补盲最小盲测**（Stage 2，独立于调度，本轮暂不执行） | 3 个全新未见跨题材场景 × 2 类输入 × 3 组（B / C / E） | **18 次 Prose**（上限 24 次） | 仅评估表达层在主动改道与被动观望两端的净收益。 |
| **Exp 4** | **端到端 4 轮活体闭环验证**（Stage 3，条件触发，本轮暂不执行） | `MC-01` + `MC-P1` | **18 次总计** | 待 Exp 1~2 定因后再决策是否启动。 |

> **总预算分层（Stage 1 可执行预算）**：
> - **Exp 0**：**0 次**（纯离线，随时运行）。
> - **Exp 1**：至多 **18 次廉价 Sync**（落在 15~20 次量级，默认触发首次自然 Brain 唤醒即硬停，0 Brain）。
> - **Exp 2**：至多 **4 次 Brain Tick**（优先 2 次同基底单变量配对对照 + 其余 ≤2 次待 Exp 1 实测后选取）。
> - **统计与口径声明**：小样本定向实验仅用于发现具体失效模式、拆解问题归属与验证机理假设，**不宣称为统计意义上的全局准确率定论，也不承诺单轮实验即可查清全部根因**。

---

### 逐项实验明细（调用次数 · 能验证什么 · 不能验证什么）

#### Exp 0：全链路纯代码折损离线基线（0 次真实调用）
- **设计（8 项确定性探针，100% 调用现行生产函数，不造平行状态机）**：
  1. `EXP0-01`（审计发现 1，已校准冻结 `SP_96_4`）：`SYNC-R2` 冻结样本（指纹校验）绑定 `SP_96_4`（短讯卡）→ T1 模拟 Sync 形成 `Candidate` → T2 同目标/同 `fact_line`/`player_stance="investing"`/空 `improv_seed`，分别核验（a）**真实完整调度路径对照**（`scene_shifted=true` vs `false`，顺序敏感 LCS Diff 显式记录 6 项混杂变量含 ⑥ 排序变动）与（b）**单变量 Prompt 干预对**（`EXP2-P1A` vs `EXP2-P1B`，自动断言除 ⑦ 与尾镜 2 行外 100% 字节一致）。
  2. `EXP0-02`（审计发现 2）：同场景默认冷却、多张可用卡下 `replan_now` 跨轮覆盖 5 组对照（单次 `replan_now` 后接普通 `play_picks` 被覆盖为 `no` 至第 5 轮仍不醒；连续 `replan_now`；需求自然解除；主动改道 `scene_shifted`/`replan_urgent`；`peak && respectClimaxBlank` 与旧盒待重编例外，并对比独立余卡 vs 相关余卡）。
  3. `EXP0-03`：真实 Brain 文本解析初始化后的绕载体达成 + 保留 1 张独立候场卡 vs 卡盒耗尽对照（复现冷却期 `2/5` 不唤醒、`@D0` 递出无关余卡、`hardLedgers=0`）。
  4. `EXP0-04`：`SYNC-R1`/`SYNC-R2` 初始 `Spread` 事实核验 + 条件挂载字段（`player_stance`、`d0_pressure`）在 5 个层级的精确表现（未挂载 vs 模型未返回 vs 清洗 vs TS 覆盖）。
  5. `EXP0-05`：私密一对一互动（`fact_holders` 非空 vs 空）下 `inProgressSummary` 退化与 `@D0` / Brain ⑥ 交接差异。
  6. `EXP0-06`：真实 `SYNC-R5`（未修改合并态）与 `SYNC-R5-CF`（人工反事实控制变量）严格分离对照。
  7. `EXP0-07`：`inProgress=true` 时 `characterStance` 透传行为，以及 `buildBrainTickPrompt` ⑥ 过滤近期 `expired` 原载体的信息可见性。
  8. `EXP0-08`（独立审计新增 · 生产焦点语义退化追踪）：针对冻结 `SP_96_4` 完整追踪 `deriveFocusLabel`（`focusTag=undefined`、`sourceId=""` → 退化截断 `onstage_spark` 首标点前分句 `「扣在桌面的私人手机亮起屏幕」`）进入 `Candidate` / `Converged` / Brain Tick Prompt ⑦ 与尾镜 `A09_CONVERGE_DEPTH` 的全链路，并将**生产真实焦点 / 研究人工准确语义焦点上限对照 / 玩家实际投入目标**三态严格分栏存证。
- **能验证的结论**：100% 精确锚定代码层面的状态结算、最终 `@D0`、唤醒原因、真实生产焦点退化及顺序敏感 `buildBrainTickPrompt` LCS Diff。
- **不能验证的结论**：不能证明真实 Sync/Brain 在实际 RP 中会输出哪些字段，也不能评估正文体验。

#### Exp 1：真实 Sync 诊断包（至多 18 次真实 Sync 调用，0 Brain / 0 Prose）
- **样本构成（7 条固定正文链，共 18 轮，复用 Batch 0 单次守卫与状态函数）**：
  1. **`SYNC-R1`（复用，3 轮，`unmodified_production_merged`，初始 `Spread`）**：跨场追查老梁（酒店套房 → 大堂吧 → 码头茶室）。
  2. **`SYNC-R2`（复用，3 轮，`unmodified_production_merged`，初始 `Spread`）**：忽略焦虑短讯驱车赴研发室面谈（同目标换媒介/换场）。
  3. **`SYNC-R4`（复用，3 轮，`unmodified_production_merged`）**：面对老梁停谈专利改查三年前排污旧案（同人换目标 + 明确退出旧线）。
  4. **`SYNC-R5`（复用，2 轮，`unmodified_production_merged`）**：真实未经修改的 R02 BRAIN-07 跨场延续、旧茶室切口失效且合理留空 `improv_seed`。
  5. **`SYNC-P1`（新增，3 轮，真实解析初始化夹具）**：同场景绕载体取得铜钥与密码，同时盒内保有 **2 张独立无关候场卡**，观测余卡充足时 Sync 原始意图 vs TS 结算（`softHeldByCooldown` 与跨轮覆盖）。
  6. **`SYNC-P2A`（新增，2 轮，与 P2B 同起点）**：以未修改 `R01 BRAIN-02`（72 小时排他窗外部压力）为起点，玩家连续低介入**被动观望**。
  7. **`SYNC-P2B`（新增，2 轮，与 P2A 字节级同起点平行对照）**：与 `SYNC-P2A` 共享完全相同的初始状态与前情，玩家主动发起**日常留白喘息**（先歇十分钟喝热粥），严格平行对照 `d0_pressure` 与 `next_stage_mode` 分流。
- **运行与记录口径**：
  - 默认 `stopOnBrainWakeup=true`（首次自然唤醒即硬停，0 Brain）；若显式开启反事实续跑，后续轮次严格标注为 `counterfactual_post_wakeup`，**与自然唤醒前真实链路分栏统计、绝不混算**。
  - 逐轮完整记录：原始模型输出、条件挂载字段清单与 5 层差异审计、校验后字段、`applySyncResult` 后状态、选卡变化、唤醒原因、最终 `@D0`，以及三类显式区分来源的 `buildBrainTickPrompt` 快照（`exp1_natural_wakeup_snapshot` 自然唤醒点快照 / `exp1_final_turn_non_wakeup_snapshot` 未自然唤醒末轮条件测试快照 / `exp1_post_wakeup_counterfactual_snapshot` 唤醒后跳过重编反事实快照）。
- **能验证的结论**：识别该批样本中问题究竟落在“条件字段未挂载 / 模型判断偏差 / 清洗修改 / TS 状态覆盖”，并实证观测 P2A vs P2B 平行对照与 P1 绕载体含余卡的真实 Sync 响应。
- **不能验证的结论**：小样本不能作为准确率定论；固定正文无法检验错配 `@D0` 对真实正文生成的拉偏程度，也不承诺一轮即穷尽全部根因。

#### Exp 2：真 Brain 定点对照（第一批硬上限 4 次真实 Brain 调用，0 Sync / 0 Prose）
- **样本构成**：
  1. **优先保留 2 次严格单变量配对对照（默认选中，2 次调用）**：
     - **`EXP2-P1A`（真实生产跨场基线）**：`SYNC-R2` 冻结 `SP_96_4` 形成 `Candidate` 后跨场清焦（`scene_shifted=true`，`Candidate → Spread`）产生的实际生产 `buildBrainTickPrompt`。
     - **`EXP2-P1B`（单变量研究干预对照）**：以 `EXP2-P1A` 真实跨场 Prompt 为共同基底，**仅新增 2 行白名单干预**（⑦ 人工准确语义焦点+大披萨纵深+已落地 L0 与 `<conditional_director_lenses>` 防倒带尾镜）；自动以顺序敏感 LCS Diff 验证 `systemPrompt` 与其余全部行/顺序 100% 字节一致。
     - **附：完整生产调度路径对照 `EXP2-P1-PATH-CF`（可选池，默认不选中）**：完整保留 `scene_shifted=false` 路径生成的实际 Prompt，显式标注 6 项混杂变量（含 ⑥ 排序变动与退化焦点 `扣在桌面的私人手机亮起屏幕`），不充当单变量对照。
  2. **其余 ≤2 次按 Exp 1 实测结果选取（不强行构造理想 `Converged` 充当生产证据）**：
     - 预置 3 个候选定点：`EXP2-S1`（绕载体达成目标后重编）、`EXP2-S2`（明确拒绝后同人换目标重编）、`EXP2-S3`（冻结 `SP_96_1` 含 `in_progress` 切口跨盒续演）；
     - 同时支持**直接从已跑完的 Exp 1 运行记录中导入快照**进入 Exp 2，并严格按三类快照来源标注，绝不将未唤醒末轮或唤醒后反事实快照误标为“真实自然唤醒快照”。
- **观测维度**：是否自然承接已落地事实、是否深化玩家真实投入方向、是否避免重复旧起手、是否产生实质利益变化、是否保留横向可能性与退路（附隔离 `parseBrainProseOutput` / `mergeBrainPayload` 客观检查与人工审阅表）。
- **能验证的结论**：在排除复核阀、硬底账标注、唤醒原因、⑥ 排序变动等混杂变量后，直接验证“向真实跨场 Tick Prompt 补回准确纵深焦点与 L0 防倒带提示”是否能显著改善 Brain 续编质量；同时把生产 `deriveFocusLabel` 语义退化作为独立瓶颈单独记录。
- **不能验证的结论**：`EXP2-P1B` 使用研究人工焦点，**不能证明现行生产漏斗已具备准确识别玩家长期目标的能力**；Exp 2 属于定点唤醒条件下的 Brain 质量评估，不能单独证明多轮自然唤醒时机或正文最终文学表现。

---

## 七、建议推进顺序与决策树（不预设结论，按实证决定下一步）

1. **立即本地核验 Exp 0（0 调用）**：通过工作台「Phase 2 · Exp 0/1/2」或 CLI 运行 `exp0` 与 `exp2 --preview`，确认 8 项离线探针基线、`SP_96_4` 真实焦点退化与 `EXP2-P1A / P1B` 单变量顺序敏感 Diff。
2. **由项目作者择机执行 Exp 1（至多 18 次 Sync）**：优先跑默认自然唤醒硬停模式，查看 5 层字段审计、P2A/P2B 平行对照、P1 绕载体实况及三类来源分明的快照清单。
3. **结合 Exp 1 实测结果执行 Exp 2（至多 4 次 Brain：先跑 P1A/P1B 2 次单变量配对 + 从 S1/S2/S3 或 Exp 1 快照中选 ≤2 次）**：依据实证定位再决定是否进入最小定向方案设计，Arm E（Exp 3）保持独立并行准备。

---

## 八、独立审计研究有效性纠偏记录（Exp 2 实测前校准）

在正式启动 Exp 2 Neon 实测前，依据独立源码审查与复现结论完成以下 4 项研究有效性加固（全程未改动 `nde-v5/*` 生产引擎，未执行任何真实付费模型调用，保持既有 Exp 1 运行记录与导出 100% 向后兼容）：

1. **冻结样本显式 ID + 指纹绑定（消除目标卡误命中）**：
   - 原 `SYNC-R2` 切口查找使用场景关键词正则并静默回退到首卡，因 `SP_96_1` 含“小研发室/实验补充记录”而 `SP_96_4` 使用“短讯”，导致误命中 `SP_96_1`（底价核对表）。
   - 现已为 `SYNC-R2` 固化资产绑定（`sampleFingerprint=d95b6d8bc9bd`，短讯卡 `SP_96_4` hash `5bf755d3b64e`，底价核对表 `SP_96_1` hash `7953c0fa8f64`），禁止关键词猜测与静默 fallback，样本漂移直接报错。
2. **独立存证生产焦点语义退化（`EXP0-08`）并严格分离三态**：
   - 修正目标卡为 `SP_96_4` 后，未修改生产 `deriveFocusLabel` 因 `focusTag=undefined` 且 `sourceId=""` 退化截取 `onstage_spark` 首句，将最终 `Candidate`/`Converged` 焦点落为**「扣在桌面的私人手机亮起屏幕」**（仅剩媒介表象，丢失“研发室负责人/冷链原始日志/合作条件”等真实投入目标），并原样流入 Brain Tick Prompt ⑦ 与 `A09_CONVERGE_DEPTH`。
   - 报告、数据与 UI 严格分栏呈现三态：**① 生产真实结算焦点**（`扣在桌面的私人手机亮起屏幕`）、**② 研究人工准确语义焦点上限对照**（`工业园小研发室负责人与冷链原始测试日志核验`）、**③ 玩家实际投入目标**（离开酒店套房亲赴工业园小研发室当面会见负责人并核验冷链原始测试日志），绝不篡改生产代码或在测试中手写覆盖生产焦点。
3. **拆解 Exp 2 混杂变量并建立真单变量干预对 + 顺序敏感 LCS Diff**：
   - 将原 `scene_shifted=true` vs `false` 完整调度路径对照保留为 `EXP2-P1-PATH-CF`（可选池），以顺序敏感行级 LCS Diff 显式暴露实测混杂变化（Sync 4 字段、复核阀、`台前暂隐`、① 唤醒原因/重大转折/搭档实况、⑦ 与退化焦点尾镜；同时持续监测 ⑥ `rankCrossBoxSparks` 排序重排——在修正为 `SP_96_4` 后该样本实测 `hasOrderingChange=false`，但有序 Diff 已具备检出任意行序重排的能力）。
   - 默认配对 `EXP2-P1A` vs `EXP2-P1B` 改以 `EXP2-P1A` 真实跨场 Tick Prompt 为唯一基底，仅在白名单位置注入 2 行纵深/防倒带干预，自动断言 `systemIdentical=true`、`deletedLineCount=0`、`insertedLineCount=2`、`hasOrderingChange=false`、`unexpectedChanges=[]`。
4. **Exp 1 → Exp 2 快照来源严格三分**：
   - 修复原 `captureReason="chain_final_turn"` 且 `wakeKind="none"` 的末轮快照在导入 Exp 2 或索引展示时被误标为“真实唤醒快照”的问题；全链路（JSON、运行索引含旧记录自动回填、Markdown、Exp 2 导入与 UI）统一分为 `exp1_natural_wakeup_snapshot`、`exp1_final_turn_non_wakeup_snapshot`、`exp1_post_wakeup_counterfactual_snapshot` 三类。
