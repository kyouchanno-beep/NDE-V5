# Build B · 换场以后，玩家还在办哪件事？（V5.4 P1-A 并行修复与三轨离线对照）

- **基线**：`d2c2784`（未改动任何生产文件 `nde-v5/*`、旧目录或冻结包）
- **本轮交付物**：
  - 隔离源码补丁与三轨内存运行时：`scripts/focus-handoff/transforms.mjs`
  - 五主例 + 三反例 + 结构安全离线回放：`scripts/focus-handoff/replay.ts`
  - 候选运行时自动化测试：`scripts/focus-handoff/focus-handoff.test.ts`
- **诚实边界声明**：本轮为**全离线复现与单测（0 次真实 LLM / HTTP 调用）**。本文严格区分「(A) 发给模型的输入变了什么」「(B) 确定性状态与调度变了什么」「(C) 真实模型将来可能怎么改判（未调用模型，不声称已改善）」。所有主例与反例均从自然状态起步并走真实 `parseBrainProseOutput` / `mergeBrainPayload` / `incrementShownSparks` / `buildSyncPrompt` / `validateAndSanitizeSyncResult` / `applySyncResult` / `evaluateBrainWakeup` / `buildBrainTickPrompt` / `compileAdvisoryCompass`，手工构造的 Sync JSON 与 Brain 回包均在脚本与文中明确标明。

---

## 一、首屏对照：修复前后 Sync 核验行、Brain 交接行与玩家体感

### 1. Sync `player_stance` 核验行对照（主例 S2A · Brain 已合并更准焦点名「槐荫巷口退银托付」后）

`[离线复现·手工Sync/Brain]` F38 由路景卡头自然起手，F40→F42 自然升格 `Converged` 并真实穿盾唤醒 Brain（`shouldWake=true`），Brain 输出 `- [聚焦状态] 收束｜槐荫巷口退银托付` 并合入。合并完成后，下一轮 Sync 收到的核验对象：

- **修复前（`baseline`，`d2c2784`）**：
  > `【当前聚焦焦点】「傍晚槐荫巷口旧灯笼微晃，阿棠把油纸包揣进袖口，站在青石台阶旁等回话」（player_stance 核验对象：务必先核对【本轮玩家输入】，仅评估玩家本人对本焦点的真实态度，勿把同场谈另一件事或 NPC 单方面拉回算作持续投入；若玩家已明显抽身或转向别处，请优先选标有「低重力退路/换气切口」的卡平滑过渡，不必动辄 replan_urgent）`
  - 缺陷：`reconcileFunnelOnBrainMerge` 判为同一焦点合并（`keepSame=true`）后直接丢弃了 Brain 的更准焦点名，Sync 仍只能对着旧路景卡头判态，既无同线切口状态也无已落地事实，更未容许“已办完 / 仅留约定 / 拿不准”时按实填 `observing`。

- **修复后（`handoff_fix` 与 `handoff_fix_plus_shift_observe` 相同）**：
  > `【当前聚焦焦点】「槐荫巷口退银托付」；同线切口回执（仅表演出状态，不等于玩家仍想继续）：SP_38_1（已核销）「傍晚槐荫巷口旧灯笼微晃，阿棠把油纸包揣进袖口，站在青石台阶旁等回话」；同线已落地事实（仅表已发生，不等于玩家本人想继续）：F40: 阿棠在槐荫巷口拿出油纸包散银，请林砚设法帮忙退还米行 / F42: 林砚收下油纸包散银并向阿棠问清米行掌柜核账时辰，决定亲自去退银（player_stance 核验对象：务必先核对【本轮玩家输入】，分清“已发生/正文替说/NPC单方计划”与“玩家本人想继续”——仅玩家本人围绕本未完事项继续推进或换地点/换办法办理时填 "investing"；明确拒绝、撤回旧玩法或改道放弃填 "withdrawing"；同场忙另一件事或仅 NPC 单方拉回填 "uninvolved"；若事情已自然办完、仅暂定未来约定或材料不足拿不准，容许不确定按实填 "observing"，勿硬判 "investing" 或 "withdrawing"；若玩家已明显抽身或转向别处，请优先选标有「低重力退路/换气切口」的卡平滑过渡，不必动辄 replan_urgent）`

