# NDE V5.3.4 第一批施工与正文先导实验准备报告

- **审计基线**：`5eae294`
- **交付范围**：工作包 A（确定性工程修复）+ 工作包 B（最小真实正文先导实验准备，2 场景 × 7 臂 = 14 次）
- **红线核验**：
  1. 冻结内测包 `NDE-V5.3.3.json` **完全未改动**，未重新编译覆盖正式发布产物。
  2. 全程 **0 次真实付费模型调用**，全部功能与回归验证均通过离线逻辑测试、真实日志离线回放及本地 mock transport 完成。
  3. 未修改 Brain / Sync 官方输出协议（JSON Schema），未向生产 `@D0` 注入任何提问式文案，未合并 A04 与 `nonSpoilerGuard`。
  4. 未触碰 `REF/GAL_RESEARCH/*` 与 `REF/doc/*`。
  5. 工作包 A 与工作包 B 边界清晰，支持独立审查、独立验收与独立回滚。

---

## 一、工作包 A：确定性工程修复

### 1.1 改动文件清单

| 文件 | 变更摘要 |
| --- | --- |
| `nde-v5/types.ts` | 在 `MicroLedger` 中新增可选诊断字段 `lastEmptyPickDiagnostics?: string[]` |
| `nde-v5/snapshot-export.ts` | 快照导出白名单加入可选字段 `lastEmptyPickDiagnostics`（无值不写入，兼容旧档） |
| `nde-v5/state.ts` | 拆离退路卡与普通切口、重写 `replan_now` 冷却内留白/补货/唤醒判断、实现无损空选原因诊断、保护 `unreviewed_hold_blank` |
| `nde-v5/firewall.ts` | 换盒首轮排除退路卡、`getKeepBlankState` 显式识别 `unreviewed_hold_blank`、显式单选退路卡自动压级上限锁为 `subtle`、`decelerate(tabletop_profile)` 与 `decelerate_preempted` 恢复真实有效在场 A02 `⚔️` 边界 |
| `nde-v5/v534-deterministic-fixes.test.ts` | 新增 4 组定向单测与 R04 `SYNC-R5` 真实快照离线反事实回放 |
| `eval/r03-research.test.ts` | 同步更新 1 处旧断言（`climax_blank` → `unreviewed_hold_blank`，原分类混淆现已修复） |
| `eval/r04-exp1-study.test.ts` | 同步更新 `SYNC-R5` 在 V5.3.4 WP-A 修复后的预期断言（不再自动兜底 `SP_102_5`、显式单选退路卡压级为 `subtle`、C 轨减速恢复 A02） |

### 1.2 核心修复细节与不变量核验

#### （1）退路卡（`isSafeExit`）职责与唤醒四层解耦
1. **默认推荐与自动兜底隔离**：
   - `nde-v5/firewall.ts` 中 `selectDefaultFirstTurnSparks` 明确过滤 `isSafeExit === true`，换盒首轮仍保持“最多 1 张主切口”保护，不再把退路卡当作主切口自动抛出。
   - `nde-v5/state.ts` 中将有效剩余切口拆分为 `remainingOrdinaryPlotSparks`（普通推进切口）、`remainingSafeExitSparks`（退路卡）与 `autoFallbackPlotSparks`（严格排除退路卡）。
2. **`replan_now` 冷却期内三路分流**：
   - 若仍有普通推进切口：维持温和降级自动挑选普通切口；
   - 若仅余退路卡或未审视刚解锁切口（且无紧急切换/场景偏移）：降级为 `soft` + `keep_blank` 留白并写入说明，**不**把退路卡抢占进 `selectedSparkIds`，亦**不**提前污染 `staleOnstageDirection`；
   - 若确实盒空 / 发生 `shift` / `urgent`：走既有破冰重编路径。
3. **冷却内紧急破冰 vs 冷却后低弹药补货**：
   - 冷却期内破冰（`pendingEmptyBoxPierce`）仅在“真正盒空且无未审视储备切口”（`usableTotalSparks === 0 && unreviewedReserveCount === 0`）时触发；
   - 冷却期满后的正常补货（`lowAmmoRestock`）以普通推进切口数量（`usableOrdinarySparks <= 1`）为准，不再因退路卡仍存活而永久拖延补货；同时继续保护 `unreviewed_hold_blank` 首轮不被提前打断（兼容 R03 L2 刚解锁审视窗口）。
