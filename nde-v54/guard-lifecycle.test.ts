import assert from "node:assert/strict";
import test from "node:test";
import { compileAdvisoryCompass as compile } from "./firewall";
import { collectLateIdeas, reviewLateIdeas } from "./late-brain";
import {
  applySyncResult, computeDirectivesSig, createDefaultState, incrementShownSparks,
  mergeBrainPayload, reconcileLoadedChatState, rollbackToFloor, saveFloorCheckpoint,
} from "./state";
import type { BrainUpdatePayload, NdeV5State, SyncCheckResult } from "./types";

const key = "fixture::workshop";
const guard = "两人直呼小名，师傅尚未收到改期的消息。";
const boundary = "她答应下周借出工作间，钥匙仍由她保管。";
const rule = "登台前要验票。";
const secret = "私下另有资助人。";
const pick = "她把两层彩纸叠起来对着灯照。";
const draft: BrainUpdatePayload = {
  arc_wave: { nonSpoilerGuard: guard, worldGravity: rule },
  sparks: ["学徒带来了口信。", pick, "印刷工拆开旧模具。"].map((onstage_spark, i) => ({
    id: ["A", "B", "C"][i], onstage_spark, trigger_hint: "在工作间", character_stance: "她想把活字保留下来。",
  })),
  ambient_trace: { focus: "铸字", motif: "墨点", carrier: "案上" },
  hard_ledger_updates: [{ id: "HL_ROOM", title: secret, onstage_boundary: boundary, onstage_present: true }],
};

function start() {
  const s = mergeBrainPayload(createDefaultState(key), draft, 0, true).state;
  s.micro.lastSyncedFloor = 0;
  s.macro.relationNotes = [{ id: "N", subject: "师傅", status: "active", floor: 0, note: secret }];
  return s;
}

function settle(s: NdeV5State, shown: string[], changes: Partial<SyncCheckResult> = {}, floor = 2) {
  return applySyncResult(incrementShownSparks(s, shown, floor), {
    intensity: "calm", scene_shifted: false, next_stage_mode: "live_scene",
    consumed_spark_ids: ["A"], fact_line: "师傅听完口信，改好了日程。",
    ...changes,
  }, floor).state;
}

function withoutSnapshot(s: NdeV5State) {
  const out = compile(s);
  for (const text of [out.d0Text, out.d0HeaderText, out.d0CuesText]) {
    assert.ok(!text?.includes("尚未收到"), out.stageMode);
    assert.ok(!text?.includes(secret), out.stageMode);
  }
  return out;
}

test("核销已递出的开场以后，选卡、留白、降速与自动调度不能复活旧关系", () => {
  const s = start();
  assert.deepEqual(compile(s).selectedSparkIds, ["A"]);
  assert.ok(compile(s).d0Text.includes(guard));
  const chosen = settle(s, ["A"], { next_stage_mode: "play_picks", d0_pick_ids: ["B"] });
  assert.deepEqual(withoutSnapshot(chosen).selectedSparkIds, ["B"]);
  assert.ok(compile(chosen).d0CuesText?.includes(pick));
  const live = settle(chosen, ["B"], { consumed_spark_ids: ["B"] }, 4);
  assert.equal(withoutSnapshot(live).stageMode, "live_scene");
  assert.equal(live.macro.arcWave.nonSpoilerGuard, guard);
  const saved = JSON.stringify(live);
  const out = withoutSnapshot(live);
  assert.ok(out.d0Text.includes(rule) && out.d0Text.includes(boundary));
  assert.ok(out.d0Text.includes("既有长期边界继续有效，单次许可不自动外推"));
  assert.equal(out.d0CuesText, "");
  assert.equal(JSON.stringify(live), saved);
  for (const nextD0Action of ["auto", "decelerate", "keep_blank"] as const) {
    const view = { ...chosen, micro: { ...chosen.micro, nextD0Action, nextD0PickId: "", nextD0PickIds: [] } };
    withoutSnapshot(view);
    assert.ok(!compile(view, { hasExplicitDirectorNote: true }).d0Text.includes(guard));
  }
});

test("仅经过时间、当事人仍未听见、只演了微痕或退路、未曾投递，均不足以宣布开场已过", () => {
  const fresh = start();
  const trace = fresh.macro.sparks.find(sp => sp.sourceType === "trace")!;
  const unchanged = { fact_line: "学徒没能进门，改期的信还在手里。" };
  const quiet = start();
  quiet.macro.sparks[0].isSafeExit = true;
  for (const view of [
    settle(fresh, [], { ...unchanged, consumed_spark_ids: [] }, 600),
    settle(fresh, [], unchanged),
    settle(fresh, ["A"], { ...unchanged, consumed_spark_ids: [], in_progress_spark_ids: ["A"] }),
    settle(fresh, [trace.id], { ...unchanged, consumed_spark_ids: [trace.id] }),
    settle(quiet, ["A"], unchanged),
  ]) assert.ok(compile(view).d0Text.includes(guard));
});

