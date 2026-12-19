# NDE V5.3.3 内部封版候选（RC）清单与实玩验收说明

> **版本定位**：V5.3.3 为**功能冻结的内部封版候选版本（Internal RC）**，不构成对外正式 Release 或公开版本标签。下一面向普通用户的正式体验版本暂定为 **V5.3.4**。

---

## 一、冻结边界与本轮改动范围

### 已冻结（不合入 V5.3.3）
- 退路卡路由改造、自然续演新机制、跨场焦点重构、Arm E 全量改写
- 世界绘卷 / 史官 Curator
- 新 Eval 平台扩展或真实付费模型批量调用

### 本轮仅合入的可靠性修复与封版工程
1. **Swipe 加载一致性最小修复**（`nde-v5/state.ts`、`nde-v5/orchestrator.ts`）
   - 核实确认：当宿主在未补发 `MESSAGE_SWIPED` 的情况下已切换到同楼层不同 Swipe（例如 F4 存有 Swipe 0「合同未签」与 Swipe 1「已签约」两个快照、活跃存档停在 Swipe 1、而宿主当前显示 Swipe 0）时，旧版 `reconcileLoadedChatState()` 仅在 `hasFutureFloor === true` 时触发回滚，导致同楼层（以及尾部追加用户消息 F5）发生跨 Swipe 状态串联。
   - **区分模拟宿主与真实 SillyTavern**：
     - 真实 SillyTavern 在线正常切换 Swipe 时会触发 `MESSAGE_SWIPED`，此前在线路径可触发回滚；
     - 但在以下真实场景中仍会出现未收到 `MESSAGE_SWIPED` 却直接进入 `loadStateFromChat()` 或下轮生成的风险：① 关闭/重装/更新脚本期间切过 Swipe 后重进聊天；② 页面异常刷新或移动/远程端同步聊天文件后加载；③ 同楼层创建分支且分支落在不同 Swipe；④ `MESSAGE_SWIPED` 丢失或早于脚本绑定。
   - **修复方案**（最小无侵入）：
     - 在 `MicroLedger` 增加极轻量持久化来源标识 `activeSwipeFloor` / `activeSwipeId`（由 `applySyncResult`、`saveFloorCheckpoint`、`rollbackToFloor` 自动写入，随 `buildSlimBackupState` 保留，不增加 Prompt/Sync JSON/用户设置），彻底将「当前活跃状态身份」与「历史快照身份」解耦；同时在极少数无任何来源信息的旧版（V5.2.7/V5.2.8）轻量备份胜过较旧 `chatMetadata` 时，持久化极轻量 `unverifiedSwipeFloor` 标记（绝不伪造 `activeSwipeId`，下次有效 Sync/快照/回滚即自动清除），避免首次写回 `chatMetadata` 后二次重载或 `ensureActiveChatSynced()` 误拿旧快照充当当前身份而反复回滚。
     - 新增纯函数 `detectActiveSwipeMismatch()` 与活跃身份解析器 `resolveActiveSwipeIdentity()`：按 **① 显式 `activeSwipeFloor/activeSwipeId` → ② 活跃账本既有记录级 `swipeId`（`recentFacts`/`plantedTraces`/`clockTickedKeys`，兼容升级前已存在的轻量备份）→ ③ 同源快照兜底（仅当快照与活跃状态同源且未标记 `unverifiedSwipeFloor`，严禁用较旧 `chatMetadata` 补回的历史快照推断较新轻量缓存的 Swipe 身份）** 三级判定。
     - 当较新浏览器/扩展轻量备份（`LAST_ACTIVE_CHAT_SLIM_KEY`）胜过延迟落盘的较旧 `chatMetadata` 时：
       - 若宿主当前显示与轻量备份一致的 Swipe（如 Swipe 1），保留较新合法进展**绝不误回退**（涵盖无来源旧版轻量备份首次加载、写回、二次 `loadStateFromChat()`、`ensureActiveChatSynced()`、`GENERATION_STARTED` 全链路），并保留原有旧 Swipe 历史快照供随时切回；新版备份同步补齐目标 Swipe 快照；
       - 若宿主当前显示另一 Swipe（如 Swipe 0），新版存档直接按 Swipe 身份识别不一致并恢复对应快照（无同楼层快照时回退更早楼层）；对于**无任何来源信息的 V5.2.7 / V5.2.8 旧版轻量备份**，当目标 Swipe 已存在同楼层历史快照且该楼层已记录事实与活跃账本分歧时，优先恢复已证实的目标 Swipe 快照以阻止错分支事实进入 `@D0`，同时保留同 Swipe 手动编辑与 Brain→Sync 正常进展不被误判。
     - `reconcileLoadedChatState()` 在同聊天重载与同楼层分支分叉两条路径均接入上述检测；`rollbackToFloor()` 增加同楼层 `latestBrainNotes` 防串台守卫，并在恢复历史快照后自动补跑 V5.3.1→V5.3.2→V5.3.3 迁移与旧 `ambientTrace` 转换，避免回滚旧快照导致 schema 回退。
     - `GENERATION_STARTED`（`normal` / `continue`）与 `ensureActiveChatSynced()`（跳过 Brain/Sync 飞行后竞态检查，保留原有 `hasAssistantTimelineRewritten` 丢弃逻辑）补齐漏事件兜底，确保 `@D0` 注入前不残留旧 Swipe 数据。
