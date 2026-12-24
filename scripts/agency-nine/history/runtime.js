// Included once in the existing browser closure. The record, its ID and
// its branch survive a correction. Only the author of the wording changes.
function historyAttribution(f) {
  if (f.source === "brain") return f.archivedAtFloor == null ? "编剧勘误" : "编剧归档";
  if (f.source === "catchup") return "场记补记";
  return f.source === "sync" ? "场记" : "旧档来源未分";
}

// A summary at the same floor can report a different event. Keep the
// scoped record alongside it, without turning the summary into evidence
// of the holder's belief. The external memory cut still applies.
function needsLedgerRow(f, summaryFloors) {
  return !summaryFloors.has(f.floor) || f.source === "brain" ||
    f.certainty === "uncertain" || (f.epistemicType && f.epistemicType !== "fact") ||
    Boolean(f.holders?.length);
}

// The type is structural. Never infer who wrote an old inscription from
// its wording. A verbatim repeat in the same volume from the same author
// keeps the first recording floor.
function rememberInscription(board, kind, volume, floor, inscription) {
  const source = `MS_${kind}_`;
  const rows = board.coldMilestones;
  if (rows.some(m => typeof m.id === "string" && m.id.startsWith(source) &&
      m.volume === volume && m.inscription === inscription)) return;
  const prefix = source + floor + "_";
  let n = rows.length + 1;
  while (rows.some(m => m.id === prefix + n)) n++;
  rows.push({ id: prefix + n, volume, floor, inscription });
}

function inscriptionOrigin(m, compact = false) {
  const id = String(m.id || "");
  return id.startsWith("MS_PITCH_") ? "上卷主调·当时构想，非实绩"
    : id.startsWith("MS_BRAIN_") ? "编剧碑文" : compact ? "旧档" : "旧档来源未分，可能含预告";
}

function historyInscription(m, compact = false) {
  const from = inscriptionOrigin(m, compact);
  return `[V${m.volume}·F${m.floor}${compact ? "" : " 录入"}·${from}] ${m.inscription}`.replace(/[\r\n]+/g, " ");
}

