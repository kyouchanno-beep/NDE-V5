# B · 一次选择留下了什么：从现场到下次编剧的真实证据链

> 基线：`fde1ef4`（复核生产 `nde-v5/*` 与 A 的现场续演运行时 `scripts/scene-playtest/transforms.mjs`、现有 `curator/chronicle.ts` 与 `curator/tavern-jsonl.ts`）。所有结论严格区分 **【源码确认】**、**【离线单元测试复现】**、**【人工构造公开情景】** 与 **【待真机实玩验证】**。本次**零词表**、不改任何生产代码/提示/数据结构/A 目录/Eval/发布包，不发真实模型请求。

---

## 一、核心结论（先看差异、第一处损失与是否需要动记忆系统）

### 1. 这一例在近程（CP1/CP2，约 8 轮对话内）不用新增记忆系统（【离线单元测试复现】）

- **情景设定（【人工构造公开情景】）**：跑船搭档 **陆河（玩家）** 与 **沈青（管账搭档）** 正缺船坞春修尾款。F4 码头掮客 **韩五** 出钱买旧友 **陈泊** 当年的旧货单把柄；陆河同时答应沈青不对外透露顺风号缺钱。稍后在**完全相同的当下**（F8–F12），沈青独自收到一笔陈泊托付的加急船材单，须今夜答复。
  - **一旦丢失就会让编剧下次只能“照常接单”的关键证据**：① 陆河在缺钱时究竟**拒绝**还是**收钱交出**了陈泊的把柄；② 陆河答应了沈青**不外露船队缺钱**；③ **沈青当时在不在场、有没有听见那次抉择**（决定沈青是否有合法渠道因那次选择改变做法）。
  - **纯属玩家未说出口的原因（绝不可当作 NPC 已知）**：陆河心里念着「三年前陈泊替顺风号垫过一次泊位费」（拒绝分支）或「先补尾款日后再暗中帮陈泊兜底」（接受分支）。搭档只能知道**玩家做了什么选择**，不能自以为知道**玩家为什么这么选**。
- **在自然唤醒的下一场编剧输入中（CP2-wake · F12，`turnsSinceBrain = 5/5`）**：
  - 同一当下下，**分支 A（拒绝且搭档听见）**、**分支 B（收钱交把柄且搭档听见）** 与 **分支 C（拒绝但搭档不在场未听见）**，通过真实链路（`mergeBrainPayload → compileAdvisoryCompass → incrementShownSparks → validateAndSanitizeSyncResult → applySyncResult → evaluateBrainWakeup → harvestContext → buildBrainTickPrompt`）已经自然送出**截然不同的实际编剧输入**：
    - 分支 A 含「拒绝用陈泊旧货单把柄」+ `（知情/持有者：陆河、沈青）`；
    - 分支 B 含「收下韩五报酬并交出陈泊旧货单把柄」+ `（知情/持有者：陆河、沈青）`；
    - 分支 C 含「沈青当时在港务处办手续未在场」+ `（知情/持有者：陆河、韩五）`（沈青不在知情者列表中）。
  - **结论**：只要 Sync 正常记录且仍在默认近轮窗口内（默认 `100,000` tok 预算下 `recentTurnLimit = 16` 条消息 ≈ 8 轮对话，且 `recentFacts.slice(-8)` 覆盖近 8 次场记），**材料没有丢；此时若下次编剧仍写“沈青照常接单”，问题在创作层而非记忆层，应把下一步交回创作（Build A / Brain），这一例不用新增记忆系统。**

### 2. 真正发生“第一次丢失或变味”的四处具体位置（按时间先后，【源码确认】+【离线单元测试复现】）

