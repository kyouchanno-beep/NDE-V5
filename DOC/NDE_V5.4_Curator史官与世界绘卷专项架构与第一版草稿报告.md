# NDE V5.4 Curator 史官与世界绘卷专项架构与第一版草稿报告

> 专项工作线：Curator 史官 & 世界绘卷（并行隔离实验轨道）
> 状态：第一版可运行离线草稿与安全/隔离验证完成（0 真实模型调用，0 生产引擎修改）
> 冻结基线核验：`NDE-V5.3.3.json` 未改动（SHA-256 维持 `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`）

---

## 一、基于源码核验的独立职责与架构审视

在阅读五份参考设计文档并逐项核查 `nde-v5/types.ts`、`nde-v5/ledger.ts`、`nde-v5/harvester.ts`、`nde-v5/state.ts`、`nde-v5/firewall.ts`、`nde-v5/orchestrator.ts` 与 `nde-v5/snapshot-export.ts` 后，本专项对旧提案（`DOC/NDE_V5.3+_扩展提案_世界绘卷与史官Curator设计.md`）提出以下关键架构修正：

### 1. 核心修正：禁止将「玩家侧绘卷整理」与「幕后场外生态推演」混在同一次模型调用或同一模块中

旧提案虽已提出“玩家侧无剧透”与“幕后侧推演”双模式概念，但仍将其合称为单一的 Curator 角色。基于信息安全与认知隔离原则，第一版草稿将其**物理拆分为两条互不交叉的轨道**：

- **Track A（玩家侧史官 · 世界绘卷 / `curator/chronicle.ts` + `curator/isolation.ts`）**：
  - **输入侧物理防火墙**先于任何整理逻辑与 Prompt 组装，彻底剥离 `backstageVault`、`latestBrainNotes`、`seeds[].secret_truth`、`clocks[].secret_consequence`、`hardLedgers[].backstageVerdict`、未落地的 `sparks` 以及 `epistemicType === "plan"` 的未发生计划。
  - 绝不采用“把幕后发给模型再靠提示词/正则过滤输出”的脆弱方案。
- **Track B（幕后侧场外生态推演器 · 隔离草稿 / `curator/offscreen.ts`）**：
  - 拥有独立的授权幕后输入通道（`channel: "backstage_isolated_only"`），读取离场人物自身目标、能力、资源、盲区、关联态势时钟与故事内流逝时间。
  - 结果仅写入隔离的 `OffscreenEcologyStore`，带有运行前/后生产状态摘要校验（`ProductionIsolationReceipt`），**严禁写回生产 `recentFacts`、`MacroBoard`、Brain、Sync、`@D0` 或玩家侧世界绘卷**。

### 2. 并非所有能力都需要 LLM：先立 L0 确定性基线，再做低频手动增量梳理

源码核验表明，V5.3.1–V5.4 生产数据结构已经具备大量高信噪比结构化锚点：
- `LedgerFactRecord`（含 `id`、`floor`、`swipeId`、`branchSig`、`epistemicType`、`certainty`、`involvedEntities`、`holders`、`evidence`、`relatedIds`、`supersededById`）
- `RelationBoundaryNote`（A04 非数值可观察行为边界注记）
- `PlantedTraceRecord`（含 `echo`、`payoffFloor`、`payoffNote`、`relatedFactIds`）
- `ColdMilestone` 与 `computeBranchSig`

因此，**世界绘卷第一层（L0）应当是 0 Token、0 幻觉的确定性投影**：直接消费现有正文与公开事实账即可呈现可浏览、可溯源、防剧透的绘卷基线；仅在玩家手动触发或长篇积累达到增量窗口时，才对 `lastCuratedFloor` 之后的增量区间发起低频异步语义整理（实体别名合并、关系阶段归纳、约定履约核销、因果边补全）。

### 3. 七大核心职责与各模块边界矩阵

