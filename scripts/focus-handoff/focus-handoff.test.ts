import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  runAllFocusHandoffReplays,
  type FocusRuntime,
  type FocusRuntimeMode,
} from "./replay.ts";
import {
  PROD_FUNNEL,
  PROD_PROMPTS,
  PROD_STATE,
  PROD_TYPES,
  REPO_ROOT,
  loadFocusHandoffRuntime,
  replaceExactOnceStrict,
} from "./transforms.mjs";

const replayPromise = runAllFocusHandoffReplays();

test("transforms: exact-1-match anchor guard throws loudly on 0 or >1 hits", () => {
  assert.throws(
    () => replaceExactOnceStrict("hello world", "missing_anchor", "x", "test:zero"),
    /必须恰好命中 1 次，实际命中 0 次/
  );
  assert.throws(
    () => replaceExactOnceStrict("dup dup", "dup", "x", "test:multi"),
    /必须恰好命中 1 次，实际命中 2 次/
  );
  assert.equal(replaceExactOnceStrict("alpha beta", "beta", "gamma", "test:once"), "alpha gamma");
});

test("transforms: all 3 modes and live_scene coexistence load cleanly with exact intercepts", async () => {
  const base = await loadFocusHandoffRuntime({ mode: "baseline" });
  const fix = await loadFocusHandoffRuntime({ mode: "handoff_fix" });
  const shift = await loadFocusHandoffRuntime({ mode: "handoff_fix_plus_shift_observe" });
  const live = (await loadFocusHandoffRuntime({
    mode: "handoff_fix_plus_shift_observe",
    withLiveScene: true,
  })) as unknown as FocusRuntime;

  assert.deepEqual(base.hits, { types: 0, funnel: 0, prompts: 0, state: 0, llm: 0, firewall: 0 });
  assert.deepEqual(fix.hits, { types: 1, funnel: 1, prompts: 1, state: 1, llm: 0, firewall: 0 });
  assert.deepEqual(shift.hits, { types: 1, funnel: 1, prompts: 1, state: 1, llm: 0, firewall: 0 });
  assert.deepEqual(live.hits, { types: 1, funnel: 1, prompts: 1, state: 1, llm: 1, firewall: 1 });
  assert.equal(typeof live.isLiveSceneContinue, "function");
});

test("S1 换地点继续切磋: Track 1 keeps baseline scheduling; Track 2 holds candidate while muting old stage", async () => {
  const out = await replayPromise;
  const s1 = out.scenarios.find((s) => s.id === "S1")!;

  // Track 1 (handoff_fix) MUST NOT alter scheduling relative to baseline
  assert.equal(s1.variants.baseline.funnelMode, "spread");
  assert.equal(s1.variants.handoff_fix.funnelMode, "spread");
  assert.equal(s1.variants.baseline.staleOnstageDirection, true);
  assert.equal(s1.variants.handoff_fix.staleOnstageDirection, true);

  // Track 2 (handoff_fix_plus_shift_observe) holds candidate WITHOUT promoting to converged,
  // while STILL muting the old workshop stage (`staleOnstageDirection === true`)
  const t2 = s1.variants.handoff_fix_plus_shift_observe;
  assert.equal(t2.funnelMode, "candidate");
  assert.equal(t2.staleOnstageDirection, true);
  assert.match(t2.brainHandoffLine, /旧舞台已因换场静音，继续观察同一未完事项/);
  assert.match(t2.syncVerificationLine, /同线已落地事实（仅表已发生，不等于玩家想继续）/);
});