| 序号 | 首次损失/变味位置 | 触发条件 | 对下一场戏的实际影响 | 归属层 |
| --- | --- | --- | --- | --- |
| **1** | **Sync 单楼层单条压缩与错写**（`nde-v5/prompts.ts` L1821–1825、`state.ts` L1404–1423） | ① 同楼层发生两件知情范围不同的事（陆河私下拒韩五 `[陆河,韩五]` + 回船答应沈青保密 `[陆河,沈青]`），单条 `fact_line` + 单数组 `fact_holders` 无法分挂，合并后 `沈青` 被并入知情者；② 弱模型 Sync 漏写拒绝或把玩家未出口的私念写进共享 `fact_line` | 同楼层知情边界立刻糊掉；若漏写拒绝，近轮正文还能暂时兜底，一旦滑出 16 条窗口即彻底失忆；若混入私念，后台无法自动拆回 | **Sync 协议 / Sync 抽取层**（后端不能靠猜补回） |
| **2** | **自然老化出近轮窗口时，`historyText` 剥离知情者与认知标签**（`nde-v5/prompts.ts` L1012） | 无需手工删上下文：自然推进过 8 轮（F24 时，F4 同时滚出 `ctx.recentTurns` 16 条与 `② 本阶段进展轨迹` 的 `recentFacts.slice(-8)`），落入 `【早年剧情编年史】` | L1012 写成 `[F4 场记归档] ${f.fact}` 而未调用 `formatLedgerFactLine(f)`——**恰好在原文消失的那一刻，结构化 `holders`（知情/持有者）、`involvedEntities`、`epistemicType`、`certainty` 全部被剥离**；若 `f.fact` 正文没顺嘴写明“沈青未在场”，知情边界就此丢失 | **Prompt 组装层**（后续开生产改动时仅 1 处小修点） |
| **3** | **粗粒度 `<summary>` 压掉 `[F4 场记归档]`**（`nde-v5/prompts.ts` L1008） | F4 滚出 `recentTurns` 且消息带有粗略第三方 `<summary>`（如“两人在码头处理杂务”） | `!summaryFloorSet.has(f.floor)` 会直接抑制同楼层 `recentFacts` 归档，用粗摘要替换掉含抉择的场记条目 | **Prompt 组装层** |
| **4** | **超 48 次 Sync 后未冷库归档事实物理淘汰**（`nde-v5/state.ts` L327、`ledger.ts` L426） | 自然推进超过 `SLOT_CAPS.MAX_RECENT_FACTS = 48` 轮，且期间 Brain 从未通过 `- [冷库归档]` / 里程碑 / 关系备注转存 F4 | `recentFacts.slice(-48)` 物理裁掉 F4，F4 从 `buildBrainTickPrompt` 中彻底消失 | **长局冷热分层交接层** |

### 3. 现有 Curator（`chronicle.ts` / `tavern-jsonl.ts`）此刻帮得上什么、帮不上什么？

- **结论：当前不必为了本例改造 Curator 或把它接入 Brain。**
- **能做到（【离线单元测试复现】）**：在 F24（Brain 已失去 F4 原文与 `recentFacts.slice(-8)` 时），现有绘卷与酒馆 `.jsonl` 导入投影均能按「陈泊」精确找回 F4 公开原文出处（`canRetrieveAtQueryFloor: true`），回退到抉择前的 **F2 命中数为 0**（零未来泄漏），且幕后 `backstageVault` 秘密零泄漏。
- **做不到 / 不能直接喂给 NPC（【源码确认】+【离线单元测试复现】）**：
  1. **能检索 ≠ 已喂给 Brain**：`curator/*` 当前完全独立于 `nde-v5/prompts.ts`（`fedToBrain: false`）；
  2. **没有逐 NPC 知情账**：Track A 防火墙会剥离后台 `holders`（F4 检索结果 `holders: []`，F3 仅标主角 `["陆河"]`，不含 `沈青`/`韩五`），只能找回公开原文，不能回答结构化的“沈青知不知道”；
  3. **未加标签的玩家私念留在玩家输入原文里**：F3 用户输入中的心理描写（`三年前陈泊替顺风号垫过一次泊位费`）留在 `player_direct` 绘卷条里——这对**玩家自己的绘卷**合理，但**严禁直接递给 NPC 当成人物已知**。

---

## 二、逐检查点、四类材料与唤醒状态取证（【离线单元测试复现】）

以下全部跑自 `scripts/choice-evidence/replay.ts`（零手填 `Converged`、零强迫唤醒、零虚构后续 Brain 回包、零手工删上下文），`SP_2_1`（韩五买把柄卡）在 F4 前经 `compileAdvisoryCompass` 实际选出并经 `incrementShownSparks` 记 `shownCount = 1`、F4 核销为 `consumed`。

### 1. 四类材料在 `buildBrainTickPrompt` 中的真实落点（以三主分支对照）

