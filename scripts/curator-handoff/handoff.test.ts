import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPayloadForSecretLeaks } from "../../curator/isolation";
import { updateReunionCandidateStatus } from "../../curator/offscreen";
import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import { buildBrainInitPrompt } from "../../nde-v5/prompts";
import { applySyncResult } from "../../nde-v5/state";
import { COMPOSITION_CANDIDATE_SPEC, transformBrainPromptPairForComposition } from "../composition-playtest/candidate";
import { buildReunionBridgePacket } from "../curator-reunion/reunion-bridge";
import { ALL_SECRET_MARKERS, buildDepartureChronicleStore } from "../curator-reunion/scenario";
import { withReunion } from "./handoff";
import { boatCase, compositionTick, publicEnding } from "./scenario";

function sample() {
  const fixture = boatCase("passing");
  return { ...fixture, ...compositionTick(fixture.live) };
}
type Sample = ReturnType<typeof sample>;

function expectUntouched({ live, ctx, base, review }: Sample) {
  assert.equal(withReunion(base, ctx, live, review), base);
}

test("真实 A Tick 只在尾句前补一次原话与可舍设想，原提示、生产账、D0、绘卷都不变", () => {
  const fixture = sample();
  const { live, ctx, base, review, isolationReceipt } = fixture;
  const before = structuredClone(fixture);
  const d0 = compileAdvisoryCompass(live.state);
  const candidate = review.offscreenStore.reunionCandidates[0];
  const old = review.chronicleStore.promises[0];
  const result = withReunion(base, ctx, live, review);
  const tail = "\n" + COMPOSITION_CANDIDATE_SPEC.userTailReplacement;
  const head = base.userPrompt.slice(0, -tail.length);
  assert.equal(ctx.recentTurns[0].floor, 11);
  assert.equal(base.userPrompt.includes(old.evidenceQuote), false);
  assert.equal(base.userPrompt.includes(candidate.spoilerSafeSurfaceCue), false);
  assert.equal(result.systemPrompt, base.systemPrompt);
  assert.ok(result.userPrompt.startsWith(head));
  assert.ok(result.userPrompt.endsWith(tail));
  const addition = result.userPrompt.slice(head.length, -tail.length);
  for (const text of [old.evidenceQuote, candidate.spoilerSafeSurfaceCue, candidate.naturalTriggerCondition]) {
    assert.ok(addition.includes(text));
  }
  assert.ok(addition.includes("不能记为已发生"));
  assert.deepEqual(auditPayloadForSecretLeaks(addition, [
    ...ALL_SECRET_MARKERS, candidate.targetFocus, candidate.backstageContextForBrain,
    review.offscreenStore.runs[0].evolutions[0].offscreenChange, candidate.id,
  ]), []);
  assert.equal(withReunion(result, ctx, live, review), result);
  assert.equal(isolationReceipt.productionStateMutated, false);
  assert.deepEqual(fixture, before);
  assert.ok(d0.d0Text);
  assert.deepEqual(compileAdvisoryCompass(live.state), d0);
  assert.ok(!d0.d0Text.includes(candidate.spoilerSafeSurfaceCue));
  const { playerVisibleView } = buildReunionBridgePacket({ ...review, bindings: [review.binding], liveSource: live });
  assert.equal(playerVisibleView.offscreenBulletinDeliveredToPlayer, false);
  assert.deepEqual(auditPayloadForSecretLeaks(playerVisibleView, [...ALL_SECRET_MARKERS, candidate.spoilerSafeSurfaceCue]), []);
});

test("不给材料、待审、驳回、已落地或无候选都保持同一 A 对象", () => {
  const fixture = sample();
  const { live, ctx, base, review, quarantined } = fixture;
  assert.equal(withReunion(base, ctx, live), base);
  const verdict = buildReunionBridgePacket({ ...review, liveSource: live, bindings: [review.binding], offscreenStore: quarantined });
  assert.equal(verdict.brainPrivatePackets[0].bridgeStatus, "eligible_for_brain_review");
  for (const offscreenStore of [
    quarantined,
    updateReunionCandidateStatus(quarantined, review.binding.candidateId, "dismissed"),
    { ...quarantined, reunionCandidates: [] },
  ]) expectUntouched({ ...fixture, review: { ...review, offscreenStore } });
  review.liveContext.publiclyLandedEvolutionIds = [review.binding.evolutionId];
  expectUntouched(fixture);
});

