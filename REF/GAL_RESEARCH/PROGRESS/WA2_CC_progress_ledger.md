# 《白色相簿2》（WA2_CC_JP_full.txt）阅读进度账本与续读协议

> 机读主账本：`REF/GAL_RESEARCH/PROGRESS/WA2_CC_progress.json`
> 校验命令：`node REF/GAL_RESEARCH/scripts/gal-tool.mjs verify WA2_CC`
> 最近校验结果：**PASS**（0 漏段、0 重叠、0 指纹漂移、所有已精读单元均绑定真实精读记录文件）

---

## 一、双轨覆盖率统计（严禁混淆程序扫描与实质精读）

| 统计范围 | 总故事单元数 | 程序扫描覆盖 (`program_scanned`) | **模型实质精读 (`close_read`)** | 有效字符总数 | **实质精读字符数** | 排除非正篇桩 |
|---|---:|---:|---:|---:|---:|---:|
| **全文件（IC + CC + CODA + 外传）** | 264 | 264 (100.00%) | **6 (2.27%)** | 2,062,103 | **45,850 (2.22%)** | 5 (`9999`/`LF3`/`catch*`) |
| **CC 篇区间（`2xxx` 全部脚本）** | 125 | 125 (100.00%) | **6 (4.80%)** | 971,644 | **45,850 (4.72%)** | 0 |
| **CC 共通及早期分歧区间（`2001–2024`）** | 36 | 36 (100.00%) | **6 (16.67%)** | 270,554 | **45,850 (16.95%)** | 0 |

---

## 二、已实质精读单元明细（第一阶段试点：连续 6 单元）

| 单元 ID | 脚本与分片 | 原文行号 | 字符数 | 指纹 (SHA-256 前12位) | 归属置信度 | 阅读状态 | 精读记录 | 关键疑点与待复核摘要 |
|---|---|---|---|---:|---|---|---|---|
| `WA2-0039` | `2001.txt (1/2)` | L18303–L18619 | 5,095 | `0ec8686abb9b` | 高 | `close_read` | `READING/WA2_CC_U0039_U0040_2001.md` | L18381 被关掉的歌（2003 线索为《届かない恋》）；千晶为何知晓付属直升 |
| `WA2-0040` | `2001.txt (2/2)` | L18620–L19070 | 7,474 | `e128747e635c` | 高 | `close_read` | `READING/WA2_CC_U0039_U0040_2001.md` | 雪菜“我不唱歌”；春希偷带资料回家；丑钥匙扣流转 |
| `WA2-0041` | `2002.txt (1/2)` | L19071–L19418 | 5,626 | `12b800306028` | 高 | `close_read` | `READING/WA2_CC_U0041_U0042_2002.md` | 三年前具体背叛经过；武也设局旧事 |
| `WA2-0042` | `2002.txt (2/2)` | L19419–L19893 | 7,610 | `cc8853bddec7` | 高 | `close_read` | `READING/WA2_CC_U0041_U0042_2002.md` | 武也对依绪暗线（L19802）；《开樱 Graph》出现冬马かずさ |
| `WA2-0043` | `2003.txt (1/2)` | L19894–L20509 | 10,225 | `db1aa122b7fa` | 高 | `close_read` | `READING/WA2_CC_U0043_U0044_2003.md` | 千晶为何精准扮演雪菜并诊断春希；选项组1及 L20211/L20212 单行再分支 |
| `WA2-0044` | `2003.txt (2/2)` | L20510–L21134 | 9,820 | `5db957fb23ac` | 高 | `close_read` | `READING/WA2_CC_U0043_U0044_2003.md` | 选项组2（电话 vs 邮件）后文合流方式；雪菜“又利用了かずさ”与质疑かずさ梦想 |

---

## 三、下一阶段待续读队列（紧邻断点预览，均处于 `unread` 状态）

| 单元 ID | 脚本与分片 | 原文行号 | 字符数 | 选项行数 | 风险标记 |
|---|---|---|---:|---:|---|
| `WA2-0045` | `2004.txt` | L21135–L21352 | 3,727 | 2 | `CHOICE_BRANCH_SPLICED_NO_DELIMITER` |
| `WA2-0046` | `2005.txt` | L21353–L21984 | 10,060 | 2 | `CHOICE_BRANCH_SPLICED_NO_DELIMITER`, `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0047` | `2006.txt` | L21985–L22358 | 6,425 | 0 | `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0048` | `2007.txt (1/2)` | L22359–L22876 | 8,435 | 2 | `CHOICE_BRANCH_SPLICED_NO_DELIMITER`, `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0049` | `2007.txt (2/2)` | L22877–L23115 | 3,795 | 0 | `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |

---

## 四、后续会话断点恢复操作手册（防遗漏与防假精读 SOP）

任何后续会话继续精读时，严格执行以下 4 步：

1. **查看当前未读队列**：
   `node REF/GAL_RESEARCH/scripts/gal-tool.mjs list WA2_CC 20xx`
2. **逐单元抽取原文切片（禁止一次加载整部或超过 2 个单元）**：
   `node REF/GAL_RESEARCH/scripts/gal-tool.mjs slice WA2_CC WA2-0045`
   （或按账本中的 `startLine`–`endLine` 用 `view_file` 逐单元精读，附带前后 8 行参考上下文）。
3. **落盘精读记录**：
   在 `REF/GAL_RESEARCH/READING/` 写入对应精读文件，必须区分：原文确认事实 / 上下文解释 / 作者意图推测 / 后文待核疑点 / 开放 RP 反事实启发；若含 `CHOICE_BRANCH_SPLICED_NO_DELIMITER`，必须显式标出各互斥分支起止行号与合流点。
4. **登记进度并跑确定性核验**：
   仅将实际逐行读完的单元在 `WA2_CC_progress.json` 中标记为 `close_read` 并填入 `readingRecordPath`，然后运行：
   `node REF/GAL_RESEARCH/scripts/gal-tool.mjs verify WA2_CC`
   核验通过（`ok: true`、0 漏段、0 指纹漂移）后方可结束该批次。