| 检查点与楼层 | 唤醒状态（`evaluateBrainWakeup`） | 本来就在最近对话（`【近轮真实正文】`） | 引擎独立保留（`② 进展轨迹` / `【早年编年史】` / 冷库） | 只在后台可用（非 NPC 已知） | 角色有渠道知道（沈青合法边界） |
| --- | --- | --- | --- | --- | --- |
| **CP1 · 眼前（F6）** | `shouldWake: false`（冷静期 2/5）→ **离线潜在输入检视** | 三分支均保留 F3/F4/F6 完整原文（含行动、保密承诺、私念与是否在场） | `② 本阶段进展轨迹`（近 8 条）完整保留 F4 行动与 `holders`（A/B:`陆河、沈青`；C:`陆河、韩五`）；冷库为空 | F3 未出口私念、`backstageVault` 秘密；C 分支 F4 拒绝仅 `陆河、韩五` 知情 | A：知拒绝+知保密、不知私念；B：知收钱+知保密、不知私念；C：仅知保密、不知韩五来过 |
| **CP2-early · 新话题（F8，`scene_shifted: false`，3/5）** | **生产与 `live_scene` 均为 `shouldWake: false`**（冷静期 3/5）→ **离线潜在输入检视**；漏斗未错算给 F4 旧卡（非 `converged`） | 同 CP1，F4 原文仍在 16 条窗口内 | 同 CP1；F8 新苗头「陈泊托付沈青单跑一趟加急船材单」写入 `③ 即兴新苗头` | 同 CP1 | 同 CP1（沈青正独自面对陈泊急单） |
| **CP2-scene-shift · 转场（F10，`scene_shifted: true`，4/5）** | **真实调度分叉**：生产（`play_picks`+旧盒失效）→ `pendingTopologyChange` 穿盾 **`shouldWake: true`（正常应唤醒可送）**；`live_scene` 运行时 → 软标记待重编、仍在冷静期 **`shouldWake: false`（离线潜在输入）** | F4 原文仍在 16 条窗口内（`earliestRecentFloor <= 4`） | F4 仍在 `② 本阶段进展轨迹`（含完整 `holders`） | 同 CP1 | 同 CP1 |
| **CP2-wake · 满冷静期（F12，5/5，`replan_now`）** | **生产与 `live_scene` 均自然 `shouldWake: true`（正常应唤醒可送）** | F4 原文仍在 16 条窗口内 | F4 仍在 `② 本阶段进展轨迹`（含完整 `holders`）；A/B/C 三分支提示词已清晰可辨 | 同 CP1；诚实 Sync 未把私念混进 `fact_line` | 同 CP1；**已有充分材料交回创作层写出不同后续** |
| **CP3 · 自然老化（F24，经 6 轮正常航务推进，未删上下文）** | 离线/自然检视（`earliestRecentFloor = 9 > 4`） | **F4 已自然滚出 16 条近轮原文窗口**（`hasChoiceAction: false`） | F4 已滚出 `② 本阶段进展轨迹`（`slice(-8)`），退入 `【早年剧情编年史】` 为 `[F4 场记归档] ...`——**`holders` 已被 L1012 剥离**；若 F4 带粗 `<summary>` 则连 `[F4 场记归档]` 也被 L1008 压掉；若继续自然推进到第 51 次 Sync（>48）则从 `recentFacts` 彻底淘汰 | F3 私念已随近轮原文自然退出；`backstageVault` 仍在后台 | 若 F4 `fact_line` 未用自然语言自带“沈青未在场”，此时结构化 `holders` 已丢失 |

### 2. 纠正归属后“暂时没唤醒”的调度核查（不改调度）

