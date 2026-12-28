# NDE 离线叙事回放与模型评测体系（`eval/`）设计文档

> **定位**：开发者专用的离线叙事回放与模型评测工具链（独立于正式插件，**零修改 `nde-v5/` 生产代码、零新增玩家设置、默认关闭真实模型 API 调用**）。  
> **核心目标**：回答「我们教给 NDE 的叙事规律与工程约束，在真实链路与目标模型（Sync 最低基线 `DeepSeek V4.1 Flash`）下究竟兑现了多少、折损在哪一层」。

## 当前检出内的回放样例

公开工程自带[手写回包](datasets/brain-replays.mjs)。没有历史资料也能构造 Batch 0 目录和 24 个请求，离线核对提示、解析与投递。手写回包只验证工程行为。工坊中实际发送模型请求仍需单独配置，可能计费。

- Batch 0 按一组材料选择来源。四份配套历史输入齐全时才能重放该组，否则整组使用手写样例。两版整包对照另查五份输入。重启工坊后重新选择，复验时核对来源与指纹。
- R03 盲评、R04 历史实测和旧冻结清单须有对应原件。不要把公开样例与以往的评分和提示指纹混算，也不要将个人数据、归档报告或密钥提交到产品仓。
- 此处的旧实验设计描述各次实验当时的基线。版本功能与费用以当前构建、模型服务和实际操作为准。

---

## 一、生产代码与现有测试复用度审查

经逐文件核对 `nde-v5/` 导出接口与现有 147 项单测（`engine.test.ts` / `v532-hardening.test.ts` / `v533-directed-a02.test.ts`），NDE 核心链路已高度纯函数化，**评测系统 100% 直接复用生产函数，严禁另写简化引擎**：

| 链路环节 | 直接复用的生产函数（来源） | 评测侧职责 |
| :--- | :--- | :--- |
| **正文提取与 CoT 净化** | `harvestContext` / `extractGameProse` / `detectExplicitDirectorNote` / `stripNoiseTagsFromUserText` (`nde-v5/harvester.ts`) | 直接喂原始楼层（含 `<think>` / `<rainchain>` / 超 3000 字长输入）验证信息存续与噪声隔离 |
| **Brain / Sync 提示词构造** | `buildBrainInitPrompt` / `buildBrainTickPrompt` / `buildSyncPrompt` (`nde-v5/prompts.ts`) | 构造真实生产 Prompt；Brain 的 B/C CoT 变体仅在 `eval/runtime.ts` 内对副本做隔离变换，绝不碰生产代码 |
| **输出解析与硬闸门校验** | `parseBrainProseOutput` / `validateBrainCommitPayload` / `validateAndSanitizeSyncResult` / `splitThinkingAndBody` / `estimateTokens` (`nde-v5/llm.ts`) | 严格分开统计**格式正确率（Format）**与**语义正确率（Semantic）** |
| **状态结算与回滚** | `createDefaultState` / `mergeBrainPayload` / `applySyncResult` / `saveFloorCheckpoint` / `rollbackToFloor` / `clonePlain` (`nde-v5/state.ts`) | 验证 `[沿用]` 零损耗、冷事实召回、A02 在场静音、圆桌跳拍、分支回滚与旧盒清理 |
| **台前编译与零剧透防火墙** | `compileAdvisoryCompass` / `stripNegativeSpoilerBans` (`nde-v5/firewall.ts`) | 验证后台底牌/秘密/白熊禁令 0 字节跨墙、具体切口细节保留、让戏静音行为 |
| **可选真实 API 调用** | `callLlmApi` (`nde-v5/llm.ts`) + `fetchImpl` 透传探针 | 默认关闭；显式 `--live` 时复用生产请求体与解析器，同时通过 `fetchImpl` 包装无侵入抓取渠道实际返回的 `usage`（含 `reasoning_tokens` / `thoughtsTokenCount`） |

### 现有单测 vs `eval/` 的边界分工
- **`nde-v5/*.test.ts`**：守代码回归底线（状态机不变式、正则边界、打包一致性），每次改码必跑。
- **`eval/`**：做**信息传递质量诊断**、**模型语义能力基准（含反事实成对考题与注意力负载梯度）**、**CoT 变体 A/B/C 盲评对照**与**跨层传导折损定位**。

---

## 二、四层评测架构

| 层级 | 名称 | API 消耗 | 首期范围与核心指标 |
| :--- | :--- | :--- | :--- |
| **L0** | 零 API 工程回放 | `0` | 7 大类确定性回放：长输入首/中/尾 OOC 指令存续、CoT 外壳污染、后台秘密零泄漏、失效卡盒拦截与状态回滚、切口细节解析保真、离场 NPC/A02 静音隔离、跨盒冷事实存续 |
| **L1-Sync** | Sync 语义考卷（目标最低基线 `DS V4.1 Flash`） | 离线可干跑检查 Prompt；`--live` 时 24 次/版本 | **12 组反事实成对考题（24 题）** + **2 组独立未调优验收集（Holdout，默认隔离，需 `--include-holdout`）**；分离统计 **格式正确率** 与 **语义正确率**（事实/推测/计划、知情边界、在场/离场、博弈结果、玩家立场、节奏让戏、圆桌跳拍） |
| **L1-Load** | 注意力负载与干扰压力测试 | 离线检核字符与字段增长；`--live` 时 9 次/版本 | **A→F 六档同题递增负载**（普通 → 认知历史 → 时钟 → A02 底账 → 圆桌序列 → 漏楼长背景）+ **3 项精细干扰**（关键事实首/中/尾位置、高吸引无关设定干扰、历史摘要与最新正文冲突优先级） |
| **L1-Brain** | Brain 构思与 CoT 三变体对照 | 离线校验三变体 Prompt 差异；`--live` 时 6 题×变体 | **A 现行完整三步手记** / **B 精简决策手记** / **C 取消显式长手记**；6 组跨题材/改名反事实快照（含 `FR-109` 改名跨题材变体与 `FR-095/096` 变体），**输入与参考 Rubric 严格隔离，严禁以复刻原作评分**；支持匿名盲评导出 |
| **L2** | 逐层传递追踪（Brain → 解析 → Sync → `@D0` → 正文） | 离线跑全链路干检；`--live` 时 4 场景 | 逐层比对原始素材到最终正文的信息保真点，明确区分**合理放弃/让戏/玩家改道（计通过）**与**无故失真/丢细节/强塞拉轨（计折损）** |

