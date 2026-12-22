# Build D 第二版工程复核报告：微痕来源留档与四层解耦修复（V2）

> **本轮交付物（主工作区生产代码及冻结试玩包全程零改动）**
> 1. 第二版标准 Git 补丁：`DOC/RESEARCH/D_微痕实绩修复_v2.patch`
> 2. 本复核报告：`DOC/RESEARCH/D_微痕实绩复核_v2.md`
>
> **首轮研究反例原样保留**：`DOC/RESEARCH/D_微痕实绩修复.patch` 与 `DOC/RESEARCH/D_微痕实绩复核.md` 保持未修改，留作“在 TypeScript 中构造词面/否定/覆盖率伪核验器”失败路线的对照档案。

---

## 1. 对首轮补丁（V1）失败原因的定性复盘

独立审查使用真实茶室 `88tc` Brain 回包（`TR_102_1`）与生产结算函数复现了 V1 的两例高危假阳性：

1. **反例 A（语义相反）**：正文写“烟盒印泥与值班表印色**截然不同**”，V1 因未穷举“截然不同”进否定词表，判为 `evidenced_full`（正文实证），并将“正文实证”标签送入下一次 Brain Tick。
2. **反例 B（关系缺失）**：正文写“烟盒出现印泥，值班表**仅被风吹到地上**”，两段子句的名词双字均在正文中以肯定句出现，但核心命题“印色如出一辙”完全不存在，V1 仍判为 `evidenced_full`（正文实证）。

**根本教训**：在 TypeScript 中试图用否定词表、传闻词表、疑问词表、双字匹配与覆盖率阈值判断开放自然语言命题是否成立，不仅无法穷举反例，更危险的是会给错误结果盖上“程序已核实（`evidenced_full` / `正文实证`）”的虚假权威戳，比不核验更具误导性。

因此，V2 彻底废弃整套词面核验器路线，转向**确定性来源留档 + 四层职责分离**的最小架构。

---

## 2. V2 核心架构设计（零自然语言真假判断）

### 2.1 四层概念严格解耦

| 层级 | 数据载体 | 负责者 | V2 明确边界 |
| --- | --- | --- | --- |
| **1. 原案（Plan）** | `PlantedTraceRecord.motif` | Brain 生成 | 仅作后台/诊断/UI 人工追溯，**严禁**作为已发生正文事实回传给 Brain Tick、编剧圆桌或 A03 透镜。 |
| **2. 切口已使用（Consumed）** | `sp.status = "consumed"` + `micro.lastTraceLandedFloor` | Sync 核销 + TS 落盘 | 仅表示该微痕卡已用过、无需再经 `@D0` 或 Sync 重复投放；**绝不证明原案中的任何命题已在正文成立**。 |
| **3. 正文来源与回查证据（Provenance）** | `provenanceVersion: 2`、`floor`、`swipeId`、`branchSig`、`sourceFloors`、`uncoveredFloors`、`proseRefs`、`relatedFactIds` | TypeScript 确定性维护 | TS **只维护来源、楼层、Swipe、版本、截断标记与回滚一致性**，零 NLP 判真伪；优先复用 `ctx.recentTurns` 指针与现有结算楼层原始正文留档，允许明确表达“未判真伪 / 漏跑缺口 / 缺正文留档”。 |
| **4. 实际兑现（Payoff）** | `status = "paid_off"` + `payoffFloor` + `payoffNote` | Brain 自身（读取真实正文后发出 `- [伏笔回收]`） | 语义理解与实际兑现判断完全交还给具备自然语言能力的 LLM（Brain / 编剧圆桌）对照原始正文自行完成。 |

### 2.2 TypeScript 层的全部职责（确定性、无正则启发式）

1. **来源快照构建（`buildTraceProseProvenance` in `nde-v5/state.ts`）**：
   - 仅收集本次 Sync 实际覆盖的助手楼层（当前楼 `floorProse` 及 `allowedCatchupFloors[].prose`），按楼层升序写入 `sourceFloors` 与 `proseRefs`。
   - 仅做最基础的非空/非报错占位检查（长度 `>= 4` 且非 `[本轮正文未产出...`）与纯结构化首尾定长截断（单楼上限 800 字、多楼补核销每楼上限 500 字），一旦原文超长或上游 `harvester.ts` 已截断，显式打标 `truncated: true`。
   - 三档确定性来源状态（`PlantedTraceProvenanceStatus`，**绝非语义真伪结论**）：
     - `prose_attached`：本次核销覆盖楼层的原始正文留档已完整捕获（系统未判真伪）。
     - `prose_partial_gap`：本次补核销存在超出抓取窗口的漏跑楼层（记录于 `uncoveredFloors`），正文留档存在已知缺口。
     - `prose_unavailable`：核销时未捕获可用正文，正文实际落笔情况未知。
   - **复用既有字段**：直接复用 `PlantedTraceRecord.relatedFactIds` 关联本次结算写入 `micro.recentFacts` 的 Sync/catchup 账本 ID（例如 `EV_F104_1`），绝不将 `fact_line` 拷贝冒充正文原句。
   - `echo` 对 `provenanceVersion === 2` 统一置空 `""`，彻底切断原案盲抄。