| 职责域 | L0 确定性引擎 (`nde-v5/*`) | Sync 场记 | Brain 总编剧 | Track A 玩家侧绘卷 | Track B 幕后场外生态 |
|---|---|---|---|---|---|
| 1. 长期历史治理与防膨胀 | 维护 `recentFacts` + `dormantFacts` 与 `branchSig` 单一事实源 | 逐轮记录公开事实、主观认知与证据锚点 | 归档重要旧事实、做单点纠偏 | **独立事件流存储（不进 Checkpoint）**，按水位线增量索引与去重压缩 | 只读消费，不写回生产事实账 |
| 2. 人物连续性与成长 | 保存 `relationNotes`（A04）与实体出现楼层 | 捕捉当下在场言行变化 | 规划当前弧线张力与暗面 | 汇总**非数值自然语言关系演变**，按 `revealedAtFloor` 门控别名/真名揭示 | 追踪离场人物的独立处境变化 |
| 3. 跨阶段因果、承诺与伏笔 | 维护 `relatedIds` 与 `plantedTraces` | 确认正文落地回响 | 调度可自然呼应的旧债与伏笔 | 显式呈现未竟约定状态与**实线因果 / 虚线呼应**溯源 | 结合未竟约定与客观期限推导场外后果 |
| 4. NPC 场外人生 | 仅维护客观时钟进度（A03） | 仅记录台面已显露征兆 | 聚焦当前舞台与近景规划 | 仅标注人物暂离镜头，**绝不剧透场外未揭动态** | **主责**：基于人物自身目标/能力/资源/信息盲区/时间流逝推导自主变化 |
| 5. 未参与世界演变 | 维护全局态势时钟 | 记录时间与地点跳转 | 在需要时将外部变故带入台面 | 仅在变化通过正文流露后补录为历史 | **主责**：高相关推进 + 无关路人 `quiet_skip`，拒绝流水账 |
| 6. 为未来 Brain 提炼重逢机会 | 无 | 递交近景现场简报 | 消费精简后的重逢候选（未来阶段） | 不向 Brain 注入幕后内容 | 输出**隔离待审的 `BrainReunionCandidate`**（v1 仅人工审阅，不自动注入） |
| 7. 面向玩家的世界绘卷 | 提供只读数据源与 `NdeEvalSnapshotV1` | 无 | 无（Brain 的 `backstageVault` 物理禁入绘卷） | **主责**：时间线、人物档案、约定与因果、防倒灌回放、非破坏性勘误 | 物理隔离，严禁直接呈现给玩家 |

---

## 二、世界绘卷 v1 可操作草稿设计（Track A）

### 1. 五层认知权限模型（`CuratorEpistemicTier`）

| 认知层级 | 标识 | 玩家绘卷可见性 | 工程处理规则 |
|---|---|---|---|
| 1. 正文已读 | `reader_observed` | 允许 | 玩家在正文亲眼读到的公开经过、里程碑与已落细痕 |
| 2. 角色已知 | `pc_known` | 允许 | 主角亲历、直接持有或立约的事实与物件 |
| 3. 他人主观判断 | `npc_belief` | 允许（强区分） | 来自 `belief`/`hypothesis`，必须附带 `holders`（观点持有者），严禁升格为既定事实；后续澄清以 `supersededById` 保留追溯链 |
| 4. 幕后已立未揭事实 | `backstage_unrevealed` | **物理禁止进入 Track A** | 存于 `backstageVault`、`secret_truth`、`backstageVerdict` 与 Track B 场外演化中 |
| 5. 未发生计划与可能 | `planned_unoccurred` | **物理禁止写入历史** | 未落地 `sparks`、`nextCatalyst`、`nextShift` 以及 `epistemicType === "plan"` 记录均在输入防火墙剔除 |

### 2. 防倒灌、并发分支保护与非破坏性编辑

- **时间回放防倒灌（`projectChronicleAtFloor`）**：所有事件、角色别名/身份揭示、关系演变节点、约定结算状态与因果连线均携带 `revealedAtFloor`。玩家拖动回放滑块至早期楼层（如 `F12`）时，晚于 `F12` 才在正文揭示的真名（如 `F24` 的「沈砚」）或后续澄清不会倒灌到早期视图。
- **分支指纹与冷热分区合入（`validateAsyncCommitAgainstLiveTimeline`）**：
  - 每次异步整理均锚定五元组指纹：`chatBindingKey + anchorFloor + swipeId + branchSig + proseDigest`。
  - 若整理期间玩家继续推进新楼层（`liveMaxFloor > anchorFloor` 且 `F0..anchorFloor` 指纹一致）：触发**冷热合入**（`accepted_cold_hot_merge`），安全写入冷段并保留全部热尾楼层；
  - 若期间发生 **Swipe 重抽**（`swipeId` 变化）、**删楼/回滚**（`liveMaxFloor < anchorFloor`）、**切换聊天/分叉**（`chatBindingKey` 变化）或**手改旧楼层正文**（`proseDigest` 变化）：直接拦截过期提交并写入审计记录，绝不污染当前分支。
- **非破坏性玩家修正**：支持手动合并重复人物别名、勘误条目摘要、收藏高光时刻与折叠隐藏无关枝节，全部记录在 `WorldChronicleStore.userOverrides` 视图层，**0 写入生产 `NdeV5State`**。
- **独立存储与压缩治理**：采用独立结构 `curator_chronicle_v1`，绝不塞入 `FloorCheckpoint`；提供 `compactChronicleStore` 去重与审计日志上限控制。

---

## 三、场外生态与世界推演隔离草稿设计（Track B）

