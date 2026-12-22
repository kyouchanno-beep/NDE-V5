# Build B 交付报告：本地酒馆 `.jsonl` 存档导入与世界绘卷溯源核对

> **状态**：已完成收尾轮（基线 `7474698` 之后，前序 B 提交 `0cd02e6`）并在独立工坊（`?mode=curator`）完成离线单元测试与真实浏览器实测；未接入生产引擎、未发起模型请求、未改动 `nde-v5/`、`eval/`、`scripts/`、`DOC/BUILD/`、`AGENTS.md` 及冻结产包。  
> **证据分级说明**：本文严格区分【源码确认】、【离线单元测试复现】、【浏览器端到端验证】与【待顾问用真实原档复核】，不将合成样例验证结果包装为真实长篇原档结论。

---

## 收尾轮更新（基线 `7474698` 后）：单遍父作用域优先解析、旧档混排与 `<content>` 兼容收口

### 一、玩家能直接感受到的变化

1. **旧档和各类第三方预设里的未识别自定义包裹不再把内稿漏进公开正文，也不再误伤相邻公开原话**：
   - 当同一楼层混排了未识别自定义包裹与公开原话（例如 `<recall>内稿甲</recall>我来还书。`、`<draft>内稿乙</draft>店主收下书。`、`<ooc>内稿丙</ooc>还有一本呢？`，或任意未见过的自定义外壳如 `<zeta_scratch_99>内部草稿</zeta_scratch_99>公开原话`）时，包裹内部整段内容会被按父作用域不透明隔离，外侧公开原话原样保留。
   - 当未识别自定义包裹内部嵌套了 `<game>`、`<summary>` 或 `<content>`（例如 `<draft><game>内稿丁</game><summary>内部摘要戊</summary></draft><game>店主把灯留着。</game>`）时，**父作用域优先于子标签**：整个 `<draft>...</draft>` 内的伪 `<game>` 与伪 `<summary>` 彻底不进入正文、摘要、人物、检索、原楼侧栏与 Track A 审计提示，仅外层真正的 `<game>店主把灯留着。</game>` 公开。
2. **仅用 `<content>...</content>` 等引擎既定正文协议容器包裹的楼层不再被整楼误判丢正文**：
   - 对齐 `nde-v5/harvester.ts` 已定义的 `PROTECTED_PROSE_TAG_SET`（如 `<content>`、`<story>`、`<narrative>`、`<dialogue>` 等），独立 `<content>店主把借条还给我。</content>` 现在可稳定恢复正文「店主把借条还给我。」；同时，这类正文容器内部若仍夹带内部块或未识别自定义外壳，也会在递归公开作用域中继续隔离，绝不放行。
3. **未闭合内部块/未知外壳不再无声漏内稿，也不抹杀其前已确认的公开正文**：
   - 当已确认正文之后出现未闭合内部块或未识别自定义外壳时，保留前面已确认的公开正文，对未闭合尾部 fail-closed 截断并在时间线/原楼诊断中明确提示缺口；若全楼仅含未识别自定义外壳，继续保守记为 `unrecognized_wrapper` 缺口而非冒充正文。

### 二、对上一轮报告的明确修正

- **恢复 `curator/tavern-jsonl.test.ts` 中 `<recall>` 与 `<ooc>` 并列覆盖**：上一轮曾将 F3 夹具中的 `<recall>` 替换为 `<ooc>`，导致旧档混排 `<recall>...</recall>` 回归缺口未被拦截。本轮已在 `buildSyntheticTavernJsonl` 中**同时保留 F3 `<recall>USER_RECALL_NOISE_MARKER</recall>` 与 F8 `<ooc>USER_OOC_NOISE_MARKER</ooc>`**，并在不带 NDE 与带 NDE 两条导入路径上共同验证内稿零泄漏、外侧真话完整保留。
- **补充 `ENGINE_PROTECTED_PROSE_TAGS` 只读对齐**：上一轮在无 `<game>` 时仅允许标准 HTML 排版标签，导致 `<content>...</content>` 被 `detectSoleUnrecognizedWrapper` 误杀。本轮已只读对齐 `nde-v5/harvester.ts` 的 `PROTECTED_PROSE_TAG_SET`（剔除 `game`/`wave_summary` 后作为公开正文容器），不增自定义词表。

### 三、改动文件清单（【源码确认】）

