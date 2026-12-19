# NDE V5.3+ R04 Exp 1 实测跨案例诊断与离线反事实研究报告

> **证据基线**：`REF/R04/phase2-exp1-sync-P2E1_20261219204746_3fc7.json` 与 `.md`（DeepSeek Flash 真实 Sync 实测，14 次真实 HTTP 分发，0 Brain 调用）  
> **离线复现模块**：`eval/r04-exp1-study.ts` + `eval/r04-exp1-study.test.ts`（严格 0 HTTP，调用未修改的现行生产函数 `applySyncResult` / `evaluateBrainWakeup` / `compileAdvisoryCompass` / `buildSyncPrompt` / `buildBrainTickPrompt`）  
> **离线研究摘要指纹**：`24e6daeb30b73146`  
> **施工边界**：本轮不修改 `nde-v5/*` 生产引擎，不执行真实模型调用，不新建大型评估框架；待作者完成 Neon 配对 Exp 2 实测与独立审计后再决定生产改法。

---

## 一、跨案例六层归因总表（7 条链全量实证）

为避免把模型判断、Prompt 契约、卡盒供给与 TS 确定性结算混为一谈，本表将 R04 全部 7 条链的实测现象拆解到六个职责层：

| 链 ID | 实测现象摘要 | ① 模型判断（Flash） | ② Prompt 契约 | ③ 既有卡盒供给 | ④ TS 确定性结算 | ⑤ 事实与焦点传递 | ⑥ 最终 `@D0` |
|---|---|---|---|---|---|---|---|
| **SYNC-R5**（优先） | T1 拒进茶室转冷库外续谈，Sync 提 `replan_now+[]`，TS 塞回 `SP_102_5` 不唤醒；T2 老梁给 6h 空窗，A02 记 `gray_success`，Sync 却选退场卡 `SP_102_6` 覆盖 `soft→no` | T1 判断准确（作废 4 张茶室卡、识别仅剩退路、提 `replan_now`）；T2 A02 准确，但被迫在 `play_picks` 中选了冲突退场卡 `SP_102_6` | `activeSparks` 已标「低重力退路/换气切口」，但 `next_stage_mode` 缺“无合适新卡时的活跃局面自然续演”出口，迫使高投入谈判在 `play_picks` / `decelerate` / `replan_now` 间硬选 | T1 作废茶室卡后，仅剩 2 张 `isSafeExit` 可用；深度卡 `SP_102_3` 因 `requiresSparkIds=["SP_102_1"]` 被已过期前置阻断 | **核心故障点**：`remainingPlotSparks` / `autoFallbackPlotSparks` / `usableSparks` 均未区分 `isSafeExit`，导致 T1 `softHeldByCooldown` 自动塞回 `SP_102_5` 且拦截空盒唤醒；T2 `play_picks` 覆盖 `lastPartnerWakeDecision: soft→no` | `converged(focus=老梁动向)` 全程未变；A02 正确沉淀 `gray_success` 与六小时空窗边界 | T1 被强塞 `SP_102_5`；T2 出现**台前自相矛盾**：上方 `⚔️【局内行为边界】` 指导谈六小时空窗实测口径，下方 `active_direction` 却推 `SP_102_6`（“见好就收、各自散场”） |
| **SYNC-R1** | 连续三轮 `investing` 追查老梁冷链线，但 T2 Candidate 改名重置（`engaged=1→1`），T3 跨场直落 `spread` | 三轮均正确判 `investing`，T1/T2 均给出了高质量 `improv_seed`，T3 正确触发 `replan_urgent` + `scene_shifted=true` | 无明显契约故障 | 初始 Spread 盒 `SP_96_1..4` 均无 `focusTag`/`sourceId` | T3 正常唤醒 Brain（拓扑变化） | **核心故障点**：① T2 `hasSemanticOverlap(..., minGram=3)` 剥离共享实体 `老梁` 后，“港口”仅 2 字未达 3 字门槛，判定无重合而重置 `engagedTurns=1`；② Candidate 态遇 `scene_shifted=true` 无条件清焦，T3 唤醒 Brain Prompt 丢失大披萨纵深模式与已落地 L0 | T1/T2 递出旧套房卡（`SP_96_4`/`SP_96_1`），T3 正常进入 `replan_keep_blank` |
| **SYNC-R2** | T1 核销短信卡 `SP_96_4`、标 `SP_96_1` `in_progress`、输出工业园 `improv_seed`，焦点却退化为「扣在桌面的私人手机亮起屏幕」；T2 跨场清焦 | T1/T2 判断准确（`investing`、准确区分 `consumed`/`in_progress`、T2 准确 `replan_now`+`scene_shifted=true`） | 无明显契约故障 | 初始 Spread 盒 `SP_96_1..5` 均无 `focusTag`/`sourceId`，且 `onstage_spark` 首句均为道具/场景描写 | T2 正常因拓扑变化唤醒 Brain | **核心故障点**：`deriveFocusLabel` 优先级把无标签 `consumed`/`in_progress` 卡的首句截断排在 `improv_seed` 之前；反事实证明即使忽略 `SP_96_4`，`SP_96_1` 仍退化为「桌面摊开的底价核对表旁」；翻转 T2 `scene_shifted=false` 仍会以手机动作焦点收束并注入 Brain Prompt | T1 正常推 `SP_96_1`+`TR_96_1`；T2 正常进入 `replan_keep_blank` |
| **SYNC-R4** | 同面对老梁，玩家明确打断专利估值改查三年前排污签字经办人；T1/T2 却保持 `converged(老梁动向)` 并连续两轮重选旧门廊试探卡 `SP_102_1` | T1/T2 如实输出新 `improv_seed` 并更新 A02；但在“当前焦点=老梁动向”提示下仍判 `investing` 并反复挑 `SP_102_1`；T3 主动撤离判断准确 | **重要诱因**：`syncConvergedHint` 仅展示 `【当前聚焦焦点】「老梁动向」`，未附 `landedL0Summary`（虽 `recentFacts` 含前情，但焦点行本身呈纯人物伞状标签） | 卡盒面向冷链/专利私谈，无三年前排污经办人切口 | T1/T2 因 `play_picks` 维持冷却期不唤醒；T3 撤离后正常清焦并唤醒 Brain | **核心故障点**：① 焦点标签为人物中心标签（`老梁动向`）而非目标/关切标签；② `Converged` 状态机没有“同 NPC 换目标（新 `improv_seed` 偏离原 L0）”的迁移/重锚出口 | T1/T2 连续两次推过时的门廊试探卡 `SP_102_1`（“停在木拉门外暂不迈步”）；T3 正确进入 `replan_keep_blank` |
| **SYNC-P1** | T1 绕过旧账房暗格向夜班管事借到备用黄铜钥匙，Sync 标 `scene_shifted=true`，T1 即唤醒 Brain；**T2/T3 未执行** | T1 正确过期 `SP_20_1`、记入 confirmed 事实，但将移动至值班亭标为 `scene_shifted=true` | `scene_shifted` 对同场微位移 vs 真转场边界偏敏感 | `SP_20_3` 依赖 `SP_20_1+SP_20_2` | T1 依 `scene_shifted=true` 正常停机唤醒 | **覆盖边界声明**：T2（取密码）/T3（双条件开暗门且保留 2 张独立候场切口）均处于 `skipped_wakeup`（0 HTTP），**本次实测未覆盖绕载体双条件后段，不作越界推论** | T1 进入 `replan_keep_blank` |
| **SYNC-P2A**（正向基线） | 两轮被动观望，始终 `observing` + `guided` + `play_picks`，永不锁 `Converged`，不误唤醒 Brain | 两轮均准确判 `observing` + `guided`，世界温和抛球（`SP_96_2`+`TR_96_1`） | 运作良好 | 运作良好 | 运作良好（不误唤醒） | T1 曾短暂生成自由文本 Candidate（“周叙靠回沙发喝水听雨…”），T2 平滑回退 `spread`；属轻微噪声但未锁线 | 两轮稳健输出 `guided` 抛球 |
| **SYNC-P2B**（正向基线） | 同初始态下玩家主动要求停下公事吃面喘气；两轮 `investing` + `climax_blank` + `subtle`，围绕小约定自然收束，A02 静音 `HL_PATENT`，不唤醒 | 两轮准确判 `investing` + `climax_blank` + `subtle`，T2 准确设 `HL_PATENT.onstage_present=false` | 运作良好 | 运作良好 | `climax_blank` 正确护盾暂缓唤醒 | 两轮 `improv_seed` 含 3 字重合（`阳春面`），成功收束于「周叙与许岚当晚的小约定：不谈盛科也不看表」 | 温和留白 285 字，无外事打断 |

