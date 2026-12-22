# Build A · 现场续演实玩候选（`v5-timing + live_scene`）

> 对应工单：`DOC/BUILD/A.md`（截至 `7b5813e`）与 `DOC/BUILD/README.md`
> 依据资料：`DOC/RESEARCH/顾问_好戏怎样继续.md`、`DOC/RESEARCH/顾问_码头离线复现.md`
> 严格隔离：零修改 `nde-v5/*`、`scripts/brain-playtest/*`、`eval/*`、`curator/*`、`src/*`、冻结发布包与 `package.json`；本轮仅新增 `scripts/scene-playtest/*` 与本文档。

---

## 一、玩家能感到什么变化与撤回条件

### 1. 玩家在酒馆里能直接感到的变化（预期目标 · 待真机验证）

- **眼前的戏正有意思时，不会被后台无关旧卡强行拽走**：上一轮刚长出电台陌生呼号、几条突发回信或人物情绪刚起新变化，而盒里剩余旧卡还在写另一地点/另一件事时，本轮 `@D0` 暂留无关旧卡与旧场域风向，只保留关系基线、公共规则重力与在场行为边界，让正文顺着玩家本轮输入和眼前局势往下演，不附带降温或封锁新变化。
- **不把编剧能力变弱，有用的旧卡照常上台**：一旦盒内恰有能直接给眼前互动添彩、或前提已到的同场卡（例如日常里人物主动端出新互动、或场面陷入停滞需要外部新事件打破僵局），Sync 仍优先走 `play_picks`，原有压力分级、角色姿态指向与宏观气压原样生效。
- **不烧旧卡展示计数，也不挡下一轮自然切回**：本轮被暂留的无关旧卡 `shownCount` 不自增、保持 `available`；等下一轮玩家真要上楼开会或回到旧话题时，Sync 照常把旧卡推回台前。

### 2. 明确撤回条件与责任边界

满足以下任一条即应撤回或缩小本候选，不继续在 Prompt 上叠规则：

1. **Sync 真机过度触发**：在 3~5 轮酒馆实玩里，若盒内明明有能给当前场景添彩或打破停滞的有用旧卡，Sync 却频繁选 `live_scene` 导致场面发平、人物变被动等待。
2. **Sync 真机完全不选**：在明确出现“眼前正热、余卡全属异地/另一件事”的回合，Sync 真机依然执意把无关旧卡塞进 `play_picks`（说明光靠 Sync 路由枚举不足以让当前 Sync 模型稳定判断，需回头重审 Sync 上下文呈现而非堆砌更多文案）。
3. **正文/预设边界明确区分**：如果 `@D0` 已经干净送达（无无关旧卡、无旧场域拉扯、无降温刹车、无硬逼问句），正文模型却依然自行替玩家做决定、自己切场或把戏一口气演完，**这属于正文模型或酒馆预设边界，不向 NDE 上游继续堆叠防抢戏指令**。

---

## 二、先看戏再看机制：手写可玩场面草稿与反例（人工试写 · 不进 Prompt）

> 本节仅用于校准设计直觉，**绝不写入任何 Prompt**。重点对照：哪一刻正文已经知道得够多、多塞无关旧卡反而坏戏；哪一刻单靠现场无法长出转折，必须由 Brain/盒内旧卡把新机会递上台。

### 草稿 1 · 正文已知道够多：码头旧呼号响起，旧卡在楼上（应暂留旧卡）

- **上轮收尾**：老许刚把修好的铜罗盘递回陆河手里收工告辞，船坞边船队电台突然炸出一声停用多年的陌生呼号；盒里只剩 `C（大副带陆河上楼核对夜航预算）` 与 `Z（厨师海鲜面）`。
- **玩家输入**：「我听听是谁。」
- **此刻系统该给什么 / 不该给什么**：
  - **不该给**：旧卡 C（“大副拿着夜航账本招呼上楼开会”）和旧 `onstage_direction`（“船坞旧道上准备上楼核对夜航预算”），否则正文要么生硬让大副把电台按掉拉去开会，要么两头打架。
  - **该保留**：大副务实重规矩的关系基线、港务夜航报备规则重力、在场行为边界（听见旧频道呼号不瞎编来历，先核实信号来源）。
