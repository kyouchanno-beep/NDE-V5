# Build D 独立工程复核报告：微痕核销与正文实绩分离修复

> **交付物（仅此两份，生产工作区零改动）**
> 1. 标准 Git 补丁：`DOC/RESEARCH/D_微痕实绩修复.patch`
> 2. 本复核报告：`DOC/RESEARCH/D_微痕实绩复核.md`

---

## 1. 任务边界与基线核实

- **目标问题**：微痕卡（`sourceType === "trace"`）在正文只落笔其中一部分（甚至仅意象改写、完全未落笔、或被否定/转述）时，Sync 为防重推将其填入 `consumed_spark_ids`，但引擎随后把 Brain 原先设计的整条 `sp.onstage_spark` 原封不动写入 `macro.plantedTraces[].echo`，导致下一次 Brain Tick、编剧圆桌、诊断导出、快照导出、台账 UI 与 `A03_AFTERMATH_PAYOFF` 全部把“没写出来的设想”当成“正文已经坐实的既定事实”。
- **仓库基线说明**：
  - 任务约定基线为 `aa48560`。当前运行环境工作区 `/app/applet` 为代码快照，**不含 `.git` 目录**，无法在主工作区直接执行 `git rev-parse`。
  - 所有代码改动与补丁导出均在独立临时隔离副本（以当前未改动快照初始化独立 Git 仓库，补丁路径统一相对仓库根目录 `a/...` / `b/...`）中完成，并在**第二份全新干净基线副本**上通过 `git apply --check` 与 `git apply` 全量回归复验。
  - 主工作区生产源码（`nde-v5/*`、`eval/*`、`curator/*`、`src/*`）、共用文档（`DOC/NDE_互动创作首轮并行任务.md`、`DOC/NDE_主开发交接与当前进度.md`）以及冻结试玩包全程**零修改**。以下为本轮前后核验一致的基线 SHA-256 摘要：

| 文件 | SHA-256（修复前 / 交付后完全一致） | 状态 |
| --- | --- | --- |
| `NDE-V5.3.3.json` | `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2` | 冻结未改动 |
| `NDE-V5.4.0-playtest1.json` | `b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0` | 冻结未改动 |
| `nde-v5/types.ts` | `fac6b3a0a60b376043d09fc216f62103a49fbd110f153a8b99bced378ea9de5c` | 仅含于补丁 |
| `nde-v5/state.ts` | `8d72be223070266046208e9c66afcd958995ba50d39f007c3aeeae1de9642b22` | 仅含于补丁 |
| `nde-v5/orchestrator.ts` | `c764c8c97d763edd283b94e1f097a46ea5c546690800a145eb5fb8c03fe07fd8` | 仅含于补丁 |
| `nde-v5/prompts.ts` | `f2395e118251f3794a4bea82511036fef5b03343153e90c75cafe5e9b8a96488` | 仅含于补丁 |
| `nde-v5/funnel.ts` | `d4c98c5b7436e793d394a228dd8a029ffae229fd008e8a64a27d385d2e9fea89` | 仅含于补丁 |
| `nde-v5/snapshot-export.ts` | `90497d0c13b53649e85650fdf7cc8719f9943728102379884bf5778434887f82` | 无需改动（透传克隆） |
| `nde-v5/ui.ts` | `d2a9a14a820e541ba8d19061b53ab8f22787a9f92c19d6b4ce1c63820ec56ac2` | 仅含于补丁 |

- **约束核实**：`0` 次真实模型调用、`0` 个新增 Sync JSON 字段、`0` 处题材/剧情硬编码正则、`0` 处越界修改 `curator/`。

---

## 2. 完整数据路径调查（基线逐点核实）

对 `nde-v5/` 全目录检索 `plantedTraces`、`applySyncResult`、`consumed_spark_ids`、`sourceType === "trace"` 后，定位到完整失真链路共 9 个关键节点：

1. **Sync 核销契约（`nde-v5/prompts.ts:1459`）**
   - 原契约鼓励 Sync 将“已顺手落笔带过（哪怕半句话）”的 trace 卡填入 `consumed_spark_ids`，并声明“系统会将已核销的微痕卡自动归档进长线伏笔台账”。该设计初衷是防重推，却未与“正文实际写出了哪些细节”解耦。
