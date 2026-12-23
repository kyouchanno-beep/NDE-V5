# D · 离场到重逢的玩家视角：让故人有后来，重逢留给玩家

> **工作线**：V5.4 编排轮（起点 `d2c2784`）· Build D（P1-E Curator 离线可运行原型）  
> **严格写入范围**：仅新增 `scripts/curator-reunion/` 与本文档，**0 修改**既有 `nde-v5/`、`curator/`、旧 `scripts/`、`src/`、`eval/`、`package.json` 及冻结包；**0 真实模型调用**；**0 词表**。  
> **信息来源标注约定**：文中严格区分 **`[源码确认]`**、**`[确定性程序输出]`**、**`[人工创作/模拟成稿]`**、**`[离线单元测试复现]`** 与 **`[待验接口与推测]`**。

---

## 第一页：玩家重逢时经历什么 vs 重逢前打开绘卷能看到什么

> **原创脱敏场景《青闸水纹号》`[人工创作/模拟成稿]`**：玩家「林舟」（来青闸修上游水闸的木工画图匠）在 `F0–F1` 路过蓝染坊「水纹号」，替掌勺师傅「宋禾」托稳竹竿，临行前借出一枚旧黄铜镇纸压色样单，说若七八天后回得早便顺路来喝凉茶、帮挑新招牌蓝布；`F4` 乘船离镇赴上游修闸。第六天傍晚（`F7–F8`），林舟修完一期闸板顺路再经水纹号。  
> **离场期间不向玩家推送任何「宋禾离场期间发生了什么」的幕后播报。**

| 玩家视角对照 | **玩家重逢时亲眼经历什么**（`F7–F8` `[人工创作/模拟成稿]`） | **重逢前（`F6` 时点）打开世界绘卷能看到什么**（`[确定性程序输出]` `projectChronicleAtFloor(store, 6)`） |
| --- | --- | --- |
| **第一眼的直观感受** | 还没到巷口，先看见水纹号后院换上了**新扎的青竹晾架**，几匹深蓝布迎风垂落；檐下挂着一条耐晒「雨前蓝」试布，布角正压着自己临走借出去的**旧黄铜镇纸**。 | 只看见截至 `F6` 的 `7` 条公开记录。最后一条是林舟在上游核对闸板尺寸。重抽为 `F6/S1` 后，末条换成他到西岸木料场避雨，原先打桩的记录随之撤下。 |
| **对方过着自己的日子** | 学徒小豆系着新锁边的青布围裙端出凉茶，笑着说前两天刚摆完**出师饭**，如今也能独当一面掌二缸水色（宋禾原本就要给小豆办出师、重扎竹架，**这件事与玩家无关**）。 | `F2` 仅保留玩家当时在正文切镜里读到的一笔 `reader_observed`（宋禾送走林舟后独自盘点靛泥、收好给小豆的老铜剪），**不写成林舟亲历，也不提前宣布小豆已经出师**。 |
| **旧约与当下的自由度** | 宋禾擦着手上的靛渍出来，把黄铜镇纸递回林舟掌心：“再等你两天，秋汛就把头缸误过去了。不过二缸里还留着半缸复染水，招牌布挑哪块、还是单纯进来歇脚喝茶，你自己定。”**玩家仍可帮忙挑布、追问近况，也可以只喝碗茶收起镇纸放下离开。** | `PROM_SIGN_CLOTH`（借出黄铜镇纸与顺路看布样之约）在 `F6` 时点清晰标为 **`open`**（未结），仅展示 `F1` 玩家原话出处；**不剧透头缸已自行开染**。 |
| **街坊传闻与幕后秘密** | 巷口陈婶探头嘀咕：“前两天见宋师傅急匆匆往城里当铺跑，八成是要把后院那口大铜锅卖了抵租子！”宋禾淡笑没接茬。玩家知道这是陈婶的猜测，而**宋禾暗中典当母亲银簪凑靛泥钱、恒昌布庄扣押租契尾款**这两条幕后真相均未抖出。 | `F4` 仅保留陈婶当时的一句猜测（以为水纹号要转租给对岸张记），严格标为 **`npc_belief`（来源：`陈婶`）**，不升格为事实。幕后暗库、硬底账裁决与未发生切口在输入防火墙已剥离，**重逢前秘密泄漏数 = `0`**。 |