为避免“打开绘卷发现错过一堆精彩剧情”“NPC 在场外把本该玩家参与的对手戏演完”以及“生成成吨无关流水账”三类典型失真，Track B 确立以下四项机制：

1. **注意力分配与预算约束（`evaluateOffscreenAttention`）**：
   - 不采用“全部场外人物同步推演”，也不采用“一刀切机械冻结”。
   - 依据「未竟牵连」「关联活跃态势时钟」「自身目标与资源能动性」「流逝故事时间」动态分配有限的主推演配额（默认单次至多 2 条主推演），其余低紧迫熟人仅做轻量生活位移（`light_check`），无未竟牵连的市井过客（如《雾港旧约》中的茶摊阿婆、《雨夜书店》中的邮差）直接标记 `quiet_skip`，**主动留白，拒绝造流水账**。
2. **基于自身处境而非“围绕玩家旋转”的推演推导**：
   - 每个离场人物以独立档案建模：`ownGoals`（自身目标）、`capabilities`（能力）、`knownInfo`（已知信息）、`blindSpots`（信息盲区）、`resources`（资源）、`relationships`（关系网）与 `elapsedTime`（故事内流逝时间）。
3. **四类参与策略显式分层（`ParticipationPolicy`）**：
   - `preserve_entry`（保留参与入口）：让人物沿自身目标把外围筹备推进至关键门槛前夜，重逢时玩家仍有实质介入、协作、博弈或误解澄清空间，绝不替玩家在场外把高光冲突演完；
   - `discoverable_shift`（可自然发现的变化）：体现“故人亦有自己的人生”，重逢时可通过言行细节、旧物或口碑自然察觉；
   - `irreversible_cost`（错过窗口的真实代价）：当明确的客观期限（如 `CLK_SALT_AUDIT`）在长时间离别中溢出时，如实结算人物的自主止损与旧通道关闭——世界不因玩家离开而静止，但仍为重逢留出善后残局与新选择；
   - `quiet_skip`（安静略过）：防止无意义背景噪音膨胀。
4. **隔离待审队列与零写回核验**：
   - 推演完成后至多提炼 2 条 `BrainReunionCandidate`（含自然触发条件、无剧透台面征兆与幕后上下文），默认状态 `quarantined_draft`，仅供人工审阅；
   - 每次推演自动生成 `ProductionIsolationReceipt`，比对运行前后的生产 `NdeV5State` 完整摘要，证明 `productionStateMutated === false` 与 `writtenProductionFields === []`。

---

## 四、离线验证证据与能力边界

### 1. 已通过的离线自动化验证（`curator/curator.test.ts`，0 真实模型调用）

通过 `npx --yes tsx --test curator/curator.test.ts` 验证全部 7 组核心测试：
1. **输入侧物理零剧透隔离**：在《雾港旧约》与《雨夜书店》双场景下，`PlayerSafeChronicleInput`、Track A Prompt、`WorldChronicleStore` 与渲染投影视图对全部敏感幕后标记（暗库密道、幕后主使、接头暗号、硬底账幕后裁决、未落地切口）泄漏数为 `0`。
2. **五层认知严格区分**：`EV_F14_1`（顾明微主观误判）保持 `npc_belief` 且锁定持有者，不被升格为客观事实；`EV_F26_PLAN`（未发生计划）在防火墙被剥离为第 5 层，不进入绘卷历史。
3. **时间回放 `revealedAtFloor` 防倒灌**：增量梳理提取 `F24` 真名揭示「沈砚」后，滑块回退至 `F12` 视图时「沈砚」别名与后期事件完全不可见（整包检索 0 命中）。
4. **并发与分支指纹保护**：验证 `F24 -> F28` 续玩冷热安全合入（保留热尾 `F25–F28`），以及 Swipe 切换、删楼回滚、分支切换、早楼层正文手改四类场景的精准拦截与 0 污染。
5. **非破坏性修正与存储治理**：验证旧误读 `supersededById` 澄清链路、手动别名合并/勘误/收藏/隐藏与去重压缩，生产 `NdeV5State` 摘要与 `checkpoints` 长度 0 变更。
6. **场外生态隔离与策略平衡**：验证 3 日离别保留 `preserve_entry`、8 日期限溢出转入 `irreversible_cost`、路人茶摊阿婆自动 `quiet_skip`、`promotedToChronicle === false` 与 `productionStateMutated === false`。
7. **真实 `NdeEvalSnapshotV1` 导出/导入闭环**：调用生产 `harvestContext` + `buildEvalSnapshotV1` 生成真实快照并由 `importEvalSnapshotForCurator` 解析入卷，验证 0 剧透与错误 JSON 拦截。

### 2. 诚实的能力边界（待下一阶段授权真模型验证）

