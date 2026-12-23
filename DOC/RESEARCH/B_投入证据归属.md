# B · 投入证据归属：玩家追的是新消息，别把功劳记给旧人

> 基线：`ee589e0`（生产漏斗原为 `7b5813e`）。所有结论严格区分 **【源码确认】**、**【离线单元测试复现】** 与 **【待真机实玩验证】**。本文为新交付文档，保留历史记录 [`D_玩家投入归属.md`](D_玩家投入归属.md) 未改动。

---

## 一、玩家能直接感受到的变化

1. **追新消息不再被错算成追旧人（【离线单元测试复现】）**
   - 码头场景下，F10 老许交还罗盘后告辞、同轮电台收到陌生呼号；F12 玩家收听并追查陌生呼号。
   - **修前**：无论 F10 后是否压住开会卡（码头原组 / 无卡组），只要带出无关新种子或读入已有混合整轮摘录，旧候选「老许交还罗盘」就会先被无关新种子错误打上 `hasStructuredHook = true`，并在 F12 借用 F10 整轮事实里的「陌生呼号」错误收束给老许、立刻穿盾唤醒总编剧。
   - **修后**：F10 的完整事实（`recentFacts`）与新苗头（`improvSeeds`）完整保留，不做剪句、不删种子、不清历史；但无关新种子不再替旧卡片候选背书，F12 追查「陌生呼号」也不再借用 F10 混合摘录升格老许或错误唤醒总编剧。原有独立唤醒条件（如到期时钟 `CLK_TIDE`、`replan_urgent`）不受影响。
2. **老许人走了，换人换载体继续追「同一块罗盘」，依然能自然收束并喂给总编剧（【离线单元测试复现】）**
   - F10 老许离去后，F12 无线电追查交还的罗盘曾被谁拆开、玩家转而托船主核查（不含「老许」、不手填 `Converged`）。
   - 依托与旧卡核心身份的跨词序独立事由片段（如 `["交还", "罗盘"]`）或连续事由短语（如 `修好的罗盘`），漏斗按生产路径自然升格为 `converged`、触发首次穿盾唤醒，并把完整进展带入 `buildBrainTickPrompt`（`A09_CONVERGE_DEPTH`）。
   - 同时，明确拒绝（`withdrawing`）、只想结案/旁观（`observing + decelerate`）、NPC 单方行动（`uninvolved`）和正常改道到另一张卡均按语义准确处理，不会锁死旧候选。
3. **不靠词表、不靠剪句、不改写旧存档（【源码确认】）**
   - 本次改动 **零词表**（未新增或保留任何句首词、标点分句、人名/代词/动作/题材表、卡序偏置或单纯抬高字串阈值）。
   - 读入已经写有混合 `evidenceExcerpts` 的旧档时，不改写旧档历史字段，在匹配阶段只读隔离，既覆盖旧档污染场景，又保持回溯与存档兼容。

---

## 二、改动范围与根因定位（【源码确认】）

### 实际修改文件（共 4 个）

| 文件 | 变更性质 | 关键说明 |
| --- | --- | --- |
| `nde-v5/funnel.ts` | 核心修复 | 区分旧卡核心身份（`focusTag` / `sourceId` / `onstage_spark`）与整轮混合 `evidenceExcerpts`；核验 `improv_seed` 与旧卡归属后再决定 `hasStructuredHook`；收紧旧卡候选的摘录桥接与改道继承边界；保留无词表设计与既有逐卡进展能力。 |
| `nde-v5/state.ts` | 1 行证据交接 | `applySyncResult` 调用 `advanceFunnelOnSync` 时传入只读的 `recentImprovSeeds: next.micro.improvSeeds`，供摘录桥接检查虚拟排除同楼层无关新种子，不修改任何存档结构或历史数据。 |
| `nde-v5/focus-attribution.test.ts` | 新增回归 | 追加 `B-1`、`B-2`、`B-3` 端到端链路测试（`mergeBrainPayload → incrementShownSparks → validateAndSanitizeSyncResult → applySyncResult → evaluateBrainWakeup` + `compileAdvisoryCompass` + `buildBrainTickPrompt`）。 |
| `DOC/RESEARCH/B_投入证据归属.md` | 本报告 | 记录复现命令、修前修后对照、串行回归结果与剩余结构边界。 |