2. **Orchestrator 调用入口（`nde-v5/orchestrator.ts:3351-3366`）**
   - `runMicroSync` 已持有当楼正文 `latest.proseExcerpt` 以及补核销漏跑楼层的 `turn.proseExcerpt`（`missedTurns`），但传给 `applySyncResult` 的 `allowedCatchupFloors` 仅含 `{ floor, swipeId }`，**完全未向 `applySyncResult` 传递任何当楼或漏跑楼层正文**。
3. **核销归档盲抄原案（`nde-v5/state.ts:1038-1063`）** — **核心根因**
   - `applySyncResult` 将 `sp.status` 置为 `"consumed"`（防重推）后，直接构造：
     ```ts
     motif: sp.onstage_spark,
     echo: sp.onstage_spark,
     ```
   - 无论正文实际写了整句、半句、改写、否定还是压根没写，`echo` 都被无条件写成 Brain 预先设计的完整 `sp.onstage_spark`。
4. **下一次 Brain Tick 注入（`nde-v5/prompts.ts:956-965, 1031`）**
   - 系统提示规则 5 与 `④ 已落草蛇灰线实录台账` 统一把 `plantedTraces` 标为“经场记确认已在对应楼层真写进正文”并输出 `已落笔微痕：${p.echo}`，直接诱导下一次 Brain 把未写出的后半句当作既成事实推进。
5. **编剧圆桌注入（`nde-v5/prompts.ts:1714-1716, 1837`）**
   - 在标题 `【已埋伏笔台账（已真写进正文）】` 下直接拼接 `已埋伏笔：${p.echo}`，导致编剧圆桌同步误判。
6. **诊断 Markdown 导出（`nde-v5/state.ts:3973-3980`）**
   - `### 2.2b 已埋伏笔台账 (plantedTraces)` 直接打印 `已埋伏笔：${p.echo}`，没有区分已证实、部分落笔、未见直证与原案。
7. **评测快照导出与水合（`nde-v5/snapshot-export.ts:189`）**
   - `pickWhitelistedMacro` 使用深拷贝透传 `macro.plantedTraces` 全部字段，且水合校验会原样保留扩展的可选字段（无需改动 `snapshot-export.ts`）。
8. **A03 回收算子触发与匹配（`nde-v5/funnel.ts:1655, 1829`）**
   - `selectTailConditionalOperators` 只要存在满足楼层冷却的 `plantedTraces` 记录就激活 `A03_AFTERMATH_PAYOFF`；未区分该记录究竟是否真的落笔过正文。
9. **面板渲染与时间线回滚（`nde-v5/ui.ts:6675-6685`、`nde-v5/state.ts:1443-1474`）**
   - UI 直接展示 `pt.echo`（若 `echo` 清空而不处理回退展示会出现空行）；`rollbackToFloor` 仅按 `p.floor > targetFloor` 裁剪，若引入 `evidenceFloor`（补核销真实实证楼层），回滚需同步校验。

---

## 3. 离线复现与修复前后对照（茶室 `88tc` F102 → F104）

> **证据标签说明**：本节使用 `历史模型产物`（`REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md` L163–L201 的真实 Brain 输出）+ `生产函数实跑`（`parseBrainProseOutput` → `validateBrainCommitPayload` → `mergeBrainPayload` 合并进 `BRAIN-07` F102 快照生成 `TR_102_1`）+ `手工样例`（F104 仅写烟盒印泥、未写窗台值班表的部分落笔正文）+ `模拟结算`（Sync 消费 `TR_102_1`，且故意令 `fact_line` 夹带未写出的值班表幻觉以检验“不把 `fact_line` 当实证原句”）。

- **真实历史微痕原案 `TR_102_1`**（`历史模型产物`）：
  - 焦点：`港口冷链实务链条`
  - 原案 `motif`：`老梁搁回木桌的烟盒边缘蹭着一点干涸的蓝黑印泥，与茶室窗台上那本翻旧的码头冷库温控值班表封皮印色如出一辙。`
  - 载体 `trigger_hint`：`老梁在茶室把烟盒搁回木桌时`