本轮严格遵守“0 真实模型调用”约束，因此以下能力属于**离线架构与确定性模拟器验证**，尚未经过真实 LLM 长文本压测：
- 真实长篇 RP（50–200 楼）中隐晦代称、外号与跨卷指代在真实模型下的实体消歧准确率；
- Track A 增量 Prompt 在不同档位小模型上的严格 JSON 遵循率与防脑补稳定性；
- Track B 场外推演 Prompt 在真实模型下对“留出参与入口但不显刻意等玩家”的文风与分寸把控；
- 真实 SillyTavern 宿主环境中的存储配额表现与超长聊天初次导入耗时。

---

## 五、本专项文件清单（并行隔离边界）

- **纯逻辑核心（新增，0 修改 `nde-v5/*`）**：
  - `curator/types.ts`（双轨数据结构、五层认知类型、分支指纹与隔离回执）
  - `curator/isolation.ts`（输入侧物理防火墙、分支指纹校验、冷热合入判定、密文泄漏审计）
  - `curator/chronicle.ts`（L0 确定性投影、Track A Prompt 构建、增量 Patch 合入、防倒灌回放、用户修正与 `NdeEvalSnapshotV1` 导入）
  - `curator/offscreen.ts`（Track B 注意力分配、独立幕后 Prompt、离线隔离推演器、重逢提案审阅队列）
  - `curator/demo-fixtures.ts`（《雾港旧约》与《雨夜书店》双对照离线场景）
  - `curator/curator.test.ts`（7 组离线自动化验证测试）
- **交互式界面草稿（新增独立目录）**：
  - `src/components/curator/types.ts`
  - `src/components/curator/CuratorStudio.tsx`
  - `src/components/curator/WorldChroniclePane.tsx`
  - `src/components/curator/OffscreenEcologyPane.tsx`
- **主界面唯一最小入口接入**：
  - `src/App.tsx`：仅在顶栏 `WorkspaceMode` 新增 1 个 `"世界绘卷"`（`curator`）切换项及 `?mode=curator` 查询参数支持；默认首页仍保持 `"评测台"`，未改动评测台、Prompt 预览、UI 草案或任何生产引擎代码。

---

## 六、面向主开发者的下一阶段接口与协商清单

若本轮草稿审阅通过、准备推进至 V5.4 后续联调与真模型离线评测，建议与主开发者对齐以下最小接口与边界问题：

### 1. 建议的最小只读接入接口（无需大改现有 `nde-v5/*`）
1. **只读数据读取桥**：直接复用现有 `NdeEvalSnapshotV1` 或 `orchestrator` 暴露只读方法 `getReadonlyCuratorSource(): { state, chat, chatBindingKey, userName, charName }`，严禁 Curator 持有可写 `this.state` 引用。
2. **独立存储命名空间**：建议在 SillyTavern `chatMetadata` 之外采用按 `chatBindingKey` 分片的独立存储键（例如 `localStorage` / IndexedDB 键 `nde_v5_chronicle::${bindingHash}` 与 `nde_v5_offscreen::${bindingHash}`），**绝不并入 `NdeV5State.checkpoints`**，避免存档体积与序列化延迟膨胀。
3. **可选的 Brain 重逢输入口（需二期批准后再接）**：若未来允许 Track B 经审阅的重逢提案供给 Brain，建议仅在 `buildBrainTickPrompt` 新增一个可开关的只读可选段 `approvedReunionDigests?: BrainReunionCandidate[]`（每次最多 1–2 条、带自然触发条件），由 Brain 自主决定是否采纳，**严禁绕过 Brain 直插 `@D0`**。

### 2. 待主开发者共同拍板的 4 个开放问题
1. **模型配置归属**：Track A（绘卷整理）与 Track B（场外推演）未来是复用现有 Brain/Sync 配置中的某一路，还是提供可选的第三路独立便宜长上下文模型配置？
2. **触发节奏默认策略**：Track A 默认“玩家打开绘卷手动增量更新”已基本确定；Track B 场外推演是否绑定在“明确场景切换/时间大幅流逝（如离别数日）后由 Brain 或玩家显式触发”，而非按固定楼层数机械触发？
3. **SillyTavern 宿主机位**：世界绘卷在酒馆内更适合作为现有 NDE 浮窗的新增顶级入口，还是独立全屏抽屉（移动端优先阅读体验）？
4. **真模型离线评测样本**：下一阶段启动真模型小规模验证时，建议从主开发者现有 `REF/` 或新导出快照中挑选 2–3 份覆盖“长篇多人物悬疑 + 慢热日常 + 中途离别重逢”的真实聊天快照作为共享评测基准。

---

## 十、独立顾问首轮审查整改记录（第二轮加固）

针对独立顾问审查意见（基线 `bc7f07b` / `fcbb521`），本轮在不触碰 `nde-v5/*` 生产代码、不执行真实模型调用的前提下，完成了以下 7 项结构性修复：