---

## 二、专题一（优先）：R5 退路卡（`isSafeExit`）与正常纵深资源混淆

### 2.1 实测与离线反事实证据链

在 `eval/r04-exp1-study.ts` 中，以 0 HTTP 直接复跑 R04 真实 `SYNC-R5` 输出并执行独立审计的两项反事实对照，全部精确复现：

1. **盒内真实可用态（R5 T1 结算后）**：
   - 可用非退路剧情卡（满足前置）：**0 张**（`[]`）。
   - 可用退路卡（`isSafeExit: true`）：**2 张**（`SP_102_5` 许岚短信回酒店、`SP_102_6` 老梁看表散场）。
   - 被前置阻断的深度卡：**1 张**（`SP_102_3` 冷库能耗与看仓筹码，因 `requiresSparkIds: ["SP_102_1"]` 且 `SP_102_1` 已被 T1 标为 `expired` 而无法解锁）。
2. **基线 T1**：Sync 真实输出 `next_stage_mode="replan_now"`, `d0_pick_ids=[]`，并在 `brief_for_brain` 中明确说明“盒内茶室切口已作废，仅剩两张退场卡”。但 `nde-v5/state.ts:1324-1335` 的 `remainingPlotSparks` / `autoFallbackPlotSparks` 仅过滤 `sp.sourceType !== "trace"`，未过滤 `sp.isSafeExit`。因此 `softHeldByCooldown` 触发，TS 将 Sync 的 `replan_now + []` 强制改写为 `nextD0Action="pick"`, `nextD0PickIds=["SP_102_5"]`；同时 `evaluateBrainWakeup`（`state.ts:3142-3145`）的 `usableSparks` 同样计入 `isSafeExit`，认为卡盒仍有 2 张弹药，在冷却期 `1/5` 内拒绝唤醒。
3. **基线 T2**：玩家继续追问排期窗口，老梁交出“下周二夜间六小时冷库空窗”，A02 准确记为 `gray_success` 并更新 `onstage_boundary`。但 Sync 在 `next_stage_mode` 五选一契约下缺少“无新卡自然续演”选项，在 `play_picks` 下被迫从仅剩两张退路卡中选了 `SP_102_6`。TS 结算随之将 T1 挂起的 `lastPartnerWakeDecision="soft"` 覆盖回 `"no"`，最终 `@D0` 在 `active_direction` 模式下同时输出“可围绕六小时空窗谈实测口径”（A02）与“见好就收、各自散场”（`SP_102_6`）。
4. **独立审计反事实复现 1（`cfRemoveSafeExitsT1`）**：仅移除 `SP_102_5` / `SP_102_6` 后，用原样真实 T1 Sync 输出结算：`settledAction="keep_blank"`, `settledPickIds=[]`，`evaluateBrainWakeup` 直接返回 `shouldWake=true`（`卡片盒内剧情切口已全部用尽（已历 1 轮），唤醒总编剧补给`）。
5. **独立审计反事实复现 2（`cfT2ForceReplanNow` / `cfT2ForceEmptyPlayPicks`）**：在保留退路卡的前提下，即便手工将 T2 Sync 输出改为 `replan_now + []` 或 `play_picks + []`，生产 TS 在冷却期 `2/5` 内**仍然**通过 `autoFallbackPlotSparks[0]` 自动塞回 `SP_102_5`，且 `shouldWake=false`。证明单改 Prompt 无法根治 TS 自动兜底污染。