2. **下游注入策略（`formatPlantedTracesForPrompt` in `nde-v5/prompts.ts`，Brain Tick 与编剧圆桌共用）**：
   - **零原案泄漏**：对 `provenanceVersion === 2` 条目，永不输出 `p.motif`。
   - **近轮复用指针（零重复 Token）**：若条目关联的 `proseRefs` 楼层仍全部位于本次 `ctx.recentTurns` 中（如 F104 → F106），仅输出一行确定性指针（`关联正文见上方 F104 实况，系统未判真伪，请直接核对对应楼层正文`）。
   - **远期出窗留档（保障完整伏笔长期可利用性）**：当结算楼层已滚出 `ctx.recentTurns`（如 F104 → F124），对最近 4 条未回收的出窗 v2 索引直接展开其受控原始正文留档（标明 `原始正文留档·系统未判真伪`，若截断则明示 `首尾结构化留档，中段已省略`）；更早的出窗条目自动折叠为单行索引以控制提示词预算。
   - **缺正文与漏跑缺口透明标注**：`prose_unavailable` 明示“缺正文留档无法确认，严禁当作已发生事实”；`prose_partial_gap` 明示具体缺失的漏跑楼层号。
   - **旧档兼容（`provenanceVersion === undefined`）**：绝不重推已消费旧微痕，不抹掉既有 `echo` 伏笔续脉，同时诚实标注 `旧档历史记录·未经来源留档核验`。
3. **A03 回收透镜与回收匹配（`nde-v5/funnel.ts`）**：
   - `prose_unavailable` 的 v2 记录不再单独触发 `A03_AFTERMATH_PAYOFF`。
   - 具备正文留档的 v2 记录满 6 楼仍可进入回查窗（保障完整伏笔甚至零词面重合隐喻伏笔的长期可回收性），但文案不再谎称“早年已落笔微痕”，改为诚实提示“早年已核销微痕索引，请先核对④中原始正文留档确认当年究竟写了什么”。
   - `applyTracePayoffs` 支持按 `id`、精确 `focus`，以及 `echo` 或 `proseRefs` 原始正文留档（不匹配后台 `motif`）完成回收落账。
4. **回滚与重 Roll 可靠性（`rollbackToFloor` in `nde-v5/state.ts`）**：
   - 除校验 `p.floor` 与 `p.swipeId` 外，同步校验 `sourceFloors` 与每一条 `proseRefs` 的 `floor` / `swipeId`；无论是单楼切 Swipe、删楼回滚，还是在漏跑补核销后切换早期来源楼层的 Swipe，均确定性清理失效来源记录并随检查点恢复微痕卡可用态。

### 2.3 补丁变更文件清单（共 8 个文件，0 越界）

| 文件 | 变更行数 | 核心职责 |
| --- | --- | --- |
| `nde-v5/types.ts` | `+41 / -4` | 新增 `PlantedTraceProvenanceStatus`、`TraceProseSourceRef` 及 `PlantedTraceRecord` 可选来源字段；复用 `relatedFactIds`。 |
| `nde-v5/state.ts` | `+286 / -25` | 新增纯确定性 `buildTraceProseProvenance` / `formatPlantedTraceProvenanceBadge`；`applySyncResult` 取消原案抄写、记录来源并关联 `relatedFactIds`；加固 `rollbackToFloor`；升级诊断导出 `2.2b`（保留 `已埋伏笔台账` 标题兼容）。 |
| `nde-v5/orchestrator.ts` | `+11 / -2` | `runMicroSync` 向 `applySyncResult` 透传 `floorProse`、`floorProseTruncated`、补核销楼层 `prose` / `wasTruncated` 与 `uncoveredMissedFloors`。 |
| `nde-v5/prompts.ts` | `+143 / -12` | Brain 系统规则 5、共用 `formatPlantedTracesForPrompt`、Brain Tick `④` 标题与编剧圆桌标题诚实改写；Sync `consumed_spark_ids` 说明微调（**0 新增 JSON 字段**）。 |
| `nde-v5/funnel.ts` | `+8 / -3` | `A03_AFTERMATH_PAYOFF` 排除 `prose_unavailable` 单独触发并诚实改写提示文案；`applyTracePayoffs` 兼容检索 `proseRefs`。 |
| `nde-v5/ui.ts` | `+25 / -8` | 台账卡片展示来源徽标与正文留档预览，后台原案退居弱化小字并注明“未当事实传给 AI”。 |
| `nde-v5/engine.test.ts` | `+14 / -6` | 同步更新 Tests #61 / #62 中 4 处旧缺陷契约断言（原断言要求盲抄 `echo = motif` 及旧标题 `已真写进正文`）。 |
| `nde-v5/trace-provenance-v2.test.ts` | `+771`（新增） | 8 组离线回归测试，覆盖两例审查反例与全生命周期边界。 |