- **混合楼层与非事实过滤（反例 C1 / C2）**：
  - C1（同场书斋两件事：伙计摊开旧画轴 vs 玩家追问扬州家书）：修复版在保留 `fde1ef4` 全部核验文案的基础上，额外打出 `⚠️ 同楼层混有另一件事，严禁把整段混合事实绑给本观察对象`。
  - C2（同线混入 `fact_epistemic="plan"` + `fact_certainty="uncertain"` 的学徒未执行计划）：修复版将非事实句从 Sync 核验行中**彻底排除**，并提示 `同阶段主观判断/推测/NPC未执行计划已排除出兴趣依据`。

### 2. Brain `⑦` 焦点交接行对照

| 场景 | 修复前（`baseline`） | 修复后（`handoff_fix`） | 叠加换场续观（`handoff_fix_plus_shift_observe`） |
| --- | --- | --- | --- |
| **S2B 换办法正门退银拿回执离场**<br>(`scene_shifted=true`, `observing`, **真实唤醒**) | `⑦ 近期焦点松手记录：「傍晚槐荫巷口旧灯笼微晃，阿棠把油纸包揣进袖口，站在青石台阶旁等回话」已于 F44 经玩家主动转向安全退回多向铺开`（**用旧路景名，且无依据断言“玩家主动转向”**） | `⑦ 近期焦点松手记录：「槐荫巷口退银托付」已于 F44 因场景或阶段切换退出当前聚焦并退回多向铺开（依据：scene_shifted=true，本轮未见明确拒绝信号；旧舞台载体可能已失效，但是否已办完、改换做法、暂存未来约定或另有去向，请以近期正文与台账为准，勿臆断玩家已主动放弃）` | 同 `handoff_fix` |
| **S3 约好周五城南听戏后去茶楼喝茶**<br>(`scene_shifted=true`, `investing`, 无进行中切口, **真实唤醒**) | `⑦ 近期焦点松手记录：「城南戏台帷幕半拉...」已于 F16 经玩家主动转向安全退回多向铺开` | `⑦ 近期焦点松手记录：「周五城南戏台听开场锣」已于 F16 因场景或阶段切换退出当前聚焦并退回多向铺开（依据：scene_shifted=true...勿臆断玩家已主动放弃）` | 同 `handoff_fix`（**同样退出聚焦、作废旧后台卡**） |
| **S4 撤掉射箭赌约改邀夜游画舫**<br>(`withdrawing` + 新 `improv_seed`, **真实唤醒**) | `⑦ 近期焦点松手记录：「靶场风劲，沈岚拉满角弓...」已于 F26 经玩家主动转向安全退回多向铺开`（**且旧赌约 L1 卡漏网未作废、Brain 新名可绕开防重开！**） | `⑦ 近期焦点松手记录：「靶场射箭赌约提问」已于 F26 退出聚焦并退回多向铺开（依据：场记标记 player_stance=withdrawing；除非玩家后续主动重提，勿再反复推销旧线）`（**旧赌约 L1 立即 `expired`，原名+新名均锁防重开**） | 同 `handoff_fix` |
| **S1 窄木工坊移步河滩空地继续拆枪**<br>(`scene_shifted=true` + 同线 `in_progress` + `investing`, **真实唤醒**) | `(无 ⑦ 焦点交接行)`（Candidate 已被清空，旧舞台静音） | `(无 ⑦ 焦点交接行)`（**Track 1 零调度改动**，行为与 baseline 一致） | `⑦ 当前观察焦点（尚未收束）：正在观察玩家对「窄木工坊里木屑满地...」的兴趣（已见 1 轮信号，旧舞台已因换场静音，继续观察同一未完事项：F6: 林砚嫌木工坊太窄，带陈岳转移到河滩空地继续拆解未完的短枪招式）；保持多向铺开，同时保留自然二次接触机会，切忌提前锁线` |
| **旧档兼容（无 `exitReason` 的 V5.3.2/V5.3.3 存档）** | `⑦ 近期焦点松手记录：「旧档码头运货」已于 F10 经玩家主动转向安全退回多向铺开` | `⑦ 近期焦点松手记录：「旧档码头运货」已于 F10 退出聚焦并退回多向铺开（旧档记录未细分具体原因，请结合近期正文判断是换场、已办完还是主动转向）` | 同 `handoff_fix` |