2. **多版本存档迁移与 Swipe 回归测试集**（`nde-v5/swipe-migration-rc.test.ts`）
3. **独立酒馆脚本产物重编与源码一致性核验**（`nde-v5/dist/nde-v5.bundle.js`、`NDE-V5.3.3.json`）

---

## 二、多版本存档迁移边界与验收结论

> **明确区分三类操作**（不宣称未经验证的任意版本无损降级）：
> - **正向升级（已离线验证）**：V5.2.7 / V5.2.8 / V5.3.2 / V5.3.3 → V5.3.3 RC。
> - **备份恢复（推荐回退方式）**：升级前导出酒馆聊天 `.jsonl` 或备份 `chatMetadata`；需要回退旧版时，应直接恢复备份存档。
> - **直接降级（不保证无损）**：虽然 `version` 保持 `"5.0"` 且新增字段为增量扩展，但 V5.3.3 写入的 `hardLedgers`、`funnel.directed`、扩展 `LedgerFactRecord` 与新快照结构在旧版脚本中不会被识别或可能在旧版写回时被忽略/裁切，**不承诺无备份直接降级无损**。

| 来源版本 | 正向迁移 | 事实/底牌/切口/钉板/设置保留 | Swipe/Continue/删楼/分支/重载 | 回滚后继续 Sync / Brain / `@D0` |
| --- | --- | --- | --- | --- |
| **V5.2.7**（存量主力） | ✅ `schemaRevision → 533`，`{floor,text}` 升级为 `LedgerFactRecord`，旧 `ambientTrace` 转为 `trace` 切口 | ✅ 5 区 `backstageVault`、sparks、directives、`apiSettings`、`narrativeProfileOverride` 完整保留 | ✅ 均通过（恢复 V5.2.7 旧快照亦自动补齐新字段，不回退 schema） | ✅ `applySyncResult` / `mergeBrainPayload` / `compileAdvisoryCompass` 均无报错、零污染 |
| **V5.2.8** | ✅ `schemaRevision → 533`，补齐 `clockKind`、`plantedTraces.status`、`funnel`、`hardLedgers` | ✅ 含 `rhythmProfileOverride`、`d0PressureModeOverride` 完整保留 | ✅ 均通过 | ✅ 均通过 |
| **V5.3.2** | ✅ `schemaRevision 532 → 533`，保留既有 `funnel` 态并补齐 `hardLedgers` / `directed` | ✅ 含 `dormantFacts`、`relationNotes`、`sessionMeta`、`d0AuditTrail` 完整保留 | ✅ 均通过 | ✅ 均通过 |
| **V5.3.3 重载** | ✅ 同 Swipe 幂等加载不回滚 | ✅ 完整保留（含手动编辑、A02、Directed） | ✅ 均通过 | ✅ 均通过 |

---

## 三、已知局限与尚未在真实酒馆验证的风险