1. **主干工程健康恢复**：
   - 核对确认 `nde-v5/v533-freeze-migration.test.ts` 的有效 Swipe/迁移覆盖已全部被现行 `nde-v5/swipe-migration-rc.test.ts` 承接，清理该历史残留测试及百分号编码旧文档副本 `DOC/NDE_V5.3.3_%E5%86...md`。
   - 未改动任何 `nde-v5/*` 生产接口，未关闭类型检查，未跳过任何测试；`NDE-V5.3.3.json` 冻结包 SHA-256 保持不变。
2. **数据构造层统一时间权限边界（`asOfFloor` 防回流）**：
   - `buildPlayerSafeChronicleInput(source, { asOfFloor })` 在数据构造层统一裁切对话、事实、前向 `relatedIds`/`supersededById`、关系状态覆盖与 `plantedTraces` 的 `payoffFloor`/`payoffNote`。
   - `ingestChronicleBaseline` 将落地痕迹初现（`TR_${id}`）与后期呼应（`TR_PAYOFF_${id}`）彻底拆分为独立时间点事件；`buildPlayerChroniclePrompt` 先对 `existingStore` 按 `safeInput.asOfFloor` 投影再拼装目录与正文，杜绝 `jobAnchorFloor=8` 泄露 F24 真名/回响或 F26 正文。
   - `projectChronicleAtFloor` 对 `supersededAtFloor`、`resolvedAtFloor`、玩家勘误 `effectiveAtFloor`、人物 `lastSeenFloor` 及搜索索引均执行严格 `<= viewFloor` 投影。
3. **客观真相、PC 已知与读者旁观的保守边界**：
   - `assessPublicFactVisibility` 与 `verifyProseGrounding` 剥离实体名本身重叠，以结构化正文依据校验公开性；绝不截取无关同楼层正文冒充 `evidenceQuote`。
   - 无公开正文依据的纯 NPC 私有 `dormantFact` 与未在正文流露的私下 `belief` 均保守暂存至无敏感文本的 `withheldFactsAudit`，严禁升格为 `reader_observed`；同时明确保留正文中真实出现的第三人称/切镜旁观片段（如《雾港旧约》F12 周叙藏盐票切镜）作为 `reader_observed`。
4. **全文与状态输入级分支指纹校验**：
   - `computeChronicleFingerprint` 升级为对 `F0..anchorFloor` **全部楼层完整正文与摘要**以及**结构化公开状态输入**计算双哈希，并显式记录 `anchorFloorProseLength`。
   - `validateAsyncCommitAgainstLiveTimeline` 完整覆盖：旧楼尾部改写（超过第 180 字）、锚点楼层 `Continue` 续写（`rejected_anchor_continued`）、状态账输入漂移（`rejected_state_input_diverged`）、Swipe、删楼回滚、分支切换，以及纯追加场景下的安全冷热合入。
5. **移除越权确定性推理并物理拆离演示模拟器**：
   - 从 `curator/chronicle.ts` 彻底移除关键词正则猜约定/兑现/澄清/真名与“同人物跨 4 楼共现即标 `confirmed_solid`”启发式；L0 确定性基线只投影显式源账关系（`origin: "deterministic_l0"`）。
   - 从 `curator/offscreen.ts` 彻底移除“3 天推进 1 格 / 满 6 天不可逆代价”等机械天数公式与硬编码模板。
   - 所有演示模拟收口至独立模块 `curator/demo-simulator.ts`，全部产出显式标记 `origin: "offline_demo_mock"`，与确定性 L0 及未来真实模型提案物理分层。
6. **真实导入快照（`NdeEvalSnapshotV1`）的场外上下文证据提取与诚实留白**：
   - `deriveOffscreenContextFromSnapshot` 直接从真实 `NdeV5State`（`characterArcs`、`relationNotes`、`recentFacts`/`dormantFacts`、`clocks`、`hardLedgers`）与聊天楼层提取有据可查的场外人物摘要，并显式列出每名角色及全局的 `missingInformation` 与 `overallReadiness`（`grounded_ready` / `partial_gaps` / `insufficient_cannot_simulate`）。
   - 真实导入快照不伪造 `demoOffscreenActors`，在离线或依据不足时诚实输出 `insufficient_info`（暂不推演），不编造场外剧情或重逢提案。

---

## 十一、独立顾问第二轮审查整改记录（第三轮底层加固）

针对独立顾问第二轮审查意见（基线 `e9f2ffe`），本轮在不触碰 `nde-v5/*` 生产代码、不修改冻结包、不执行真实模型调用的前提下，围绕三个底层边界问题完成架构级重构（`schemaVersion: "curator_chronicle_v3"` / `"curator_offscreen_v3"`）：

