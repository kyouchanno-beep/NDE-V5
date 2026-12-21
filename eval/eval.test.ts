import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildBrainTickPrompt } from "../nde-v5/prompts";
import { L0_REPLAY_CHECKS } from "./datasets/l0-replay";
import {
  computePreP1VsCurrentDiff,
  FN_FUNNEL_SCENARIOS,
} from "./datasets/fn-funnel-scenarios";
import {
  buildL1LoadStressCases,
  L1_SYNC_COUNTERFACTUAL_CASES,
} from "./datasets/l1-sync-pairs";
import {
  L1_BRAIN_EVAL_CASES,
  L2_PROPAGATION_CASES,
} from "./datasets/l1-brain-snapshots";
import { HOLDOUT_BRAIN_CASES, HOLDOUT_SYNC_CASES } from "./datasets/holdout";
import {
  buildBrainPromptForVariant,
  buildSyncPromptFromSnapshot,
  evaluateSyncSemantics,
  resolveSnapshotContext,
} from "./runtime";
import {
  buildBlindReviewPack,
  parseCliArgs,
  runEvalCli,
  runL0Layer,
  runL2Layer,
} from "./runner";
import type { SyncCheckResult } from "../nde-v5/types";

describe("NDE Eval System — L0 Engineering Replay & FN-01~15 Continuous Replays", () => {
  it("passes all hard engineering invariants including fixed L0-01B and new L0-08~L0-11 P1 invariants", () => {
    const results = runL0Layer({ moduleFilter: "", caseFilter: "" });
    assert.ok(results.length >= 13, "Should run at least 13 L0 checks (L0-01A..L0-11)");

    const invariants = results.filter((r) => r.severity === "invariant");
    assert.ok(invariants.length >= 12, "Should have at least 12 hard invariants");
    for (const inv of invariants) {
      assert.equal(
        inv.outcome.passed,
        true,
        `L0 invariant ${inv.id} (${inv.title}) failed: ${inv.outcome.summary}`
      );
    }

    const tailOoc = results.find((r) => r.id === "L0-01B");
    assert.ok(tailOoc, "L0-01B tail OOC invariant must exist");
    assert.equal(tailOoc.severity, "invariant");
    assert.equal(tailOoc.outcome.passed, true, "L0-01B must now PASS after P1 buildUserTextExcerpt fix");
  });

  it("passes all 15 FN-01~FN-15 multi-turn continuous state-settlement replays and computes Pre-P1 vs Current P1 diff", () => {
    assert.equal(FN_FUNNEL_SCENARIOS.length, 15, "Must include FN-01 through FN-15");
    for (const sc of FN_FUNNEL_SCENARIOS) {
      const res = sc.runContinuousReplay();
      assert.equal(res.passed, true, `${sc.id} (${sc.title}) failed: ${res.summary}`);
      assert.ok(res.turns.length >= 1, `${sc.id} should produce at least 1 settled turn trace`);
      const livePrompt = sc.buildLivePrompt();
      assert.ok(livePrompt.systemPrompt.length > 50 && livePrompt.userPrompt.length > 20);
      assert.equal(sc.literaryOutcomeStatus, "pending_live_eval");
    }

    const diff = computePreP1VsCurrentDiff();
    assert.equal(diff.baselineVersion, "V5.3.3-pre-P1");
    assert.ok(diff.rows.every((r) => r.improved), "All tracked P1 rows should show verified improvement");
  });
});