### 3. 玩家能感到什么？（按确定性效果 vs 待真机验证分开讲）

1. **无需等模型配合、确定性代码立即可感知的变化**：
   - **撤掉旧玩法后不再被旧 L1 残留卡纠缠**：在 S4（撤掉射箭赌约另邀游船）中，原版因为 `cv.focus` 仍是旧路景卡头而 Brain 新发 L1 卡带了更准的 `focusTag: "靶场射箭赌约提问"`，导致玩家明确 `withdrawing` 后旧赌约 L1 卡竟然留在 `available`、且 Brain 用新名就能绕开重开保护。修复版通过别名集合（`aliases` / `exitedAliases`）立即把旧 L1 标为 `expired`，同时封死原名与新名两种单方面重开路径。
   - **主观揣测不再凭空立观察线**：纯 `fact_epistemic="belief"` 且无切口/即兴钩子的回合，修复版不再在 Spread 阶段强行塞入自由文本 Candidate（C2）。
   - **仅在 Track 2 开启时**：当玩家嫌原场地局促、带着同一未完切磋换到空地继续办（S1），旧木工坊舞台照常静音（不把木工坊场景带去河滩），但后台不会一刀把正在观察的未完事项清零；同时饭吃完结账（S5）、记下周五约定散场（S3）或仅有口头计划（C2）照旧立刻放手。
2. **属于“给模型的输入变准了”，实际体感待真机实玩验证的变化 `[待验推测]`**：
   - Sync 不再把路景描写当核验对象、也不再被同线 NPC 未执行计划误导；Brain 在玩家换办法办完或留约离场时，不再被一句硬编码的“经玩家主动转向”误导成“玩家讨厌这条线”。模型在真机中是否能据此少判错 `player_stance`、更自然承接未来约定与换办法收尾，**必须由实玩检验，本报告不提前宣称改善**。

---

## 二、问题根因追查（源码证据）

`[源码]` 按任务单沿 `nde-v5/funnel.ts` → `nde-v5/prompts.ts` → `nde-v5/state.ts` → `nde-v5/firewall.ts` 追查，确认四处结构性根因（对应 `[实玩引用]` `DOC/RESEARCH/顾问_两场比剑与换场复核.md` 中的两档复核现象）：

1. **身份、展示名与别名耦合（`nde-v5/funnel.ts:1790-1829`）**：
   - `reconcileFunnelOnBrainMerge` 命中 `keepSame === true` 时原样保留 `cur.converged.focus`（早期卡头路景），直接丢弃 Brain 给出的更清晰 `directive.focus`。
   - 后果有三：① Sync（`prompts.ts:1749`）、Brain `⑦`（`prompts.ts:1364`）与 A09 透镜（`funnel.ts:2125`）全停在路景卡头；② `retireExitedFocusSparks`（`state.ts:1991`）只拿单串 `exitedFocus` 匹配，漏杀挂着 Brain 新 `focusTag` 的旧深度卡（S4 实证）；③ `recentClosedFocuses` 只存单名，Brain 换用新名可绕开重开保护（S4 实证）。
2. **Converged 态 Sync 核验对象过于单薄（`nde-v5/prompts.ts:1747-1756`）**：
   - `converged` 仅输出裸焦点名 `「${focus}」`，没有绑定切口核销/进行中回执，没有同线已落地客观事实，未过滤 `belief` / `hypothesis` / `plan` / `uncertain`，没有同楼层混事警告，也未明示“办完/留约/拿不准可填 `observing`”。
3. **退出交接把三种不同事实压成同一句过度断言（`nde-v5/funnel.ts:1021,1067,1092` → `nde-v5/prompts.ts:1385-1398`）**：
   - `player_stance="withdrawing"`、`consumedSafeExit`、`scene_shifted=true` 三条路径在 `recentClosedFocuses` 中全写成 `outcome: "pivoted"`，没有区分依据；`prompts.ts:1393` 见到 `"pivoted"` 一律硬编码渲染为「经玩家主动转向安全退回多向铺开」。
4. **`focusTag` 通往台前 `@D0` 的真实路径（`nde-v5/state.ts:2573` → `nde-v5/firewall.ts:755`）**：
   - 当 `inProgress` 切口缺少新鲜 `inProgressSummary` 时，`firewall.ts` 会把 `sp.focusTag` 拼进 `@D0` 的「进行中承接」句。因此 `displayFocus` 仅存于 `FunnelFocusState` 供后端 Sync / Brain / 看板使用，**绝不**把幕后动机、`directive.reason` 或猜测偏好写入 `spark.focusTag`。

