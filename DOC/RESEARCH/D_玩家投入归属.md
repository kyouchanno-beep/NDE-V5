# D · 玩家投入归属与进行中进展归属（收尾施工与完整复核报告）

> **任务单**：`DOC/BUILD/D.md`（收尾版：*戏已经开了，哪件事真的改变了它？*）/ `DOC/BUILD/README.md`  
> **角色**：Build D（严格分为 **P1 生产修复与回归** 和 **P2 受影响离线回放、动态报告与历史结论校准** 两阶段交付）  
> **证据分层约定**：下文严格区分 `[实玩观察]`、`[源码确认]`、`[离线复现]`、`[确定性修复]`、`[待真模型验证]`。  
> **版本演进说明**：本文保留前两轮（首轮投入归属 + 返工无词表焦点与未确认核销脱钩）的脉络与证据，并完整记录本次收尾 **P1** 与 **P2** 的全部改动、反例修前/修后对照与验证结果，不覆盖历史发现、不混淆各阶段边界。

---

## 一、玩家最先感受到的变化

1. **同一位角色身上发生别的事，不再串戏写进正在进行的切口**：
   - 当一场戏已经起手（例如「密谈开价」正处于 `in_progress`），而这一轮角色只是腿上旧伤渗血、或发生了一件与谈价无关的事，后台照常把新事实记进近期实绩，但**绝不会把旧伤渗血贴成「密谈开价」的“最新公开进展”塞进下一轮 `@D0`**。
   - 若当轮事实只共享了人名、从文字结构上无法确认它改写了这张进行中切口，后台会**诚实退回中性续演提示**（压住过时的起手句、保住观察态，但绝不张冠李戴地宣称“最新公开进展”）；只有当事实真的带有该事项本身的实质锚点时，才会把最新公开进展写入 `@D0`。
2. **同一句头或同时发生的外界变化，不再串门污染在场切口**：
   - 当门房正催收房租（`in_progress`），这一轮台前发生的却是「此时海面升起了大雾」「这会儿海面升起了大雾」「就在这时候海面升起了大雾」等天气/环境变化，无论原卡与事实是否共用“此时 / 这时候 / 就在这时候”之类句头，大雾都只作为独立实绩留档，**绝不再被吸进催房租切口的 `inProgressSummary` 或 `@D0`**。
3. **上一轮的旧进展不会在后面回合冒充“本轮最新公开进展”，`d0_pick_ids` 也不再替无关卡抢归属**：
   - 当进行中切口在后续回合没有新的事项级归属进展时，旧回合遗留的 `inProgressSummary` 会被清掉（含旧档在 `@D0` 编译层的楼层兜底保护），避免过期一句反复冒充本轮最新进展；多张进行中卡并存时，绝不再凭 `d0_pick_ids` 偏置让无关卡抢赢归属。
4. **此前两轮已生效的体验改善继续完整保留**：
   - NPC 单方把事办完、核销卡片，若缺少合法的 `player_stance="investing"`（含省略或 `"engaging"` 等非法值），后台不再擅自当成玩家答应入坑、不再击穿冷静期误挂 `A09_CONVERGE_DEPTH`；
   - 无 `focusTag`/`sourceId` 的切口不再靠词表猜句或首逗号截成纯道具/地点片段（如“扣在桌面的私人手机亮起屏幕”、“顺着电梯口那一面”），而是保留足以辨认事项的完整上下文。

---

## 二、工作区基线与分阶段文件清单

> **环境诚实说明**：当前沙箱工作区 `/app/applet` 不存在 `.git` 目录，因此未执行也未虚报 `git fetch` / `git pull` / `git commit`。以下以实际修改清单与 SHA-256 校验记录可辨认基线。

### P1 · 生产修复与引擎回归（仅限生产源码与 `D-1`~`D-7` 回归）