### 1. 玩家侧公开证据边界重构（来源优先，杜绝木马夹带）

- **彻底废止“文本重合度授权整条后台语义公开”**：
  - `locatePublicProseCandidate` 仅用于在 `<= rec.floor` 的纯公开正文（`sourceKind === "chat_prose"`）中定位候选原句，**绝不授权附着于动作/台词之后的后台动机、秘密身份、暗号或 `evidence` 夹带的其他幕后事实**。
  - 除非 `rec.fact` 本身即为同楼层 `chat_prose` 中的逐字原句（`provenanceKind: "direct_chat_prose"`），否则 Track A 一律丢弃未核验的后台 `rec.fact` 文本，仅放出经核验的同楼层逐字原文节选（`provenanceKind: "prose_excerpt_only"`），同时将 `involvedEntities`/`holders` 严格过滤为仅在 `<= rec.floor` 公开正文中出现过的名字（或主角本人），并在 `withheldFactsAudit` 透明记录 `backend_semantics_unverified_prose_only_emitted`。
- **修复全部来源混淆与回流漏洞**：
  - **`<think>` 等内部思维链清理**：`cleanChatProseForChronicle` 清理 `<think>`/`<thinking>`/`<thought>`/`<reasoning>`/`<reflection>`/`<scratchpad>`/`<cot>`/`<analysis>`、思维链 `<details>` 及未闭合 `<think>` 尾段。
  - **`historicalSummaries` 严禁冒充正文**：`importEvalSnapshotForCurator` 将压缩历史摘要独立标为 `sourceKind: "historical_summary_only"`（`prose === ""`），不再复制进 `prose`，也不允许历史摘要为后台记录提供 `chat_prose` 公开依据。
  - **杜绝相邻楼层（`floor + 1`）提前公开**：正文检索严格限制在 `turn.floor === rec.floor`（或 `turn.floor === rec.floor - 1` 的玩家输入），彻底消除 `project(fullStore, 5)` 借用 F6 正文而与 `ingest(maxFloor: 5)` 不一致的问题。
  - **别名手动合并按楼层生效（`effectiveAtFloor`）**：`ChronicleUserOverrides.mergedAliases` 升级为 `{ targetName, effectiveAtFloor, updatedAt }`，防止在 F24 后合并 `林砚 → 沈砚` 倒灌回 F8 视图或 F8 Track A Prompt。
  - **最新卷名防回流**：`buildPlayerSafeChronicleInput` 在 `asOfFloor < maxAvailableFloor` 时按 `<= asOfFloor` 的 `milestones` 推导 `volumeNumber` 且不透传最新卷名 `arcWave.volumeTitle`。

### 2. 历史整理不覆盖未来进展 + 状态哈希 Fail-Closed 校验

- **分离基线水位与语义整理水位**：
  - `WorldChronicleStore` 新增 `lastBaselineFloor` 与 `lastSemanticCuratedFloor`，历史整理任务（`coveredUpToFloor < existingStore.lastSemanticCuratedFloor`）在 `applyChronicleCurationPatch` 直接以 `rejected_historical_watermark_regressed` 拦截，**绝不覆盖主绘卷已提交的后续约定兑现、身份揭示或人物在场进展**；历史查看通过隔离的只读 `historicalPreviewStore` 提供。
- **单调不回退合并纵深防线**：
  - `ChroniclePromiseRecord` 增加 `observedUpToFloor`，合并约定、事实澄清（`supersededAtFloor`）、人物 `presenceHistory`/别名/角色/关系弧线时均按观测楼层单调保留较新进展。
- **状态输入哈希改为 Fail-Closed**：
  - 当 `anchor.stateInputDigest !== "none"` 时，若调用方未传入 `live.stateInputPayloadAtAnchor`，`validateAsyncCommitAgainstLiveTimeline` 必返 `rejected_state_input_missing`，严禁静默放行。

### 3. 废止“按楼层数判在场/离场”与“提名字即在场”

- 彻底移除 `floorsSinceSeen >= 6 ? "departed_offscreen" : "active_onstage"` 与 `likelyOffscreen = floorsSinceLastSeen >= 4`，不再以角色名在正文中出现作为本人亲临在场的依据。
- 统一采用四态 `CharacterPresenceState`：
  - `explicitly_onstage`（明确在场）
  - `explicitly_offscreen`（明确离场）
  - `recently_mentioned`（最近提及 · 在场未确认）
  - `unknown`（在场未知）
- Track B `deriveOffscreenContextFromSnapshot` 将**归档材料丰富度**（`materialReadiness`: `rich_materials` / `partial_materials` / `insufficient_materials`）与**当前在场/下落确认度**（`presenceAssessment`、`whereaboutsKnown`）彻底解耦；当人物材料丰富但缺乏结构化在场/离场声明时，诚实报告 `overallReadiness: "materials_ready_whereabouts_pending"`。