### 2.2 退路卡的六项职责拆分

R5 暴露的核心问题不是“退路卡本身有害”，而是现行系统把六件完全不同的事情混成了一个布尔池（`sourceType !== "trace"`）：

| 职责维度 | 问题定义 | 合理边界与判断准则 | R04 实测反例 / 正例 |
|---|---|---|---|
| **1. 可供玩家选择** | 退路卡是否应保留在盒中，允许在适当时机被显式选用？ | **必须保留**。玩家主动收尾、暂缓表态、换线回酒店时，退路卡是平滑过渡而非硬切的关键资产。 | 正例：`SYNC-R4 T3` 玩家主动告退（`withdrawing`），Sync 显式选 `SP_102_5`（退路卡）非常自然；**严禁粗暴删除/全局屏蔽退路卡**。 |
| **2. 适合此刻主动推荐** | Sync 此刻是否应该把退路卡放进 `d0_pick_ids` 主动推荐给正文？ | 取决于**当前态势与玩家意向是否匹配该退路卡的 `trigger_hint`**。通常在 `withdrawing`、阶段已落定需要换气、或玩家犹豫收尾时推荐；但**不机械等同于“`investing` 就绝对不能用退路卡”**（例如玩家主动投入“暂时撤回酒店核对数据”这一行动，本身就契合 `SP_102_5`）。 | 反例：`SYNC-R5 T2` 玩家正追问实测窗口、老梁刚亮出六小时空窗，此时推荐 `SP_102_6`（“五分钟将至、各自散场”）直接违背台前既成推进。 |
| **3. 能否参与 TS 自动兜底** | 当 Sync 提出 `replan_now` 或 `d0_pick_ids=[]` 时，TS 的 `autoFallbackPlotSparks` 能否擅自抓一张 `isSafeExit` 顶替普通剧情切口？ | **绝对不能**。TS 确定性兜底不知道台前语义，把“换气/退场卡”塞进 `softHeldByCooldown` 或空选回退，本质上是系统替玩家按了退场键。 | 反例：`SYNC-R5 T1` 及反事实 `cfT2ForceReplanNow` / `cfT2ForceEmptyPlayPicks`，三次均把 `SP_102_5` 强塞进 `@D0`。 |
| **4. 能否证明卡盒仍支撑纵深** | `evaluateBrainWakeup` 计算卡盒是否耗尽（`usableSparks`）时，退路卡能否算作“仍有纵深推进弹药”？ | **不能作为纵深推进弹药计入**，但也要严格区分“无纵深新卡”与“必须立刻强制唤醒 Brain”——**不可改成“只剩退路卡就一律强醒”**。 | 若处于冷却期内且台前已有活跃 A02/既成局面可自然续演（如 R5 T2），不必强醒；但若玩家仍在纵深推进且 Sync 明确提出 `replan_now` 且无续演支撑，退路卡不应充当拦截唤醒的“假弹药”。 |
| **5. 无新切口时局面能否续演** | 当盒内无合适非退路新卡时，系统是否只有“塞退路卡”或“立刻换盒”两条路？ | **不是**。只要当前已有清晰的公开局面、角色关切、A02 行为边界或 `inProgress` 进展（如老梁刚给六小时空窗等待周叙定口径），完全可以**零新卡自然续演**（见第四节）。 | 实证：`SYNC-R5 T2` 的 A02 `onstage_boundary` 与 `chips_note` 自身已足够支撑多轮高质量谈判。 |
| **6. 何时重编 vs 自然续演** | 什么条件下值得花一次 Brain 唤醒换盒，什么条件下更适合沿已有信息自然续演？ | **值得重编**：① 场景/拓扑/参与方已发生实质翻篇导致旧宏观风向与人物配置失效（如 R1 T3、R2 T2、R4 T3）；② 当前盒内纵深弹药已空且现有局面/A02 已无继续拉扯余地，或冷却期已满且持续存在未兑现的 `soft` 换盒诉求。<br>**适合自然续演**：① 仍在同一活局内围绕已落定的新筹码/新问题深度拉扯（如 R5 T2 谈六小时实测口径、人力与能耗成本）；② 尚未出现原地复读或信息真空。 | 兼顾成本与沉浸：避免 R5 T1 刚过 1 轮就频繁打断重编，也避免把 R5 T2 逼进退场卡死角。 |

---

## 三、专题二（并行）：焦点语义质量与连续性

### 3.1 R1 / R2 / R4 实证根因追踪

1. **`SYNC-R1`（同一目标跨新线索推进 → T2 改名重置 + T3 跨场清焦）**：
   - T1 Candidate 焦点为 `「老梁接完一通电话后未等任何人便打车往港口方向离开」`（`engagedTurns=1`）。
   - T2 玩家致电旧识查老梁车牌与通行副卡，拿到冷库排期与十点半码头茶室线索，Sync 明确 `player_stance="investing"` 并输出新 `improv_seed`。
   - 失败点在 `nde-v5/funnel.ts:1012-1019`：`hasSemanticOverlap(..., minGram=3)` 为防止实体共现误匹配，将 `fact_involved` 中的 `老梁`/`周叙` 剥离；剩余正文里，T1 的“打车往**港口**方向离开”与 T2 的“致电**港口**冷链调度旧识”仅有 **2 字重合（`港口`）**，未达到 `minGram=3` 门槛。TS 因此判定“玩家换了焦点”，将 Candidate 替换为 T2 新 `improv_seed` 并把 `engagedTurns` 重置回 `1`。
   - T3 玩家直奔码头茶室堵住老梁（第 3 轮连续 `investing`），因 `scene_shifted=true`，`funnel.ts:1032` 对 Candidate 执行无条件清焦回 `spread`（注意：`Converged` 态在 `funnel.ts:921` 尚会检查 `matchedConvergedImprov`，而 `Candidate` 态无此对称检查）。结果 Brain 在 T3 唤醒时的 Prompt **缺失大披萨纵深模式与已落地 L0**（`t3BrainPromptHasBigPizzaDepth=false`, `t3BrainPromptHasLandedL0=false`）。