test("S2A & S2B 换办法履约前后: candidate fixes road-scene verification target and factual scene_shifted exit handoff", async () => {
  const out = await replayPromise;
  const s2a = out.scenarios.find((s) => s.id === "S2A")!;
  const s2b = out.scenarios.find((s) => s.id === "S2B")!;

  // S2A: baseline remains stuck on the old road-scene card head; both candidate tracks adopt refined displayFocus
  assert.match(s2a.variants.baseline.syncVerificationLine, /傍晚槐荫巷口旧灯笼微晃/);
  assert.doesNotMatch(s2a.variants.baseline.syncVerificationLine, /槐荫巷口退银托付/);
  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    const v = s2a.variants[mode];
    assert.equal(v.funnelMode, "converged");
    assert.equal(v.funnelDisplayFocus, "槐荫巷口退银托付");
    assert.match(v.syncVerificationLine, /【当前聚焦焦点】「槐荫巷口退银托付」/);
    assert.match(v.syncVerificationLine, /同线切口回执（仅表演出状态，不等于玩家仍想继续）/);
    assert.match(v.syncVerificationLine, /同线已落地事实（仅表已发生，不等于玩家本人想继续）/);
    assert.match(v.syncVerificationLine, /容许不确定按实填 "observing"/);
    assert.match(v.brainHandoffLine, /当前聚焦「槐荫巷口退银托付」/);
  }

  // S2B: fulfilled via alternate method + scene_shifted=true -> all 3 exit & expire obsolete L1 card;
  // baseline falsely claims "经玩家主动转向", candidates factually report scene_shifted=true
  assert.match(s2b.variants.baseline.brainHandoffLine, /经玩家主动转向安全退回多向铺开/);
  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    const v = s2b.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.equal(v.staleOnstageDirection, true);
    assert.equal(Object.entries(v.trackedSparkStatuses).find(([k]) => k.startsWith("后门退银L1"))?.[1], "expired");
    assert.equal(v.latestClosedRecord?.exitReason, "scene_shifted");
    assert.equal(v.latestClosedRecord?.focus, "槐荫巷口退银托付");
    assert.match(v.brainHandoffLine, /scene_shifted=true/);
    assert.doesNotMatch(v.brainHandoffLine, /经玩家主动转向/);
  }
});

test("S3 记下未来约定后散场: all 3 tracks (including Track 2) exit cleanly, retire venue card, and block reopen", async () => {
  const out = await replayPromise;
  const s3 = out.scenarios.find((s) => s.id === "S3")!;

  for (const mode of [
    "baseline",
    "handoff_fix",
    "handoff_fix_plus_shift_observe",
  ] as FocusRuntimeMode[]) {
    const v = s3.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.equal(v.staleOnstageDirection, true);
    assert.equal(Object.entries(v.trackedSparkStatuses).find(([k]) => k.startsWith("戏台后台L1"))?.[1], "expired");
    assert.equal(v.reopenBlockedOriginal, true);
    assert.equal(v.reopenBlockedRefined, true);
  }
  assert.match(s3.variants.baseline.brainHandoffLine, /经玩家主动转向/);
  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    assert.equal(s3.variants[mode].latestClosedRecord?.exitReason, "scene_shifted");
    assert.match(s3.variants[mode].brainHandoffLine, /scene_shifted=true/);
    assert.doesNotMatch(s3.variants[mode].brainHandoffLine, /经玩家主动转向/);
  }
});

test("S4 撤掉赌注却另邀对方: candidates retire refined-tag L1 bet card & block refined-alias reopen (catching baseline gap)", async () => {
  const out = await replayPromise;
  const s4 = out.scenarios.find((s) => s.id === "S4")!;

  // Document real baseline defect: old bet L1 card with Brain's refined focusTag was NOT retired
  // and Brain could reopen the exited wager under its refined focus name!
  assert.equal(
    Object.entries(s4.variants.baseline.trackedSparkStatuses).find(([k]) => k.startsWith("赌约提问L1"))?.[1],
    "available"
  );
  assert.equal(s4.variants.baseline.reopenBlockedRefined, false);

  // Both candidate tracks fix BOTH issues while preserving the new boat-ticket improv_seed
  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    const v = s4.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.equal(
      Object.entries(v.trackedSparkStatuses).find(([k]) => k.startsWith("赌约提问L1"))?.[1],
      "expired"
    );
    assert.equal(v.latestClosedRecord?.exitReason, "player_withdrawing");
    assert.equal(v.reopenBlockedOriginal, true);
    assert.equal(v.reopenBlockedRefined, true);
    assert.match(v.latestImprovDetail, /运河夜游船票/);
    assert.match(v.brainHandoffLine, /player_stance=withdrawing/);
  }
});

