import { edit } from "./edit.mjs";

// A story sets the unit and the deadline. A valid clock can represent
// one event or a long countdown. Preserve the safety checks on unsupported
// jumps, repeated anchors, already settled swipes and an unchanged time.
export function keepClockUnits(source) {
  const { replace, whole, done } = edit(source);
  for (const [field, length, n] of [
    ["u.title.trim()",60], ["c.title.trim()",60],
    ["t.reason.trim()",120], ["t.elapsed_anchor.trim()",120], ["options.inWorldTimeAnchor.trim()",80],
    ["absorbedAnchor",120], ["rec.reason.trim()",120], ["rec.elapsed_anchor.trim()",120], ["rec.anchor.trim()",120],
    ["u.calibrationReason.trim()",140], ["u.calibrationAnchor.trim()",120], ["(calAnchor || calReason)",120],
    ['(u.calibrationAnchor || u.calibrationReason || "").trim()',120],
    ['(u.dormantReason?.trim() || prev.dormantReason || "")',120], ["u.dormantReason.trim()",120],
    ["u.onstage_sign.trim()",140], ["u.trigger_hint.trim()",140], ["u.secret_consequence.trim()",180],
    ["u.spilloverHint.trim()",160,2],
    ['(u.trigger_hint || "场内或背景推进时自然记步").trim()',140],
    ['(u.onstage_sign || "").trim()',140], ['(u.secret_consequence || u.spilloverHint || "").trim()',180],
  ]) whole(field, length, n);
  replace("  function applyIdempotentClockTicks(",
    `  function clockCapacity(value, fallback = 4) {
    const n = Math.round(Number(value));
    return Number.isSafeInteger(n) && n > 0 ? n : fallback;
  }
  function applyIdempotentClockTicks(`);
  for (const [value, expr] of [["clk.maxSteps || 4","clk.maxSteps"], ["Number(c.maxSteps) || 4","c.maxSteps"]])
    replace("Math.max(2, Math.min(24, Math.round(" + value + ")))", "clockCapacity(" + expr + ")");
  replace('const safeMax = typeof u.maxSteps === "number" && Number.isFinite(u.maxSteps) ? Math.max(2, Math.min(24, Math.round(u.maxSteps))) : matchIdx >= 0 ? Math.max(2, Math.min(24, Math.round(list[matchIdx].maxSteps || 4))) : 4;',
    "const safeMax = clockCapacity(u.maxSteps, clockCapacity(list[matchIdx]?.maxSteps));");
  replace("if (!id || rawDelta <= 0) continue;", "if (!id || !Number.isSafeInteger(rawDelta) || rawDelta <= 0) continue;");
  replace("if (rawDelta <= 0) {", "if (!Number.isSafeInteger(rawDelta) || rawDelta <= 0) {");
  replace("Math.max(1, Math.min(hasLargeStepEvidence ? 24 : 2, rawDelta))",
    "hasLargeStepEvidence ? rawDelta : Math.min(2, rawDelta)");
  replace("      const maxAllowedDelta = hasLargeStepEvidence ? Math.min(24, maxSteps + 12) : 2;\n      const safeDelta = Math.max(1, Math.min(maxAllowedDelta, rawDelta));",
    "      const safeDelta = hasLargeStepEvidence ? rawDelta : Math.min(2, rawDelta);");
  replace("const rawNextProgress = Math.max(0, (clk.progress || 0) + safeDelta);",
    "const rawNextProgress = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, (clk.progress || 0) + safeDelta));");
  replace("clk.overflowSteps = (clk.overflowSteps || 0) + overflow;", "clk.overflowSteps = Math.min(Number.MAX_SAFE_INTEGER, (clk.overflowSteps || 0) + overflow);");
  for (const value of ["rawCalTarget","rawInitProg"])
    replace("Math.min(safeMax + 12, " + value + ")", "Math.min(Number.MAX_SAFE_INTEGER, " + value + ")");
  replace("        ).slice(0, 12) : [];\n        const hasLargeStepEvidence", "        ) : [];\n        const hasLargeStepEvidence");
  replace("常规记 1~2 格，遇真实大跨度跳时或漏跑多楼补算可按实情填多格并写清跨度依据", "按原定单位与实际跨过的时段或事件计步，写清依据，漏跑补算也别重记");
  return done();
}