2. **`SYNC-R2`（焦点系统性退化为演出载体首句 + 跨场反转仍锁错焦点）**：
   - T1 中 Sync 核销 `SP_96_4`（手机短信）、标记 `SP_96_1` `in_progress`（核对折损页）、并输出精准的 `improv_seed`（`周叙盘算亲跑工业园核对研发室口径（未成行）`）。
   - `deriveFocusLabel`（`funnel.ts:390-450`）优先级为：`consumedPlotSparks` → `inProgressPlotSparks` → `improv_seed` → `fact_line`。因为 Spread 初始盒的 `SP_96_4` 与 `SP_96_1` 均无 `focusTag`/`sourceId`，`deriveFocusLabel` 对 `onstage_spark` 执行首逗号截断：
     - 生产实际（命中 `SP_96_4`）：**`「扣在桌面的私人手机亮起屏幕」`**（纯道具/载体动作）；
     - 离线反事实 A（清空 `consumed_spark_ids`，仅留 `in_progress SP_96_1`）：退化为 **`「桌面摊开的底价核对表旁」`**（纯位置/道具旁白）；
     - 离线反事实 B（跳过无标签载体首句，回落 `improv_seed`）：得到 **`「周叙盘算亲跑工业园核对研发室口径（未成行）」`**（准确反映玩家真实关注方向）。
   - 离线反事实 C（`cfT2SceneShiftedFalse`）：保持 T1 真实状态不变、仅翻转 T2 `scene_shifted=false` 时，`hasSemanticOverlap` 借助 T1 `evidenceExcerpts` 中的“小研发室/负责人/工业园”判定 T2 与 Candidate 重合，**晋升 `Converged` 并唤醒 Brain，却把已退化的 `cand.focus`（「扣在桌面的私人手机亮起屏幕」）原封不动写进了 `buildBrainTickPrompt` 的大披萨纵深模式指令里**（`brainPromptContainsDegradedPhoneFocus=true`）。这说明仅修跨场清焦而不修焦点语义源头，反而会把错误焦点放大固化。

3. **`SYNC-R4`（同 NPC 显式切换目标 → 人物伞状焦点锁死 + 重复推旧门廊卡）**：
   - R4 初始即处于 `converged(focus="老梁动向", unengaged=0)`，L0 记录的是港口冷链排期与幕后资方线。
   - T1/T2 玩家明确打断专利估值话题，推出“三年前三号冷库违规排污整改回执照片”并追问“当年签字兜底的经办人去哪了”。
   - 三重原因叠合导致锁死：
     1. 焦点本身是**人物伞状标签**（`老梁动向`），无法区分“追老梁的冷链排期/资方”与“追三年前排污签字经办人”；
     2. `buildSyncPrompt` 的 `【当前聚焦焦点】` 行仅渲染 `「老梁动向」`，**未挂载 `landedL0Summary` 简述**（`t1SyncConvergedHintLineShowsLandedL0=false`），Sync 看到玩家仍在和老梁硬碰硬，自然判 `player_stance="investing"`、`scene_shifted=false`；
     3. `funnel.ts` 的 `Converged` 状态机在 `scene_shifted=false` 且 `player_stance !== "withdrawing"` 时，完全没有“新 `improv_seed` 与原 L0 目标发生实质偏离”的检测或软切换机制，且盒内无排污线新卡，Sync 只能连续两轮重选已不合时宜的旧门廊试探卡 `SP_102_1`。

### 3.2 四类核心场景的统一视角与字段复用原则

把 R1、R2、R4、R5、P2A、P2B 放在同一坐标系下，可以清晰区分四层容易混淆的概念：**人物（谁在场）≠ 地点（在哪儿）≠ 物件/演出载体（通过什么动作或道具引出，如手机亮屏、底价表旁）≠ 玩家持续关切/当前局面方向（玩家真正在追什么或经营什么）**。

四类典型场景应共享同一套不依赖案例正则、不新增常驻 Sync JSON 字段的判断逻辑：