test("拒绝仍有同一笔镇纸关联，提早介入、退租和继续留在上游也不约回", () => {
  for (const branch of ["refusal", "early", "changed", "away"] as const) {
    const fixture = boatCase(branch);
    const { live, review } = fixture;
    const { brainPrivatePackets: [packet] } = buildReunionBridgePacket({
      ...review, liveSource: live, bindings: [review.binding],
    });
    if (branch === "away") assert.equal(packet.bridgeStatus, "eligible_for_brain_review");
    else {
      assert.deepEqual(live.state.micro.recentFacts.at(-1)?.relatedIds, ["F_F1_PAPERWEIGHT"]);
      assert.equal(packet.bridgeStatus, "withdrawn_premise_invalidated");
    }
    expectUntouched({ ...fixture, ...compositionTick(live) });
  }
});

test("不沿用上一次放行，重验分支、历史、当前楼、署名、公开账与前提", () => {
  const fixture = sample();
  assert.notEqual(withReunion(fixture.base, fixture.ctx, fixture.live, fixture.review), fixture.base);
  const changes: Array<(s: Sample) => void> = [
    s => { s.live.chatBindingKey += "-fork"; },
    s => { s.live.state.chatBindingKey += "-fork"; },
    s => { s.review.offscreenStore.chatBindingKey += "-fork"; },
    s => { s.review.chronicleStore.charName += "-fork"; },
    s => { s.live.chat.splice(4); },
    s => { s.live.chat[1].mes += "（改口）"; },
    s => { s.live.chat[6].swipe_id = 1; },
    s => { s.live.chat[7].swipe_id = 1; },
    s => { s.live.chat[18].mes += "（续写）"; },
    s => { s.live.chat[26].mes += "（续写）"; },
    s => { s.live.chat[12].extra = { __curatorFloorMeta: { speakerName: "另一人" } }; },
    s => { s.live.state.micro.recentFacts[0].fact = "现存账目无法定位"; },
    s => { s.live.state.macro.hardLedgers![0].status = "invalidated"; },
    s => { s.live.state.macro.clocks[0].progress = 4; },
    s => { s.review.binding.sourceFingerprint.stateInputDigest = "none"; },
    s => { s.review.chronicleStore.anchorFingerprint.stateInputDigest = "none"; },
    s => { s.review.liveContext.explicitPresenceByActor = { [s.review.binding.actorName]: "explicitly_onstage" }; },
  ];
  for (const change of changes) {
    const altered = structuredClone(fixture);
    change(altered);
    expectUntouched(altered);
  }
  // Freshly rebuilding Track A after a reroll cannot revive a proposal grounded in old F6.
  fixture.live.chat[6].mes += "另一个开局。";
  fixture.review.chronicleStore = buildDepartureChronicleStore(fixture.live).store;
  expectUntouched({ ...fixture, ...compositionTick(fixture.live) });
});

