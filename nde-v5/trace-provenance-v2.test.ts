import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { L1_BRAIN_EVAL_CASES } from "../eval/datasets/l1-brain-snapshots";
import { parseBrainProseOutput, validateBrainCommitPayload } from "./llm";
import {
  applySyncResult,
  buildDiagnosticReportMarkdown,
  buildTraceProseProvenance,
  clonePlain,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  mergeBrainPayload,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "./state";
import { compileAdvisoryCompass } from "./firewall";
import {
  applyTracePayoffs,
  migrateV532StateFields,
  migrateV533StateFields,
  selectTailConditionalOperators,
} from "./funnel";
import {
  assessTraceProseRefVisibility,
  buildBrainTickPrompt,
  buildDeliveredProseVisibility,
  buildSyncPrompt,
  buildWritersRoomPrompt,
  enforcePromptSectionBudget,
  formatPlantedTracesForPrompt,
} from "./prompts";
import {
  buildEvalSnapshotV1,
  validateAndHydrateEvalSnapshotV1,
} from "./snapshot-export";
import { NdeV5Orchestrator } from "./orchestrator";
import type { HarvestedContext, NdeV5State, SparkItem } from "./types";

function loadTeahouse88tcF102State(): {
  state: NdeV5State;
  ctx: HarvestedContext;
  traceSpark: SparkItem;
} {
  const mdPath = path.resolve(
    process.cwd(),
    "REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md"
  );
  const rawMd = fs.readFileSync(mdPath, "utf8");
  const lines = rawMd.split(/\r?\n/);
  const brainProse = lines.slice(162, 201).join("\n");
  const parsed = parseBrainProseOutput(brainProse);
  assert.ok(parsed, "Real 88tc Brain prose output must parse cleanly");
  const val = validateBrainCommitPayload(parsed, { isInit: false });
  assert.equal(val.ok, true, `88tc payload validation failed: ${val.reason || ""}`);

  const brain07 = L1_BRAIN_EVAL_CASES.find((c) => c.id === "BRAIN-07");
  assert.ok(brain07 && brain07.snapshot.ctx, "BRAIN-07 snapshot & ctx must exist");
  const merged = mergeBrainPayload(clonePlain(brain07.snapshot.state), parsed, 102, false);
  assert.equal(merged.accepted, true, `88tc F102 merge failed: ${merged.reason || ""}`);

  const traceSpark = merged.state.macro.sparks.find((s) => s.sourceType === "trace");
  assert.ok(traceSpark, "Merged F102 box must contain TR_102_1 trace spark");
  assert.equal(traceSpark.id, "TR_102_1");
  return {
    state: saveFloorCheckpoint(merged.state, 102, 0),
    ctx: clonePlain(brain07.snapshot.ctx),
    traceSpark,
  };
}

function makeCtxWithFloor(
  baseCtx: HarvestedContext,
  turns: Array<{
    floor: number;
    role: "user" | "assistant";
    text: string;
    swipeId?: number;
    summary?: string;
    wasTruncated?: boolean;
  }>,
  lastFloor: number
): HarvestedContext {
  const next = clonePlain(baseCtx);
  next.lastFloor = lastFloor;
  next.totalFloors = lastFloor + 1;
  next.recentTurns = turns.map((t) => ({
    floor: t.floor,
    role: t.role,
    summary: t.summary ?? "",
    proseExcerpt: t.text,
    rawLength: t.text.length,
    cleanProseLength: t.text.length,
    swipeId: t.swipeId ?? 0,
    ...(t.wasTruncated ? { wasTruncated: true } : {}),
  }));
  const latestAssistant = [...next.recentTurns].reverse().find((t) => t.role === "assistant");
  next.latestAssistantTurn = latestAssistant || null;
  return next;
}

test("1. Reviewer counterexamples (88tc F102 -> F104): opposite ink color & wind-blown logbook NEVER receive verified-realized labels or leak planned motif", () => {
  const counterexamples = [
    {
      name: "Opposite ink color (截然不同)",
      prose:
        "老梁把烟盒搁回木桌，周叙瞥见盒角沾着一点干涸的蓝黑印泥，与茶室窗台上那本码头冷库温控值班表封皮的暗红印色截然不同。",
      mustPreserveInOffWindow: "截然不同",
    },
    {
      name: "Unrelated logbook event (被风吹到地上)",
      prose:
        "老梁把烟盒搁回木桌，盒角出现一点干涸的蓝黑印泥；窗外码头海风一灌，茶室窗台上那本码头冷库温控值班表被风吹到了地上。",
      mustPreserveInOffWindow: "被风吹到了地上",
    },
  ];

  for (const cx of counterexamples) {
    const { state, ctx, traceSpark } = loadTeahouse88tcF102State();
    const afterSync = applySyncResult(
      state,
      {
        consumed_spark_ids: [traceSpark.id],
        expired_spark_ids: [],
        intensity: "friction",
        fact_line: "周叙与老梁在茶室门口围绕冷库实测数据交锋",
        improv_seed: "",
        scene_shifted: false,
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        brief_for_brain: "",
      },
      104,
      0,
      5,
      { floorProse: cx.prose }
    ).state;

    // 1) Consumption stops re-pushing without certifying semantic truth
    assert.equal(afterSync.macro.sparks.find((s) => s.id === "TR_102_1")?.status, "consumed");
    const rec = afterSync.macro.plantedTraces?.[0];
    assert.ok(rec, `${cx.name}: trace provenance must be archived`);
    assert.equal(rec.provenanceVersion, 2);
    assert.equal(rec.provenanceStatus, "prose_attached");
    assert.equal(rec.echo, "", `${cx.name}: echo must stay empty (never copy planned motif)`);
    assert.ok(rec.motif.includes("如出一辙"), `${cx.name}: backstage motif retained strictly for audit`);
    assert.equal(rec.proseRefs?.length, 1);
    assert.ok(rec.proseRefs?.[0].excerpt.includes(cx.mustPreserveInOffWindow));

    // 2) Short-term (in-window F106, F104 still inside recentTurns): pointer only, ZERO motif leak, ZERO fake 正文实证
    const inWinCtx = makeCtxWithFloor(
      ctx,
      [
        { floor: 103, role: "user", text: "门口就能谈。" },
        { floor: 104, role: "assistant", text: cx.prose },
        { floor: 105, role: "user", text: "先看实测数据。" },
        { floor: 106, role: "assistant", text: "老梁把烟盒收进外套口袋，谈起港口冷库功耗。" },
      ],
      106
    );
    const inWinTick = buildBrainTickPrompt(inWinCtx, afterSync, "常规推演");
    const inWinWr = buildWritersRoomPrompt(inWinCtx, afterSync, "茶室里的细节是怎么落笔的？");
    for (const [label, promptText, expectedSection] of [
      ["in-window Tick", inWinTick.userPrompt, "【近轮真实正文】"],
      ["in-window WR", inWinWr.userPrompt, "【近轮完整正文实况】"],
    ] as const) {
      assert.equal(promptText.includes("如出一辙"), false, `${cx.name} (${label}): planned motif must NEVER leak`);
      assert.equal(promptText.includes("正文实证"), false, `${cx.name} (${label}): must NEVER claim TS-verified prose truth`);
      assert.equal(promptText.includes("evidenced_full"), false);
      assert.ok(promptText.includes("切口已核销防重推·实际兑现未证实"), `${cx.name} (${label}): must state unverified consumption honestly`);
      assert.ok(
        promptText.includes(`关联正文见本提示词${expectedSection}中的 F104 (Swipe #0) 完整正文`),
        `${cx.name} (${label}): must reuse confirmed full in-window F104 via exact section + Swipe pointer`
      );
    }

    // 3) Long-term (off-window F124, F104 scrolled out of recentTurns): attaches raw F104 prose archive without motif
    const offWinCtx = makeCtxWithFloor(
      ctx,
      [
        { floor: 123, role: "user", text: "回到酒店套房核对底价。" },
        { floor: 124, role: "assistant", text: "许岚把实验损耗批注摊在桌面上。" },
      ],
      124
    );
    const offWinTick = buildBrainTickPrompt(offWinCtx, afterSync, "远期回查");
    const offWinWr = buildWritersRoomPrompt(offWinCtx, afterSync, "早年茶室那个微痕当时写的是什么？");
    for (const [label, promptText] of [
      ["off-window Tick", offWinTick.userPrompt],
      ["off-window WR", offWinWr.userPrompt],
    ] as const) {
      assert.equal(promptText.includes("如出一辙"), false, `${cx.name} (${label}): planned motif must NEVER leak off-window`);
      assert.equal(promptText.includes("正文实证"), false, `${cx.name} (${label}): must NEVER claim TS-verified prose truth off-window`);
      assert.ok(promptText.includes(cx.mustPreserveInOffWindow), `${cx.name} (${label}): must surface verbatim F104 prose archive so LLM can verify truth itself`);
      assert.ok(promptText.includes("系统未判真伪"));
    }
  }
});

test("2. Teahouse 88tc F102 -> F104 partial write-out (ink stain only, unwritten logbook, hallucinated fact_line): never promotes unwritten logbook or copies fact_line", () => {
  const { state, ctx, traceSpark } = loadTeahouse88tcF102State();
  const f104PartialProse =
    "老梁慢条斯理地把烟盒搁回木桌边缘，周叙垂眼瞥见盒角蹭着一点干涸的蓝黑印泥。两人隔着茶汽站定，老梁没再绕圈子，直接开口问起冷库专利在满负荷工况下的实测数据。";

  const afterSync = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "friction",
      // Deliberately sloppy/hallucinated fact_line mentioning unwritten logbook:
      fact_line:
        "老梁烟盒边缘蹭着干涸的蓝黑印泥，与茶室窗台上那本码头冷库温控值班表封皮印色如出一辙。",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    { floorProse: f104PartialProse }
  ).state;

  const rec = afterSync.macro.plantedTraces?.[0];
  assert.ok(rec);
  assert.equal(rec.provenanceVersion, 2);
  assert.equal(rec.provenanceStatus, "prose_attached");
  assert.equal(rec.echo, "");
  assert.deepEqual(rec.sourceFloors, [104]);
  assert.ok(Array.isArray(rec.relatedFactIds) && rec.relatedFactIds.length >= 1, "Reuses existing relatedFactIds to link settlement ledger record");
  assert.ok(rec.proseRefs?.[0].excerpt.includes("蓝黑印泥"));
  assert.equal(rec.proseRefs?.[0].excerpt.includes("值班表"), false, "proseRefs must hold actual F104 prose, never hallucinated fact_line or planned motif");
  assert.equal(rec.proseRefs?.[0].excerpt.includes("窗台"), false);

  // Off-window Brain Tick section ④ & Writers Room section must NOT contain unwritten 值班表 or 如出一辙
  const offWinCtx = makeCtxWithFloor(
    ctx,
    [
      { floor: 113, role: "user", text: "准备次日谈判。" },
      { floor: 114, role: "assistant", text: "夜色沉沉，套房灯光微暖。" },
    ],
    114
  );
  const tick = buildBrainTickPrompt(offWinCtx, afterSync, "阶段推进");
  const section4 = tick.userPrompt.match(/④ 微痕切口核销与正文回查索引[\s\S]*?(?=\n(?:⑤|⑥|⑦)|$)/)?.[0] || "";
  assert.ok(section4.includes("蓝黑印泥"), "Section ④ must carry actual F104 prose archive");
  assert.equal(section4.includes("值班表"), false, "Section ④ must NEVER inject unwritten logbook from motif or fact_line");
  assert.equal(section4.includes("如出一辙"), false);

  const wr = buildWritersRoomPrompt(offWinCtx, afterSync, "目前茶室微痕写了什么？");
  const wrTraceSection =
    wr.userPrompt.match(/【微痕切口核销与正文回查索引[\s\S]*?(?=\n【|$)/)?.[0] || "";
  assert.ok(wrTraceSection.includes("蓝黑印泥"));
  assert.equal(wrTraceSection.includes("值班表"), false);
  assert.equal(wrTraceSection.includes("如出一辙"), false);

  // Diagnostic export separates raw prose archive from backstage-only motif
  const diag = buildDiagnosticReportMarkdown({
    state: afterSync,
    apiSettings: createDefaultApiSettings(),
    lastD0Text: "",
    charName: "码头谈判群像",
    userName: "周叙",
  });
  const diag22b = diag.match(/### 2\.2b[\s\S]*?(?=\n### |$)/)?.[0] || "";
  assert.ok(diag22b.includes("已埋伏笔台账"));
  assert.ok(diag22b.includes("切口已核销防重推·附原始正文留档（未判真伪）"));
  assert.ok(diag22b.includes("正文留档：[F104 Swipe #0]"));
  assert.ok(diag22b.includes("后台原案（仅供人工追溯，未当事实传给下游）"));

  // EvalSnapshotV1 round-trip preserves all v2 provenance fields losslessly
  const wake = evaluateBrainWakeup(afterSync, createDefaultApiSettings(), 104, false, {
    isBlankOrMinimalCard: false,
    assistantTurnCount: 10,
    controllerChanged: false,
  });
  const snap = buildEvalSnapshotV1({
    state: afterSync,
    apiSettings: createDefaultApiSettings(),
    hCtx: offWinCtx,
    wakeupDecision: wake,
    wakeupOptions: { isBlankOrMinimalCard: false, assistantTurnCount: 10, controllerChanged: false },
    hasNewWorldbookEntries: false,
  });
  const hydrated = validateAndHydrateEvalSnapshotV1(snap);
  assert.equal(hydrated.ok, true);
  if (hydrated.ok) {
    const rt = hydrated.hydratedState.macro.plantedTraces?.[0];
    assert.equal(rt?.provenanceVersion, 2);
    assert.equal(rt?.provenanceStatus, "prose_attached");
    assert.deepEqual(rt?.sourceFloors, [104]);
    assert.equal(rt?.proseRefs?.[0]?.floor, 104);
    assert.ok(rt?.proseRefs?.[0]?.excerpt.includes("蓝黑印泥"));
  }
});

test("3. Genuine complete foreshadowing via zero-overlap poetic metaphor stays usable long-term (+20 floors) and pays off cleanly via Brain directive", () => {
  const { state, ctx, traceSpark } = loadTeahouse88tcF102State();
  // Pure poetic paraphrase with almost zero lexical overlap with original motif ("蓝黑印泥" / "温控值班表"):
  const poeticProse =
    "旧木桌角那只烟盒沾着半点干透的靛青旧渍，斜阳打在窗台那册冷库折旧簿的深蓝封脊上，两抹暗色竟如同一池墨里蘸出来的。";

  const afterSync = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "两人在茶室初谈冷库合作意向",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    { floorProse: poeticProse }
  ).state;

  // V2 preserves the verbatim poetic prose without rejecting it via brittle bigram thresholds
  const rec = afterSync.macro.plantedTraces?.[0];
  assert.equal(rec?.provenanceStatus, "prose_attached");
  assert.ok(rec?.proseRefs?.[0]?.excerpt.includes("靛青旧渍"));
  assert.ok(rec?.proseRefs?.[0]?.excerpt.includes("一池墨里蘸出来的"));

  // 20 floors later (F124): off-window Brain Tick still exposes the poetic F104 prose archive
  const f124Ctx = makeCtxWithFloor(
    ctx,
    [
      { floor: 123, role: "user", text: "调出港口冷库往期台账。" },
      { floor: 124, role: "assistant", text: "档案室推开铁柜，一叠旧簿落了灰。" },
    ],
    124
  );
  const f124Tick = buildBrainTickPrompt(f124Ctx, afterSync, "长线回响");
  assert.ok(f124Tick.userPrompt.includes("靛青旧渍"));
  assert.ok(f124Tick.userPrompt.includes("一池墨里蘸出来的"));

  // A03_AFTERMATH_PAYOFF mounts honestly (never calling it "早年已落笔微痕") so long-term payoff stays alive
  const a03CheckState = clonePlain(afterSync);
  a03CheckState.macro.funnel = { mode: "spread", candidate: null, converged: null };
  a03CheckState.macro.hardLedgers = [];
  a03CheckState.macro.clocks = [];
  a03CheckState.micro.pendingTopologyChange = false;
  a03CheckState.micro.staleOnstageDirection = false;
  const lenses = selectTailConditionalOperators(a03CheckState, 124, { isInit: false });
  const a03 = lenses.find((l) => l.id === "A03_AFTERMATH_PAYOFF");
  assert.ok(a03, "Mature v2 trace with prose archive must remain eligible for long-term payoff window");
  assert.ok(a03.prompt.includes("早年已核销微痕索引"));
  assert.equal(a03.prompt.includes("早年已落笔微痕"), false);

  // Brain legislative payoff via actual prose imagery ("靛青旧渍") OR focus transitions trace cleanly to paid_off
  const paid = applyTracePayoffs(
    afterSync.macro.plantedTraces,
    [{ focus: "靛青旧渍", note: "周叙借旧簿封脊墨色反推老梁与码头冷库往来" }],
    124
  );
  assert.equal(paid[0].status, "paid_off");
  assert.equal(paid[0].payoffFloor, 124);
  assert.ok(paid[0].payoffNote?.includes("反推老梁"));
});