---

## 三、两套严格分离的隔离方案（可读、最小、可撤回）

所有补丁均写在 `scripts/focus-handoff/transforms.mjs` 中，通过 `replaceExactOnceStrict`（**仅允许恰好命中 1 次，0 次或 >1 次立即抛错**）在内存加载生产 `nde-v5/{types,funnel,prompts,state}.ts`，未复制漏斗，未改生产文件，未新增 Sync JSON 字段，未新增持久化设置，未延长 `72/68` 截字，未扩大字面重合阈值，未引入任何词表。

### 轨 1：`handoff_fix`（纯描述与退出交接修复，调度零改动）

1. **`types.ts`（向后兼容可选字段）**：
   - `FunnelFocusState` 新增可选 `displayFocus?: string`、`aliases?: string[]`。
   - `FunnelClosedRecord` 新增可选 `exitReason?: FunnelExitReason`（7 种确定性枚举：`player_withdrawing` / `safe_exit` / `scene_shifted` / `unengaged_timeout` / `brain_spread` / `brain_abort` / `directed_ended`）与 `aliases?: string[]`。
2. **`funnel.ts`（身份/别名与如实记录）**：
   - 新增纯辅助函数 `getFocusDisplayLabel` 与 `getFocusIdentityNames`；`sanitizeFunnelState` 无损兼容旧档。
   - `reconcileFunnelOnBrainMerge` 在同焦点 `converge` / `keep` 合并时采纳 `displayFocus` 并累计 `aliases`，**严守原身份 `cv.focus`、`enteredFloor`、`unengagedBoxes`、`engagedInCurrentBox`、`pierceConsumed` 绝不重置**。
   - 重开保护（`latestClosedMatch`）检查全部 `aliases`；`AdvanceFunnelSyncOutcome` 携带 `exitedAliases` 与 `exitedReason`。
   - `Spread` 无钩子自由文本立 Candidate 收紧为客观已确认 `fact`（排除主观 `belief`）。
   - A09 透镜与看板摘要改用 `getFocusDisplayLabel(cv)`。
3. **`state.ts`（别名退场与台前零泄漏）**：
   - `retireExitedFocusSparks` 与 `convergeDirectiveAccepted` 均按全部 `aliases` 匹配；不改动 `spark.focusTag` 赋值来源，不写入 `directive.reason` 或幕后动机。
4. **`prompts.ts`（有据核验与如实交接）**：
   - `buildSyncPrompt` 为 `converged` 与 `candidate` 统一通过 `collectSameLineGroundedFacts` 提取同线客观已确认 `fact`（严格剔除 `belief` / `hypothesis` / `plan` / `uncertain`），检测同楼层异事 `improvSeeds` 混事风险并明示警示，展示切口演出状态（明示 ≠ 想继续），并显式容许不确定时填 `observing`。
   - `buildBrainTickPrompt` `⑦` 交接行按 `exitReason` 分述事实依据；缺少 `exitReason` 的旧存档统一中性表述。

### 轨 2：`handoff_fix_plus_shift_observe`（轨 1 + 受控换场续观试验）

- 仅在 `funnel.ts` 增加一条**严格门控**的换场续观条件：当 `scene_shifted=true` 且**同时满足** `!consumedSafeExit` + `!isBreatherStage` + `playerStance === "investing"` + 客观已确认 `fact`（非 `plan`/`belief`/`hypothesis`/`uncertain`）+ 存在绑定该焦点的 `in_progress` 切口 + 本轮未核销该切口（`matchedConsumedSparks.length === 0`）：
  - `state.ts` **照常**将 `staleOnstageDirection = true`（撤掉旧场地舞台与旧场切口，保证“撤旧舞台”与“继续办同一件事”共存）；
  - 若当前在 `Candidate`：保持 `mode: "candidate"` 继续观察，**绝不借换场升格 `Converged`，绝不穿盾唤醒 Brain**；
  - 若当前在 `Converged`：暂不因纯换场误退 `spread`。