- **自然接戏示意（人工试写）**：大副手指在预算本边沿顿住，顺手把本子合上夹回腋下，转身拧小电台杂音旋钮，把旧频段表拉过来对照着听：“这号前年就销了——先别回话，听它报不报船位。”机身里杂音咔哒一响，对面又重复了一遍短码，声音压得很低。大副抬眼看向陆河，指尖停在通话键旁。

### 草稿 2 · 反例：单靠现场会发闷，必须由 Brain / 盒内卡把好戏递上台（必须走 `play_picks`）

- **上轮收尾**：旧书街暴雨打烊前，玩家和老板沈桥在柜台前各自收拾，刚聊完几句无关痛痒的天气，两人都没提新话头，气氛发闷。盒内有一张贴合当下时机的 Brain 卡：`门外有人急促敲响卷帘门，递进一封贴着旧邮戳、指名沈桥亲启的湿信封`。
- **玩家输入**：「我靠在柜台边发了会儿呆，看窗外下大雨。」
- **为什么绝不能选 `live_scene`**：眼前并无正在展开的新互动，玩家在等世界或人物主动给出一点值得接的变化。此时必须由 Sync 走 `play_picks` 把这张卡以合适推力送上 `@D0`，让沈桥和外部来信打破停滞、把球真正抛到玩家手里。
- **日常主动同理**：哪怕在轻松日常里（如厨房炖汤），只要盒内恰有一张贴合眼前互动的同场卡（如室友舀一勺汤递到嘴边让评咸淡），也应走 `play_picks` 丰富现场，而不是让 NDE 退化成只等玩家发令的被动工具。

---

## 三、单点方案与为什么已有 `next_stage_mode` 不够（源码确认）

先核对当前生产代码（`nde-v5/prompts.ts`、`nde-v5/llm.ts`、`nde-v5/state.ts`、`nde-v5/firewall.ts`），5 个既有取值都无法干净表达“眼前的戏正有意思、暂留无关旧卡、不降温也不锁死”：

| 已有方案 | 源码实际行为（源码确认） | 为什么不够 |
| --- | --- | --- |
| `play_picks` + `d0_pick_ids: []` | `state.ts:1744-1790` 视为缺选兜底，自动回填 `autoFallbackPlotSparks[0]`（普通卡 C） | 这是给坏回包/漏选做的保底恢复，**不能动**；拿来留白会把无关旧卡 C 硬塞上台 |
| `play_picks` + `[C]` + `subtle` | `firewall.ts:672-786` 仍把旧卡 C 与旧 `onstageDirection` 写进 `@D0`，且触发 `incrementShownSparks` | 依然给正文注入无关旧议程，还会烧掉旧卡 `shownCount` 并污染词条扫描 |
| `decelerate` | `firewall.ts:365-430` 注入 `【不必制造新事件或外部变故】` 降温刹车，并静默 `worldGravity` 与（A/B 镜下）`a02Boundaries` | 会把活跃现场按成喘息降速态，反而压住人物主动行动和客观变化 |
| `climax_blank` | `firewall.ts:336-353, 602-699` 标为高潮/温存静默，关闭 `worldGravity` 与 `a02Boundaries`；若用户关了 `d0RespectClimaxBlank` 会被顶回旧卡 C；`state.ts:3898-3919` 锁死 Brain 换盒直到 `maxLifespan` | 语义错位（把活跃推进说成温存静默）、丢失规则重力与在场边界，且受高潮留白开关和换盒锁影响 |
| `replan_now`（冷却期内） | `state.ts:1767-1790` 若盒内还有普通卡且在冷却期内，依然走 `autoFallbackPlotSparks[0]` 把旧卡 C 塞回台前 | 既没留住现场，还把没坏的旧盒过早标成待换盒 |

### 最小隔离单点改动：`next_stage_mode = "live_scene"`

在隔离构建插件（`scripts/scene-playtest/transforms.mjs`）里，沿 `prompts.ts -> llm.ts -> state.ts -> firewall.ts` 做 **18 处严格 `count === 1` 精确替换**（0 修改 `nde-v5/*`，0 词表，0 新增调用，0 新增设置，0 新增存档字段）：

