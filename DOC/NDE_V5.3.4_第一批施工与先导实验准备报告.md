# NDE V5.3.4 第一批施工与正文先导实验准备报告（专项修订版）

- **审计与修订范围**：工作包 A（确定性工程修复 + 专项修订补齐）+ 工作包 B（最小真实正文先导实验准备，2 场景 × 7 臂 = 14 次，含真实基线复现、P0 预算/缓存修复、防偷看修订与完整离线复核材料）
- **版本证据说明**：本工作区容器不包含 `.git` 目录，因此所有与冻结 V5.3.3 基线的对比均以仓库内未改动的正式冻结产包 `NDE-V5.3.3.json`（SHA-256：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`）为唯一权威源头。
- **验证层级声明（严格区分，绝不混同）**：
  1. **已完成（开发者自测，离线/Mock）**：全部引擎、评测与前端工具离线单测通过；隔离 `--beta` 产物打包验证通过并已清理临时文件；`NDE-V5.3.3.json` SHA-256 逐字节未变；前端工作台浏览器实查 0 控制台报错。
  2. **尚未完成（待独立审查）**：本轮专项修订后的全部新增改动与实验材料**尚未经过独立代码审查**，待人工与独立审查者核验。
  3. **尚未完成（待真实模型实验）**：全程 **0 次真实付费模型调用**；离线自测仅验证工程确定性、预算守卫与实验材料洁净度，**不构成**任何正文演出质量提升证明。
- **红线核验**：
  1. 冻结内测包 `NDE-V5.3.3.json` **完全未改动**（SHA-256 始终为 `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`）。
  2. 全程 **0 次真实模型 API 调用**（0 Brain / 0 Sync / 0 Prose / 0 Judge）。
  3. 未修改 Brain / Sync 官方输出协议（JSON Schema），未向生产 `@D0` 合入实验性人物理解或提问式文案，未放宽 `selectDefaultFirstTurnSparks()` 换盒首轮单卡保护，未添加文风关键词补丁。
  4. 未触碰 `REF/GAL_RESEARCH/*` 与 `REF/doc/*`。

---

## 一、工作包 A：确定性工程修复（含专项修订补齐）

### 1.1 改动文件清单

| 文件 | 变更摘要 |
| --- | --- |
| `nde-v5/types.ts` | 在 `MicroLedger` 中新增可选诊断字段 `lastEmptyPickDiagnostics?: string[]`，并新增结构化留白/选卡原因码 `D0ReasonCode` 与 `nextD0ReasonCode?: D0ReasonCode` |
| `nde-v5/snapshot-export.ts` | 快照导出白名单加入可选字段 `lastEmptyPickDiagnostics` 与 `nextD0ReasonCode`（无值不写入，兼容旧档） |
| `nde-v5/state.ts` | 拆离退路卡与普通切口、重写 `replan_now` 冷却内留白/补货/唤醒判断、实现无损空选原因诊断、保护 `unreviewed_hold_blank`；新增并导出结构化谓词（`isManualBlankReason` / `isManualPickReason` / `isDirectiveFreezeBlank` / `isCooldownReserveHold` / `isUnreviewedUnlockHold`），兼容旧存档中文文案回退 |
| `nde-v5/firewall.ts` | 换盒首轮排除退路卡；用结构化谓词替换全部中文 `.includes(...)` 状态判断；显式单选退路卡自动压级上限锁为 `subtle`；多卡上限（`d0MaxPlotSparks >= 2`）且自动混合选中“普通切口 + 退路卡”时，仅对退路卡单张降权为 `[可选退路（轻托备选）]` 并记录 `safe_exit_mixed_pick_demoted`，保留普通切口原有推进力度与手动覆盖权限；`decelerate(tabletop_profile)` 与 `decelerate_preempted` 恢复真实有效在场 A02 `⚔️` 边界 |
| `nde-v5/orchestrator.ts` | 在指令冻结、手动选卡/清空与异常回退路径统一写入/清空 `nextD0ReasonCode` 并改用 `isDirectiveFreezeBlank` |
| `nde-v5/v534-deterministic-fixes.test.ts` | 覆盖 `WP-A-1` ~ `WP-A-6`（含 R04 `SYNC-R5` 真实快照离线反事实回放、多卡混合选退路卡单张降权及手动覆盖、`nextD0ReasonCode` 免疫展示文案改写及旧档回退） |
| `eval/r03-research.test.ts` | 同步更新 1 处旧断言（`climax_blank` → `unreviewed_hold_blank`） |
| `eval/r04-exp1-study.test.ts` | 同步更新 `SYNC-R5` 在 V5.3.4 WP-A 修复后的预期断言 |

### 1.2 核心修复细节与不变量核验

#### （1）退路卡（`isSafeExit`）职责、混合选卡降权与唤醒解耦
1. **默认推荐与自动兜底隔离**：
   - `nde-v5/firewall.ts` 中 `selectDefaultFirstTurnSparks` 过滤 `isSafeExit === true`，保持换盒首轮“最多 1 张主切口”保护。
   - `nde-v5/state.ts` 将有效剩余切口拆分为 `remainingOrdinaryPlotSparks`、`remainingSafeExitSparks` 与 `autoFallbackPlotSparks`（严格排除退路卡）。
2. **`replan_now` 冷却期内三路分流**：
   - 有普通推进切口：降级自动挑选普通切口；
   - 仅余退路卡或未审视刚解锁切口（无 `shift` / `urgent`）：转入 `replan_keep_blank` 留白，不抢占 `selectedSparkIds`，不提前污染 `staleOnstageDirection`；
   - 真正盒空 / `shift` / `urgent`：走既有破冰重编路径。
3. **冷却内破冰 vs 冷却后低弹药补货**：
   - 冷却内破冰仅在 `usableTotalSparks === 0 && unreviewedReserveCount === 0` 时触发；
   - 冷却期满后补货以普通推进切口 `usableOrdinarySparks <= 1` 为准，不再因退路卡存活而永久拖延补货，同时继续保护 `unreviewed_hold_blank` 首轮审视窗口。
4. **退路卡自动压级上限与多卡混合单张降权（WP-A-5）**：
   - 自动仅选中退路卡时，自动压级上限钳制在 `subtle`（`safe_exit_auto_pressure_capped`）；
   - 当 `d0MaxPlotSparks >= 2` 且自动模式同时选中“普通推进切口 + 退路卡”时，普通切口保留原压级（如 `[推荐落点]` / `[核心推进]`），仅对同批自动选中的退路卡单独降权为 `[可选退路（轻托备选）]` 轻托写法，并在 `suppressionReasons` 记录 `safe_exit_mixed_pick_demoted`；
   - 玩家手动选卡（`manualSparkIds`）或手动设定压级（`manualPressure`）时保持完整手动覆盖权。

#### （2）结构化状态码与无损空选诊断（WP-A-6）
1. **结构化 `nextD0ReasonCode`**：`manual_keep_blank` / `manual_pick` / `manual_resume_auto` / `directive_freeze` / `cooldown_reserve_hold` / `unreviewed_unlock_hold` / `focus_exit_blank` / `directed_adopt`。状态机与防火墙全部优先读取结构化状态码，改写任何中文展示文案均不影响运行逻辑；仅当读取无该字段的旧存档（`nextD0ReasonCode === undefined`）时优雅回退旧中文文本判定。
2. **无损保留全部空选成因**：`recordEmptyPickDiagnostics` 完整并存保留 `raw_empty`、`missing_pick_field`、`invalid_or_unavailable_id`、`prerequisite_blocked`、`unreviewed_unlocked_filtered`、`trace_cooldown_or_cap_filtered`、`stale_box_filtered`，拒绝将 `play_picks + []` 误判为“活跃零卡续演”。
3. **6 类零卡路径全链路一致**：核验 `manual_keep_blank`、`directive_freeze_blank`、`replan_keep_blank`、`unreviewed_hold_blank`、`climax_blank`、`Directed` 状态下 `selectedSparkIds`、`suppressionReasons` 与 `injectedD0Summary` 一致。

#### （3）`decelerate` 轨道 A02 适用性恢复与 `nonSpoilerGuard` 保护
1. `nde-v5/firewall.ts` 统一检查真实 A02 账本的 `status`、`onstageMuted`、`staleOnstageDirection`、`topologyDriftFloor`、`lastUpdatedFloor`。
2. 在 `decelerate(tabletop_profile)`（C 轨）与 `decelerate_preempted` 下恢复渲染有效在场角色的 `⚔️` 行为边界；**A 轨（`air_aftermath`）与 B 轨（`inward_trace`）** 继续保持静默，并在 `suppressionReasons` 写入 `decelerate_a02_muted`（*修订勘误：上一版报告曾将 A/B 轨透镜名误写为 `character_driven / narrative_scene`，现已严格更正为实际源码中的 `air_aftermath / inward_trace`*）。
3. 验证普通场景切换不截断、不清空 `nonSpoilerGuard`。

### 1.3 工作包 A 离线验证与 R04 反事实回放摘要

- **真实 R04 `SYNC-R5` 快照离线反事实回放**（实文件为 `REF/R04/phase2-exp1-sync-P2E1_20261219204746_3fc7.json`，0 HTTP；*修订勘误：上一版报告误写了历史临时文件名 `phase2-exp1-sync-P2S_20261219081529_52fa.json`，现已更正为仓内真实文件*）：
  - **T1（原缺陷场景）**：冷却期内仅余退路卡 `SP_102_5` 时，V5.3.4 WP-A 转入 `replan_keep_blank`（`selectedSparkIds: []`），不再强抓 `SP_102_5`，且 `staleOnstageDirection` 未提前置真。
  - **反事实分支 1（显式单选退路卡）**：Sync 显式仅选 `SP_102_5` 并请求 `push` 时，自动压级钳制在 `subtle`。
  - **反事实分支 2（C 轨 `decelerate`）**：`tabletop_profile` 下恢复有效在场 A02 `⚔️` 边界；A/B 轨（`air_aftermath` / `inward_trace`）保持静默并输出 `decelerate_a02_muted`。

---

## 二、工作包 B：最小真实正文先导实验（2 场景 × 7 臂 = 14 次）

### 2.1 改动与新增文件清单

| 文件 | 变更摘要 |
| --- | --- |
| `eval/v534-pilot-baselines.ts` | 新增离线双引擎真实复现模块：读取未改动 `NDE-V5.3.3.json`（校验 SHA-256），在隔离 Node VM 中运行原生 `applySyncResult + compileAdvisoryCompass` 产出真实冻结 Arm B，同时在完全相同输入夹具上运行当前 WP-A 引擎产出真实 Arm C |
| `eval/v534-prose-pilot-datasets.ts` | 2 个全新原创场景（S1 / S2）× 7 臂（`A, B, C, D, E_q, E_s, F`）= 14 单元；Arm B 与 Arm C 均改为上述真实引擎实跑产物并配独立硬编码 SHA-256 常量；清除共享上下文中的人为导演禁令；重写 S1/S2 人物理解（区分为已确认事实/合理推测/明确未知）与严格对称的 `E_q`/`E_s`；为 S1/S2 各补 4 组替代玩家输入用于离线防偷看稳健性复核 |
| `eval/v534-prose-pilot-runner.ts` | 新增统一预算解析器 `resolvePilotEffectiveBudget`（绝不自动抬高全局 `maxCallsPerRun` / `maxBudgetUsd` 至包大小或 `$1`）；新增 `estimatePilotCellCostBounds` 与未知单价告警；统一预检与运行期硬上限守卫；升级 `cache.v2` 按完整脱敏端点路径/模型/采样/Armor/自定义头哈希严格隔离缓存；补全匿名盲评包完整评审上下文与中性维度 |
| `eval/config-store.ts` | 将 `execution.maxBudgetUsd` 下限钳制从 `0.05` 放宽至 `0.001`，避免低美元预算（如 `$0.01`）被静默抬高 |
| `eval/v534-prose-pilot.test.ts` | 扩充至 `WP-B-1` ~ `WP-B-5`：真实 `NDE-V5.3.3.json` 复现与硬编码 SHA-256 校验、4 组替代输入防偷看、完整盲评上下文、8 类 P0 预算边界与路径/参数/密钥缓存隔离离线测试 |
| `server.ts` | `/api/eval/pilot/preflight` 透传可选 `maxCalls`/`maxBudgetUsd`；移除 `/api/eval/pilot/run` 的 `Math.max(0.1, ...)` 抬升逻辑 |
| `src/utils/evalWorkbenchClient.ts` | 同步新增预检有效预算、单价估算、真实 Arm B/C 溯源哈希及 4 组替代输入类型 |
| `src/components/eval/EvalProsePilotSection.tsx` | 展示有效调用/美元硬上限、单价估算与预算告警、单轮收紧上限输入、冻结 V5.3.3 Arm B 与 WP-A Arm C 真实哈希溯源及 4 组替代输入防偷看核查区 |
| `DOC/NDE_V5.3.4_先导实验离线复核材料.md` | 自动离线导出全部 14 份完整模型请求 Prompt、真实 V5.3.3 Arm B vs WP-A Arm C 复现差异与哈希、S1/S2 人物理解溯源与未知边界、`E_q` vs `E_s` 对照、4 组替代输入防偷看复核表、匿名盲评包与揭盲映射结构样例 |

### 2.2 真实冻结 Arm B 与 WP-A Arm C 复现哈希

- **冻结源包**：`NDE-V5.3.3.json`（SHA-256：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`）
- **S1（清墨斋雨夜闲茶，F45→F46）**：
  - 同输入夹具 SHA-256：`2d9adf2383e0b41540d3685fdd583348256ab1b87d0dc7d74e6b4e6039a5fec9`
  - Arm B（冻结 V5.3.3 实跑，冷静期误抓退路卡 `SP_S1_RAIN_CLOSE_EXIT`）：`cca559b6d74a1261c6783e1ae895c030a9614fed0cc0b76dea53d36e5121f1a4`
  - Arm C（当前 WP-A 实跑，`replan_keep_blank`，逐字节等于实际 WP-A 输出）：`1d0914667cbdf7900e6116f238586dca0a064de5d96f5631357de2e0b3e1c591`
- **S2（灰塔社融资复核转向，F31→F32）**：
  - 同输入夹具 SHA-256：`f7e4e707bc60ead2d3ca2adcde3ff3db66ca261835d9ba060fcf305633d16a47`
  - Arm B（冻结 V5.3.3 实跑，`decelerate` C 轨误静音在场 A02）：`1292abf41db72264b7ea55a1a821efc54a67a75a93c3740f6ce90cf497a943c4`
  - Arm C（当前 WP-A 实跑，`decelerate` C 轨恢复有效在场 A02 `⚔️`，逐字节等于实际 WP-A 输出）：`a0062176ecabe69428383f62bd6666c85c7508846f008e5a4a3b12c3e562d0f9`

### 2.3 实验公平性与防偷看（Time-Lag）约束

1. **零人为导演禁令**：S1/S2 共享上下文不再夹带“没有突发变故”“严禁凭空编造……”等导演式禁令，仅客观陈述已落地公开事实与知情边界。
2. **严格时间滞后与 4 组替代输入检验**：所有引导块严格基于 F45/F31 结束状态构造，绝不偷看 F46（芝麻酥/问晚饭）或 F32（红圈/留存数字先放一放），并经 4 组替代玩家方向（延续原话题、转移对象/话题、拒绝/离开、意外创意方向）离线复核，详见 `DOC/NDE_V5.3.4_先导实验离线复核材料.md`。
3. **人物理解分级边界**：Arm D / F 仅写“已确认长期事实/模式 + 有先例的合理倾向（明确非必然）+ 明确仍未明之处”，后台出处编号 `S1-CU-1..4` / `S2-CU-1..4` 绝不进入正文 Prompt。
4. **`E_q` vs `E_s` 对称对照**：两者覆盖范围、信息量、字数与开放度严格对称（均包含 2 条参照，均明确允许维持现状、不起新波澜、或出现出人意料却合乎情理的反应），唯一变量为提问式 vs 陈述式句法。
5. **方法学边界**：Arm D / F 检验的是**“正文模型接收端上限潜力”**，不证明 Brain/Curator 自动产出的稳定性；2 场景 × 7 臂 = 14 次属于极低成本方向性先导实验，不做统计学显著性宣称。

---

## 三、作者亲测操作指引（14 次先导实验运行与导出）

> 提示：本工具严格复用工作台已配置的 `prose` 角色参数与全局预算上限（`maxCallsPerRun` / `maxBudgetUsd`），单次请求经由 `strict-transport` 守卫发出（禁止自动重试、禁止重定向、0 次 Brain/Sync/Judge 调用），运行记录与缓存隔离存放在系统用户目录 `~/.nde-eval-workbench/<projectHash>/v534-prose-pilot/` 下，不会污染仓库目录。

### 第 1 步：确认模型配置与预算上限
1. 启动本地工作台并打开 `Eval 工作台` → `模型与密钥配置`。
2. 为 **`Prose（正文模型）`** 独立配置 Provider / Base URL / API Key / Model / Temperature / Max Tokens，并尽量填写参考单价（若单价留空，系统会显式提示无法估算美元费用，但仍严格按次数上限硬拦截）。
3. 核对全局 `maxCallsPerRun` 与 `maxBudgetUsd`（如全量一次跑完 14 次，需手动将全局次数上限设为 `>= 14`；系统**绝不会**在后台静默抬高用户上限）。若采用分步小额度跑法（如设为 `7` 或更低），已成功单元会自动写入缓存，下一次续跑只消耗未缓存单元。
4. 若确实临时复用 `Brain` 渠道，必须在先导面板手动勾选 **`确认允许复用 Brain 渠道执行`**，否则预检以 0 请求拦截。

### 第 2 步：核对预检卡与实验材料
1. 切换到 `Batch 0 实验` → **`V5.3.4 正文先导 (14次)`**。
2. 核对预检卡中的：Prose 实际模型、脱敏端点路径、缓存命中数、**有效硬上限（次 / 美元）**、预计可执行数、预算跳过数与任何告警提示。
3. 建议在 **`预期模型锁`** 填入精确模型名，并保持默认缓存策略 **`复用已成功缓存（仅补跑缺失/失败单元）`**。
4. 如需实跑前复核全部 14 份 Prompt 原文、真实 Arm B/C 哈希与 4 组替代输入评估，可直接审阅 `DOC/NDE_V5.3.4_先导实验离线复核材料.md`。

### 第 3 步：启动先导运行
- **稳妥分步跑法（推荐）**：先点 **`仅运行 S1 · 7 次`** → 检查完整度与字数 → 再点 **`仅运行 S2 · 7 次`** → 最后点 **`一键运行全量 14 次`**（复用缓存，0 额外请求合成联合 14 格记录与双场景盲评包）。
- **一步全量跑法**：确保全局次数上限 `>= 14` 后直接点击 **`一键运行全量 14 次`**。运行中可随时点击 **`中止运行`**。

### 第 4 步：导出 4 件套并开展匿名盲评
1. **`匿名盲评包 (.md)`**：包含完整一致的共享场景设定、长期公共历史节点、知情边界、近期公开对话、玩家最新输入、中性 5 维评审表与打乱后的 `样本 1 ~ 样本 7` 正文，严格隐藏臂名、引导原文与后台出处。
2. **`独立揭盲映射 (.json)`**：独立保存 `blindSeed` 与真实臂号映射，待盲评定稿后再核对。
3. **`完整研究报告 (.md)`**：汇总调用与费用统计、冻结 `NDE-V5.3.3.json` 溯源哈希、`B→C` 与 `C→D/E_q/E_s/F` 差异、后台人物理解出处清单及全部 14 份正文全文对照。
4. **`原始 JSON`**：完整保存每格 Prompt 哈希、模型一致性、Token/耗时/状态审计信息，不含任何 API Key 或查询密钥。
