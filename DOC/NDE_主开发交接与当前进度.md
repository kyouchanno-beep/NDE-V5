# NDE V5 主开发交接与当前进度

> 本文档为长期可持续维护的权威主开发交接文档，供后续每一轮开发、独立审查与真实模型实验直接接续使用。
> **证据纪律**：文档严格区分三类状态——**① 已通过独立审查/实测验证**、**② 开发者本轮离线自测完成（待独立审查）**、**③ 尚未经真实模型验证的假设**。绝不将开发者自测误写为独立验收通过，绝不将离线测试等同于正文演出质量提升。

---

## 1. 项目定位与当前版本状态

- **项目定位**：NDE（Narrative Dynamic Engine）是面向 SillyTavern 环境的动态故事生态引擎，目标是在**不剥夺玩家主导权、不剧透后台底牌、不破坏人物独立性**的前提下，维持长篇 RP 的因果连贯、长期关系积累与自然叙事流动。
- **冻结内测发布包（严禁未经显式批准覆盖）**：
  - 文件：`NDE-V5.3.3.json`
  - SHA-256：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`
  - 状态：**完全未改动**，同时作为 V5.3.4 先导实验 Arm B 的真实离线对照源。
- **当前开发分支 / 源码状态**：
  - 源码已推进至 **V5.3.4 第一批（WP-A 确定性工程修复 + 专项修订）** 与 **WP-B 正文先导实验准备（2 场景 × 7 臂 = 14 次）**。
  - 注：当前工作区容器未包含 `.git` 元数据目录，因此交接以仓库实际文件与冻结包 `NDE-V5.3.3.json` SHA-256 为锚点；提交到 GitHub 时请以 `git diff` 与单测结果作为提交审计依据。

---

## 2. 权威设计文档与研究文档索引

### 核心设计宪法与工程契约
- `DOC/NDE_Prompt设计宪法.md` — 最高设计准则（玩家主权、认知隔离、低摩擦不绑架正文、防偷看与思考支持边界）。
- `DOC/NDE_Prompt工程契约与维护手册.md` — Prompt 字段结构、协议边界与维护红线。
- `DOC/NDE_V5.3+_第一层收矿熔炼_表A核心引擎算子与表B参考谱.md` — 核心叙事算子表。
- `DOC/NDE_V5.3+_第二层调度架构_三权分立与状态流设计.md` — Brain / Sync / Firewall 三权分立与状态流。
- `DOC/NDE_V5.3+_第三层落地架构_零剧透传导与回合节奏协议.md` — `@D0` 零剧透传导、降速轨道与节奏协议。
- `DOC/NDE_V5.3+_专题研究_大小漏斗与多轮演出传导.md` — 大小漏斗与披萨模型传导机制。
- `DOC/NDE_V5.3.3_施工与验收契约.md` & `DOC/NDE_V5.3.3_内部封版候选清单与实玩验收说明.md` — V5.3.3 封版基线契约。

### V5.3.4 架构研究与最新施工/复核文档
- `DOC/NDE_V5.3.4_核心叙事体验架构研究报告_第一阶段.md` — 长篇叙事体验瓶颈与人物理解方向论证。
- `DOC/NDE_V5.3.4_核心叙事体验架构研究报告_第二阶段.md` — WP-A 确定性修复与 WP-B 先导实验设计论证。
- `DOC/NDE_V5.3.4_第一批施工与先导实验准备报告.md` — 本轮修订后的 WP-A / WP-B 施工报告与作者亲测指南。
- `DOC/NDE_V5.3.4_先导实验离线复核材料.md` — 全部 14 份完整请求 Prompt、真实冻结 V5.3.3 Arm B vs WP-A Arm C 复现与哈希、人物理解溯源、`E_q` vs `E_s` 对照、4 组替代输入防偷看核查表及匿名盲评包样例。

### 历史实测与反事实研究依据
- `DOC/NDE_V5.3+_R03_Batch0盲评复核与切口改写_路由断点_跨轮兼容离线研究报告.md`
- `DOC/NDE_V5.3+_R04_Exp1实测跨案例诊断与离线反事实研究报告.md`（关联真实快照：`REF/R04/phase2-exp1-sync-P2E1_20261219204746_3fc7.json`）
- `DOC/NDE_V5.3+_R04_Exp2实测解析复核与跨题材长篇RP设计原则补充报告.md`（关联真实快照：`REF/R04/phase2-exp2-brain-P2E2_20261219210455_6e9b.json`）

---

## 3. 已完成并经早期/前置独立复核的成果（历史稳固基线）

- **V5.3.3 披萨模型第一阶段**：进行中切口保护、Candidate 焦点归属修复、跨盒候场简目、D0 动态承接、前置依赖保护、长输入尾部 OOC 保留、FN-01～FN-15 专项评测（此前独立复核通过，并已封存至 `NDE-V5.3.3.json`）。
- **Eval 工作台主干与单次模拟**：统一模型配置中心、strict-transport 单次派发守卫（拦截重定向/禁止自动重试）、Batch 0 与 Phase 2 评测工具、官方 Brain 单次模拟与零调用玩家输入分支预览（此前独立复核通过）。
- **R03 / R04 真实模型实测与反事实研究**：定位了退路卡冷静期误抓上台、空选诊断丢失、`decelerate(tabletop_profile)` 误静音有效在场 A02 等真实工程缺陷（作为本轮 WP-A 施工输入）。

---

## 4. 本轮新增完成项（开发者离线自测完成，**待独立审查**）

> **注意**：以下全部条目均在本轮完成修改并通过开发者本地离线单测、打包与浏览器自查，**尚未经过独立代码审查，也尚未执行任何真实模型 API 调用**。

### 4.1 WP-A 确定性工程修复（含小范围收口）
1. **退路卡（`isSafeExit`）职责、混合选卡降权与唤醒四层解耦**（`nde-v5/state.ts`, `nde-v5/firewall.ts`）：
   - 换盒首轮与冷静期自动兜底严格排除退路卡；冷静期仅余退路卡时干净转入 `replan_keep_blank`，不污染 `staleOnstageDirection`；
   - 冷却后补货按普通切口数量判断，不再被退路卡永久卡死；
   - 自动仅选退路卡自动压级上限锁为 `subtle`；
   - **WP-A-5**：`d0MaxPlotSparks >= 2` 且自动模式混合选中“普通切口 + 退路卡”时，仅将退路卡单张降权为 `[可选退路（轻托备选）]`（`safe_exit_mixed_pick_demoted`），普通切口保持原有推进力度，手动选卡与手动压级覆盖权完整保留。
2. **结构化 `nextD0ReasonCode` 替代脆弱中文字符串判定（WP-A-6）**（`nde-v5/types.ts`, `nde-v5/snapshot-export.ts`, `nde-v5/state.ts`, `nde-v5/firewall.ts`, `nde-v5/orchestrator.ts`）：
   - 引入 `D0ReasonCode` 枚举并写入所有 producer；`firewall.ts` / `state.ts` / `orchestrator.ts` 全部改用结构化谓词，仅在读取无该字段的旧档时回退旧中文文案兼容。
3. **无损空选原因诊断 & 6 类零卡路径全链路一致**（`nde-v5/state.ts`, `nde-v5/firewall.ts`）。
4. **`decelerate` C 轨恢复有效在场 A02 `⚔️` 边界**（`nde-v5/firewall.ts`）：`tabletop_profile`（C 轨）与 `decelerate_preempted` 恢复有效在场 A02；`air_aftermath`（A 轨）与 `inward_trace`（B 轨）继续静默并记录 `decelerate_a02_muted`。

### 4.2 WP-B 先导实验专项修订（真实基线、P0 预算/缓存与公平性）
1. **真实冻结 V5.3.3 Arm B 与当前 WP-A Arm C 双引擎离线复现**（`eval/v534-pilot-baselines.ts`, `eval/v534-prose-pilot-datasets.ts`）：
   - 彻底废除手写 Arm B，改为读取未改动 `NDE-V5.3.3.json` 在隔离 VM 实跑产出 Arm B，并在完全相同夹具上实跑当前 WP-A 产出 Arm C；两者均配独立硬编码 SHA-256 常量校验，且 `armCMatchesActualWpA === true`。
2. **实验样本公平性与严格防偷看修订**（`eval/v534-prose-pilot-datasets.ts`）：
   - 清除 S1/S2 共享上下文中的人为导演禁令；补充 S1 共享历史 F30 事实；
   - 重写 S1/S2 人物理解（明确分级：已确认事实/模式、合理非必然倾向、明确仍未明之处），剔除偷看 F46/F32 或无依据脑补；
   - 重写对称的 `E_q`（提问式）与 `E_s`（陈述式），显式允许维持现状、不起新波澜、或出现出人意料却合乎情理的反应；
   - 为 S1/S2 各增加 4 组离线替代玩家输入（延续、转向、离开、意外创意）并完成防偷看评估。
3. **P0 预算保护与 `cache.v2` 隔离修复**（`eval/v534-prose-pilot-runner.ts`, `eval/config-store.ts`, `server.ts`, `src/utils/evalWorkbenchClient.ts`, `src/components/eval/EvalProsePilotSection.tsx`）：
   - 统一 `resolvePilotEffectiveBudget`，严格尊重全局 `maxCallsPerRun` 与 `maxBudgetUsd` 硬上限（支持低至 `$0.001`，绝不抬升至 14 次或 `$1` 或 `$0.1`）；
   - 预检与运行期共享预算计算、保守输入成本拦截与未知单价显式告警；缓存命中 0 配额/0 费用，失败 HTTP 500 准确计入已派发次数且绝不自动重试；
   - 缓存键 `cache.v2` 纳入脱敏后的完整端点路径（区分同 Host 不同路径）、模型、采样、Armor 与自定义头哈希；独立 Prose 模式修改 Sync/Brain 不误失效 Prose 缓存；任何 API Key / Query 密钥均不落盘、不进报告。
4. **匿名盲评包与离线复核文档完善**：
   - `renderPilotBlindPacketMarkdown` 已包含完整共享评审上下文与中性 5 维评分表，严格零泄露臂名、`@D0` 与后台出处；
   - 生成 `DOC/NDE_V5.3.4_先导实验离线复核材料.md`；
   - 修正 `DOC/NDE_V5.3.4_第一批施工与先导实验准备报告.md` 中的文件名与轨道名笔误。

---

## 5. 待审事项与待完成任务（明确队列）

1. **【下一步 · 必做】独立审查本轮修订代码与离线材料**：
   - 审阅 `nde-v5/*`（WP-A-5 / WP-A-6 补齐）、`eval/v534-pilot-baselines.ts`、`eval/v534-prose-pilot-datasets.ts`、`eval/v534-prose-pilot-runner.ts`、`server.ts` 与 `DOC/NDE_V5.3.4_先导实验离线复核材料.md`。
   - 重点复核 14 份完整 Prompt、S1/S2 4 组替代输入防偷看判断、匿名盲评包结构与 8 项 P0 预算/缓存单测。
2. **【独立审查通过后 · 由作者执行】14 次真实正文先导实验（Prose only）**：
   - 使用工作台 `V5.3.4 正文先导 (14次)` 面板，按 S1（7 次）→ S2（7 次）→ 全量缓存合并（0 额外请求）流程运行真实正文模型；
   - 导出 4 件套，先基于匿名盲评包完成盲读打分，再对照独立揭盲映射归因。
3. **【待实验结果决定 · 暂不启动】V5.3.4 下一阶段演进决策**：
   - 根据 14 次盲评趋势（`B→C` 是否止血、`D` 接收端增益是否显著、`E_q` vs `E_s` 哪类更少机械感、`F` 是否注意力过载），再决定是否推进人物理解自动生成（Brain/Curator）、思考支持入生产或新协议字段，以及何时正式编译 `NDE-V5.3.4.json`。

---

## 6. 红线与严禁事项

1. **绝不私自改动或覆盖 `NDE-V5.3.3.json`**（验证产包编译必须使用 `node nde-v5/build.mjs --beta <tmp>` 并在验证后删除临时产物）。
2. **绝不未经作者授权发起任何真实付费 LLM API 调用**（开发与自测阶段保持 0 真实调用）。
3. **绝不触碰 `REF/GAL_RESEARCH/*` 与 `REF/doc/*`**。
4. **绝不修改 Brain / Sync 官方 JSON 输出协议**，绝不向生产 `@D0` 合入实验性人物理解、提问式提示或文风关键词补丁。
5. **绝不放宽 `selectDefaultFirstTurnSparks()` 换盒首轮单卡保护**。
6. **绝不扩大 14 次先导矩阵**，绝不静默抬高用户设置的调用次数或美元预算上限。
7. **绝不夸大证据等级**：离线单测不等于真实模型演出提升，开发者自测不等于独立审查通过。

---

## 7. 关键技术债与已知未验证假设

### 已知技术债（暂按范围冻结，不顺手大改）
- `eval/` 下部分旧工具（Batch 0 以外）仍沿用独立存储结构，后续若统一 Eval 存储层需单独排期。
- `NDE-V5.3.3.json` 目前仍对应封版前代码；待 V5.3.4 独立审查与先导实验定型后，再通过正式发版流程生成 `NDE-V5.3.4.json`。

### 尚未经真实模型验证的假设
- **假设 H1**：WP-A 确定性清理（`B→C`）是否能在真实正文模型上直观消除退路卡抢戏与 C 轨人物边界丢失。
- **假设 H2**：高语义增量、带未知边界的人物理解块（`D`）能否被真实正文模型转化为更立体的独立反应而不显生硬。
- **假设 H3**：开放视角参照的提问式（`E_q`）与语义等价陈述式（`E_s`）在日常留白（S1）与多人转向（S2）中，哪种更自然、更少指令感。
- **假设 H4**：叠加人物理解与开放视角参照（`F`）是产生协同增益，还是导致注意力稀释或过度解读。
- **假设 H5（本先导实验不覆盖）**：若 `D` 接收端有效，未来 Brain 或独立 Curator 能否在真实长对话中稳定、低幻觉、低成本地自动归纳出同质量人物理解。

---

## 8. 常用本地验证与构建命令

```bash
# 1. 运行全部离线自动化测试（0 真实 API 调用）
npx --yes tsx --test nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts

# 2. 单独运行 V5.3.4 WP-A 与 WP-B 核心专项测试
npx --yes tsx --test nde-v5/v534-deterministic-fixes.test.ts eval/v534-prose-pilot.test.ts

# 3. 隔离验证引擎产包打包（严禁直接不带 --beta 运行，避免覆盖 NDE-V5.3.3.json）
node nde-v5/build.mjs --beta 5.3.4-check
rm -f NDE-V5.3.4-check.json nde-v5/dist/nde-v5.beta.bundle.js

# 4. 校验冻结产包 NDE-V5.3.3.json 未被改动
sha256sum NDE-V5.3.3.json
# 期望：2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2

# 5. 前端类型检查与生产构建
npm run lint
npm run build
```

---

## 9. 核心源码与模块地图

- **生产引擎（`nde-v5/`）**：
  - `types.ts` — 全部状态与协议类型（含 `D0ReasonCode`、`lastEmptyPickDiagnostics`）。
  - `state.ts` — Sync 结算、退路卡/普通切口分流、结构化谓词、唤醒判定与状态合并。
  - `firewall.ts` — `@D0` 零剧透编译、混合退路卡单张降权、三轨减速与 A02 适用性、6 类零卡一致输出。
  - `orchestrator.ts` — ST 运行时主调度、指令冻结与手动覆写入口。
  - `snapshot-export.ts` — 脱敏白名单快照导出。
  - `v534-deterministic-fixes.test.ts` — WP-A-1 ~ WP-A-6 确定性回归与 R04 反事实测试。
- **V5.3.4 先导实验与 Eval 后端（`eval/` & `server.ts`）**：
  - `eval/v534-pilot-baselines.ts` — 读取未改动 `NDE-V5.3.3.json` 与当前 WP-A 同输入双引擎复现。
  - `eval/v534-prose-pilot-datasets.ts` — S1/S2 场景、真实冻结哈希、人物理解溯源、`E_q`/`E_s` 与 4 组替代输入。
  - `eval/v534-prose-pilot-runner.ts` — 统一预算守卫、`cache.v2` 隔离、严格单次派发与 4 件套导出。
  - `eval/v534-prose-pilot.test.ts` — WP-B-1 ~ WP-B-5 离线全覆盖测试。
  - `server.ts` — Express 后端 API（`/api/eval/pilot/*` 路由）。
- **前端工作台（`src/`）**：
  - `src/utils/evalWorkbenchClient.ts` — API 客户端与 TypeScript 类型。
  - `src/components/eval/EvalProsePilotSection.tsx` — V5.3.4 14 次先导实验面板（预检硬上限、告警、单轮收紧上限、真实哈希与 4 组防偷看核查）。

---

## 10. 下一轮接手快速启动清单

1. 先核对 `sha256sum NDE-V5.3.3.json` 是否仍为 `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`。
2. 阅读 `DOC/NDE_V5.3.4_第一批施工与先导实验准备报告.md` 与 `DOC/NDE_V5.3.4_先导实验离线复核材料.md`。
3. 若本轮尚未经独立审查：请先完成独立审查与问题收口；若独立审查已通过：直接按报告第三节指引运行 14 次真实 Prose 先导实验并归档匿名盲评结果。
4. 每次完成重要阶段后，直接更新本文档第 3～5 节与第 7 节，保持单份交接文档常青、客观、不跨级宣称结论。
