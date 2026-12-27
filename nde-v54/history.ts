import { extractGameProse, normalizeProseForTimelineGuard, parseTagList } from "./harvester";
import { hasUnmergedPatch, isHiddenRow } from "../scripts/curator-live/visibility";
import type { Session } from "./atlas";
import type { BrainUpdatePayload, ColdMilestone, HarvestedContext, LedgerFactRecord, MacroBoard, NdeV5State } from "./types";
import { computeBranchSig, formatLedgerFactLine, sanitizeEpistemicType, sanitizeStringList } from "./ledger";

type Correction = NonNullable<BrainUpdatePayload["fact_corrections"]>[number];
export type CorrectionResolver = (state: NdeV5State, baseFloor: number, corr: Correction) => LedgerFactRecord | undefined;
type ReviewRow = { f: LedgerFactRecord; prose: string; original: string; sole: boolean; needsProse?: boolean };
export type HistoryReview = ReturnType<typeof beginHistoryReview>;

// The type is structural. Never infer who wrote an old inscription from
// its wording. A verbatim repeat in the same volume from the same author
// keeps the first recording floor.
export function rememberInscription(
  board: MacroBoard, kind: "PITCH" | "BRAIN", volume: number, floor: number, inscription: string
) {
  const source = `MS_${kind}_`;
  const rows = board.coldMilestones;
  if (rows.some(m => typeof m.id === "string" && m.id.startsWith(source) &&
      m.volume === volume && m.inscription === inscription)) return;
  const prefix = source + floor + "_";
  let n = rows.length + 1;
  while (rows.some(m => m.id === prefix + n)) n++;
  rows.push({ id: prefix + n, volume, floor, inscription });
}

export function inscriptionOrigin(m: ColdMilestone, compact = false) {
  const id = String(m.id || "");
  return id.startsWith("MS_PITCH_") ? "上卷主调·当时构想，非实绩"
    : id.startsWith("MS_BRAIN_") ? "编剧碑文" : compact ? "旧档" : "旧档来源未分，可能含预告";
}

export function historyInscription(m: ColdMilestone, compact = false) {
  const from = inscriptionOrigin(m, compact);
  return `[V${m.volume}·F${m.floor}${compact ? "" : " 录入"}·${from}] ${m.inscription}`.replace(/[\r\n]+/g, " ");
}

// An audit ticket lives only for this Tick. It is never serialized to the
// provider or saved. Check the selected assistant version at both ends of
// the await. A later clarification may concern a floor outside recent prose.
export function beginHistoryReview(ctx: HarvestedContext, state: NdeV5State, session?: Session) {
  const key = ctx.chatBindingKey;
  const floor = ctx.lastFloor;
  const facts = state.micro.recentFacts || [];
  const byId = (f: LedgerFactRecord, id: string) => typeof f.id === "string" && f.id.toLowerCase() === id;
  const eligible = (s: NdeV5State, f: LedgerFactRecord) => f && f.id && !f.supersededById &&
    (f.source === "sync" || f.source === "catchup") && f.certainty === "uncertain" &&
    key && s.chatBindingKey === key && s.macro.initialized &&
    Number.isSafeInteger(f.floor) && f.floor >= 0 && f.floor <= floor &&
    f.floor <= s.micro.lastSyncedFloor && f.floor !== s.micro.unverifiedSwipeFloor &&
    Number.isSafeInteger(f.swipeId) && f.swipeId! >= 0 && f.branchSig &&
    (f.floor !== s.micro.activeSwipeFloor || f.swipeId === s.micro.activeSwipeId) &&
    (f.floor !== s.micro.lastSyncedFloor || f.branchSig === s.micro.lastBranchSig);
  function selected(f: LedgerFactRecord) {
    try {
      let text;
      if (session) {
        const live = session.resolveLiveChatIdentity();
        if (!live?.isReliable || live.bindingKey !== key || live.chatId !== ctx.chatId) return;
        const m = session.host.getSTContext()?.chat?.[f.floor];
        if (isHiddenRow(m) || m.is_user || typeof m.mes !== "string" ||
            hasUnmergedPatch(m.mes) || (m.swipe_id ?? 0) !== f.swipeId) return;
        if (Array.isArray(m.swipes) && m.swipes.length && m.swipes[f.swipeId!] !== m.mes) return;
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
        chatBindingKey: key, floor: f.floor, swipeId: f.swipeId!, proseAnchor
      })) return text;
    } catch {
      // Failure to read this source closes only this correction.
    }
  }
  const rows: ReviewRow[] = [];
  for (const f of facts.filter(f => f.certainty === "uncertain").slice(-5)) {
    if (!eligible(state, f) || typeof f.id !== "string") continue;
    const id = f.id.toLowerCase();
    if (facts.filter(other => byId(other, id)).length !== 1) continue;
    const prose = selected(f);
    if (prose) rows.push({ f, prose, original: JSON.stringify(f),
      sole: facts.filter(other => other.floor === f.floor).length === 1 });
  }
  const lines = rows.map(row => {
    const line = formatLedgerFactLine(row.f, ctx.recentTurns);
    row.needsProse = line !== formatLedgerFactLine(row.f);
    return line;
  });
  const text = lines.join("\n");
  let delivered = "", transcript = "";
  const visible = new Map<string | undefined, ReviewRow>();
  return {
    text,
    // Only the structured ledger slot can authorize rows. Identical text in
    // a story, a summary or another prompt slot cannot re-create this grant.
    readProse(text: string) { transcript = text; },
    rendered(full: string, actual: string) {
      let end = full.length - text.length;
      for (const [i, row] of rows.entries()) {
        end += lines[i].length + (i ? 1 : 0);
        if (!actual.startsWith(full.slice(0, end))) break;
        visible.set(row.f.id, row);
        delivered = full.slice(0, end);
      }
    },
    seal(userPrompt: string): CorrectionResolver | undefined {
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
        if (row?.needsProse && (!transcript.includes(row.prose) || !userPrompt.includes(transcript))) return;
        if (!row || (!id && !row.sole) || !eligible(current, f) ||
            row.original !== JSON.stringify(f) || selected(f) !== row.prose) return;
        return f;
      };
    }
  };
}

export function correctReviewedFacts(
  next: NdeV5State, baseFloor: number, corrections: Correction[] | undefined, resolve?: CorrectionResolver
) {
  if (!resolve || !Array.isArray(corrections)) return;
  const proposed = new Map<LedgerFactRecord, Correction | null>();
  for (const corr of corrections) {
    if (!corr || typeof corr.fact !== "string" || !corr.fact.trim()) continue;
    const f = resolve(next, baseFloor, corr);
    if (f) proposed.set(f, proposed.has(f) ? null : corr);
  }
  for (const [f, corr] of proposed) {
    if (!corr || (corr.certainty != null && corr.certainty !== "confirmed")) continue;
    const type = corr.epistemicType == null ? f.epistemicType || "fact" : sanitizeEpistemicType(corr.epistemicType, null);
    if (!type) continue;
    const involved = sanitizeStringList(corr.involvedEntities);
    const holders = sanitizeStringList(corr.holders);
    f.fact = corr.fact.trim();
    f.source = "brain";
    f.certainty = "confirmed";
    f.epistemicType = type;
    if (involved.length) f.involvedEntities = involved;
    if (holders.length) f.holders = holders;
  }
}