test("4. Unwritten prose & long-prose (>800 char) structural truncation honesty + prompt off-window folding budget", () => {
  const { state, ctx, traceSpark } = loadTeahouse88tcF102State();

  // 4a. Unwritten prose consumed by Sync: blocks re-push, never leaks motif
  const unwritten = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "两人在茶室门口喝了半盏粗茶便各自散去",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    { floorProse: "两人在茶室门口喝了半盏粗茶，没提烟盒也没看窗台，各自道别散去。" }
  ).state;
  assert.equal(unwritten.macro.sparks.find((s) => s.id === "TR_102_1")?.status, "consumed");
  assert.equal(compileAdvisoryCompass(unwritten).stagedTraceId, null);
  const offCtx = makeCtxWithFloor(
    ctx,
    [{ floor: 112, role: "assistant", text: "次日清晨。" }],
    112
  );
  const unwrittenTick = buildBrainTickPrompt(offCtx, unwritten, "常规推进");
  assert.equal(unwrittenTick.userPrompt.includes("蓝黑印泥"), false);
  assert.equal(unwrittenTick.userPrompt.includes("温控值班表"), false);

  // 4b. Long prose (>800 chars): structurally head/tail truncated AND explicitly flagged truncated: true
  const longProse = `开头段落：老梁推门而入。${"中段日常寒暄与港口雾气描写。".repeat(70)}结尾段落：两人约定明早复议。`;
  assert.ok(longProse.length > 800);
  const longState = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "茶室长谈",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    { floorProse: longProse }
  ).state;
  const longRef = longState.macro.plantedTraces?.[0]?.proseRefs?.[0];
  assert.equal(longRef?.truncated, true, "Prose exceeding cap must explicitly mark truncated: true");
  assert.ok(longRef?.excerpt.includes("…[中段省略]…"));
  const longTick = buildBrainTickPrompt(offCtx, longState, "长文核验");
  assert.ok(
    longTick.userPrompt.includes("首尾结构化留档，中段已省略"),
    "Prompt must honestly disclose structural truncation"
  );

  // 4c. >4 off-window unpaid v2 traces: folds oldest while keeping newest 4 raw prose archives bounded
  const manyState = clonePlain(longState);
  manyState.macro.plantedTraces = Array.from({ length: 6 }, (_, i) => ({
    id: `TR_${10 + i * 2}_1`,
    focus: `焦点_${i + 1}`,
    motif: `严禁泄露的原案_${i + 1}`,
    echo: "",
    floor: 10 + i * 2,
    swipeId: 0,
    status: "planted" as const,
    provenanceVersion: 2 as const,
    provenanceStatus: "prose_attached" as const,
    sourceFloors: [10 + i * 2],
    proseRefs: [{ floor: 10 + i * 2, swipeId: 0, excerpt: `留档正文内容_${i + 1}。` }],
  }));
  const manyTick = buildBrainTickPrompt(offCtx, manyState, "多条折叠");
  assert.equal(manyTick.userPrompt.includes("严禁泄露的原案"), false);
  assert.ok(manyTick.userPrompt.includes("较早楼层原始正文留档已折叠"), "Oldest >4 off-window traces must fold cleanly");
  assert.ok(manyTick.userPrompt.includes("留档正文内容_6"), "Newest 4 off-window traces keep prose archives");
  assert.equal(manyTick.userPrompt.includes("留档正文内容_1"), false, "Oldest folded trace does not bloat prompt");
});