---

## 3. 核心场景与审查反例对照表（全离线实跑）

以下结果均由干净基线打入 `DOC/RESEARCH/D_微痕实绩修复_v2.patch` 后执行 `nde-v5/trace-provenance-v2.test.ts` 实测产出（**0 次真实模型调用**）：

| 测试场景 | 证据标签 | `sp.status` | `provenanceStatus` | 下游 Brain Tick / 编剧圆桌实际所见 | 是否出现 `正文实证` / `evidenced_full` 或泄露 `如出一辙` 原案 |
| --- | --- | --- | --- | --- | --- |
| **审查反例 A：烟盒印泥与值班表印色“截然不同”** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `prose_attached`（`echo=""`） | 近轮 F106 指向“上方 F104 实况”；远期 F124 展示 F104 原始留档（含“截然不同”），明示“系统未判真伪” | **否（0 泄露，0 虚假实证）** |
| **审查反例 B：烟盒有印泥，值班表“仅被风吹到地上”** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `prose_attached`（`echo=""`） | 近轮 F106 指向 F104；远期 F124 展示 F104 原始留档（含“被风吹到了地上”），明示“系统未判真伪” | **否（0 泄露，0 虚假实证）** |
| **茶室 `88tc` 部分落笔（仅写烟盒印泥，且模拟 `fact_line` 夹带值班表幻觉）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `prose_attached`（`relatedFactIds` 仅存 ID） | `④` 与圆桌均只见 F104 真实印泥正文，**完全不见“值班表/窗台”**，不拷贝 `fact_line` | **否（0 泄露，0 拷贝 `fact_line`）** |
| **完整伏笔但零词面重合纯隐喻（“靛青旧渍 / 冷库折旧簿 / 一池墨里蘸出来的”）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `prose_attached` | F124（+20 楼）仍完整保留 F104 诗意正文留档，A03 以诚实口吻进入回查窗，Brain 可凭“靛青旧渍”或焦点顺利结算 `paid_off` | **否；且解决了 V1 误杀隐喻伏笔的盲区** |
| **完全未落笔（纯喝茶散去）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed`（防重推） | `prose_attached` | 下游仅见实际喝茶正文，不见原案“蓝黑印泥 / 温控值班表” | **否** |
| **超长单楼（>800 字）与 >4 条出窗折叠** | `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `prose_attached`（`truncated: true`） | 显式声明“首尾结构化留档，中段已省略”；超过 4 条未回收出窗记录自动折叠最早条目控 Token | **否** |
| **漏跑补核销（覆盖 `[104, 106]` 且 F102 缺口）& 缺正文** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `prose_partial_gap` / `prose_unavailable` | 分别明示“覆盖 F104/F106 · 漏跑 F102 缺留档”或“缺正文留档无法确认”；`prose_unavailable` 不单独触发 A03 | **否** |
| **旧档兼容（无 `provenanceVersion`）** | `手工样例` + `生产函数实跑` | 保持 `consumed` | `undefined`（旧态） | `@D0` 与 Sync 永不重推；Tick/圆桌诚实标为“旧档历史记录·未经来源留档核验”，保留既有伏笔与 A03 连续性 | 保留旧档原样，不伪造新核验 |
| **重 Roll / Swipe 切换 & 回滚（含补核销来源楼切换 Swipe）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | 恢复 `available` | 失效留档清空 | F104 切 Swipe、回滚 F102、或 F106 补核销后改切 F104 Swipe 均干净裁剪旧留档 | 完整回滚一致性 |
| **Orchestrator `runMicroSync` 真实端到端（漏跑 F3 + 当前 F5）** | `历史模型产物` + `手工样例` + `模拟结算` + `生产函数实跑` | `consumed` | `prose_attached`（`sourceFloors: [3, 5]`） | 仅 1 次 Sync 调用，0 新增 JSON 字段，真实 F3/F5 正文入档且不抄幻觉 `fact_line` | **否** |

