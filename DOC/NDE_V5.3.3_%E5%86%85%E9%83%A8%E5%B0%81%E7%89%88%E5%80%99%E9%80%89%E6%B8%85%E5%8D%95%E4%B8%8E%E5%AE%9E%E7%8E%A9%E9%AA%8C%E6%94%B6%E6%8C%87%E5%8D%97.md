# NDE V5.3.3 内部封版候选清单、已知边界、迁移说明与实玩验收指南

> **版本定位**：V5.3.3 内部封版候选（Internal Freeze RC，非对外正式发布）。下一面向普通用户的体验版本规划为 **V5.3.4**（承接 P1-1 退路卡与纵深路由治理、P1-2 自然续演机制等）。
> **冻结范围**：仅包含已有实证支撑的 P0 可靠性修复、旧档迁移加固与封版构建校验；未合入退路卡路由改造、自然续演新机制、跨场焦点重构、Arm E 改写、Curator 或世界绘卷。

---

## 一、本轮封版前核查与修复清单

### 1. 已纳入的 P0 可靠性修复
1. **Brain L2 切口管道分隔静默丢失修复（P0）**
   - `parseBrainPrereqExpression` 支持 `[L2]｜前置：L1 正文...`、`[L2][前置：L1]` 等常见变体，避免把前置后的整段正文吞进引用字段导致整张 L2 静默消失。
   - 统一 Brain Prompt 示例为 `[L2][前置：L1]`，并补充结构化 `parse_diagnostics`（对部分丢失/异常前置做非阻塞诊断提示）。
2. **Swipe 加载一致性与离线切卡对齐修复（P0）**
   - **根因**：`orchestrator.ts` 的 `loadStateFromChat()` 虽已从 `ctx.chat` 提取 `latestAsstFloor` 与 `latestAsstSwipeId` 传入 `reconcileLoadedChatState()`，但原 `reconcileLoadedChatState()` 仅在 `hasFutureFloor`（楼层数缩短）时触发 `rollbackToFloor()`；当同聊天且楼层数未缩（或末尾带用户楼层）时，若脚本曾被禁用、页面刷新前离线切换 Swipe 或宿主漏发 `MESSAGE_SWIPED`，旧 Swipe 状态会残留。同时 `GENERATION_STARTED` 同样仅检查楼层缩短而未检查 Swipe 漂移。
   - **最小修复**：
     - `MicroLedger` 新增可选兼容字段 `activeSwipeFloor` / `activeSwipeId`（随 `applySyncResult`、`saveFloorCheckpoint`、`rollbackToFloor` 同步更新）；
     - 新增 `detectSwipeMismatchAtFloor()`，同时支持新档显式字段与 V5.2.7 / V5.2.8 / V5.3.2 / 旧 V5.3.3 存档（通过 `recentFacts[].swipeId`、同层最新 `savedAt` 快照及 `plantedTraces[].swipeId` 判定）；
     - 在 `reconcileLoadedChatState()`（同聊天与同楼层分支）及 `GENERATION_STARTED`（编译 `@D0` 前）接入校验；
     - 在 `rollbackToFloor()` 恢复快照后对旧版本快照执行幂等 V5.3.1–V5.3.3 字段补齐，防止回滚进旧档快照后缺失 `funnel` / `hardLedgers` / `dormantFacts` / 升级后的 `LedgerFactRecord`，并阻断同层不同 Swipe 间的 `latestBrainNotes` 串扰。
   - **关键保护不变量**：
     - 正常同 Swipe 重载**绝不**无条件回滚（保留快照后的手动编辑、钉板变更与大脑更新）；
     - 切到无快照的全新 Swipe 时干净回滚至更早楼层（保留兄弟 Swipe 快照以便切回）；
     - 保留 Session-Scoped 元数据（`sessionMeta`）与玩家设定/单档覆盖项。

---

## 二、存档迁移矩阵与兼容性边界

### 1. 已验证的前向升级路径（Forward Migration）
- **V5.2.7 → V5.3.3 RC**
- **V5.2.8 → V5.3.3 RC**
- **V5.3.2 → V5.3.3 RC**
- **V5.3.3（修复前与 RC）自重载**

验证覆盖：
- 保留 `version: "5.0"`，幂等升级至 `schemaRevision: 533`；
- 无损保留既有 `recentFacts`（自动升级为带 `id`/`epistemicType`/`certainty` 的 `LedgerFactRecord`）、`coldMilestones`、`sparks`、五段式 `backstageVault`（含 `cpVaults` 去重池回解）、`plantedTraces`、钉板 `directives`、以及玩家全局/单档覆盖项（`narrativeProfileOverride`、`rhythmProfileOverride`、`d0PressureModeOverride`）；
- 安全初始化缺失的新字段（`funnel`、`funnel.directed`、`hardLedgers`、`dormantFacts`、`relationNotes`、`sessionMeta`、`d0AuditTrail`、`clockTickedKeys`）；
- 覆盖 Swipe 重载对齐、删楼回滚、Continue、同层分支隔离、以及回滚后继续运行真实 `applySyncResult` + `parseBrainProseOutput` + `mergeBrainPayload` + `compileAdvisoryCompass(@D0)`。