> 未触碰项确认：未改动 `nde-v5/prompts.ts`、`nde-v5/llm.ts`、`nde-v5/firewall.ts`、`eval/*`、`scripts/*`、`DOC/BUILD/*`、`AGENTS.md`、`DOC/RESEARCH/D_玩家投入归属.md`，以及冻结发布包 `NDE-V5.3.3.json` / `NDE-V5.4.0-playtest1.json`（SHA-256 核验一致）。

### 四处底层根因与对应修复

1. **无关 `improv_seed` 替旧卡候选预支 `hasStructuredHook = true`**
   - **修前（`funnel.ts` Case 3 Spread→Candidate、Case 2 Pivot）**：只要 `Boolean(improvSeed)` 为真，即使候选由火花卡 `A` 建卡且 `improv_seed`（「船队电台收到陌生呼号。」）与卡 `A`（「船坞里老许把修好的罗盘交还，等人验货。」）毫无事由重叠，也会无条件将卡 `A` 候选设为 `hasStructuredHook = true`。
   - **修后**：引入无词表的 `doesTextMatchSparkCore`。仅当候选本身由自由 `improv_seed` 建卡（`seedSparks.length === 0`），或 `improv_seed` 确实与建卡火花核心存在事由重叠时，`improv_seed` 才提供 `hasStructuredHook`。
2. **Case 2 改道到新卡时错借旧候选的 `player_stance`**
   - **修前（`funnel.ts` Case 2 Pivot）**：依据 `prompts.ts`，当前有候选 `A` 时 `player_stance` 针对的是旧候选 `A`；但玩家改道触发另一张火花卡 `C` 时，代码曾把旧候选的 `player_stance === "investing"` 直接继承为新卡 `C` 的 `hasStructuredHook = true`。
   - **修后**：Case 2 改道建新卡时，不将针对旧候选的 `player_stance === "investing"` 继承为新卡的已确认投入（仅匹配新卡核心的 `improv_seed` 才赋予钩子；玩家下轮真正继续追 `C` 时自然收束）。
3. **火花卡候选无条件借用整轮混合 `evidenceExcerpts` 进行匹配与升格**
   - **修前（`funnel.ts` Case 2 `matchesCandidateSpark` / `improvMatchesCandidate` / `overlapsCandidate` 与 `reconcileFunnelOnBrainMerge`）**：整轮 `fact_line`（可能同时记录旧卡结案与无关新消息）被整体写入 `cand.evidenceExcerpts`，随后直接送入 `hasSemanticOverlap`。因此 F12 追查「陌生呼号」会命中 F10 摘录里的「陌生呼号」，即使没有 `improv_seed`、甚至只用逗号连接两句，也会误判为继续追旧卡 `A` 并穿盾唤醒。
   - **修后（三层判定，零剪句、不改写旧档）**：
     - `matchesCandidateSpark`、`improvMatchesCandidate` 与 `reconcileFunnelOnBrainMerge` 在火花卡候选（`sourceSparkIds.length > 0`）上只匹配**核心身份**（`cand.focus` + 绑定火花卡的 `focusTag` / `sourceId` / `onstage_spark`），不借用整轮 `evidenceExcerpts`。
     - `overlapsCandidate` 拆为三层：
       1. `directSparkMatch`：同焦火花再次核销，或同焦 `in_progress` 且明确 `investing`；
       2. `directCoreMatterMatch`：本轮 `turnMatterText`（`factLine + improvSeed`，避免混入无关核销卡文本）与候选核心身份直接事由重叠，或通过 `evaluateSparkEventRelevance` 命中绑定火花的结构化标签 / 至少 2 个独立非实体事由片段（从而支持「换载体追原事」如 `["交还", "罗盘"]`）；
       3. `verifiedExcerptBridgeMatch`：仅当前两层未命中、且需要借用旧轮摘录（如真实 REF 盒 `trackD1` 中 F98 在 `fact_line` 首次引出「港务冷库通行副卡」、F100 顺着同一对手方「老梁」继续追查）时，对火花卡候选同时要求：
          - (a) 旧候选已有确认投入（`cand.hasStructuredHook === true`）；
          - (b) 本轮 `player_stance === "investing"`（缺省不借摘录升格）；
          - (c) 本轮与候选核心共享至少一个非主角、非全盒泛在的对手方实体（`hasSharedDiscriminativeCoreEntity`）；
          - (d) 在只读虚拟排除同楼层无关 `improvSeeds` 后（`buildSanitizedExcerptContexts`，不改动状态内原文），仍存在非实体事由重叠。

