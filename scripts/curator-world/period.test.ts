import { test } from "node:test";
import assert from "node:assert/strict";
import { createDefaultState } from "../../nde-v5/state";
import { periodAt } from "./period";
import type { World } from "./world";

function stage() {
  const state = createDefaultState("play");
  state.macro.initialized = true;
  state.macro.lastBrainFloor = 6;
  state.macro.arcWave.tidalPhase = "rising";
  state.micro.recentFacts = [2, 8].map(floor => ({
    floor, source: "sync", fact: "已实演", epistemicType: "fact", certainty: "confirmed",
  }));
  const next = structuredClone(state.macro);
  next.lastBrainFloor = 8;
  return { state, next };
}

test("开关本身、紧急换盒、换标题、硬底账和时钟增删都不是推演时机", () => {
  const { state, next } = stage();
  state.micro.pendingTopologyChange = true;
  state.micro.topologyDriftFloor = 8;
  next.arcWave.volumeTitle = "再上路";
  next.arcWave.tidalPhase = "peak";
  next.clocks = [{ id: "new" } as typeof next.clocks[number]];
  next.hardLedgers = [{ id: "shift" } as NonNullable<typeof next.hardLedgers>[number]];
  assert.equal(periodAt(state, next, 8), undefined);
  // A long interval with no change of stage is not a due date.
  assert.equal(periodAt(state, { ...next, lastBrainFloor: 500 }, 500), undefined);
  next.arcWave.tidalPhase = "aftermath";
  assert.equal(periodAt(state, next, 8)?.end, "aftermath");
  state.macro.initialized = false;
  assert.equal(periodAt(state, next, 8), undefined);
});

test("新卷承接同一段余波时不重复结算，跨卷也可以单独收束，后来的独立阶段仍能推演", () => {
  const { state, next } = stage();
  next.arcWave.volumeNumber++;
  next.volumeStartFloor = 8;
  state.macro.arcWave.tidalPhase = "aftermath";
  const volume = state.macro.arcWave.volumeNumber;
  const closed = { floor: 4, volume, end: "aftermath" as const };
  const previous: World = {
    version: 1, binding: "play", prefix: "branch", floor: 4, period: { volume, end: "aftermath" }, entries: [],
  };
  assert.equal(periodAt(state, next, 8)?.end, "volume");
  assert.equal(periodAt(state, next, 8, previous), undefined);
  assert.equal(periodAt(state, next, 8, undefined, closed), undefined);
  state.macro.arcWave.tidalPhase = "peak";
  assert.equal(periodAt(state, next, 8, previous)?.end, "volume");
  next.arcWave.volumeNumber = volume;
  next.arcWave.tidalPhase = "aftermath";
  assert.equal(periodAt(state, next, 8, previous)?.end, "aftermath");
});

test("前后分期要有实演依据，不能用同一轮编剧新增的归档或计划代替", () => {
  const { state, next } = stage();
  next.arcWave.tidalPhase = "aftermath";
  next.dormantFacts = structuredClone(state.micro.recentFacts);
  const [old, current] = state.micro.recentFacts;
  for (const later of [
    { ...current, epistemicType: "plan" as const },
    { ...current, supersededById: "correction" },
    { ...current, certainty: "uncertain" as const },
    { ...current, source: "brain" as const },
    { ...current, floor: 10 },
  ]) {
    state.micro.recentFacts = [old, later];
    assert.equal(periodAt(state, next, 8), undefined);
  }
  state.micro.recentFacts = [current];
  assert.equal(periodAt(state, next, 8), undefined);
  state.macro.dormantFacts = [old];
  assert.equal(periodAt(state, next, 8)?.end, "aftermath");
});