| 类型 | 路径 | P1 职责摘要 | SHA-256 |
| --- | --- | --- | --- |
| 修改（生产） | `nde-v5/funnel.ts` | ① 清除全部残留代词/助词/单字过滤词表（`hasSharedContiguousTopic`、`hasSemanticOverlap`），整块删除 `normalizeTopicFragments`、`collectSubstantiveBigrams`、`countNonOverlappingSharedBigrams` 与 `extractCrossFieldSubjectAnchor`；② 新增纯标点/空白归一化 `normalizeStructuralText` 与不重叠极长共享片段统计 `collectDisjointSharedSpans`（任意单个共享句头/片段恒计 1）；③ 重写 `evaluateSparkEventRelevance` 为事项级相关性门控，彻底移除人名单独达标与 `d0_pick_ids` 加分；④ 收紧 `selectAttributedSparks` 仅在 `relevant && score > 0` 候选中择优，平局仍保守退回 `ambiguous` | `cc9a48b7bc582d2cd74321f153bc37bedd9a939da7912ea414e455a31c003170` |
| 修改（生产） | `nde-v5/state.ts` | 在 `applySyncResult` 的 `in_progress` 结算段：当某卡本轮未通过公开安全或事项相关性门控时主动清除旧 `inProgressSummary`；当已处于 `inProgress` 的卡在更新楼层未被刷新时亦清除过时 `inProgressSummary`（保留 `sp.inProgress=true` 与中性续演能力） | `a5538887f81bdff9233adb3e2684e38fb370964aa0820194c979325ecf29cecc` |
| 修改（生产） | `nde-v5/firewall.ts` | 在 `compileAdvisoryCompass` 编译 `[进行中承接]` 时增加楼层兜底校验：若 `sp.inProgressFloor < state.micro.lastSyncedFloor`（含旧档残留），忽略过期 `inProgressSummary` 并退回中性续演分支 | `945212e29259f8ae945d6d8648e1e5731660966e1672ff3dc6d4603f26043ecd` |
| 修改（测试） | `nde-v5/focus-attribution.test.ts` | 保留全部 `D-1` ~ `D-6`，新增 `D-7` 端到端回归：覆盖顾问 P1 两项反例（同一人两件事 × 诚实退化/正例/反污染、同一句头两件事 5 组变体）、跨回合及旧档过期摘要清理、多卡 `d0_pick_ids` 反劫持 | `6ff57f820ab94a9012351794255fd7b79a6baba64ff87f117bd85cf412803b24` |

### P2 · 受影响离线回放、动态报告与断言对齐

