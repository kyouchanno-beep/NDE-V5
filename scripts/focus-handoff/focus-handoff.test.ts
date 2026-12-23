import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  runAllFocusHandoffReplays,
  type FocusRuntime,
  type ScenarioVariantSnapshot,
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

import { describeFocus } from "./description.ts";

const replayPromise = runAllFocusHandoffReplays();
const ruleModes = ["handoff_rules", "handoff_fix_plus_shift_observe"] as const;
const candidates = ["handoff_fix", ...ruleModes] as const;
const allModes = ["baseline", ...candidates] as const;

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

test("transforms: all 4 modes and live_scene coexistence load cleanly with exact intercepts", async () => {
  const base = await loadFocusHandoffRuntime({ mode: "baseline" });
  const fix = await loadFocusHandoffRuntime({ mode: "handoff_fix" });
  const rules = await loadFocusHandoffRuntime({ mode: "handoff_rules" });
  const shift = await loadFocusHandoffRuntime({ mode: "handoff_fix_plus_shift_observe" });
  const live = (await loadFocusHandoffRuntime({
    mode: "handoff_fix_plus_shift_observe",
    withLiveScene: true,
  })) as unknown as FocusRuntime;

  assert.deepEqual(base.hits, { types: 0, funnel: 0, prompts: 0, state: 0, llm: 0, firewall: 0 });
  assert.deepEqual(fix.hits, { types: 0, funnel: 0, prompts: 1, state: 0, llm: 0, firewall: 0 });
  assert.deepEqual(rules.hits, { types: 1, funnel: 1, prompts: 1, state: 1, llm: 0, firewall: 0 });
  assert.deepEqual(shift.hits, { types: 1, funnel: 1, prompts: 1, state: 1, llm: 0, firewall: 0 });
  assert.deepEqual(live.hits, { types: 1, funnel: 1, prompts: 1, state: 1, llm: 1, firewall: 1 });
  assert.equal(typeof live.isLiveSceneContinue, "function");
});

test("纯交接逐步复现基线的状态和调度，换场实验只在 S1 产生差异", async () => {
  const out = await replayPromise;
  assert.ok(out.identicalHandoffSteps > 0); // The replay asserts macro, micro, compass & wakeup at each step.
  const decision = ({ mode, syncVerificationLine, brainHandoffLine, ...rest }: ScenarioVariantSnapshot) =>
    structuredClone(rest);
  for (const { id, variants } of out.scenarios) {
    assert.deepEqual(decision(variants.handoff_fix), decision(variants.baseline), id);
    if (id !== "S1") {
      const { mode: _rules, ...rules } = variants.handoff_rules;
      const { mode: _shift, ...shift } = variants.handoff_fix_plus_shift_observe;
      assert.deepEqual(structuredClone(shift), structuredClone(rules), id);
    }
  }
});

test("S1 换地点继续切磋：仅换场实验续观，旧舞台仍静音", async () => {
  const { variants } = (await replayPromise).scenarios.find((s) => s.id === "S1")!;
  for (const mode of ["baseline", "handoff_fix", "handoff_rules"] as const) {
    assert.equal(variants[mode].funnelMode, "spread");
    assert.equal(variants[mode].staleOnstageDirection, true);
  }
  const shift = variants.handoff_fix_plus_shift_observe;
  assert.equal(shift.funnelMode, "candidate");
  assert.equal(shift.staleOnstageDirection, true);
  assert.match(shift.brainHandoffLine, /旧舞台已静音/);
  assert.match(shift.syncVerificationLine, /F4、F6/);
  assert.deepEqual(shift.wakeup, variants.handoff_rules.wakeup);
  assert.deepEqual(shift.trackedSparkStatuses, variants.handoff_rules.trackedSparkStatuses);
  assert.deepEqual(shift.selectedSparkIds, variants.handoff_rules.selectedSparkIds);
});