| 场景类别 | 对应案例 | 现有可用信号（零新常驻字段） | 目标表征与迁移原则 |
|---|---|---|---|
| **1. 同一目标跨地点/跨媒介/新线索推进** | R1（大堂吧→致电调度→码头茶室）、R2（套房核对→驱车工业园） | `improv_seed`、`fact_line`、`inProgress` 卡、跨轮一致的 `player_stance="investing"`、`evidenceExcerpts`、共享非主角实体 | 焦点应锚定在“持续关切/目标推进”而非单轮载体首句；当 `player_stance="investing"` 且连续出现结构化推进（`improv_seed` / 共享非主角实体+同向线索）时，不应因 2 字词未达 3 字 n-gram 而清零 `engagedTurns`，也不应在 Candidate 跨场奔赴目标地时无条件丢弃已积累的投入证据（至少应作为“跨场延续焦点上下文”而非彻底失忆传给 Brain）。 |
| **2. 同 NPC 但目标切换** | R4（面对老梁：从专利/冷链排期切换为追查三年前排污经办人） | `syncConvergedHint` 附带紧凑 L0 目标摘要、`improv_seed`、A02 `chips_note` / `backstage_verdict` | 只要焦点带上原目标摘要（而非裸人物名“老梁动向”），Sync 与 TS 就能分辨“仍在推进冷链谈判”与“借同一次会面切入新调查目标”；若连续两轮 `improv_seed` 指向原 L0 之外的新议题且未消耗任何原焦点切口，应允许焦点重锚或进入自然续演/换盒，不再机械重复推旧门廊卡。 |
| **3. 旧目标结束后转入新收益机会** | R4 T3（放弃私谈→次日查港务旧档）、R5 T2（离开茶室→谈出六小时实测空窗） | `consumed_spark_ids` / A02 `status`（`invalidated`/`resolved` vs `gray_success`）、`scene_shifted`、`improv_seed` | 旧目标结束（如 A02 失效或玩家撤离）应干净退出旧 Converged，同时把最新 `improv_seed` / `fact_line` 保留给下一盒 Brain 作为新起点；若在原博弈中衍生出新收益筹码（如 R5 T2 六小时空窗），属于同一活局的纵深推进，应靠 A02 边界与 `improv_seed` 承接，不因退路卡干扰而中断。 |
| **4. 主动日常投入 vs 被动观望** | P2B（吃面小约定）vs P2A（靠沙发听雨观望） | `player_stance`（`investing` vs `observing`）、`improv_seed`、`next_stage_mode`（`climax_blank` vs `play_picks`）、`d0_pressure` | **硬守恒**：`observing` 绝不生成高权重焦点或锁定 `Converged`（甚至应考虑 `observing` 不必产生自由文本 Candidate 噪声），世界维持 `guided` 温和抛球；主动日常 `investing + improv_seed + climax_blank` 继续允许温和收束并免受 Brain 唤醒打断。 |

**对既有字段复用的优先结论**：
- **优先改 `deriveFocusLabel` 的信息源优先级，而非新增字段**：当切口卡本身拥有明确的 `focusTag` 或 `sourceId`（Brain 显式赋予的主题标签）时，优先采用；但当 Spread 切口卡**缺少 `focusTag` 且缺少 `sourceId`** 时，不应拿 `onstage_spark` 的首句描写（极高概率是环境/道具/载体起手句，如“扣在桌面的私人手机亮起屏幕”、“桌面摊开的底价核对表旁”）压过 Sync 本轮提炼的 **`improv_seed`** 或 **`fact_line`**！
- **优先丰富 `syncConvergedHint`（仅在 `mode === "converged"` 时稀疏挂载）**：在 `【当前聚焦焦点】「...」` 后附上极短的 `landedL0Summary` 摘要（例如 ≤80 字），让 Sync 知道“聚焦的是哪件事，而不只是哪个人”，0 新增 JSON 字段，且在 `spread` 态严格保持 0 字节开销。

---

## 四、专题三：“当前局面自然续演”机制研究

### 4.1 为什么 R5 T2 证明系统需要“无新卡但活跃续演”路径

在 `SYNC-R5 T2`，盒内所有茶室切口已作废、`SP_102_3` 被过期前置锁死、仅剩两张退路卡；但台前局面**根本没有冷场或卡死**——老梁刚刚亮出“下周二夜间六小时冷库空窗”，A02 已精确沉淀筹码与台前行为边界，玩家正在追问实测窗口，下一轮自然要围绕实测口径、人力、能耗账与保密条件继续交锋。

我们对 R5 T2 离线对比了 5 种 `@D0` 渲染模式（实证数据来自 `eval/r04-exp1-study.ts` 的 `cfT2D0Modes`）：

| `@D0` 模式 | `stageMode` | 选中卡 | 字符数 | 保留 A02 六小时空窗边界 | 保留规则重力 | 保留宏观气压与防复读提示 | 含冲突退路卡 | 含降速/降温措辞 | 综合适配度（R5 T2 活跃谈判） |
|---|---|---|---|---|---|---|---|---|---|
| **生产现行**（`play_picks + SP_102_6`） | `play_picks` | `["SP_102_6"]` | 890 | ✅ | ✅ | ✅ | ❌ **是** | 否 | **严重自相矛盾**（A02 谈空窗 vs 卡片催散场） |
| **`decelerate`**（`tabletop_profile`） | `decelerate_c` | `[]` | 399 | ❌ **丢失** | ❌ | ❌ | 否 | ❌ **是**（“不必急于拉爆大冲突”） | **错误降级**（把高价值博弈压成静场侧写且丢掉 A02） |
| **`climax_blank`** | `climax_blank` | `[]` | 310 | ❌ **丢失** | ❌ | ❌ | 否 | 否 | **丢失底账约束**（专为高潮/温存设计，会静音 A02 行为边界） |
| **`replan_keep_blank`** | `replan_keep_blank` | `[]` | 392 | ✅ | ❌ | ❌ | 否 | 否 | 保留了 A02，但绑定“已标旧盒待重编”语义，且丢失规则重力与防原地复读指引 |
| **零卡活跃 Header**（`firewall.ts` 既有分支） | `play_picks`（0 卡） | `[]` | 599 | ✅ | ✅ | ✅ | 否 | 否 | **高度契合**：同时保留 A02 六小时空窗边界、关系分寸、规则重力、宏观气压与“若交锋正酣请转换切入角度推进新进展”，零冲突卡、零降级 |

### 4.2 关键发现与三层语义区分