| 类型 | 路径 | P2 对齐类别与摘要 | SHA-256 |
| --- | --- | --- | --- |
| 修改（测试） | `nde-v5/v54-phase3-replay.test.ts` | **立场拼写与未确认核销（1/2）**：逐一审视 8 处非法枚举 `"engaging"`（7 处真实投入改为合法 `"investing"`，1 处 Branch C2 离场退步改为 `"withdrawing"`），并在 Branch A 旁增补 `"engaging"` 清洗后不可凭单方核销误晋级的负例对照 | `790154c6a63c334b4335db18e9e5fb98dc16b74fc4e356587d4664a27b4a3108` |
| 修改（回放） | `eval/datasets/l0-replay.ts` | **去词表后复检（`L0-10`）**：保留原 `SP_TALK`（密谈开价）样本，同时校验：① 同人无关事实「玄骨腿上旧伤又渗血了。」零污染；② 仅共享人名原句诚实退回中性 `[进行中承接]` 且保住 `observing` Candidate；③ 具事项锚点正例进入 `@D0`「最新公开进展」；④ `investing` 正常收束 | `39df742d81fc858441808edc1a123028ea6c52205421b28b8f08d885e28f632a` |
| 修改（报告） | `eval/phase2-exp0.ts` | **7 项旧焦点截断（1/7 ~ 3/7）**：保留修前「扣在桌面的私人手机亮起屏幕」历史基线对照，更新 `EXP0-08` 通过条件、`keyFinding`、`step2_deriveFocusLabelRule` 与 `threeFocusStates` 以如实汇报现行完整事项上下文与三类焦点态严格分离 | `aa26213df1d5ff06e6dddfcdab1b70fdb724017b748b6c319f6e243c2c2cba46` |
| 修改（测试） | `eval/phase2-experiments.test.ts` | 同步 `EXP0-08`、Exp2 Catalog 与 Markdown 3 处断言至现行完整事项上下文（保持三类焦点态分离断言完整不变） | `3060ffd5c43142821c264b7d1b8f9320790d822fb55bf38093e20aba4ad8aaaa` |
| 修改（报告） | `eval/r04-exp1-study.ts` | **7 项旧焦点截断（4/7 ~ 5/7）**：`r2` 保留 `t1FocusFromConsumedCarrierFirstClause` 历史指标（现为 `false`），新增 `t1FocusPreservesMatterContext` 与 `brainPromptContainsPreservedMatterFocus`，并精确界定 `brainPromptContainsDegradedPhoneFocus` | `8e3f24241aa01ef22144add1623bf9c334d219f920d11e75687b9a712d9d7e02` |
| 修改（测试） | `eval/r04-exp1-study.test.ts` | 同步 `R2`（`SP_96_4`、`SP_96_1`）与 `P2B`（保留至“先吃顿热乎的”）断言，原样保留 `R1`、`R4`、`P2A`、`P1` 与 `R5` 全部断言 | `2b16352ba040c7a7de1dca1167c00604b7c5c6ffbe9561c370bfe9205e1f17a1` |
| 修改（测试） | `eval/r04-exp2-regression.test.ts` | **7 项旧焦点截断（6/7）**：同步 `SP_100_1`（A1 与 L1）候选焦点断言，验证不再首逗号截断并保留“原始测试日志 / 极寒工况折损记录”可辨事项（保留 `focusTags=[]` 审计不变） | `47045cb38eca2c9c8a4d658a593ea19c4b8bb0b3dd11b171481daa434304cd96` |
| 修改（测试） | `eval/single-brain.test.ts` | **7 项旧焦点截断（7/7）**：同步 `REF BRAIN-02` `trackD1` 收束焦点断言，验证不再退化为纯过渡句“顺着电梯口那一面”，现完整保留“老梁”与“一楼大堂吧” | `a5e87f2287240e36ff378af6cf6884259f717f2a158bb946417488d097865600` |
| 修改（报告） | `eval/r03-research.ts` | **去词表后复检（`R03`）**：更新 `runOldHouseRelevancePhrasingContrast` 防刷分结论表述，如实反映去词表后原措辞平分（`tie`，6 vs 6）与等价措辞 B 领先（6 vs 5） | `996b2d2482310814a5eced452277d7ac74c9416a1161504bd127988d4ced698b` |
| 修改（测试） | `eval/r03-research.test.ts` | **去词表后复检 + 立场与未确认核销（2/2）**：① `CT-01` 与 `Task 1 Item 5` 同步为去词表后真实分值（6 vs 6 平分 / 6 vs 5 偏移，双方 `relevant=true` 不丢摘要与承接）；② `R03 Audit Counterexample` 保留「前置：L1 误放行 SP_20_3」核心审计发现，同步 Turn 3 无 `player_stance` 时不再误触发“自然收束纵深”冷静期击穿（`cd5` 保持冷却、`cd2` 正常低余量唤醒） | `b098603a3923f3f6d3517255d3928e81b369e74d3d708230b520276b5b20912c` |
| 更新（报告） | `DOC/RESEARCH/D_玩家投入归属.md` | 本报告 | — |

### 冻结发布包与越界文件核验（严格未动）

- `NDE-V5.3.3.json`：`2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2`（原样未动）
- `NDE-V5.4.0-playtest1.json`：`b0a37e7048c677230f387f28f749cf3e0e3ca3aa23bdc25a3d3864c43fac77a0`（原样未动）
- 未改动 `DOC/BUILD/*`、`AGENTS.md`、`DOC/NDE_顾问换会话交接.md`、`curator/*`、`src/components/curator/*`、`scripts/brain-playtest/*`、`eval/workbench-launcher.test.ts`、Brain 创作 Prompt、宿主预设或模型协议（零新增 Sync JSON 字段、零新增 LLM 调用、零用户开关、零固定轮数或卡数）。

---

## 三、P1 生产修复：三个问题分开，彻底清零词表

### 3.1 现有 Sync 字段能证明什么、不能证明什么（`[源码确认]`）