仅改动 `curator/`、`src/components/curator/` 与本报告：
- `curator/isolation.ts`：用统一单遍自顶向下、父作用域优先的递归作用域解析器（`parsePublicScope`）取代旧两阶段标签剥离；统一处理公开域注释 `<!-- ... -->`、协议内部块（只读复用 `DEFAULT_STRIP_TAGS` 扣除摘要）、公开域 `<summary>`/`<wave_summary>`、主作用域 `<game>`、引擎既定正文容器（只读对齐 `PROTECTED_PROSE_TAG_SET`）、W3C 标准 HTML 排版标签，以及**所有未识别自定义 ASCII XML 外壳一律按不透明非公开作用域处理**（同标签嵌套深度、未闭合 fail-closed 至文末、保留前段已确认正文并如实标明缺口）。
- `curator/tavern-jsonl.ts`：同步更新模块头部注释中关于单遍作用域隔离的说明。
- `src/components/curator/FloorContextInspector.tsx`：将原楼侧栏的剥离来源提示更新为「已按作用域规则隔离本楼内部块、未识别自定义外壳或隐藏注释。」。
- `curator/tavern-jsonl.test.ts`：在原有夹具中恢复 F3 `<recall>` 并保留 F8 `<ooc>` 并列校验；新增 `B.md` 精确 8 行样稿（带/不带 NDE 元数据、全 10 处出口审计、二次清洗幂等、正反向检索与 F3 时点回退）测试；新增未见过自定义外壳名、`<content>`/`<dialogue>`、HTML 排版与中文 `<旧书铺>`、`<audit>` 内引述 `<!--`、未闭合块截断与缺口诚实提示、单未知外壳、仅摘要+未知外壳等对照测试。

### 四、词表禁用原则自查与取舍说明（【源码确认】）

本轮**未新增任何自定义标签别名词表、根词正则或剧情关键词规则**，也未照搬 `nde-v5/harvester.ts` 的根词/类名启发式。当前仅保留三类既定固定协议集合：
1. 只读复用 `nde-v5/harvester.ts` 已定义的 `DEFAULT_STRIP_TAGS`（拆分 `summary`/`wave_summary` 为摘要协议）与 `PROTECTED_PROSE_TAG_SET`（拆分 `game` 为主作用域，其余如 `content`/`story`/`dialogue` 为公开正文容器）；
2. W3C 标准 HTML 排版标签集（`STANDARD_HTML_FORMATTING_TAGS`）；
3. SillyTavern 单聊文件头固定占位 `"unused"`（仅限第 1 行文件头字段）。

**明确取舍（保护什么 vs 边界歧义时可能丢失什么）**：
- **保护什么**：任何预设/插件引入的未知 ASCII 自定义标签外壳（无论是否闭合，无论内部是否套了 `<game>`、`<summary>` 或 `<content>`），都会在父作用域层面被整体隔离，绝不漏入时间线、人物、搜索、原楼侧栏或 Track A 审计提示；外壳外的公开原话与未闭合前的已确认正文均可完整保留。
- **歧义时可能丢失什么**：
  1. 若普通纯文本正文中出现**未闭合的英文尖括号字面量**（例如 `输入 <username> 后确认` 且后文没有 `</username>`），解析器会按未识别自定义外壳 fail-closed 截断其后文本，同时保留前段已确认正文并在诊断中诚实标出缺口（中文书名/尖括号如 `<旧书铺>` 不受影响，完整保留）。
  2. 若某个第三方预设使用不在 `nde-v5/harvester.ts` `PROTECTED_PROSE_TAG_SET` 且非 W3C HTML 的生僻自定义标签（例如 `<my_rp_text>...</my_rp_text>`）包裹整楼正文，系统会优先保边界、保守隔离并报告 `unrecognized_wrapper` 缺口，而不会猜词放行。

### 五、验证结果（按证据来源严格分级）

1. **【离线单元测试复现】**：
   - `curator/tavern-jsonl.test.ts` 专项测试：`node_modules/.bin/tsx --test --test-concurrency=1 curator/tavern-jsonl.test.ts` → **8 / 8 通过**（含 F3 `<recall>` + F8 `<ooc>` 并列对照、`B.md` 精确 8 行样稿带/不带 NDE 元数据 10 处出口零泄漏对照、未见过自定义外壳与诚实缺口对照、二次清洗幂等）。
   - Curator 全套测试：`node_modules/.bin/tsx --test --test-concurrency=1 curator/*.test.ts` → **32 / 32 通过（fail 0, skipped 0）**。
   - 共用串行全仓回归：
     ```sh
     node_modules/.bin/tsx --test --test-concurrency=1 nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts scripts/brain-playtest/*.test.ts
     ```
     结果：**424 / 433 通过，9 失败**（较 `7474698` 基线 422 / 431 新增 2 项 B 用例全过，**0 项新增回归**；9 项失败全为既有 D 线基线问题：`nde-v5/v54-phase3-replay.test.ts:284`、`eval/phase2-experiments.test.ts:132,630,750`、`eval/r03-research.test.ts:346`、`eval/r04-exp1-study.test.ts:80,121`、`eval/r04-exp2-regression.test.ts:356`、`eval/single-brain.test.ts:1664`，按分工未改动）。
   - 类型检查与构建：`npm run lint`（`tsc --noEmit`）通过；`npm run build`（Vite）通过。
   - 冻结产包 SHA-256 核对未变更：
     - `NDE-V5.3.3.json`: `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`
     - `NDE-V5.4.0-playtest1.json`: `b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`

