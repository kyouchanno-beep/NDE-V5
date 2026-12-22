# B 任务复核报告：绘卷摘录语境保真与抗截断修复

- **负责工作线**：Build B（Curator 与世界绘卷，独立工坊，不接生产）
- **基线依据**：仓库基线 `aa48560`（依据 `DOC/NDE_互动创作首轮并行任务.md` 共用约定与 B 任务、`DOC/NDE_长期协作与设计判断.md` 第四轮独立复核记录）
- **改动边界**：仅修改 `curator/isolation.ts`、`curator/chronicle.ts`、`curator/curator.test.ts`，新增本复核报告 `DOC/RESEARCH/B_绘卷摘录复核.md`。未修改 `nde-v5/*`、`eval/*`、`src/*`、`curator/offscreen.ts`、共享文档、`package.json` 及两个冻结独立包。
- **冻结包校验（未触碰）**：
  - `NDE-V5.3.3.json` SHA-256：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`
  - `NDE-V5.4.0-playtest1.json` SHA-256：`b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`
- **模型调用声明**：本次全程离线验证，**0 次真实模型调用**。文中反例对照均为基于公开工坊/生产函数构造的离线反例测试与离线快照回放，不包含实跑大模型长文整理评估。

---

## 一、独立复核反例与结构性根因分析

第四轮独立复核在《雾港旧约》F6 构造了以下反例：

- F6 公开正文：`林砚说：“我没说过沈砚已经上船，那只是码头上的传言。”`
- 同楼层后台 `dormantFacts`（`epistemicType: "hypothesis"`）：`沈砚已经上船`

在基线 `aa48560` 上直接复现，旧实现输出了：
- `safeInput.publicFacts`：`provenanceKind: "direct_chat_prose"`，`fact: "沈砚已经上船"`，`evidence: "林砚说：“我没说过沈砚已经上船，那只是码头上的传言。"`（末尾闭引号 `”` 亦被截断）
- `store.events` 与玩家视角 `projected.events`：`title: "沈砚已经上船"`、`summary: "沈砚已经上船"`
- `Track A Prompt`：`- [F6][direct_chat_prose][id=EV_F6_HYP_RUMOR] 沈砚已经上船`

溯源后确认，这并非单一判断漏掉否定词，而是 **4 处耦合的结构性缺陷**：

1. **裸子串包含被直接等价为完整原句核验（`curator/isolation.ts`）**：
   旧版 `locatePublicProseCandidate` 使用 `normalizeForLookup(turn.prose).includes(normalizeForLookup(fact))` 判定 `exactFactVerbatimInProse`。因为 `normalizeForLookup` 会剥离所有标点与引号，不仅否定/疑问/转述句内的真子串（如 `沈砚已经上船`）会被判为 `direct_chat_prose`，连跨句边界的拼接（如 `林砚摇头说不是沈砚。已经上船的是港务署的押运员。` 归一化后出现 `…不是沈砚已经上船的是…`）以及无引号后台判断命中引号内发言都会被误放行。同时，`verifyBackendCandidateAgainstPublicProse` 命中后直接回传了后台原文 `cleanText`，而非正文完整语段。
2. **断句器在成对引号内部断句并吞掉闭引号与短句（`curator/isolation.ts`）**：
   旧版 `splitProseIntoSentences` 使用 `split(/(?<=[。！？!?\n])/)` 并 `.filter((s) => s.length >= 4)`：
   - 遇到 `。”`、`？”` 时直接在标点后截断，把闭引号 `”` 丢进下一段并因长度 `< 4` 过滤掉；
   - 遇到单组引号内多句对话（如 `林砚摇头：“沈砚已经上船？别听码头胡扯，我压根没说过这话。”`）会在引号内部 `？` 处腰斩；
   - 长度不足 4 字的独立短句（如 `不是。`）会被直接丢弃。
3. **非相邻句子静默拼接（`curator/isolation.ts`）**：
   旧版 `scoredSentences.sort(byScore).slice(0, 2).sort(byIdx).join("")` 在长段中可能将第 0 句与第 2 句直接拼在一起，静默删除中间第 1 句，破坏语境连续性。
4. **标题生成器剥离引号并按首个标点截断（`curator/chronicle.ts`）**：
   旧版 `summarizeTitle` 先剥离 `[「」『』“”"（）()]`，再按 `[，。；！？\n]` 取首段，导致前置引语（`“沈砚已经上船，”茶摊阿婆压低声音，“码头上都在这么传，但我没信。”`）或疑问句在标题层被二次洗白回裸断言 `沈砚已经上船` 或丢失 `？`。

---

## 二、结构性修复方案（零关键词/否定词/人名/题材补丁）

本次修复**不新增任何否定词表、转述词表、人名表或题材关键词正则**，完全基于文本结构与语法边界解决：

1. **引号感知的完整语段切分（`segmentParagraphIntoIntactUnits` · `curator/isolation.ts`）**：
   - 按自然段（`/\n+/`）逐段扫描，维护成对引号与括号栈（`“”`、`‘’`、`「」`、`『』`、`（）`、`()` 及偶数个 ASCII `"`）；
   - 仅在引号深度为 0 时于句末终结符（`[。！？!?]`）切分，绝不在引号内断句；
   - 说话人前置对话（如 `林砚说：“……。”`）在闭引号回归深度 0 时保留闭引号完整收束；引语前置对话（如 `“沈砚已经上船。”茶摊阿婆压低声音道……`）不于首个闭引号处切断，保持后置说话人归属与引语绑定；
   - 不丢弃任何短句（如 `不是。`）；若段落内引号不配对，保守回退为整段完整输出。
2. **完整语段边界核验（`locatePublicProseCandidate` Pass 1 · `curator/isolation.ts`）**：
   - 彻底移除 `normTurnProse.includes(normFact)`；
   - 仅当 `normFact` 精确等于同一自然段内某段**连续完整语段** `units[start..end]` 的归一化文本，且同时满足三项结构保真约束时，`exactFactVerbatimInProse` 才为 `true`：
     1. **引号保真**：若正文语段含引号，后台文本也必须含引号（禁止无引号后台卡片剥离对话引号）；
     2. **疑问保真**：若正文语段以 `?`/`？` 结尾，后台文本也必须含 `?`/`？`（禁止疑问句退化为陈述句）；
     3. **前文说话人保真**：若 `start > 0` 且命中语段以开引号起始，不得脱离前一句说话人语境单独放行。
   - 即便通过 Pass 1，也直接输出正文原始片段 `matchedVerbatimSpan`，不再回传未经核验的后台字符串。
3. **严格连续语境窗口（`buildContiguousProseExcerpt` · `curator/isolation.ts`）**：
   - 凡未满足完整语段边界核验的命中（包括否定/疑问/转述句内子串、跨句命中、部分落地痕迹等），统一降级为 `provenanceKind: "prose_excerpt_only"` 并剥离后台措辞；
   - 若命中自然段长度 `<= 260` 字，直接保留整段完整正文；若超过 `260` 字，仅围绕最高分语段 `bestUnitIdx` 向左/向右连续扩展相邻语段（上限 `280` 字，且引语起始句必拉入前一句），从结构上杜绝跳句拼接（`unit[0] + unit[2]` 省略 `unit[1]`）。
4. **保真标题与 Track A 提示词补充（`curator/chronicle.ts`）**：
   - 重写 `summarizeTitle(text, maxLen = 36)`：仅规整空白换行，**绝不剥离引号、绝不按逗号/问号截断丢弃说话人或问号**；
   - 在 `buildPlayerChroniclePrompt` 铁律第 1 条补充一句原则说明：正文出现字面片段不等于命题成立，必须保留说话人、否认、疑问、转述与传言限定。

---

## 三、七类必查情形修复前后对照（离线反例复现）

> 说明：下列对照均基于同一套公开函数链路 `ingestChronicleBaseline -> projectChronicleAtFloor -> buildPlayerChroniclePrompt` 实测捕获，逐层核对 `safeInput`、`store`、玩家视角 `projected` 与 `Track A Prompt`。

| # | 情形（测试编号） | 输入正文与后台候选 | 修复前（`aa48560`） | 修复后（本轮） |
|---|---|---|---|---|
| **1** | **否定/传言句内子串（独立复核主反例 · Task B-1）** | 正文：`林砚说：“我没说过沈砚已经上船，那只是码头上的传言。”`<br>后台 `hypothesis`：`沈砚已经上船` | `safeInput`/`store`/`projected` 均为 `direct_chat_prose`，`title`/`summary`/`fact` 变为裸断言 `沈砚已经上船`；`evidenceQuote` 缺失闭引号 `”`；Prompt 输出 `- [F6][direct_chat_prose][id=EV_F6_HYP_RUMOR] 沈砚已经上船`。 | `provenanceKind` 降级为 `prose_excerpt_only`，审计记录 `backend_semantics_unverified_prose_only_emitted`；`safeInput`、`store`（`title`/`summary`/`evidenceQuote`）、`projected` 与 Prompt 全部完整保留 `林砚说：“我没说过沈砚已经上船，那只是码头上的传言。”`（含说话人、否定、传言限定与闭引号 `”`）。 |
| **2a** | **相邻跨句拼接（Task B-2A）** | 正文：`林砚摇头说不是沈砚。已经上船的是港务署的押运员。`<br>后台 `hypothesis`：`沈砚已经上船` | 归一化跨过句号命中 `…不是沈砚已经上船的是…`，输出 `direct_chat_prose` 裸断言 `沈砚已经上船`，且 `evidenceQuote` 丢弃前句仅剩 `已经上船的是港务署的押运员。`。 | `provenanceKind` 降级为 `prose_excerpt_only`；`safeInput`/`store`/`projected`/Prompt 均完整输出连续两句 `林砚摇头说不是沈砚。已经上船的是港务署的押运员。`，零裸断言。 |
| **2b** | **长段非相邻跨句与短句保留（Task B-2B/2C）** | 316 字三句长段（`u0` 提沈砚划名 + `u1` 260 字码头琐事 + `u2` 提上船者为稽查）；另测 `沈砚已经上船了吗？不是。` | 旧版 `slice(0,2)` 将 `u0` 与 `u2` 直接拼成 `u0 + u2`，静默删掉中间整段 `u1`；且 `不是。` 因长度 `< 4` 被断句器直接丢弃。 | `verifiedProseExcerpt` 严格保证为原段落的连续子串（`longPara.includes(excerpt)` 为真且绝不等于 `u0 + u2`）；短句 `不是。` 完整保留于切分结果中。 |
| **3** | **疑问句与引号内多句（Task B-3）** | 正文：`周叙压低声音问：“沈砚已经上船了吗？”`<br>后台 `hypothesis`：`沈砚已经上船`；另测引号内多句与去问号陈述匹配 | 输出 `direct_chat_prose` 裸断言 `沈砚已经上船`，`evidenceQuote` 丢闭引号 `”`；单引号内 `？` 会把整句腰斩。 | `prose_excerpt_only` 完整保留 `周叙压低声音问：“沈砚已经上船了吗？”`（标题、摘要、引文、Prompt 均含说话人、引号与 `？`）；引号内多句不再腰斩；无问号后台句无法命中带问号正文为 `direct_chat_prose`。 |
| **4** | **转述与前置引语归属（Task B-4）** | a) `茶摊阿婆听码头脚夫转述，说沈砚已经上船，但谁也没亲眼见过。`<br>b) `“沈砚已经上船，”茶摊阿婆压低声音，“码头上都在这么传，但我没信。”`<br>c) `“沈砚已经上船。”茶摊阿婆压低声音道，“其实谁也没亲眼见过。”`<br>d) `林砚冷笑一声，指着谣言纸条念出上面那句假话。“沈砚已经上船。”` | a/b 均输出 `direct_chat_prose` 裸断言 `沈砚已经上船`；b 丢闭引号 `”` 且 `summarizeTitle` 去引号+按逗号截断后标题直接退化为 `沈砚已经上船`。 | 4 种变体全部降级为 `prose_excerpt_only`，`title`/`summary`/`evidenceQuote`/Prompt 均完整保留引号、说话人与后置/前置限定，标题绝不退化为 `沈砚已经上船`。 |
| **5** | **正常完整肯定原句（防误杀 · Task B-5）** | 正文：`秋末海雾漫过雾港码头的石阶。林砚把柜台后那口挂钟擦干净，推过来半枚铜钥匙。`<br>后台 `fact`：`林砚把柜台后那口挂钟擦干净，推过来半枚铜钥匙。` | 放行为 `direct_chat_prose`，但 `title` 被逗号截断为 `林砚把柜台后那口挂钟擦干净`。 | 仍准确放行为 `direct_chat_prose`（`backendTextStripped: false`、审计暂存 0 条，无误杀），且 `title` 保留完整原句 `林砚把柜台后那口挂钟擦干净，推过来半枚铜钥匙。`。 |
| **6** | **后台 `relationNotes` 子串埋伏（Task B-6）** | 正文：`旁人胡说林砚只肯在见到实据时松口谈旧年航道，可他当场就笑了：“哪有这回事。”`<br>后台 `relationNote`：`只肯在见到实据时松口谈旧年航道` | `requireExactVerbatim: true` 被裸子串包含穿透，`RN_AMBUSH` 竟以 `direct_chat_prose` 进入 `safeInput.relationNotes` 与人物关系弧。 | 因未命中完整语段边界，严格拦截暂存（`backend_judgment_no_public_prose_grounding`），`relationNotes` 与人物关系弧均为空；同时 F6 真实正文经 `direct_prose_turn` 完整呈现，未被误藏。 |
| **7** | **部分落地/被否认的 `plantedTraces` 与失衡引号（Task B-7）** | 正文：`掌柜摆手否认：“什么坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石，全是同行瞎传的。”`<br>后台 `TR_42_1.echo`：`坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石` | 裸子串穿透为 `direct_chat_prose`，`landedTraces`/`store`/Prompt 均输出裸断言，丢失掌柜否认语境。 | 降级为 `prose_excerpt_only`（审计 `trace_design_partially_landed_prose_only`），完整保留掌柜否认与闭引号 `”`；`东街阵器铺` 仍不进入 `characters`；未闭合引号段落安全回退为整段完整输出。 |