test("换场实验要求绑定的进行中切口和可核事实，同名异卡或裸层级不能续观", async () => {
  const rt = (await loadFocusHandoffRuntime({
    mode: "handoff_fix_plus_shift_observe",
  })) as unknown as FocusRuntime;
  const card = {
    id: "SP_2_1", sourceType: "thread", status: "available", shownCount: 1,
    createdFloor: 2, onstage_spark: "工坊水车试转", focusTag: "工坊水车试转",
  };
  const turn = {
    floor: 4, isNewFloorAdvance: true, sparks: [card], consumedIds: [],
    inProgressIds: [card.id], sceneShifted: false, playerStance: "investing",
    nextStageMode: "play_picks", factLine: "林砚调试工坊水车试转，车轮仍有异响",
    factEpistemic: "fact", factCertainty: "confirmed", factInvolved: ["林砚"], improvSeed: "",
  };
  const candidate = rt.advanceFunnelOnSync(turn).funnel;
  assert.equal(candidate.mode, "candidate");
  const move = { ...turn, floor: 6, funnel: candidate, sceneShifted: true };
  assert.equal(rt.advanceFunnelOnSync(move).funnel.mode, "candidate");
  assert.equal(rt.advanceFunnelOnSync({ ...move, factLine: "" }).funnel.mode, "spread");
  assert.equal(rt.advanceFunnelOnSync({ ...move, factEpistemic: "belief" }).funnel.mode, "spread");
  const other = { ...card, id: "SP_2_2" };
  assert.equal(rt.advanceFunnelOnSync({
    ...move, sparks: [card, other], inProgressIds: [other.id],
  }).funnel.mode, "spread");

  const converged = rt.advanceFunnelOnSync({ ...move, sceneShifted: false }).funnel;
  assert.equal(converged.mode, "converged");
  const next = { ...move, floor: 8, funnel: converged };
  assert.equal(rt.advanceFunnelOnSync(next).funnel.mode, "converged");
  assert.equal(rt.advanceFunnelOnSync({
    ...next, sparks: [{ ...other, funnelLayer: "L1", focusTag: "新船交付" }],
    inProgressIds: [other.id],
  }).funnel.mode, "spread");
});