> **重逢实际露面后（`F8` 时点）再打开绘卷 `[确定性程序输出]`**：仅新增 `4` 条经 `F7–F8` 公开正文核验的记录（林舟返镇、后院新竹架与试布、宋禾还镇纸留二缸、`陈婶` 猜卖大铜锅且保持 `npc_belief` + `holders: ["陈婶"]`）；`PROM_SIGN_CLOTH` 在 `F8` 核销为 `fulfilled`（回退滑块到 `F6` 仍恢复 `open`，零倒灌）；宋禾公开在场轨迹为 `F4:explicitly_offscreen -> F8:explicitly_onstage`；**典当银簪、布庄押契逼降价、未发生雨夜偷方三项后台秘密在 `safeInput` / `store` / `F2` / `F6` / `F8` 全链路仍为 `0` 泄漏**。

---

## 一、先指缺口：现有 Curator 原型离「玩家重遇一个活人」缺了哪一步

经逐行核对 `curator/chronicle.ts`、`curator/offscreen.ts`、`curator/isolation.ts`、`curator/types.ts` 与 `curator/demo-simulator.ts`（`[源码确认]`），现有底座已经做好了 **Track A 来源优先零剧透防火墙、全文+状态分支指纹、防倒灌时点投影** 以及 **Track B 证据抽取、隔离存储与生产状态零写回回执**——本原型直接复用，不重写。

但现有原型离「让玩家重遇一个活人」还差 **3 处紧耦合的中间缺口**：

1. **缺口一：Track B `BrainReunionCandidate` 缺少分支绑定与结构化前提失效检查（`[源码确认]`）**
   - 现有 `curator/types.ts` 中 `BrainReunionCandidate` 仅携带纯文本字段（`naturalTriggerCondition`、`spoilerSafeSurfaceCue`、`backstageContextForBrain`）与 `reviewStatus`。
   - 一旦玩家**提前回去**、**客观时钟逾期/硬底账状态变化**、或发生**分支切换 / 删楼回滚 / Swipe 重抽**，现有代码不会自动撤下或标记旧候选需要重审；同时 `updateReunionCandidateStatus` 改状态后，缺少面向 Brain 与玩家的**双通道只读输出包装**来硬性保证“改审核状态 ≠ 事情已发生、绝不直通 `@D0`、绝不强制回场”。
2. **缺口二：生产状态账无物理在场字段，缺少三路就绪合并视图（`[源码确认]`）**
   - `curator/offscreen.ts` 的 `deriveOffscreenContextFromSnapshot` 诚实区分了归档材料丰富度（`materialReadiness`）与物理下落（`whereaboutsKnown`），但因 `NdeV5State` 本身没有结构化在场字段，该函数始终返回 `whereaboutsKnown: false`（`materials_ready_whereabouts_pending`）。
   - 要在不靠“几楼没出现”猜离场的前提下跑通“充分 / 缺材料留白 / 路人略过”三路分流，需要一个只读桥接把 **Track B 归档材料核验 + Track A 已确认离场记录（`presenceHistory`）+ 无牵连路人标记** 显式合成为可审计的就绪矩阵。
3. **缺口三：缺少「重逢公开成稿落地 → 重采回看与候选收口」的端到端校验（`[源码确认]`）**
   - 既有测试分别验证了 Track A 投影和 Track B 隔离推演，但没有把“独立公开重逢正文落地后，重跑 `ingestChronicleBaseline` + `projectChronicleAtFloor`，确认公开变化进绘卷、传闻留来源、未揭原因留后台、且对应候选自动收口为 `resolved_in_public_prose`”串成一条可换输入复跑的闭环。