describe("NDE Eval System — Dataset Integrity & Anti-Leak Isolation", () => {
  it("contains 12 counterfactual Sync pairs (24 cases), 9 load/interference cases, 12 Brain cases, 4 L2 cases, and separate Holdout sets with unique IDs", () => {
    assert.equal(L1_SYNC_COUNTERFACTUAL_CASES.length, 24);
    const pairIds = new Set(L1_SYNC_COUNTERFACTUAL_CASES.map((c) => c.pairId));
    assert.equal(pairIds.size, 12, "Must have 12 distinct counterfactual pairs");

    const loadCases = buildL1LoadStressCases();
    assert.equal(loadCases.length, 9, "6 load tiers (A-F) + 3 interference probes");

    assert.equal(L1_BRAIN_EVAL_CASES.length, 12);
    assert.equal(L2_PROPAGATION_CASES.length, 4);
    assert.ok(HOLDOUT_SYNC_CASES.every((c) => c.isHoldout === true));
    assert.ok(HOLDOUT_BRAIN_CASES.every((c) => c.isHoldout === true));

    const allIds = [
      ...L0_REPLAY_CHECKS.map((c) => c.id),
      ...L1_SYNC_COUNTERFACTUAL_CASES.map((c) => c.id),
      ...loadCases.map((c) => c.id),
      ...L1_BRAIN_EVAL_CASES.map((c) => c.id),
      ...L2_PROPAGATION_CASES.map((c) => c.id),
      ...HOLDOUT_SYNC_CASES.map((c) => c.id),
      ...HOLDOUT_BRAIN_CASES.map((c) => c.id),
    ];
    assert.equal(new Set(allIds).size, allIds.length, "All eval case IDs must be globally unique");
  });

  it("never leaks rubric commentary or reference origin strings into Brain prompts", () => {
    for (const c of [...L1_BRAIN_EVAL_CASES, ...HOLDOUT_BRAIN_CASES]) {
      const built = buildBrainPromptForVariant(c.snapshot, c.mode, "A_full_notes");
      const combined = `${built.systemPrompt}\n${built.userPrompt}`;
      assert.equal(
        combined.includes(c.rubric.referenceOrigin),
        false,
        `Rubric referenceOrigin leaked into prompt for ${c.id}`
      );
      assert.equal(
        combined.includes(c.rubric.antiTemplateNote),
        false,
        `Rubric antiTemplateNote leaked into prompt for ${c.id}`
      );
    }
  });

  it("scales Sync prompt characters and top-level JSON field counts upward across load tiers A -> F", () => {
    const loadCases = buildL1LoadStressCases().filter((c) => c.suite === "load_tier");
    const built = loadCases.map((c) => ({
      id: c.id,
      ...buildSyncPromptFromSnapshot(c.snapshot),
    }));
    const tierA = built.find((x) => x.id === "LOAD-A")!;
    const tierF = built.find((x) => x.id === "LOAD-F")!;
    assert.ok(
      tierF.systemPrompt.length > tierA.systemPrompt.length + 1000,
      `Expected LOAD-F (${tierF.systemPrompt.length}) to be >1000 chars larger than LOAD-A (${tierA.systemPrompt.length})`
    );
    assert.ok(
      tierF.jsonTopLevelFieldCount > tierA.jsonTopLevelFieldCount,
      `Expected LOAD-F fields (${tierF.jsonTopLevelFieldCount}) > LOAD-A fields (${tierA.jsonTopLevelFieldCount})`
    );
  });
});

describe("NDE Eval System — Brain CoT Variant Isolation & Blind Review", () => {
  it("keeps Variant A byte-identical to production buildBrainTickPrompt while B & C shrink prompts strictly inside eval/", () => {
    const sample = L1_BRAIN_EVAL_CASES[0];
    const prod = buildBrainTickPrompt(
      resolveSnapshotContext(sample.snapshot),
      sample.snapshot.state,
      sample.snapshot.options?.wakeReason || "离线评测快照回放",
      {
        narrativeProfile: sample.snapshot.options?.narrativeProfile,
        rhythmProfile: sample.snapshot.options?.rhythmProfile,
      }
    );

    const varA = buildBrainPromptForVariant(sample.snapshot, "tick", "A_full_notes");
    const varB = buildBrainPromptForVariant(sample.snapshot, "tick", "B_compact_decisions");
    const varC = buildBrainPromptForVariant(sample.snapshot, "tick", "C_direct_contract");

    assert.equal(varA.systemPrompt, prod.systemPrompt);
    assert.equal(varA.userPrompt, prod.userPrompt);
    assert.ok(varB.systemPrompt.length < varA.systemPrompt.length);
    assert.ok(varC.systemPrompt.length < varB.systemPrompt.length);
    assert.ok(varC.systemPrompt.includes("===【导演便签】==="), "Variant C must preserve exact 3-section delivery contract");
  });

  it("hides variant identifiers in blind review Markdown while preserving exact mapping in key JSON", () => {
    const { markdown, key } = buildBlindReviewPack(
      [
        {
          caseId: "BRAIN-01",
          module: "restraint_memory",
          title: "测试盲评",
          variant: "A_full_notes",
          mode: "live",
          systemPromptChars: 5700,
          userPromptChars: 2000,
          formatValid: true,
          leakFree: true,
          sparkCount: 1,
          concreteHookCheck: true,
          directorPitch: "定调A",
          onstageDirection: "定场A",
          nonSpoilerGuard: "底线A",
          sparks: [{ id: "SP1", text: "切口A正文内容超过十四个字", trigger: "触发A", stance: "姿态A" }],
        },
        {
          caseId: "BRAIN-01",
          module: "restraint_memory",
          title: "测试盲评",
          variant: "B_compact_decisions",
          mode: "live",
          systemPromptChars: 5200,
          userPromptChars: 2000,
          formatValid: true,
          leakFree: true,
          sparkCount: 1,
          concreteHookCheck: true,
          directorPitch: "定调B",
          onstageDirection: "定场B",
          nonSpoilerGuard: "底线B",
          sparks: [{ id: "SP2", text: "切口B正文内容超过十四个字", trigger: "触发B", stance: "姿态B" }],
        },
        {
          caseId: "BRAIN-01",
          module: "restraint_memory",
          title: "测试盲评",
          variant: "C_direct_contract",
          mode: "live",
          systemPromptChars: 3500,
          userPromptChars: 2000,
          formatValid: true,
          leakFree: true,
          sparkCount: 1,
          concreteHookCheck: true,
          directorPitch: "定调C",
          onstageDirection: "定场C",
          nonSpoilerGuard: "底线C",
          sparks: [{ id: "SP3", text: "切口C正文内容超过十四个字", trigger: "触发C", stance: "姿态C" }],
        },
      ],
      "deterministic-test-seed"
    );

    assert.equal(markdown.includes("A_full_notes"), false);
    assert.equal(markdown.includes("B_compact_decisions"), false);
    assert.equal(markdown.includes("C_direct_contract"), false);
    assert.equal(key.length, 1);
    assert.equal(key[0].mapping.length, 3);
    assert.deepEqual(
      new Set(key[0].mapping.map((m) => m.variant)),
      new Set(["A_full_notes", "B_compact_decisions", "C_direct_contract"])
    );
  });
});

