# 《白色相簿2》（WA2_CC_JP_full.txt）阅读进度账本与续读协议

> 机读主账本：`REF/GAL_RESEARCH/PROGRESS/WA2_CC_progress.json`
> 校验命令：`node REF/GAL_RESEARCH/scripts/gal-tool.mjs verify WA2_CC`
> 重建索引保护机制：重复运行 `gal-tool.mjs index` **默认保护已有精读进度**，仅当来源文件、原文起止行号、SHA-256 指纹与精读记录文件均可靠对应时自动继承 `close_read`；否则保留旧记录至 `preservedUnmatchedRecords` 并将受影响新单元标记为 `needs_reverify`。
> 最近校验结果：**PASS**（0 漏段、0 重叠、0 指纹漂移、0 待核记录、所有 12 个已精读单元均绑定真实精读记录文件，且已实测重复执行 `index` 完整保留 12/12 单元）

---

## 一、双轨覆盖率统计（严禁混淆程序扫描与实质精读）

| 统计范围 | 总故事单元数 | 程序扫描覆盖 (`program_scanned`) | **模型实质精读 (`close_read`)** | 有效字符总数 | **实质精读字符数** | 排除非正篇桩 |
|---|---:|---:|---:|---:|---:|---:|
| **全文件（IC + CC + CODA + 外传）** | 264 | 264 (100.00%) | **12 (4.55%)** | 2,062,103 | **81,201 (3.94%)** | 5 (`9999`/`LF3`/`catch*`) |
| **CC 篇区间（`2xxx` 全部脚本）** | 125 | 125 (100.00%) | **12 (9.60%)** | 971,644 | **81,201 (8.36%)** | 0 |
| **CC 共通及早期分歧区间（`2001–2024`）** | 36 | 36 (100.00%) | **12 (33.33%)** | 270,554 | **81,201 (30.01%)** | 0 |

---

## 二、已实质精读单元明细（连续 12 单元：`2001.txt–2008.txt`）

| 单元 ID | 脚本与分片 | 原文行号 | 字符数 | 指纹 (SHA-256 前12位) | 归属置信度 | 阅读状态 | 精读记录 | 关键疑点与待复核摘要 |
|---|---|---|---|---:|---|---|---|---|
| `WA2-0039` | `2001.txt (1/2)` | L18303–L18619 | 5,095 | `0ec8686abb9b` | 高 | `close_read` | `READING/WA2_CC_U0039_U0040_2001.md` | L18381 被关掉的歌（2003 语境高置信度指向《届かない恋》）；千晶为何知晓付属直升 |
| `WA2-0040` | `2001.txt (2/2)` | L18620–L19070 | 7,474 | `e128747e635c` | 高 | `close_read` | `READING/WA2_CC_U0039_U0040_2001.md` | 雪菜“我不唱歌”；春希偷带资料回家；丑钥匙扣流转 |
| `WA2-0041` | `2002.txt (1/2)` | L19071–L19418 | 5,626 | `12b800306028` | 高 | `close_read` | `READING/WA2_CC_U0041_U0042_2002.md` | 三年前具体背叛经过；武也设局旧事 |
| `WA2-0042` | `2002.txt (2/2)` | L19419–L19893 | 7,610 | `cc8853bddec7` | 高 | `close_read` | `READING/WA2_CC_U0041_U0042_2002.md` | 武也对依绪暗线（已于 2007 L22962–22966 回收）；《开樱 Graph》出现冬马かずさ |
| `WA2-0043` | `2003.txt (1/2)` | L19894–L20509 | 10,225 | `db1aa122b7fa` | 高 | `close_read` | `READING/WA2_CC_U0043_U0044_2003.md` | 千晶以近似恋人姿态诊断春希“害怕回报”（演技推论待核）；选项组1及 L20211/L20212 疑似单行再分支（语境推论） |
| `WA2-0044` | `2003.txt (2/2)` | L20510–L21134 | 9,820 | `5db957fb23ac` | 高 | `close_read` | `READING/WA2_CC_U0043_U0044_2003.md` | 选项组2（电话 vs 邮件）后文差异待核；书店十倍报价试探互动；雪菜“又利用了かずさ” |
| `WA2-0045` | `2004.txt` | L21135–L21352 | 3,727 | `1852b2f53620` | 高 | `close_read` | `READING/WA2_CC_U0045_2004.md` | 选项（辞退 vs 承接）强合流；麻理双重动机并存；冬马曜子与母校取材启动 |
| `WA2-0046` | `2005.txt` | L21353–L21984 | 10,060 | `598d24f79cc5` | 高 | `close_read` | `READING/WA2_CC_U0046_2005.md` | Goodies 餐厅重逢小春；选项（送站 vs 目送）分别引爆千晶伏笔大吵与补出谷口离职隐情 |
| `WA2-0047` | `2006.txt` | L21985–L22358 | 6,425 | `176bf5847907` | 高 | `close_read` | `READING/WA2_CC_U0047_2006.md` | 孝宏补刀引爆三女误会喜剧；诹访老师回溯美化；第二音乐室黄昏安静停火 |
| `WA2-0048` | `2007.txt (1/2)` | L22359–L22876 | 8,435 | `a68ae2328616` | 高 | `close_read` | `READING/WA2_CC_U0048_U0049_2007.md` | 千晶鬼女异说与超常柔韧身体；防波堤契约；凌晨3点千晶接雪菜电话并错读“ゆきな” |
| `WA2-0049` | `2007.txt (2/2)` | L22877–L23115 | 3,795 | `abf85dabdcae` | 高 | `close_read` | `READING/WA2_CC_U0048_U0049_2007.md` | 武也×依绪前史回收；雪菜周六19:00医学部派对警讯；千晶“9900日元”低侵入陪伴 |
| `WA2-0050` | `2008.txt` | L23116–L23286 | 2,909 | `b338b8ad87bf` | 高 | `close_read` | `READING/WA2_CC_U0050_2008.md` | 麻理以具体专业审美痛批软文并拍板全盘重写；周六 Goodies/派对/重稿三线汇流 |

