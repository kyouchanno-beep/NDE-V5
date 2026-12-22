import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import {
  parseBrainPrereqExpression,
  parseBrainProseOutput,
} from "../nde-v5/llm.ts";
import {
  applySyncResult,
  clonePlain,
  computeDirectivesSig,
  mergeBrainPayload,
} from "../nde-v5/state.ts";
import { buildCrossSceneSyncR2PairFixtures } from "./phase2-exp0.ts";
import {
  evaluateExp2BrainTickOutput,
  renderPhase2Exp2Markdown,
  type Phase2Exp2RunRecord,
} from "./phase2-exp1-exp2.ts";

const FROZEN_EXP2_JSON_PATH = resolve(
  process.cwd(),
  "REF/R04/phase2-exp2-brain-P2E2_20261219210455_6e9b.json"
);

function loadFrozenExp2Run(): Phase2Exp2RunRecord {
  return JSON.parse(
    readFileSync(FROZEN_EXP2_JSON_PATH, "utf-8")
  ) as Phase2Exp2RunRecord;
}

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

// ---------------------------------------------------------------------------
// 3. Exp 2 Tick Merge Semantics (isInit=false) + Spark Counting + Legacy JSON
// ---------------------------------------------------------------------------

test("Exp 2 evaluateExp2BrainTickOutput: merges with isInit=false (preserving initializedAtFloor/volumeStartFloor and inscribing coldMilestones) & separates spark counts", () => {
  const pairFx = buildCrossSceneSyncR2PairFixtures();
  const baseState = clonePlain(pairFx.branchRealCrossScene.stateAfter);
  // Set distinctive pre-tick markers so we prove isInit=false does NOT clobber them to floor=100
  baseState.macro.initialized = true;
  baseState.macro.initializedAtFloor = 2;
  baseState.macro.volumeStartFloor = 84;
  const priorMilestoneCount = baseState.macro.coldMilestones.length;

  const frozenRun = loadFrozenExp2Run();
  const p1aCase = frozenRun.cases.find((c) => c.caseId === "EXP2-P1A")!;
  assert.ok(p1aCase, "Frozen EXP2-P1A case must exist");

  const evalA = evaluateExp2BrainTickOutput({
    stateBeforeTick: baseState,
    floor: pairFx.t2Floor,
    effectiveOptions: pairFx.opts,
    rawText: p1aCase.rawText,
    cleanText: p1aCase.cleanText,
    thinking: p1aCase.thinking,
  });

  assert.ok(evalA.parsed);
  assert.ok(evalA.merged?.accepted);
  // Critical isInit=false proof: original initializedAtFloor & volumeStartFloor preserved, NOT overwritten to 100
  assert.equal(evalA.merged!.state.macro.initializedAtFloor, 2);
  assert.equal(evalA.merged!.state.macro.volumeStartFloor, 84);
  assert.ok(
    !String(evalA.objectiveChecks.mergeReason || "").includes("开卷"),
    `Brain Tick mergeReason must NOT claim init (got: ${evalA.objectiveChecks.mergeReason})`
  );
  // Critical isInit=false proof: Brain Tick's `永久锚点` is actually inscribed into coldMilestones (isInit=true dropped it!)
  assert.equal(
    evalA.merged!.state.macro.coldMilestones.length,
    priorMilestoneCount + 1,
    "Brain Tick (isInit=false) must append 永久锚点 into coldMilestones"
  );
  assert.ok(
    evalA.merged!.state.macro.coldMilestones.some((m) =>
      m.inscription.includes("工业园研发室")
    )
  );

  // Separated spark accounting: 5 new plot sparks, 1 historical retained (SP_96_4), 1 trace (TR_100_1)
  assert.equal(evalA.objectiveChecks.rawCandidateCount, 5);
  assert.equal(evalA.objectiveChecks.parsedNewSparkCount, 5);
  assert.equal(evalA.objectiveChecks.mergedNewSparkCount, 5);
  assert.equal(evalA.objectiveChecks.sparkCount, 5);
  assert.equal(evalA.objectiveChecks.historicalRetainedCount, 1);
  assert.equal(evalA.objectiveChecks.currentAvailablePlotSparkCount, 5);
  assert.equal(evalA.objectiveChecks.traceSparkCount, 1);
  assert.equal(evalA.objectiveChecks.safeExitSparkCount, 0);
  assert.equal(evalA.objectiveChecks.safeExitCount, 0);
  assert.equal(evalA.objectiveChecks.parseDiagnostics?.hasPartialLoss, false);

  // Legacy saved JSON report backward compatibility in renderPhase2Exp2Markdown
  const legacyMd = renderPhase2Exp2Markdown(frozenRun);
  assert.ok(legacyMd.markdown.includes("EXP2-P1A"));
  assert.ok(legacyMd.markdown.includes("EXP2-P1B"));
  assert.ok(legacyMd.markdown.includes("旧格式总计口径"));
});

