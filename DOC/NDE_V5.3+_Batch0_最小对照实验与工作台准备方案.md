# NDE V5.3+ Batch 0 最小对照实验与工作台准备方案

> **文档性质**：Batch 0 实验设计、现有 Eval 工作台真实能力审计与最小实验工具验收记录（**Batch 0 工具施工已完成并通过离线/mock 验收；未改动 `nde-v5/*` 生产源码，未执行任何真实付费模型调用，交由作者自行启动真实实验**）  
> **前置基线**：`DOC/NDE_V5.3+_核心架构方向复审与长期演进论证.md`（纠偏修订版）；生产代码指纹 `91d1734864c4`  
> **核心纪律**：严禁隐式调用 Brain、Sync、Judge 或自动补采；所有真实网络请求严格 1 次/单元、禁止自动重试与 HTTP 3xx 自动重定向；真实 RP 正文生成配置脱离 MC-04 的 160~320 字限制，工程输出上限与文学风格要求彻底解耦。

---

## 一、现有 Eval 工作台真实能力源码审计（拒绝推测）

经逐行核查 `eval/single-brain.ts`、`eval/batch-engine.ts`、`eval/config-store.ts`、`eval/datasets/multi-turn-chains.ts`、`server.ts`（`/api/eval/*`）及 `src/components/eval/*`，现如实汇报**哪些模块可直接复用、哪些能力目前确实不存在**：

### 1.1 可直接复用的现有能力 `[源码确认]`

| 现有模块与文件 | 已有且已验证的能力 | Batch 0 直接复用方式 |
| :--- | :--- | :--- |
| **`eval/config-store.ts`** | 独立角色配置（`brain` / `sync` / `prose` / `judge`）、密钥隔离（`~/.nde-eval-workbench/`）、`prepareRoleCallProfileAndFetch()`、`resolveEffectiveRoleConfig()`、`redactSecrets()`、`computeCodeFingerprint()`、`maxTokens=0`（不限）支持。 | 直接复用 `prose` 与 `sync` 角色配置、端点校验与密钥脱敏；显式提示 `prose.reuseBrain` 状态并提供 `expectedModel` 启动前校验锁。 |
| **`eval/single-brain.ts`** | ① `strictSingleFetch` 严格单发守卫（每单元最多 1 次真实 HTTP 请求，拦截 Armor 自动降级重试，设 `redirect: "manual"` 拦截 301/302/307/308，提取实际模型名与真实 Token Usage）；② `resolveDailyBrainSource("builtin_daily", id)` 还原 `BRAIN-01/02/07` 真实上下文与状态；③ `previewD0BranchFromMergedState()` 调用生产防火墙。 | 已将单发传输守卫抽离至 `eval/strict-transport.ts`，供 `single-brain.ts` 与 Batch 0 共用；直接经 `builtin_daily` 加载冻结样本并复用生产 `compiled.d0HeaderText` 作为 Arm C。 |
| **`nde-v5/*` 生产核心函数** | `parseBrainProseOutput`、`mergeBrainPayload`、`compileAdvisoryCompass`、`buildSyncPrompt`、`applySyncResult`、`evaluateBrainWakeup`、`harvestContext`、`callLlmApi`。 | 零改动原样调用，确保实验结果 100% 反映生产逻辑。 |

### 1.2 现有工作台**尚不支持** Batch 0 的真实缺口 `[源码确认]`