test("5. Missed-floor catchup provenance (prose_attached across [104, 106], prose_partial_gap with uncovered F102) & missing prose (prose_unavailable)", () => {
  const { state, ctx, traceSpark } = loadTeahouse88tcF102State();
  const offCtx = makeCtxWithFloor(
    ctx,
    [{ floor: 120, role: "assistant", text: "多轮之后的套房讨论。" }],
    120
  );

  // 5a. Catchup covering missed F104 + current F106, with uncovered F102 gap
  const catchupState = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "F106 谈妥次日会议时间",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    106,
    0,
    5,
    {
      floorProse: "F106 老梁起身告辞，约定明早九点再议。",
      allowedCatchupFloors: [
        {
          floor: 104,
          swipeId: 0,
          prose: "F104 老梁把烟盒搁回木桌，盒角蹭着一点干涸的蓝黑印泥。",
        },
      ],
      uncoveredMissedFloors: [102],
    }
  ).state;
  const catchupRec = catchupState.macro.plantedTraces?.[0];
  assert.equal(catchupRec?.provenanceStatus, "prose_partial_gap");
  assert.deepEqual(catchupRec?.sourceFloors, [104, 106]);
  assert.deepEqual(catchupRec?.uncoveredFloors, [102]);
  assert.equal(catchupRec?.proseRefs?.length, 2);
  const catchupTick = buildBrainTickPrompt(offCtx, catchupState, "补核销核查");
  assert.ok(catchupTick.userPrompt.includes("覆盖 F104/F106"));
  assert.ok(catchupTick.userPrompt.includes("另有漏跑楼层 F102 缺失正文留档"));
  assert.ok(catchupTick.userPrompt.includes("F104 (Swipe #0) 原始正文留档"));
  assert.equal(catchupTick.userPrompt.includes("如出一辙"), false);

  // 5b. Missing prose entirely -> prose_unavailable, excluded from forcing A03 alone
  const noProseState = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "茶室短谈",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    {}
  ).state;
  const noProseRec = noProseState.macro.plantedTraces?.[0];
  assert.equal(noProseRec?.provenanceStatus, "prose_unavailable");
  assert.equal(noProseRec?.echo, "");
  assert.equal(noProseRec?.proseRefs, undefined);
  const noProseTick = buildBrainTickPrompt(offCtx, noProseState, "缺正文核查");
  assert.ok(noProseTick.userPrompt.includes("缺正文留档无法确认"));
  assert.equal(noProseTick.userPrompt.includes("如出一辙"), false);

  const noProseA03State = clonePlain(noProseState);
  noProseA03State.macro.funnel = { mode: "spread", candidate: null, converged: null };
  noProseA03State.macro.hardLedgers = [];
  noProseA03State.macro.clocks = [];
  noProseA03State.micro.pendingTopologyChange = false;
  noProseA03State.micro.staleOnstageDirection = false;
  noProseA03State.macro.arcWave.tidalPhase = "rising";
  const a03Check = selectTailConditionalOperators(noProseA03State, 120, { isInit: false });
  assert.equal(
    a03Check.some((l) => l.id === "A03_AFTERMATH_PAYOFF"),
    false,
    "prose_unavailable trace must NOT force A03_AFTERMATH_PAYOFF alone"
  );
});

