# ❄️ NDE V5 — 动态故事生态引擎 (Narrative Director Engine)

[![License: NDE Non-Commercial 1.0](https://img.shields.io/badge/License-NDE_Non--Commercial_1.0-red.svg)](./LICENSE) **仅限非商业使用** · [许可范围与第三方材料](#许可范围与第三方材料)

> 适用于 SillyTavern（酒馆）的幕后双模型剧作导演引擎

### V5.4.0 · 世界绘卷与史官

**5.4.0 源码已合入，暂未发布 GitHub Release。**

[下载 Playtest 2 原版](https://github.com/kyouchanno-beep/NDE-V5/raw/refs/heads/main/NDE-V5.4.0-playtest2.json) · [试玩说明](playtest2.md) · [5.4.0 安装、费用与回退说明](release-notes-v5.4.0.md)

备份原聊天和设置，停用旧脚本，等保存并刷新，再到新聊天或副本中启用新版。从「世界绘卷」看已有记录无需模型，请史官整理会使用编剧接口，可能另计费用。自动整理默认关闭。

开发者可以[从源码构建 5.4.0](nde-v54/README.md#正式入口复验)。仓库中的 Playtest 2 和 [Next.8](scripts/next8/README.md) 保留原件，同一时间只启用一个版本。

---

## 平时怎么玩

开新聊天，从角色卡里让你感兴趣的地方开始。幕后总编剧从角色、世界书和已有经历里找故事机会。场记在正文后记下经过，能选出眼下合适的建议，或让人继续聊。总编剧按需重新编排。后台的长远设想单独存放，正文主要收到当前可用的材料。实际写法和体验还取决于卡、预设、模型和玩家。

想自己决定往哪走，可以用导演台调整基调、编辑引子或打回重编。想聊聊构思，可以使用编剧圆桌，未发送的草稿请另存。模型任务会产生费用。等待时可看「设置 → 用量与日志」，仅查看已有记录不发起新编排。

## 想翻翻上次的经历

打开第三页「世界绘卷」，点选人物或尝试从故事找到相关的人。第一次可能只有名录。等当前场记完成，打开「史官 → 手动整理」，核对发送范围、模型和费用再确认。整理稿与校改只用于阅读。绘卷不替聊天备份，整理可能遗漏事实或把别人做的事记错。

---

## 快速安装与上手提醒

> 前置依赖：**酒馆助手（Tavern Helper / JS-Slash-Runner）**，预设与扩展可能影响最终提示，请先用新聊天核对。

1. 在 [GitHub Releases](https://github.com/kyouchanno-beep/NDE-V5/releases) 选择已发布版本，或按 [Playtest 2 说明](playtest2.md) 试玩。在酒馆助手的「脚本库」中导入对应 JSON 并启用。
2. **配置双模型**：点击边缘 **NDE** 悬浮标打开面板（入口与主题可换），前往 **设置 → 双模型通道**，分别填好 **幕后总编剧**（推荐强推理/长文模型）与 **场记搭档**（推荐便宜、响应快的模型）的 API 并测试连通、保存配置。
3. **何时启动**：开场白阶段不偷跑，**第一轮正文落定后会自动开卷**（空白或极简卡会留出 1~2 轮自然生长空间）；不想等也可以在 **导演台** 手动点击 **「立即开卷解码」**。
4. **标签与世界书净化**：默认自动识别 `<game>` 并剥离常见思考链、状态栏与 `<details>` 面板；前往 **设置 → 编排与节奏** 可直接用 **注入标签自动雷达** 一键剔除当前对话里的额外噪音标签，或用 **按本世界书雷达** 排除不需要喂给 NDE 后台的全局文风/前端/工具书（不影响酒馆正文正常读取），也可手动填写自定义正文标签（如 `content`、`story`）。

### 历史版本下载与回退提醒

- **历史正式版本**：仓库保留 5.3.3、playtest1 与 playtest2 文件供对照。要下载历史正式版本（如 `v5.3.2`、`v5.2.8`），请前往 **[GitHub Releases](https://github.com/kyouchanno-beep/NDE-V5/releases)** 获取对应版本的原始 JSON 附件。
- **⚠️ 跨版本回退提醒**：从较新版本回退至历史版本前，**请务必先备份当前聊天存档与酒馆数据**。新版写入的新增状态字段可能不被旧版识别，跨版本直接回退存在存档不兼容风险。

---

## 写在后面

V1 到 V4 一直是我自己在用。一开始需求很简单：在酒馆这个环境里，正文模型既要稳文笔又要管长线剧情太难为它了，大模型再强，能把当下正文管住就已经很不错，于是有了 V1。

最初我想到了 ❄️ 雪花写作法，让模型先从着力点慢慢推演、丰满骨架，最后把最末端的一小片喂给正文，一路从 V1 迭代到 V4。为了保质量，整套工序拆成了五步调用——质量是上来了，但用起来实在繁琐。虽然新开卡也就花几分钟，但只要框架不满意或是自己突然冒出更好的想法，就得折腾十几分钟甚至更久，兴致慢慢全磨没了，总觉得下一版框架会更好。

所以这版 **NDE V5**，把繁琐工序全藏进后台，把自由度和沉浸感还给 RP 本身。

---

## 开发与构建

搭建[本地工坊](DOC/NDE_本地工坊一键安装与更新指南.md)后，可用内置案例[离线回放](eval/DESIGN.md)。改提示词前，先读 [Prompt 设计宪法](DOC/NDE_Prompt设计宪法.md)和[工程契约与维护手册](DOC/NDE_Prompt工程契约与维护手册.md)。协作约定见[开发入口](AGENTS.md)。

```bash
# 安装依赖
npm install

# 旧引擎与提示检查器回归。5.4 测试另见 nde-v54/README.md
npx tsx --test nde-v5/engine.test.ts src/utils/promptInspector.test.ts

# 正式入口，输出至仓库外的新目录
npm run build:release -- ../NDE-release-out

# 下列为单独的修订对照件，根目录原件不变
npm run build:playtest2 -- ../NDE-sync-out
node scripts/next8/build.mjs ../NDE-sync-out
node --test scripts/next8/compare.test.mjs
```

[5.4 源码、构建与测试](nde-v54/README.md) 使用 `nde-v54/` 和 `book/`。原 `nde-v5/build.mjs` 保留给旧版本。

### 正式版本发布流程（GitHub Releases）

以下步骤只用于作者核准后的正式发行。请附上从核准提交生成并验过指纹的原始安装件、许可和同版说明。playtest2 直接在仓库内提供，不占用正式版标签。

```bash
# 1. 在最终定版提交上打附注标签并推送（以 v5.x.x 为例）
git tag -a v5.x.x <commit_sha> -m "NDE V5.x.x"
git push origin refs/tags/v5.x.x

# 2. 创建 GitHub Release 并附上该提交对应的原始 JSON 安装包与许可证
gh release create v5.x.x ../NDE-release-out/NDE-V5.x.x.json LICENSE \
  --verify-tag \
  --title "NDE V5.x.x" \
  --notes-file release-notes-v5.x.x.md
```

### 核心源码目录（`nde-v5/`）
- `harvester.ts`：上下文采集、世界书激活与目录漏斗、动态预算池、标签自动雷达与通用正文清洗
- `external-memory.ts`：只读外部记忆桥接（自动探测柏宝书 / ChronoWeave（原 MemoGraph） / 龙血玄黄 ACU / 酒馆原生摘要，预算裁剪与正文提及优先）
- `ejs-controller.ts`：常驻 EJS 动态世界书控制器求值、单双参 `getwi` 与抗抖动唤醒判定
- `prompts.ts`：总编剧（开卷 / 续脉 / 双打回 2×2 入口与五区底牌架构）、场记搭档与编剧圆桌提示词
- `state.ts`：生态板合入、防复活护栏、冷却与唤醒判定、去重快照与分支回滚
- `firewall.ts`：零剧透 `@D0` 灵感罗盘（含实时亲密/日常熔断让戏）与跨聊天隔离桥
- `llm.ts`：多协议（OpenAI / Anthropic / Gemini / ST 主连接）请求、工具壳防误拒兜底与三层传输兜底
- `orchestrator.ts`：酒馆生命周期事件编排、按本世界书过滤雷达与 `chatMetadata` / 单槽本地轻量持久化
- `ui.ts`：工作台面板、主题与移动端视口适配

## 许可范围与第三方材料

Copyright (c) 2026 kyouchanno-beep

NDE V5 采用 [NDE 非商业许可协议 1.0（中英全文）](./LICENSE)。源码公开，未经相关权利人事先书面授权，禁止商用。

- **玩家**可以免费跑卡、自费调用模型 API、私下修改脚本、分享官方链接。你可以在自己享有的权利范围内分享故事和角色卡。单纯使用 NDE 不会让作者取得你的创作权利，也不要求你为自己的故事附上本协议。
- **非商业转载和二创**须保留原署名与声明，标注「NDE V5 © 2026 kyouchanno-beep」和[官方仓库](https://github.com/kyouchanno-beep/NDE-V5)，沿用并随附完整 [LICENSE](./LICENSE)，包括单独分发酒馆脚本 JSON 的情况。改版须明确标注非官方并说明主要改动。禁止去署名、冒充原创或假冒官方。
- **未经授权不得商用**，包括出售、付费群分发、商业整合包、收费托管、为付费产品引流，以及商业模型训练、蒸馏和评测。免费提供或保留署名也不豁免商业用途。
- **No Claude 条款**沿用对 Anthropic 等排除方的限制。独立玩家可按第 2 条自行选用模型或服务，包括 Claude。这不授予排除方留存、训练或评测本作品的权利。

**第三方材料不在本许可范围内。** 第三方作品、解读、摘录、译文、外部投稿及依赖，仍适用各自的权利与许可条件。收录本身不授予转载、改编或商用权。

本协议适用于随附该协议的版本，不追溯改变依据旧许可合法取得的权利。第 2 条参考了 [The Shop 的 No Claude 条款](https://github.com/the-shop/mitnc/tree/c60939f0d38bcd3368c16680de33d2cf96adb87a)。完整条件以 [LICENSE](./LICENSE) 中文正文为准。

**English.** The [NDE Non-Commercial License 1.0](./LICENSE) permits non-commercial use and modification. Redistribution requires credit, the official repository link, the full text of this same license and clear identification of unofficial changes. Commercial use requires prior written permission. The No Claude exclusion in Section 2 applies. Players may choose their own model services for independent personal use. Third-party materials retain their own terms. Rights lawfully obtained under earlier licenses are unaffected.