2. **【浏览器端到端验证】**（`http://localhost:3000/?mode=curator`，Headless Chromium `playwright-cli`，桌面 `1440x900`）：
   - 导入 `B.md` 精确 8 行样稿：F00–F06 全部公开正文完整恢复（含 F03 `<content>`「店主把借条还给我。」、F05 正文「另一本还在柜台上。」与独立摘要「核对书目」、F06「店主把灯留着。」），`周亭`/`店主` 正确恢复；DOM、人物页、检索、F05 原楼侧栏与展开后的 Track A Prompt 中 `内稿甲`/`内稿乙`/`内稿丙`/`内稿丁`/`内部摘要戊`/`unused` 全部零泄漏；回退至 F03 后未来楼层彻底隐藏。
   - 切换导入含 NDE 元数据与未见过自定义外壳（`<qx_only>`、`<zeta_scratch>`、`<qx_unclosed>`）及长楼尾句的合成 `.jsonl`：上一档状态完全清零；顶部诊断准确显示正文楼数、仅摘要楼数、未选旧 Swipe 隔离数、剥离内部块数与 2 处缺口提示；检索长楼尾句 `青铜风铃尾句` 准确返回「原楼可见正文命中（1 楼 · 仅作原文定位，非自动证实事实）」并一键跳转高亮原楼，旧 Swipe/内部块/幕后暗库均不可搜；回退时点与下拉切回内置存档均正常清零。
   - 全程浏览器控制台 Errors: `0`、Warnings: `0`，截图核对布局、对比度与中文排版无遮挡或异常。

3. **【待顾问用真实原档复核】**：
   - 仓库内无私有真实酒馆历史存档，以下场景仍需顾问用真实原档最终确认：（1）包含多种老预设/插件标签混排的真实酒馆原档，在导入后是否既不漏内稿也未出现大面积正文被未知外壳误隔离；（2）长篇真实存档中若正文含英文尖括号字面量，其 fail-closed 缺口提示是否符合预期；（3）真实带 NDE 元数据长档的全楼检索、跨档切换与长时渲染表现。

---

## 返工轮更新（基线 `5241d47` 后）：守住公开边界、补齐全楼检索、修正 `unused` 占位

### 一、玩家能直接感受到的变化

1. **真实谈心正文不再被内部块里的标签示例误吞，内部示例也不会再冒充正文**：
   - 当某楼层在已闭合的 `<audit>...</audit>` 里提到未闭合标签（例如 `<audit>提到 <draft> </audit><game><content>公开甲，店主已经关了门。</content></game><summary>收工</summary>`）时，正文「公开甲，店主已经关了门。」会完整保留，同时摘要「收工」在时间线与原楼侧栏均独立标明，不再被误判为 `internal_block_only`。
   - 当已闭合的 `<audit>` 里出现示例性的 `<game>内稿乙</game>` 或 `<summary>假摘要</summary>` 时，它们会被按作用域彻底隔离，玩家在时间线、人物页、原楼侧栏、搜索与 Track A 审计提示中都完全看不到 `内稿乙`。
2. **带有 NDE 元数据的长助手楼，正文末尾原话现在也能直接搜到**：
   - 当某一长助手楼已被 NDE `fact_ledger` / `milestone` / `planted_trace` 命中前半句（事实摘要和引文均不含末尾短语）时，在搜索框输入末尾短语，时间线顶部会以独立的 **「原楼可见正文命中（非自动证实事实）」** 区块返回该楼定位、逐楼发言来源、匹配位置与高亮上下文摘录，并支持一键点击「核对原楼上下文」直达原楼高亮位置。
   - 不在默认时间线整楼重复建事件，不把原话冒充已证实事实，也不给同楼每条 NDE 事实重复附命中；回退时点后未来词从结果、计数、摘录与弹窗全部消失；隐藏楼层、未选 swipe、内部块和后台元数据均不能借搜索重现；换档或重导后不会沿用上一档检索/弹窗状态。
3. **SillyTavern 1.20.1 单聊文件头的 `unused` 不再出现在界面中**：
   - 仅按已知酒馆单聊文件头约定忽略 `header.user_name` / `header.character_name` 中的 `unused`，优先从有效非系统消息分别恢复玩家与助手署名（例如 `周亭` / `店主`），无法确认时回退中性称谓（`玩家` / `角色`，且中性称谓不误建为人物档案）。
   - 时间线与原楼侧栏保留逐楼消息署名，并明确提示：**助手消息署名仅标示角色卡/楼层来源，不证明楼内某句台词一定由对应 NPC 说出口**。

### 二、对首轮报告的明确修正