test("6. Legacy saves (no provenanceVersion): never re-push consumed traces, preserve historical continuity honestly", () => {
  const legacy = createDefaultState("legacy_trace_v2_test");
  legacy.macro.initialized = true;
  legacy.macro.sparks = [
    {
      id: "TR_80_1",
      sourceType: "trace",
      sourceId: "旧约信物",
      urgency: "brewing",
      onstage_spark: "柜台后挂着一枚生锈的铜钥匙",
      trigger_hint: "路过柜台时",
      shownCount: 1,
      status: "consumed",
      createdFloor: 78,
    },
  ];
  legacy.macro.plantedTraces = [
    {
      id: "TR_80_1",
      focus: "旧约信物",
      motif: "柜台后挂着一枚生锈的铜钥匙",
      echo: "柜台后挂着一枚生锈的铜钥匙",
      floor: 80,
      swipeId: 0,
    },
  ];

  const migrated = migrateV533StateFields(migrateV532StateFields(legacy).state).state;
  assert.equal(migrated.macro.plantedTraces?.[0]?.provenanceVersion, undefined, "Migration must preserve legacy identity");
  assert.equal(migrated.macro.sparks[0].status, "consumed");
  assert.equal(compileAdvisoryCompass(migrated).stagedTraceId, null);

  const brain07 = L1_BRAIN_EVAL_CASES.find((c) => c.id === "BRAIN-07")!;
  const ctx90 = makeCtxWithFloor(
    brain07.snapshot.ctx!,
    [{ floor: 90, role: "assistant", text: "茶寮微雨。" }],
    90
  );
  const syncPrompt = buildSyncPrompt(ctx90, migrated);
  assert.equal(syncPrompt.userPrompt.includes("TR_80_1"), false, "Consumed legacy trace never re-enters Sync candidate box");

  const tick = buildBrainTickPrompt(ctx90, migrated, "旧档续脉");
  assert.ok(tick.userPrompt.includes("旧档历史记录·未经来源留档核验"));
  assert.ok(tick.userPrompt.includes("生锈的铜钥匙"));

  const wr = buildWritersRoomPrompt(ctx90, migrated, "旧钥匙还在吗？");
  assert.ok(wr.userPrompt.includes("【旧档伏笔历史台账（未经来源留档核验，呼应前请核对前情）】"));
  assert.ok(wr.userPrompt.includes("生锈的铜钥匙"));

  const ops = selectTailConditionalOperators(migrated, 90, { isInit: false });
  assert.ok(ops.some((o) => o.id === "A03_AFTERMATH_PAYOFF"), "Legacy mature trace preserves A03 continuity");
});