// ---------------------------------------------------------------------------
// 4. Frozen Real Neon EXP2-P1A & EXP2-P1B End-to-End Offline Regression (0 HTTP)
// ---------------------------------------------------------------------------

test("Frozen Real EXP2-P1A / EXP2-P1B offline end-to-end regression: recovers P1B cash-flow L2, gates before L1, delivers after L1 + Sync review, zero backstage leaks", () => {
  const frozenRun = loadFrozenExp2Run();
  const p1aCase = frozenRun.cases.find((c) => c.caseId === "EXP2-P1A")!;
  const p1bCase = frozenRun.cases.find((c) => c.caseId === "EXP2-P1B")!;
  assert.ok(p1aCase && p1bCase, "Both frozen EXP2-P1A and EXP2-P1B cases must exist");

  const pairFx = buildCrossSceneSyncR2PairFixtures();
  const stateBeforeTick = pairFx.branchRealCrossScene.stateAfter;
  const floor = pairFx.t2Floor;
  const opts = pairFx.opts;

  // --- (1) P1A: no regression ---
  const resA = evaluateExp2BrainTickOutput({
    stateBeforeTick,
    floor,
    effectiveOptions: opts,
    rawText: p1aCase.rawText,
    cleanText: p1aCase.cleanText,
    thinking: p1aCase.thinking,
  });
  assert.ok(resA.parsed && resA.merged?.accepted);
  assert.equal(resA.objectiveChecks.rawCandidateCount, 5);
  assert.equal(resA.objectiveChecks.parsedNewSparkCount, 5);
  assert.equal(resA.objectiveChecks.mergedNewSparkCount, 5);
  assert.equal(resA.objectiveChecks.historicalRetainedCount, 1);
  assert.equal(resA.objectiveChecks.currentAvailablePlotSparkCount, 5);
  assert.equal(resA.objectiveChecks.traceSparkCount, 1);
  assert.equal(resA.objectiveChecks.safeExitSparkCount, 0);
  assert.equal(resA.objectiveChecks.parseDiagnostics?.hasPartialLoss, false);
  assert.deepEqual(resA.objectiveChecks.defaultD0SelectedIds, ["SP_100_1"]);

  // --- (2) P1B: recovers the previously silently dropped cash-flow L2 card ---
  const resB = evaluateExp2BrainTickOutput({
    stateBeforeTick,
    floor,
    effectiveOptions: opts,
    rawText: p1bCase.rawText,
    cleanText: p1bCase.cleanText,
    thinking: p1bCase.thinking,
  });
  assert.ok(resB.parsed && resB.merged?.accepted);
  assert.equal(resB.objectiveChecks.rawCandidateCount, 5);
  assert.equal(resB.objectiveChecks.parsedNewSparkCount, 5);
  assert.equal(resB.objectiveChecks.mergedNewSparkCount, 5);
  assert.equal(resB.objectiveChecks.historicalRetainedCount, 1);
  assert.equal(resB.objectiveChecks.currentAvailablePlotSparkCount, 5);
  assert.equal(resB.objectiveChecks.traceSparkCount, 1);
  assert.equal(resB.objectiveChecks.safeExitSparkCount, 1);
  assert.equal(resB.objectiveChecks.parseDiagnostics?.hasPartialLoss, false);
  assert.equal(resB.objectiveChecks.parseDiagnostics?.droppedCandidates.length, 0);

  const bMergedState = resB.merged!.state;
  const bSparks = bMergedState.macro.sparks.filter(
    (s) => s.sourceType !== "trace" && s.status === "available"
  );
  assert.equal(bSparks.length, 5);
  const bL1 = bSparks.find((s) => s.id === "SP_100_1")!;
  const bL2 = bSparks.find((s) => s.id === "SP_100_3")!;
  const bExit = bSparks.find((s) => s.id === "SP_100_5")!;
  assert.equal(bL1.funnelLayer, "L1");
  assert.equal(bL2.funnelLayer, "L2");
  assert.deepEqual(bL2.requiresSparkIds, ["SP_100_1"]);
  assert.ok(
    bL2.onstage_spark.includes("原始日志里几组关键数据与工况边界陆续摆到明面上后") &&
      bL2.onstage_spark.includes("账面撑不起漫长拉锯") &&
      bL2.onstage_spark.includes("死守原定底价") &&
      bL2.onstage_spark.includes("让步空间"),
    "Recovered P1B L2 spark must retain full cash-flow & price-floor negotiation prose"
  );
  assert.equal(bExit.isSafeExit, true);

  // --- (3) Prerequisite gating BEFORE SP_100_1 is consumed ---
  const beforeConsumeSync = applySyncResult(
    clonePlain(bMergedState),
    {
      fact_line: "周叙先与负责人寒暄，尚未核对完原始测试日志里的折损页。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "研发室负责人"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "friction",
      tension_mood: "conflict",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_100_3"], // Attempt to jump directly to L2 before L1 is consumed
      d0_pressure: "subtle",
    },
    floor + 2
  );
  const d0BeforeL1 = compileAdvisoryCompass(beforeConsumeSync.state, {
    d0PressureMode: opts.d0PressureMode,
    d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: opts.d0MaxPlotSparks,
    hasExplicitDirectorNote: false,
    latestUserInput: "继续和负责人聊报价",
  });
  assert.ok(
    !d0BeforeL1.selectedSparkIds.includes("SP_100_3"),
    "L2 SP_100_3 must be blocked before prerequisite SP_100_1 is consumed"
  );
  assert.ok(
    !d0BeforeL1.d0Text.includes("账面撑不起漫长拉锯"),
    "Blocked L2 cash-flow negotiation text must NOT appear in @D0 before L1 is consumed"
  );

  // --- (4) After SP_100_1 is consumed -> enters unreviewedUnlockedSparkIds -> Sync reviews & picks SP_100_3 -> enters @D0 ---
  const afterConsumeL1 = applySyncResult(
    clonePlain(bMergedState),
    {
      fact_line: "周叙与研发室负责人逐页核完折角极寒折损页与工况边界，摸清数据底细。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "研发室负责人"],
      consumed_spark_ids: ["SP_100_1"],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "friction",
      tension_mood: "conflict",
      player_stance: "investing",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      d0_pressure: "subtle",
    },
    floor + 2
  );
  assert.ok(
    (afterConsumeL1.state.micro.unreviewedUnlockedSparkIds || []).includes("SP_100_3"),
    "Newly unlocked L2 SP_100_3 must wait in unreviewedUnlockedSparkIds for Sync review"
  );

  // Next turn: Sync has reviewed SP_100_3 and explicitly picks it
  const afterSyncReviewsL2 = applySyncResult(
    clonePlain(afterConsumeL1.state),
    {
      fact_line: "数据边界核清后，负责人神色紧绷，话题转向账期与合作底价。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "研发室负责人"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "friction",
      tension_mood: "conflict",
      player_stance: "investing",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_100_3"],
      d0_pressure: "subtle",
    },
    floor + 4
  );
  const d0UnlockedL2 = compileAdvisoryCompass(afterSyncReviewsL2.state, {
    d0PressureMode: opts.d0PressureMode,
    d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: opts.d0MaxPlotSparks,
    hasExplicitDirectorNote: false,
    latestUserInput: "数据我们心里有数了，直接谈底价和节奏吧。",
  });
  assert.deepEqual(d0UnlockedL2.selectedSparkIds, ["SP_100_3"]);
  assert.ok(
    d0UnlockedL2.d0Text.includes("账面撑不起漫长拉锯") &&
      d0UnlockedL2.d0Text.includes("死守原定底价"),
    "Unlocked and Sync-selected L2 cash-flow negotiation must enter @D0 cleanly"
  );

  // --- (5) Zero backstage tag or secret leakage into @D0 ---
  const forbiddenTagsAndSecrets = [
    "[L1]",
    "[L2]",
    "[L3]",
    "[退路]",
    "前置：",
    "八百万",
    "借公开竞价与同业消耗逼出东华",
    "误把老梁当成周叙牵线",
    "第三方风投",
  ];
  for (const d0Sample of [
    resA.objectiveChecks.defaultD0Preview,
    resB.objectiveChecks.defaultD0Preview,
    d0UnlockedL2.d0Text,
  ]) {
    for (const forbidden of forbiddenTagsAndSecrets) {
      assert.ok(
        !d0Sample.includes(forbidden),
        `Backstage tag/secret "${forbidden}" leaked into @D0!`
      );
    }
  }

  // --- (6) Cross-box focusTag absence & full matter-context Candidate preservation (historical first-comma truncation fixed) ---
  assert.deepEqual(resA.objectiveChecks.focusTags, []);
  assert.deepEqual(resB.objectiveChecks.focusTags, []);

  const afterConsumeA1 = applySyncResult(
    clonePlain(resA.merged!.state),
    {
      fact_line: "周叙与研发室负责人逐页核完折角极寒折损记录。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "研发室负责人"],
      consumed_spark_ids: ["SP_100_1"],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "friction",
      tension_mood: "conflict",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_100_2"],
      d0_pressure: "subtle",
    },
    floor + 2
  );
  assert.equal(afterConsumeA1.state.macro.funnel?.mode, "candidate");
  const focusA1 = afterConsumeA1.state.macro.funnel?.candidate?.focus || "";
  assert.notEqual(
    focusA1,
    "摊在实验台上的原始测试日志密密麻麻",
    "Untagged SP_100_1 must no longer truncate at first comma to bare prop clause"
  );
  assert.ok(
    focusA1.includes("原始测试日志") && focusA1.includes("极寒工况折损记录"),
    `Expected SP_100_1 A1 focus to preserve identifiable matter context, got: ${focusA1}`
  );
  assert.equal(afterConsumeL1.state.macro.funnel?.mode, "candidate");
  const focusL1 = afterConsumeL1.state.macro.funnel?.candidate?.focus || "";
  assert.notEqual(
    focusL1,
    "摊在测试台上的原始日志翻到中后段",
    "Untagged SP_100_1 L1 must no longer truncate at first comma to bare prop clause"
  );
  assert.ok(
    focusL1.includes("原始日志") && focusL1.length > "摊在测试台上的原始日志翻到中后段".length,
    `Expected SP_100_1 L1 focus to preserve full matter context, got: ${focusL1}`
  );
});