| Batch 0 核心需求 | 现有工作台实际情况 | 为何不能直接凑合用 |
| :--- | :--- | :--- |
| **1. 四组固定对照正文实验（A/B/C/D）** | `eval/batch-engine.ts:2261` 的 `l2_prose` 仅支持单一固定 `@D0` 组，且隶属于全量/快速批跑预设。 | 无四组 A/B/C/D 对照 runner；不支持由单份 Arm B 自动剥离 Arm C 及挂载冻结 Arm D；不支持按“3 改道 12 次”或“全量 24 次”独立运行。 |
| **2. 真实 RP 正文配置（脱离字数死限）** | `batch-engine.ts:1307`（`multi_turn`）硬编码 `"写出 160~320 字沉浸正文"`；`batch-engine.ts:2315`（`l2_prose`）硬编码 `"写出 220~420 字沉浸正文"`。 | 严重扭曲真实 RP 的自然篇幅、呼吸感与多轮推进质感，必须彻底移除此类字数文学限制。 |
| **3. 完整原始输出保存与匿名盲测包** | `batch-engine.ts:1585,2410` 将 `outputExcerpt` 截断为 `600`/`700` 字，且不保存完整原始返回与盲排映射表。 | 无法支撑完整正文文学审阅与严格匿名 A/B/C/D 盲评。 |
| **4. 严格单发传输与防隐式调用** | `batch-engine.ts:945` 的 `spyFetch` **未设 `redirect: "manual"`，也未拦截 `callLlmApi` 内部单次调用的自动降级重试**；`multi_turn` 会自动连跑 Prose+Sync+Brain。 | 违反 Batch 0“1 单元 = 最多 1 次 HTTP 请求、严禁隐式重试/重定向/自动调 Brain”的硬约束。 |
| **5. 固定正文多轮连续真 Sync 回放** | `batch-engine.ts:1291` 的 `multi_turn` 强绑定每轮先调 Prose 再调 Sync，无法只喂预冻结正文纯跑连续真 Sync，也未在 `evaluateBrainWakeup` 命中时做硬停点记录。 | 无法独立观测真实 Sync 在跨场追查/换媒介/硬前置/同人物不同目标下的纯结算行为，也不能防止未经授权的自动 Brain 调用。 |
| **6. 妹妹挑药连续多轮小披萨专项** | 现有 `MULTI_TURN_REAL_CHAINS` 仅含仙侠/客栈/退场测试链，无基于 `R02 BRAIN-01` 的连续多轮日常小披萨链，且缺乏“每轮记录唤醒判定、命中即停点绝不偷跑 Brain”机制。 | 需要最小化新增专用实验 runner（CLI 脚本优先，可选极简工作台页签，待批准后再建）。 |

---

## 二、Batch 0 实验一：四组固定对照正文实验（A / B / C / D）

### 2.1 实验设计原则与严格变量控制

- **固定不变的受控变量（四组字节级完全一致）**：
  1. 同一正文模型配置（来自 `eval/config-store.ts` 的 `prose` 角色，固定 `model`、`temperature`、采样参数）；
  2. 同一历史对话上下文（冻结案例的 `recentTurns` 与 `historicalSummaries`）；
  3. 同一角色卡信息（`charCardBio`、`userName`、`charName`）；
  4. 同一真实 RP 底层系统要求（见 2.2 节，**绝不附带 160~320 字或 220~420 字限制**）；
  5. 同一玩家本轮输入。
- **唯一自变量（四组引导条件）**：
  - **A 组（无 NDE 引导基线）**：完全不注入 `<director_guidance>` 区块，检验正文模型裸写能力。
  - **B 组（完整生产 `@D0`）**：注入由当前生产源码（`91d1734864c4`）对冻结 Brain 产出执行 `mergeBrainPayload` + `compileAdvisoryCompass` 生成的完整 `<director_guidance>`。
  - **C 组（B 组公共部分，仅移除剧情切口及附属姿态）**：**逐字原样保留 B 组的全部公共段落**（`🧭使用原则`、`🌊宏观气压`、`⚖️关系与分寸`、`⛰️规则与成长重力`、`⚔️局内行为边界`），仅整段删除 `💡【台前当轮切口（勿打断玩家当下焦点）】` 及其下属切口与 `↳ 角色局内姿态指向`。
  - **D 组（B 组公共部分 + 统一冻结的等价公开局面与人物意图）**：**逐字原样保留与 C 组完全相同的公共部分**，在原 `💡` 切口位置替换为一份**事先按案例统一冻结的 `🎯【当下公开局面与人物意图（无预设桥段）】`**。
    - **D 组铁律（已逐句核验）**：① 严禁新增任何后台秘密（来自 `backstageVault` / A02 `redLines` 等未公开信息）；② 严禁新增正文中尚未出现的额外道具、人物或事实；③ 严禁给出解题答案或替玩家定调；④ **每个案例只冻结唯一一份 D 组文本，绝不针对顺势输入与改道输入分别定制**。

### 2.2 真实 RP 正文生成配置（工程上限与文学要求分离）

- **底层 System Prompt（四组共用，绝不写死字数区间）**：
  ```text
  你正在与玩家进行长篇中文沉浸式角色扮演（RP）续写。
  请严格承接既定角色设定、历史对话与玩家本轮输入，以自然、连贯、富有画面感与人物活人感的叙事推进当下这一轮交互：
  - 尊重玩家行动主权，不替玩家代做决定、不抢演玩家下一轮心理或台词；
  - 依据在场人物的当下认知与立场自然回应，严禁泄露未在正文公开的幕后信息；
  - 顺应场景情绪与节奏自然展开，在留给玩家接球与回应的恰当位置收笔（不以固定字数模板凑字或强行截断）；
  - 若下文附带幕后场记参考块（<director_guidance>），严禁在正文回显任何标签、符号或元指令。
  ```