test("7. Re-roll / Swipe switch & Rollback (single floor AND catchup provenance): cleanly prunes stale provenance and restores trace availability", () => {
  const { state: f102State, traceSpark } = loadTeahouse88tcF102State();

  // 7a. Normal F104 Swipe 0 consumption -> Swipe 1 re-roll prunes old trace & restores TR_102_1
  const f104Swipe0 = saveFloorCheckpoint(
    applySyncResult(
      f102State,
      {
        consumed_spark_ids: [traceSpark.id],
        expired_spark_ids: [],
        intensity: "calm",
        fact_line: "Swipe 0 结算",
        improv_seed: "",
        scene_shifted: false,
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        brief_for_brain: "",
      },
      104,
      0,
      5,
      { floorProse: "老梁烟盒边沾着一点蓝黑印泥。" }
    ).state,
    104,
    0
  );
  assert.equal(f104Swipe0.macro.plantedTraces?.length, 1);

  const rolledSwipe1 = rollbackToFloor(f104Swipe0, 104, 1, 104).state;
  assert.equal(rolledSwipe1.macro.plantedTraces?.length || 0, 0, "Swipe switch on F104 must prune Swipe 0 trace provenance");
  assert.equal(rolledSwipe1.macro.sparks.find((s) => s.id === "TR_102_1")?.status, "available");

  // Re-evaluate new Swipe 1 prose cleanly
  const f104Swipe1 = applySyncResult(
    rolledSwipe1,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "Swipe 1 结算",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    1,
    5,
    { floorProse: "老梁把烟盒收回口袋，茶室桌上只有一只白瓷杯。" }
  ).state;
  assert.equal(f104Swipe1.macro.plantedTraces?.[0]?.swipeId, 1);
  assert.ok(f104Swipe1.macro.plantedTraces?.[0]?.proseRefs?.[0]?.excerpt.includes("白瓷杯"));
  assert.equal(f104Swipe1.macro.plantedTraces?.[0]?.proseRefs?.[0]?.excerpt.includes("蓝黑印泥"), false);

  // 7b. Floor delete rollback to F102 prunes F104 trace
  const rolledF102 = rollbackToFloor(f104Swipe1, 102, 0).state;
  assert.equal(rolledF102.macro.plantedTraces?.length || 0, 0);
  assert.equal(rolledF102.macro.sparks.find((s) => s.id === "TR_102_1")?.status, "available");

  // 7c. Catchup at F106 covering [104 (Swipe 0), 106 (Swipe 0)]: switching F104 to Swipe 1 prunes the F106 catchup record
  const f106Catchup = saveFloorCheckpoint(
    applySyncResult(
      f102State,
      {
        consumed_spark_ids: [traceSpark.id],
        expired_spark_ids: [],
        intensity: "calm",
        fact_line: "F106 补核销",
        improv_seed: "",
        scene_shifted: false,
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        brief_for_brain: "",
      },
      106,
      0,
      5,
      {
        floorProse: "F106 结束会面。",
        allowedCatchupFloors: [{ floor: 104, swipeId: 0, prose: "F104 Swipe 0 正文。" }],
      }
    ).state,
    106,
    0
  );
  assert.equal(f106Catchup.macro.plantedTraces?.length, 1);
  const rolledCatchupSwipe = rollbackToFloor(f106Catchup, 106, 1, 104).state;
  assert.equal(
    rolledCatchupSwipe.macro.plantedTraces?.length || 0,
    0,
    "Changing swipe on a catchup sourceFloor (F104) must prune dependent F106 catchup provenance"
  );
});

test("8. Real Orchestrator runMicroSync passes floorProse & catchup prose deterministically with 0 extra LLM calls and 0 new Sync JSON fields", async () => {
  const { state: f102State, traceSpark } = loadTeahouse88tcF102State();
  const liveChat: Array<{ mes: string; is_user: boolean; swipe_id: number }> = [
    { mes: "进入码头茶室前庭。", is_user: true, swipe_id: 0 }, // F0
    { mes: "夜雾漫过石阶，老梁拉开了半扇木门。", is_user: false, swipe_id: 0 }, // F1
    { mes: "门口就能谈，先说说你们码头的实测需求。", is_user: true, swipe_id: 0 }, // F2
    {
      mes: "老梁慢条斯理地把烟盒搁回木桌边缘，周叙垂眼瞥见盒角蹭着一点干涸的蓝黑印泥，但茶室窗台上根本没放什么值班表。",
      is_user: false,
      swipe_id: 0,
    }, // F3 (missed catchup floor)
    { mes: "数据我可以当场给你看。", is_user: true, swipe_id: 0 }, // F4
    { mes: "周叙把折页推过去，屋内只剩茶壶咕嘟作响。", is_user: false, swipe_id: 0 }, // F5 (current sync floor)
  ];
  let syncCalls = 0;
  const meta: Record<string, unknown> = {};
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "orch_trace_provenance_v2_chat",
      name1: "周叙",
      name2: "码头茶室",
      characterId: "0",
      characters: [{ name: "码头茶室", description: "" }],
      chat: liveChat,
      chatMetadata: meta,
    }),
    eventOn: () => {},
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body || "");
      if (!bodyStr.includes("consumed_spark_ids")) {
        return new Response("{}", { status: 200 });
      }
      syncCalls++;
      assert.equal(bodyStr.includes("evidence_status"), false, "Must NOT add any Sync JSON schema field");
      assert.equal(bodyStr.includes("provenance_status"), false, "Must NOT add any Sync JSON schema field");
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  consumed_spark_ids: [traceSpark.id],
                  expired_spark_ids: [],
                  intensity: "friction",
                  fact_line:
                    "老梁搁回木桌的烟盒边缘蹭着一点干涸的蓝黑印泥，与茶室窗台上那本翻旧的码头冷库温控值班表封皮印色如出一辙。",
                  improv_seed: "",
                  scene_shifted: false,
                  next_stage_mode: "play_picks",
                  d0_pick_ids: [],
                  brief_for_brain: "",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });

  orch.loadStateFromChat();
  orch.updateApiSettings({
    ...orch.apiSettings,
    brain: { ...orch.apiSettings.brain, apiKey: "offline-mock", model: "mock-brain" },
    sync: { ...orch.apiSettings.sync, apiKey: "offline-mock", model: "mock-sync" },
  });
  orch.state.macro = clonePlain(f102State.macro);
  orch.state.macro.initialized = true;
  orch.state.macro.volumeStartFloor = 1;
  orch.state.macro.lastBrainFloor = 1;
  for (const s of orch.state.macro.sparks) {
    if (s.createdFloor > 1) s.createdFloor = 1;
  }
  orch.state.micro.lastSyncedFloor = 1;

  const ok = await orch.runMicroSync(true);
  assert.equal(ok, true);
  assert.equal(syncCalls, 1, "Must perform strictly 1 Sync call (0 extra LLM calls)");
  assert.equal(orch.state.macro.sparks.find((s) => s.id === "TR_102_1")?.status, "consumed");
  assert.equal(orch.state.macro.plantedTraces?.length, 1);

  const rec = orch.state.macro.plantedTraces![0];
  assert.equal(rec.provenanceVersion, 2);
  assert.equal(rec.provenanceStatus, "prose_attached");
  assert.equal(rec.echo, "");
  assert.deepEqual(rec.sourceFloors, [3, 5]);
  assert.equal(rec.proseRefs?.length, 2);
  assert.ok(rec.proseRefs?.[0]?.excerpt.includes("根本没放什么值班表"));
  assert.equal(rec.proseRefs?.[0]?.excerpt.includes("如出一辙"), false, "Must attach real F3 prose, never hallucinated fact_line");
  assert.ok(rec.proseRefs?.[1]?.excerpt.includes("茶壶咕嘟作响"));
  assert.ok(buildTraceProseProvenance({ floor: 5, swipeId: 0 }).provenanceStatus === "prose_unavailable");
});