---

## 四、既有安全边界与非误隐藏核查

- **真实经历未被大量隐藏**：在 `BRAIN-11`、`BRAIN-10` 以及 Task B-6（后台关系判断被拦截时）场景下，未被后台索引覆盖的真实正文楼层均通过 `direct_prose_turn` 正常进入绘卷，确保玩家亲历内容不丢失。
- **既有防回流与隔离能力全部保持**：
  - `Audit Repro #1A / #1B`（`plantedTrace` 未来兑现不回流、`jobAnchorFloor=8` 零未来泄露）通过；
  - `Round-3 Audit Repro #1 / #2A / #2B`（木马夹带秘密剥离、`<think>` 与 `historicalSummaries` 隔离、手动别名合并按 `effectiveAtFloor` 防回流）通过；
  - `Round-3 Audit Repro #3A / #3B`（历史水位保护、全文指纹与 fail-closed 状态输入校验）通过；
  - `Round-4 Repro #1 ~ #4`（真实 `BRAIN-11` / `BRAIN-10` 快照、冲突后台记录去重与语义解耦、非人物实体不进人物档案）全部通过。

---

## 五、回归验证命令与结果

| 检查项 | 执行命令 | 实测结果 |
|---|---|---|
| Curator 专项回归（含新增 Task B-1 ~ B-7） | `node_modules/.bin/tsx --test curator/curator.test.ts` | **24 / 24 通过**（0 fail，原 17 项 + 新增 7 项） |
| 全仓库离线测试套件 | `node_modules/.bin/tsx --test nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts` | **357 / 357 通过**（7 suites，0 fail） |
| 冻结独立包完整性 | `sha256sum NDE-V5.3.3.json NDE-V5.4.0-playtest1.json` | 与基线哈希完全一致（未触碰） |
| 类型检查与构建 | `npm run lint`（`tsc --noEmit`）+ `npm run build` | **全部通过**（0 TS 错误，构建成功） |