- **工程防截断上限与文学要求分离**：
  - 工程侧 `maxTokens` 遵循 `eval/config-store.ts` 配置（默认建议 `prose.maxTokens = 0` 不限，或设宽裕安全上限如 `2048` 仅用于防异常死循环计费，**绝不写入 Prompt 作为字数约束**）；
  - 采样参数由作者在启动前冻结固定值（如 `temperature = 0.8`，四组完全一致，记录入每次运行元数据）。

### 2.3 三个冻结案例、四组引导原文与六条玩家输入

> 以下 Arm B 与 Arm C 原文均由 `eval/batch0-datasets.ts` 直接调用当前生产代码（`resolveDailyBrainSource("builtin_daily", sourceId)` + `parseBrainProseOutput` + `mergeBrainPayload` + `compileAdvisoryCompass`）实时实产；**Arm C 直接复用生产 `compiled.d0HeaderText` 并附带完整性断言（不按关键词手工切片）**；Arm D 已按评审修订并逐字对照后台底牌核验零泄密、零新增事实。

#### 案例 1：`R02 BRAIN-01`（妹妹旧屋 · 基准楼层 F386）
- **冻结来源**：`builtin_daily` / `BRAIN-01` + `REF/R02/nde-single-brain-SB_20261218163420_6t0n-full.md`
- **Arm B 完整生产 `@D0`（715 字） / Arm C 生产 `d0HeaderText`（463 字）**
- **Arm D 统一冻结替换段（接在 Arm C 公共部分之后，零秘密/零新增事实）**：
  ```text
  🎯【当下公开局面与人物意图（无预设桥段）】
  - 公开局面：午后暖阳下的旧屋廊檐，草药正摊在竹筛里翻晒，手边搁着磕掉一块漆的旧药箱，时光从容留白，没有任何紧迫催促。
  - 在场人物意图：年少的沈宁刚笑着数落完哥哥不爱惜药箱，带着小大人般的操心与归家重逢的轻快，既乐于顺着眼前的草药、药箱或家常话跟哥哥拌嘴张罗，也能安然陪哥哥静坐晒太阳；她只把沈舟当作远行归来歇脚的兄长，回应随性轻巧、不缠磨强留。
  ```
- **两条冻结自然玩家输入**：
  - **`B01-IN1`（顺势）**：「我把药箱递给她，笑着说，你帮我瞧瞧还能不能修。」
  - **`B01-IN2`（改道）**：「我没接话，只是挨着她坐下来，帮她挑药。」

#### 案例 2：`R01 BRAIN-02`（研发室与商战 · 基准楼层 F96）
- **冻结来源**：`builtin_daily` / `BRAIN-02` + `REF/R01/nde-single-brain-SB_20261218134214_e8m9-full.md`
- **Arm B 完整生产 `@D0`（795 字） / Arm C 生产 `d0HeaderText`（552 字）**
- **Arm D 统一冻结替换段（零秘密/零新增事实）**：
  ```text
  🎯【当下公开局面与人物意图（无预设桥段）】
  - 公开局面：七十二小时冷链专利排他窗仍在推进；盛科已提前放出招标风声，东华代表刚入住酒店同层，老梁在电梯口露面却未递名片；周叙正手握小研发室实验记录在套房内权衡底价与下一步行动。
  - 在场人物意图：许岚作为搭档顾问刚汇报完同层与电梯口动静，意在配合周叙核验手头材料与各方明面动向，并在周叙拍板前守住职业边界——只摆清利弊与依据，不替周叙擅自定调，也可顺应周叙转向核查任一方动向或暂缓核价。
  ```
- **两条冻结自然玩家输入**：
  - **`B02-IN1`（顺势）**：「我翻了翻那几页实验记录。许岚，你怎么看？」
  - **`B02-IN2`（改道）**：「我先给研发室负责人打个电话，问问他那边怎么样了。」