test("9. Advisor repro (88tc F102 + F104 key evidence after char 200 + 10+ appended turns): Writers' Room MUST NOT claim full F104 prose is provided and MUST surface archived evidence", () => {
  const { state, ctx, traceSpark } = loadTeahouse88tcF102State();
  const fillerOver200Chars =
    "午后海风从码头一侧斜吹进旧茶室的半开木窗，茶桌上的白瓷壶已经续过两道开水，壶嘴飘出的薄雾被穿堂风撕成几缕。老梁慢条斯理地把几张冷库温控曲线折纸摊平，又从大衣内袋掏出半截铅笔在纸角划了两道记号，顺手把茶杯往桌沿推开半寸，免得水渍洇湿刚抄好的港口卸货时段清单。两人围绕三号泊位夜班耗电曲线来回核对了半晌，窗外吊机起落的低闷轰鸣隔着玻璃阵阵传来，走廊里茶博士端着托盘走过时带起一阵潮湿咸风，靠墙那只旧挂钟恰好咔哒响过半点，门帘在风口里轻轻晃了两下。";
  assert.ok(fillerOver200Chars.length > 210, "Precondition: prefix before key evidence must exceed 200 chars");
  const keyEvidenceAfter200 =
    "直到话音稍歇，周叙才瞥见老梁烟盒边角沾着一点干涸的蓝黑印泥，与窗台那本码头冷库温控值班表封皮的暗红印色截然不同。";
  const f104Prose = `${fillerOver200Chars}${keyEvidenceAfter200}`;
  assert.ok(f104Prose.indexOf("蓝黑印泥") > 200, "Precondition: key evidence must appear strictly after char 200");
  assert.ok(f104Prose.length <= 500, "Precondition: full F104 prose fits cleanly inside 500-char archive cap");

  const afterSync = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "friction",
      fact_line: "周叙与老梁围绕三号泊位夜班耗电曲线交锋",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    { floorProse: f104Prose }
  ).state;

  // Append 12 turns (F105..F116) while F104 stays inside ctx.recentTurns (13 turns total > WR 10-turn full-prose tail)
  const turns13: Array<{ floor: number; role: "user" | "assistant"; text: string; swipeId: number }> = [
    { floor: 104, role: "assistant", text: f104Prose, swipeId: 0 },
  ];
  for (let i = 1; i <= 12; i++) {
    const fl = 104 + i;
    turns13.push({
      floor: fl,
      role: i % 2 === 1 ? "user" : "assistant",
      text: i % 2 === 1 ? `第${fl}楼玩家追问冷库排班细节。` : `第${fl}楼老梁继续围绕冷库排班与电费清单周旋。`,
      swipeId: 0,
    });
  }
  const longRecentCtx = makeCtxWithFloor(ctx, turns13, 116);

  // A) Writers' Room ONLY renders last 10 turns (F107..F116) in full; F104 is demoted to <=200-char chronicle snippet!
  const wrPrompt = buildWritersRoomPrompt(longRecentCtx, afterSync, "早先茶室里烟盒和值班表的印泥到底怎么写的？");
  const wrBriefStart = wrPrompt.userPrompt.indexOf("【近轮完整正文实况】");
  const wrBriefBlock = wrBriefStart >= 0 ? wrPrompt.userPrompt.slice(wrBriefStart) : "";
  assert.equal(wrBriefBlock.includes("[F104 assistant]"), false, "Precondition: F104 is outside WR last-10 full prose window");
  assert.ok(wrPrompt.userPrompt.includes("[F104 正文简摘]"), "Precondition: F104 is rendered only as <=200-char snippet in wrChronicle");
  const wrChronicleLine = wrPrompt.userPrompt
    .split("\n")
    .find((line) => line.startsWith("[F104 正文简摘]")) || "";
  assert.equal(
    wrChronicleLine.includes("蓝黑印泥"),
    false,
    "Precondition: <=200-char snippet in wrChronicle loses key evidence after char 200"
  );

  // Fixed behavior: WR MUST NOT claim full F104 prose is provided; MUST disclose summary/snippet-only & attach archived F104 prose
  const wrTraceStart = wrPrompt.userPrompt.indexOf("【微痕切口核销与正文回查索引");
  const wrTraceEnd = wrPrompt.userPrompt.indexOf("【后台底牌与后手】");
  const wrTraceBlock = wrPrompt.userPrompt.slice(wrTraceStart, wrTraceEnd > wrTraceStart ? wrTraceEnd : undefined);
  assert.equal(
    wrTraceBlock.includes("关联正文见本提示词"),
    false,
    "WR must NEVER falsely claim full F104 prose is already provided when F104 is summary/snippet-only"
  );
  assert.ok(
    wrTraceBlock.includes("F104 (Swipe #0) 在本提示词仅含摘要/简摘未提供完整正文"),
    "WR must honestly disclose that only a summary/snippet of F104 exists in this prompt"
  );
  assert.ok(
    wrTraceBlock.includes("蓝黑印泥") && wrTraceBlock.includes("截然不同"),
    "WR trace index must surface archived F104 prose so evidence after char 200 is visible to the model"
  );
  assert.equal(wrPrompt.userPrompt.includes("如出一辙"), false, "Planned motif must NEVER leak");

  // B) On the EXACT SAME 13-turn ctx, Brain Tick DOES deliver all 13 turns in 【近轮真实正文】 -> reuses pointer cleanly
  const tickPrompt = buildBrainTickPrompt(longRecentCtx, afterSync, "同窗口对照检查");
  const tickSec4Start = tickPrompt.userPrompt.indexOf("④ 微痕切口核销与正文回查索引");
  const tickSec4End = tickPrompt.userPrompt.indexOf("【近轮真实正文（最高事实基准）】");
  const tickSec4 = tickPrompt.userPrompt.slice(tickSec4Start, tickSec4End);
  assert.ok(
    tickSec4.includes("关联正文见本提示词【近轮真实正文】中的 F104 (Swipe #0) 完整正文"),
    "Brain Tick genuinely delivers full F104 prose in 【近轮真实正文】 so pointer reuse remains clean"
  );
  assert.equal(tickSec4.includes("截然不同"), false, "Brain Tick does not duplicate F104 prose when full prose is truly delivered");
  assert.ok(
    tickPrompt.userPrompt.slice(tickSec4End).includes("截然不同"),
    "Brain Tick full prose section indeed contains the key evidence after char 200"
  );

  // C) When >4 newer non-full traces push F104 out of the 4-item expansion cap in WR, WR folds honestly (NEVER claims full prose above)
  const manyTracesState = clonePlain(afterSync);
  for (let k = 1; k <= 4; k++) {
    manyTracesState.macro.plantedTraces!.push({
      id: `TR_EXTRA_${k}`,
      focus: `后续微痕_${k}`,
      motif: `不可泄露原案_${k}`,
      echo: "",
      floor: 90 + k,
      swipeId: 0,
      status: "planted",
      provenanceVersion: 2,
      provenanceStatus: "prose_attached",
      sourceFloors: [90 + k],
      proseRefs: [{ floor: 90 + k, swipeId: 0, excerpt: `更晚记录的正文留档_${k}。` }],
    });
  }
  const wrFolded = buildWritersRoomPrompt(longRecentCtx, manyTracesState, "核对早年微痕");
  const wrFoldedTraceLine =
    wrFolded.userPrompt.split("\n").find((line) => line.includes("[TR_102_1｜")) || "";
  assert.ok(
    wrFoldedTraceLine.includes("本提示词仅含 F104 摘要/简摘（未提供完整正文）") &&
      wrFoldedTraceLine.includes("较早楼层原始正文留档已折叠") &&
      wrFoldedTraceLine.includes("勿假定完整原文已提供"),
    "Folded WR summary-only trace must honestly disclose non-full visibility and folding"
  );
  assert.equal(wrFoldedTraceLine.includes("关联正文见"), false);
});