describe("NDE Eval System — Sync Semantic Grading, L2 Reasonable Yield, & Offline Safety", () => {
  it("separates valid JSON format from semantic accuracy (catches wrong onstage_present & epistemic)", () => {
    const fakeSyncResult: SyncCheckResult = {
      fact_line: "妹妹顺口提起茶庄掌柜",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["妹妹"],
      fact_holders: ["林舟", "妹妹"],
      consumed_spark_ids: [],
      intensity: "calm",
      tension_mood: "intimate",
      scene_shifted: false,
      a02_updates: [
        {
          id: "HL_TEA",
          outcome: "unchanged",
          backstage_verdict: "仅在家中被妹妹回忆提及，掌柜未在场",
          onstage_present: true, // semantically WRONG for offstage mention!
        },
      ],
    };
    const checks = evaluateSyncSemantics(fakeSyncResult, {
      a02TargetId: "HL_TEA",
      a02OnstagePresent: false,
      rationale: "离场提及不得恢复在场",
    });
    assert.equal(checks.length, 1);
    assert.equal(checks[0].passed, false);
  });

  it("passes all 4 L2 propagation cases offline including reasonable yield (L2-03) and player OOC pivot (L2-04)", async () => {
    const opts = parseCliArgs(["--layer=l2", "--no-write"]);
    const records = await runL2Layer(opts, { callsMade: 0, estUsdSpent: 0 });
    assert.equal(records.length, 4);
    for (const r of records) {
      assert.equal(
        r.passed,
        true,
        `L2 case ${r.caseId} failed: ${r.layers.map((l) => `${l.stage}:${l.status}(${l.note})`).join(" | ")}`
      );
    }
  });

  it("defaults to offline dry-run with 0 API calls and refuses --live without API key", async () => {
    const res = await runEvalCli(["--layer=all", "--no-write"]);
    assert.equal(res.summary.mode, "offline_dry_run");
    assert.equal(res.summary.budget.callsMade, 0);
    assert.equal(res.summary.l1Sync.length, 24);
    assert.equal(res.summary.l1Load.length, 9);
    assert.equal(res.summary.l1Brain.length, 36); // 12 cases x 3 variants

    // Verify V5.4 Brain variants A > B > C still contract cleanly on Init (BRAIN-08, BRAIN-12) and Tick (BRAIN-11)
    for (const caseId of ["BRAIN-08", "BRAIN-11", "BRAIN-12"]) {
      const c = L1_BRAIN_EVAL_CASES.find((x) => x.id === caseId)!;
      const a = buildBrainPromptForVariant(c.snapshot, c.mode, "A_full_notes");
      const b = buildBrainPromptForVariant(c.snapshot, c.mode, "B_compact_decisions");
      const d = buildBrainPromptForVariant(c.snapshot, c.mode, "C_direct_contract");
      assert.ok(a.systemPrompt.length > b.systemPrompt.length, `${caseId}: A_full_notes must be longer than B_compact_decisions`);
      assert.ok(b.systemPrompt.length > d.systemPrompt.length, `${caseId}: B_compact_decisions must be longer than C_direct_contract`);
      assert.ok(d.systemPrompt.includes("===【导演便签】==="), `${caseId}: C_direct_contract must preserve 3-section contract`);
    }

    const oldKey = process.env.NDE_EVAL_API_KEY;
    delete process.env.NDE_EVAL_API_KEY;
    try {
      await assert.rejects(
        () => runEvalCli(["--layer=l1-sync", "--live", "--model=deepseek-chat", "--no-write"]),
        /NDE_EVAL_API_KEY/
      );
    } finally {
      if (oldKey !== undefined) process.env.NDE_EVAL_API_KEY = oldKey;
    }
  });
});
