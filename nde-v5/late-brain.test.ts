import test from "node:test";
import assert from "node:assert/strict";
import { collectLateIdeas, reviewLateIdeas } from "./late-brain";
import { computeDirectivesSig, createDefaultState, reconcileLoadedChatState,
  rollbackToFloor, saveFloorCheckpoint } from "./state";
import type { SparkItem, SyncCheckResult } from "./types";

test("快照拒绝倒签。旧档错放的进度在重载、分支与直接回档时都不能复活", () => {
  const s = createDefaultState("case::0");
  s.micro.lastSyncedFloor = 2;
  const early = saveFloorCheckpoint(s, 2);
  early.micro.lastSyncedFloor = 6;
  early.micro.recentFacts.push({ floor: 6, fact: "已交付" });
  const latest = saveFloorCheckpoint(early, 6);
  assert.equal(saveFloorCheckpoint(latest, 4), latest);
  assert.deepEqual(latest.checkpoints.map(c => c.floor), [2, 6]);
  latest.checkpoints[1].floor = 4;
  for (const result of [
    rollbackToFloor(latest, 4), reconcileLoadedChatState(latest, "case::0", 4),
    reconcileLoadedChatState(latest, "fork::0", 4)
  ]) {
    assert.equal(result.state.micro.lastSyncedFloor, 2);
    assert.deepEqual(result.state.micro.recentFacts, []);
    assert.deepEqual(result.state.checkpoints.map(c => c.floor), [2]);
  }
  const reloaded = reconcileLoadedChatState(latest, "case::0", 6);
  assert.equal(reloaded.state.micro.lastSyncedFloor, 6);
  assert.deepEqual(reloaded.state.checkpoints.map(c => c.floor), [2]);
  assert.ok(reloaded.needsPersist);
});

test("迟到的选项只能在下一次场记明选后进入现有局面。留白、跨场、核销、未解锁与换档均不收", () => {
  const live = createDefaultState("local::0");
  live.macro.initialized = true;
  live.macro.lastBrainFloor = 2;
  live.micro.lastSyncedFloor = 6;
  live.micro.staleOnstageDirection = true;
  live.macro.onstageDirection = "旧现场";
  live.macro.appliedDirectivesSig = computeDirectivesSig(live.directives);
  const spark = (id: string): SparkItem => ({ id, sourceType: "daily", sourceId: "",
    urgency: "casual", onstage_spark: id, trigger_hint: "", shownCount: 0, status: "available", createdFloor: 4 });
  live.macro.sparks = [spark("old")];
  const draft = structuredClone(live);
  draft.macro.backstageVault = "不能覆盖";
  draft.macro.sparks = [spark("old"), spark("A"), spark("B"), { ...spark("C"), blockedLeak: true },
    { ...spark("D"), requiresSparkIds: ["B"] }, { ...spark("E"), sourceType: "trace" }];
  const ideas = collectLateIdeas(live, draft, 4, live.macro.appliedDirectivesSig);
  assert.deepEqual(reviewLateIdeas(live, ideas).macro.sparks.map(s => s.id), ["A", "B"]);
  const pick: SyncCheckResult = { fact_line: "无", consumed_spark_ids: [], intensity: "calm",
    d0_pick_ids: ["B"], next_stage_mode: "play_picks" };
  for (const diff of [{ scene_shifted: true }, { next_stage_mode: "climax_blank" as const },
    { next_stage_mode: "decelerate" as const }, { d0_pick_ids: [] }, { expired_spark_ids: ["B"] },
    { consumed_spark_ids: ["B"] }, { leaked_spark_ids: ["B"] }]) {
    assert.equal(reviewLateIdeas(live, ideas, { ...pick, ...diff }), live);
  }
  const approved = reviewLateIdeas(live, ideas, pick);
  assert.deepEqual(approved.macro.sparks.map(s => s.id), ["B"]);
  assert.equal(approved.macro.onstageDirection, "");
  assert.equal(approved.macro.backstageVault, live.macro.backstageVault);
  assert.equal(approved.micro.lastSyncedFloor, 6);
  assert.equal(live.macro.onstageDirection, "旧现场");
  const fork = { ...live, chatSessionId: "elsewhere" };
  assert.equal(reviewLateIdeas(fork, ideas, pick), fork);
  live.micro.topologyDriftFloor = 6;
  assert.equal(reviewLateIdeas(live, ideas, pick), live);
});