| 现有 Sync 字段 | 它能证明什么 | 它**不能**证明什么 |
| --- | --- | --- |
| `in_progress_spark_ids` | 某张切口卡已被正文起手、尚未完结，需继续维持 `sp.inProgress=true`（并在 `@D0` 压制过时起手句） | **不能**单独证明本轮唯一的 `fact_line` 改写了这张卡的事项，更**不能**证明玩家已承诺投入 |
| `fact_line` | 本轮客观/主观记账的一句公开或私密实绩（每轮最多 1 句） | 协议层没有与 `in_progress_spark_ids` 的一对一绑定；单靠与卡片共享 1 个角色名或 1 个句头片段**不能**证明它属于该卡 |
| `fact_involved` / 角色名共现 | 某角色在本轮事件中出场 | **同一人可同时发生多件事**（如玄骨既可密谈开价、也可腿伤渗血），仅人名匹配绝不能证明事项归属 |
| `fact_epistemic` / `fact_certainty` / `fact_holders` | Gate 1 公开安全边界（仅 `fact + confirmed + holders=[]` 允许进入公共 `@D0` 摘要） | 只能证明“可公开”，不能证明“属于哪张切口” |
| `d0_pick_ids` | Sync 建议下轮 `@D0` 呈现哪些切口 | **不能**充当“本轮 `fact_line` 属于该卡”的相关性证据或归属加分 |
| `player_stance` | 唯一来自 Sync 的玩家主观立场声明（仅 `investing` 表示玩家主动投入；非法值清洗为 `undefined`） | 缺失/非法值绝不能被核销或进行中替代；弱模型显式误标 `investing` 仍属上游模型理解边界（见 `D-6`） |

结论：**“戏是否还在演（`sp.inProgress`）”、“本轮 `fact_line` 是否真的改写了这张卡（`sp.inProgressSummary`）”、“玩家是否真的投入其中（`funnel` / `hasStructuredHook`）”三件事彻底分开**。无法确认 `fact_line` 改写了这张卡时，宁可只保留 `sp.inProgress=true` 并退回中性 `[进行中承接]`，绝不冒充“最新公开进展”。

### 3.2 移除了什么，剩下的唯一结构依据是什么（零词表审计）

1. **已全部清除的词表与脆弱启发式（`nde-v5/funnel.ts`）**：
   - 本轮 P1 清除：
     - `hasSharedContiguousTopic` 与 `hasSemanticOverlap` 中残留的人称代词/结构助词正则（`[的了着过在把被向给从对与和及而仍正已又也都并就才却还很更最这那其此我你他她它咱谁么吗呢吧啊呀哦嗯]`）；
     - `normalizeTopicFragments`、`collectSubstantiveBigrams`、`countNonOverlappingSharedBigrams` 与其中的中文代词/助词剥离及长度截断；
     - `extractCrossFieldSubjectAnchor`（正是它把“玄骨”单人名和“此时”单句头放进了跨字段锚点）；
     - `evaluateSparkEventRelevance` 中的 `topicPhrase3` 单句头放行与 `d0PickIds` +2 加分。
   - 前轮返工已清除（继续保持清零）：`FRAMING_CLAUSE_START_RE`、`FRAMING_TEMPORAL_COND_END_RE`、`isFramingLeadClause`、`finalizeFocusClause`、`extractCoreEventClause`、`GENERIC_SCAFFOLD_LEAD_RE`、`extractLeadingAnchor`。
   - **静态核验命令实测**：全文件 `nde-v5/funnel.ts` 仅剩纯标点/空白归一化正则（`normalizeStructuralText`，第 160 行），**0 个词表、0 个停用词、0 个人称/助词/单字过滤表、0 个前后字补丁、0 个分数微调**。
2. **剩下的纯结构无词表依据**：
   - **`collectDisjointSharedSpans(aText, bText)`**：将两段已移除实体名的纯文本做极长不重叠公共中文片段（长度 ≥ 2）计数。任何单一偶发句头或泛用短语（无论 2 字“此时”、3 字“这时候”还是 4 字“就在这时候”）都作为**恰好 1 段**计入，绝不会靠内部切分凑成 ≥ 2；
   - **`evaluateSparkEventRelevance` 达标条件**（三者满足其一才算 `relevant = true`，否则 `score = 0`）：
     1. 精确命中卡片的非实体结构化标签（`focusTag` / `sourceId` 完整匹配，长度 ≥ 2）；
     2. 剔除实体后，在卡片（`focusTag / sourceId / onstage_spark`）与事实之间存在 **≥ 2 段不重叠共享中文片段**（单一段共享一律不够）；
     3. 卡片的非实体结构化标签中有 ≥ 1 段非实体片段命中，**且**同时存在排他性非泛出场对手方实体佐证（`matchedDiscriminativeEntities.length >= 1 && unmatchedNonUbiqEntities === 0`）。
   - **人名单独匹配**永远无法使 `relevant = true`；`selectAttributedSparks` 仅在 `relevant && score > 0` 的候选中择优，同分继续保守返回 `{ attributed: [], ambiguous: true }`。