- **修正首轮「一、1」与「五、1」关于标签词表与生产复用路径的表述**：首轮曾在 `curator/isolation.ts` 中新增 `CURATOR_EXTRA_STRIP_TAGS`（42 个标签别名）、`PRESET_NOISE_CONTAINER_RE`（16 个 CSS 类名关键词）与 `CURATOR_PROTECTED_PROSE_TAGS`（15 个正文标签别名），并在未隔离内部块前提前调用 `extractSummaryFromMessage`、丢弃 `preNoiseCheck.text`、把未剥离文本传入 `extractGameProse`。这直接造成了顾问复核出的「同源边界缺陷（吞正文 + 漏内稿）」并违背词表禁用原则。本轮已**全数删除上述三份自定义词表**，改为统一的单次自左向右作用域解析器。
- **修正首轮「三、1」关于检索覆盖范围的表述**：首轮报告称「输入旧约关键词可召回助手楼」，但源码确认在含 NDE 元数据时，`proseCoveredFloors` 会跳过已有 NDE 记录楼层的 `direct_prose_turn`，而 `projectChronicleAtFloor` 原仅检索 `store.events`，导致同楼 NDE 摘要未覆盖的正文后半句搜不到。本轮已通过独立的 `proseSearchHits` 补齐该缺口。

### 三、改动文件清单（源码确认）

仅改动 `curator/`、`src/components/curator/` 与本报告：
- `curator/isolation.ts`：删除 `CURATOR_EXTRA_STRIP_TAGS`、`CURATOR_PROTECTED_PROSE_TAGS`、`PRESET_NOISE_CONTAINER_RE` 与长度差启发式；重写 `extractCleanTurnProse` 为严格作用域感知协议解析器（先剥 `{{//...}}` 与 fail-closed `<!-- -->`，再按嵌套深度不透明剥离内部协议块并提取顶层 `<summary>`/`<wave_summary>`，再在剩余公开区提取 `<game>` 作用域并对其内部递归隔离，无 `<game>` 时对未知自定义单外壳与纯 JSON 负载 fail-closed，最后仅清理 ASCII XML/HTML 标记以保留中文 `<店名>` 括号并保证二次清洗幂等）；在 `confirmedPublicCharacters` 排除 `unused` 与中性回退 `角色`。
- `curator/types.ts`：新增 `ChronicleProseSearchHit` 类型。
- `curator/chronicle.ts`：`ingestChronicleBaseline` 为所有基线楼层事件统一保留 `turnRole`/`isOpening`/`speakerName`/`swipeCount`；`projectChronicleAtFloor` 新增 `proseSearchHits`（严格 `<= clampedFloor`、仅 `chat_prose`、受认知视角/收藏/隐藏楼层约束、返回完整上下文摘录与偏移）。
- `curator/tavern-jsonl.ts`：新增 `cleanTavernHeaderName` 严格按协议忽略文件头 `unused`，优先从有效消息分角色恢复玩家/助手署名，无有效署名时用中性称谓；加强 `analyzeTurnAttributionStructure` 明确提示助手署名不证明台词归属特定 NPC。
- `src/components/curator/WorldChroniclePane.tsx`：检索激活时独立渲染「原楼可见正文命中（非自动证实事实）」区块（支持高亮与一键跳原楼）、同步「岁月长河」计数与空态、隐藏楼层同步拦截 `visibleTurnsUpToView`、展示逐楼署名与正文楼独立摘要。
- `src/components/curator/FloorContextInspector.tsx`：当 `chat_prose` 楼层同时附带独立提取的 `<summary>` 时，在清理后正文下方独立展示「本楼独立提取的摘要（非正文原句）」。
- `src/components/curator/CuratorStudio.tsx`：新增 `importRevision` 随每次导入递增，结合 `activeScenario.scenarioId` 作为面板 `key`，确保换档及重导同档均彻底重置检索与侧栏状态。
- `curator/tavern-jsonl.test.ts`：将首轮 F3 夹具中的非协议 `<recall>` 改为协议内 `<ooc>`；新增返工 3 组完整测试（`B.md` 精确 5 行复现、`unused` 文件头与 5 项边界对照、同聊带/不带 NDE 元数据的全楼尾部检索对照）。

### 四、词表禁用原则自查与保留协议标记清单（源码确认）

本轮**未新增任何自然语言词表、预设别名表或 CSS 类名关键词表**，并已删除首轮引入的全部 3 份自定义词表。当前解析路径仅保留以下外部协议/标准格式固定标记：