test("同批尚在续演时保留开场，后面另一批的续演无权恢复已经退下的开场", () => {
  const together = settle(start(), ["A", "B"], { in_progress_spark_ids: ["B"] });
  assert.ok(compile(together).d0Text.includes(guard));
  const closed = settle(together, ["B"], { consumed_spark_ids: ["B"] }, 4);
  withoutSnapshot(closed);
  const later = settle(settle(start(), ["A"]), ["B", "C"], {
    consumed_spark_ids: ["B"], in_progress_spark_ids: ["C"],
    next_stage_mode: "play_picks", d0_pick_ids: ["C"],
  }, 4);
  assert.deepEqual(withoutSnapshot(later).selectedSparkIds, ["C"]);
  assert.ok(compile(later).d0Text.includes("进行中承接"));
  assert.ok(!compile(later).d0Text.includes("拆开旧模具"));
});

test("同楼续写核销、NO-OP、无新字段旧档、重载与回退以各自选中状态为准", () => {
  const before = saveFloorCheckpoint(start(), 0, 0);
  const opened = settle(before, ["A"], { consumed_spark_ids: [], in_progress_spark_ids: ["A"] });
  assert.ok(compile(opened).d0Text.includes(guard));
  const closed = settle(opened, []);
  withoutSnapshot(closed);
  assert.equal(closed.micro.retiredRelationGuard, true);
  delete closed.micro.retiredRelationGuard;
  for (const sp of closed.macro.sparks) delete sp.reviewFromFloor;
  const noop = mergeBrainPayload(closed, { noop: true }, 2, false);
  assert.ok(noop.accepted);
  assert.equal(noop.state.macro.lastBrainFloor, 2);
  withoutSnapshot(noop.state);
  const saved = saveFloorCheckpoint(noop.state, 2, 0);
  const loaded = reconcileLoadedChatState(JSON.parse(JSON.stringify(saved)), key, 2, 0).state;
  assert.equal(loaded.micro.retiredRelationGuard, true);
  withoutSnapshot(loaded);
  const recovered = rollbackToFloor(loaded, 0);
  assert.ok(recovered.rolledBack);
  assert.ok(compile(recovered.state).d0Text.includes(guard));
});

test("晚到候选只交给场记复核，不刷新已退场的关系。真正换盒才采用新稿，空盒也成立", () => {
  const before = start();
  delete before.macro.sparks[0].characterStance;
  const live = settle(before, ["A"]);
  assert.equal(live.macro.sparks.find(sp => sp.id === "A")!.reviewFromFloor, undefined);
  const newGuard = "工人另约在下周见面。";
  const plan = { arc_wave: { nonSpoilerGuard: newGuard },
    sparks: [{ id: "Z", onstage_spark: "厂长送来印章。", trigger_hint: "交接时" }] };
  const late = mergeBrainPayload(live, plan, 0, false).state;
  const ideas = collectLateIdeas(live, late, 0, computeDirectivesSig(live.directives));
  assert.ok(ideas);
  const checked = reviewLateIdeas(live, ideas, { intensity: "calm", fact_line: "已交接。",
    consumed_spark_ids: [], next_stage_mode: "play_picks", d0_pick_ids: ["Z"] });
  assert.ok(checked.macro.sparks.some(sp => sp.id === "Z"));
  assert.ok(!withoutSnapshot(checked).d0Text.includes(newGuard));
  const acknowledged = settle(checked, [], { consumed_spark_ids: [],
    next_stage_mode: "play_picks", d0_pick_ids: ["Z"] }, 4);
  assert.deepEqual(withoutSnapshot(acknowledged).selectedSparkIds, ["Z"]);
  withoutSnapshot(mergeBrainPayload(acknowledged, { noop: true }, 4, false).state);
  for (const sparks of [plan.sparks, []]) {
    const same = mergeBrainPayload(live, { sparks, arc_wave: { nonSpoilerGuard: guard, worldGravity: rule } }, 2, false).state;
    assert.deepEqual(withoutSnapshot(same).selectedSparkIds, sparks.map(sp => sp.id));
    assert.ok(compile(same).d0Text.includes(rule));
    const fresh = mergeBrainPayload(live, { ...plan, sparks }, 2, false).state;
    assert.ok(compile(fresh).d0Text.includes(newGuard));
    assert.deepEqual(compile(fresh).selectedSparkIds, sparks.map(sp => sp.id));
  }
});

test("明确换场、前提过期及等待新回复结算仍按原来边界退场", () => {
  const fresh = start();
  for (const view of [
    settle(fresh, [], { consumed_spark_ids: [], scene_shifted: true }),
    settle(fresh, [], { consumed_spark_ids: [], expired_spark_ids: ["A"] }),
  ]) assert.ok(!withoutSnapshot(view).d0Text.includes(rule));
  const pending = compile(fresh, { observedAssistantFloor: 2 });
  assert.ok(pending.suppressionReasons.includes("awaiting_settlement"));
  for (const text of [guard, rule, boundary, secret]) assert.ok(!pending.d0Text.includes(text));
});
