import { extractCuratorChatTurns } from "../../curator/isolation";
import type { CuratorChatTurn, CuratorSourceBundle } from "../../curator/types";
import { extractGameProse, harvestContext, normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import type { HarvestedContext, LedgerFactRecord } from "../../nde-v5/types";
import { buildBrainTickPrompt } from "../../nde-v5/prompts";
import { COMPOSITION_CANDIDATE_SPEC, transformBrainPromptPairForComposition } from "../composition-playtest/candidate";

export type HistorySource = Pick<CuratorSourceBundle, "state" | "chat" | "chatBindingKey" | "userName" | "charName">;
type Passage = {
  floor: number;
  route: "entities" | "trace" | "title";
  anchors: string[];
  omittedFloors: number[];
  turns: Pick<CuratorChatTurn, "floor" | "role" | "swipeId" | "prose">[];
};

export function harvestHistory(source: HistorySource) {
  const { chatBindingKey, userName, charName, chat } = source;
  return harvestContext({ chatId: chatBindingKey, chatBindingKey, userName, charName, chat });
}

export function signature(key: string, floor: number, swipeId: number, text: string) {
  return computeBranchSig({ chatBindingKey: key, floor, swipeId, proseAnchor: normalizeProseForTimelineGuard(text) });
}

/** Old ledger summaries are locators only. Read every quoted line directly from the current chat. */
export function checkCurrentHistory(source: HistorySource, ctx: HarvestedContext) {
  const { state, userName, chat, chatBindingKey: key } = source;
  const floor = ctx.lastFloor;
  const latest = ctx.latestAssistantTurn;
  if (!key || ctx.chatBindingKey !== key || state.chatBindingKey !== key ||
      ctx.userName !== userName || ctx.charName !== source.charName || !state.enabled || !state.macro.initialized ||
      floor !== chat.length - 1 || floor !== state.micro.lastSyncedFloor || ctx.lastIsUser ||
      latest?.floor !== floor || !ctx.recentTurns.length) return { reason: "source_mismatch" };

  const turns = new Map(extractCuratorChatTurns(chat).map(t => [t.floor, t]));
  const publicAt = (n: number, role: CuratorChatTurn["role"]) => {
    const t = turns.get(n);
    return t?.role === role && t.sourceKind === "chat_prose" && !t.gapNotice && t.prose ? t : undefined;
  };
  const now = publicAt(floor, "assistant");
  const sig = signature(key, floor, latest.swipeId, latest.proseExcerpt);
  if (!now || now.swipeId !== latest.swipeId || state.micro.lastBranchSig !== sig ||
      latest.proseExcerpt !== extractGameProse(chat[floor].mes || "")) return { reason: "current_mismatch" };

  const usable = (f: LedgerFactRecord) => f.id && f.epistemicType === "fact" &&
    f.certainty === "confirmed" && !f.supersededById && (f.source === "sync" || f.source === "catchup");
  const facts = state.micro.recentFacts;
  const fresh = facts.filter(f => f.floor === floor && f.swipeId === now.swipeId && f.branchSig === sig && usable(f));
  if (fresh.length !== 1) return { reason: "no_current_record" };

  const inExchange = (turn: CuratorChatTurn, token: string) =>
    turn.prose.includes(token) || publicAt(turn.floor - 1, "user")?.prose.includes(token);
  // Distinct source labels only. A partial alias inside a longer label cannot supply a second anchor.
  const people = [...new Set(fresh[0].involvedEntities)].filter(name =>
    name && name !== userName && inExchange(now, name) &&
    state.macro.characterArcs.filter(a => a.name === name).length <= 1
  );
  if (!people.length) return { reason: "no_public_anchor" };

  return { reason: "ok", ready: { turns, publicAt, inExchange, people, facts, usable, now } };
}

function locate(source: HistorySource, ctx: HarvestedContext): { reason: string; passage?: Passage } {
  const { ready, reason } = checkCurrentHistory(source, ctx);
  if (!ready) return { reason };
  const { publicAt, inExchange, people, facts, usable, now } = ready;
  const { state, userName, chat, chatBindingKey: key } = source;

  const hits: Omit<Passage, "turns" | "omittedFloors">[] = [];
  const recentStart = ctx.recentTurns[0].floor;
  const records = facts.filter(f => f.floor < recentStart && usable(f)).flatMap(old => {
    const past = publicAt(old.floor, "assistant");
    if (!past || past.swipeId !== old.swipeId ||
        signature(key, past.floor, past.swipeId, extractGameProse(chat[past.floor].mes || "")) !== old.branchSig) return [];
    return [{ old, past }];
  });
  for (const { old, past } of records) {
    const common = people.filter(n => old.involvedEntities?.includes(n) && inExchange(past, n));
    if (!common.length) continue;

    // The trace must point to this Sync record AND carry the same public source.
    // An unlanded motif, payoff note or relation guess is never an anchor.
    const focus = (state.macro.plantedTraces || []).filter(trace =>
      trace.provenanceVersion === 2 && trace.provenanceStatus === "prose_attached" &&
      (trace.status === "planted" || trace.status === "echoed") &&
      trace.floor === past.floor && trace.swipeId === past.swipeId && trace.branchSig === old.branchSig &&
      trace.sourceFloors?.includes(past.floor) && trace.relatedFactIds?.includes(old.id!) &&
      trace.proseRefs?.some(r => r.floor === past.floor && r.swipeId === past.swipeId &&
        r.branchSig === old.branchSig && !r.truncated && r.excerpt === past.prose) &&
      trace.focus && trace.focus !== userName && past.prose.includes(trace.focus) && inExchange(now, trace.focus)
    ).map(t => t.focus);
    const titles = Array.from(now.prose.matchAll(/《[^《》\n]+》/gu), m => m[0]).filter(t => past.prose.includes(t));
    const all = [...new Set([...common, ...focus, ...titles])];
    const anchors = all.filter(a => !all.some(b => a !== b && b.includes(a)));
    if (!anchors.some(a => common.includes(a)) || anchors.length < 2) continue;
    const extra = anchors.filter(a => !common.includes(a));
    const route = extra.some(a => focus.includes(a)) ? "trace" : extra.length ? "title" : "entities";
    hits.push({ floor: old.floor, route, anchors });
  }
  if (!hits.length) return { reason: "no_intersection" };

  // No nearest-neighbour guess. One source must cover every competing anchor.
  const matches = hits.filter(h => hits.every(other => other.anchors.every(a => h.anchors.includes(a))));
  if (matches.length !== 1) return { reason: "ambiguous" };
  const match = matches[0];
  const n = match.floor;
  // Retain the player's words separately from prose. Include the NEXT exchange
  // so the response to an invitation has the same chance to be read as the invitation.
  const text = [publicAt(n - 1, "user"), publicAt(n, "assistant"), publicAt(n + 1, "user"), publicAt(n + 2, "assistant")];
  // A later single-name overlap can warn of a gap, never establish a new link.
  const later = records.filter(({ old, past }) => past.floor > n + 2 &&
    match.anchors.some(a => people.includes(a) && old.involvedEntities?.includes(a) && inExchange(past, a)));
  const exact = later.filter(({ past }) =>
    match.anchors.some(a => !people.includes(a) && inExchange(past, a)));
  const extra = exact.length === 1 ? exact[0].past : undefined;
  if (extra) text.push(publicAt(extra.floor - 1, "user"), extra);
  if (text.some(t => !t)) return { reason: "incomplete_exchange" };
  const turnsRead = text.map(t => ({ floor: t!.floor, swipeId: t!.swipeId, role: t!.role, prose: t!.prose }));
  const omittedFloors = later.map(r => r.past.floor).filter(f => f !== extra?.floor);
  return { reason: "history_only", passage: { ...match, turns: turnsRead, omittedFloors } };
}

export function inspectHistory(source: HistorySource) {
  return locate(source, harvestHistory(source));
}

/** Only a single live source enters this API. Never splice a passage from one
 * timeline into an externally supplied prompt, even if the recent turns agree. */
export function buildHistoryTick(source: HistorySource) {
  const ctx = harvestHistory(source);
  const base = transformBrainPromptPairForComposition(buildBrainTickPrompt(ctx, source.state));
  const { reason, passage } = locate(source, ctx);
  if (!passage) return { reason, base, prompt: base };
  if (passage.turns.every(t => base.userPrompt.includes(t.prose))) {
    return { reason: "already_present", base, prompt: base };
  }
  const tail = "\n" + COMPOSITION_CANDIDATE_SPEC.userTailReplacement;
  if (!base.userPrompt.endsWith(tail)) return { reason: "tail_mismatch", base, prompt: base };
  // Don't push a complete exchange to the end a second time. Both floors
  // must match the actual recent window and remain intact in the Tick.
  const follow = passage.turns.slice(2, 4);
  const alreadyInWindow = follow.every(t =>
    ctx.recentTurns.some(u => u.floor === t.floor && u.role === t.role && u.swipeId === t.swipeId &&
      !u.wasTruncated && u.proseExcerpt === t.prose) && base.userPrompt.includes(t.prose));
  const note = [
    "【旧楼原文 · 仅供编剧核对】",
    "这些楼层可能各谈各的，名字相同也不足以确认身份、同场或知情。分别核对谁提过、玩家亲自应过什么、实际办到哪里。中间可能另有变化，以新原文为准，不能据此认定旧约仍有效。没有用就略过，不催约、不安排人追来。",
    ...(passage.omittedFloors.length ? [
      `其间另有含相同称呼的记录未摘录（${passage.omittedFloors.map(f => "F" + f).join("、")}）。是否同一件事、是否改口或办完都待核，不能当作欠账。`,
    ] : []),
    ...passage.turns.map((t, i) => {
      if (alreadyInWindow && i === 2) return `紧接的 F${t.floor}–F${follow[1].floor} 全文已在近轮中，请一并核对。`;
      if (alreadyInWindow && i === 3) return "";
      return [
        i === 0 ? "当时的一轮" : i === 2 ? "紧接的一轮（未必在回应上件事）" : i === 4 ? "其后另一处原文" : "",
        `F${t.floor}/S${t.swipeId} ${t.role === "user" ? "玩家输入" : "当时正文"} ${JSON.stringify(t.prose)}`,
      ].filter(Boolean).join("\n");
    }).filter(Boolean),
  ].join("\n");
  const userPrompt = base.userPrompt.slice(0, -tail.length) + "\n" + note + "\n" + tail;
  if (!ctx.budgets || userPrompt.length > ctx.budgets.totalChars) return { reason: "over_budget", base, prompt: base };
  return { reason, base, passage, prompt: { ...base, userPrompt } };
}