// An audit ticket lives only for this Tick. It is never serialized to the
// provider or saved. Check the selected assistant version at both ends of
// the await. A later clarification may concern a floor outside recent prose.
function beginHistoryReview(ctx, state, session) {
  const key = ctx.chatBindingKey;
  const floor = ctx.lastFloor;
  const facts = state.micro.recentFacts || [];
  const byId = (f, id) => typeof f.id === "string" && f.id.toLowerCase() === id;
  const eligible = (s, f) => f && f.id && !f.supersededById &&
    (f.source === "sync" || f.source === "catchup") && f.certainty === "uncertain" &&
    key && s.chatBindingKey === key && s.macro.initialized &&
    Number.isSafeInteger(f.floor) && f.floor >= 0 && f.floor <= floor &&
    f.floor <= s.micro.lastSyncedFloor && f.floor !== s.micro.unverifiedSwipeFloor &&
    Number.isSafeInteger(f.swipeId) && f.swipeId >= 0 && f.branchSig &&
    (f.floor !== s.micro.activeSwipeFloor || f.swipeId === s.micro.activeSwipeId) &&
    (f.floor !== s.micro.lastSyncedFloor || f.branchSig === s.micro.lastBranchSig);
  function selected(f) {
    try {
      let text;
      if (session) {
        const live = session.resolveLiveChatIdentity();
        if (!live?.isReliable || live.bindingKey !== key || live.chatId !== ctx.chatId) return;
        const m = session.host.getSTContext()?.chat?.[f.floor];
        if (curatorLiveSix.isHiddenRow(m) || m.is_user || typeof m.mes !== "string" ||
            curatorLiveSix.hasUnmergedPatch(m.mes) || (m.swipe_id ?? 0) !== f.swipeId) return;
        if (Array.isArray(m.swipes) && m.swipes.length && m.swipes[f.swipeId] !== m.mes) return;
        text = extractGameProse(m.mes, {
          proseTags: parseTagList(session.apiSettings.customProseTags),
          stripTags: parseTagList(session.apiSettings.customStripTags)
        });
      } else {
        const t = ctx.recentTurns.find(t => t.floor === f.floor && t.role === "assistant");
        if (!t || t.wasTruncated || t.swipeId !== f.swipeId) return;
        text = t.proseExcerpt;
      }
      const proseAnchor = normalizeProseForTimelineGuard(text);
      if (proseAnchor && f.branchSig === computeBranchSig({
        chatBindingKey: key, floor: f.floor, swipeId: f.swipeId, proseAnchor
      })) return text;
    } catch {
      // Failure to read this source closes only this correction.
    }
  }
  const rows = [];
  for (const f of facts.filter(f => f.certainty === "uncertain").slice(-5)) {
    if (!eligible(state, f) || typeof f.id !== "string") continue;
    const id = f.id.toLowerCase();
    if (facts.filter(other => byId(other, id)).length !== 1) continue;
    const prose = selected(f);
    if (prose) rows.push({ f, prose, original: JSON.stringify(f),
      sole: facts.filter(other => other.floor === f.floor).length === 1 });
  }
  const lines = rows.map(row => formatLedgerFactLine(row.f));
  const text = lines.join("\n");
  let delivered = "";
  const visible = new Map();
  return {
    text,
    // Only the structured ledger slot can authorize rows. Identical text in
    // a story, a summary or another prompt slot cannot re-create this grant.
    rendered(full, actual) {
      let end = full.length - text.length;
      for (const [i, row] of rows.entries()) {
        end += lines[i].length + (i ? 1 : 0);
        if (!actual.startsWith(full.slice(0, end))) break;
        visible.set(row.f.id, row);
        delivered = full.slice(0, end);
      }
    },
    seal(userPrompt) {
      if (!session || !delivered || !userPrompt.includes(delivered) ||
          userPrompt.indexOf(delivered) !== userPrompt.lastIndexOf(delivered)) return;
      return (current, baseFloor, corr) => {
        if (baseFloor !== floor || current.chatBindingKey !== key) return;
        const id = typeof corr.id === "string" ? corr.id.trim().toLowerCase() : "";
        if ((corr.id != null && !id) || (id && corr.floor != null)) return;
        const matches = current.micro.recentFacts.filter(f => id ? byId(f, id) : f.floor === corr.floor);
        if (matches.length !== 1) return;
        const f = matches[0];
        const row = visible.get(f.id);
        if (!row || (!id && !row.sole) || !eligible(current, f) ||
            row.original !== JSON.stringify(f) || selected(f) !== row.prose) return;
        return f;
      };
    }
  };
}

function correctReviewedFacts(next, baseFloor, corrections, resolve) {
  if (!resolve || !Array.isArray(corrections)) return;
  const proposed = new Map();
  for (const corr of corrections) {
    if (!corr || typeof corr.fact !== "string" || !corr.fact.trim()) continue;
    const f = resolve(next, baseFloor, corr);
    if (f) proposed.set(f, proposed.has(f) ? null : corr);
  }
  for (const [f, corr] of proposed) {
    if (!corr || (corr.certainty != null && corr.certainty !== "confirmed")) continue;
    const type = corr.epistemicType == null ? f.epistemicType || "fact" : sanitizeEpistemicType(corr.epistemicType, null);
    if (!type) continue;
    const involved = sanitizeStringList(corr.involvedEntities, 6, 32);
    const holders = sanitizeStringList(corr.holders, 6, 32);
    f.fact = corr.fact.trim().slice(0, 220);
    f.source = "brain";
    f.certainty = "confirmed";
    f.epistemicType = type;
    if (involved.length) f.involvedEntities = involved;
    if (holders.length) f.holders = holders;
  }
}