---

## 三、核心防偏置与安全护栏

1. **输入与答案物理隔离**：所有考题数据结构将 `snapshot`（唯一送入生产函数的输入）与 `rubric / expected`（仅评测器事后评分使用）物理拆分为不同字段，且对源自《凡人》等作品的案例统一做**改名、跨题材、改前史**处理，避免模型靠记忆原作作弊。
2. **默认离线、显式开火与硬预算刹车**：
   - 未传 `--live` 时，**0 网络请求、0 API 费用**；
   - 开启 `--live` 时，密钥**仅从本地环境变量读取**（`NDE_EVAL_API_KEY` / `NDE_EVAL_BASE_URL` / `NDE_EVAL_MODEL` / `NDE_EVAL_PROVIDER`，绝不落盘、绝不进仓库与报告）；
   - 强制要求 `--max-calls`（默认保守上限 12）与 `--budget-usd`（估算硬停阈值），超限立即中止并保留已完成结果的缓存。
3. **SHA-256 结果缓存与匿名盲评**：
   - 缓存键由 `layer + caseId + variant + provider + model + temperature + sha256(systemPrompt + userPrompt)` 决定，存于 `eval/.cache/`（已加入 `.gitignore`），重复运行零浪费；需要测随机稳定性时传 `--no-cache --repeat=N`。
   - `--blind` 模式将 A/B/C 变体输出随机打乱为 `样本 X / 样本 Y / 样本 Z`，生成纯结果盲评 Markdown（隐去手记与模型标签），答案映射表单独写入 `.key.json`，避免按手记文采打分。
4. **独立 Holdout 验收集**：`eval/datasets/holdout.ts` 存放未参与任何 Prompt 调优的保留考题，默认不混入常规回归分数，防过拟合。

---

## 四、命令行速查

```bash
# 1. 默认离线运行全量（L0 完整实跑 + L1/L2 离线快照/Prompt/负载审计，0 API 消耗）
npx tsx eval/runner.ts

# 2. 按层级或模块筛选
npx tsx eval/runner.ts --layer=l0
npx tsx eval/runner.ts --layer=l1-sync --module=a02
npx tsx eval/runner.ts --layer=l1-load
npx tsx eval/runner.ts --layer=l1-brain --variants=A,B,C --blind

# 3. 显式开启真实模型评测（密钥仅走环境变量，强制预算与调用数上限）
NDE_EVAL_PROVIDER=openai \
NDE_EVAL_BASE_URL=https://api.example.com/v1 \
NDE_EVAL_API_KEY=sk-xxx \
NDE_EVAL_MODEL=deepseek-v4.1-flash \
npx tsx eval/runner.ts --live --layer=l1-sync --max-calls=24 --budget-usd=0.50

# 4. 附带独立 Holdout 验收集 + 导出报告与失败样本
npx tsx eval/runner.ts --layer=l1-sync --include-holdout --out=eval/reports/sync-audit.md
```

---

## 五、本地工作台真模型联调代理与三层验证边界（`/api/eval/*`）

为准备下一阶段真模型实测，本地工作台（`server.ts` + `EvalPizzaFunnelPanel.tsx`）提供只读状态查询 `GET /api/eval/status` 与服务端代理 `POST /api/eval/run`，并实施以下工程护栏：

1. **同源访问控制与可选令牌保护**：拒绝 `Sec-Fetch-Site: cross-site` 与非同源 `Origin` 请求；服务端如配置环境变量 `NDE_EVAL_ACCESS_TOKEN`，则强制校验 `X-Eval-Token`（恒定时间比对）。API 密钥仅存服务端环境变量（`DEEPSEEK_API_KEY` / `GEMINI_API_KEY`），前端不提供密钥输入界面。
2. **速率与累计配额刹车**：内置滑动窗口限流（`NDE_EVAL_MAX_CALLS_PER_MIN`，默认 `8` 次/分）与小时累计上限（`NDE_EVAL_MAX_CALLS_PER_HOUR`，默认 `40` 次/时），防止误点或循环调用造成费用失控。
3. **显式目标模型与实际返回模型双记录**：工作台支持显式指定目标模型 ID（如 `deepseek-chat` 或自定义目标模型 ID），服务端与 CLI `--live` 均同时记录 `requestedModel` 与上游响应实际返回的 `actualModel`，避免别名映射导致“误以为测了目标模型”。
4. **严格区分三类验收结论**：
   - **离线确定性工程结算**（`nde-v5/*.test.ts`、`L0-01A~L0-12`、`FN-01~FN-15`）：仅证明状态机、认知隔离、前置保护与 Prompt 构造无回归；
   - **真模型语义/格式评测**（`L1-Sync` / `L1-Load` / `L1-Brain --live`）：检验真实模型是否读懂字段并稳定产出符合约束的结构化结果；
   - **文学质量与多轮正文盲评**（`L2 --live` + `--blind`）：检验长篇 RP 真实体验、人物自主性与自然度，绝不用离线回放或手写模拟输出替代。