### 本轮新增的最小只读适配（`scripts/curator-reunion/`）

| 新增文件 | 职责与边界 | 标注口径 |
| --- | --- | --- |
| `scripts/curator-reunion/reunion-bridge.ts` | 最小只读桥接层：`evaluateThreeWayOffscreenReadiness`（复用 `deriveOffscreenContextFromSnapshot` + `runDeterministicOffscreenReadinessCheck`）、`buildReunionBridgePacket`（复用 `validateAsyncCommitAgainstLiveTimeline` + 结构化前提判定，分别输出 `brainPrivatePackets` 与 `playerVisibleView`）、`runPostReunionPublicAudit`（复用 `ingestChronicleBaseline` + `projectChronicleAtFloor` + `auditPayloadForSecretLeaks`）。**零词表、零生产写回。** | `[确定性程序输出]` |
| `scripts/curator-reunion/scenario.ts` | 原创脱敏场景《青闸水纹号》四阶段夹具、手工离场推演提案（显式标 `origin: "offline_demo_mock"`）、独立模拟公开重逢成稿（`F7–F8`），以及正常 / 提前回去 / 逾期未赴约 / 分支切换 / 删楼回滚 / Swipe 重抽对照构造器。 | `[人工创作/模拟成稿]` + `[确定性程序输出]` |
| `scripts/curator-reunion/demo.ts` | 仓库根目录可执行的 CLI 演示入口，支持 `--mode=all\|normal\|early_return\|missed_appointment\|branch_rollback\|custom` 与 `--days` / `--clock` / `--clock-status` / `--ledger-status` / `--appointment` 实时换输入，严格分栏打印 **玩家视图** 与 **开发审计输出**。 | `[确定性程序输出]` |
| `scripts/curator-reunion/reunion.test.ts` | 8 组 `node:test`。前 5 组验四阶段、前提和候选隔离，`CR-6` 至 `CR-8` 直接验玩家绘卷、出处和观察时点。 | `[离线单元测试复现]` |

---

## 二、四阶段跑通证据与反事实 / 分支隔离实测结果

### 1. 离开时（`F0–F6`）与离场期间三类人物区分（`[离线单元测试复现]`）

- **三层信息与独立私事（`CR-1`）**：
  - `F1` 玩家借镇纸与顺路看布之约 → `pc_known`（`holders: ["林舟"]`）；
  - `F2` 宋禾在林舟离巷后独自盘点靛泥、为学徒小豆收好老铜剪（**与玩家无关的个人安排**）→ `reader_observed`（不伪装为 `pc_known`）；
  - `F4` 陈婶猜水纹号要转租张记 → `npc_belief`（`holders: ["陈婶"]`）；
  - `F_F2_HIDDEN_PAWN`（未在正文公开的后台典当银簪事实）被 Track A 防火墙截留进 `withheldFactsAudit`，`backstageVault`（`backstageVaultChars > 0`）与未落地切口（`unlandedSparksStripped >= 1`）物理剥离，全链路泄漏 `0`。
- **离场三路就绪区分（`CR-2`）**：
  - `deriveOffscreenContextFromSnapshot` 首先如实返回 `overallReadiness = "materials_ready_whereabouts_pending"`，且所有角色 `whereaboutsKnown === false`（证明不按楼层数猜离场）；
  - 结合 Track A `F4` 明确离场记录与结构化档案，就绪矩阵清晰分出三路：
    1. **宋禾** → `sufficient_for_simulation`（`material = rich_materials` + `TrackA = explicitly_offscreen` → `simulate`）；
    2. **周客**（河埠一闪而过的外地漆商，以及缺独立弧光/关系的陈婶、小豆）→ `insufficient_materials_abstain`（`cannot_simulate`，诚实留白，不编造下落）；
    3. **赵伯**（摆渡老汉，无未竟牵连与绑定时钟）→ `no_update_needed_quiet_skip`（`quiet_skip`，不造流水账）。
  - 经明确标注为 `offline_demo_mock` 的手工推演通过 `commitOffscreenSimulationProposal` 提交：`productionStateMutated === false`、`writtenProductionFields === []`、所有演化锁定 `epistemicTier = "backstage_unrevealed"` 且 `promotedToChronicle = false`、候选默认 `quarantined_draft`。