1. **`prompts.ts`（编剧复用 + Sync 路由）**：
   - Brain Init/Tick 直接复用 `scripts/brain-playtest/build-playtest-bundle.mjs` 的 `rewriteProductionPromptsSource(..., "v5-timing")`，保证基准版与候选版 Brain 4 模式逐字节完全一致。
   - Sync 的 `next_stage_mode` 由互斥五选一扩为六选一，新增 `"live_scene"`（现场续演，暂留无关旧卡、不唤醒总编剧），并明写：**若盒内恰有能直接给眼前互动添彩或前提已到的同场卡，仍优先选 `"play_picks"`**。
2. **`llm.ts`（严格校验保持不变）**：
   - 仅将 `"live_scene"` 加入 `VALID_SYNC_STAGE_MODES` 与 `hasStandaloneStageMode`。空对象 `{}`、截断回包、未知/拼错枚举、以及 `play_picks + []` 的旧兜底恢复**全部原封不动**。
3. **`state.ts`（零新增存档字段 + 不锁死换盒）**：
   - `stageMode === "live_scene"` 时复用已有字段写入：`nextD0Action = "keep_blank"`、`nextD0ReasonCode = "live_scene_continue"`、`nextD0PickIds = []`（非旧盒待重编时 `lastPartnerWakeDecision = "no"`）。
   - **新旧存档兼容**：零新增持久化字段；旧 V5.3.3/V5.4.0 存档直接可读；若从候选包退回原生产包，该单轮状态在原包里安全退化为标准 `keep_blank`，下轮 Sync/换盒自动覆盖。
   - `evaluateBrainWakeup` 将 `isLiveSceneContinue` 排除出 `climax_blank` 换盒锁：冷却期内有余卡时不乱醒 Brain，一旦盒空或满冷却缺弹药仍正常换盒。
4. **`firewall.ts`（精确控制 `@D0` 留什么、扣什么）**：
   - `getKeepBlankState` 独立识别 `isLiveSceneBlank`（不等于 `isClimaxBlank`），即使 `d0RespectClimaxBlank === false` 也不会把无关旧卡顶回台前。
   - **扣住**：无关旧卡（`selectedSparkIds = []`、`d0CuesText = ""`，因此不自增 `shownCount`、不触发冗余世界书扫描）、旧 legacy 时钟、以及**旧 `🌊【宏观气压】`（含旧 `onstageDirection`）**，防止旧地点/旧议程把人往回拉。
   - **保留**：`【⚡ 玩家本轮显式指令最高优先】`、`⏱️【节奏偏好】`、`⚖️【关系与分寸】`、`⛰️【规则与成长重力】`、在场且未静默的 `⚔️【局内行为边界】`（仍遵守 `staleOnstageDirection`）。
   - **绝不泄露**：`d0_pressure_reason`、`improv_seed`、`fact_line`。
   - **无降温、无封锁、无硬逼问句**：专用 `🧭【使用原则】` 写明不额外插播其他候选切口，也不限制节奏快慢或客观事件发生，允许人物按自身处境主动行动、把事办完或回应眼前变化，把选择与决定权留给玩家。

---

## 四、离线真实编译对照（离线复现 · 严格区分证据层级）

> **诚实说明（证据边界）**：以下所有 `@D0` 文本均由真实运行 `nde-v5/*`（基线）与隔离转换后运行时（候选）在离线环境下实测生成（**离线复现**）；Sync 的 `"live_scene"` 与 `"play_picks"` 回包均为确定性人造测试夹具，**不能证明真实线上 Sync 模型在酒馆里一定会每次都挑对 `live_scene`**——后者属于**待真机验证**项。

### 1. 码头场景复现（对齐 `DOC/RESEARCH/顾问_码头离线复现.md`）

**初始盘面（F8 盒内）**：Card A（老许归还罗盘，F10 消耗）、Card C（大副带陆河上楼核对夜航预算，未展示）、Card Z（厨师海鲜面，safe-exit，未展示）；旧 `onstage_direction` 为「船坞旧道上老许刚交回罗盘，大副准备带陆河上楼核对夜航预算。」；另有 `nonSpoilerGuard`、`worldGravity` 与在场 `hard_ledger_updates`（大副听见旧频道呼号须先核实来源）。F10 正文收尾为老许告辞、船队电台突然传来停用旧呼号。

