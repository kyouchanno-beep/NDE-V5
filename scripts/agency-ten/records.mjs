import { edit } from "./edit.mjs";

// Store a semantic unit intact at every entrance. A large history may still
// lose *rows* when fitting a request. Checkpoints keep the bounded hot window.
export function keepRecords(source) {
  const { replace, whole, done } = edit(source);
  whole("sync.fact_line.trim()", 180);
  whole("sync.fact_line.trim()", 140);
  whole("factText", 220);
  whole("corr.fact.trim()", 220);
  whole("fact: fact", 200);
  for (const name of ["obj.evidence.trim()", "rf.evidence.trim()", "rec.evidence.trim()",
    "sync.fact_evidence.trim()", "cleanFactEvidence", "evM[1].trim()", "af.evidence.trim()"])
    whole(name, 120);

  // No renaming a witness by taking a prefix, or dropping the seventh
  // participant. Keep bounds for machine identifiers, not people's names.
  replace("function sanitizeStringList(raw, maxItems = 6, maxItemLen = 32)",
    "function sanitizeStringList(raw, maxItems = Infinity, maxItemLen = Infinity)");
  replace("obj.involvedEntities ?? obj.involved,\n      6,\n      32",
    "obj.involvedEntities ?? obj.involved");
  replace("],\n          8,\n          32\n        );", "]\n        );", 2);
  for (const [field, count] of [
    ["obj.holders ?? obj.knownBy"], ["corr.involvedEntities"], ["corr.holders"],
    ["sync.fact_holders", 2], ["sync.fact_involved", 4], ["rf.involved"], ["rf.holders"],
    ["af.involvedEntities"], ["af.holders"], ["invM[1]", 2], ["holdM[1]", 2],
    ["rec.involved ?? rec.involvedEntities"], ["rec.holders"], ["obj.fact_involved"], ["obj.fact_holders"],
  ]) replace("sanitizeStringList(" + field + ", 6, 32)", "sanitizeStringList(" + field + ")", count);

  // Punctuation can carry a negation, question, price, or change of speaker.
  // Neither a folded prefix nor an ID collision proves two records identical.
  replace("f.id === sanitized.id || normIncoming.length > 0 && stripPunctForExactDedupe(f.fact) === normIncoming",
    "f.fact === sanitized.fact");
  replace("b.id && item.id && b.id === item.id || norm.length > 0 && stripPunctForExactDedupe(b.fact) === norm",
    "b.fact === item.fact && b.floor === item.floor");
  replace("    const normIncoming = stripPunctForExactDedupe(sanitized.fact);\n", "");
  replace("      const norm = stripPunctForExactDedupe(item.fact);\n", "");

  whole("sync.improv_seed.trim()", 160);
  whole("sync.brief_for_brain.trim()", 260);
  whole('(safeBrief || safeFact || "场景或局势已翻篇")', 140);
  whole('(briefText || safeWakeReason || "当前卡片盒已无合适切口或局势翻篇，唤醒总编剧换盒")', 140);
  whole("sync.non_event_anchor.trim()", 180);
  whole("fact", 110);
  whole('c.evidenceExcerpts.map((x) => String(x || "").trim()', 140);
  whole("m.inscription.trim()", 140);
  whole("inscription: val", 140);
  whole("seed.onstage_spark", 60);
  whole("`《${prevVolumeTitle}》${prevDirectorPitch}`", 140);
  replace('const clipped = rawText.length > 1200 ? `${rawText.slice(0, 1200)}…` : rawText;',
    'const clipped = rawText;');
  replace('buildUserTextExcerpt(ctx.latestUserText, 3e3)', 'String(ctx.latestUserText || "").trim()');

  whole("sync.in_world_time.trim()", 80);
  // Focus evidence is another reader of the same fact. Keep the people
  // and source IDs intact even when they came from a large ensemble.
  for (const key of ["c", "cv"]) {
    replace(key + '.entities.map((x) => String(x || "").trim().slice(0, 32)).filter(Boolean).slice(0, 6)',
      key + '.entities.map((x) => String(x || "").trim()).filter(Boolean)');
  }
  for (const field of ["rec.focus.trim()", "c.focus.trim()", "cv.focus.trim()", "focusSeg"]) whole(field, 80);
  whole("directive.focus.trim()", 80, 2);
  whole("reasonSeg", 180);
  whole("factInvolved", 6, 2);
  for (const key of ["cand", "cv"]) whole("Array.from(/* @__PURE__ */ new Set([..." + key + ".entities, ...factInvolved]))", 6);
  replace('.filter(Boolean).slice(-4) : [],\n          hasStructuredHook:', '.filter(Boolean) : [],\n          hasStructuredHook:');
  replace("        ).slice(-4);\n        const improvUnlocksBreather", "        );\n        const improvUnlocksBreather");
  for (const key of ["nextSeedSparks", "seedSparks"]) {
    const ids = "Array.from(new Set(" + key + ".map((s) => s.id)))";
    replace(ids + ".slice(-4)", ids);
  }
  replace("(rec) => !timeline.includes(rec) || rec.holders?.length", "(rec) => Array.isArray(rec.replyInputFloors) || !timeline.includes(rec) || rec.holders?.length");

  // A reply is authored by the narrator. Link the actual player turn(s)
  // harvested for this reply, never a model's claim about a speaker. No
  // player text in the saved ledger, scan, or public stage. [] is distinct
  // from an old record without provenance. Continue has no new user row.
  replace("        const inputs = [];\n        for (let i = harvested.latestAssistantTurn.floor - 1;",
    "        const inputs = [];\n        harvested.replyInputFloors = [];\n        for (let i = harvested.latestAssistantTurn.floor - 1;");
  replace('          inputs.push(stripNoiseTagsFromUserText(String(message.mes || ""), customStripTags));',
    '          harvested.replyInputFloors.unshift(i);\n          inputs.push(stripNoiseTagsFromUserText(String(message.mes || ""), customStripTags));');
  replace("            floorProse: latest.proseExcerpt,\n            floorProseTruncated:",
    "            replyInputFloors: hCtx.replyInputFloors,\n            floorProse: latest.proseExcerpt,\n            floorProseTruncated:");
  replace('          fact: sync.fact_line.trim(),',
    '          fact: sync.fact_line.trim(),\n          replyInputFloors: options.replyInputFloors,');
  replace("      fact: cleanFact,", `      fact: cleanFact,
      ...Array.isArray(obj.replyInputFloors) && (source === "sync" || source === "brain") ? {
        replyInputFloors: [...new Set(obj.replyInputFloors.filter(n => Number.isSafeInteger(n) && n >= 0 && n < rawFloor))]
      } : {},`);
  replace("  function historyAttribution(f) {", `  function historyAttribution(f) {
    if (Array.isArray(f.replyInputFloors)) {
      const origin = f.source === "brain" ? "编剧勘误" : "场记";
      const refs = f.replyInputFloors.map(n => "F" + n).join("、");
      return origin + "实演·" + (refs ? "玩家输入另见" + refs : "无本轮玩家输入") + "·不作授权";
    }`);
  // A summary or later correction cannot promote a narrator's statement
  // into a player instruction. Keep its source when a summary covers it.
  replace('return !summaryFloors.has(f.floor) || f.source === "brain" ||',
    'return !summaryFloors.has(f.floor) || Array.isArray(f.replyInputFloors) || f.source === "brain" ||');
  // Keep the old recency fallback for sparse or untagged saves. Relevance
  // matches must not compete for those slots. The prompt budget still
  // works on whole entries, including in the writers' room.
  replace('return { item, score: score + recencyScore, idx };',
    'return { item, related: score > 0, score: score + recencyScore, idx };');
  replace("const chosen = scored.slice(0, maxItems).map((s) => s.item);",
    "const chosen = scored.filter((s, i) => s.related || i < maxItems).map((s) => s.item);");
  return done();
}