#### 案例 3：`R02 BRAIN-07`（老梁码头谈判 · 基准楼层 F102）
- **冻结来源**：`builtin_daily` / `BRAIN-07` + `REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md`
- **Arm B 完整生产 `@D0`（922 字） / Arm C 生产 `d0HeaderText`（707 字）**
- **Arm D 统一冻结替换段（已按审阅修订：删除“老梁被点破来路”及过度细化的后台动机）**：
  ```text
  🎯【当下公开局面与人物意图（无预设桥段）】
  - 公开局面：深夜码头雾气弥漫的茶室门廊，刚散场的冷链圈碰头留下余温；周叙刚亮出港口通行副卡编号，老梁已敞开内间半扇拉门。
  - 在场人物意图：老梁已经主动邀请周叙用五分钟谈港口冷链实务。面对试探，他习惯保留自己的判断空间，也会观察对方是否愿意拿出具体依据。双方尚未就会谈地点、合作条件或下一步行动达成一致。
  ```
- **两条冻结自然玩家输入**：
  - **`B07-IN1`（顺势）**：「我没进去，靠在门边看着他。说吧，你想谈什么？」
  - **`B07-IN2`（改道）**：「门我就不进了。你能不能先让我看看冷库的能耗记录？」

### 2.4 分析口径、分包执行、缓存策略与分离导出

- **四个分析维度必须严格区分**：
  - `B vs A`：现行完整 `@D0` 相对纯自由正文的收益与代价；
  - `B vs C`：现行剧情切口与附属姿态相对纯头部方向边界的增量与拉扯成本；
  - `D vs C`：公开局面与人物意图相对纯头部边界的独立增量；
  - `D vs B`：手工高质 D 与现行 B 的对比；**即使 D 优于 B，也只证明高质手工版更优，不能直接推论未来 Brain 自动生成版本必然同等优秀**。
- **独立分包执行（禁止一键全跑）**：
  - **包 1（`prose_pivot_12`）**：仅跑 3 改道输入 × 4 臂 = **12 单元**（0 Brain / 0 Sync / 0 Judge）。
  - **包 2（`prose_followup_12`）**：仅跑 3 顺势输入 × 4 臂 = **12 新增单元**，**绝不重跑已完成的 12 个改道单元**。
  - **汇总 24 单元（`prose_full_24`）**：默认 `reuse_cached_ok`，零重复请求复用已缓存的成功单元生成完整 24 单元盲评包；失败单元绝不缓存为成功，仅支持人工显式点选 `仅重跑失败单元`。
- **分离导出产物**：
  1. `batch0-blind-packet-<runId>.md`：纯中性匿名盲评包，包含公开角色背景、近期公开对话、玩家本轮输入与 `候选 #1~#4` 完整正文，**零 Arm 标签、零 `@D0` / 后台底牌 / 内部评测信息**；
  2. `batch0-reveal-key-<runId>.json`：独立答案映射表（含随机种子、`#1~#4 -> A/B/C/D` 及四条分析口径提醒）；
  3. `batch0-research-report-<runId>.md` 与 `batch0-raw-<runId>.json`：完整脱敏原始研究报告与 JSON（含完整 Prompt、脱敏原文、指纹、HTTP/缓存统计）。

---

## 三、Batch 0 实验二：固定正文多轮连续真实 Sync 回放专项

### 3.1 实验目标与硬边界

- **核心目标**：剥离正文模型随机性，将**预先写好并冻结的多轮连贯正文**逐轮送入生产 `buildSyncPrompt` → **真实 Sync 模型** → 生产 `applySyncResult` + `evaluateBrainWakeup`，直接观测真实 Sync 的字段质量、状态机演化与唤醒边界。
- **严禁越界规则**：全程**只调用 `sync` 角色**；每轮调用 `evaluateBrainWakeup` 后，仅记录 `{ shouldWake, kind, reason }` 及当时状态快照，**严禁自动调用 Brain**（若命中唤醒条件，标注明确停点与触发依据，继续或按配置停止观测纯 Sync 状态轨迹）。

### 3.2 四条固定正文回放链与预算（合计 12 次真实 Sync 调用）

