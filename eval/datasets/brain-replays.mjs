// Public fixtures for the built-in fictional BRAIN scenes. The R01/R02 keys
// identify test cases. These hand-written inputs reuse the SP_96_4 passage
// already asserted in phase2-experiments.test.ts. They contain no reports,
// full prompts, hidden analysis, or frozen requests.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const BRAIN_FIXTURE_FILE = "eval/datasets/brain-replays.mjs";

const home = `===【导演便签】===
当前主调：旧院里兄妹叙旧。
===【后台底牌与后手】===
①【底色】：日常相处。
④【热账】：沈宁只知道哥哥回来歇脚。
===【当期台前风向与引子】===
场域气压：午后草药铺满廊下竹筛。
关系与分寸：沈宁说话直，手里也没闲着。`;

const hotel = `===【导演便签】===
当前主调：核对冷链专利估值。
===【后台底牌与后手】===
④【热账】：补充实验记录还没有对外公开。
- [硬底账] HL_PATENT｜专利报价｜关联方：许岚、周叙｜诉求：核清折损｜底线：保留报价空间｜筹码：补充实验记录｜交换口：核验原始曲线｜失效条件：排他期满｜台前边界：核对数字，不代定底价｜台前状态：在场
===【当期台前风向与引子】===
场域气压：酒店套房里，两份底稿摊在桌上。
关系与分寸：许岚负责核验，周叙决定报价。`;

export const brainReplays = {
  R01_BRAIN_01: {
    sourceId: "BRAIN-01",
    refFile: "REF/R01/nde-single-brain-SB_20261218132022_fmnx-full.md",
    fixture: `${home}
1. 沈宁递来一块擦铜扣的布巾。｜适用时机：哥哥接过药箱时｜角色当下态度：嘴上数落，手上却帮着照料。`,
  },
  R01_BRAIN_02: {
    sourceId: "BRAIN-02",
    refFile: "REF/R01/nde-single-brain-SB_20261218134214_e8m9-full.md",
    fixture: `${hotel}
1. 许岚指着底价核对表旁的折损批注，问要不要按两种口径分别算一遍。｜适用时机：核价时｜角色当下态度：许岚先列两份测算，等搭档决定。
2. 东华代表问隔壁洽谈室是否空闲。｜适用时机：听见内线响起时
3. 顺着电梯口那一面，许岚提起老梁在一楼大堂吧独坐了半小时。｜适用时机：谈到中间人时
4. 扣在桌面的私人手机亮起屏幕，小研发室负责人发来两条语气紧绷的短讯——提前招标的风声已经传进实验室，对方试探着问是不是大厂打算趁机压价。｜适用时机：核价告一段落时｜角色当下态度：负责人虽着急，仍愿听完顾问的解释再报价。
5. 许岚把温水搁在窗台上。｜适用时机：暂停核对时
- [微痕] 焦点：走廊｜意象：门缝外一道影子掠过。｜载体：起身时`,
  },
  R02_BRAIN_01: {
    sourceId: "BRAIN-01",
    refFile: "REF/R02/nde-single-brain-SB_20261218163420_6t0n-full.md",
    fixture: `${home}
1. 沈宁拿布拂去药箱铜扣上的灰，看了看磕掉漆的箱角。｜适用时机：递过药箱时｜角色当下态度：手上仔细，偶尔打趣哥哥。
2. 沈宁把半筛草药挪给哥哥，请他挑掉枯叶。｜适用时机：坐下帮忙时｜角色当下态度：熟稔自在，乐得有人搭把手。
3. 沈宁比了比门框上的刻度。｜适用时机：起身时
4. 沈宁问路上遇见什么稀奇药材。｜适用时机：闲聊时
5. 沈宁张罗收药。｜适用时机：日头偏西时
- [微痕] 焦点：药箱｜意象：旧绳结泛白。｜载体：拂尘时`,
  },
  R02_BRAIN_02: {
    sourceId: "BRAIN-02",
    refFile: "REF/R02/nde-single-brain-SB_20261218163614_9ce9-full.md",
    fixture: `${hotel}
1. 许岚圈起价格表上的空栏。｜适用时机：继续核价时
2. 同层的房门打开了。｜适用时机：听见走廊动静时
3. 许岚提议到大堂吧找老梁。｜适用时机：说起电梯口的照面时
4. 同行发来一张招标日程。｜适用时机：查看消息时`,
  },
  R02_BRAIN_07: {
    sourceId: "BRAIN-07",
    refFile: "REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md",
    fixture: `===【导演便签】===
当前主调：茶室门外谈冷库排期。
===【后台底牌与后手】===
④【热账】：老梁还没说谁想租仓。
- [态势时钟] CLK_72H｜七十二小时专利窗口｜2/6｜推进中｜条件：每半日一格｜溢出：排他期满
- [硬底账] HL_DOCK_TALK｜租仓｜关联方：周叙、老梁｜诉求：核实能耗｜底线：保守客户隐私｜筹码：空仓排期｜交换口：现场勘查｜失效条件：离场｜台前边界：老梁只谈排期和能耗｜台前状态：在场
===【当期台前风向与引子】===
场域气压：码头雾起，茶室的门只开了一半。
关系与分寸：老梁愿意谈五分钟，不催周叙进门。
1. [L1] 老梁叩了叩烟盒，问要不要在门口谈。｜适用时机：留在门外时｜角色当下态度：老梁耐心等答复。
2. [L1] 老梁指了指里间的库区图。｜适用时机：进门时
3. [L2] 老梁愿意安排看仓核对能耗。｜适用时机：追问实测时｜前置：L1
4. 调度员折回来取杯子。｜适用时机：话头中断时
5. [退路] 许岚发来核价短信。｜适用时机：打算回酒店时
6. [退路] 老梁起身送客。｜适用时机：告辞时
- [微痕] 焦点：港口冷链实务链条｜意象：烟盒上的蓝黑印泥与码头冷库温控值班表封皮印色如出一辙。｜载体：望向窗台时`,
  },
};

/** @param {string} refRelPath */
export function extractRawVisibleBrainOutputFromRef(refRelPath) {
  const md = readFileSync(resolve(root, refRelPath), "utf-8").replaceAll("\r\n", "\n");
  // Require the visible-response fence directly under its heading. A missing
  // block must not accidentally select the prompt from a later appendix.
  const visible = md.match(/^### 原始可见返回[ \t]*\n(?:[ \t]*\n)*```text[ \t]*\n([\s\S]*?)\n```[ \t]*$/m);
  if (!visible?.[1].trim()) {
    throw new Error(`REF 文件 ${refRelPath} 缺少完整的「原始可见返回」文本块`);
  }
  return visible[1].trim();
}

/** @param {keyof typeof brainReplays} caseId */
export function hasArchivedReplay(caseId) {
  return existsSync(resolve(root, brainReplays[caseId].refFile));
}

/** @param {keyof typeof brainReplays} caseId */
export function readBrainReplay(caseId, archived = hasArchivedReplay(caseId)) {
  const { sourceId, refFile, fixture } = brainReplays[caseId];
  return {
    sourceId,
    refFile: archived ? refFile : BRAIN_FIXTURE_FILE + "#" + caseId,
    output: archived ? extractRawVisibleBrainOutputFromRef(refFile) : fixture,
  };
}