### 能力边界对照表（第三轮更新 · 诚实口径）

| 能力模块 | 当前真实实现状态 | 是否为演示模拟 | 离线验证情况 | 仍待真实模型验证项 |
| --- | --- | --- | --- | --- |
| Track A 来源优先防火墙（反木马夹带、`<think>` 清理、摘要/正文分离、防相邻楼层借阅、别名与卷名防回流） | **已真实实现**（`isolation.ts` / `chronicle.ts`） | 否（确定性实现） | 已通过自动化单测（含双木马夹带攻击、F5/F6 借阅、F24 别名合并、F8 卷名防回流、切镜保留） | 真实长存档下原文节选粒度是否便于阅读与后续模型摘要 |
| 全文 + Fail-Closed 状态指纹、历史水位保护与单调合入 | **已真实实现**（`isolation.ts` / `chronicle.ts`） | 否（确定性实现） | 已通过自动化单测（雨夜书店 F12→F6、雾港 F26→F12、缺失状态输入 Fail-Closed、尾部改写/Continue/Swipe/回滚/分叉） | 接入真实宿主持久化时的长聊性能开销 |
| 真实 `NdeEvalSnapshotV1` 导入与四态在场/材料分离评估 | **已真实实现**（`chronicle.ts` / `offscreen.ts`） | 否（确定性实现） | 已用 `L1_BRAIN_EVAL_CASES` 真实快照、22 楼未见角色与对话提及角色完成离线回归 | 真实模型能否基于分离后的材料与缺口避免编造人物下落 |
| Track A 约定/澄清/别名增量梳理 & Track B 场外变化推演 | **仅框架 + Prompt + 校验层已实现** | **内置场景预览为 `offline_demo_mock`**（`demo-simulator.ts`） | 已验证协议校验、来源标记与零写回隔离 | 需授权后用真实长上下文模型在真实存档上评测语义质量、零剧透与重逢自然度 |

---

## 十二、独立顾问第三轮审查整改记录（玩家侧公开证据体系阶段性收口）

针对独立顾问第三轮审查意见（基线 `ae55646`，含三份真实 Neon Brain 回包 `BRAIN-10` / `BRAIN-11` / `BRAIN-12` 实测导入复现），本轮不再逐字段打补丁，而是从**统一来源权限模型**与**分层职责解耦**完成玩家侧公开证据体系的阶段性收口（`schemaVersion: "curator_chronicle_v4"`）：

### 1. 统一七类信息来源权限模型与单闸口核验（彻底收口全部后台通道）

- **统一来源分类（`SourceAuthorityClass`）**：
  1. `player_input_prose`（玩家亲历输入）— 第一手玩家可见，直接归属 `pc_known` + `[userName]`；
  2. `public_story_prose`（公开故事正文）— 第一手玩家可见，默认 `reader_observed` + `[]`；
  3. `historical_summary`（历史压缩摘要）— 显式标为 `historical_summary_only`、`evidenceQuote: ""`，绝不冒充正文或为后台记录背书；
  4. `backend_ledger_record`（后台事实账索引）— 仅作同楼层公开正文定位线索，不得直出未核验后台文本或继承后台语义；
  5. `backend_design_and_judgment`（后台判断与设计记录：`relationNotes`、`coldMilestones`、`plantedTraces`、弧光、时钟）— 默认仅供 Track B 或原文定位，严禁绕过公开正文闸口直出绘卷；
  6. `unexecuted_plan`（未执行方案与切口）— 严禁进入历史绘卷；
  7. `model_proposal`（史官语义整理提案）— 仅基于已核验公开正文产出，经分支指纹与单调水位校验合入。
- **全通道统一公开正文核验闸口（`verifyBackendCandidateAgainstPublicProse`）**：
  - `recentFacts` / `dormantFacts`、`relationNotes`（强制 `requireExactVerbatim: true`）、`coldMilestones`、`plantedTraces.echo` 与 `plantedTraces.payoffNote` 全部收口到同一核验函数；
  - 彻底移除 `PublicProvenanceKind` 中的 `"backend_milestone"` / `"backend_trace_echo"` / `"backend_trace_payoff"` 旁路；
  - 真实 `BRAIN-11` 中 Brain 在 F28 写入的后台关系判断（`对师父留下的航海器物极为看重，只肯在见到实据时松口谈旧年航道`）不再绕过边界泄漏进玩家绘卷或 Track A Prompt，同时 Track B `deriveOffscreenContextFromSnapshot` 仍可正常读取该后台材料用于幕后推演；
  - 新增 `direct_prose_turn` 第一手正文直出机制：当后台记录/微痕被保守暂存时，对应楼层的真实公开正文仍直接呈现于绘卷时间线，保证不丢失玩家真实读过的经历。