3. **过期摘要保护（`nde-v5/state.ts` + `nde-v5/firewall.ts`）**：
   - `state.ts`：每轮结算 `in_progress_spark_ids` 时，凡未通过公开安全或事项相关性门控的卡，一律 `delete sp.inProgressSummary`；若已处于 `inProgress` 的卡在本更新楼层未被刷新（`floor > sp.inProgressFloor`），亦清除过时 `inProgressSummary`；
   - `firewall.ts`：`compileAdvisoryCompass` 编译 `[进行中承接]` 时增加 `sp.inProgressFloor >= state.micro.lastSyncedFloor` 守卫，即使读取旧档残留 `inProgressSummary`，也不会把旧楼层句子标成当前回合的「最新公开进展」。

### 3.3 `[离线复现]` → `[确定性修复]` 两项顾问反例修前 / 修后对照

全部通过 `validateAndSanitizeSyncResult` → `applySyncResult` → `compileAdvisoryCompass` 全链实测（见 `nde-v5/focus-attribution.test.ts` `D-7`）：

#### 反例 1：同一人两件事（`L0-10`「密谈开价」，`SP_TALK`：`玄骨突然传音开价，试探是否联手夺取虚天鼎。`）

| 场景输入（`in_progress_spark_ids=["SP_TALK"]`, `player_stance="observing"`） | 修前（含 `extractCrossFieldSubjectAnchor`） | 修后（P1 确定性修复） |
| --- | --- | --- |
| **反污染反例**：`玄骨腿上旧伤又渗血了。`（同人玄骨，但非密谈开价） | 命中 `"玄骨"` 跨字段锚点 → **误写入 `SP_TALK.inProgressSummary`** → `@D0` 输出 `最新公开进展：玄骨腿上旧伤又渗血了。` | `recentFacts` 正常记录旧伤渗血；`SP_TALK.inProgress=true`、`inProgressSummary=undefined`；`@D0` 退回中性续演 `沿前文已起手的「密谈开价」互动继续顺势推进一步或自然收尾`，**零渗血污染** |
| **诚实退化边界**：`玄骨刚抛出合作话头，玩家暂未表态仅静观其变。`（与原卡仅共享人名 `"玄骨"`） | 仅凭 `"玄骨"` 强行归属并宣称 `最新公开进展` | **诚实退化**：不编造归属、不宣称 `最新公开进展`；`@D0` 仍压住过时起手 `试探是否联手夺取虚天鼎` 并走中性 `[进行中承接]`；`observing` 稳住 Candidate 不误收束 |
| **事项锚点正例**：`玄骨传音开价提出联手夺取虚天鼎的初步条件，玩家暂未表态仅静观其变。` | 写入摘要 | 命中 ≥ 2 段非实体共享片段（`传音开价`、`联手夺取虚天鼎`）→ 正常写入 `inProgressSummary`，`@D0` 输出 `最新公开进展：玄骨传音开价提出联手夺取虚天鼎的初步条件…`，`observing` 仍不误收束 |

#### 反例 2：同一句头两件事（门房收房租 `SP_RENT` vs 海面升起大雾）