| 位置 | 保留内容 | 不可替代原因与已考虑的无词表方案 | 最小范围 | 误判后果与失配处理 |
| --- | --- | --- | --- | --- |
| `curator/isolation.ts` (`PROTOCOL_INTERNAL_TAGS` / `PROTOCOL_SUMMARY_TAGS` / `PROTOCOL_PROSE_TAG`) | 只读复用 `nde-v5/harvester.ts` 已定义的 `DEFAULT_STRIP_TAGS`（拆分 `summary`/`wave_summary` 为摘要协议标签）与 `game` 正文协议标签 | XML/HTML 标签流中若不识别协议已定义的 `<audit>`/`<think>`/`<game>`/`<summary>` 边界，就无法区分「已闭合内部块内引号示例 `<game>内稿乙</game>`」与「真实 `<game>` 正文」；已取消一切根词/语义/类名启发式 | 仅匹配 ASCII 协议标签名并严格按嵌套作用域生效 | 正例：`<audit>举例<game>内稿乙</game></audit><game>公开乙</game>` 仅留 `公开乙`；反例：自定义未知单外壳 `<mystery_box>...</mystery_box>` 失配时 fail-closed 记为 `unrecognized_wrapper` 缺口而非回退展示原文 |
| `curator/isolation.ts` (`STANDARD_HTML_FORMATTING_TAGS`) | W3C 标准 HTML 排版标签集（`p`/`div`/`span`/`em` 等） | 用于区分普通 HTML 排版包裹（如 `<p>一段正文</p>`）与未知第三方自定义外壳（如 `<custom_internal>...</custom_internal>`） | 仅用于无 `<game>` 时的单外壳 fail-closed 判定 | 若正文含 `<game>` 则直接按 `<game>` 作用域提取；若无 `<game>` 且整段被非标准标签单层包裹则保守留缺口 |
| `curator/tavern-jsonl.ts` (`cleanTavernHeaderName`) | 精确匹配单聊文件头 `user_name` / `character_name` 的 `"unused"`（忽略大小写） | SillyTavern 1.20.1 单聊导出文件头固定协议占位值；无法靠统计或猜词区分真实姓名与该占位 | **仅**作用于第 1 行文件头字段，不推广到消息正文或自然语言 | 正例：文件头 `unused` + 消息 `周亭`/`店主` 恢复为 `周亭`/`店主`；反例：若消息也无 `name`，回退中性称谓 `玩家`/`角色` 且不误建人物档案 |

### 五、修前 vs 修后验证结果

1. **离线单元测试与全仓回归（离线单元测试复现，全部通过）**：
   - 专项测试：`node_modules/.bin/tsx --test curator/tavern-jsonl.test.ts` → **6 / 6 通过**（含 `B.md` 原文 5 行复现：修前 F2 报 `internal_block_only` 丢正文、F3 漏出 `内稿乙`、界面显示 `unused`；修后 F2 保留「公开甲，店主已经关了门。」+ 独立摘要「收工」、F3 仅输出「公开乙，我只在门口等你。」、全部 8 处出口 `内稿乙`/`unused` 零泄漏、二次清洗幂等、5 项对照全通过；同聊带/不带 NDE 元数据对照：修前带 NDE 版搜 `青铜风铃末句标记` 返回 0；修后两版均准确定位 F2，不重复建事件、不把命中附到同楼 2 条 NDE 事实、回退 F1 归 0、隐藏 F2 归 0、未选 swipe/内部块/幕后暗库均不可搜）。
   - 共用全仓回归：
     ```sh
     node_modules/.bin/tsx --test nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts scripts/brain-playtest/*.test.ts
     ```
     结果：**431 / 431 通过（fail 0, skipped 0）**。
   - 类型检查与生产构建：`npm run lint`（`tsc --noEmit`）通过；`npm run build`（Vite）通过。
   - 冻结产包 SHA-256 未变更：
     - `NDE-V5.3.3.json`: `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`
     - `NDE-V5.4.0-playtest1.json`: `b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`

2. **真实浏览器端到端验证（`http://localhost:3000/?mode=curator`，Headless Chromium `playwright-cli`，桌面 `1440x900`）**：
   - **已验证项**：
     1. 导入 `B.md` 精确 5 行 `.jsonl` → 页面正确显示 `周亭` 与 `店主`，DOM 与展开后的「权限与分支审计 → Track A Prompt」均零 `unused`、零 `内稿乙`；F02 同时展示正文「公开甲，店主已经关了门。」与独立摘要「收工」；点击 F02 打开原楼侧栏，正文、独立摘要框及「助手消息署名不证明 NPC 说出某句台词」提示清晰完整；搜索 `内稿乙` 显示空态零命中。
     2. 导入含 NDE 元数据的长楼合成 `.jsonl` → 上一档状态完全清空；隐藏 F02 两条 NDE 事实后搜索 `青铜风铃末句标记` 返回 0 命中（验证隐藏内容不借搜索重现）；展开隐藏项后立即出现 1 条「原楼可见正文命中（非自动证实事实）」卡片（`F02 · 助手楼（署名：陈砚）· S1/2稿 · 同楼另有 NDE 摘录`），点击「核对原楼上下文」直达 F02 侧栏且 `<mark>` 高亮末尾短语、无内部块/旧 swipe 残留；将回放滑块拖回 F1 后命中区块消失、侧栏关闭、「岁月长河」计数归 `0`、DOM 无未来词残留；下拉切换到内置存档后搜索框与侧栏彻底清零。
     3. 全程浏览器控制台 Errors: `0`、Warnings: `0`，截图核对排版、对比度与可读性均正常。
   - **仍待顾问用真实原档复核**：
     - 仓库内无私有真实酒馆长篇存档。以下三点仍需顾问在真实原档上复查：（1）此前 F6 谈心正文被误判为 `internal_block_only` 的真实存档在导入后是否完整恢复正文并无其他未预见的预设标签嵌套；（2）真实长助手楼（含真实 `chat_metadata.nde_v5_story_ecology`）搜索末尾短语、回退时点与跨档切换的实际体验；（3）真实 SillyTavern 1.20.1 `unused` 单聊原档的署名恢复与长篇性能表现。