### 2. 修复“设计卡部分落地”微痕直出漏洞（`BRAIN-10` 复现）

- 明确约束：**Sync 判定某条微痕已落地，仅证明其叙事功能可能触发，绝不证明原设计卡全文逐字出现在正文中**。
- 在 `BRAIN-10` 复现路径（`TR_42_1` `focus: "东街阵器铺"`，原设计卡含 `掌柜出手阔绰，修补工期缩短一半`，而 F44 正文仅提及 `东街阵器铺最近收了好矿` 或仅落地前半句）下：
  - 未在正文落地的设计细节（`掌柜出手阔绰`、`修补工期缩短一半`）在 `safeInput`、`store`、`projected`、`evidenceQuote` 与 Track A Prompt 中实现 **0 泄漏**；
  - 若正文仅部分落地，微痕自动剥离未落地设计文本、降级为 `prose_excerpt_only` 并记录 `trace_design_partially_landed_prose_only`；若未匹配到足够正文证据，则保守暂存 `TR_42_1` 并由 F44 `direct_prose_turn` 直接承载真实正文。

### 3. 解耦“原文摘录”与“后台语义授权” + 实体与人物彻底分家

- **解耦原文提取与语义判断**：
  - 确定性 L0 层的 `epistemicTier` 与 `holders` **严格仅由命中的 `chat_prose` 发言角色决定**（`user` → `pc_known` + `[userName]`；`assistant` → `reader_observed` + `[]`），不再自动继承后台 `rec.epistemicType`、`rec.holders` 或 `rec.certainty`；
  - 对指向同一楼层同一原文摘录的多条冲突后台记录执行 `(matchedFloor, normalizeForLookup(publicText))` 去重，确保雾港 F6「拨紧手里的游丝」只产出一条中立的 `reader_observed` 原文摘录；
  - 主观判断归属（`npc_belief`）、主角明确已知（`pc_known`）、自然语言关系演变（`relationshipShifts`）统一收口至语义整理层（`ChronicleCurationPatch.eventAnnotations` / `characterUpdates`）。
- **彻底区分人物与非人物实体（零脆弱后缀黑名单）**：
  - L0 人物档案（`store.characters`）严格限定来自已确认人物 Schema（`charName` + `state.macro.characterArcs[].name`）且**实际在 `<= asOfFloor` 的 `chat_prose` 中出现**的名单（`confirmedPublicCharacters`）；
  - `involvedEntities` 或 `plantedTraces[].focus` 中的商铺（`东街阵器铺`）、器物（`黄铜挂钟`、`暗绿色铁盒`）、组织（`盐运账房`、`航务局`）与地点（`老巷修钟铺`）彻底不再进入 `人物档案`。

### 能力边界对照表（第四轮阶段性收口 · 诚实口径）

| 能力模块 | 当前真实实现状态 | 是否为演示模拟 | 离线验证情况 | 仍待真实模型验证项 |
| --- | --- | --- | --- | --- |
| 统一七类来源权限 + 单闸口公开正文核验（覆盖事实账、关系备注、里程碑、微痕与兑现） | **已真实实现**（`types.ts` / `isolation.ts` / `chronicle.ts`） | 否（确定性实现） | 已用真实 `BRAIN-10`、`BRAIN-11` 标准快照导出导入链路 + 双木马攻击 + 冲突后台标签复现完成离线验证 | 真实长存档上 `direct_prose_turn` 与摘录颗粒度的阅读体验 |
| 原文摘录与语义授权解耦 + 人物/非人物实体分家 | **已真实实现**（`isolation.ts` / `chronicle.ts`） | 否（确定性实现） | 已验证 F6 冲突后台标签零继承、商铺/器物/组织零混入人物档案 | 真实长上下文模型输出 `eventAnnotations` 与 `characterUpdates` 的准确率与零剧透表现 |
| 全文 + Fail-Closed 状态指纹、历史水位保护、单调合入、四态在场评估 | **已真实实现**（`isolation.ts` / `chronicle.ts` / `offscreen.ts`） | 否（确定性实现） | 已通过全量离线单测与分支/并发/回滚/别名/卷名防回流验证 | 接入真实宿主持久化与真实生产读链时的端到端稳定性 |
| Track A 语义整理（约定/认知分层/关系演变） & Track B 场外推演 | **框架 + 统一协议 + 隔离校验已收口** | **内置演示为 `offline_demo_mock`**（`demo-simulator.ts`） | 已验证隔离收口与来源标记 | **下一阶段重点**：授权后执行小规模真实长上下文模型实测，评估摘要质量、零剧透与重逢自然度 |