#### 改造前（生产原版 Sync -> `@D0` · 离线复现）

- **路径 A · `play_picks + []`**：`stageMode = play_picks`，`selectedSparkIds = ["SP_8_2"]`（自动兜底塞回无关旧卡 C），`d0CuesText = 159字`：
  ```text
  <director_guidance version="5.0" mode="advisory_compass">
  🧭【使用原则】...（低侵入行文参考）...
  🌊【宏观气压】第1卷「归港夜潮」 · 场域气压：船坞旧道上老许刚交回罗盘，大副准备带陆河上楼核对夜航预算。
  ⚖️【关系与分寸】...大副务实重规矩...
  ⛰️【规则与成长重力】港务夜航须提前一小时报备配员与航线，未经核准不得私自启锚。
  ⚔️【局内行为边界】大副在场听见旧频道呼号时不会当场编造来历，必先核实频道与信号来源
  💡【台前当轮切口（勿打断玩家当下焦点）】
    1. [可选切口 | 适用时机:准备上楼商议夜航安排时] 大副拿着夜航账本招呼陆河上楼开会，把下周补给和夜班工钱一次敲定。
       ↳ 角色局内姿态指向：大副手里捏着铅笔和预算表，希望尽快把正事落定。
  </director_guidance>
  ```
- **路径 B · `decelerate`**：`stageMode = decelerate_a`，`selectedSparkIds = []`，但挂上 `【不必制造新事件或外部变故】`，且 `⛰️【规则与成长重力】` 与 `⚔️【局内行为边界】` 均被静默。
- **路径 C · `climax_blank`**：`stageMode = climax_blank`，标成「高潮、亲密温存、日常沉浸或换盒让戏窗口」，静默 `worldGravity` 与 `a02Boundaries`；且一旦 `d0RespectClimaxBlank === false`，仍被顶回 `selectedSparkIds = ["SP_8_2"]`（旧卡 C）。
- **路径 D · `replan_now`（冷却期内）**：有普通余卡时仍兜底回填 `selectedSparkIds = ["SP_8_2"]`（旧卡 C）。

#### 改造后（候选版 `next_stage_mode = "live_scene"` · 离线复现）

- **生成前刷新 · 玩家输入 1（「我听听是谁。」）与玩家输入 3（「算了，吃完夜宵各自散了吧。」）**：
  - `stageMode = live_scene`，`selectedSparkIds = []`，`d0CuesText = ""`；执行 `incrementShownSparks(afterLive, selectedSparkIds, 11)` 后，旧卡 C 与 Z 仍为 `status: "available"`、`shownCount: 0`；即使 `d0RespectClimaxBlank === false` 仍保持暂留。
  ```text
  <director_guidance version="5.0" mode="advisory_compass">
  🧭【使用原则】以下为幕后场记提供的当轮背景参考（幕后便签与符号勿在正文回显）：眼前互动正有看头，本轮不额外插播其他候选切口，也不限制节奏快慢或客观事件发生；请结合玩家最新输入与近轮上下文直接承接当下局面，允许人物按自身处境主动行动、把事办完或回应眼前变化，把选择与决定权留给玩家。
  ⚖️【关系与分寸】（参考基线 · 最新明确正文变化优先，既有长期边界继续有效，单次许可不自动外推）大副务实重规矩，遇突发状况会先听清再拍板；老许干活利落，收工不爱多留。
  ⛰️【规则与成长重力】港务夜航须提前一小时报备配员与航线，未经核准不得私自启锚。
  ⚔️【局内行为边界】大副在场听见旧频道呼号时不会当场编造来历，必先核实频道与信号来源
  </director_guidance>
  ```
- **生成前刷新 · 玩家输入 2（「先不管电台了，大副我们直接上楼开会。」· 带显式指令）**：
  - 同一干净背景参考外，自动叠入 `【⚡ 玩家本轮显式指令最高优先】若玩家本轮输入或小纸条已有明确剧情要求，100% 顺从玩家，以下素材全部可跳过不用。`