### 2. 明确区分：前向迁移 / 备份恢复 / 直接降级
- **前向迁移（支持，已自动化覆盖）**：V5.2.7 / V5.2.8 / V5.3.2 / V5.3.3 → V5.3.3 RC 可直接加载并继续游玩。
- **备份恢复（支持，已自动化覆盖）**：当本地 `localStorage` 轻量备份（`buildSlimBackupState`）时间戳新于 `chatMetadata` 时，`selectBestLoadedStateCandidate` 按最新时间戳胜出，并自动从 `chatMetadata` 补回完整 `checkpoints`、`cpVaults`、`debugLogs` 与 `d0AuditTrail`。
- **直接降级（不承诺无损）**：虽然存储结构保持 `version: "5.0"` 且新增字段均为可忽略的附加字段，但**不宣称**已验证从 V5.3.3 RC 直接降级回 V5.2.7 / V5.2.8 / V5.3.2 的任意无损回退。具体地：V5.3.3 新增的 `hardLedgers`（A02）、`funnel.directed`、`activeSwipeFloor/Id` 以及高版本快照在旧版脚本中不会被识别，且若旧版覆盖写入可能丢失新字段。**建议**：切换版本前先在酒馆导出聊天 `.jsonl` 备份。

---

## 三、已知局限与尚未在真实宿主实证的风险

### 1. 已知结构局限（暂留 V5.3.4 处理，V5.3.3 保持冻结）
- **P1-1 退路卡与正常纵深资源混淆**：当普通切口耗尽仅剩 `isSafeExit` 退路卡且处于冷却期时，`soft` 重编请求会被冷却锁拦截并可能自动递出退路卡。
- **P1-2 自然续演与持续局面支撑**：单切口跨多轮深度互动及跨场换场景时的焦点清焦/续演机制留待 V5.3.4。
- **离线删楼后同号重生成**：若脚本全程禁用期间用户删除 F4 并重新生成一条全新内容的 F4 Swipe 0（楼层号与 `swipe_id` 恰好与旧快照完全相同），仅凭 `(floor, swipeId)` 无法感知正文已被离线替换，需在界面手动触发一次核销或重编。
- **尾部用户楼层手动大脑快照压缩边界**：若在 F4 之后已发 F5 用户楼层并在 F5 手动触发大脑保存 F5 快照，旧楼层 F4 仅保留当时激活的一条 Swipe 快照；此后若再把 F4 离线切回早先的兄弟 Swipe，系统会安全回滚至 F2（绝不串用旧 Swipe 1 数据），而非直接恢复已被压缩的 F4 兄弟快照。

### 2. 仅经模拟宿主验证、尚待真实酒馆宿主实玩确认的风险
- **真实 SillyTavern / TauriTavern 事件时序差异**：不同酒馆版本在点击右箭头生成新 Swipe、快速连点 Swipe、或流式中断重连时，`MESSAGE_SWIPED`、`GENERATION_STARTED`、`MESSAGE_RECEIVED`、`MESSAGE_UPDATED` 的先后顺序及 `chat[i].swipe_id` 更新时机可能与模拟宿主存在细微差异。
- **并发扩展与酒馆持久化竞争**：多插件共用 `chatMetadata` / `saveMetadataDebounced` 时的高频写入竞态、移动端浏览器页面挂起恢复后的 `localStorage` 与 `chatMetadata` 同步时差。
- **真实正文与模型体感**：自动化测试仅覆盖离线确定性逻辑与冻结样本回归；真实长线游玩中主正文模型对 `@D0` 的采纳度、留白体感、退路卡误触发频率与日常温情节奏，仍需通过下方真实游玩复核。

---

## 四、最小实玩验收与记录复核流程（复用现有功能，零新工具）

当前面板已具备实玩复核所需全部观测能力，无需新增评测工具：
1. **导出脱敏诊断报告（Markdown）**：位于调试抽屉右上角「导出脱敏诊断报告」，自动剥离 API Key 与请求头，包含漏斗状态、切口盒状态（含曝光次数/状态）、时钟/伏笔/关系分寸、五段式底牌与手记、`recentFacts`（含认知类型与确定性）、实时 `@D0` XML、**逐轮 `@D0` 注入与 Sync 回执审计流水（`d0AuditTrail`）**、以及近期 Brain/Sync 调试日志（含入参、思考链与原始输出）。
2. **导出评测快照（JSON）**：用于留存完整白名单态快照（包含诊断报告未单列全文的 `hardLedgers` A02 底账明细与 `wakeupPreview`），便于任意异常节点离线复现。

### 建议复核的三类真实游玩场景（不以固定轮数作为通过标准）
1. **高利害博弈与持续投入（含一次换场或行动转向）**
   - 观察点：玩家持续围绕核心条件拉锯时，Sync 是否准确记账、A02 底账是否不剧透底牌、是否至少观察到 **1 次完整自然 Brain 重编闭环**（触发 → 解析无整卡丢失 → 新切口落盘 → 后续 `@D0` 承接）。
   - 导出留档：重编前后各导出一份 **Markdown 诊断报告** + 一份 **JSON 评测快照**（核对 `hardLedgers`）。
2. **非 A02 日常陪伴、温情、情感与自然留白**
   - 观察点：不涉博弈时是否保持零冗余硬底账、温存/高潮/日常闲聊窗口是否合理留白或轻推、是否允许引擎合理保持安静而不强行制造冲突。
   - 导出留档：结束时导出一份 **Markdown 诊断报告**，重点复核 `d0AuditTrail` 的 `stageMode` 与 `suppressionReasons`。
3. **被动观察、突然拒绝、绕路与自由转向**
   - 观察点：玩家拒绝当前切口、突然改主意或中途 Swipe 切回上一分支时，系统是否尊重玩家主权、不强迫回拉旧轨，且 Swipe/刷新后不串入被弃分支事实或切口。
   - 导出留档：操作 Swipe/刷新/转向后导出一份 **Markdown 诊断报告**，核对 `recentFacts` 与 `@D0` 注入摘要。