---

## 首轮基线记录（供历史查证；冲突处以顶部「返工轮更新」为准）

### 一、首轮交付范围（源码确认）

所有代码变更严格限定在 `curator/` 与 `src/components/curator/`，对生产层仅做只读复用（注：返工轮已改为仅只读复用 `nde-v5/harvester.ts` 的 `DEFAULT_STRIP_TAGS` 与 `stripSillyTavernComments`，以及 `nde-v5/state.ts` 的 `clonePlain`、`createDefaultState`）：

1. **本地酒馆单聊 `.jsonl` 只读解析与安全清洗**（`curator/tavern-jsonl.ts`、`curator/isolation.ts`、`curator/types.ts`）
   - 纯浏览器本地内存解析，不上传、不修改原文件、不执行任何 HTML/脚本或卡片正则替换，不向 Brain / Sync / `@D0` 写回任何数据。
   - 兼容 BOM / CRLF、可选首行头信息（`user_name`、`character_name`、`create_date`、`chat_metadata`）以及无头信息 `.jsonl`；误传标准 `NdeEvalSnapshotV1` `.json` 时给出明确分流提示，不影响原有「导入 NDE 快照」入口。
   - 精确保留楼层编号（`F0, F1, F2, ...`）：系统行（`is_system`）与损坏 JSON 行均以空系统占位保留楼层序号，并在导入报告（`TavernImportReport.gaps`）中诚实披露行号、楼层与原因。
   - 仅读取当前选中的 `swipe_id`（或 `mes`），物理丢弃其余未选 `swipes`、`swipe_info`、`variables`（含 MVU 变量）与 `extra.reasoning` / `extra.thinking`；若 `swipe_id` 越界，fail-closed 记为 `swipe_out_of_bounds` 缺口，绝不回退到旧稿。
   - （*已于返工轮修正*）首轮曾引入扩展标签别名表与 CSS 类名容器正则，现已全部移除，改为严格作用域感知的协议标签隔离器；对仅含内部块、纯 JSON 负载、未识别自定义单外壳标签（如 `<mystery_preset_box>...</mystery_preset_box>`）的楼层一律 fail-closed，记为缺口而绝不回退为公开正文。
   - 支持无 NDE 元数据的纯聊天存档（同时纳入 `user` 玩家输入楼与 `assistant` 助手楼进入基线时间线，并在 `<= asOfFloor` 公开正文中实名出现过的非玩家 `speakerName` 纳入公开人物）；若头信息中存在 `chat_metadata.nde_v5_story_ecology` 等 NDE 元数据，则接入既有 Track A 统一防火墙，物理剥离 `backstageVault`、`seeds[].secret_truth`、`hardLedgers[].backstageVerdict` 及未经正文核验的后台判断。

2. **原楼溯源、结构对照与时间锚定归属核对**（`curator/chronicle.ts`、`curator/tavern-jsonl.ts`、`src/components/curator/FloorContextInspector.tsx`、`src/components/curator/WorldChroniclePane.tsx`、`src/components/curator/CuratorStudio.tsx`）
   - 顶部存档栏新增「导入酒馆 JSONL」按钮（与「导入 NDE 快照」并列，支持自由切换已导入存档与内置演示存档，损坏文件通过 `role="alert"` 报错提示）。
   - 时间线每条记录明确标示楼层来源：`开场 · 助手楼`、`玩家输入`、`助手楼`（多稿时标示 `S{n}/{total}稿`）或 `仅历史摘要`；摘要楼永不伪装为正文原句。
   - 新增右侧固定核对栏「原楼溯源与上下文核对」（`FloorContextInspector`）：
     - 显示该楼清理后完整正文（检索词纯 React 节点高亮，不使用 `dangerouslySetInnerHTML`）、内部块剥离提示与 Swipe 隔离说明。
     - 对助手楼给出显式提醒：**凡助手楼正文中描写的主控动作、点头或应承，均属助手楼代写而非玩家本人输入**。
     - 提供纯结构化的「句段结构对照」（复用引号闭合分句，把含引号台词与无引号叙述/心理/动作段分组对照，不靠关键词猜语义）。
     - 提供严格受当前回放楼层约束（`<= effectiveViewFloor`）的「上一楼 / 下一楼」前文/后文预览；当回退到较早楼层时，后续楼层显示显式封存提示（`已按当前回放时点封存，不提前揭底`），同时清空更晚楼层操作遗留的瞬时提示条。
     - 提供 7 档本地非破坏性归属核对表单（`玩家本人输入`、`仅 NPC 提议（尚未同意）`、`仅心里想过（未说出口）`、`已说出口（待核对是否答应）`、`双方已明确同意`、`助手楼代写主控行为`、`归属不明`），每条结论绑定 `effectiveAtFloor`，回退至更早楼层时自动隐藏，防止后期认知倒灌。