- **F8（新话题出现，3/5 冷静期）**：
  - `fde1ef4` 投入归属修复生效：F8 新话题「陈泊急单」**没有**借给 F4 已核销的韩五卡记功（`funnelMode` 未误升格为 `converged`，`pendingConvergePierce = false`）。
  - 此时生产走 `play_picks`（递出旧盒里的船坞工头卡 `SP_2_2`），而 A 的 `live_scene` 运行时 cleanly 压住无关旧卡（`d0StageMode = "live_scene"`、`d0SelectedSparkIds = []`）让现场直接顺演。
  - **没醒不自动等于漏戏**：F8 时 F4 原文仍在最近对话内，正文模型本身就能直接承接沈青收到急单的当下；后续已有明确的自然创作窗口：
    1. 冷却期满（`turnsSinceBrain >= 5`，本例 F12）时，由 `replan_now` / `staleOnstageDirection` / 可用常规卡 `<= 1` 自然唤醒；
    2. 冷却期内若真正出现连续两轮围绕新话题投入（`pendingConvergePierce`）、旧盒打空、`replan_urgent`、动态世界书切换或到期时钟，也会立即穿盾。
  - **确有潜在赶不上机会的唯一窄窗**：若用 `live_scene` 在 F10 发生跨场景转场（`scene_shifted: true` 且 `turnsSinceBrain = 4/5`），`transforms.mjs` 会把唤醒推迟 1 轮到 F12（而非像生产 `play_picks` 在 F10 立刻因 `pendingTopologyChange` 穿盾）；如果 F10 下一拍（F12）正是玩家推门撞见沈青已经自行拍板的揭晓时刻，这 1 轮延迟意味着 Brain 要等到 F12 结束才重编，赶不上为 F12 那一拍提前给出新编排。这属于 `live_scene` 留出顺演空间与提前重编之间的自然取舍，本轮不改调度，仅如实标明供 A 与实玩复核参考。

---

## 三、可运行复现命令与实际验证结果

### 新增文件（严格限定在 B 任务范围）
1. `scripts/choice-evidence/replay.ts`：完整离线复现与 CLI 矩阵打印脚本（复用 `nde-v5/*`、`scripts/scene-playtest/transforms.mjs`、`curator/chronicle.ts`、`curator/tavern-jsonl.ts`）。
2. `scripts/choice-evidence/choice-evidence.test.ts`：4 组 `node:test` 断言（`CE-1` 反事实三分支与生产/`live_scene` 对照、`CE-2` Sync 漏写/私念污染/同楼双知情冲突、`CE-3` 无删上下文自然老化三处后端损失、`CE-4` Curator 检出/F2 回退零未来泄漏/隐私与边界验证）。
3. `DOC/RESEARCH/B_一次选择留下了什么.md`：本报告。

### 运行命令与结果（【离线单元测试复现】）

```sh
# 1. 运行本轮新增离线复现测试与矩阵输出
node_modules/.bin/tsx --test scripts/choice-evidence/choice-evidence.test.ts
node_modules/.bin/tsx scripts/choice-evidence/replay.ts

# 2. 复跑相关模块回归（投入归属 + 绘卷/酒馆导入 + A 现场续演 + 本轮证据链）
node_modules/.bin/tsx --test nde-v5/focus-attribution.test.ts curator/*.test.ts scripts/scene-playtest/*.test.ts scripts/choice-evidence/*.test.ts

# 3. 核验类型检查、构建与冻结包 SHA-256
npm run lint
npm run build
sha256sum NDE-V5.3.3.json NDE-V5.4.0-playtest1.json
```

- `scripts/choice-evidence/choice-evidence.test.ts`：**4 / 4 通过**（`CE-1`～`CE-4` 全绿）。
- `nde-v5/focus-attribution.test.ts` + `curator/*.test.ts` + `scripts/scene-playtest/*.test.ts` + `scripts/choice-evidence/*.test.ts`：**52 / 52 通过**。
- 冻结包 `NDE-V5.3.3.json`（`2391732b...`）与 `NDE-V5.4.0-playtest1.json`（`b0a37e70...`）校验无变更。

---

## 四、剩余未知与后续建议（供作者与下游取舍）

1. **真实模型层的两处未验风险（【待真机实玩验证】）**：
   - 离线复现采用手工构造的 Sync 回包，证实了“若 Sync 正常记录，8 轮内 Brain 已经拿到足够区分三分支的材料”；但真实低价 Sync（DeepSeek Flash）在复杂双事件楼层里有多高概率**漏写拒绝**或**把未出口私念写进共享 `fact_line`**，以及 Neon 拿到完整材料后是否真能写出“沈青换一种做法”而非“照常接单”，仍须真机实玩检验。
2. **明确撤回/暂不启动项**：
   - **暂不新增记忆系统、暂不将 Curator 接入 Brain**：近程不缺材料；长程（>8 轮）最先损失的不是原文检索能力，而是 `nde-v5/prompts.ts` L1012 编年史回退未用 `formatLedgerFactLine(f)` 导致的 `holders`/`epistemicType` 剥离，以及 L1008 `<summary>` 压制场记归档。未来若实玩确认需要长局跨 10+ 轮记忆，优先修这两处极小组装点、并在 Sync 评估多事件/知情者拆分，而非重造一套新记忆索引。
