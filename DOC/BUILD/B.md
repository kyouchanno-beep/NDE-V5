# B 返工 · 找得回原话，看不到内部草稿

[共用说明](README.md) · 从最新 main 接着做。首轮实现和顾问复核基线均为 `5241d47`。[首轮记录](../RESEARCH/B_酒馆存档绘卷.md)供查证。**修现有本地 JSONL 入口。先守住公开边界，再修检索和署名。** 与 D 并行，不等私有附件。

## 1. 同一个边界错误会吞掉真正文，也会放出内部示例

顾问用真实存档复核，F6 有完整谈心正文，导入后只剩摘要，报告为 `internal_block_only`。另用合成存档在浏览器复现了内部示例被展示为剧情。后者尚未在真实存档中观察到。

以下整段可另存为 UTF-8 的 `.jsonl`，每行一个对象。所有人物和内容均为测试用。

```jsonl
{"user_name":"unused","character_name":"unused","chat_metadata":{}}
{"name":"店主","is_user":false,"mes":"书店还亮着灯。"}
{"name":"周亭","is_user":true,"mes":"我回来还书。"}
{"name":"店主","is_user":false,"mes":"<audit>提到 <draft> </audit><game><content>公开甲，店主已经关了门。</content></game><summary>收工</summary>"}
{"name":"店主","is_user":false,"mes":"<audit>举例<game>内稿乙</game></audit><game>公开乙，我只在门口等你。</game>"}
```

- F2 应保留「公开甲」并独立标明摘要。已闭合的内部块里提到标签，不得截断后面的正文。F3 只能读到「公开乙」这段正文。另补内部块引用摘要、内部块真的未闭合、仅有摘要和普通无标签正文的对照。
- 从 [extractCleanTurnProse](../../curator/isolation.ts) 查起。现版提前从原文取摘要，`preNoiseCheck.text` 只用于一处判断，后续残缺检测又读取 `withoutContainers`。统一解析顺序，先隔离可确认的内部范围，再从可公开部分提取正文和摘要。边界不明时留缺口，禁止回退展示原始消息。检查导入后再次清洗的路径。
- **禁用词表猜公开性。** 不靠增加标签别名、枚举预设、剧情词或示例句修复。已定义的格式标记只按协议解析结构和作用域。检查 `bundle.chat`、公开输入、事件与证据、人物页、原楼弹窗、检索及整理器提示，内部标记在这些出口均不得出现。

## 2. 有 NDE 记录的楼，也要能搜到正文后半句

顾问在真实长助手楼中查一个末尾短语，搜索无结果，点回原楼却能看到。去掉元数据后能搜到。用同一份自造聊天做带与不带 NDE 元数据的对照。带元数据的一份必须真的命中同楼公开事实，让事实摘要和引文都不含正文末尾的唯一标记。

- 对照 [chronicle.ts](../../curator/chronicle.ts) 的 `proseCoveredFloors`、`projectChronicleAtFloor` 与 [绘卷检索](../../src/components/curator/WorldChroniclePane.tsx)。同楼已有事实时，仍应能按可见正文定位并回看，保留发言来源、上下文和匹配位置。避免整楼重复建事件、把原话冒充已证实事实，或给每条同楼事实都附上相同命中。
- 严守当前可见范围。回到较早楼层后，未来词不能通过结果、计数、摘录或弹窗提前出现。隐藏内容、未选 swipe、内部块和后台元数据也不能借搜索重现。换档后不得沿用上一个存档的结果。

## 3. 正确处理酒馆的占位姓名

SillyTavern 1.20.1 的单聊文件头可将 `user_name` 和 `character_name` 都写作 `unused`。顾问在真实界面看到了这个占位值。检查 [tavern-jsonl.ts](../../curator/tavern-jsonl.ts) 的文件头和消息来源。仅按已知文件头约定处理占位，优先从有效消息分别恢复玩家和助手署名。保留有效姓名和逐楼来源，无法确认时用中性称谓。助手署名不证明某个 NPC 说过这句话。

## 交付

仅改 `curator/`、`src/components/curator/` 内必要实现和测试，更新[首轮记录](../RESEARCH/B_酒馆存档绘卷.md)。保留快照入口、本地只读、不上传、不执行 HTML 或脚本、不写回引擎。不要新增史官调用或另建工坊。

先跑 `curator/tavern-jsonl.test.ts` 和共用回归，再在 `?mode=curator` 实际操作导入、检索、点击原楼、回退时点和换档。交修前修后结果，注明哪些经过浏览器验证，哪些仍待顾问用原档复查。
