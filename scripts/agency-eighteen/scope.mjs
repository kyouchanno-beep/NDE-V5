import { edit } from "../agency-ten/edit.mjs";

// Bind names only within this response. A narrative aside cannot declare
// itself an identity. No alias inference and no parsing of the event text.
export function scope(source) {
  const { replace, block, done } = edit(source);
  const marker = "  function formatLedgerFactLine(rec) {";
  replace(marker, `  function unboundNames(type, holders, involved) {
    // An opinion can belong to someone entirely outside the event.
    return sanitizeEpistemicType(type) === "fact" && holders?.some(name => !involved?.includes(name));
  }
  function syncRecordScope(type, certainty, rawHolders, rawInvolved) {
    const involvedEntities = sanitizeStringList(rawInvolved);
    const holders = sanitizeStringList(rawHolders);
    const mixed = unboundNames(type, holders, involvedEntities);
    return {
      certainty: mixed || !sanitizeEpistemicType(type, null) ? "uncertain" : sanitizeFactCertainty(certainty, "uncertain"),
      involvedEntities, holders: mixed ? [] : holders
    };
  }
  function formatLedgerFactLine(rec, shownTurns) {
    const reported = rec.source === "sync" || rec.source === "catchup";
    const mixed = reported && unboundNames(rec.epistemicType, rec.holders, rec.involvedEntities);
    const pending = mixed || rec.certainty === "uncertain";
    const original = reported && pending && rec.epistemicType === "fact" &&
      Array.isArray(shownTurns) && shownTurns.some(t => t.role === "assistant" &&
        t.floor === rec.floor && t.swipeId === rec.swipeId && !t.wasTruncated && t.proseExcerpt?.trim());
    const assertion = original ? "按本楼实演核对经过和消息来路，不据摘要判定知情范围。" : rec.fact;`);
  replace('const uncertainTag = rec.certainty === "uncertain" ? "[待复核]" : "";',
    'const uncertainTag = pending ? "[待复核]" : "";');
  replace("const holderTag = rec.holders && rec.holders.length > 0 ?",
    "const holderTag = !mixed && !original && rec.holders && rec.holders.length > 0 ?");
  replace("${uncertainTag} ${rec.fact}${involvedTag}", "${uncertainTag} ${assertion}${involvedTag}");
  // In a Tick, don't prime the writer with a suspect paraphrase when the
  // current exchange is already provided. Keep the ID for scoped review.
  replace("rows.map(row => formatLedgerFactLine(row.f))", `rows.map(row => {
      const line = formatLedgerFactLine(row.f, ctx.recentTurns);
      row.needsProse = line !== formatLedgerFactLine(row.f);
      return line;
    })`);
  // A pointer alone confers no editing rights. The real transcript has
  // to survive rendering and prompt assembly as well as branch checks.
  replace("    let delivered = \"\";\n    const visible = new Map();",
    '    let delivered = "", transcript = "";\n    const visible = new Map();');
  replace("      rendered(full, actual) {", `      readProse(text) { transcript = text; },
      rendered(full, actual) {`);
  const tick = '          text: `\n【近轮实演 · 重要选择据玩家输入核对，正文记经过，追述分清当时与如今】\n${brainSceneTranscript(ctx.recentTurns, focusInputs)}';
  replace(tick, '          onRendered: text => review.readProse?.(text),\n' + tick);
  replace("          const row = visible.get(f.id);", `          const row = visible.get(f.id);
          if (row?.needsProse && (!transcript.includes(row.prose) || !userPrompt.includes(transcript))) return;`);
  replace("brainTimelineRecords(state).map((f) => formatLedgerFactLine(f))",
    "brainTimelineRecords(state).map((f) => formatLedgerFactLine(f, ctx.recentTurns))");
  replace("slice(-3).map((f) => formatLedgerFactLine(f))",
    "slice(-3).map((f) => formatLedgerFactLine(f, [prevAssistant, latest].filter(Boolean)))");

  // Enforce at validation AND at direct settlement. Catch-up rows pass the
  // same tests. Leave the reply, branch, attribution, and event inspectable.
  block("    if (obj.fact_certainty !== void 0", "    const cleanFactEvidence = sanitizeOptionalString(obj.fact_evidence);",
    `    const factScope = syncRecordScope(obj.fact_epistemic, obj.fact_certainty, obj.fact_holders, obj.fact_involved);
    if (sanitized.fact_line) sanitized.fact_certainty = factScope.certainty;
    else delete sanitized.fact_certainty;
    if (factScope.involvedEntities.length) sanitized.fact_involved = factScope.involvedEntities;
    else delete sanitized.fact_involved;
    if (factScope.holders.length) sanitized.fact_holders = factScope.holders;
    else delete sanitized.fact_holders;
`);
  replace("        const involved = sanitizeStringList(rec.involved ?? rec.involvedEntities);\n        const holders = sanitizeStringList(rec.holders);",
    `        const { certainty, holders, involvedEntities: involved } = syncRecordScope(
          rec.epistemic_type ?? rec.epistemicType, rec.certainty, rec.holders, rec.involved ?? rec.involvedEntities);`);
  replace('certainty: undeclaredFactType(rec.epistemic_type ?? rec.epistemicType) ? "uncertain" : sanitizeFactCertainty(rec.certainty, "confirmed"),\n          ...involved.length > 0 ? { involved } : {},\n          ...holders.length > 0 ? { holders } : {},',
    `certainty,
          ...involved.length > 0 ? { involved } : {},
          ...holders.length > 0 ? { holders } : {},`);
  replace('            certainty: sanitizeFactCertainty(rf.certainty, "confirmed"),\n            involvedEntities: sanitizeStringList(rf.involved),\n            holders: sanitizeStringList(rf.holders),',
    `            ...syncRecordScope(rf.epistemic_type, rf.certainty, rf.holders, rf.involved),`);
  replace('    if (typeof sync.fact_line === "string" && sync.fact_line.trim()) {',
    `    const scope = syncRecordScope(sync.fact_epistemic, sync.fact_certainty, sync.fact_holders, sync.fact_involved);
    if (scope.certainty !== "confirmed" && typeof sync.brief_for_brain === "string" &&
        typeof sync.fact_line === "string" && sync.brief_for_brain.trim() === sync.fact_line.trim()) {
      sync = { ...sync, brief_for_brain: "" };
    }
    if (typeof sync.fact_line === "string" && sync.fact_line.trim()) {`);
  replace('          certainty: sanitizeFactCertainty(sync.fact_certainty, "confirmed"),\n          involvedEntities: sanitizeStringList(sync.fact_involved),\n          holders: sanitizeStringList(sync.fact_holders),',
    "          ...scope,");
  // A change of scene is a signal. Never duplicate a speculative ledger
  // row in another channel without its attribution and uncertainty labels.
  replace('      const safeFact = typeof sync.fact_line === "string" ? sync.fact_line.trim() : "";',
    `      const safeFact = scope.certainty === "confirmed" && sync.fact_epistemic === "fact" &&
        typeof sync.fact_line === "string" ? sync.fact_line.trim() : "";`);
  replace('        factEpistemic: sanitizeEpistemicType(sync.fact_epistemic, "fact"),',
    '        factEpistemic: scope.certainty === "confirmed" ? sync.fact_epistemic : "hypothesis",');
  return done();
}