- **F104 部分落笔正文**（`手工样例`）：
  - `老梁慢条斯理地把烟盒搁回木桌边缘，周叙垂眼瞥见盒角蹭着一点干涸的蓝黑印泥。两人隔着茶汽站定，老梁没再绕圈子，直接开口问起冷库专利在满负荷工况下的实测数据。`
  - （仅写出烟盒边缘的干涸蓝黑印泥，**完全未写**茶室窗台与码头冷库温控值班表同色关联。）

### 修复前（基线 `生产函数实跑`）vs 修复后（打补丁后 `生产函数实跑`）

| 观测点 | 修复前（基线缺陷表现） | 修复后（补丁实跑表现） |
| --- | --- | --- |
| `sp.status`（卡片盒） | `"consumed"`（不再重推） | `"consumed"`（**保持不再重推**） |
| `plantedTraces[0].evidenceStatus` | 无此字段 | `"evidenced_partial"` |
| `plantedTraces[0].echo` | 盲抄整条原案（**含未写出的“茶室窗台上那本翻旧的码头冷库温控值班表封皮印色如出一辙”**） | 仅保留正文实证原句：`老梁慢条斯理地把烟盒搁回木桌边缘，周叙垂眼瞥见盒角蹭着一点干涸的蓝黑印泥。`（**不含“值班表”与“窗台”**） |
| `plantedTraces[0].motif` | 保留原案 | **完整保留原案供追溯**（不丢原设计） |
| 下一次 Brain Tick（`④`） | `已落笔微痕：老梁搁回木桌的烟盒边缘……与茶室窗台上那本翻旧的码头冷库温控值班表封皮印色如出一辙。` | `[TR_102_1｜F104 · 焦点：港口冷链实务链条 · 仅部分落笔] 正文实证摘录：「老梁慢条斯理地把烟盒搁回木桌边缘，周叙垂眼瞥见盒角蹭着一点干涸的蓝黑印泥。」（仅上述实证可视作已写，原案其余设想未见正文证实，不可当作已写事实）` |
| 编剧圆桌（`buildWritersRoomPrompt`） | 标题 `【已埋伏笔台账（已真写进正文）】`，正文含未写出的“值班表” | 标题降级为 `【伏笔微痕核销与实证台账（仅正文实证可视作已写）】`，仅注入正文实证摘录并注明其余原案未见证实 |
| 诊断 Markdown（`### 2.2b`） | `已埋伏笔：……值班表封皮印色如出一辙。` | 分层列出 `仅部分落笔`、`正文实证摘录：「…」` 与 `原案（供追溯，未见全文证实）` |
| 快照导出与水合（`EvalSnapshotV1`） | 无分级字段 | `evidenceStatus` / `evidenceExcerpt` / `evidenceFloor` / `evidenceNote` 完整无损往返 |

---

## 4. 最小修复设计方案与变更清单

### 核心设计原则
1. **消费防重推与正文实证解耦**：
   - `sp.status = "consumed"` 继续只负责“这张微痕卡已用过，不进下轮 Sync 候选盒、不再经 `@D0` 反复重推”；
   - `PlantedTraceRecord` 新增 4 个向后兼容的可选字段：`evidenceStatus`、`evidenceExcerpt`、`evidenceFloor`、`evidenceNote`，并保留原始 `motif` 供诊断与人工追溯。
2. **五档证据分级（`PlantedTraceEvidenceStatus`）**：
   - `evidenced_full`：所有可核实子句均在正文找到肯定性直证，无须照抄原案字面；
   - `evidenced_partial`：仅部分子句在正文得到肯定性直证，`echo` 与 `evidenceExcerpt` 仅摘录该部分正文原句，下游绝不把原案未写出的后半句传成已写事实；
   - `unverified_in_prose`：已核销防重推，但当楼/补核销正文未见可核实字面直证（含纯意象改写或根本未落笔），`echo` 置空，不抄原案、不抄 `fact_line`；
   - `unverified_negated_or_hearsay`：正文虽出现相关词面，但处于显式否定、转折否定、纯疑问或传闻/猜测语境，不予坐实，`echo` 置空；
   - `unknown_no_prose`：核销时缺少对应楼层正文依据（含漏跑楼层超出窗口未能取回正文），显式标为未知，不静默升格为已写。
   - **旧档兼容（`evidenceStatus === undefined`）**：显式标注“旧档历史记录·未作正文核验”，既不假装经过新核验，也不抹掉原有伏笔续脉，更不触发旧已消费微痕重推。
