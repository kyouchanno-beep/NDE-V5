import { edit } from "./edit.mjs";

// Allow the settlement model to see every live party and what can
// invalidate a bargain. Only public, unmuted boundaries can go onstage.
export function keepStakes(source) {
  const { replace, block, whole, done } = edit(source);
  replace("  var MAX_ACTIVE_HARD_LEDGERS = 2;\n  var MAX_STORED_HARD_LEDGERS = 8;\n", "");
  replace("      if (out.length >= MAX_STORED_HARD_LEDGERS) break;\n", "");
  block("    const keptActive = active.slice(0, MAX_ACTIVE_HARD_LEDGERS);",
    "  function getActiveHardLedgers(ledgers) {",
    "    return [...active, ...others];\n  }\n");
  replace('ledgers.filter((l) => l && l.status === "active").slice(0, MAX_ACTIVE_HARD_LEDGERS)',
    'ledgers.filter((l) => l && l.status === "active")');
  replace("，最多 1~2 条；台前边界", "，逐项按实际需要维护；台前边界");
  replace("function sanitizeList(raw, maxItems = 5, maxLen = 90)", "function sanitizeList(raw)");
  replace('const clean = String(item || "").trim().slice(0, maxLen);', 'const clean = String(item || "").trim();');
  replace("      out.push(clean);\n      if (out.length >= maxItems) break;\n    }\n    return out;\n  }\n  function sanitizeA02OnstageBoundary",
    "      out.push(clean);\n    }\n    return out;\n  }\n  function sanitizeA02OnstageBoundary");
  for (const [stored, field, limits] of [
    ["parties", "parties", "6, 36"], ["coreInterests", "core_interests", "4, 100"],
    ["redLines", "red_lines", "4, 100"], ["chipsAndLeverage", "chips_and_leverage", "5, 100"],
    ["exchangeTerms", "exchange_terms", "4, 100"], ["invalidationTriggers", "invalidation_triggers", "4, 100"],
  ]) {
    replace("sanitizeList(r." + stored + ", " + limits + ")", "sanitizeList(r." + stored + ")");
    replace("sanitizeList(u." + field + ", " + limits + ")", "sanitizeList(u." + field + ")", 2);
  }
  replace("          if (nextChips.length > 5) nextChips.shift();\n", "");
  replace("          if (nextRedLines.length > 4) nextRedLines.shift();\n", "");
  for (const [field, limit, n] of [
    ["r.backstageVerdict.trim()", 240], ["u.reason.trim()", 240], ['(cleanVerdict || "")', 240],
    ["`[${outcome}] ${upd.backstage_verdict.trim()}`", 240],
    ["cleanBoundary", 240], ['cleaned.replace(/[，,；;、\\s]+$/, "").trim()', 220],
    ["upd.chips_note.trim()", 100], ["cleanChip", 100],
    ["upd.redline_note.trim()", 100], ["cleanRedline", 100],
    ["n.note.trim()", 140], ["item.note.trim()", 140], ["splitM[2].trim()", 140],
    ["item.subject.trim()", 40], ["n.subject.trim()", 40], ["splitM[1].trim()", 40],
    ["cv.landedL0Summary.trim()", 260], ['mergedExcerpts.join("；")', 260],
    ["directive.reason?.trim()", 260, 2],
  ]) whole(field, limit, n);
  replace("const splitM = rest.match(/^([^：:|｜]{1,40})", "const splitM = rest.match(/^([^：:|｜]+)");
  // Omitting an unchanged deal is part of the incremental contract.
  // Only an actual withdrawal or resolution can retire it. The separate
  // onstageMuted flag still follows the participants in and out of a scene.
  replace("  var STALE_LEDGER_BOXES_AUTO_DORMANT = 3;\n", "");
  block("        if (nextStale >= STALE_LEDGER_BOXES_AUTO_DORMANT) {",
    "      }\n    }\n    return enforceHardLedgerCaps(list);",
    "        list[i] = { ...l, staleBoxes: nextStale };\n");
  for (const field of ["r.title.trim()", "u.title.trim()", "first", String.raw`seg.replace(/^(?:标题|议题)\s*[:：=]\s*/, "").trim()`]) whole(field,72);
  whole("reason",200);
  replace("    if (active.length <= 12) return active;\n    return active.slice(-12);", "    return active;");
  replace("const normNote = stripPunctForExactDedupe(note);", "const normNote = note;");
  replace("stripPunctForExactDedupe(n.note) === normNote", "n.note === normNote");
  replace(' | 底线：${l.redLines.join("；") || "无"} | 筹码：${l.chipsAndLeverage.join("；") || "无"}',
    ' | 诉求：${l.coreInterests?.join("；") || "无"} | 底线：${l.redLines.join("；") || "无"} | 筹码：${l.chipsAndLeverage.join("；") || "无"}${l.exchangeTerms?.length ? " | 交换：" + l.exchangeTerms.join("；") : ""}${l.invalidationTriggers?.length ? " | 失效：" + l.invalidationTriggers.join("；") : ""}');
  // A third public condition can govern the same trade. Respect the
  // in-scene flag, the manual blank and the disclosure filter, not order.
  replace("function formatA02D0Boundaries(ledgers, maxLines = 2)", "function formatA02D0Boundaries(ledgers)");
  replace("      out.push(clean);\n      if (out.length >= maxLines) break;", "      if (!out.includes(clean)) out.push(clean);");
  replace("formatA02D0Boundaries(stageEligibleLedgers, 2)", "formatA02D0Boundaries(stageEligibleLedgers)");
  replace("effectiveDirectedActive ? activeStageA02Boundaries.slice(0, 1) : activeStageA02Boundaries", "activeStageA02Boundaries");
  return done();
}