**核心架构发现**：`nde-v5/firewall.ts` 实际上**已经内建了“零新卡但保留完整活跃 Header + A02 行为边界”的渲染通路**（`hasStageCues === false && !isKeepBlank && !isDecelerate`）！R5 T2 之所以走不到这条通路，纯粹是因为两处人为封堵：
1. `buildSyncPrompt` 中 `play_picks` 要求“盒子里至少有 1 张卡能无违和接上”，没有告诉 Sync“当现有局面与 A02 边界自身已足以续演且盒内无合适非退路卡时，允许不选新卡继续推进”；
2. `applySyncResult`（`state.ts:1392-1412`）把 `play_picks + d0_pick_ids=[]` 一律视为异常，强制塞入 `autoFallbackPlotSparks[0]` 或转 `replan_now`。

在设计自然续演机制时，必须把三件事严格分开，避免正文误读为“世界躺平”或“进入温存留白”：

1. **为什么不推新卡**：不是因为剧情停了，而是因为**盒内现存切口（尤其是退路卡或已过时场景卡）与当下活局不匹配**；硬塞无关卡会破坏连贯性甚至制造 A02 与切口卡的正面冲突。
2. **为什么不打断玩家**：玩家正沿着明确意图与既成筹码主动推进，既不需要 `decelerate` 叫停节奏，也不需要每轮动辄唤醒 Brain 重编打断沉浸。
3. **为什么仍需世界 / NPC 主动回应**：不推新事件切口 **绝不等于** NPC 变成顺从应声虫。台前既有信息已能提供充分的回应支点（无需新建“局面引擎”或常驻新模型）：
   - **A02 `⚔️【局内行为边界】`**（最高杠杆）：如 R5 T2 已精准给出“可围绕六小时空窗谈实测口径、人力与夜间能耗成本，问及身后买家或具体出价仍以生意规矩和时限挡回”；
   - **`⚖️【关系与分寸】` 与 `⛰️【规则与成长重力】`**（既有 `@D0` Header）：约束人物立场与时间/利益代价；
   - **`🌊【宏观气压】` 防停滞提示**：既有规则已含“若交锋正酣仍在中途，请转换切入角度或摩擦层面推进新进展，避免原地重复同一争执”；
   - **已有 `inProgressSummary` / 近期已落定公开事实**：若存在半途拉扯的 `inProgress` 切口，直接复用现有 `inProgressSummary` 续演；若无（如 R5 T2 的纯 A02 活局），则由零卡活跃 Header 的引导语从泛泛的“顺应当下互动自然推进即可”微调为明确表达“本轮不投放额外新切口，请依托当下已建立局面、角色关切与局内行为边界，让在场角色按自身利益与筹码自然接招、反提条件或推进实质分歧”。

> **附带观察（宏观气压微地名残留）**：在 R5 T2 的 `zero_card_active_header` 输出中，`🌊【宏观气压】` 仍保留上一盒写入的“深夜码头冷雾漫过茶室门廊”（玩家已移步百米外冷库值班亭外）。在微位移续演场景中，其副作用远小于强塞 `SP_102_6`，但应在 `@D0` 引导语中保持“以当前正文实景为准、不回拉旧微地点”的低侵入原则，待冷却期满或真正换盒时再由 Brain 刷新。

---

## 五、正向基线保护与 P1 覆盖边界声明

### 5.1 不可回退的正向基线（硬回归守恒）

任何后续改动都必须以 `SYNC-P2A` 与 `SYNC-P2B` 的实测表现为硬回归门禁：

1. **`SYNC-P2A`（被动等待观望）**：
   - 必须保持 `player_stance="observing"`、`d0_pressure="guided"`、`next_stage_mode="play_picks"`；
   - 绝不能锁死进入 `Converged`，绝不能误唤醒 Brain；
   - 附带可改进小点：T1 在 `observing` 下仍短暂生成了自由文本 Candidate（`周叙靠回沙发喝水听雨、不碰报价表与手机`），虽在 T2 干净回落 `spread`，但若后续限制 `observing` 不凭纯自由文本起 Candidate，可更干净且不伤及世界抛球。
2. **`SYNC-P2B`（主动日常喘息）**：
   - 必须保持 `investing + climax_blank + subtle`，不塞外部剧情炸弹；
   - 必须保持围绕二人小约定自然收束且受 `climax_blank` 护盾保护不被 Brain 唤醒打断；
   - 必须保持 A02 对无关暗战（`HL_PATENT`）的台前静音能力（`onstage_present=false`）。

### 5.2 `SYNC-P1` 覆盖边界诚实声明

在 `P2E1_20261219204746_3fc7` 中，`SYNC-P1`（老宅金库绕载体双条件 + 2 张独立候场切口）：
- **仅执行了 T1（F22）**：Sync 正确过期原载体 `SP_20_1`、将备用黄铜钥匙记为 confirmed 事实，但将“转向值班亭”标为 `scene_shifted=true`，导致 T1 触发拓扑变化自然唤醒 Brain；
- **T2（F24 记下密码）与 T3（F26 双条件集齐开金库暗门）均为 `skipped_wakeup`（0 HTTP）**；
- **结论边界**：本次 Exp 1 实测**未覆盖**“绕载体双条件满足 + 保留 2 张独立候场切口 + 冷却期内”的真实模型响应，报告与测试中均明确标为未覆盖，不据此推断后段行为。

---

## 六、可比较的整体改进路线（供 Neon Exp 2 与独立审计后决策）

以下给出三条定位清晰的整体路线（均严守：不加新设置、不加独立局面引擎、不加常驻模型调用、不加常驻 Sync JSON 字段、不用案例关键词正则）。

### 路线 A：最小止血型（退路卡自动兜底解耦 + 无标签载体焦点纠偏）