| 变体组合（原卡 `SP_RENT` vs 当轮大雾 `fact_line`） | 修前 | 修后（P1 确定性修复） |
| --- | --- | --- |
| **变体 A（`此时` + `此时`）**：原卡含「此时门房搓着手提醒房租」，事实「此时海面升起了大雾。」 | `extractCrossFieldSubjectAnchor` 抽中 `"此时"` → **大雾误入 `SP_RENT.inProgressSummary` 与 `@D0`** | 仅 1 段共享（`disjoint=1 < 2`）→ 大雾仅记入 `recentFacts`，`SP_RENT.inProgressSummary=undefined`，`@D0` 零大雾污染 |
| **变体 B（`此时` + `这会儿`）**：原卡含「此时」，事实「这会儿海面升起了大雾。」 | 拦截 | 继续拦截（`disjoint=0`），零大雾污染 |
| **变体 C（`此时` + 无句头）**：原卡含「此时」，事实「海面升起了大雾。」 | 拦截 | 继续拦截（`disjoint=0`），零大雾污染 |
| **变体 D（`这时候` + 门房姿态）**：原卡含「这时候门房敲门收房租」，事实「这时候海面升起了大雾。」 | 命中旧 `topicPhrase3`（`"这时候"` ≥ 3 字）→ **大雾误入 `SP_RENT.inProgressSummary` 与 `@D0`** | 无论 3 字还是更长单一句头，极长不重叠片段恒计 **1**（`< 2`）→ 拦截，`@D0` 零大雾污染 |
| **变体 E（`就在这时候` 4 字句头）**：原卡与事实均以「就在这时候」开头 | 旧 bigram/phrase 拆分仍可能凑出 2 个片段 | `collectDisjointSharedSpans` 合并为 **1** 段极长共享（`< 2`）→ 彻底拦截，零大雾污染 |

#### 附：过期摘要与多卡反劫持（同在 `D-7` 回归）

- **跨回合过期摘要**：F12 门房收房租写入事项进展，F13 台前改为「海面升起了大雾。」（`in_progress_spark_ids=["SP_RENT"]`）→ F13 立即清除 F12 的旧 `inProgressSummary`，`@D0` 不再把 F12 旧话标作 F13 的「最新公开进展」；旧档残留 `inProgressFloor < lastSyncedFloor` 在 `compileAdvisoryCompass` 同样自动退回中性续演。
- **多卡 `d0_pick_ids` 反劫持**：`SP_RENT`（门房催租）与 `SP_FOG`（大雾）同在进行中，即便 `d0_pick_ids=["SP_RENT"]`，当事实为「此时海面升起了大雾。」时，只有无关的 `SP_RENT` 绝不会靠 `d0_pick_ids` 抢赢归属。

---

## 四、P2 对齐：受影响离线回放、动态报告与去词表复检

严格保留所有历史对照样本与隔离边界，**零删除案例、零跳过失败、零回退 P1 生产修复**。按三类逐项报告：

### 4.1 7 项旧焦点截断同步（保留修前基线对照，改验现行完整事项上下文）

1. **`eval/phase2-exp0.ts` & `eval/phase2-experiments.test.ts`（3 项）**：
   - `EXP0-08` 保留 `historicalPreFixBaseline` 记录修前首逗号截断「扣在桌面的私人手机亮起屏幕」，现行通过条件与 `keyFinding`、`step2_deriveFocusLabelRule`、`threeFocusStates` 如实汇报 `SP_96_4` 完整事项上下文（含「小研发室负责人 / 提前招标 / 压价」、`isSemanticallyDegraded=false`）如何一路贯通 Candidate → Converged → Tick Prompt ⑦ 与 `A09_CONVERGE_DEPTH`，同时继续强制校验三类焦点态严格分离。
2. **`eval/r04-exp1-study.ts` & `eval/r04-exp1-study.test.ts`（2 项）**：
   - `R2` 保留 `t1FocusFromConsumedCarrierFirstClause`（现为 `false`）记录历史截断已消除，同时验证 `SP_96_4` 保留「小研发室负责人 / 提前招标」、`SP_96_1` 保留「底价核对表 / 实验补充记录」，且 `brainPromptContainsDegradedPhoneFocus=false`、`brainPromptContainsPreservedMatterFocus=true`；
   - `P2B` 主动日常喘息同步为完整保留的「周叙与许岚当晚的小约定：不谈盛科也不看表，先吃顿热乎的」。
3. **`eval/r04-exp2-regression.test.ts`（1 项）**：
   - 保留 `focusTags=[]` 审计不变，同步 `SP_100_1`（A1 与 L1）候选焦点断言为不再首逗号截断并保留「原始测试日志 / 极寒工况折损记录」可辨事项上下文。