4. **退路卡自动压级上限与手动覆盖**：
   - 当 Sync 显式仅选中退路卡且玩家未手动锁压级时，状态机与防火墙双端将自动压级上限锁定在 `subtle`（`firewall` 审计记录 `safe_exit_auto_pressure_capped`）；
   - 当玩家在后台手动选卡（`manualSparkIds`）或手动设定压级（`manualPressure`）时，保持原有手动覆盖权限不受限制。

#### （2）无损空选诊断与零卡全链路一致性
1. **无损保留全部空选成因**：`recordEmptyPickDiagnostics` 区分并完整保留以下标签（允许混合原因并存，不再互相覆盖）：
   - `raw_empty`、`missing_pick_field`、`invalid_or_unavailable_id`、`prerequisite_blocked`、`unreviewed_unlocked_filtered`、`trace_cooldown_or_cap_filtered`、`stale_box_filtered`。
   - Brain 正常合并换盒或 NO-OP 刷新后自动清空过期诊断。
2. **拒绝错误等同**：`play_picks` 搭配空数组 `[]` 绝不被视作“活跃零卡续演”，而是记录具体空选原因并按留白/降级路径处理。
3. **6 类零卡路径全链路一致**：核验 `manual_keep_blank`、`directive_freeze_blank`、`replan_keep_blank`、`unreviewed_hold_blank`、`climax_blank`、`Directed` 状态下 `compileAdvisoryCompass` 输出的 `selectedSparkIds`、`suppressionReasons`（含 `empty_pick:*` 透出）与 `injectedD0Summary`（Header 零过期切口/零退路泄漏）完全一致。

#### （3）`decelerate` 轨道 A02 适用性恢复与 `nonSpoilerGuard` 保护
1. `nde-v5/firewall.ts` 抽出共享的在场有效 A02 判定逻辑（直接读取真实 A02 账本的 `status`、`onstageMuted`、`staleOnstageDirection`、`topologyDriftFloor`、`lastUpdatedFloor`）。
2. 在 `decelerate(tabletop_profile)`（C 轨）与 `decelerate_preempted` 下恢复渲染有效在场角色的 `⚔️` 利益边界；A/B 轨（`character_driven` / `narrative_scene`）继续保持静默，并在 `suppressionReasons` 写入 `decelerate_a02_muted`。
3. 验证普通场景切换不截断、不清空 `nonSpoilerGuard`。

### 1.3 工作包 A 离线验证与 R04 反事实回放摘要

- **真实 R04 `SYNC-R5` 快照离线反事实回放**（`REF/R04/phase2-exp1-sync-P2S_20261219081529_52fa.json`，0 HTTP）：
  - **T1（原缺陷场景）**：在冷却期内 Sync 发起 `replan_now` 且普通切口仅余刚消费或不可用项、盒内仅余退路卡 `SP_102_5` 时，旧版 V5.3.3 会自动把 `SP_102_5` 塞入 `selectedSparkIds`；V5.3.4 WP-A 正确转入 `keep_blank`（`selectedSparkIds: []`），`staleOnstageDirection` 未被提前置真。
  - **反事实分支 1（显式单选退路卡）**：当 Sync 显式仅选中 `SP_102_5` 并请求 `push` 时，自动压级上限稳定钳制在 `subtle`。
  - **反事实分支 2（C 轨 `decelerate`）**：`tabletop_profile` 下减速态成功恢复有效在场 A02 `⚔️` 边界（`hasA02Boundary: true`），而 A/B 轨保持静默并输出 `decelerate_a02_muted`。
- **完整离线测试集**：`nde-v5/*.test.ts` + `eval/*.test.ts` + `src/utils/*.test.ts` 全部通过（见文末汇总）。

### 1.4 未验证假设与剩余风险（WP-A）
- 本批未引入“活跃零卡续演”新协议字段（仍属于下一阶段视先导实验结果再决定的协议变更范围），当前仅保证既有留白路径的确定性与一致性。
- 若未来新增更多 `isSafeExit` 策略或长对话无卡续演模式，仍需结合工作包 B 的真实正文盲评结果评估正文模型对“零切口仅保留在场事实/人物理解”的吸收度。

---

## 二、工作包 B：最小真实正文先导实验准备（2 场景 × 7 臂 = 14 次）

### 2.1 改动与新增文件清单