- **核心改动**：
  1. **TS 退路卡解耦（`nde-v5/state.ts`）**：`autoFallbackPlotSparks` 严格排除 `isSafeExit === true`（允许 Sync 显式选退路卡，但 TS 永远不拿退路卡当自动兜底弹药）；当 `softHeldByCooldown` 或 `play_picks + []` 遇到“仅剩退路卡”时，若存在活跃在场 A02 或 `inProgress` 切口，走零卡活跃续演（不塞退路卡、不强醒）；若无续演支点且 Sync 明确请求 `replan_now`，则不再用退路卡伪装“盒内仍有纵深弹药”阻断唤醒。
  2. **焦点源优先级修正（`nde-v5/funnel.ts`）**：在 `deriveFocusLabel` 中，仅当切口卡拥有显式 `focusTag` 或 `sourceId` 时才优先采用切口标签；对于无标签的 Spread 切口，优先使用 Sync 本轮提炼的 `improv_seed`（其次才是无标签切口或 `fact_line`），从根源消除 R2 的“手机亮屏 / 底价表旁”载体劫持。
  3. **R4 稀疏焦点摘要（`nde-v5/prompts.ts`）**：仅在 `mode === "converged"` 时，在 `【当前聚焦焦点】` 行内附上精简 `landedL0Summary`（≤80 字），0 字节影响 Spread 态。
- **收益**：最小代码面直接根治 R5 T1/T2 强塞退路卡、R2 手机载体焦点退化，并给 R4 Sync 补上原目标参照。
- **代价**：极低（纯 TS 局部逻辑 + 1 行稀疏提示，0 新字段、0 额外 token 税）。
- **兼容性**：100% 向后兼容旧存档与既有测试；P2A/P2B 零负面影响。
- **已知风险**：
  - 未解决 R5 T2 Sync 在 `next_stage_mode` 中“不敢填 `d0_pick_ids=[]`”的契约引导问题（Flash 仍可能自己主动勾选 `SP_102_6`）；
  - 未解决 R1 T2 实体剥离后 2 字词未达 3 字重合导致 Candidate 重置，以及 R1 T3 / R2 T2 跨场 Candidate 清焦；
  - 未解决 R5 T2 `play_picks` 覆盖前轮 `lastPartnerWakeDecision="soft"` 的状态丢失。
- **验证方式**：对 R04 JSON 做离线回放断言（R5 T1/T2、R2 T1/T2、R4 T1-T3、P2A/P2B）+ 复跑 R5 单链真 Sync 验证（≤2 calls）。

### 路线 B（推荐平衡型）：路线 A + “自然续演”契约贯通 + Candidate 连续性修复

- **核心改动（在路线 A 基础上增加 3 项协同修正）**：
  1. **复用既有 `play_picks` / `@D0` 零卡活跃续演通路（不新增独立局面引擎、不增新 JSON 字段）**：
     - 在 `buildSyncPrompt` 的 `play_picks` 规则与退路卡说明中明确：若玩家仍在活局中推进（如存在活跃在场 A02 或刚产出新筹码），且盒内仅剩不贴合当下走向的退路/换气卡，**严禁为了凑数硬选退路卡**；可采用 `play_picks` + `d0_pick_ids=[]`（或由既有模式语义授权无新卡沿当前局面自然续演），且仅当本轮明确选出有效非退路卡推进时才清除挂起的 `soft` 换盒意图（不让无新卡续演或退路卡选牌静默抹掉前轮 `soft` 记录）。
     - 微调 `firewall.ts` 零卡活跃 Header 的 1 句原则说明：当存在在场 A02 边界或 `inProgress` 进展且本轮 0 新卡时，明确提示正文依托当下局面、角色关切与局内行为边界让 NPC 主动接招回应，不降速、不放空。
  2. **焦点连续性对称化（`nde-v5/funnel.ts`，无关键词正则）**：
     - **Candidate 跨轮连续性（治 R1 T2）**：当 `player_stance === "investing"` 且本轮有明确 `improv_seed` 时，除现行 `minGram=3` 文本重合外，若本轮与 Candidate 共享**非主角具体实体**（排除 `playerName` 与泛指词，已有 `buildExcludedPartyTokens` 基础设施）且新旧 `evidenceExcerpts` / `fact_line` 存在 2 字以上非停用词主题衔接，视作同一线索纵深推进（累加 `engagedTurns` 并刷新焦点摘要，而非重置为 1）。
     - **Candidate 跨场不失忆（治 R1 T3 / R2 T2）**：给 `Candidate` 对齐 `Converged` 的 `scene_shifted` 对称守卫——当 `scene_shifted=true` 但 `player_stance === "investing"` 且本轮与 Candidate 延续同一关切（例如驱动玩家主动转场正是为了追查/核对该焦点）时，允许保留焦点上下文晋升或携带至 Brain Tick Prompt，避免大跨度奔赴目标地时丢失大披萨纵深模式与已落地 L0。
     - **被动观望零噪声（护 P2A）**：`player_stance === "observing"` 时禁止仅靠纯自由文本 `fact_line` 起 Candidate，消除 P2A T1 短暂杂音。
  3. **同 NPC 目标切换防粘连（治 R4 T1/T2）**：
     - 结合路线 A 在 `syncConvergedHint` 挂载精简 L0 摘要，明确告知 Sync：若玩家虽仍面对同一人物，但已明确搁置原焦点目标转向新议题，不要机械重选过时旧切口，可记录 `improv_seed` 并视情况走无卡续演或 `replan_now`；
     - 在 TS 侧对 `Converged` 态增加轻度防粘连追踪：若连续两轮出现新 `improv_seed`、0 消耗/0 `in_progress` 原焦点切口、且新 `improv_seed` 与原 `landedL0Summary` 无非实体语义重合，则不再刷新 `unengagedBoxes=0` 并允许自然软退或把新 `improv_seed` 作为主关注传给下次换盒。