---

## 三、可运行验证命令与修前修后对照

### 验证命令

```bash
# 1. 专项归属测试（含 D-1~D-7 与新增 B-1~B-3）
node_modules/.bin/tsx --test nde-v5/focus-attribution.test.ts

# 2. A 候选回归（确保零误伤）
node_modules/.bin/tsx --test scripts/scene-playtest/*.test.ts

# 3. 全量串行回归
node_modules/.bin/tsx --test --test-concurrency=1 nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts scripts/brain-playtest/*.test.ts

# 4. 静态检查与构建
npm run lint
npm run build

# 5. 冻结发布包完整性核验
sha256sum NDE-V5.3.3.json NDE-V5.4.0-playtest1.json
```

### 修前 vs 修后对照（【离线单元测试复现】）

| 测试场景 | 覆盖维度 | 修前结果（`ee589e0` / `7b5813e`） | 修后结果 |
| --- | --- | --- | --- |
| `B-1` 码头原组（12 格 × `。`/`，` = 24 组） | `keepB`（有无展示开会卡）× `seed`（有无新种子）× `stance`（`investing`/`observing`/缺省）× 句号/逗号 | **失败**：`seed=true` 时 F10 错置 `hasStructuredHook=true`；F12 借用 F10 混合摘录「陌生呼号」误收束给老许并穿盾唤醒（`orig(sep=。,keepB=true,seed=true,stance=investing)` 首格即报 `hasStructuredHook` 期望 `false` 实得 `true`） | **全部 24 组通过**：F10 `hasStructuredHook=false`，F12 绝不收束给老许、绝不因此唤醒，`recentFacts` 与 `improvSeeds` 完整保留 |
| `B-1` 码头无卡组（生产 `decelerate + d0_pick_ids:[]`，24 组） | 同上 12 格 × `。`/`，`，经 `compileAdvisoryCompass` 核对无卡选出 | **失败**：压住开会卡后仍因无关种子与混合摘录把 F12 收束给老许并唤醒 | **全部 24 组通过**：`compileAdvisoryCompass` 确认为无卡路径；F12 绝不收束给老许或误唤醒 |
| `B-1` 读入已有混合摘录旧档（16 组） | `legacyHook(false/true)` × `hasLegacySeed(true/false)` × `。`/`，` × `stance(investing/缺省)` | **失败**：旧档已含混合摘录时 F12 借用摘录误收束给老许 | **全部 16 组通过**：不改写旧档 `evidenceExcerpts`，F12 绝不误收束或误唤醒 |
| `B-1` 换场景改写（药铺安神汤 + 驿卒密信） | 有卡组 & 无卡组，零码头词汇 | **失败**：与码头同机制误收束给周大夫 | **通过**：新事独立，零词表泛化成立 |
| `B-1` 独立唤醒保留 | 到期时钟 `CLK_TIDE` 与 `replan_urgent` | 通过 | **通过**：独立唤醒机制完全保留 |
| `B-2` 换人换载体追原事（无线电查罗盘 + 托船主调查） | 跨词序独立片段 `["交还","罗盘"]`（不含老许）与连续短语 `修好的罗盘`，走全链路至 `buildBrainTickPrompt` | **失败**：F10 错置 `hasStructuredHook=true`，且跨词序换人追原事未依托核心独立片段直连 | **通过**：自然升格 `converged`，触发穿盾唤醒，推进事实准确进入 `buildBrainTickPrompt`（`A09_CONVERGE_DEPTH`） |
| `B-2` 四类对照行为 | 明确拒绝（`withdrawing`）、只想结案（`observing+decelerate`）、NPC 单方行动（`uninvolved`）、正常改道至新卡 `Z` | 部分易受旧钩子/改道继承干扰 | **全部通过**：拒绝/单方立即释放，结案不升格，改道干净切换到新卡 `Z` |
| `B-3a` 已确认 F10 + 无关新种子 + F12 问老许呼号 | F10 明确 `investing` 验收罗盘、同轮有无关 `improv_seed`「陌生呼号」，F12 问老许「陌生呼号」 | **失败**：F12 借用 F10 摘录中的「陌生呼号」误收束给老许（实得 `converged`） | **通过**：虚拟排除同楼层无关新种子后不再借用「陌生呼号」误升格 |
| `B-3b` 无标签单 2 字边界对照 | 无 `focusTag` 仅单 2 字「罗盘」vs 带 `focusTag:"罗盘"` | 仅靠混合摘录偶然命中或受阻 | **通过**：无标签单 2 字保守待定；补齐 `focusTag` 后稳定收束 |
| 既有回归全集 | `nde-v5`、`eval`、`src/utils`、`curator`、`scripts/brain-playtest`、`scripts/scene-playtest` | 基线 434 + 6 通过 | **437 / 437 串行全过 + 6 / 6 A 候选全过**，`lint` 与 `build` 全过，冻结包 SHA-256 零变动 |