- **零词表原则说明（源码确认）**：生成前刷新**不做任何关键词匹配或第二套规则猜玩家意图**——玩家究竟是凑近听电台、改口直接上楼开会，还是吃完夜宵各自散场，**必须交给正文模型结合玩家最新输入与近轮上下文自行判断**；`@D0` 的职责是把“旧卡/旧场域噪音”清干净，并保住关系基线、规则重力、在场边界与玩家显式指令优先权。
- **下一轮正常恢复（F12 · 离线复现）**：电台呼号核实完、玩家说「走吧，上楼看账本」后，Sync 返回 `play_picks` + `[SP_8_2]`，`live_scene_continue` 自动清除，`@D0` 恢复 `stageMode = play_picks` 并正常推出旧卡 C（`夜航账本`）。

### 2. 对照场景与保护性边界（离线复现）

| 场景 / 边界 | 离线核验结果 | 说明 |
| --- | --- | --- |
| 日常人物主动场景（厨房莲藕排骨汤） | `stageMode = play_picks`，`selected = ["SP_4_1"]` | 同场有用旧卡照常推送，宏观气压与姿态指向完整保留 |
| 停滞破局场景（旧书街雨夜湿信封） | `stageMode = play_picks`，`pressure = assertive`，`selected = ["SP_10_1"]` | 打破僵局的新事件卡照常高推力送达，不削弱 Brain 造戏能力 |
| 真正坏回包（`{}` / 未知枚举 / `play_picks + []`） | 前两者仍被校验拒绝；`play_picks + []` 仍兜底回填卡 C | 绝不把坏回包静默误判为 `live_scene` |
| 换盒首轮（`mergeBrainPayload`） | `isLiveSceneContinue === false`，Turn-0 正常选卡 1 | 换盒后自然清零 |
| 手动选卡（`manual_pick`） | `stageMode = play_picks`，推出手选卡 C | 用户手选优先于 `live_scene` |
| 圆桌授权（`adoptDirectedDraftState`） | 清零 `live_scene`，第 1 拍 `directed_beat` 立即生效；`mild_detour + live_scene` 仅让出 1 拍（`deferCount = 1`, `status = active`）；`off_track + live_scene` 正常暂停（`status = paused`） | 与 Directed 状态机兼容无冲突 |
| Brain 唤醒（`evaluateBrainWakeup`） | 冷却期内有余卡不唤醒；盒空后立即唤醒（`shouldWake = true`） | 不会被 `climax_blank` 换盒锁卡死 |
| 跨包存档兼容 | 候选 `live_scene` 态直接喂给未改动的生产 `compileAdvisoryCompass` / `applySyncResult` / `evaluateBrainWakeup` 零报错；旧 V5.3.3 存档载入候选仍按 `climax_blank` 识别 | 零新增字段，随时可安全退回原包 |

---

## 五、本地实玩构建命令、指纹与酒馆装载方式

两条命令共享**完全同一份 `v5-timing` Brain**（4 组 Brain Prompt 指纹逐字节一致），产物默认输出到仓库外 `~/.nde-scene-playtest/`（脚本硬拒绝写入仓库目录内）：

### 1. 同编剧对照基准版（`v5-timing` + 原版 Sync/`@D0`）

```bash
node scripts/scene-playtest/build-scene-playtest.mjs --mode=baseline
```

- 版本标识：`5.4.0-brain-a-v5-timing`
- 脚本 ID / 名称：`nde_v5_brain_playtest_a_v5_timing` / `NDE 故事生态 (Brain 候选 A · v5-timing)`
- 默认输出：`~/.nde-scene-playtest/NDE-V5-ScenePlaytest-baseline-v5-timing.json`
- 实测体量与哈希（离线构建实测）：JS `1,367,276 bytes` | JSON `1,418,590 bytes` | 打包模块 `16`（0 eval/test/Node 依赖） | `SHA-256 = 1f58c5274e481eb09938cb3ef3c18be503457f37f3a58debe1a9eeb0d4785167`
- Brain Prompt 指纹：`init=3639a70048a3630b | init+rej=c8d72c2312923d7b | tick=dc8c95562232e890 | tick+rej=91a237782fe629d7`