- **收益**：一次性打通 R5（退路卡六权分离 + 六小时空窗零卡活跃续演）、R1（连续三轮追查不重置且跨场保纵深）、R2（焦点准确且跨场不带错标签）、R4（同人换目标不再粘死旧门廊卡），同时 100% 守住 P2A/P2B 正向基线。
- **代价**：中等（集中在 `state.ts` / `funnel.ts` / `firewall.ts` / `prompts.ts` 四处小幅改动，仍保持 0 新字段、0 新设置、0 新模型调用）。
- **兼容性**：完全兼容既有存档 schema；Spread 普通日常（0 A02、0 Converged）继续保持 0 字节额外 Sync 税。
- **已知风险**：
  - `play_picks + d0_pick_ids=[]` 允许走零卡续演后，必须严格约束“无活跃在场 A02 且无 `inProgress` 且盒内仍有合适非退路卡”的普通冷场场景（如 P2A）绝不能误走 0 卡放空；
  - Candidate 跨场延续守卫若放得过宽，可能在玩家“彻底放弃旧地转向无关新地”时误保旧焦点，因此必须严格绑定 `player_stance === "investing"` + 语义/目标延续证据（不可仅靠 `scene_shifted` 取反）。
- **验证方式**：
  1. 扩展离线反事实回归测试覆盖全部 7 链 + 边界反例（含 R4 T3 撤离选退路卡、P2A 冷场抛球、P2B 温存留白、空 A02 不可误走零卡续演）；
  2. 先做 Exp 0 离线探针 + Prompt diff 验收，再针对 R1/R2/R4/R5/P2A/P2B 做最小规模真实 Sync 复测（并结合 Neon Exp 2 配对结果核验 Brain 端承接效果）。

### 路线 C：纵深演进型（路线 B + 前置依赖载体松绑评估与冷却期软唤醒状态机）

- **核心改动（在路线 B 基础上进一步处理两类深层结构问题）**：
  1. **退路卡与软唤醒状态机显式分层**：将 `lastPartnerWakeDecision="soft"` 的清除条件与“实际消耗/推进了新非退路切口”挂钩，并区分 `soft_box_empty_no_situation`（无活局可续演，允许提前穿冷却）与 `soft_deferred_live_situation`（有活局可续演，先自然续演，待活局告一段落或冷却满再换盒）。
  2. **同源深度卡前置载体解耦（针对 R5 中 `SP_102_3` 因 `SP_102_1` 过期而被永久锁死的次生现象，以及此前冻结的双钥匙专题）**：需先完成 `SYNC-P1` 后段独立实测与 Neon Exp 2 观察后再评估是否需要改动前置门控，本阶段保持冻结不轻动。
- **收益**：理论上能同时解决深度卡因微位移前置过期而被浪费、以及软换盒意图跨轮状态管理的全部边界情形。
- **代价**：较高（涉及唤醒状态机与已冻结的前置门控边界，测试矩阵与回归风险明显上升）。
- **兼容性**：状态机新增分支需仔细核对旧存档序列化与 `evaluateBrainWakeup` 既有测试。
- **已知风险**：过早叠加前置门控变更会混杂变量，违背当前“先冻结门控、先解决兴趣传导与持续局面”的节奏。
- **验证方式**：拆分为独立二阶段，在路线 B 与 Neon Exp 2 完成实证闭环后再单独评审立项。

### 路线对比结论

| 对比维度 | 路线 A（最小止血） | **路线 B（推荐平衡）** | 路线 C（纵深演进） |
|---|---|---|---|
| 解决 R5 退路卡强塞与六权混淆 | 部分（TS 止血，未修 Prompt 出口） | **完整**（TS + Prompt 出口 + 零卡活跃续演） | 完整（含更细粒度软唤醒状态） |
| 解决 R1/R2/R4 焦点质量与连续性 | 仅 R2 + R4 提示 | **完整**（R1/R2/R4 协同闭环） | 完整 |
| 保护 P2A / P2B 正向基线 | ✅ | ✅（含 P2A T1 噪声清理） | ✅ |
| 新增字段 / 新设置 / 新引擎 / 正则 | 全为 0 | **全为 0** | 全为 0，但触及已冻结门控边界 |
| 实施风险与变量控制 | 极低 | **可控、变量清晰** | 偏高（易混杂前置门控变量） |

**建议**：等待作者完成两次 Neon 定点 Exp 2 实测并确认 Brain 端对纵深/L0 信号的真实敏感度后，优先以 **路线 B** 作为下一阶段生产修复的候选基线提交独立审查；路线 C 中的前置载体解耦继续保持冻结。

> **2026-12-19 独立审阅与 Exp 2 实测补充纠偏**：已完成真实 Neon Exp 2 配对复核与跨题材长篇 RP 反例审视，详见《[R04 Exp 2 实测解析复核、P0 工程修复与跨题材长篇 RP 设计原则补充报告](./NDE_V5.3+_R04_Exp2实测解析复核与跨题材长篇RP设计原则补充报告.md)》。经复审，上文路线 A/B 中的 5 条高风险启发式（`实体+2字重叠`、`连续2条新improv_seed+0旧卡`、`observing禁自由文本Candidate`、`以A02/inProgress为自然续演主门控`、`无条件优先improv_seed`）存在明显跨题材副作用，已正式撤出推荐基线；同时补充记录了 R5 T2 零卡有效 Header 残留过时场景载体文本及 Exp 2 跨盒 `focusTag` 缺席实证。

---

## 七、可复核命令与证据清单

```bash
# 运行 R04 离线跨案例反事实单元测试（严格 0 HTTP）
npx --yes tsx --test --test-reporter=spec eval/r04-exp1-study.test.ts

# 输出 R04 离线研究摘要与确定性指纹（预期摘要指纹：24e6daeb30b73146）
npx --yes tsx -e 'import { runR04Exp1OfflineStudy } from "./eval/r04-exp1-study.ts"; const r = runR04Exp1OfflineStudy(); console.log(r.summaryFingerprint, JSON.stringify(r.r5SafeExitAudit, null, 2));'
```