### 2. 可能重逢：同一初始材料换输入后的实际程序裁决对照（`[确定性程序输出]` + `[离线单元测试复现]`）

下面所有结果均来自同一份 `F0–F6` 离开基线与同一批隔离候选（`CAND_REUNION_WINDOW_OPEN` 与 `CAND_REUNION_WINDOW_MISSED`），仅替换结构化输入，由 `buildReunionBridgePacket` **实际代码**裁决（非打印预写结局）：

| 输入场景 | 结构化输入变化 | `CAND_REUNION_WINDOW_OPEN`（`preserve_entry`）程序裁决 | `CAND_REUNION_WINDOW_MISSED`（`irreversible_cost`）程序裁决 | 撤下/生效的实际结构化依据 |
| --- | --- | --- | --- | --- |
| **正常重逢** | `days=6`, `CLK=3/4 ticking`, `HL=active`, `window_open` | **`eligible_for_brain_review`**（`needsReReview=false`） | `withdrawn_premise_invalidated` | 5 项结构化前提全通过；玩家 `F6` 视图仍无任何场外剧透 |
| **反事实 1：提前回去** | `days=2`, `CLK=1/4 ticking`, `returned_early` | **`withdrawn_premise_invalidated`**（`needsReReview=true`） | `withdrawn_premise_invalidated` | 同分支校验通过（`ok=true`），但 `PREM_OPEN_ELAPSED`、`PREM_OPEN_CLOCK`、`PREM_OPEN_APPT` 失败 → **代码实际撤下原第 6 日重逢候选** |
| **反事实 2：逾期未赴约** | `days=11`, `CLK=4/4 ready`, `missed_window` | **`withdrawn_premise_invalidated`**（`needsReReview=true`） | **`eligible_for_brain_review`**（`needsReReview=false`） | 秋汛交货窗逾期导致 `preserve_entry` 失效撤下，由 `irreversible_cost` 候选接棒（真实代价落地，不替玩家代演重逢） |
| **反事实 3：前提被打断** | `days=6`, `CLK=3/4`, `HL_VAT_LEASE=invalidated` | **`withdrawn_premise_invalidated`**（`needsReReview=true`） | `withdrawn_premise_invalidated` | `PREM_OPEN_LEDGER` 失效，原候选撤下重审 |
| **审核状态改写对照** | `updateReunionCandidateStatus -> approved_for_future_brain` | `trackBReviewStatus=approved_for_future_brain`, `bridgeStatus=eligible_for_brain_review` | 同正常 | `reviewStatusChangeMeansOccurred=false`、`directToD0=false`、`forcesNpcOnstage=false`、玩家 `F6` 事件数 `7` 毫无变化、生产状态摘要零变化 |
| **分支切换** | `chatBindingKey` 改为 `alt_branch_b` | **`withdrawn_branch_diverged`**（`rejected_binding_mismatch`） | **`withdrawn_branch_diverged`** | 旧候选和旧补丁被拦截。玩家端另验绘卷来源，见下文 |
| **删楼回滚** | 回滚删楼至 `F3` | **`withdrawn_branch_diverged`**（`rejected_floor_rollback`） | **`withdrawn_branch_diverged`** | 最高楼低于锚点 `F6`，旧候选与旧 Patch 双拦截 |
| **Swipe 重抽** | `F6` `swipe_id: 0 -> 1` 且正文改写 | **`withdrawn_branch_diverged`**（`rejected_swipe_mismatch`） | **`withdrawn_branch_diverged`** | 锚点楼 Swipe 分叉，旧候选与旧 Patch 双拦截 |

### 3. 实际露面后（`F7–F8`）多时点投影与零泄漏核验（`CR-5`，`[离线单元测试复现]`）