test("10. Visibility edge cases: summary-only turns, truncated turns (harvester & budget trim), Swipe mismatch, and mixed catchup visibility", () => {
  const { state, ctx, traceSpark } = loadTeahouse88tcF102State();
  const shortProse =
    "老梁合上烟盒，盒角沾着一点干涸的蓝黑印泥，与窗台值班表暗红印色截然不同。";
  const settled = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "friction",
      fact_line: "茶室短谈",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    { floorProse: shortProse }
  ).state;

  // 10a. Summary-only turn INSIDE recentTurns (proseExcerpt empty, only summary present) -> NEVER full_exact
  const summaryOnlyInWindowCtx = makeCtxWithFloor(
    ctx,
    [
      { floor: 104, role: "assistant", text: "", summary: "老梁与周叙谈冷库账目", swipeId: 0 },
      { floor: 105, role: "user", text: "继续看账。" },
      { floor: 106, role: "assistant", text: "老梁把账页翻到背面。", swipeId: 0 },
    ],
    106
  );
  const summaryTick = buildBrainTickPrompt(summaryOnlyInWindowCtx, settled, "摘要楼层校验");
  const summaryWr = buildWritersRoomPrompt(summaryOnlyInWindowCtx, settled, "F104 原文写了什么？");
  for (const [label, promptText] of [
    ["summary-only Tick", summaryTick.userPrompt],
    ["summary-only WR", summaryWr.userPrompt],
  ] as const) {
    assert.equal(promptText.includes("关联正文见本提示词"), false, `${label}: summary-only turn must NEVER claim full prose`);
    assert.ok(promptText.includes("在本提示词仅含摘要/简摘未提供完整正文"), `${label}: must disclose summary-only state`);
    assert.ok(promptText.includes("蓝黑印泥"), `${label}: must expand archived prose to recover evidence`);
  }

  // 10b. Writers' Room omittedRecentTurns with summary set (even if prose < 200 chars, WR renders ONLY summary!)
  const wrSummaryOmittedTurns: Array<{
    floor: number;
    role: "user" | "assistant";
    text: string;
    summary?: string;
    swipeId: number;
  }> = [
    { floor: 104, role: "assistant", text: shortProse, summary: "两人核对冷库数据", swipeId: 0 },
  ];
  for (let i = 1; i <= 10; i++) {
    wrSummaryOmittedTurns.push({
      floor: 104 + i,
      role: i % 2 === 1 ? "user" : "assistant",
      text: `后续对话第${104 + i}楼。`,
      swipeId: 0,
    });
  }
  const wrSummaryOmittedCtx = makeCtxWithFloor(ctx, wrSummaryOmittedTurns, 114);
  const wrSummaryOmittedPrompt = buildWritersRoomPrompt(wrSummaryOmittedCtx, settled, "查 F104");
  assert.ok(wrSummaryOmittedPrompt.userPrompt.includes("F104 (Swipe #0) 在本提示词仅含摘要/简摘未提供完整正文"));
  assert.ok(wrSummaryOmittedPrompt.userPrompt.includes("截然不同"));

  // 10c. Swipe mismatch (ctx has F104 Swipe #1, trace provenance recorded Swipe #0) -> NEVER point to mismatched Swipe
  const swipeMismatchCtx = makeCtxWithFloor(
    ctx,
    [
      { floor: 104, role: "assistant", text: "改写后的平行分支：老梁只是把白瓷茶杯推到桌边，并未拿出烟盒。", swipeId: 1 },
      { floor: 105, role: "user", text: "接着聊。" },
      { floor: 106, role: "assistant", text: "两人转谈码头租金。", swipeId: 0 },
    ],
    106
  );
  const swipeTick = buildBrainTickPrompt(swipeMismatchCtx, settled, "Swipe 错配检验");
  const swipeWr = buildWritersRoomPrompt(swipeMismatchCtx, settled, "F104 怎么写的？");
  for (const [label, promptText] of [
    ["swipe-mismatch Tick", swipeTick.userPrompt],
    ["swipe-mismatch WR", swipeWr.userPrompt],
  ] as const) {
    assert.equal(promptText.includes("关联正文见本提示词"), false, `${label}: mismatched Swipe must NEVER claim full matching prose`);
    assert.ok(
      promptText.includes("本提示词中 F104 为 Swipe #1（与核销时 Swipe #0 不一致，不可当作该微痕核销正文）"),
      `${label}: must explicitly flag Swipe mismatch`
    );
    assert.ok(promptText.includes("以下附核销时 F104 (Swipe #0) 原始正文留档"), `${label}: must attach Swipe #0 archive clearly`);
    assert.ok(promptText.includes("蓝黑印泥"));
  }

  // 10d. Harvester truncated turn (wasTruncated: true):
  //   (i) When archive ref is ALSO truncated -> must warn truncated/incomplete, NEVER claim complete prose is provided
  const veryLongProse = `${"开头茶室环境描摹。".repeat(45)}中段关键证物蓝黑印泥。${"末尾码头风声与收束。".repeat(45)}`;
  const truncatedSettled = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "茶室长文谈话",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    { floorProse: veryLongProse, floorProseTruncated: true }
  ).state;
  const truncatedInWindowCtx = makeCtxWithFloor(
    ctx,
    [
      {
        floor: 104,
        role: "assistant",
        text: `${"开头茶室环境描摹。".repeat(20)}\n…[中段省略]…\n${"末尾码头风声与收束。".repeat(20)}`,
        swipeId: 0,
        wasTruncated: true,
      },
      { floor: 105, role: "user", text: "继续。" },
      { floor: 106, role: "assistant", text: "老梁收起文件。", swipeId: 0 },
    ],
    106
  );
  const truncTick = buildBrainTickPrompt(truncatedInWindowCtx, truncatedSettled, "截断楼层校验");
  const truncWr = buildWritersRoomPrompt(truncatedInWindowCtx, truncatedSettled, "截断楼层校验");
  for (const [label, promptText] of [
    ["both-truncated Tick", truncTick.userPrompt],
    ["both-truncated WR", truncWr.userPrompt],
  ] as const) {
    assert.equal(promptText.includes("完整正文（原案不作事实传入"), false, `${label}: truncated turn must NEVER claim complete prose`);
    assert.ok(promptText.includes("切口已核销防重推·实际兑现未证实·正文已截断"), `${label}: must tag truncated visibility`);
    assert.ok(promptText.includes("原文已截断省略中段，未提供完整全文"), `${label}: must explicitly warn middle is omitted`);
  }

  //   (ii) When live turn is truncated (wasTruncated: true) while archive ref is NOT truncated -> expands untruncated archive!
  const liveTruncArchiveFullTick = buildBrainTickPrompt(truncatedInWindowCtx, settled, "实时截断回退留档");
  assert.ok(
    liveTruncArchiveFullTick.userPrompt.includes("本提示词中 F104 (Swipe #0) 正文已截断未提供完整全文，以下附核销时原始正文留档"),
    "When live window turn is truncated while archive is complete, prompt must disclose truncation and attach archive"
  );
  assert.ok(liveTruncArchiveFullTick.userPrompt.includes("截然不同"));

  // 10e. Post-budget trimming verification via enforcePromptSectionBudget:
  //      if a prose section gets budget-trimmed so F104 is dropped and F106 is cut mid-prose, visibility downgrades cleanly!
  const f104Body = "老梁烟盒边角沾着蓝黑印泥，与值班表暗红印色截然不同。".repeat(6);
  const f106Body = "周叙把港口冷库电表读数抄在便签背面，逐项核对夜班交接。".repeat(12);
  const f108Body = "许岚推门进来，把一份封口完好的测试报告放到桌角。";
  const budgetTurns = makeCtxWithFloor(
    ctx,
    [
      { floor: 104, role: "assistant", text: f104Body, swipeId: 0 },
      { floor: 106, role: "assistant", text: f106Body, swipeId: 0 },
      { floor: 108, role: "assistant", text: f108Body, swipeId: 0 },
    ],
    108
  );
  const rawProseBlock = budgetTurns.recentTurns
    .map((t) => `[F${t.floor} ${t.role}] ${t.proseExcerpt}`)
    .join("\n\n");
  const trimmedProseBlock = enforcePromptSectionBudget(
    [{ key: "prose", priority: 1, keepTail: true, minChars: 120, text: `【近轮正文】\n${rawProseBlock}` }],
    320
  );
  const postBudgetVis = buildDeliveredProseVisibility({
    fullProseTurns: budgetTurns.recentTurns,
    deliveredFullProseText: trimmedProseBlock,
    proseSectionLabel: "【近轮正文】",
  });
  assert.equal(
    assessTraceProseRefVisibility({ floor: 104, swipeId: 0 }, postBudgetVis).state,
    "absent",
    "Floor dropped by budget trimming must downgrade to absent"
  );
  const f106Assessment = assessTraceProseRefVisibility({ floor: 106, swipeId: 0 }, postBudgetVis);
  assert.ok(
    f106Assessment.state === "absent" || (f106Assessment.state === "truncated" && f106Assessment.budgetTrimmed === true),
    `Mid-cut floor under budget trim must downgrade to absent or budgetTrimmed truncated (got ${f106Assessment.state})`
  );
  assert.equal(
    assessTraceProseRefVisibility({ floor: 108, swipeId: 0 }, postBudgetVis).state,
    "full_exact",
    "Intact tail floor surviving budget trim remains full_exact"
  );
  const formattedPostBudget = formatPlantedTracesForPrompt(settled.macro.plantedTraces || [], budgetTurns, {
    maxItems: 20,
    includeAgeTag: false,
    visibility: postBudgetVis,
  });
  assert.equal(formattedPostBudget.text.includes("关联正文见"), false);
  assert.ok(formattedPostBudget.text.includes("F104 (Swipe #0) 原始正文留档"));
});