---

## 三、下一批次待续读队列（紧邻断点预览，均处于 `unread` 状态）

| 单元 ID | 脚本与分片 | 原文行号 | 字符数 | 选项行数 | 风险标记 |
|---|---|---|---:|---:|---|
| `WA2-0051` | `2009.txt (1/4)` | L23287–L23874 | 9,160 | 0 | `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0052` | `2009.txt (2/4)` | L23875–L24270 | 6,272 | 0 | `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0053` | `2009.txt (3/4)` | L24271–L24610 | 5,633 | 0 | `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0054` | `2009.txt (4/4)` | L24611–L25259 | 10,213 | 2 | `CHOICE_BRANCH_SPLICED_NO_DELIMITER`, `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0055` | `2010.txt` | L25260–L25572 | 5,077 | 0 | `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |
| `WA2-0056` | `2011.txt` | L25573–L25954 | 6,292 | 2 | `CHOICE_BRANCH_SPLICED_NO_DELIMITER`, `NO_INTERNAL_SCENE_BREAK_DELIMITERS` |

---

## 四、后续会话断点恢复操作手册（防遗漏与防假精读 SOP）

任何后续会话继续精读时，严格执行以下 4 步：

1. **查看当前未读队列**：
   `node REF/GAL_RESEARCH/scripts/gal-tool.mjs list WA2_CC 20xx`
2. **逐单元抽取原文切片（禁止一次加载整部或超过 2 个单元）**：
   `node REF/GAL_RESEARCH/scripts/gal-tool.mjs slice WA2_CC WA2-0051`
   （或按账本中的 `startLine`–`endLine` 用 `view_file` 逐单元精读，附带前后 8 行参考上下文）。
3. **落盘精读记录**：
   在 `REF/GAL_RESEARCH/READING/` 写入对应精读文件，严格区分：原文直接确认 / 上下文合理推论 / 作者意图推测 / 后文待核疑点 / 开放 RP 反事实观察；若含 `CHOICE_BRANCH_SPLICED_NO_DELIMITER`，显式标明缺少控制流证据，将分支起止行号与合流点标作语境重构推论。
4. **登记进度并跑确定性核验**：
   仅将实际逐行读完的单元在 `WA2_CC_progress.json` 中标记为 `close_read` 并填入真实存在的 `readingRecordPath`，然后运行：
   `node REF/GAL_RESEARCH/scripts/gal-tool.mjs verify WA2_CC`
   若需重建索引，可直接运行 `gal-tool.mjs index`（内置进度保护会自动继承匹配单元并在发生原文/切分漂移时保留旧记录并告警），核验 `ok: true` 且 `needsReverifyUnits: 0` 后方可结束该批次。