### 2. 现场续演实玩候选版（`v5-timing + live_scene`）

```bash
node scripts/scene-playtest/build-scene-playtest.mjs --mode=candidate
```

- 版本标识：`5.4.0-scene-a-live-scene`
- 脚本 ID / 名称：`nde_v5_scene_playtest_a_live_scene` / `NDE 故事生态 (现场续演候选 A · v5-timing + live_scene)`
- 默认输出：`~/.nde-scene-playtest/NDE-V5-ScenePlaytest-live-scene.json`
- 实测体量与哈希（离线构建实测）：JS `1,370,265 bytes`（相对基准仅 +2,989 bytes） | JSON `1,421,619 bytes` | 打包模块 `16`（0 eval/test/Node 依赖） | `SHA-256 = addabee6af4412a8e82c68a5c5728b5068e8f2e3d0fbff5799276ea4172176b2`
- Prompt 指纹：`init=3639a70048a3630b | init+rej=c8d72c2312923d7b | tick=dc8c95562232e890 | tick+rej=91a237782fe629d7 | sync=814f7cda0990e110`

### 3. 酒馆装载与恢复原包方式

- **装载试玩**：先在酒馆助手脚本库关闭其他「NDE 故事生态」正式版或基准版开关（防双开重挂） -> 导入 `~/.nde-scene-playtest/` 下对应 JSON -> 启用该脚本（建议新档或复制档试玩，对照 `--mode=baseline` 与 `--mode=candidate`）。
- **无损恢复原包**：关闭并删除实验脚本 -> 重新打开原 `NDE-V5.3.3.json` 或 `NDE-V5.4.0-playtest1.json` 即可。

---

## 六、改动清单、验证命令与尚未解决的问题

### 1. 本轮新增/修改文件（严格遵守文件所有权）

- 新增 `scripts/scene-playtest/transforms.mjs`（18 处 exact-1-match 隔离变换 + 内存 VM 运行时加载器）
- 新增 `scripts/scene-playtest/build-scene-playtest.mjs`（`--mode=baseline` / `--mode=candidate` 双模式仓库外打包与纯度/运行时自检）
- 新增 `scripts/scene-playtest/scene-playtest.test.ts`（6 组离线单测与边界回归）
- 新增 `DOC/RESEARCH/A_现场续演实玩候选.md`（本报告）
- **零改动**：`nde-v5/*`、`scripts/brain-playtest/*`、`eval/*`、`curator/*`、`src/*`、`NDE-V5.3.3.json`、`NDE-V5.4.0-playtest1.json`、`package.json`、`AGENTS.md`、`DOC/BUILD/*`。

### 2. 独立测试命令

```bash
# Build A 专项离线验证与构建纯度测试
node_modules/.bin/tsx --test scripts/scene-playtest/scene-playtest.test.ts

# 全仓既有串行回归（按 DOC/BUILD/README.md 要求）
node_modules/.bin/tsx --test --test-concurrency=1 nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts scripts/brain-playtest/*.test.ts
```

### 3. 尚未解决的问题（待真机验证）

1. **真实 Sync 模型的路由校准尚未实测（待真机验证）**：本轮严格离线未调用真实模型，Sync 实机在“眼前正有戏但旧卡全无关”与“旧卡其实能给当下添彩/破局”之间的命中率与误伤率，必须通过酒馆双包对照实玩（`--mode=baseline` vs `--mode=candidate`）收集真实楼层样本确认。
2. **连续多轮 `live_scene` 后的旧盒过期节奏（待真机验证）**：当前设计把 `live_scene` 排除出 `climax_blank` 换盒锁，但冷却期内若有剩余旧卡仍不主动唤醒 Brain；如果玩家沿着新长出的现场连续热演 4~5 轮以上、旧盒已实质陈旧但尚未耗尽，Sync 是否能及时在满冷却后改选 `replan_now` 换新盒，需要真机多轮长档观察。
3. **正文模型是否仍自行切场或代做决定（待真机验证）**：若真机里 `@D0` 已确认干净进入 `live_scene` 而正文仍自己把戏拍板演完，则需归因为正文模型/酒馆预设边界，不继续在 NDE 上游叠加限制。