1. **真实酒馆宿主事件时序风险（离线无法 100% 替代）**
   - 不同 SillyTavern / TauriTavern 版本与第三方扩展（酒馆助手、MVU、柏宝书、正则插件）共存时，`CHAT_CHANGED`、`MESSAGE_SWIPED`、`MESSAGE_DELETED`、`GENERATION_STARTED` 的真实触发时机、去抖与 `saveMetadataDebounced` 落盘延迟仍需在真实酒馆中验证。
2. **大存档体积与持久化边界**
   - `chatMetadata` 内 `checkpoints` 虽有 `cpVaults` 去重池与槽位上限，但在超长聊天（数百楼 + 多 Swipe）下与其它扩展共用 `chatMetadata` 的序列化耗时仍需实机体感观察。
3. **已确认延后至 V5.3.4 的叙事能力局限**
   - 退路卡路由精度、单切口自然续演、跨场焦点迁移与长程兴趣语义演化仍停留在 V5.3.3 既有基线（后续按 V5.3.4 路线推进：**P1-1 / P1-2 优先**；**P1-3 与 P1-5 合并为玩家兴趣语义/变化与跨场传导的长期重点研究**）。
4. **诊断 Markdown 对 A02 底账的展示边界**
   - `导出诊断报告`（Markdown）已完整包含漏斗/Directed 摘要、时钟、切口、已埋伏笔、底牌、事实账本、实时 `@D0`、`d0AuditTrail` 与 `debugLogs`（其中含 Sync 原始 A02 回执 JSON），但未单独列出 `hardLedgers` 结构化小节；实玩复盘 A02 谈判线时，建议**同时点击「导出评测快照 (.json)」**以便核对完整 `hardLedgers` 状态。

---

## 四、极简实玩验收流程（零新增工具，直接复用现有能力）

### 三类必测实玩场景（每类建议 6～12 轮，穿插 1～2 次 Swipe / Continue / 刷新重载）
1. **高 stakes 博弈 / 谈判投入线（含换场或换方法）**
   - 观察点：A02 底账边界是否零剧透、离场静音与重逢恢复是否自然、换场/换法后旧切口是否不硬塞、时钟是否按客观时间/事件推进不乱跳。
2. **无 A02 的日常陪伴 / 情感升温 / 温存留白线**
   - 观察点：L0 稀疏门控下日常回合是否轻盈不抢戏、温存/高潮回合是否自动让戏（`climax_blank` / `decelerate`）、是否无无关阴谋硬插。
3. **观望、突然拒绝、绕开切口、自由转场线**
   - 观察点：玩家拒绝或冷处理后是否无痛退出不死缠、自由转场后是否不机械复读旧切口、Swipe 切回旧版本并刷新页面后状态与 `@D0` 是否零串台。

### 复盘取证四步法
1. **实时看面板**：每 2～3 轮扫一眼 NDE 面板的「漏斗状态 / 当期切口 / 事实账本 / 最近 `@D0`」，确认有无明显串台或越权。
2. **问题现场立刻导出两份文件**（均位于 NDE 面板内，已自动剥离 API Key）：
   - 点击 **「导出诊断报告」**：保存 `.md`（含 `d0AuditTrail` 逐轮计划 vs 实注 vs Sync 回执、实时 `@D0` XML、完整 `debugLogs` 入参/思考链/原始输出）。
   - 若涉及 A02 或需复现单轮输入，顺手点击 **「导出评测快照 (.json)」**：保存当前节点结构化 `hardLedgers`、`funnel`、`sparks` 与近期正文。
3. **按四栏速记体感问题**（直接填在诊断报告末尾「七、我的挑刺与修改意见」）：
   - `楼层/操作`（如 F8 Swipe0→1 刷新）｜`归因层`（宿主/存储 / 路由与 `@D0` / Brain 创意 / Sync 误判 / 主模型写法）｜`实际现象`｜`预期体验`。
4. **验证完再决定**：仅当三类实玩未暴露新的确定性可靠性缺陷时，将本 RC 归档为内部基线，并基于实玩反馈启动 V5.3.4 体验迭代。
