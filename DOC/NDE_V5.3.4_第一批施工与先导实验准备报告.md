# NDE V5.3.4 第一批施工与正文先导实验准备报告（专项修订版）

- **审计与修订范围**：工作包 A（确定性工程修复 + 专项修订补齐）+ 工作包 B（最小真实正文先导实验准备，2 场景 × 7 臂 = 14 次，含真实基线复现、P0 预算/缓存修复、防偷看修订与完整离线复核材料）
- **版本证据说明**：本工作区容器不包含 `.git` 目录，因此所有与冻结 V5.3.3 基线的对比均以仓库内未改动的正式冻结产包 `NDE-V5.3.3.json`（SHA-256：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`）为唯一权威源头。
- **验证层级声明（严格区分，绝不混同）**：
  1. **已通过独立审查并冻结（基线 `b01dd76` + `a2fbf11`）**：WP-A 生产引擎全部确定性修复、旧版与新版基线复算、14 份 Prompt 一致性、美元预估保护与无效输入严格拦截、URL 路径密钥脱敏与不透明哈希缓存隔离、非悬停显式执行包选择 UI、分批合并、S1 事实与时序勘误、D/F 提纯、`E_q`/`E_s` 开放度修订、S2 秘密控频及 `NDE-V5.3.3.json` 完整性均已通过独立离线复核，工程框架与实验设计正式冻结。
  2. **冻结后单点勘误（开发者离线自测完成）**：仅修正 S2 D/F 人物理解中将顾清和并入程明远账面现金流知情权的错误（同步更新 `S2-CU-4` 溯源与离线复核材料，数据集指纹更新为 `feb77b74c533`）；离线逐格比对确认 S1 全部 7 组及 S2 `A/B/C/E_q/E_s` 逐字节与缓存键不变，仅 `S2__D` 与 `S2__F` 发生预期变更。
  3. **尚未完成（待作者真实模型实测）**：全程 **0 次真实付费模型调用**；正文真实效果完全待作者实测与盲评验证，离线复核**不构成**任何正文演出质量提升证明。
- **红线核验**：
  1. 冻结内测包 `NDE-V5.3.3.json` **完全未改动**（SHA-256 始终为 `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`）。
  2. 本轮最终收口未触碰已过审的 WP-A 生产引擎（`nde-v5/*`）、`eval/v534-pilot-baselines.ts` 及 Arm B / Arm C 原文与 SHA-256 常量。
  3. 全程 **0 次真实模型 API 调用**（0 Brain / 0 Sync / 0 Prose / 0 Judge）。
  4. 未修改 Brain / Sync 官方输出协议（JSON Schema），未向生产 `@D0` 合入实验性人物理解或提问式文案，未放宽 `selectDefaultFirstTurnSparks()` 换盒首轮单卡保护，未添加文风关键词补丁，未触碰 `REF/GAL_RESEARCH/*` 与 `REF/doc/*`。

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
| `eval/v534-prose-pilot-datasets.ts` | 2 个全新原创场景（S1 / S2）× 7 臂（`A, B, C, D, E_q, E_s, F`）= 14 单元；保持 Arm B / Arm C 真实引擎实跑原文与硬编码 SHA-256 逐字节不变；最终收口修正 S1 F24（去年秋末暴雨夜、许微单方寄放后门备用钥匙）与 F30（去年冬初）时序与事实、提纯 S1/S2 Arm D/F 人物与关系参考（去除研究者免责声明与反应菜单）、重修 `E_q`/`E_s` 开放度（移除 S2“推进半步”与 S1 压平倾向并保持严格匹配）、收敛 S2「北岸创投」冗余复述（全 Prompt 仅保留 2 处） |
| `eval/v534-prose-pilot-runner.ts` | 统一预检与运行期共享派发前门控 `evaluatePilotCellBudgetGate`（按完整请求预估费用 `expectedCallCostUsd` 拦截，不再仅按输入费用放行导致首单超支）；显式区分调用次数硬上限 / 费用预估保护 / 理论输出上界（`maxTokens > 0` 才有封顶，`maxTokens = 0` 标明无保证） / 实际费用统计；严格校验无效 `maxCalls`/`maxBudgetUsd`（`0`、负数、`NaN`、非整数、`< 0.001` 直接报错 0 请求，不静默回退全局）；升级 `cache.v3` 以未脱敏路径的不可逆 SHA-256 摘要 `cacheEndpointDigest` 隔离缓存，展示/指纹/报告严格脱敏 |
| `eval/config-store.ts` & `eval/strict-transport.ts` | 统一导出预算边界常量（`1..1000` / `$0.001..$200`）；`saveEvalConfig` 对显式无效的 `maxCallsPerRun` / `maxBudgetUsd` 直接返回错误而非静默钳制；`redactSecrets` / `redactEndpointUrl` / `buildModelFingerprint` 同时对原始与 URL 百分号编码（如中文路径密钥）分段脱敏 |
| `eval/v534-prose-pilot.test.ts` | 扩充至 `WP-B-1` ~ `WP-B-8`：覆盖 `$0.005`（input=1 / output=10）0 请求拦截回归、`maxTokens=0` 无保证上界标记、8 种无效输入 0 请求拦截、路径内嵌模拟 API 密钥（含中文与 `sk-`）全链路零泄露及不同路径缓存隔离、S1/S2 事实/提纯/开放度/控频校验 |
| `server.ts` | `/api/eval/pilot/preflight` 与 `/api/eval/pilot/run` 统一调用 `validatePilotBudgetOverrides`，对显式无效 `maxCalls` / `maxBudgetUsd` 直接返回 HTTP 400（0 请求），绝不静默回退全局上限 |
| `src/utils/evalWorkbenchClient.ts` | 同步新增 `invalidBudgetErrors`、`blockedByInvalidBudget`、`estimatedExecutableCostUsd`、`estimatedMaxGuaranteedTotalCostUsd`、`costUpperBoundGuaranteed`、`costProtectionNote` 类型字段 |
| `src/components/eval/EvalProsePilotSection.tsx` 及 Eval 面板 | 移除 `onMouseEnter` 悬停预检依赖，改为显式执行包选择器（`全量 14 次` / `仅 S1 · 7 次` / `仅 S2 · 7 次`）+ 单一启动按钮；追踪异步预检刷新态，刷新中/过期/输入无效时禁用启动；统一 4 个 Eval 面板美元输入下限为 `min=0.001`；诚实区分四层预算与费用概念 |
| `DOC/NDE_V5.3.4_先导实验离线复核材料.md` | 同步导出最新 14 份完整模型请求 Prompt（数据集指纹 `feb77b74c533`，仅修正 S2 D/F 程/顾知情边界，S1 全部 7 组与 S2 A/B/C/E_q/E_s 逐字节及缓存键不变）、真实 V5.3.3 Arm B vs WP-A Arm C 复现哈希、后台溯源、`E_q` vs `E_s` 对照、4 组替代输入核查表及匿名盲评包样例 |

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

1. **零人为导演禁令与事实一致**：S1/S2 共享上下文不含人为导演禁令；S1 已修正 F24（去年秋末暴雨夜、仅许微单方将后门备用钥匙寄放在林恪茶行）早于 F30（去年冬初）的时序与事实；S2 已收敛「北岸创投」冗余复述并完整保留原有历史与不对称知情边界。
2. **严格时间滞后与 4 组替代输入检验**：所有引导块严格基于 F45/F31 结束状态构造，绝不偷看 F46（芝麻酥/问晚饭）或 F32（红圈/留存数字先放一放），并经 4 组替代玩家方向离线复核，详见 `DOC/NDE_V5.3.4_先导实验离线复核材料.md`。
3. **提纯后的人物与关系参考（Arm D / F）**：台前仅保留纯净的人物关系、过往先例、当下生活重心、诉求与自然表达的未知边界，移除研究者元解释与枚举式反应菜单；证据出处编号 `S1-CU-1..4` / `S2-CU-1..4` 与反偷看核查留存后台。
4. **`E_q` vs `E_s` 真正开放对照**：围绕“同一局面落在各人身上分别意味着什么 / 过往相处与当下重心如何影响理解 / 站进实际知情范围与立场内部合乎本人的回应”展开，既不强催戏剧反转也不把正当推进锁死在“半步”或“平平常常留白”，两者含义、开放度、信息密度、长度与语气严格匹配。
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
2. 在面板底部显式选择目标执行包（**`全量 14 次（S1 + S2）`** / **`仅 S1 · 7 次`** / **`仅 S2 · 7 次`**），等待预检卡刷新完毕后核对：Prose 实际模型、脱敏端点路径、缓存命中数、**调用次数硬上限**、**费用预估保护阈值**、**理论输出上界状态（取决于 `maxTokens`）**、预计可派发数与预算拦截数。
3. 建议在 **`预期模型锁`** 填入精确模型名，并保持默认缓存策略 **`复用已成功缓存（仅补跑缺失/失败单元）`**。本轮收紧输入框留空代表继承全局，若填入 `0`/负数/非法值将直接报错并禁用启动按钮。
4. 如需实跑前复核全部 14 份 Prompt 原文、真实 Arm B/C 哈希与 4 组替代输入评估，可直接审阅 `DOC/NDE_V5.3.4_先导实验离线复核材料.md`。

### 第 3 步：启动先导运行
- **稳妥分步跑法（推荐）**：先选 **`仅 S1 · 7 次`** 并点击启动 → 检查完整度与字数 → 再选 **`仅 S2 · 7 次`** 并点击启动 → 最后选 **`全量 14 次（S1 + S2）`** 并点击启动（复用缓存，0 额外请求合成联合 14 格记录与双场景盲评包）。
- **一步全量跑法**：确保全局次数上限 `>= 14` 且费用预估保护阈值覆盖计划完整费用后，选择 **`全量 14 次（S1 + S2）`** 点击启动。运行中可随时点击 **`中止运行`**。

### 第 4 步：导出 4 件套并开展匿名盲评
1. **`匿名盲评包 (.md)`**：包含完整一致的共享场景设定、长期公共历史节点、知情边界、近期公开对话、玩家最新输入、中性 5 维评审表与打乱后的 `样本 1 ~ 样本 7` 正文，严格隐藏臂名、引导原文与后台出处。
2. **`独立揭盲映射 (.json)`**：独立保存 `blindSeed` 与真实臂号映射，待盲评定稿后再核对。
3. **`完整研究报告 (.md)`**：汇总调用与费用统计、冻结 `NDE-V5.3.3.json` 溯源哈希、`B→C` 与 `C→D/E_q/E_s/F` 差异、后台人物理解出处清单及全部 14 份正文全文对照。
4. **`原始 JSON`**：完整保存每格 Prompt 哈希、模型一致性、Token/耗时/状态审计信息，不含任何 API Key 或查询密钥。