| 观察时点 / 检查项 | `F2`（离开前） | `F6`（重逢前） | `F8`（重逢后） | 核验结论 |
| --- | --- | --- | --- | --- |
| 可见新增重逢事件数（`floor > 6`） | `0` | `0` | `4`（`F7` + 3 条 `F8`） | 防倒灌通过，重逢不回流早期视图 |
| 旧约定 `PROM_SIGN_CLOTH` 状态 | `open` | `open` | `fulfilled`（`resolvedAtFloor=F8`） | 仅在公开成稿落地后核销 |
| 宋禾公开在场状态（`presenceStatus`） | `recently_mentioned`，未确认在场 | `explicitly_offscreen` | `explicitly_onstage` | 严格按时点投影 |
| 陈婶传闻隔离（`F4` + `F8`） | — | `1` 条 `npc_belief` (`["陈婶"]`) | `2` 条 `npc_belief` (`["陈婶"]`)；且 `F8` 新竹架公开观察保持 `reader_observed` | 旁人猜测不升格为事实，不与客观观察混写 |
| 4 项幕后秘密泄漏数（银簪/押契/未发伏击/编剧备忘） | `0` | `0` | `0`（`safeInput=0`, `store=0`） | 全链路零泄漏 |
| 原候选收口与生产状态写回 | — | `eligible_for_brain_review` | **`resolved_in_public_prose`**；`digestBefore === digestAfter` (`mutated=false`) | 落地后不再重复推送，零写回生产 |

---

### 4. 返工复核 · 玩家实际拿到哪份绘卷

`[离线单元测试复现]` 在 `67e1743` 上，`CR-4` 已能拦截旧候选和旧补丁。玩家读取却仍直接投影离镇时的库。重抽后仍见打桩，删回 F3 仍报最高 F6 和上游工地时标。重逢后拉回 F6，约定状态虽已恢复为 `open`，引文却还是 F8 还镇纸的对话。空候选时也可复现。

`[源码确认]` [openLiveChronicle](../../scripts/curator-reunion/reunion-bridge.ts) 独立核对绘卷绑定、用户与角色、楼层、原文与重抽指纹、公开状态摘要及署名等来源信息。通用补丁合并后会按正文重算指纹，[演示样本](../../scripts/curator-reunion/scenario.ts) 只在原锚点精确通过时保留含公开状态摘要的完整指纹。未改公共 Curator。演示的玩家栏和开发审计使用同一套读取规则，秘密检查放在开发审计栏。

| `[确定性程序输出]` 输入 | 玩家能核对什么 |
| --- | --- |
| 换档，正文相同 | 按新档重读原文，分支签名随档变化。原档的语义批注和约定不随行 |
| 删楼至 F3 / 重抽至 F6/S1 | 最高楼和末条出处分别为 F3/S0、F6/S1。时标留空，不带出旧库的未来记录数 |
| 无候选，改写 F1 / 改公开账 / 改署名 / 清空聊天 | 分别检查新原句、撤下旧批注、更新署名和选项数、空视图。不会因缺候选而跳过核对 |
| 同源 F8 回看 F2 或 F6 | 保留 F1 约定原话。F6 仍有陈婶的传闻与出处。观察上限、分支签名和约定观察进度止于所看楼层，时标留空。F8 才展示核销和当天时标 |

**降级边界**　来源失配、缺少完整指纹或查看超出已整理范围的新楼时，只用当前聊天经 `ingestChronicleBaseline` 清理后的公开记录。约定、传闻归属、人工批注等需等当前分支重新整理。纯追加后回看已验证的旧楼仍可用原整理结果。原存档和旧库均不写回。本次只验证该离线桥接与手工样本，未验证真实酒馆的跨档同步。

## 三、词表禁用原则自查、复现命令与实际验证结果