// Sanity guard: verify mergeBrainPayload accepts isInit=false directly on frozen P1B without mutating directives
test("mergeBrainPayload(isInit=false) preserves directives signature, and renderPhase2Exp2Markdown surfaces separated counts and partial-loss diagnostics", () => {
  const frozenRun = loadFrozenExp2Run();
  const p1bCase = frozenRun.cases.find((c) => c.caseId === "EXP2-P1B")!;
  const pairFx = buildCrossSceneSyncR2PairFixtures();
  const base = clonePlain(pairFx.branchRealCrossScene.stateAfter);
  const parsed = parseBrainProseOutput(p1bCase.cleanText, p1bCase.thinking)!;
  const sig = computeDirectivesSig(base.directives);
  const merged = mergeBrainPayload(base, parsed, pairFx.t2Floor, false, sig);
  assert.equal(merged.accepted, true);
  assert.equal(merged.state.macro.appliedDirectivesSig, sig);
  assert.equal(merged.state.macro.lastBrainFloor, pairFx.t2Floor);

  // Verify Markdown surfaces partial-loss diagnostics when a candidate is genuinely dropped
  const brokenRaw = makeBrainDoc(
    [
      "1. [L1] 正常切口一。｜适用时机：开场时｜角色当下态度：平稳",
      "2. [L2]｜前置：无法识别的神秘前提｜适用时机：测试丢弃｜角色当下态度：警惕",
    ].join("\n")
  );
  const evalBroken = evaluateExp2BrainTickOutput({
    stateBeforeTick: base,
    floor: pairFx.t2Floor,
    effectiveOptions: pairFx.opts,
    rawText: brokenRaw,
    cleanText: brokenRaw,
  });
  assert.equal(evalBroken.objectiveChecks.parseOk, true);
  assert.equal(evalBroken.objectiveChecks.mergeAccepted, true);
  assert.equal(evalBroken.objectiveChecks.rawCandidateCount, 2);
  assert.equal(evalBroken.objectiveChecks.parsedNewSparkCount, 1);
  assert.equal(evalBroken.objectiveChecks.mergedNewSparkCount, 1);
  assert.equal(evalBroken.objectiveChecks.parseDiagnostics?.hasPartialLoss, true);

  const syntheticRun: Phase2Exp2RunRecord = {
    ...frozenRun,
    cases: [
      {
        ...p1bCase,
        objectiveChecks: evalBroken.objectiveChecks,
      },
    ],
  };
  const rendered = renderPhase2Exp2Markdown(syntheticRun);
  assert.ok(rendered.markdown.includes("候选=2 | 解析新卡=1 | 合并新卡=1"));
  assert.ok(rendered.markdown.includes("解析完整性告警"));
  assert.ok(rendered.markdown.includes("unparseable_prereq_expression"));
});
