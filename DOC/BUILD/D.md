# D 返工 · NPC 把事办完了，玩家答应了吗？

[共用说明](README.md) · 从最新 main 接着做。首轮实现 `0d3234d`，顾问复核基线 `5241d47`。[首轮记录](../RESEARCH/D_玩家投入归属.md)供查证。**本次交代码和回归。先移除焦点词表，再修核销误算投入。** 与 B 并行。

同桌吃饭，玩家追问家人为何不告而别，NPC 自己定了拍摄方案。她可以岔开话题，也可以继续筹备生计。后台应记住谁提了什么、谁接了什么。既不能把拍摄立成玩家选定的主线，也别凭一次追问就替玩家开启寻亲长线。

## 1. 移除词表，保住观察对象

**本次焦点判断禁用词表。** 删除 [funnel.ts](../../nde-v5/funnel.ts) 中的 `FRAMING_CLAUSE_START_RE`、`FRAMING_TEMPORAL_COND_END_RE` 和依赖它们猜分句语义的逻辑。复查这条路径上实际参与判断的既有词表。换成前后缀、单字表、分散条件、同义替换或 Prompt 里的动作清单都不接受。这里已有结构化依据，无须例外。

顾问用现有测试助手传入「借款人终于答应提前还款，林晚却迟迟不肯收钱」。现版因句首的「借」跳过还款承诺。反过来，退回只截第一个逗号又会把「在便利店吧台或返家后」当成焦点。

- 先分清卡片身份、给模型看的观察对象、玩家本人投入的证据。沿 `deriveFocusLabel` 查到候选匹配、面板、Sync 和 Brain Tick。优先沿用绑定 ID、可信的现有 `focusTag` 和原卡上下文。ID 只能定位来源。没有可靠短标签时保留足以辨认事项的上下文，允许显示不确定。不得把截取的地点、动作或共现人物当作投入证明。
- 保留首轮已做好的观察卡绑定、玩家原话、未确认提示与跨话题保护。用条件开头、实质行动开头、同人换事、换题材改写验证。旧测试若把某种截句方式写死，改验事项是否可辨和归属是否正确，保留正反例。不得靠新增词条让样本过关。

## 2. 核销可以成立，投入仍待确认

**已离线复现。** 在 [focus-attribution.test.ts](../../nde-v5/focus-attribution.test.ts) 用 `buildDesensitizedF2ToF4Baseline()` 取得 F4 的未确认 Candidate 和 `spA`。此前只有正文起手，`hasStructuredHook=false`。复用 D-3 第一个单方收尾回包，在下一次结算 F6 执行。保持 `consumed_spark_ids=[spA]`、进行中为空、无即兴种子、未转场、`decelerate`，只改 `player_stance`。

| 场记立场 | 复核时的现象 | 返工验收 |
| --- | --- | --- |
| `observing` 或 `uninvolved` | 回到 Spread，无收束唤醒 | 保持 |
| 完全不传，或传非法值 | 校验后立场缺失，却进入 Converged，穿过冷却并向 Brain 报告持续投入 | 正常核销和记账，不能据此确认投入、累计有效投入、晋级或穿过冷却 |

先经 [validateAndSanitizeSyncResult](../../nde-v5/llm.ts)，再走 [applySyncResult、evaluateBrainWakeup](../../nde-v5/state.ts) 和 [buildBrainTickPrompt](../../nde-v5/prompts.ts)。检查 `advanceFunnelOnSync` 里 `matchedConsumedSparks` 怎样进入 `hasStructuredSignal`、`unconfirmedSparkRepetition` 和 `canPromote`。同时查从 Spread 起步时的单方核销会不会给下一轮预存错误依据。补测正常节奏，防止只在减速分支修好。

- 核对卡片确已退场、事实仍在，后续普通刷新不宣称玩家持续投入，不误挂 `A09_CONVERGE_DEPTH`。不要屏蔽其他正当唤醒，也别把缺失立场一律改成拒绝、清空全部候选或吞掉整轮。
- 保留真实正例。玩家主动改拍摄地点并谈分成，即使载体变了也能正常收束。已有投入证据不能因一次缺字段被抹掉。检查旧档、重抽与回滚。保留 D-6 的能力边界，模型明确误报 `investing` 仍待实玩核实。本次缺字段反例与上局实玩中的误标分开报告。

## 交付

只改 `nde-v5/funnel.ts`、必要时的 `state.ts`、`prompts.ts` 和同目录 `focus-attribution.test.ts`，更新[首轮记录](../RESEARCH/D_玩家投入归属.md)。不加 Sync 字段、模型调用、用户开关、固定轮数或卡数，不改 A 的创作段、宿主预设或发布包。按共用说明跑回归，交修前修后对照，写清移除了什么、依据还剩什么、哪条证据真正改变了下一次 Brain 输入。
