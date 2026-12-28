# Next.8 · 如果我只去还相机

[真实酒馆对照从这里开始](play/README.md) · [证据与交接](play/handoff.md) · [分桌工具离线自检](test_pair.py)

**[下载 Next.8](https://github.com/kyouchanno-beep/NDE-V5/raw/refs/heads/main/NDE-V5.4.0-next.8.json)** · [Playtest 2 对照版](../../playtest2.md) · [隔离实玩环境恢复](recovery/README.md)

先备份，在新聊天或副本里试，同一时间只启用一份。编剧和场记会使用你配置的模型，可能产生费用。离线回放已经通过，真实游玩收益待验证。

[本轮评审](../../DOC/RESEARCH/顾问_Next8_编排与实玩断点.md) · [编排差异](brain.patch) · [整包对照](compare.test.mjs) · [史官副本](../curator-next8/README.md) · [素材研读](../../DOC/RESEARCH/顾问_Next8_素材精读.md)

从 `80bbb0c` 单独复建，按 `d440cc8` 的 Playtest 2 进行工程对照。没有使用遗失的 Next.7 文件。本稿只尝试改变编剧怎么选戏、如何对照前后选择、把什么留给下一次。现有世界绘卷与公开整理沿用 Playtest 2。新场外实验不进安装包。

## 构建与复验

**用量与结算修复已合入源码。** 根目录保留 `356ea3a` 的两份实玩原件。以下命令生成 `NDE-V5.4.0-playtest2-sync1.json` 和 `NDE-V5.4.0-next.8-sync1.json`，只用于验证共享修复。原有[隔离实玩恢复](recovery/README.md)继续使用未修改的原始对照包。详见[修复范围](../../nde-v54/README.md#用量与结算修复)。

Node 24、Git、esbuild 0.28.2。在仓库根目录安装依赖，指定仓库外的新目录。已有相同文件只核对，不覆盖不同版本。

```sh
node book/ui/build.mjs
node nde-v54/build.mjs ../control
node scripts/next8/build.mjs ../trial
node --test scripts/next8/compare.test.mjs
node scripts/curator-next8/next8.mjs test
node --import tsx --test --test-concurrency=1 book/*.test.ts nde-v54/*.test.ts scripts/chronicle-54/*.test.ts scripts/world-atlas/data.test.ts scripts/curator-next8/*.test.ts
```

- `NDE-V5.4.0-next.8.json` 与 `NDE-V5.4.0-playtest2.json` 使用不同的脚本 ID，导入时默认关闭。同一时间只开一份。先备份，在新聊天或独立副本里试。只切脚本不还原已经写入的故事或状态。需要回到之前的进度时切回原档。
- [构建器](../../nde-v54/build.mjs) 仅在 `next8` 模式使用 [隔离插件](edition.mjs)。将原始 prompts、focus、llm 复制到临时目录，按普通 Git 补丁应用三份源码差异。esbuild 从原路径解析依赖。失败直接退出，未改生产源文件、运行时不替换字符串。改动上游后要复审补丁并重跑对照。
- 裸导入 `nde-v54/prompts.ts` 得到的是对照版。要验证候选，请走成品或按史官副本的方式装载插件。不要把内层 `brain.patch` 再应用到主工作树。两份修复候选共享场记、用量与结算改动。编排试验本身不改场记、漏斗规则、首轮保护、调度、费用结构与界面。
- [历史回包](compare.test.mjs) 仅读取 R01、R02 中的可见返回，配当前仓库内置案例。固定回包和测试输入不会发出网络请求。这些案例用于核对交付兼容性，不能重建当年的宿主、完整提示或证明选戏进步。

如果要撤掉本次实验，只需停用独立脚本。原始安装包与原构建入口仍然有效。调试用的工作树有内部脚本，不是正式发布分支。