3. **无题材硬编码的正文核验器（`verifyTraceEvidenceAgainstProse`）**：
   - 纯规则/语言结构分析，位于 `nde-v5/state.ts`，不增加任何 LLM 调用，不依赖特定题材名词表；
   - 按中英文子句边界拆分原案（并剥离载体词元权重，避免仅写出载体如“把烟盒搁回木桌”就被误判为落笔）；
   - 在单句与相邻双句窗口中计算有效双字元/词块覆盖度，允许自然改写与语序变化，不逼迫照抄原句；
   - 通过句外传闻/疑问检测 + 转折分句作用域的局部否定检测，正确区分“整句否定/转述”、“同子句转折否定”、“前句无关否定+后句肯定”以及“前半肯定+转折后半否定（混合句判 `evidenced_partial`）”；
   - 当核销覆盖漏跑楼层（`allowedCatchupFloors[].prose`）时，在可核查楼层内定位真实实证楼层并写入 `evidenceFloor`；若正文完全未提供或存在未追回的漏跑楼层且现有正文无证据，显式落为 `unknown_no_prose`。

### 补丁改动文件清单（共 8 个文件，零越界）
- `nde-v5/types.ts`（+31/-0）：新增 `PlantedTraceEvidenceStatus` 及 `PlantedTraceRecord` 4 个可选实证字段。
- `nde-v5/state.ts`（+616/-25）：新增纯函数 `verifyTraceEvidenceAgainstProse` 与 `formatPlantedTraceStatusBadge`；扩展 `applySyncResult` 参数接收 `floorProse` / `allowedCatchupFloors[].prose` / `hasUnrecoveredMissedFloors`；分离核销与正文实证写入；扩展 `rollbackToFloor` 兼容 `evidenceFloor`；升级 `buildDiagnosticReportMarkdown` `2.2b` 分层展示（保留 `已埋伏笔台账` 标题兼容）。
- `nde-v5/orchestrator.ts`（+8/-2）：在 `runMicroSync` 向 `applySyncResult` 传入 `floorProse: latest.proseExcerpt`、`allowedCatchupFloors[].prose: turn.proseExcerpt` 及 `hasUnrecoveredMissedFloors: uncoveredMissedFloors.length > 0`。
- `nde-v5/prompts.ts`（+55/-8）：收紧 Brain 系统提示规则 5、Brain Tick `④` 分级渲染、Sync `consumed_spark_ids` 说明（**零新增 JSON 字段**）以及编剧圆桌 `plantedTraces` 分级渲染与动态标题。
- `nde-v5/funnel.ts`（+5/-2）：`A03_AFTERMATH_PAYOFF` 仅对已证实（`evidenced_full` / `evidenced_partial`）及旧档历史记录触发，不再对 `unverified_*` / `unknown_no_prose` 强行触发回收；`applyTracePayoffs` 模糊匹配兼容 `evidenceExcerpt || echo || motif`。
- `nde-v5/ui.ts`（+7/-2）：台账面板展示状态徽标，防止 `echo === ""` 出现空白行，并在非全量证实时以弱化小字展示原案追溯提示。
- `nde-v5/engine.test.ts`（+5/-1）：为既有直接调用 `applySyncResult` 的单元测试 #62 补传匹配的 `floorProse`。
- `nde-v5/trace-evidence-fix.test.ts`（+683，新增）：覆盖茶室 `88tc` 复现、8 类边界场景及 `NdeV5Orchestrator.runMicroSync` 真实端到端离线回归。

---

## 5. 八类核心场景与端到端链路对照表

以下所有结果均来自补丁应用后的 `nde-v5/trace-evidence-fix.test.ts` 自动化实跑（`生产函数实跑`），**0 真实模型调用**：