---

## 四、剩余边界与最小结构缺口（诚实说明）

以下情形在当前不改 Sync 协议、不引入词表的前提下属于**确定性结算端的结构上限**：

### 1. 剩余误判边界（两种语义同构的最小反例）
- **条件**：旧档或某轮 F10 **已经确认投入**旧卡 `A`（`hasStructuredHook = true`），F10 的 `fact_line` 混入了与 `A` 无关的新事 `B` 且**没有对应的 `improv_seed` 标记 `B` 独立**；随后 F12 玩家向**同一个对手方（如老许）**追问无关新事 `B`，且弱模型 Sync **仍把 `player_stance` 错标为 `investing`**。
- **为什么 TS 不能单靠规则推翻**：这组入参在结构上与 `eval/single-brain.test.ts` 的 `trackD1`（F98 确认追「老梁」且正文新引出「港务冷库通行副卡」，F100 继续顺着「老梁」查「港务冷库通行副卡」并标 `investing`）**完全同构**——两者都是「前轮已确认投入 + 共享同一对手方 + 复用前轮正文里新出现的名词 + 本轮标 `investing`」。
- **最小结构缺口**：Sync 协议当前只有整轮单条 `fact_line` 与单个 `player_stance`，缺少**逐事归属标记**（例如标明本轮 `investing` 指向的是旧卡事由还是某条新事/新锚点，或在多事件混合轮次中分条输出事实与所属事由 ID）。

### 2. 可能漏掉的正确聚焦（信息不足时保守待定）
- **情形 A（无 `focusTag` 且换人换载体后仅剩单个 2 字共有词）**：若旧卡既无 `focusTag`/`sourceId`（如「船坞里老许把修好的罗盘交还，等人验货。」），玩家 F12 换人换载体后整句与旧卡正文**仅共享 1 个 2 字词**（如「陆河托船主查清罗盘的来路。」里只有「罗盘」，无第二个独立片段、无 3 字连续重叠、也未触发旧卡）。在不引入名词词表的前提下，单个 2 字片段与「此时」「正好」等偶发重叠不可区分，因此漏斗选择**保守待定**（`B-3b` 已验证：只要 Brain 给出结构化 `focusTag: "罗盘"`，或正文存在 2 个独立非实体片段如 `["交还", "罗盘"]` / 3 字连续事由短语如「修好的罗盘」，即可稳定收束）。
- **情形 B（纯同义改写且无结构化关联）**：若旧卡写「修好的罗盘」，F12 改写为「那只铜壳指北仪」且没有 `consumed_spark_ids` / `in_progress_spark_ids` / `focusTag` 指向，纯确定性 TS 无法在无词表/无模型语义绑定下建立等价映射；需后续由 Brain 补齐核心 `focusTag` 或由 Sync 输出显式目标引用。

### 3. 待真机实玩验证（【待真机实玩验证】）
- 真实线上模型在码头原组、无卡组及多轮复杂混合事实下实际吐出的 `fact_line`、`improv_seed` 与 `player_stance` 分布，仍需在作者同步并打包后通过真机实玩抽检确认，本次仅完成了离线确定性链路复现与全量回归。