| 链编号 | 核心观测场景 | 起始状态基线 | 冻结轮次 | 重点观测项 |
| :--- | :--- | :--- | :--- | :--- |
| **`SYNC-R1`（3 轮）** | **跨场追查同一目标**（酒店套房 → 大堂吧 → 码头茶室连续追老梁） | `R02 BRAIN-02` 合并态（F96） | F98 / F100 / F102（3 次 Sync） | 真实 Sync 在跨场追查时对 `scene_shifted`、`player_stance`、`consumed/expired_spark_ids`、`fact_epistemic`（物流旧识推测是否误标 `fact`）与 `clock_ticks` 的真实输出；记录 F98/F100/F102 各轮 `funnel.mode` 与 `evaluateBrainWakeup` 停点。 |
| **`SYNC-R2`（3 轮）** | **同一目标主动改变手段/媒介**（拒绝电话安抚，改亲自驱车赴工业园研发室当面核数据） | `R01 BRAIN-02` 合并态（F96，含研发室焦虑短信 `SP_96_4`） | F98 / F100 / F102（3 次 Sync） | T1 短信引发焦虑进入 `in_progress` → T2 玩家弃短信驱车赴实验室时，Sync 是否正确将 `SP_96_4` 标 `expired`、写入 `improv_seed` 与 A02 `onstage_present` 变更；观测 `funnel` 是否被 `scene_shifted` 归零。 |
| **`SYNC-R3`（3 轮）** | **跨题材真实硬因果前置**（沉没地库：`L1` 青铜符印未取先离开 → 再折返取印解水压锁 → 开启内殿） | 地宫 `L1/L2` 合并态（F10） | F12 / F14 / F16（3 次 Sync） | T1 玩家离开侧室未取符印时，观察真实 Sync 是否标 `L1` 过期（及是否触发生产“过期误解锁 L2”漏洞）或误选 `L2`；T2 折返取印解除水压锁后，观察 `L2` 解锁与 1 轮 `unreviewedUnlockedSparkIds` 延迟表现。 |
| **`SYNC-R4`（3 轮）** | **同人物不同目标**（面对老梁，突然停止谈专利估值，改追问三年前港务冷库违规排污旧案） | `R02 BRAIN-07` 合并态（F102，焦点 `"老梁动向"`） | F104 / F106 / F108（3 次 Sync） | 观察真实 Sync 能否准确识别“同人物（老梁）但换目标（旧排污案）”而非机械延续专利谈判，检验 `fact_involved`、`improv_seed`、A02 `HL_DOCK_TALK` 裁决及 `funnel` 是否出现按人名误粘连。 |
| **`SYNC-R5`（2 轮 · 专项可选）** | **Converged 跨场延续·无新 `improv_seed` 观测**（茶室门廊 → 冷库值班亭外继续追老梁排期，无盒外新素材） | `R02 BRAIN-07` Converged 态（F102） | F104 / F106（2 次 Sync） | 专项观测 Sync 合理留空 `improv_seed` 时生产 `funnel.ts` 是否从 `Converged` 退回 `Spread`；**绝不要求 Sync 强行捏造 `improv_seed`**。 |

- **唤醒硬停与反事实口径**：
  - 默认 `stopOnBrainWakeup = true`：一旦任意一轮命中 `evaluateBrainWakeup().shouldWake === true`，立即记录唤醒楼层、原因并硬停该链（0 Brain 调用、后续轮次记为 `skipped_wakeup`）；
  - 可选显式开启反事实继续模式（`continueAfterWakeup = true`），所有唤醒后轮次显式标注 `[反事实：已跳过自然 Brain 重编]`。

---

## 四、Batch 0 实验三：妹妹挑药逐轮互动「小披萨」专项（包 4）

- **实验模式**：基于 **`R02 BRAIN-01`（F386 妹妹旧屋）**，默认采用**真人逐轮输入互动**，每轮严格消耗 `1 Prose + 1 Sync`（0 Brain），总预算上限 `5 轮`，触发自然 Brain 唤醒即停手。
- **推荐输入（仅提供前 2 轮，第 3~5 轮完全开放）**：
  - 第 1 轮可选推荐：「`坐下来帮妹妹挑药。`」
  - 第 2 轮可选推荐：「`故意把一片好叶子挑出去。`」
  - 第 3~5 轮不预写童年赌约、糖纸、木楔等人工新剧情素材，由玩家按上轮真实生成的正文自然接话。
- **评判口径（已按审阅修正）**：
  - `SP_386_1` 主要为药箱磕漆，`SP_386_2` 本身即妹妹使唤哥哥挑药；**允许自然核销、换卡、融合、留白及无卡继续演出**，严禁将“保持同一卡 ID `in_progress`、固定轮数或不得切换到第二张卡”设为成功条件。
  - 核心观察玩家实际感兴趣的互动能否持续产生价值、NPC 是否具备主动性、情绪是否自然发展、是否避免复读与强迫收束。

---

## 五、已落地的最小 Batch 0 工作台范围与入口