| 场景 | 证据来源标签 | `sp.status` | `evidenceStatus` | `echo` / `evidenceExcerpt` | Tick & 圆桌 & A03 表现 |
| --- | --- | --- | --- | --- | --- |
| **基准复现：茶室 `88tc` F104 仅写烟盒印泥** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `evidenced_partial` | 仅摘录烟盒印泥句；不含“值班表”与“窗台”；不抄 `fact_line` | Tick/圆桌仅传递印泥实证句，明示原案其余设想未证实 |
| **1. 完整写出同色关联（非逐字照抄）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `evidenced_full` | 正文自然改写双句摘录 | 正常以正文实证传入 Tick/圆桌；满 3 楼后正常激活 `A03_AFTERMATH_PAYOFF` |
| **2. 仅改写意象（词面无直接对应）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed`（防重推） | `unverified_in_prose` | `""`（不抄原案，不抄 `fact_line`） | Tick/圆桌标注“已核销防重推·正文未见直证”，严禁当既定事实；不触发 A03 |
| **3. 没落笔（仅写载体/完全未提）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed`（防重推） | `unverified_in_prose` | `""`（载体词不误算实证） | 同上，彻底杜绝空口坐实；保留 `motif` 供人工核查 |
| **4a-4c. 明确否定 / 传闻转述 / 纯疑问** | `历史模型产物` + `手工样例` + `生产函数实跑` | `consumed`（若被误核销） | `unverified_negated_or_hearsay` | `echo=""`；`evidenceExcerpt` 保留否定/转述原句供警示 | Tick/圆桌明确标注“正文呈否定/转述未坐实”，不触发 A03 |
| **4d-4f. 混合句（前半肯定+转折否定后半）/ 同子句转折否定 / 无关前句否定** | `历史模型产物` + `手工样例` + `生产函数实跑` | — | 混合句→`evidenced_partial`；同子句转折否定→`unverified_negated_or_hearsay`；无关前句否定→`evidenced_partial` | 混合句保留完整语境不裁剪转折否定 | 精确区分肯定子句与否定作用域，不发生整句误杀或误升格 |
| **5. 漏跑补核销（有正文 / 缺正文）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | 有补核销正文→`evidenced_partial`（`evidenceFloor=104`）；无正文或存在未追回漏跑楼→`unknown_no_prose` | 有正文时精准锚定漏跑 F104；缺正文时 `echo=""` | 不把缺正文静默当已写；`unknown_no_prose` 不触发 A03 |
| **6. 旧档兼容（无 `evidenceStatus`）** | `手工样例` + `生产函数实跑` | 维持 `consumed`（永不重推） | `undefined`（保留旧态） | 保留旧 `echo` | `@D0`/Sync 不重推不重发卡；Tick/圆桌诚实标注“旧档历史记录·未作正文核验”；不抹掉既有伏笔与 A03 回收 |
| **7. 重 Roll / Swipe 切换** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | 切回 `available` 后按新 swipe 重判 | Swipe 0 `evidenced_partial` → 切 Swipe 1 后旧账清空、按新正文重判 `evidenced_full` | 随新 swipe 精准更新 | 旧 swipe 的部分实绩不污染新 swipe |
| **8. 回滚（Rollback）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | 从 `consumed` 恢复 `available` | 回滚到核销前楼层后 `plantedTraces` 清空；回滚至核销楼之前但 `evidenceFloor` 之后亦可清干净 | 清空 | 状态与楼层时间线完全一致 |
| **端到端 Orchestrator `runMicroSync`** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `evidenced_partial`（真实从漏跑 F3 取证，`evidenceFloor=3`） | 仅含 F3 蓝黑印泥句，不含模拟 `fact_line` 幻觉 | 仅 1 次 Sync 调用，Prompt 无新增 JSON 字段 |

---

## 6. 干净基线补丁验证记录

在独立全新基线副本（未含本补丁的 `/app/applet` 完整拷贝初始化为 Git 仓库）上依次执行以下命令，全部零错误通过：

1. **补丁可应用性校验**
   - `git apply --check DOC/RESEARCH/D_微痕实绩修复.patch` → **通过（exit 0）**
   - `git apply DOC/RESEARCH/D_微痕实绩修复.patch` → **通过（exit 0，仅变更 8 个目标文件）**
