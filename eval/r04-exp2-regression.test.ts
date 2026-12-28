import assert from "node:assert/strict";
import test from "node:test";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import {
  parseBrainPrereqExpression,
  parseBrainProseOutput,
} from "../nde-v5/llm.ts";
import {
  applySyncResult,
  computeDirectivesSig,
} from "../nde-v5/state.ts";
import { buildCrossSceneSyncR2PairFixtures } from "./phase2-exp0.ts";
import { evaluateExp2BrainTickOutput } from "./phase2-exp1-exp2.ts";

function makeBrainDoc(onstageBody: string, extraPre = ""): string {
  return [
    "《幕后编剧手记》",
    "1. 判局面与现场：",
    "  1. 内部推演条目一，绝不应计入台前切口候选。",
    "  2. 内部推演条目二，绝不应计入台前切口候选。",
    extraPre,
    "===【导演便签】===",
    "卷名：测试卷",
    "潮汐：涨潮发酵",
    "当前主调：测试解析完整性与前置语法边界。",
    "永久锚点：测试锚点一。",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：测试红线。",
    "④【各方力场、热账与演化条件】：",
    "- 1. 后台编号条目一，绝不应计入台前切口候选。",
    "- 2. 后台编号条目二，绝不应计入台前切口候选。",
    "===【当期台前风向与引子】===",
    "场域气压：室内灯光沉静，节奏平稳。",
    "关系与分寸：双方保留基本礼节与试探边界。",
    onstageBody,
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// 1. Generic Prerequisite Grammar Unit Tests (Zero Plot Keywords)
// ---------------------------------------------------------------------------

test("parseBrainPrereqExpression: parses pure & prefix-prose prerequisite forms without swallowing body numbers", () => {
  // Pure prerequisite expressions
  assert.deepEqual(parseBrainPrereqExpression("L1"), {
    valid: true,
    tokens: ["L1"],
    remainder: "",
  });
  assert.deepEqual(parseBrainPrereqExpression("#1+#2"), {
    valid: true,
    tokens: ["#1", "#2"],
    remainder: "",
  });
  assert.deepEqual(parseBrainPrereqExpression("#1、#2"), {
    valid: true,
    tokens: ["#1", "#2"],
    remainder: "",
  });
  assert.deepEqual(parseBrainPrereqExpression("1, 2"), {
    valid: true,
    tokens: ["1", "2"],
    remainder: "",
  });
  assert.deepEqual(parseBrainPrereqExpression("SP_100_1 + SP_100_2"), {
    valid: true,
    tokens: ["SP_100_1", "SP_100_2"],
    remainder: "",
  });
  assert.deepEqual(parseBrainPrereqExpression("＃1 和 ＃2"), {
    valid: true,
    tokens: ["#1", "#2"],
    remainder: "",
  });

  // Adjacent prefix + prose body (legacy pipe form)
  assert.deepEqual(
    parseBrainPrereqExpression("L1 桌案上的旧账本翻到后半页时露出半张批注"),
    {
      valid: true,
      tokens: ["L1"],
      remainder: "桌案上的旧账本翻到后半页时露出半张批注",
    }
  );
  assert.deepEqual(
    parseBrainPrereqExpression("#1+#2 推开暗门后冷风扑面而来"),
    {
      valid: true,
      tokens: ["#1", "#2"],
      remainder: "推开暗门后冷风扑面而来",
    }
  );
  assert.deepEqual(
    parseBrainPrereqExpression("#1、#2 72小时内若未签字则自动失效"),
    {
      valid: true,
      tokens: ["#1", "#2"],
      remainder: "72小时内若未签字则自动失效",
    }
  );
  // Bare prose digit separated by whitespace must NOT be swallowed as a second prereq token
  assert.deepEqual(
    parseBrainPrereqExpression("L1 3 天内不给出答复便另寻合作方"),
    {
      valid: true,
      tokens: ["L1"],
      remainder: "3 天内不给出答复便另寻合作方",
    }
  );
  // Word glued to L2 (e.g. "L2级报警") must NOT be swallowed
  assert.deepEqual(
    parseBrainPrereqExpression("L1 L2级告警灯在控制台边缘闪了一下"),
    {
      valid: true,
      tokens: ["L1"],
      remainder: "L2级告警灯在控制台边缘闪了一下",
    }
  );
  // Chinese prose starting with "和" after space must stay prose
  assert.deepEqual(
    parseBrainPrereqExpression("L1 和掌柜核对完最后两页单据后"),
    {
      valid: true,
      tokens: ["L1"],
      remainder: "和掌柜核对完最后两页单据后",
    }
  );

  // Invalid / unparseable prerequisite expressions MUST be rejected (never blindly treated as prose)
  assert.equal(parseBrainPrereqExpression("需要先拿到铜钥匙").valid, false);
  assert.equal(parseBrainPrereqExpression("L9 神秘前置测试").valid, false);
  assert.equal(parseBrainPrereqExpression("L1 + 神秘条件 正文开始").valid, false);
  assert.equal(parseBrainPrereqExpression("L1+神秘条件 正文开始").valid, false);
  assert.equal(parseBrainPrereqExpression("#1、未知前提").valid, false);
  assert.equal(parseBrainPrereqExpression("1. 误写序号正文").valid, false);
  assert.equal(
    parseBrainPrereqExpression("L1 带尾随正文", { allowTrailingProse: false }).valid,
    false
  );
});

test("parseBrainProseOutput: supports recommended [L2][前置：...] and legacy [L2]｜前置：... forms, rejects unparseable prereqs from leaking as prose", () => {
  const raw = makeBrainDoc(
    [
      "1. [L1] 掌柜翻开泛黄的账册核对第一批货单。｜适用时机：对账开始时｜角色当下态度：务实谨慎",
      "2. [L1] 伙计端来一盏新茶，顺口提了句外头风声紧。｜适用时机：稍作停顿时｜角色当下态度：话只说半句",
      "3. [L2][前置：L1] 核对完第一批货单后，掌柜压低声音谈起账期压力。｜适用时机：货单看清后｜角色当下态度：想早点落袋",
      "4. [L2]｜前置：#1+#2 72小时内若不敲定交期，南岸仓位就要空转。｜适用时机：两件事都明朗后｜角色当下态度：神色紧绷",
      "5. [L2]｜前置：L1｜抽屉里另压着一份未经誊抄的原始交割单。｜适用时机：追问实据时｜角色当下态度：略有保留",
      "6. [L2]｜[前置：1, 2] 账房门外传来脚步声，有人顺路打听回款进度。｜适用时机：谈及账期时｜角色当下态度：暂不表态",
      "7. [L2] 门闩发出轻响，对方试探性问起底价空间。｜前置：#1、#2｜适用时机：陷入僵持时｜角色当下态度：留有余地",
    ].join("\n")
  );

  const parsed = parseBrainProseOutput(raw);
  assert.ok(parsed);
  assert.equal(parsed.sparks?.length, 7);
  assert.equal(parsed.parse_diagnostics?.rawCandidateCount, 7);
  assert.equal(parsed.parse_diagnostics?.parsedPlotSparkCount, 7);
  assert.equal(parsed.parse_diagnostics?.hasPartialLoss, false);
  assert.equal(parsed.parse_diagnostics?.droppedCandidates.length, 0);

  assert.deepEqual(parsed.sparks![2].requires_spark_ids, ["L1"]);
  assert.ok(parsed.sparks![2].onstage_spark.startsWith("核对完第一批货单后"));

  assert.deepEqual(parsed.sparks![3].requires_spark_ids, ["#1", "#2"]);
  assert.ok(parsed.sparks![3].onstage_spark.startsWith("72小时内若不敲定交期"));

  assert.deepEqual(parsed.sparks![4].requires_spark_ids, ["L1"]);
  assert.ok(parsed.sparks![4].onstage_spark.startsWith("抽屉里另压着一份"));

  assert.deepEqual(parsed.sparks![5].requires_spark_ids, ["1", "2"]);
  assert.ok(parsed.sparks![5].onstage_spark.startsWith("账房门外传来脚步声"));

  assert.deepEqual(parsed.sparks![6].requires_spark_ids, ["#1", "#2"]);
  assert.ok(parsed.sparks![6].onstage_spark.startsWith("门闩发出轻响"));

  // Unparseable prerequisite expression must NOT be turned into prose body
  const badPrereqRaw = makeBrainDoc(
    [
      "1. [L1] 正常第一张切口正文。｜适用时机：开场时｜角色当下态度：平静",
      "2. [L2]｜前置：需要先完成某个神秘条件｜适用时机：条件满足后｜角色当下态度：警惕",
      "3. [L2] 正常正文但带无效前置。｜前置：未知神秘前提｜适用时机：对谈中｜角色当下态度：克制",
      "4. [L2]｜前置：L1｜适用时机：仅有元数据没有正文｜角色当下态度：无正文",
    ].join("\n")
  );

  const parsedBad = parseBrainProseOutput(badPrereqRaw);
  assert.ok(parsedBad);
  assert.equal(parsedBad.sparks?.length, 2, "Card #2 (unparseable prereq, no prose) and #4 (empty body) must be dropped, NOT passed through as prose");
  assert.equal(parsedBad.parse_diagnostics?.rawCandidateCount, 4);
  assert.equal(parsedBad.parse_diagnostics?.parsedPlotSparkCount, 2);
  assert.equal(parsedBad.parse_diagnostics?.hasPartialLoss, true);
  assert.equal(parsedBad.parse_diagnostics?.droppedCandidates.length, 2);

  const drop2 = parsedBad.parse_diagnostics!.droppedCandidates[0];
  assert.equal(drop2.candidateIndex, 2);
  assert.equal(drop2.marker, "2.");
  assert.equal(drop2.reason, "unparseable_prereq_expression");
  assert.equal(drop2.invalidPrereqRaw, "需要先完成某个神秘条件");

  const drop4 = parsedBad.parse_diagnostics!.droppedCandidates[1];
  assert.equal(drop4.candidateIndex, 4);
  assert.equal(drop4.marker, "4.");
  assert.equal(drop4.reason, "empty_body_after_metadata");
  assert.deepEqual(drop4.parsedPrereqs, ["L1"]);

  // Card #3 kept its legitimate body prose, did NOT leak invalid prereq into prose or requires_spark_ids, and flagged invalidPrereqs
  const kept3 = parsedBad.sparks![1];
  assert.equal(kept3.onstage_spark, "正常正文但带无效前置。");
  assert.equal(kept3.requires_spark_ids, undefined);
  assert.ok(
    parsedBad.parse_diagnostics!.invalidPrereqs.some(
      (n) => n.candidateIndex === 3 && n.cardKept === true && n.rawPrereq === "未知神秘前提"
    )
  );
  assert.ok(parsedBad.parse_diagnostics!.warnings.length >= 3);
});

// ---------------------------------------------------------------------------
// 2. Partial-Loss Diagnostics False-Positive Immunity Tests
// ---------------------------------------------------------------------------

test("parse_diagnostics: never miscounts director notes, backstage numbering, [微痕], multiline continuations, or legal empty boxes", () => {
  // 2a. Multi-line spark body + bulleted sub-attributes + multiline [微痕] + numbered backstage/notes
  const multiLineRaw = makeBrainDoc(
    [
      "1. 第一张切口的第一行正文。",
      "这是同一张切口的第二行续写正文，绝不应被误算作新候选或丢失。",
      "- 适用时机：两人安静对坐时",
      "- 角色当下态度：保持礼貌观察",
      "2. 第二张切口正文。｜适用时机：切换话题时｜角色当下态度：略微松弛",
      "- [微痕]",
      "  - 焦点：窗边旧印",
      "  - 意象：窗台木沿留着半道发黑的茶渍。",
      "  - 载体：抬头望向窗外时自然扫见",
    ].join("\n")
  );
  const parsedMulti = parseBrainProseOutput(multiLineRaw);
  assert.ok(parsedMulti);
  assert.equal(parsedMulti.sparks?.length, 2);
  assert.ok(parsedMulti.sparks![0].onstage_spark.includes("第二行续写正文"));
  assert.ok(parsedMulti.ambient_trace?.motif.includes("发黑的茶渍"));
  assert.equal(parsedMulti.parse_diagnostics?.rawCandidateCount, 2);
  assert.equal(parsedMulti.parse_diagnostics?.parsedPlotSparkCount, 2);
  assert.equal(parsedMulti.parse_diagnostics?.droppedCandidates.length, 0);
  assert.equal(parsedMulti.parse_diagnostics?.invalidPrereqs.length, 0);
  assert.equal(parsedMulti.parse_diagnostics?.hasPartialLoss, false);
  assert.equal(parsedMulti.parse_diagnostics?.explicitEmptyBox, false);

  // 2b. Legal explicit-empty card box ("暂无新切口" / "- 本轮暂不递卡")
  for (const emptySentinel of ["暂无新切口", "1. 暂无新切口（高潮留白）", "- 本轮暂不递卡"]) {
    const emptyRaw = makeBrainDoc(emptySentinel);
    const parsedEmpty = parseBrainProseOutput(emptyRaw);
    assert.ok(parsedEmpty);
    assert.deepEqual(parsedEmpty.sparks, []);
    assert.equal(parsedEmpty.parse_diagnostics?.explicitEmptyBox, true);
    assert.equal(parsedEmpty.parse_diagnostics?.rawCandidateCount, 0);
    assert.equal(parsedEmpty.parse_diagnostics?.parsedPlotSparkCount, 0);
    assert.equal(parsedEmpty.parse_diagnostics?.droppedCandidates.length, 0);
    assert.equal(parsedEmpty.parse_diagnostics?.hasPartialLoss, false);
  }
});

test("Exp 2 synthetic Tick: preserve context, diagnose dropped cards, and deliver L2 only after L1 and Sync review", () => {
  const rawText = makeBrainDoc([
    "1. [L1] 台灯下的试样袋里，塞着一张贴错编号的底片。｜适用时机：检查试样时｜角色当下态度：等人复核",
    "2. [L2][前置：#1] 找到编号对应的旧底稿，纸背有另一版图案。｜适用时机：编号确认后｜角色当下态度：想听意见",
    "3. [退路] 留下杯热茶，明早再谈。｜适用时机：想休息时｜角色当下态度：体谅",
    "4. [L2]｜前置：未知条件｜适用时机：无正文｜角色当下态度：无",
    "- [微痕]",
    "  - 焦点：杯底",
    "  - 意象：桌上留着一圈茶印。",
    "  - 载体：收拾时",
  ].join("\n"));
  const { branchRealCrossScene, opts, t2Floor } = buildCrossSceneSyncR2PairFixtures();
  const base = branchRealCrossScene.stateAfter;
  base.macro.initializedAtFloor = 2;
  base.macro.volumeStartFloor = 84;
  const { merged, objectiveChecks: checks } = evaluateExp2BrainTickOutput({
    stateBeforeTick: base,
    floor: t2Floor,
    effectiveOptions: opts,
    rawText,
  });
  assert.ok(merged?.accepted);
  const { macro } = merged.state;
  assert.equal(macro.initializedAtFloor, 2);
  assert.equal(macro.volumeStartFloor, 84);
  assert.equal(macro.lastBrainFloor, 100);
  assert.equal(macro.appliedDirectivesSig, computeDirectivesSig(base.directives));
  assert.equal(macro.coldMilestones.length, base.macro.coldMilestones.length + 1);
  assert.ok(macro.coldMilestones.at(-1)?.inscription.includes("测试锚点一"));
  assert.equal(checks.rawCandidateCount, 4);
  assert.equal(checks.parsedNewSparkCount, 3);
  assert.equal(checks.mergedNewSparkCount, 3);
  assert.equal(checks.historicalRetainedCount, 1);
  assert.equal(checks.currentAvailablePlotSparkCount, 3);
  assert.equal(checks.traceSparkCount, 1);
  assert.equal(checks.safeExitSparkCount, 1);
  assert.equal(checks.parseDiagnostics?.hasPartialLoss, true);
  assert.equal(checks.parseDiagnostics?.droppedCandidates[0]?.reason, "unparseable_prereq_expression");
  assert.deepEqual(checks.defaultD0SelectedIds, ["SP_100_1"]);
  assert.deepEqual(macro.sparks.find((s) => s.id === "SP_100_2")?.requiresSparkIds, ["SP_100_1"]);

  const pickL2 = {
    fact_line: "我问起图案的另一稿。",
    consumed_spark_ids: [],
    intensity: "calm" as const,
    next_stage_mode: "play_picks" as const,
    d0_pick_ids: ["SP_100_2"],
  };
  const blocked = applySyncResult(merged.state, pickL2, t2Floor + 2);
  const before = compileAdvisoryCompass(blocked.state, opts);
  assert.ok(!before.selectedSparkIds.includes("SP_100_2"));
  assert.ok(!before.d0Text.includes("另一版图案"));

  const consumed = applySyncResult(merged.state, {
    ...pickL2,
    fact_line: "我核对了试样袋上的底片编号。",
    consumed_spark_ids: ["SP_100_1"],
    d0_pick_ids: [],
  }, t2Floor + 2);
  assert.deepEqual(consumed.state.micro.unreviewedUnlockedSparkIds, ["SP_100_2"]);
  const reviewed = applySyncResult(consumed.state, pickL2, t2Floor + 4);
  const after = compileAdvisoryCompass(reviewed.state, opts);
  assert.deepEqual(after.selectedSparkIds, ["SP_100_2"]);
  assert.ok(after.d0Text.includes("另一版图案"));
  for (const text of [checks.defaultD0Preview, before.d0Text, after.d0Text]) {
    assert.ok(!text.includes("后台编号条目"));
    assert.ok(!text.includes("前置："));
    assert.ok(!text.includes("[L2]"));
  }
});