### 1. 零词表合规自查
- `scripts/curator-reunion/reunion-bridge.ts`、`scenario.ts`、`demo.ts` **未使用任何自然语言词表、正则关键词数组、动作/场景/时间词清单或“几楼未见即离场”启发式**。
- 所有裁决均基于结构化字段：`ChronicleBranchFingerprint`、`NdeV5State.macro.clocks`、`hardLedgers`、`WorldChronicleStore.characters[].presenceHistory`、`DerivedOffscreenContextReport.materialReadiness` 以及显式 `LiveReunionContext` 数值/枚举字段。

### 2. 仓库根目录可运行命令与实际结果

```sh
# 1. 运行完整离线演示（玩家视图 + 全部开发审计与反事实/分支对照）
node_modules/.bin/tsx scripts/curator-reunion/demo.ts

# 2. 按模式单独查看或自由换输入观察实际代码裁决差异
node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=normal
node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=early_return
node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=missed_appointment
node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=branch_rollback
node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=custom --days=2 --clock=1 --appointment=returned_early
node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=custom --days=12 --clock=4 --clock-status=ready --appointment=missed_window
node_modules/.bin/tsx scripts/curator-reunion/demo.ts --mode=custom --days=6 --clock=3 --ledger-status=invalidated

# 3. 验收测试（任务单指定命令）
node_modules/.bin/tsx --test --test-concurrency=1 scripts/curator-reunion/*.test.ts curator/*.test.ts
```

- **返工验收**　先在原实现补上三组回归，原 5 组通过，新 3 组失败。修复后任务单指定测试 **40/40 通过**，其中 Curator 32 项、D 8 项。类型检查初次发现新增断言未处理可空原文，修正后 `npm --offline run lint` 通过。已核对 `--mode=normal` 和 `--mode=branch_rollback` 演示。

以下保留初版全仓回归、构建与冻结包核验记录，返工时未重跑这些全仓项目。