---

## 二、玩家怎样打开自己的聊天存档

1. 打开独立工坊的世界绘卷模式：`http://localhost:3000/?mode=curator`（或在顶部导航栏切换到「世界绘卷」）。
2. 在页面上方存档条点击 **「导入酒馆 JSONL」**，从本地选择 SillyTavern 单聊导出的 `.jsonl` 文件。
   - 文件仅在当前浏览器标签页内存中读取与清洗，不上传服务器、不修改原文件。
   - 若要导入 NDE 评测快照 `.json`，仍可使用旁边的 **「导入 NDE 快照」** 按钮；如需对比多个存档，可通过左侧下拉框在已导入档案与内置演示之间切换。
3. 导入成功后，页面顶部会显示一行透明的本地清洗诊断条（正文楼数、玩家/助手分布、仅摘要楼数、已隔离旧 Swipe 份数、剥离内部块楼数、隔离变量/隐藏推理数，以及可展开的跳行/系统行/缺口清单）。

---

## 三、目前能查回什么（端到端核对闭环）

以「查回几十楼前某句旧约究竟是谁提的、当时主控有没有真答应」为例，玩家目前已可走完完整闭环：

1. **关键词检索定位原楼**：在「检索人物、事件或引文」输入旧约关键词（如地名、物件、时间或人名），同时召回 `玩家输入` 楼与 `助手楼`（以及 `仅历史摘要` 楼，并明确区分来源）。
2. **点开「核对原楼」确认归属**：
   - 先看楼层身份：是「玩家本人输入」还是「助手楼正文 / 开场白」还是「仅历史摘要」。
   - 再看「句段结构对照」与代写警示：区分引号内台词、无引号心理描写，以及助手楼代写的主控点头/应承。
   - 再看「前后楼上下文核对」：一键跳转上一楼/下一楼，确认玩家在后一楼是否真的本人输入答应，或只是沉默/转开话题/明确拒绝。
3. **保存归属核对并集中回看**：将核对结果标为「仅 NPC 提议（尚未同意）」「仅心里想过」「助手楼代写主控行为」「双方已明确同意」或「归属不明」，保存后会在时间线卡片与「约定与因果」分栏的「已核对归属与旧约线索」中汇总，支持一键跳回原楼。
4. **防剧透回放复核**：拖动「时间线防剧透回放」滑条回到任意更早楼层（例如 F4），所有更晚楼层的正文、玩家后续答应、新出场人物、以及在更晚楼层写下的归属结论都会被彻底封存隐藏，侧栏后文也会锁定为防剧透提示。

---

## 四、还会漏掉或误放什么（诚实边界）

1. **无标签包裹的纯文本预设噪声可能误放**：若某些酒馆预设直接用纯 Markdown（无 `<options>` / `<think>` / `<div class="...">` 等结构标签）在正文尾部输出行动选项、状态栏或作者批注，清洗器无法在不使用关键词/题材猜测的前提下可靠区分它们与正常叙事文本，这类纯文本噪声目前仍可能随正文保留。
2. **非常规自定义正文外壳标签会被保守拦截（宁漏不错）**：若第三方预设把全部正文放进非标准自定义单标签（如 `<custom_story>...</custom_story>`）且标签外无其他正文，fail-closed 机制会将其判定为 `unrecognized_wrapper` 缺口并拒绝放行，避免把未知内部推理壳当正文漏给玩家。
3. **纯聊天 `.jsonl` 的人物档案发现范围有限**：在无 NDE 元数据时，为严守「绝不把地名、商铺、器物、组织误判为人物」的硬边界，确定性 L0 仅将**在 `<= asOfFloor` 正文中字面出现过的非玩家消息 `name`** 纳入「人物档案」。因此单角色卡群像中只在旁白里出场、从未作为独立消息 `name` 发言的配角，目前不会自动出现在「人物档案」中（玩家仍可通过全文检索查到其全部原楼）。
4. **确定性 L0 不自动判定「是否已经同意」**：按「宁可标不明、绝不乱猜归属」原则，L0 不会用正则自动把任何台词升格为「约定与未竟事项」，也无法自动判断某段引号台词是谁说的；归属结论目前需要玩家借助原楼上下文与结构对照自行确认并标注。
5. **会话级内存保存，刷新即清**：本地导入的 `.jsonl` 存档与归属核对记录目前只保存在当前页面内存中，页面刷新后需重新导入，尚未提供本地导出/持久化方案。

---

## 五、第一个影响真实使用的限制

**真实长篇酒馆 `.jsonl` 的体量与非标准预设多样性，是首个影响真实使用的限制。**