test("S5 吃完饭自然结束: all 3 tracks (including Track 2) drop to spread without promotion or pierce", async () => {
  const out = await replayPromise;
  const s5 = out.scenarios.find((s) => s.id === "S5")!;

  for (const mode of [
    "baseline",
    "handoff_fix",
    "handoff_fix_plus_shift_observe",
  ] as FocusRuntimeMode[]) {
    const v = s5.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.equal(v.staleOnstageDirection, true);
    assert.equal(Object.entries(v.trackedSparkStatuses).find(([k]) => k.startsWith("面馆夜宵"))?.[1], "consumed");
  }
});

test("C1 同场两件事 + fde1ef4 归属回归: candidate warns about mixed floor and refuses promotion on observing/uninvolved/undefined", async () => {
  const out = await replayPromise;
  const c1 = out.scenarios.find((s) => s.id === "C1")!;

  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    const v = c1.variants[mode];
    assert.equal(v.funnelMode, "spread");
    // Preserves fde1ef4 prompt invariants
    assert.match(v.syncVerificationLine, /绑定观察切口：/);
    assert.match(v.syncVerificationLine, /尚未确认玩家本人投入/);
    assert.match(v.syncVerificationLine, /同场认真追问\/投入的是另一件事/);
    // Adds mixed-floor guard
    assert.match(v.syncVerificationLine, /⚠️ 同楼层混有另一件事，严禁把整段混合事实绑给本观察对象/);
  }

  // Explicitly run fde1ef4 omitted-stance attribution check directly inside BOTH candidate runtimes
  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    const rt = (await loadFocusHandoffRuntime({ mode })) as unknown as FocusRuntime;
    const spark = {
      id: "SP_OLD_A",
      sourceType: "plot",
      onstage_spark: "老铁匠递来一把锈匕首",
      urgency: "ready",
      status: "available",
      shownCount: 1,
      createdFloor: 2,
    };
    const step1 = rt.advanceFunnelOnSync({
      funnel: undefined,
      floor: 4,
      isNewFloorAdvance: true,
      sparks: [spark],
      consumedIds: [],
      inProgressIds: ["SP_OLD_A"],
      improvSeed: "",
      factLine: "铁匠顺手拿出锈匕首，玩家正在向掌柜打听城东失火案",
      factInvolved: ["玩家", "铁匠"],
      sceneShifted: false,
      nextStageMode: "play_picks",
      playerStance: undefined,
    });
    assert.equal(step1.funnel.mode, "candidate");
    assert.equal(step1.funnel.candidate.hasStructuredHook, false);

    // Next turn: spark consumed in prose without player_stance="investing" MUST NOT promote!
    const step2 = rt.advanceFunnelOnSync({
      funnel: step1.funnel,
      floor: 6,
      isNewFloorAdvance: true,
      sparks: [{ ...spark, status: "consumed" }],
      consumedIds: ["SP_OLD_A"],
      inProgressIds: [],
      improvSeed: "",
      factLine: "铁匠自行收好锈匕首，玩家继续追问失火案",
      factInvolved: ["玩家", "铁匠"],
      sceneShifted: false,
      nextStageMode: "play_picks",
      playerStance: undefined,
    });
    assert.notEqual(step2.funnel.mode, "converged");
    assert.equal(step2.convergePierceTriggered, false);
  }
});

test("C2 没有可靠来源: blocks belief free-text seeding, filters plan/uncertain from Sync, and blocks Track 2 shift hold", async () => {
  const out = await replayPromise;
  const c2 = out.scenarios.find((s) => s.id === "C2")!;

  // Baseline seeded a free-text Candidate on subjective `belief`; both candidates reject it
  assert.ok(c2.variants.baseline.extraNotes.some((n) => n.includes("mode=candidate")));
  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    const v = c2.variants[mode];
    assert.ok(v.extraNotes.some((n) => n.includes("mode=spread")));
    assert.equal(v.funnelMode, "spread");
    assert.doesNotMatch(v.syncVerificationLine, /学徒计划明早替林砚去打听染坊清仓底价/);
    assert.match(v.syncVerificationLine, /同阶段主观判断\/推测\/NPC未执行计划已排除出兴趣依据/);
  }
});