test("S2A & S2B 纯交接只提示本盒卡题，规则轨另存展示名和换场原因", async () => {
  const out = await replayPromise;
  const s2a = out.scenarios.find((s) => s.id === "S2A")!;
  const s2b = out.scenarios.find((s) => s.id === "S2B")!;

  // S2A: baseline remains stuck on the old road-scene card head; only rules can persist a refined displayFocus
  assert.match(s2a.variants.baseline.syncVerificationLine, /傍晚槐荫巷口旧灯笼微晃/);
  assert.doesNotMatch(s2a.variants.baseline.syncVerificationLine, /槐荫巷口退银托付/);
  const text = s2a.variants.handoff_fix;
  assert.equal(text.funnelDisplayFocus, s2a.variants.baseline.funnelFocus);
  assert.match(text.syncVerificationLine, /先核对玩家本人输入.*F40、F42.*待核标题.*本盒纵深卡题「槐荫巷口退银托付」.*备选/);
  assert.match(s2b.variants.handoff_fix.brainHandoffLine, /未细分具体原因/);
  assert.doesNotMatch(s2b.variants.handoff_fix.brainHandoffLine, /经玩家主动转向|scene_shifted=true/);
  for (const mode of ruleModes) {
    const v = s2a.variants[mode];
    assert.equal(v.funnelMode, "converged");
    assert.equal(v.funnelDisplayFocus, "槐荫巷口退银托付");
    assert.match(v.syncVerificationLine, /待核标题「槐荫巷口退银托付」/);
    assert.match(v.syncVerificationLine, /容许不确定按实填 "observing"/);
    assert.match(v.brainHandoffLine, /待核标题「槐荫巷口退银托付」/);
  }

  // Only the rule experiments store an explicit exit reason.
  assert.match(s2b.variants.baseline.brainHandoffLine, /经玩家主动转向安全退回多向铺开/);
  for (const mode of ruleModes) {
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

test("S3 记下未来约定后散场: all 4 tracks exit cleanly, retire venue card, and block reopen", async () => {
  const out = await replayPromise;
  const s3 = out.scenarios.find((s) => s.id === "S3")!;

  for (const mode of allModes) {
    const v = s3.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.equal(v.staleOnstageDirection, true);
    assert.equal(Object.entries(v.trackedSparkStatuses).find(([k]) => k.startsWith("戏台后台L1"))?.[1], "expired");
    assert.equal(v.reopenBlockedOriginal, true);
    assert.equal(v.reopenBlockedRefined, true);
  }
  assert.match(s3.variants.baseline.brainHandoffLine, /经玩家主动转向/);
  assert.match(s3.variants.handoff_fix.brainHandoffLine, /未细分具体原因/);
  for (const mode of ruleModes) {
    assert.equal(s3.variants[mode].latestClosedRecord?.exitReason, "scene_shifted");
    assert.match(s3.variants[mode].brainHandoffLine, /scene_shifted=true/);
    assert.doesNotMatch(s3.variants[mode].brainHandoffLine, /经玩家主动转向/);
  }
});

test("S4 撤掉赌注却另邀对方: only rule experiments retire refined-tag L1 bet card & block refined-alias reopen (catching baseline gap)", async () => {
  const out = await replayPromise;
  const s4 = out.scenarios.find((s) => s.id === "S4")!;

  // Document real baseline defect: old bet L1 card with Brain's refined focusTag was NOT retired
  // and Brain could reopen the exited wager under its refined focus name!
  assert.equal(
    Object.entries(s4.variants.baseline.trackedSparkStatuses).find(([k]) => k.startsWith("赌约提问L1"))?.[1],
    "available"
  );
  assert.equal(s4.variants.baseline.reopenBlockedRefined, false);

  assert.equal(s4.variants.handoff_fix.reopenBlockedRefined, false);
  assert.equal(Object.values(s4.variants.handoff_fix.trackedSparkStatuses)[0], "available");
  assert.match(s4.variants.handoff_fix.latestImprovDetail, /运河夜游船票/);

  // Both rule tracks fix BOTH issues while preserving the new boat-ticket improv_seed
  for (const mode of ruleModes) {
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

test("S5 吃完饭自然结束: all 4 tracks drop to spread without promotion or pierce", async () => {
  const out = await replayPromise;
  const s5 = out.scenarios.find((s) => s.id === "S5")!;

  for (const mode of allModes) {
    const v = s5.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.equal(v.staleOnstageDirection, true);
    assert.equal(Object.entries(v.trackedSparkStatuses).find(([k]) => k.startsWith("面馆夜宵"))?.[1], "consumed");
  }
});

test("C1 同场两件事 + fde1ef4 归属回归: candidate warns about mixed floor and refuses promotion on observing/uninvolved/undefined", async () => {
  const out = await replayPromise;
  const c1 = out.scenarios.find((s) => s.id === "C1")!;

  for (const mode of candidates) {
    const v = c1.variants[mode];
    assert.equal(v.funnelMode, "spread");
    // Preserves fde1ef4 prompt invariants
    assert.match(v.syncVerificationLine, /绑定观察切口：/);
    assert.match(v.syncVerificationLine, /尚未确认玩家本人投入/);
    assert.match(v.syncVerificationLine, /同场认真追问\/投入的是另一件事/);
    // Adds mixed-floor guard
    assert.match(v.syncVerificationLine, /同楼层可能混有另一件事，勿整段绑定/);
    assert.doesNotMatch(v.syncVerificationLine, /家书/);
  }

  // Explicitly run fde1ef4 omitted-stance attribution check directly inside all candidate runtimes
  for (const mode of candidates) {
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

test("C2A/B 伙计可误认买主，玩家可以顺势扮演，误会和购买意愿分开", async () => {
  const { scenarios } = await replayPromise;
  const belief = scenarios.find((s) => s.id === "C2A")!.variants;
  const engage = scenarios.find((s) => s.id === "C2B")!.variants;
  for (const mode of allModes) {
    assert.equal(belief[mode].brainDeliveryStatus, "offline_inspection_only");
    assert.match(belief[mode].beliefLedgerLine!, /主观.*买下.*知情.持有者：伙计/);
    assert.equal(belief[mode].beliefLedgerLine, engage[mode].beliefLedgerLine);
    assert.equal(engage[mode].funnelMode, "candidate");
    assert.match(engage[mode].funnelFocus, /扮作买主/);
  }
  assert.equal(belief.baseline.funnelMode, "candidate");
  assert.equal(belief.handoff_fix.funnelMode, "candidate");
  assert.match(belief.baseline.syncVerificationLine, /想买下/);
  for (const mode of candidates) {
    assert.doesNotMatch(belief[mode].syncVerificationLine, /想买下/);
    assert.doesNotMatch(belief[mode].brainHandoffLine, /想买下/);
    assert.match(engage[mode].syncVerificationLine, /同楼即兴切口.*扮作买主/);
  }
  for (const mode of ruleModes) assert.equal(belief[mode].funnelMode, "spread");
});

test("同楼另有事实不能把无卡的主观看法变成核验标题", async () => {
  const rt = (await loadFocusHandoffRuntime({ mode: "handoff_fix" })) as unknown as FocusRuntime;
  const state = rt.createDefaultState();
  state.micro.recentFacts = [
    { floor: 4, fact: "有人猜他会买地", epistemicType: "belief", certainty: "confirmed" },
    { floor: 4, fact: "当晚下过雨", epistemicType: "fact", certainty: "confirmed" },
  ];
  const text = describeFocus(state, {
    focus: "他会买地", originFloor: 4, lastActiveFloor: 4, sourceSparkIds: [],
    entities: [], evidenceExcerpts: [], engagedTurns: 1,
  });
  assert.match(text, /F4.*持有者/);
  assert.doesNotMatch(text, /买地|下过雨/);
});

test("C2 未执行计划不作兴趣证据，换场不续观", async () => {
  const c2 = (await replayPromise).scenarios.find((s) => s.id === "C2")!;
  for (const mode of candidates) {
    const v = c2.variants[mode];
    assert.equal(v.funnelMode, "spread");
    assert.doesNotMatch(v.syncVerificationLine, /学徒计划明早替林砚去打听染坊清仓底价/);
    assert.match(v.syncVerificationLine, /不作既成事实或玩家兴趣依据/);
  }
});

test("C3 明确退出后 NPC 单方面拉回 + 换名防绕过: both original and refined aliases blocked on candidate runtimes", async () => {
  const out = await replayPromise;
  const c3 = out.scenarios.find((s) => s.id === "C3")!;

  for (const mode of ruleModes) {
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

  for (const mode of candidates) {
    // 1) Rename does NOT reset unengagedBoxes (2nd unengaged box aborts cleanly)
    assert.equal(safety.renameDoesNotResetUnengaged[mode].modeAfterMerge, "spread");
    assert.equal(safety.renameDoesNotResetUnengaged[mode].closedOutcome, "aborted");
    assert.equal(safety.renameDoesNotResetUnengaged[mode].exitReason, mode === "handoff_fix" ? undefined : "unengaged_timeout");

    // 2) Legacy save compatibility (no exitReason -> neutral wording, never "经玩家主动转向")
    assert.equal(safety.legacySaveCompat[mode].sanitizedOk, true);
    assert.equal(safety.legacySaveCompat[mode].avoidsFalseActivePivot, true);
    assert.match(safety.legacySaveCompat[mode].brainHandoffLine, /记录未细分具体原因/);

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

test("静态检查：补丁没有动态正则，生产锚点文件均存在", () => {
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