具体体现在两处：
1. **预设标签长尾分布（待真机原档复核）**：当前剥离规则基于生产 `harvester.ts` 及常见预设容器编写，未对真实玩家手里各式酒馆预设/正则脚本导出的 `.jsonl` 做过原档覆盖测试；真机实测中，第一批撞墙大概率来自「未包裹纯文本状态栏/选项混入正文」或「冷门正文容器标签被 fail-closed 拦成缺口」。
2. **长篇大档性能与浏览体验**：目前采用整文件 `file.text()` 同步解析、全量事件数组直出渲染（无 Web Worker / 虚拟滚动），在几十至百余楼的短中篇聊天中响应流畅，但面对真实玩家数百至上千楼（数十 MB）的长篇酒馆 `.jsonl` 时，首屏解析与长列表滚动会成为首要性能瓶颈。

---

## 六、验证记录

### 1. 离线单元测试复现（全部通过）

新增 `curator/tavern-jsonl.test.ts`，构造完全合成的 10 楼酒馆 `.jsonl`（分别测试**无 NDE 元数据**与**内嵌 NDE 元数据**两种形态，覆盖头信息、F0 开场白、系统行、损坏 JSON 行、用户 `<recall>`/注释噪声、多 Swipe 旧稿隔离、CoT/audit/options/variables/`extra.reasoning`、未知自定义单外壳 fail-closed、仅历史摘要楼、被否认的谣言、玩家后续正式答应、后期新角色出场、无头信息 JSONL、`swipe_id` 越界、截断 `<game>`、纯 JSON 负载、误传 `NdeEvalSnapshotV1` 报错分流及原有快照导入兼容）。

实测命令与结果：
- `node_modules/.bin/tsx --test curator/*.test.ts`：**27 / 27 通过**（含原有 24 项防剧透/语境截断/隔离回归 + 新增 3 组酒馆 JSONL 专项测试）
- `node_modules/.bin/tsx --test src/utils/*.test.ts`：**17 / 17 通过**
- `node_modules/.bin/tsx --test eval/*.test.ts`：**163 / 163 通过**
- `node_modules/.bin/tsx --test nde-v5/*.test.ts`：**215 / 215 通过**

### 2. 浏览器端到端验证（Headless Chromium · `playwright-cli`）

在 `http://localhost:3000/?mode=curator`（桌面 `1440x900` + 移动端 `390x844`）使用完全合成的短测试 `.jsonl`、损坏 `.jsonl` 与标准 `NdeEvalSnapshotV1` `.json` 实测并肉眼核对截图：

- **第一轮验证**：本地上传合成 `.jsonl` -> DOM 与「权限与分支审计」全文确认 17 个隔离标记零泄漏 -> 检索「北渡口」命中 F04 与 F08 -> 点开「核对原楼」确认助手楼代写提示、句段结构对照与前后楼预览 -> 保存 F04「仅 NPC 提议」与 F08「双方已明确同意」并在「约定与因果」核对汇总 -> 滑条回退至 F04 确认 F08 答应/F09 `沈岚`/F08 归属笔记全部封存 -> 上传损坏 `.jsonl` 确认 `role="alert"` 报错 -> 上传标准 NDE `.json` 快照与切换内置存档确认兼容无串档 -> 移动端 `390x844` 水平溢出 `0px`。
- **第一轮截图审查发现并修复的 2 处细节缺陷**：
  1. 在 F09 保存归属核对后立即把滑条拖回 F04，顶部瞬时成功提示条（`lastFeedback`）仍停留在页面上，构成轻微瞬时信息残留；已改为拖动回放滑条时立即清空 `lastFeedback`。
  2. F04 侧栏的「后文」卡片在指向仅摘要楼 F06 时原显示为 `后文 · F06 · 助手楼`；已改为准确区分 `仅历史摘要` / `玩家输入` / `开场 · 助手楼` / `助手楼`。
- **第二轮浏览器复验**：重新构建并重启开发服务后复验上述两项修复与 F04 封存截图，确认 `后文 · F06 · 仅历史摘要` 显示准确、回退至 F04 后瞬时提示条彻底消失、零控制台错误、零页面异常。

### 3. 待真机原档复核

- 仓库中不包含真实酒馆长篇 `.jsonl` 原档；后续接入真机原档时，建议优先抽检 3 类真实存档：（1）纯酒馆无 NDE 长篇（含多 Swipe 与重改写）、（2）带酒馆 MVU/正则卡片脚本与预设状态栏的存档、（3）带真实 `chat_metadata.nde_v5_story_ecology` 的 V5.3.3/V5.4 存档。

### 4. 工程构建与冻结产包完整性

- 冻结产包 SHA-256 核验未变更：
  - `NDE-V5.3.3.json`: `2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`
  - `NDE-V5.4.0-playtest1.json`: `b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`
- `npm run lint`（`tsc --noEmit`）与 `npm run build`（Vite 生产构建）均通过。