4. **`eval/single-brain.test.ts`（1 项）**：
   - `REF BRAIN-02` `trackD1` 保留历史注释对比，同步断言现行收束焦点不再退化为纯过渡句「顺着电梯口那一面」，已完整保留「老梁」与「一楼大堂吧」。

### 4.2 2 项立场拼写与未确认核销同步

1. **`nde-v5/v54-phase3-replay.test.ts`（8 处 `"engaging"` 逐一审视）**：
   - 逐行核对 8 处非法枚举 `"engaging"`（并非批量盲替）：
     - `V5.4-P3-1` 温存让戏 3 处（第 177、210、236 行）：玩家主动改口继续交心 → 合法 `"investing"`；
     - `V5.4-P3-2` Branch A（第 388、419 行）、Branch B（第 513 行）、Branch C1（第 607 行）：玩家明确拉椅核对台账、追问缺页、调电子豁免单或当场拆批过驳结清 → 真实玩家投入正例，改为合法 `"investing"`；
     - `V5.4-P3-2` Branch C2（第 647 行）：驳船解缆出坞、玩家走出调度室沿江堤离开（`scene_shifted: true`、`expired_spark_ids: [sp3ExitId]`）→ 改为符合动作语义的 `"withdrawing"`；
   - 同时在 Branch A 旁增补独立负例：若 Sync 在未确认单方核销链路中输出非法枚举 `"engaging"`，经 `validateAndSanitizeSyncResult` 清洗为 `undefined` 后，绝不晋级 `converged`、绝不击穿唤醒 Brain。
2. **`eval/r03-research.test.ts`（`R03 Audit Counterexample`，第 452 行）**：
   - 核心前置门控反例结论 100% 保留（`前置：L1` 在 Turn 2 `SP_20_2` 过期后仍错误解锁并在 Turn 3 放行 `SP_20_3`「防盗门缓缓弹开」）；
   - 同步 Turn 3 唤醒断言：因 Turn 1 在 Spread 态消费 `SP_20_1` 时省略了 `player_stance`，按新合约不再预存 `hasStructuredHook=true`，故 Turn 3 再次省略 `player_stance` 时 `wakeupDefaultCd5` 不再误触发「自然收束纵深」穿盾唤醒（诚实处于 `3/5` 冷静期），而在 `cd2` 下仍按「可用候选切口余量不足」正常唤醒。

### 4.3 去词表后复检（严格区分：分数变化 vs 摘要退化 vs 承接丢失）

| 检查项 | 现象归类 | 实测结果与结论 |
| --- | --- | --- |
| **`eval/r03-research.ts` & `.test.ts`（`CT-01-OLD-HOUSE-IN-PROGRESS` & `Task 1 Item 5`）** | **仅分数排序变化（零摘要退化、零承接丢失）** | 去词表后，`CT-01` 原措辞下 Arm B 与 Arm E 均满格命中不重叠片段（`relevant=true`，`score=6 vs 6`，平分 `tie`），两者均完整保留 `inProgressSummary`、压制旧起手并干净核销；在 `Task 1 Item 5` 等价措辞下变为 B 领先（`6 vs 5`），表层措辞敏感性与“严禁为刷分改 Prompt 或维护词表”的结论依然完全成立，未做任何分数调参。 |
| **`eval/datasets/l0-replay.ts`（`L0-10`「密谈开价」）** | **有意的诚实摘要退化（零承接丢失）** | 原句「玄骨刚抛出合作话头，玩家暂未表态仅静观其变。」与原卡仅共享人名 `"玄骨"`；去词表与删人名锚点后，该句诚实退回中性 `[进行中承接]`（不再宣称“最新公开进展”），同时保持 `observing` Candidate 不震荡、压制旧起手、拦截同人旧伤渗血污染；带有事项锚点的正例正常进入 `@D0` 进展，Turn 3 `investing` 正常收束。 |
| **`FN-01` ~ `FN-15` 连续状态结算回放（`eval/eval.test.ts`）** | **零分数退化、零摘要退化、零承接丢失** | **15 / 15 全部原样一次通过**，`computePreP1VsCurrentDiff()` 全项 `improved=true`。 |

---

## 五、可复现验证命令与完整回归结果