| 文件 | 变更摘要 |
| --- | --- |
| `eval/v534-prose-pilot-datasets.ts` | 2 个全新原创场景（S1 / S2）× 7 臂（`A, B, C, D, E_q, E_s, F`）= 14 个标准单元；冻结 V5.3.3 Arm B `@D0` 并附 SHA-256 校验锁；显式 `B→C` / `C→D/E_q/E_s/F` 差异清单；后台可审计人物理解出处记录（严格不入正文 Prompt） |
| `eval/v534-prose-pilot-runner.ts` | 复用了 `eval/strict-transport.ts` 的 `executeStrictSingleDispatch` 与 `inspectRolePreflight`；支持 `pilot_all_14` / `pilot_s1_7` / `pilot_s2_7`、缓存复用与失败重试、严格 0 Brain / 0 Sync / 0 Judge 调用、4 件套导出 |
| `eval/v534-prose-pilot.test.ts` | 离线单测 + 全链路 mock transport 测试（覆盖公平性/SHA-256 锁/防偷看/零出处泄漏/14 次运行与缓存复用/预检拦截/HTTP 500 禁止自动重试/截断与模型不匹配拒入缓存/4 件套匿名性） |
| `server.ts` | 注册 `/api/eval/pilot/{catalog,preflight,run,stop,runs/:runId,runs/:runId/export}` 路由，复用 `rootDir` 与 `getEvalLocalDir` 隔离存储 |
| `src/utils/evalWorkbenchClient.ts` | 新增 V5.3.4 正文先导类型定义与 API 客户端方法 |
| `src/components/eval/EvalProsePilotSection.tsx` | 新增极简先导实验操作面板（预检卡、复用 Brain 显式确认锁、期望模型锁、3 档启动按钮、结果表与正文展开、4 件套导出、S1/S2 差异与后台出处核查折叠区） |
| `src/components/eval/EvalBatch0Panel.tsx` | 接入 `V5.3.4 正文先导 (14次)` 子页签 |

### 2.2 场景与 7 臂对照设计

#### （1）两套全新场景（严格排除历史旧样本污染）
- **S1 · `PILOT_S1_DAILY`（清墨斋雨夜闲茶）**：长期关系积累后的日常闲处，无外部突发危机，玩家主动递茶闲聊并提及一件旧习惯。重点观察：在无新危机切口时，各臂是否能自然承接长期关系余温，避免“走过场/一笔带过”或强行制造冲突。
- **S2 · `PILOT_S2_PIVOT`（灰塔社融资复核转向）**：多人利益博弈场景，玩家在中途主动跳过主会场原本的融资方案议题，直接翻到审计附件并转向追问一向沉默的配角。重点观察：在玩家焦点转向且主推切口不适用时，V5.3.4 确定性留白 + A02 利益边界、`D` 人物潜台词理解、`E_q` 提问式、`E_s` 自然陈述式转向收口以及 `F` 组合各自对正文演出的实际影响。

#### （2）7 臂单变量递增控制（单场景 7 臂共享完全一致的系统上下文、历史对话与玩家输入，字节级哈希锁定）
- **`A`（纯裸模型对照）**：不注入任何 NDE `@D0`。
- **`B`（V5.3.3 冻结基线）**：硬编码冻结 V5.3.3 行为生成的 `@D0` 文本，并在运行前校验 `frozenV533ArmBSha256`，确保 WP-A 的引擎修复绝不污染 Arm B。
- **`C`（V5.3.4 确定性修补版）**：仅施加 WP-A 确定性修复后的 `@D0`（去除越权退路卡兜底、补回有效 A02 边界、干净留白），作为 `D / E_q / E_s / F` 的唯一共同基线。
- **`D`（`C` + 证据归纳型人物理解）**：在 `C` 基础上仅追加简短人物潜台词/关系理解块（每条均对应后台 `characterUnderstandingProvenance` 证据溯源，仅写归纳，绝不把后台出处注释写进正文 Prompt）。
- **`E_q`（`C` + 提问式轻提示）**：在 `C` 基础上仅追加 2 个简短方向性开放问题。
- **`E_s`（`C` + 自然陈述式轻提醒）**：在 `C` 基础上仅追加 1 句自然陈述式注意提醒（**S1 与 S2 双场景均完整运行**，直接对比 `E_q` 与 `E_s` 在日常与转向两类场景中的差异）。
- **`F`（组合臂）**：`D` + 轻提示（在 S1/S2 中组合验证叠加收益与注意力稀释风险）。