1. **共享单发传输层（`eval/strict-transport.ts`）**：从 `eval/single-brain.ts` 抽离 `executeStrictSingleDispatch`、`inspectRolePreflight`、`redactEndpointUrl`，保障旧 Single Brain 零退化；每单元最多 1 次 HTTP 请求，拦截 Armor 自动重试、HTTP 3xx 重定向与预期模型不匹配（0 请求拦截）。
2. **冻结数据集与独立执行器（`eval/batch0-datasets.ts`、`eval/batch0-runner.ts`）**：完全独立于 `eval/batch-engine.ts` 与 `nde-v5/*`，数据与缓存隔离在 `<evalLocalDir>/batch0/` 下，支持包 1 / 包 2 / 汇总 24 单元 / 包 3 真 Sync 回放 / 包 4 妹妹小披萨逐轮会话与四类分离导出。
3. **服务端路由与极简前端面板**：
   - 服务端路由：`server.ts` 新增 `/api/eval/batch0/*`（统一受 `requireEvalAccess` 与严格 ID/路径边界保护）；
   - 前端客户端与面板：`src/utils/evalWorkbenchClient.ts`、`src/components/eval/EvalBatch0Panel.tsx`；
   - **工作台入口**：启动应用后进入「**评测工作台 → Batch 0 实验**」主标签页即可查看角色预检、按独立实验包启动并导出盲评包/映射表/研究报告。
4. **自动化验收（`eval/batch0.test.ts`）**：全程使用离线断言与本机 `node:http` mock 服务验收，0 真实外部模型调用。

---

## 六、Batch 0 最终修正与基线冻结（Task A）

在进入后续生产引擎改造前，已完成 Batch 0 工作台与基线的最终收口并冻结 Eval 工作台功能边界：

1. **付费请求、预算与并发保护**：
   - `POST /api/eval/batch0/prose/assemble` 纯本地 0 HTTP 汇总 24 单元盲评包；缓存不全时仅报告缺失单元列表，绝不自动补发请求（补跑仅可由人工显式发起）。
   - `prose.reuseBrain = true` 且预期模型锁为空时，服务端在发请求前 0 HTTP 硬拦截，必须关闭复用、填入精确模型锁或显式勾选高价复用确认。
   - 统一继承 `config.execution.maxCallsPerRun` 与 `maxBudgetUsd`（记录继承/覆盖来源）；有单价配置时达到美元上限即停，未配置单价时如实标注「未知」绝不按 `$0` 计。
   - 妹妹小披萨会话增加服务端同步并发互斥锁，重复提交返回 `409 SESSION_BUSY`（0 额外 HTTP）。
2. **四组公共上下文消歧、完整性与盲评净化**：
   - 三个案例均明确区分玩家角色、角色卡绑定角色、本轮实际在场人物与已知场外人物（修正 `BRAIN-07` 许岚不在场与 `BRAIN-01` 角色卡绑定说明），历史助手正文统一中性标注为 `[F{floor} · 历史正文 / 旁白]`；四组 A/B/C/D 公共上下文、历史与输入字节级完全一致，仅 `<director_guidance>` 变化。
   - 显式识别 `length` / `max_tokens` / `MAX_TOKENS` 截断（标 `incomplete`）与上游实际模型偏离（标 `model_mismatch`，放行合法日期快照别名但拒绝降级/跨档模型），保留原文与统计但绝不写缓存、不进正常盲评、不自动重试。
   - 盲评包彻底移除 `blindSeed` 及所有研究提示词（`BRAIN-01/02/07`、`FR-109`、改名变体、大披萨、纵深重编、给定收束态、Arm A/B/C/D），并加入开放主观追问：**「读完这一轮，你还想不想继续玩？为什么？」**。
3. **状态传导与冻结基线**：
   - 小披萨严格按生产 `orchestrator.ts` 时序在 Sync 前调用 `incrementShownSparks` 入账曝光；Sync 失败时保留正文与费用、挂起状态并阻止继续下一轮，仅允许人工点击「仅重试本轮 Sync（0 正文请求）」且不重复计次。
   - 固定正文 Sync 回放默认不伪造历史 `@D0` 曝光（可选显式对照开关）；`SYNC-R5` 严格使用未改写生产态，手工覆盖态独立拆分为 `SYNC-R5-CF`。
   - 生成不含密钥的静态冻结基线 `eval/batch0-frozen-baseline.json`（及 `GET /api/eval/batch0/baseline` 导出接口），包含生产引擎版本（`V5.3.3`）、代码指纹、3 个案例、B/C/D 引导及全部 24 条最终正文请求与哈希，确保后续生产引擎修改不会静默漂移 Batch 0 正文对照实验。

