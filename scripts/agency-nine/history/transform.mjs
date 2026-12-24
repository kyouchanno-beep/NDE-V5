import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { replaceExactOnce } from "../../composition-playtest/transforms.mjs";

// All patches run on the exact browser script, never on story material.
// Larger removed blocks are pinned without shipping their old heuristics.
export function applyHistory(source) {
  if (!source.startsWith("/* NDE 5.4.0-agency-draft8 ") &&
      !source.startsWith("/* NDE 5.4.0-agency-draft8-atlas ")) throw Error("历史变换需要编排八稿");
  let js = source;
  const patch = (label, from, to) => {
    js = replaceExactOnce(js, from, to, "history:" + label);
  };
  function block(label, start, end, checksum, to) {
    const from = js.indexOf(start), until = js.indexOf(end, from + start.length);
    const old = js.slice(from, until);
    if (from < 0 || until < 0 || from !== js.lastIndexOf(start) || until !== js.lastIndexOf(end) ||
        createHash("sha256").update(old).digest("hex") !== checksum)
      throw Error("八稿历史锚点已变化 " + label);
    patch(label, old, to + "\n");
  }
  const at = "  function formatLedgerFactLine(rec) {";
  const runtime = readFileSync(new URL("./runtime.js", import.meta.url), "utf8");
  patch("runtime", at, runtime.trimEnd().replace(/^(.+)$/gm, "  $1") + "\n\n" + at);

  // These are the declared JSON enums and the protocol's own badge values.
  // Unknown nonempty labels don't turn a statement into a confirmed fact.
  block("labels", "  function sanitizeEpistemicType(", "  function sanitizeStringList(",
    "dc47c218f19b2e1f776e58e7dc18ca74c5014e3d38d725106ae04e542540dd55",
    `  function sanitizeEpistemicType(raw, fallback = "fact") {
    const low = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (VALID_EPISTEMIC.has(low)) return low;
    return Object.keys(EPISTEMIC_SHORT_BADGE).find(k => EPISTEMIC_SHORT_BADGE[k] === low) ?? fallback;
  }
  function sanitizeFactCertainty(raw, fallback = "confirmed") {
    if (raw == null || typeof raw === "string" && !raw.trim()) return fallback;
    const low = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return VALID_CERTAINTY.has(low) ? low : "uncertain";
  }
  function undeclaredFactType(value) {
    return value != null && String(value).trim() && !sanitizeEpistemicType(value, null);
  }`);
  patch("unknown-sync", "    const cleanFactInvolved = sanitizeStringList(obj.fact_involved, 6, 32);",
    `    if (undeclaredFactType(obj.fact_epistemic)) sanitized.fact_certainty = "uncertain";
    const cleanFactInvolved = sanitizeStringList(obj.fact_involved, 6, 32);`);
  patch("unknown-catchup", 'certainty: sanitizeFactCertainty(rec.certainty, "confirmed"),',
    'certainty: undeclaredFactType(rec.epistemic_type ?? rec.epistemicType) ? "uncertain" : sanitizeFactCertainty(rec.certainty, "confirmed"),');
  patch("unknown-archive-prose", 'epistemicType = sanitizeEpistemicType(typeM[1], "fact");\n            continue;\n          }\n          const certM',
    'epistemicType = sanitizeEpistemicType(typeM[1], null);\n            if (!epistemicType) return true;\n            continue;\n          }\n          const certM');
  patch("unknown-archive-json", 'certainty: sanitizeFactCertainty(af.certainty, "confirmed"),',
    'certainty: undeclaredFactType(af.epistemicType) ? "uncertain" : sanitizeFactCertainty(af.certainty, "confirmed"),');
  patch("legacy-label", 'const certainty = sanitizeFactCertainty(obj.certainty, "confirmed");',
    'const certainty = undeclaredFactType(obj.epistemicType ?? obj.epistemic_type) ? "uncertain" : sanitizeFactCertainty(obj.certainty, "confirmed");');
  patch("unknown-correction", 'epistemicType = sanitizeEpistemicType(typeM[1], "fact");',
    'epistemicType = sanitizeEpistemicType(typeM[1], null);\n            if (!epistemicType) return true;');

  block("sync", '      "   - fact_line：', '      "   - consumed_spark_ids：',
    "098c81516504792f1922263689bf4c0fa5e225ea52e46b9ae3787637aa89c243",
    `      "   - fact_line：按本轮玩家戏内言行与正文，简记会改变后续的行动、结果、关系和仍有效的条件。区分玩家本人选择与正文合演。改演、只演一部分或后来撤回，都记实际变化。单方表态只归这一方。即使彼此误解，也保住双方确实达成的约定和条件，履行另计。",
      "   - 同轮有行动也有判断，句中写清谁做了什么、谁说了什么、谁据此怎么想。说过或相信可以确定，话里的事仍可能没发生。整条标签只管这份陈述。仅有认知、推测或打算的变化就按其性质记。几方各知一部分时在句内各归其主，勿把私下结论算作众人所知。难以分清就只留能确定的经过，未证实的留给原文。",`);
  block("sync-fields", '      `  "fact_epistemic":', '      `  "consumed_spark_ids":',
    "52573a2877183bbfbb78a3561e23263f8f3ab10699c88a58de9c4a61beaabf97",
    ['      `  "fact_epistemic": "fact|belief|hypothesis|plan（实演动作与发言用 fact，纯认知、推测或计划分别改标）",`,',
     '      `  "fact_certainty": "confirmed|uncertain（陈述本身有据可用 confirmed，仍有疑义才用 uncertain）",`,',
     '      `  "fact_involved": ["事件实际涉及的人物或势力，不据此认定知情"],`,',
     '      `  "fact_holders": ["仅列确实知情或持有该认知者。公开经过可留空，知情有限就标明，分属不同人的内容勿混为共享"],`,'].join("\n"));

  patch("format", 'return `- ${idTag}[F${rec.floor}]${typeTag}${uncertainTag} ${rec.fact}${involvedTag}${holderTag}`;',
    'return `- [${historyAttribution(rec)}] ${idTag}[F${rec.floor}]${typeTag}${uncertainTag} ${rec.fact}${involvedTag}${holderTag}`.replace(/[\\r\\n]+/g, " ");');
  patch("summary", "!summaryFloorSet.has(f.floor)", "needsLedgerRow(f, summaryFloorSet)");
  patch("reserve-summary", "!floors.has(f.floor)", "needsLedgerRow(f, floors)");
  patch("archive", 'text: `[F${f.floor} 场记归档] ${f.fact}`\n      }))',
    'text: formatLedgerFactLine(f)\n      }))');
  patch("reserve", 'text: `[F${f.floor} 场记归档] ${f.fact}`, optional: false',
    'text: formatLedgerFactLine(f), optional: false');
  patch("board-author", 'const badges = [];\n        if (f.epistemicType && f.epistemicType !== "fact") {',
    'const badges = [historyAttribution(f)];\n        if (f.epistemicType && f.epistemicType !== "fact") {');
  patch("writers", "【近期真实事实】", "【近期记录·按各自来源与认知范围参考】");

  // A budget cut must not split the source and attribution off a row.
  patch("budget-render",
    '    if (totalLen() <= maxTotalChars) {\n      return active.map((s) => s.text).join("\\n");\n    }',
    `    const render = () => active.map((s) => {
      s.onRendered?.(s.text);
      return s.text;
    }).join("\\n");
    if (totalLen() <= maxTotalChars) return render();
    const historyRows = new Set(["history", "liveLedger", "handoff", "coldMilestones", "milestones", "dormantFacts", "recentFacts"]);`);
  patch("budget-end", '    return active.map((s) => s.text).join("\\n");', "    return render();");
  patch("cold-heading", 'const headLineEnd = s.text.indexOf("\\n");',
    'const headLineEnd = s.text.indexOf("\\n", s.key === "coldMilestones" ? 1 : 0);');
  patch("budget-tail", '            s.text = `${header}${notice}${s.text.slice(-tailBudget)}`;',
    `            let start = Math.max(0, s.text.length - tailBudget);
            if (historyRows.has(s.key) && start > 0 && s.text[start - 1] !== "\\n") {
              const cut = s.text.indexOf("\\n", start);
              start = cut < 0 ? s.text.length : cut + 1;
            }
            s.text = header + notice + s.text.slice(start);`);
  patch("budget-head", '            s.text = `${s.text.slice(0, headBudget)}${notice}`;',
    `            const end = historyRows.has(s.key) ? Math.max(0, s.text.lastIndexOf("\\n", headBudget)) : headBudget;
            s.text = s.text.slice(0, end) + notice;`);

  // The caller supplies a trusted in-memory resolver. Neither prose nor
  // provider JSON can confer review permissions on a record.
  patch("review-instruction",
    "- [事实勘误] EV_ID或F楼层：修正后的准确陈述｜类型：事实/主观/推测/计划｜涉及：...｜知情：...（仅当下方存在 `[待复核]` 存疑记录需单点纠偏时使用）",
    "- [事实勘误] 记录ID或F楼层：修正后的准确陈述｜类型：事实/主观/推测/计划｜涉及：...｜知情：...（只修本次待复核区内有正文依据澄清的原记录。按完整ID，同楼唯一才可用楼号。后来发生的变化另记，人物转述只证明这次转述。）");
  patch("review-queue",
    '    const uncertainFacts = (state.micro.recentFacts || []).filter((f) => f.certainty === "uncertain").slice(-5);\n    const uncertainAuditText = uncertainFacts.length > 0 ? uncertainFacts.map((f) => formatLedgerFactLine(f)).join("\\n") : "";',
    '    const review = options?.historyReview ?? beginHistoryReview(ctx, state);\n    const uncertainAuditText = review.text;');
  patch("review-slot", '{ key: "liveLedger", priority: 1, minChars: 800, text: liveLedgerBundle ?',
    '{ key: "liveLedger", priority: 1, minChars: 800, onRendered: text => review.rendered("\\n" + liveLedgerBundle, text), text: liveLedgerBundle ?');
  patch("review-local", "      let hasPriorMoves = false;", "      let hasPriorMoves = false;\n      let historyReview, resolveCorrection;");
  patch("read-selected", "var curatorLiveSix = { curatorTick, describe, forget, onRequest",
    "var curatorLiveSix = { isHiddenRow, hasUnmergedPatch, curatorTick, describe, forget, onRequest");
  const build = '        ({ systemPrompt, userPrompt } = kind === "brain_init" ? buildBrainInitPrompt(hCtx, this.state, wakeReason, {';
  patch("review-begin", build, '        if (kind === "brain_tick") historyReview = beginHistoryReview(hCtx, this.state, this);\n' + build);
  const tick = "}) : buildBrainTickPrompt(hCtx, this.state, resolvedWakeReason, {";
  patch("review-before", tick, tick + "\n          historyReview,");
  const deliver = "userPrompt = curatorLiveSix.curatorTick(this, hCtx, systemPrompt, userPrompt, COMPOSITION_CANDIDATE_SPEC.userTailReplacement);";
  patch("review-seal", deliver, deliver + "\n          resolveCorrection = historyReview.seal(userPrompt);");
  patch("review-after", '        kind === "brain_init",\n        directivesSigSnapshot\n      );',
    '        kind === "brain_init",\n        directivesSigSnapshot,\n        resolveCorrection\n      );');
  patch("review-merge",
    "function mergeBrainPayload(currentState, payload, baseFloor, isInit, appliedDirectivesSig) {",
    "function mergeBrainPayload(currentState, payload, baseFloor, isInit, appliedDirectivesSig, resolveCorrection = void 0) {");
  block("review-commit", "    if (Array.isArray(payload.fact_corrections)", "    if (Array.isArray(payload.trace_payoffs)",
    "798e36aa03b9c81afa6c0d7f6c382e61adaa09dc04a6c98c99484bbdac645c7c",
    "    if (!isInit) correctReviewedFacts(next, baseFloor, payload.fact_corrections, resolveCorrection);");
  patch("rerun", '(f.source === "sync" || f.source === "legacy" || !f.source)',
    '(f.source === "sync" || f.source === "brain" || f.source === "legacy" || !f.source)');

  // A rejected pitch can still be present after the failure fallback.
  block("pitch", "        const autoInscription =", "    if (!isInit && Array.isArray(next.micro.improvSeeds)) {",
    "f6e876e65347585949e07d47be00a51f9ccb0b292c08914770d242bfc9f6ec60",
    `        if (!currentState.macro.pendingRejectedReplan)
          rememberInscription(next.macro, "PITCH", prevVolumeNumber, floorNow,
            \`《\${prevVolumeTitle}》\${prevDirectorPitch}\`.slice(0, 140));
      }
    }`);
  block("inscription", "          const normInsc = stripPunct(insc);",
    "        }\n      }\n    }\n    if (Array.isArray(payload.threads)) {",
    "a2759d27e127969206d0d5002e2ee9d30b96a3bf7d1e27a7454053812761b143",
    '          rememberInscription(next.macro, "BRAIN", next.macro.arcWave.volumeNumber, floorNow, insc);');
  const legend = "【历卷记载·楼号为录入时点，碑文仍须对照实演。旧档来源未分，可能含预告】";
  patch("cold", '【冷层永久锚点碑】\n${state.macro.coldMilestones.map((m) => `[V${m.volume}·F${m.floor}] ${m.inscription}`)',
    legend + '\n${state.macro.coldMilestones.map(m => historyInscription(m, true))');
  patch("room", 'state.macro.coldMilestones.slice(-16).map((m) => `- [V${m.volume}·F${m.floor}] ${m.inscription}`)',
    'state.macro.coldMilestones.slice(-16).map(m => historyInscription(m, true))');
  patch("room-heading", '【永久锚点碑】\n${milestonesText}', legend + '\n${milestonesText}');
  patch("export", 'm.coldMilestones.map((ms) => `- **[V${ms.volume} · F${ms.floor}]** ${ms.inscription}`)',
    'm.coldMilestones.map((ms) => "- " + historyInscription(ms))');
  patch("board", '第 ${ms.volume} 卷 · F${ms.floor}</span>',
    '第 ${ms.volume} 卷 · F${ms.floor} 录入 · ${esc(inscriptionOrigin(ms))}</span>');
  patch("board-title", '>永久锚点碑</h3>', '>历卷记载</h3>');
  patch("board-empty", '重大转折发生后，此处将镌刻跨百轮常驻的永久锚点。', '这里会保留编剧记录的转折与换卷时的上卷主调。');
  return js;
}