- 只要缺少上述任一硬证据（已核销吃完/办完、无 `in_progress` 的未来约定、降速/留白、非 `investing`、或非客观事实），**100% 回退到原版调度**。

---

## 四、全量三轨对照矩阵（五主例 + 三反例 + 结构安全核验）

`[离线复现·手工Sync/Brain]` 下表全部由 `node_modules/.bin/tsx scripts/focus-handoff/replay.ts` 实跑生成。

### 1. 五主例与三反例对照

| 编号与场景 | 运行轨 | 终态 `mode` | 旧舞台静音 (`staleOnstage`) | 关键卡片状态 | 真实自动唤醒 (`evaluateBrainWakeup`) | 防重开（原名 / 新名） | 核心差异 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **S1 换地点继续切磋**<br>（窄木工坊 → 河滩空地） | `baseline` | `spread` | `true` | `SP_2_1`: `available:in_progress` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | — | Candidate 被清空 |
| | `handoff_fix` | `spread` | `true` | `SP_2_1`: `available:in_progress` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | — | 与 `baseline` 调度完全一致 |
| | `handoff_fix_plus_shift_observe` | **`candidate`** | **`true`** | `SP_2_1`: `available:in_progress` | `true` (`scheduled_live_wakeup`·换场拓扑变化，**未穿盾**) | — | **旧舞台照旧静音，同一未完事项保留观察；Brain `⑦` 显式告知“旧舞台已因换场静音，继续观察同一未完事项”** |
| **S2A 换办法履约前**<br>（Brain 合并焦点名后） | `baseline` | `converged` | `false` | `SP_38_1`:`consumed`, `SP_42_1`:`available` | `false` (`offline_inspection_only`·0/5 冷却期) | — | Sync 仍看旧路景卡头，无证据锚点 |
| | `handoff_fix` | `converged` | `false` | 同上 | `false` (`offline_inspection_only`·0/5 冷却期) | — | Sync 改看「槐荫巷口退银托付」+切口回执+同线事实+允许 `observing` |
| | `handoff_fix_plus_shift_observe` | `converged` | `false` | 同上 | `false` (`offline_inspection_only`·0/5 冷却期) | — | 同 `handoff_fix` |
| **S2B 换办法履约后收尾**<br>（正门退银拿回执离场） | `baseline` | `spread` | `true` | `SP_42_1`(后门L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | — | Brain `⑦` 误称“经玩家主动转向”且挂旧路景名 |
| | `handoff_fix` | `spread` | `true` | `SP_42_1`(后门L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | — | Brain `⑦` 如实标 `scene_shifted=true` 且挂「槐荫巷口退银托付」 |
| | `handoff_fix_plus_shift_observe` | `spread` | `true` | `SP_42_1`(后门L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | — | 同 `handoff_fix` |
| **S3 记下未来约定后散场**<br>（约周五听戏 → 茶楼喝茶） | `baseline` | `spread` | `true` | `SP_14_1`(后台L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | 挡 / 挡 | 虽标 `investing` 但退出；Brain `⑦` 误称“主动转向” |
| | `handoff_fix` | `spread` | `true` | `SP_14_1`(后台L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | 挡 / 挡 | 退回 `spread`；Brain `⑦` 如实标 `scene_shifted=true` |
| | `handoff_fix_plus_shift_observe` | **`spread`** | `true` | `SP_14_1`(后台L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | 挡 / 挡 | **无进行中切口，哪怕 Sync 标 `investing` 也不留恋，安全退出** |
| **S4 撤掉赌注却另邀对方**<br>（放弃射箭提问 → 运河夜游） | `baseline` | `spread` | `true` | `SP_24_1`(赌约L1): **`available`（漏网！）** | `true` (`scheduled_live_wakeup`·换场拓扑变化) | 挡 / **未挡（漏洞！）** | **旧 L1 未作废，且 Brain 用新名可绕开重开保护** |
| | `handoff_fix` | `spread` | `true` | `SP_24_1`(赌约L1): **`expired`** | `true` (`scheduled_live_wakeup`·换场拓扑变化) | **挡 / 挡** | **旧 L1 立即作废，新船票 `improv_seed` 完整留给 Brain，`exitReason=player_withdrawing`** |
| | `handoff_fix_plus_shift_observe` | `spread` | `true` | `SP_24_1`(赌约L1): **`expired`** | `true` (`scheduled_live_wakeup`·换场拓扑变化) | **挡 / 挡** | 同 `handoff_fix` |
| **S5 吃完饭自然结束**<br>（面馆吃完结账出门） | 三轨一致 | `spread` | `true` | `SP_30_1`: `consumed` | `true` (`scheduled_live_wakeup`·切口耗尽补给) | — | **Track 2 绝不把已吃完的饭留成聚焦或穿盾** |
| **C1 反例 1 · 同场两件事**<br>（旧画轴 vs 扬州家书） | `baseline` | `spread` | `true` | `SP_2_1`: `consumed` | `true` (`scheduled_live_wakeup`·切口耗尽) | — | `observing`/`uninvolved` 均不升格；但 Sync 缺少混合楼层警示 |
| | Track 1 & 2 | `spread` | `true` | `SP_2_1`: `consumed` | `true` (`scheduled_live_wakeup`·切口耗尽) | — | **新增 `⚠️ 同楼层混有另一件事，严禁把整段混合事实绑给本观察对象`，并实跑 `fde1ef4` 缺省 stance 回归通过** |
| **C2 反例 2 · 没有可靠来源**<br>（`belief`/`plan`/`uncertain`） | `baseline` | `spread` | `true` | `SP_2_1`: `available:in_progress` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | — | Spread 纯 `belief` **误立 `candidate`**；Sync 未剔除 `plan` |
| | Track 1 & 2 | `spread` | `true` | `SP_2_1`: `available:in_progress` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | — | **纯 `belief` 保持 `spread`；Sync 剔除非事实计划句；Track 2 遇 `plan+uncertain` 拒绝换场续观** |
| **C3 反例 3 · 明确退出后 NPC 拉回** | `baseline` | `spread` | `true` | `SP_54_1`(桥税L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | 挡 / 挡 | 交接行不区分 `withdrawing` 与 `scene_shifted` |
| | Track 1 & 2 | `spread` | `true` | `SP_54_1`(桥税L1): `expired` | `true` (`scheduled_live_wakeup`·换场拓扑变化) | **挡 / 挡** | **`exitReason=player_withdrawing` + 双别名锁防重开** |

### 2. 结构安全、旧档兼容与 `live_scene` 共存核验

- **改名不重置未参与计数**：`unengagedBoxes=1` 时 Brain 用新名同焦点合并 → 三轨均递增至 `2` 并自动流产至 `spread`（候选轨补记 `exitReason="unengaged_timeout"`）。
- **旧存档兼容**：无 `exitReason` / `displayFocus` / `aliases` 的 V5.3.2/V5.3.3 存档无损通过 `sanitizeFunnelState`，Brain `⑦` 渲染为中性描述，不再误报“经玩家主动转向”。
- **`focusTag` 台前零泄漏**：故意清空 `inProgressSummary` 强制触发 `firewall.ts:755` 回落 `sp.focusTag` 路径，同时在 Brain `funnel_directive.reason` 写入哨兵秘文 `幕后动机_遗嘱暗格暗号X9` → `@D0` 仅展示台前安全名「槐荫巷口退银托付」，`focusTag` 与 `@D0` 泄漏数均为 `0`。
- **Directed 与冷却保护**：2 拍圆桌授权序列经历 `scene_shifted=true` 保持 `mode="directed"`；普通 Spread 第 1 轮（有可用切口）`evaluateBrainWakeup.shouldWake === false`，未穿盾。
- **与 Build A `v5-choice + live_scene` 共存**：`loadFocusHandoffRuntime({ mode: "handoff_fix_plus_shift_observe", withLiveScene: true })` 6 个目标文件全部精确命中 1 次（`types/funnel/prompts/state/llm/firewall` 各 `1`），S1 / S2A / S2B 结果全部一致，零锚点冲突。

---

## 五、三层变化拆分与词表/回退审计

### 1. 严格区分三层变化

1. **仅模型输入变了**：
   - Sync `converged` / `candidate` 核验行（改用 `displayFocus`、附同线切口状态与客观已确认事实、剔除非事实、补混合楼层警示、容许 `observing`）。
   - Brain `⑦` 焦点交接行（改用 `displayFocus`、按 `exitReason` 如实陈述依据、旧档中性表述、Track 2 提示旧舞台静音续观）与 A09 透镜标题。
2. **确定性状态与调度变了**：
   - **Track 1（`handoff_fix`）**：① 同焦点合并保存 `displayFocus` 与 `aliases`；② `retireExitedFocusSparks` 与 `latestClosedMatch` 按全别名生效（修复了 S4 中旧 L1 漏网与新名绕开防重开的真实漏洞）；③ Spread 无钩子自由文本排除主观 `belief`；④ 记录可向后兼容的 `exitReason`；**其余调度 0 改动**。
   - **Track 2（`handoff_fix_plus_shift_observe`）**：在 Track 1 基础上仅增加“未核销同线 `in_progress` + `investing` + 客观已确认 `fact` + 非退路/非降速”时的换场续观（`candidate` 不升格不穿盾、`staleOnstageDirection` 仍置 `true`）。
3. **模型将来可能怎么改判（未验证）**：
   - Sync 是否会减少对“换办法办完 / 留约散场 / 同场混事”的 `player_stance` 误判、Brain 是否会更贴合玩家真实去向写下一盒，**本轮未调用真实模型，均列为待实玩验证项，不作已改善声明**。

### 2. 词表审计与可撤回条件

- **新增词表数**：**0**（`scripts/focus-handoff/transforms.mjs` 无任何正则或关键词数组猜测意图/完成/约定；`focus-handoff.test.ts` 已加自动防线检查）。
- **既有代码巡查**：本轮修改锚点涉及的 `nde-v5/funnel.ts` 区域未依赖或扩充任何中文意图词表；`hasSemanticOverlap` 的字面重合门槛与 `72`/`68` 截字长度均原封未动。
- **独立回退条件**：
  - Track 1（`handoff_fix`）与 Track 2（`handoff_fix_plus_shift_observe`）通过单开关 `enableShiftObserve` 完全解耦。若真机实玩发现 Track 2 在“边走边聊但实际已不再想继续”的场合粘性偏高，可直接关闭 `enableShiftObserve` 退回纯 Track 1，不影响任何描述修复、别名退场与防重开保护；若需整套撤回，只涉及 `scripts/focus-handoff/` 独立工坊文件，生产代码当前零改动。

---

## 六、复现与回归验证命令（全部在最后一次编辑后实跑）

### 1. 运行三轨离线回放（查看完整修复前后 Prompt 与状态矩阵）

```sh
node_modules/.bin/tsx scripts/focus-handoff/replay.ts
```

### 2. 运行完整回归套件（`52/52` 通过，0 失败）

```sh
node_modules/.bin/tsx --test --test-concurrency=1 scripts/focus-handoff/*.test.ts nde-v5/focus-attribution.test.ts nde-v5/v533-p1-pizza.test.ts nde-v5/prerequisite-lifecycle.test.ts scripts/choice-evidence/*.test.ts scripts/choice-playtest/*.test.ts
```

- **明确区分哪些用例真正跑过候选运行时**：
  - `scripts/focus-handoff/focus-handoff.test.ts`（12 项）：全部直接跑在 `handoff_fix`、`handoff_fix_plus_shift_observe`（含 `withLiveScene: true`）候选运行时上，并与 `baseline` 同场对照；其中第 8 项在候选运行时内部直接重跑了 `fde1ef4` 同场异事/缺省 `player_stance` 归属回归。
  - 其余 5 个测试文件（40 项：`focus-attribution`、`v533-p1-pizza`、`prerequisite-lifecycle`、`choice-evidence`、`choice-playtest`）：跑在原版生产代码与 A 组运行时上，用以确认本轮施工零污染生产与 A 组资产，**不作为替代候选测试的依据**。

### 3. 剩余未决项（交顾问复核，本轮不扩写）

1. **真实模型在实玩中的实际判态率**：需在实玩包中结合真实 Sync / Brain 模型验证，新核验行与 `scene_shifted=true` 交接行是否切实降低误判，以及 Track 2 在连贯多场戏中的体感是否过粘或刚好。
2. **语义级“换办法办完”vs“换地点继续办”的细粒度区分**：当玩家既未核销旧卡、也未标 `in_progress`、仅在自由正文中换办法办完某事并离开时，后端不靠词表无法确定性分辨“办完了”与“留着以后办”——本方案诚实交给 Sync 的 `observing` 与 Brain 结合近期正文判断，不强造伪确定性状态。