test("只有当前确证原文的单一关联可以召回；同人多约、同楼多笔、传言或旧链接都略过", () => {
  const fixture = sample();
  const changes: Array<(s: Sample) => void> = [
    s => { s.live.state.micro.recentFacts.at(-1)!.relatedIds = []; },
    s => { s.live.state.micro.recentFacts.at(-1)!.relatedIds = ["F_F0_SAMPLE"]; },
    s => { s.live.state.micro.recentFacts.at(-1)!.relatedIds!.push("F_F0_SAMPLE"); },
    s => { s.live.state.micro.recentFacts.at(-1)!.epistemicType = "belief"; },
    s => { s.live.state.micro.recentFacts.at(-1)!.certainty = "uncertain"; },
    s => { s.live.state.micro.recentFacts.at(-1)!.swipeId = 1; },
    s => { s.live.state.micro.recentFacts.at(-1)!.branchSig = "other"; },
    s => { s.review.chronicleStore.promises[0].evidenceQuote += "编造内容"; },
    s => { s.review.chronicleStore.promises[0].status = "fulfilled"; },
    s => { s.review.chronicleStore.promises[0].observedUpToFloor--; },
    s => {
      const promises = s.review.chronicleStore.promises;
      promises.push({ ...promises[0], id: "other", madeAtFloor: 3, evidenceQuote: "另一笔" });
    },
    s => {
      const promises = s.review.chronicleStore.promises;
      promises.push({ ...promises[0], id: "other", parties: ["林舟", "陈婶"] });
    },
    s => {
      const events = s.review.chronicleStore.events;
      events.push({ ...events.find(e => e.floor === 1)!, id: "trade", evidenceQuote: "七八天后才回青闸" });
    },
    s => { s.review.offscreenStore.reunionCandidates[0].spoilerSafeSurfaceCue = "改写已审稿"; },
    s => { s.review.binding.evolutionId = "other"; },
    s => { s.review.offscreenStore.runs = []; },
  ];
  for (const change of changes) {
    const altered = structuredClone(fixture);
    change(altered);
    expectUntouched(altered);
  }
});

test("不改开局、错误预览、已含原文或预算不足的输入；预算足够时保留全文", () => {
  const fixture = sample();
  const { ctx, base, live, review } = fixture;
  const init = transformBrainPromptPairForComposition(buildBrainInitPrompt(ctx, live.state));
  expectUntouched({ ...fixture, base: init });
  expectUntouched({ ...fixture, base: compositionTick(boatCase("refusal").live).base });
  expectUntouched({ ...fixture, base: { ...base, userPrompt: review.chronicleStore.promises[0].evidenceQuote + base.userPrompt } });
  const result = withReunion(base, ctx, live, review);
  assert.ok(ctx.budgets);
  ctx.budgets.totalChars = result.userPrompt.length;
  assert.deepEqual(withReunion(base, ctx, live, review), result);
  ctx.budgets.totalChars--;
  expectUntouched(fixture);
});

test("公开续篇另读。旧时点不见新招牌，不凭候选推定出师、付款或谁已知情", () => {
  const fixture = sample();
  const { after, then, now } = publicEnding(fixture.live);
  assert.ok(then.events.every(e => e.floor <= 26));
  assert.ok(!JSON.stringify(then).includes("绞丝旁"));
  assert.ok(now.events.some(e => e.floor === 28 && e.evidenceQuote.includes("绞丝旁") && e.epistemicTier === "reader_observed"));
  assert.deepEqual(auditPayloadForSecretLeaks(now, [...ALL_SECRET_MARKERS, "二缸仅留两条窄料"]), []);
  expectUntouched({ ...fixture, live: after, ...compositionTick(after) });
});

test("普通 Sync 结算会留下事实 ID，不能自动补相关性。给摘要加关联也不能冒充当楼引文", () => {
  for (const exact of [true, false]) {
    const { live, review } = boatCase("passing");
    const row = live.state.micro.recentFacts.pop()!;
    live.state.micro.lastSyncedFloor = 24;
    const { state } = applySyncResult(live.state, {
      intensity: "calm", consumed_spark_ids: [],
      fact_line: exact ? row.fact : "陈婶替水纹号询问是否捎走镇纸。",
      fact_involved: ["林舟", "宋禾"], fact_evidence: row.fact,
    }, row.floor, 0, 5, { branchSig: row.branchSig });
    const source = { ...live, state };
    review.chronicleStore = buildDepartureChronicleStore(source).store;
    const fact = state.micro.recentFacts.at(-1)!;
    assert.ok(fact.id);
    assert.equal(fact.relatedIds?.length ?? 0, 0);
    const { base, ctx } = compositionTick(source);
    assert.equal(withReunion(base, ctx, source, review), base);
    // Fixture only. No such write happens in withReunion.
    fact.relatedIds = row.relatedIds;
    const linked = compositionTick(source);
    assert.equal(withReunion(linked.base, linked.ctx, source, review) !== linked.base, exact);
  }
});