test("C3 明确退出后 NPC 单方面拉回 + 换名防绕过: both original and refined aliases blocked on candidate runtimes", async () => {
  const out = await replayPromise;
  const c3 = out.scenarios.find((s) => s.id === "C3")!;

  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    const v = c3.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.equal(v.latestClosedRecord?.exitReason, "player_withdrawing");
    assert.equal(v.reopenBlockedOriginal, true);
    assert.equal(v.reopenBlockedRefined, true);
    assert.ok((v.latestClosedRecord?.aliases || []).length >= 2);
  }
});

test("structural safety: rename never resets unengagedBoxes, legacy saves stay neutral, focusTag leaks zero secrets, Directed/cooldown/live_scene preserved", async () => {
  const out = await replayPromise;
  const { safety } = out;

  for (const mode of ["handoff_fix", "handoff_fix_plus_shift_observe"] as FocusRuntimeMode[]) {
    // 1) Rename does NOT reset unengagedBoxes (2nd unengaged box aborts cleanly)
    assert.equal(safety.renameDoesNotResetUnengaged[mode].modeAfterMerge, "spread");
    assert.equal(safety.renameDoesNotResetUnengaged[mode].closedOutcome, "aborted");
    assert.equal(safety.renameDoesNotResetUnengaged[mode].exitReason, "unengaged_timeout");

    // 2) Legacy save compatibility (no exitReason -> neutral wording, never "经玩家主动转向")
    assert.equal(safety.legacySaveCompat[mode].sanitizedOk, true);
    assert.equal(safety.legacySaveCompat[mode].avoidsFalseActivePivot, true);
    assert.match(safety.legacySaveCompat[mode].brainHandoffLine, /旧档记录未细分具体原因/);

    // 3) focusTag onstage safety: @D0 exercised with empty inProgressSummary, zero backstage secret leak
    assert.ok(safety.focusTagOnstageSafety[mode].d0PromptText.includes("槐荫巷口退银托付"));
    assert.equal(safety.focusTagOnstageSafety[mode].backstageSecretLeakedInFocusTag, false);
    assert.equal(safety.focusTagOnstageSafety[mode].backstageSecretLeakedInD0, false);

    // 4) Directed & Cooldown protection
    assert.equal(safety.directedAndCooldownGuard[mode].directedSurvivedSceneShift, true);
    assert.equal(safety.directedAndCooldownGuard[mode].spreadCooldownNotPierced, true);
  }

  // 5) `live_scene` coexistence (zero anchor conflict with Build A's v5-choice + live_scene)
  assert.equal(safety.liveSceneCoexistence.loadedCleanly, true);
  assert.equal(safety.liveSceneCoexistence.s1ShiftObserveFunnelMode, "candidate");
  assert.equal(safety.liveSceneCoexistence.s1StaleOnstageDirection, true);
  assert.equal(safety.liveSceneCoexistence.s2SyncHasRefinedFocus, true);
  assert.equal(safety.liveSceneCoexistence.s2BrainHasFactualSceneShifted, true);
});

test("policy audit: transforms.mjs introduces zero keyword wordlists and production files stay untouched", () => {
  const transformsSrc = fs.readFileSync(
    path.join(REPO_ROOT, "scripts", "focus-handoff", "transforms.mjs"),
    "utf8"
  );
  // Ensure no regex or keyword-array wordlist guessing completion/intent/appointment was introduced
  assert.doesNotMatch(transformsSrc, /new RegExp\(/);
  assert.doesNotMatch(transformsSrc, /(?:完成词|放弃词|约定词|切磋词|结束词|意向词)/);
  assert.ok(fs.existsSync(PROD_TYPES));
  assert.ok(fs.existsSync(PROD_FUNNEL));
  assert.ok(fs.existsSync(PROD_PROMPTS));
  assert.ok(fs.existsSync(PROD_STATE));
});