- **全仓基础回归（`DOC/BUILD/README.md` 命令）**：`455 / 456` 通过；唯一 1 项失败为本轮未触碰的既有测试 `eval/workbench-launcher.test.ts:749`（多源 ZIP 迁移测试，与 `scripts/curator-reunion/` 及 `curator/` 无关，严格按规则保留首次结果、不越界修改 `eval/`）；`nde-v5/*.test.ts` 全通过。
- **类型检查与构建**：`npm run lint`（`tsc --noEmit`）通过、`npm run build`（Vite 构建）通过。
- **冻结包核验（`sha256sum`）**：
  - `NDE-V5.3.3.json`：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`（未变）
  - `NDE-V5.4.0-playtest1.json`：`b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`（未变）

### 3. 尚未证明什么 & 在什么情况下撤回（`[待验接口与推测]`）

- **尚未证明的 4 件事（需后续授权真实模型与酒馆实玩检验）**：
  1. **结构化 `LiveReunionContext` 的真实上游来源**：本原型用显式结构化参数（`elapsedDays`、`appointmentState`、`explicitPresenceByActor`）证明了“只要有这些结构化信号，就能零词表准确撤下失效候选”；但在真实酒馆运行时，`inWorldTimeAnchor` 仍是自由文本、生产状态账不含结构化在场字段，这些信号未来是由 Brain/Sync 低频结构化输出，还是由独立 Curator 模型从上下文抽取，尚未在真实模型上验证准确率。
  2. **真实模型生成离场推演与重逢分寸**：本原型的离场提案与 `F7–F8` 重逢正文是明确标注的手工模拟，尚未检验真实模型（如 Neon）在拿到 `BrainPrivateCandidatePacket` 后，是否真的克制不剧透银簪、不抢戏、也不把离场变化写成说明书。
  3. **真实长局（30–100+ 楼）下的多角色候选噪音控制**：本轮严格只跑通 1 位主角色 + 2 位对照角色，尚未验证 5–10 位熟人并存时的优先级排序与误触发率。
  4. **Brain 真实接入点的收益对照**：`BrainPrivateCandidatePacket` 目前仅停留在离线只读审阅态，未接入 `buildBrainTickPrompt`，因此尚未做“Brain 有/无 Curator 候选”的真实 A/B 实玩盲测。
- **明确撤回条件**：
  - 若未来真实模型验证表明：抽取 `elapsedDays` / 明确离场状态的误判率偏高，导致频繁误撤有效候选或误把在场人物当离场推演；
  - 或在真实长局 A/B 实玩中，向 Brain 提供 `BrainPrivateCandidatePacket` 反而让正文倾向“强行把离场 NPC 拉回舞台”或“忍不住剧透幕后原因”——则应立即撤回 Track B 重逢桥接，仅保留纯玩家侧只读绘卷（Track A）。

---

## 四、直面产品问题：玩家从不打开绘卷也能享受变化吗？Curator 真正补了什么、哪里没有增益？

1. **玩家能否从重逢本身享受到变化，即便从不打开绘卷？**  
   **能，而且必须能。** 像《青闸水纹号》这样，时间流逝体现在**当下生活里自然冒出来的具体细节**——新扎的青竹架、系着新围裙端凉茶的小豆、檐下压着旧黄铜镇纸的新染蓝布、以及宋禾把镇纸递回手心时留出的“选布还是只喝茶”的松弛空间。即便玩家一辈子不点开世界绘卷，只要正文写出了这些扎根生活的痕迹，重逢的感动和“对方也在好好过日子”的真实感就已经完整送达了。相反，如果靠绘卷弹窗或播报“离场期间她做了三件事”来补救，反而会毁掉重逢本身。

2. **如果只靠已有 Brain 材料，这一次能做到吗？坦率地说：近程能，长程才显现缺口。**
   - **在类似本例 6–8 轮对话的近程离别里**：`F0–F6` 原文仍在 Brain 的 `recentTurns`（16 条近轮窗口）内，同时 `characterArcs`、`clocks`、`hardLedgers`、`recentFacts` 已经在 `buildBrainTickPrompt` 里。**此时仅靠已有 Brain 材料本身就足以写出这场重逢——硬塞一层 Curator 场外推演几乎没有净增益**，反而平添一次调用与状态错位风险（这也与 B 在 `DOC/RESEARCH/B_一次选择留下了什么.md` 对近程无需新增记忆系统的判断一致）。
   - **Curator 真正补上的 3 块能力（只在长局、跨大段离场、反复回滚分支时体现真实增益）**：
     1. **长局滚出窗口后的无剧透回看与传闻归源（Track A）**：当主角在外跑了 20–50 轮后偶遇故人，玩家自己都忘了当年借过镇纸、忘了陈婶当初是瞎猜还是亲眼见过——Track A 允许玩家随时翻回 `F0–F6` 核对出处与原话，同时物理保证幕后未揭的银簪与押契绝不剧透，也不把未来楼层倒灌进早期视图。
     2. **跨长周期的结构化前提闸门与分支防串线（Track B + 本轮只读桥接）**：在长篇里，一个多年前离开的熟人早已滚出近轮窗口，Brain 容易忘记她的客观期限或把旧分支/被提前打断的设想混进新对话；Curator 用分支指纹 + 结构化时钟/硬底账前提先把过期草案撤下，只把前提依然成立、且绝不直通 `@D0` 的精简候选交给 Brain 私下斟酌。
     3. **为“不围绕玩家旋转的独立生活”保留低频账本，而不是每轮逼 Brain 塞进近景**：Brain 应当专注眼前这一场戏的发现与编排；Track B 仅在明确时间跨度与离场条件下低频整理“故人自己办完了哪些与玩家无关的事”，再由 Brain 决定哪一刻顺理成章让玩家撞见。
   - **明确没有增益、绝不该扩张的区域**：
     - Curator **不能替代** Brain 的创作眼光、场次排布与正文文风；
     - 短程离别（旧对话仍在 Brain 近轮窗口内）**不需要**启用场外推演；
     - 绝不该为了“世界看起来活着”而给所有路人逐轮结算、向玩家播报场外动态，或让 Curator 绕过 Brain 强迫人物回场。