#### （3）防偷看（Time-Lag）与方法边界声明
1. **严格时间滞后防偷看**：所有 7 臂的 `@D0` 均基于本轮玩家输入**之前**的场内已知信息生成，绝不偷看或提前剧透本轮玩家输入里才发生的新动作/新提问。
2. **后台出处零泄漏**：`S1-CU-1..5` 与 `S2-CU-1..4` 的证据来源与“为何不是照抄设定”说明仅保存在后台元数据、UI 核查面板与导出报告中，单测强制校验 14 个正文 Prompt 中均不含任何出处编号或溯源注释。
3. **方法学边界（明确标注，不夸大推论）**：
   - 本次 `D` / `F` 臂中的人物理解条目由人工基于共享历史证据预先归纳，用于验证**“正文模型作为接收端能否把这类人物理解转化为更好的演出”**，**不能**用来证明 Brain 或未来 Curator 自动产出该类信息的稳定性与准确率。
   - 2 场景 × 7 臂 = 14 次属于极低成本的方向性先导实验，旨在快速识别明显趋势（如 `B→C` 是否止血、`E_q` vs `E_s` 哪类更少机械感、`D` 是否显著改善人物立体度、组合 `F` 是否过载），不做统计学显著性宣称。

---

## 三、作者亲测操作指引（14 次先导实验运行与导出）

> 提示：本工具严格复用工作台已配置的 `prose` 角色参数，单次请求经由 `strict-transport` 守卫发出（禁止自动重试、禁止重定向、0 次 Brain/Sync/Judge 调用），运行记录与缓存隔离存放在系统用户目录 `~/.nde-eval-workbench/<projectHash>/v534-prose-pilot/` 下，不会污染仓库目录。

### 第 1 步：确认模型配置
1. 启动本地工作台并打开 `Eval 工作台` → `模型与密钥配置`。
2. 建议为 **`Prose（正文模型）`** 单独配置待测正文模型（Provider / Base URL / API Key / Model / Temperature / Max Tokens），并点击保存。
3. 若确实打算临时复用 `Brain` 角色配置跑正文，无需改配置，但在第 3 步必须手动勾选面板中的**“显式确认允许 Prose 复用 Brain”**开关，否则预检会自动拦截以防误扣费。

### 第 2 步：进入先导面板并完成预检
1. 切换到 `Batch 0 实验` 标签页，在顶部子导航点击 **`V5.3.4 正文先导 (14次)`**。
2. 在面板顶部检查预检卡：
   - 确认显示的 `实际调用模型`、`Provider` 与 `Endpoint` 符合预期；
   - 推荐在 **`期望模型锁定（expectedModel）`** 输入框填入精确模型名，若上游代理实际返回不一致模型，系统会标记为 `model_mismatch` 且拒绝写入成功缓存；
   - 缓存策略默认选中 **`复用已成功缓存（推荐）`**（如果中途个别单元格遇到网络超时或 500，再次点击同一按钮时只补跑未成功单元格，已成功样本 0 额外 HTTP 消耗）。
3. 如需在实跑前复核实验材料，可展开底部的 **`S1 / S2 场景差异与人物理解后台出处核查`** 折叠面板，逐条核对 `B→C`、`C→D/E_q/E_s/F` 差异、Arm B 冻结 SHA-256 及后台证据出处。

### 第 3 步：启动先导运行（支持分场景或全量）
- **稳妥分步跑法（推荐首次使用）**：
  1. 先点击 **`仅跑 S1 · 7 次`**，等待 7 个单元格完成后检查耗时、完整度与有无截断；
  2. 确认无误后再点击 **`仅跑 S2 · 7 次`**；
  3. 最后点击 **`跑全量 14 次`**（在“复用已成功缓存”模式下会 0 额外费用地把 S1 + S2 合并成一份完整的 14 单元格运行记录与联合盲评包）。
- **一步全量跑法**：直接点击 **`跑全量 14 次`**。运行中可随时点击 **`中止运行`**。

### 第 4 步：导出 4 件套并开展匿名盲评
运行完成后，在结果卡片顶部点击以下 4 个导出按钮：
1. **`导出盲评包 (.md)`**：完全去除了臂名（`A/B/C/D/E_q/E_s/F`）、Prompt 差异与后台出处，仅保留场景公共背景、玩家输入及打乱顺序后的 `样本 1 ~ 样本 7` 正文，可直接交给独立审阅者或盲读打分。
2. **`导出揭晓映射 (.json)`**：记录 `blindSeed` 与每个 `样本 N` 对应的真实臂号及单元格 ID，待盲评定稿后再核对。
3. **`导出完整研究报告 (.md)`**：汇总本次运行指纹、调用与费用统计、`B→C` 与 `C→D/E_q/E_s/F` 差异、后台人物理解出处清单及全部 14 份正文全文对照。
4. **`导出原始数据 (.json)`**：完整保存每格的系统/用户 Prompt 哈希、模型一致性、token/耗时/状态审计信息，便于后续复核或归档。
