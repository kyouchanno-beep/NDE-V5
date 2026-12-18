import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildBrowserBrainCases,
  buildBrowserLoadCases,
  buildBrowserSyncCases,
  buildDemoBrainBlindOutputs,
  buildDemoSyncSampleJson,
  createBlindShuffleSession,
  exportBrowserMarkdownReport,
  generateCliCommand,
  gradePastedSyncJson,
  runBrowserL0Checks,
  runBrowserL2Audits,
} from "./evalBrowserEngine";

describe("evalBrowserEngine — browser-pure eval workbench logic", () => {
  it("runs all L0 checks with 12/12 hard invariants passing (including fixed L0-01B and L0-08~11)", () => {
    const l0 = runBrowserL0Checks();
    assert.equal(l0.length, 13);
    const invariants = l0.filter((x) => x.severity === "invariant");
    assert.equal(invariants.length, 12);
    assert.ok(invariants.every((x) => x.outcome.passed));
    const fixedTail = l0.find((x) => x.id === "L0-01B");
    assert.ok(fixedTail && fixedTail.severity === "invariant" && fixedTail.outcome.passed === true);
    const remainingGap = l0.find((x) => x.id === "L0-02B");
    assert.ok(remainingGap && remainingGap.severity === "diagnostic_gap" && remainingGap.outcome.passed === false);
  });

  it("builds Sync counterfactual cases and separates Format Validity from Semantic Accuracy in manual grader", () => {
    const cases = buildBrowserSyncCases(false);
    assert.equal(cases.length, 24);
    const withHoldout = buildBrowserSyncCases(true);
    assert.equal(withHoldout.length, 28);

    const p04a = cases.find((c) => c.evalCase.id === "SYNC-P04A")!;
    assert.ok(p04a);

    const passJson = buildDemoSyncSampleJson(p04a.evalCase.expected, "pass");
    const passGrade = gradePastedSyncJson(passJson, p04a.evalCase.expected);
    assert.equal(passGrade.formatValid, true);
    assert.equal(passGrade.semanticPassed, true);

    const failJson = buildDemoSyncSampleJson(p04a.evalCase.expected, "semantic_fail");
    const failGrade = gradePastedSyncJson(failJson, p04a.evalCase.expected);
    assert.equal(failGrade.formatValid, true, "Malformed-semantics JSON must still pass format validity");
    assert.equal(failGrade.semanticPassed, false, "Wrong onstage_present must fail semantic accuracy");
  });

  it("builds A->F load progression, Brain A/B/C deltas, blind shuffle, and L2 audits", () => {
    const loadCases = buildBrowserLoadCases();
    assert.equal(loadCases.length, 9);
    const loadA = loadCases.find((x) => x.evalCase.id === "LOAD-A")!;
    const loadE = loadCases.find((x) => x.evalCase.id === "LOAD-E")!;
    assert.ok(loadE.systemChars > loadA.systemChars + 1000);

    const brainCases = buildBrowserBrainCases(false);
    assert.equal(brainCases.length, 6);
    const first = brainCases[0];
    assert.ok(first.variants.B_compact_decisions.deltaFromA < 0);
    assert.ok(first.variants.C_direct_contract.deltaFromA < first.variants.B_compact_decisions.deltaFromA);

    const demos = buildDemoBrainBlindOutputs(first.evalCase);
    const shuffled = createBlindShuffleSession(first.evalCase, demos, "seed-42");
    assert.equal(shuffled.length, 3);
    assert.deepEqual(
      shuffled.map((x) => x.blindLabel),
      ["样本 X", "样本 Y", "样本 Z"]
    );
    assert.ok(shuffled.every((x) => x.formatValid && x.leakFree));

    const l2 = runBrowserL2Audits();
    assert.equal(l2.length, 4);
    assert.ok(l2.every((x) => x.record.passed));
  });

  it("generates safe CLI commands without embedding real secrets and exports Markdown report", () => {
    const offlineCmd = generateCliCommand({
      layer: "all",
      live: false,
      provider: "openai",
      model: "deepseek-chat",
      baseUrl: "",
      variants: ["A_full_notes", "B_compact_decisions", "C_direct_contract"],
      blind: true,
      includeHoldout: false,
      maxCalls: 12,
      budgetUsd: 0.5,
      moduleFilter: "",
      caseFilter: "",
    });
    assert.equal(offlineCmd.includes("--live"), false);
    assert.ok(offlineCmd.includes("--variants=A,B,C"));

    const liveCmd = generateCliCommand({
      layer: "l1-sync",
      live: true,
      provider: "openai",
      model: "deepseek-chat",
      baseUrl: "https://api.deepseek.com/v1",
      variants: ["A_full_notes"],
      blind: false,
      includeHoldout: true,
      maxCalls: 12,
      budgetUsd: 0.5,
      moduleFilter: "a02",
      caseFilter: "",
    });
    assert.ok(liveCmd.includes("NDE_EVAL_API_KEY="));
    assert.ok(liveCmd.includes("--live"));
    assert.ok(liveCmd.includes("--include-holdout"));

    const md = exportBrowserMarkdownReport({
      l0: runBrowserL0Checks(),
      syncCases: buildBrowserSyncCases(false),
      loadCases: buildBrowserLoadCases(),
      brainCases: buildBrowserBrainCases(false),
      l2Audits: runBrowserL2Audits(),
      manualSyncGrades: {},
      includeHoldout: false,
    });
    assert.ok(md.includes("12/12 PASS"));
    assert.ok(md.includes("LOAD-A"));
  });
});