---

## 4. 独立干净基线补丁与全量回归验证记录

在**第二份独立全新干净基线副本**（拷贝当前未改动 `/app/applet` 初始化为独立 Git 仓库，排除 `DOC/RESEARCH/D_微痕实绩*`）上顺序执行以下校验，全部零错误通过：

1. `git apply --check DOC/RESEARCH/D_微痕实绩修复_v2.patch` → **通过（exit 0）**
2. `git apply DOC/RESEARCH/D_微痕实绩修复_v2.patch` → **通过（exit 0，仅变更上述 8 个文件）**
3. `node_modules/.bin/tsx --test nde-v5/trace-provenance-v2.test.ts` → **8 / 8 通过（0 失败）**
4. `npm run lint`（`tsc --noEmit`）→ **通过（0 错误）**
5. `node_modules/.bin/tsx --test nde-v5/*.test.ts src/utils/*.test.ts curator/*.test.ts` → **233 / 233 通过（0 失败）**
6. `node_modules/.bin/tsx --test eval/*.test.ts` → **132 / 132 通过（0 失败）**
   - **全仓库合计：365 / 365 项自动化测试全部通过，0 失败，0 跳过，0 次真实模型调用**
7. `npm run build`（`vite build`）→ **通过（✓ built in 1.33s）**

### 主工作区与冻结基线核验
- 当前运行环境 `/app/applet` 快照不含 `.git` 目录；交付前已逐一核对 SHA-256，主工作区所有生产代码（`nde-v5/*`）、冻结试玩包（`NDE-V5.3.3.json`、`NDE-V5.4.0-playtest1.json`）以及首轮研究反例（`DOC/RESEARCH/D_微痕实绩修复.patch`、`DOC/RESEARCH/D_微痕实绩复核.md`）均**零字节改动**。
- **未覆盖范围诚实说明**：本轮严守离线约束未执行真实模型调用，未实测真实 LLM 在新版 `④` 索引文案下对远期留档的主动回收率，亦未在真实 SillyTavern 浏览器宿主中对 `ui.ts` 台账新样式做肉眼视觉走查。

---

## 5. 明确承认的能力边界（不制造伪精确核验器）

在“不新增常驻 LLM 调用、不扩张 Sync JSON 协议、不引入语义正则、不依赖未来 Curator”的硬约束下，**现有确定性信息根本不足以在 TypeScript 层可靠判定“微痕是否已实际兑现”**。V2 选择诚实承认并暴露这一边界，而非用伪精确规则掩盖：

1. **无法由代码确定性给出“已兑现 / 未兑现”二值结论**
   - 核销（`consumed_spark_ids`）只能证明 Sync 决定停止重推该卡片；真正发生了什么、是否成立、是否被反转或讽刺，必须由下游 LLM（Brain / 编剧圆桌）阅读关联楼层的原始正文自行判断。
2. **超长单楼（>800 字，或补核销单楼 >500 字）出窗后的中段截断盲区**
   - 当结算楼层仍在 `ctx.recentTurns` 中时，模型直接读取该楼完整正文（无截断盲区）；但当该楼滚出 `ctx.recentTurns` 后，为避免状态文件与 Prompt 无限膨胀，V2 仅保留首尾结构化摘录并显式标注 `truncated: true` / `中段已省略`。如果某条微痕恰好写在 2,000 字长回复的正中段且滚出近轮窗口，远期留档将无法覆盖该中段（需待未来离线全文检索或独立史官归档补齐）。
3. **远期多条未回收微痕的 Prompt 展开上限**
   - 为保护长存档的上下文预算，出窗后的原始正文留档默认仅展开最近 4 条未回收 v2 索引；更早条目自动折叠为单行来源索引（不丢失记录、不回传原案，但不再自动贴出全文）。
4. **Sync 误把“正文完全未写”的微痕提前核销**
   - V2 通过“不回传原案、附真实正文”彻底阻断了“未写却当已写”的事实污染，但若 Sync 模型在实玩中误把完全未提及的微痕填入 `consumed_spark_ids`，该微痕卡仍会被提前消耗而不再重推。本方案不试图在 TS 层推翻 Sync 的消费决策。
5. **跨多楼渐进拼合与旧档无留档记录**
   - 若微痕在 F104 核销、后半句直到 F108 才由正文自然补完，F104 的 `proseRefs` 仅覆盖 F104，不会自动回溯挂载 F108 正文；升级前的旧档因从未保存过当年楼层正文，只能诚实保留为“旧档历史记录·未经来源留档核验”。