2. **新增专项回归测试**
   - `node_modules/.bin/tsx --test nde-v5/trace-evidence-fix.test.ts` → **8 / 8 通过（0 失败）**
3. **TypeScript 类型检查**
   - `npm run lint`（`tsc --noEmit`）→ **通过（0 错误）**
4. **全仓库自动化测试套件（全量串行回归）**
   - `node_modules/.bin/tsx --test nde-v5/*.test.ts src/utils/*.test.ts curator/*.test.ts` → **226 / 226 通过（0 失败）**
   - `node_modules/.bin/tsx --test eval/*.test.ts` → **124 / 124 通过（0 失败）**
   - **合计：350 / 350 自动化测试全部通过，0 失败，0 跳过**
5. **生产构建验证**
   - `npm run build`（`vite build`）→ **通过（✓ built in 1.51s）**

### 尚未覆盖的验证范围（诚实声明）
- 未进行真实模型在线调用（遵照本轮“严禁新增真实模型请求”约束），因此未在真实酒馆对话流中实测真实 LLM 在新版 `prompts.ts` 文案下的 Sync 误核销率变化与 Brain Tick 下轮呼应质量变化。
- 未在真实 SillyTavern 浏览器宿主中对 `nde-v5/ui.ts` 新渲染的台账行进行肉眼视觉走查（仅做 TypeScript 编译与构建校验）。

---

## 7. 无法以最小改动解决的部分（后续演进边界）

本补丁严格遵守“不加新 LLM 调用、不改 Sync JSON 协议、不写题材硬编码正则、不越界 `curator/`”的最小确定性修复原则。以下 5 类问题**无法靠本最小方案彻底解决**，需在后续版本评估是否升级架构：

1. **低词面重合的纯意象/隐喻改写**
   - 若正文完全避开原案关键实体词，用高度文学化隐喻表达了同一伏笔（例如原案写“蓝黑印泥 / 冷库温控值班表”，正文只写“旧墨渍 / 冰柜台账本”），确定性双字元/词块核验会保守将其判为 `unverified_in_prose`（防误升格优先于防漏判）。这不会导致误重推，也不会虚构正文事实，但会降低该条微痕自动进入 `A03_AFTERMATH_PAYOFF` 强回收的灵敏度。若要识别深层同义改写，后续需依赖真实模型侧结构化归档（如 Curator / 史官或独立语义核验通道）。
2. **跨多楼层逐步拼合完成的微痕**
   - 当前核验器以单次核销窗口内的楼层（当楼或当次补核销涉及的漏跑楼层）为粒度，逐楼取最佳证据。如果作者在 F104 写了微痕前半段、在 F108 又自然补写了后半段，而卡片早在 F104 就已核销为 `evidenced_partial`，本补丁不会在 F108 自动回扫旧 `plantedTraces` 将其二次升级为 `evidenced_full`（除非重 Roll 或后续引入跨楼层证据累加器）。
3. **跨句/跨段隐性反讽、梦境嵌套与远距否定**
   - 当前否定与转述防护覆盖单句与相邻双句的显式否定词、转折分句与传闻/疑问标记；若正文先用整段肯定语气描写微痕，隔两段后才揭示“刚才全是主角脑中演练/梦境/错觉”，纯局部句法核验无法识别此类篇章级语用反转。
4. **Sync 模型自身对 `consumed_spark_ids` 的判断精度**
   - 本补丁已收紧 Sync 提示词，降低“正文完全没写或否定却误填 `consumed_spark_ids`”的倾向，并用程序核验兜底防止误写被传成事实；但如果某模型在实玩中频繁误把完全未写的微痕填入 `consumed_spark_ids`，该微痕虽不再伪造事实，却仍会提前消耗掉不再重推。彻底改善需待后续真模型实测观察或架构层支持“未证实核销的延迟复活/人工复核”。
5. **旧档（升级前存档）的事后精确拆分**
   - 升级前旧档中的 `plantedTraces` 仅保存了历史上盲抄的 `echo`，缺少当年对应楼层正文的核验结果。本补丁诚实将其标为“旧档历史记录·未作正文核验”并保留原有伏笔续脉，不会凭空追溯或重写旧档正文实绩。