---

## 六、剩余风险与未覆盖边界（诚实披露）

1. **跨句/跨段后置推翻的陈述句边界**：
   若正文中存在一个完全独立、不带引号、不带问号的陈述句，紧接着在**后一句或后一自然段**才被说话人推翻（例如：`沈砚已经上船。林砚盯着纸条冷笑，说那是假消息。` 或跨段落澄清），而后台 `fact` 又恰好逐字等于前一句 `沈砚已经上船。`，则确定性 L0 在不引入语义模型或关键词规则的前提下，会将其视作 `units[0]` 的完整句匹配。此类跨句/跨段语篇反转的最终语义裁决仍需依赖 Track A 史官模型通读 `【一、玩家已读公开正文】` 作出 `eventAnnotations` / `factSupersessions` 判断。
2. **`certainty: "confirmed"` 在 L0 中的字面含义风险**：
   在当前 `types.ts` 与 `isolation.ts` 中，所有进入 `publicFacts` 的正文摘录都携带 `certainty: "confirmed"`，其设计语义是“**该段原文确曾在正文屏幕出现**”，而非“该段引语中的传言/命题为客观事实”。虽然本次已通过 `provenanceKind: "prose_excerpt_only"`、完整原句保真和 Track A 铁律提示词降低了误读风险，但下游若直接把 L0 的 `certainty: "confirmed"` 渲染为“已证实事实”徽章，仍可能对玩家造成视觉误解；后续接入或 UI 精修时建议将“出处已核验”与“命题真实性”在展示层进一步区分。
3. **超长无换行独白段落（> 280 字）**：
   当单个自然段超过 260 字时，连续窗口会在 280 字上限内围绕最高分语段向相邻句扩展（绝不跳句拼接）；若某条关键限定语位于同一超长段落中相距超过 280 字的远端句首/句尾，L0 节选窗口仍可能未能覆盖到远端句子（完整正文仍会完整提供在 `【一、玩家已读公开正文】` 中供模型审阅）。
4. **真实长上下文大模型整理实测尚未执行**：
   本轮严格遵循离线约束，未执行真实 LLM 调用；`buildPlayerChroniclePrompt` 新增的语境保真约束在真实大模型多轮增量整理中的遵循率，仍有待后续独立实测验证。