所有验证命令均在 `/app/applet` 根目录离线执行（0 HTTP、0 真实模型请求）：

```sh
# 1. Build D 专项回归（P1：D-1 ~ D-7，7/7 通过）
node_modules/.bin/tsx --test --test-concurrency=1 nde-v5/focus-attribution.test.ts

# 2. 共用说明要求的完整串行回归套件（431/432 通过，唯一失败为容器本地 .eval 遗留）
node_modules/.bin/tsx --test --test-concurrency=1 \
  nde-v5/*.test.ts eval/*.test.ts src/utils/*.test.ts curator/*.test.ts scripts/brain-playtest/*.test.ts

# 3. 类型检查与生产构建
npm run lint
npm run build
```

### 分目录实测汇总

| 套件 | 实测结果 | 说明 |
| --- | --- | --- |
| `nde-v5/focus-attribution.test.ts` | **7 / 7 通过** | `D-1` ~ `D-7` 全部通过（含 P1 两项顾问反例全变体、过期摘要清理与多卡反劫持） |
| `nde-v5/*.test.ts`（全量） | **222 / 222 通过（100%）** | 含 `v54-phase3-replay.test.ts`、`v533-p1-pizza.test.ts`、`v534-wp-a.test.ts`、`trace-provenance.test.ts`、`user-input-timing.test.ts`、`engine.test.ts` 等全部通过 |
| `eval/*.test.ts` | **156 / 157 通过** | `eval/eval.test.ts`（含 `L0-01A`~`L0-12` 与 `FN-01`~`FN-15`）、`phase2-experiments.test.ts`、`r03-research.test.ts`、`r04-exp1-study.test.ts`、`r04-exp2-regression.test.ts`、`single-brain.test.ts` 等全部 NDE 评测 100% 通过；唯一 1 项失败为与本改动无关的容器环境遗留（见下） |
| `src/utils/*.test.ts` | **16 / 16 通过（100%）** | 含 `evalBrowserEngine.test.ts`（13/13 L0 硬不变量全部通过） |
| `curator/*.test.ts` | **30 / 30 通过（100%）** | 100% 通过 |
| `scripts/brain-playtest/*.test.ts` | **7 / 7 通过（100%）** | 100% 通过 |
| **总计（全量串行）** | **431 / 432 通过** | 唯一未通过：`eval/workbench-launcher.test.ts:749`（容器本地 `.eval` 残留 `CUP_20261220141242_6k6i` 混入 ZIP 迁移测试，严格未擅改越界文件，如实留存报告） |

---

## 六、尚未解决与 `[待真模型验证]` 清单

1. **真实模型在弱模型显式误标（`D-6`）上的遵从率（`[待真模型验证]`）**：
   - 当上游弱 Sync 模型在玩家仅追问无关话题时，依然显式输出合法的 `player_stance: "investing"` + `in_progress_spark_ids: [spA]`，到达状态机的结构化字段与玩家真实投入 100% 同形；本方案有意拒绝用 TypeScript 词表硬判覆盖显式 `investing`，需通过真实酒馆对局或单轮真模型采样核实 **Gemini 3.8 Flash** 与 **DeepSeek Flash** 表现。
2. **自然语言完全同义改写下的诚实退化边界（已知工程权衡，不引入语义 NLP / 新协议字段）**：
   - 如 `L0-10` 所见，当 `fact_line` 仅复现人名且将事项完全同义改写（例如把“密谈开价 / 传音开价 / 联手夺取虚天鼎”改写为毫无共享非实体片段的“抛出合作话头”），无词表结构判定会保守退回中性 `[进行中承接]` 而不冒充“最新公开进展”；这是在“不新增 Sync 绑定字段、不引入词表”前提下的有意保守策略。若未来实玩反馈中性续演不够具体，应通过显式结构绑定（由模型直接给出卡与进展对应关系）演进，而非在 TS 中补回词表。
3. **容器本地 `.eval` 残留导致 `eval/workbench-launcher.test.ts:749` 单项失败（环境问题，非代码缺陷）**：
   - 工作区本地 `.eval` 目录残留了此前会话生成的 `CUP_20261220141242_6k6i`，影响 ZIP 迁移单测预期列表；该文件不在 Build D 归属范围内，未作改动。