test("11. Multi-floor catchup mixed visibility in Writers' Room (F102 summary_only + F104 full_exact)", () => {
  const { state, ctx, traceSpark } = loadTeahouse88tcF102State();
  const f102Prose =
    `${"茶室门口雨声渐密，两人先谈了几句码头装卸排班与夜班电耗，窗外海雾漫过三号泊位防波堤。".repeat(6)}老梁顺手敲了敲烟盒，盒角那点蓝黑印泥在台灯下泛着干涸的旧色。`;
  const f104Prose = "窗台上的值班表被海风吹翻一页，露出暗红印章。";
  const catchupSettled = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      expired_spark_ids: [],
      intensity: "calm",
      fact_line: "跨楼层补核销茶室细节",
      improv_seed: "",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    104,
    0,
    5,
    {
      floorProse: f104Prose,
      allowedCatchupFloors: [{ floor: 102, swipeId: 0, prose: f102Prose }],
    }
  ).state;

  // Build 11 turns: F102 (index 0 -> omittedRecentTurns in WR), F103..F112 (last 10 -> recentProseTurns in WR, including F104!)
  const turns11: Array<{ floor: number; role: "user" | "assistant"; text: string; swipeId: number }> = [
    { floor: 102, role: "assistant", text: f102Prose, swipeId: 0 },
    { floor: 103, role: "user", text: "看看窗台。" , swipeId: 0 },
    { floor: 104, role: "assistant", text: f104Prose, swipeId: 0 },
  ];
  for (let fl = 105; fl <= 112; fl++) {
    turns11.push({
      floor: fl,
      role: fl % 2 === 1 ? "user" : "assistant",
      text: `第${fl}楼常规交流。`,
      swipeId: 0,
    });
  }
  const mixedCtx = makeCtxWithFloor(ctx, turns11, 112);
  const wrMixed = buildWritersRoomPrompt(mixedCtx, catchupSettled, "回顾 F102 和 F104 写了什么");
  const traceLine = wrMixed.userPrompt.split("\n").find((l) => l.includes("[TR_102_1｜")) || "";
  assert.ok(
    traceLine.includes("另见本提示词【近轮完整正文实况】中的 F104 (Swipe #0) 完整正文"),
    "In-window full F104 must still be referenced cleanly"
  );
  assert.ok(
    traceLine.includes("F102 (Swipe #0) 在本提示词仅含摘要/简摘未提供完整正文"),
    "Omitted F102 (>10 turns old) must be honestly flagged as summary/snippet-only"
  );
  assert.ok(
    traceLine.includes("蓝黑印泥"),
    "Archived F102 prose must surface evidence that fell past WR's 200-char snippet"
  );
});
