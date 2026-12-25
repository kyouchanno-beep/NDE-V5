import type {
  FunnelCandidateState, FunnelClosedRecord, FunnelFocusState, HarvestedContext, NarrativeFunnelState,
} from "../../nde-v5/types";
import * as previous from "../agency-thirteen/focus";

export const restore = previous.restore;
type Choice = { origin: number[]; latest: number[] };
type Lead = (FunnelCandidateState | FunnelFocusState) & { choice?: Choice };
type Release = FunnelClosedRecord & {
  release?: "withdrawn" | "elsewhere"; lastInputs?: number[]; lastActiveFloor?: number;
};
type Context = Pick<HarvestedContext, "recentTurns" | "latestAssistantTurn"> & { replyInputFloors?: number[] };
type Anchor = { refs: number[]; floor: number; pausedAt?: number };
type Ticket = { target: string; binding: string; floor: number; inputs: number[]; anchors: Anchor[] };
type Turn = {
  floor: number; isNewFloorAdvance: boolean; binding: string; hasExplicitDirectorNote?: boolean;
  replyInputFloors?: number[]; hasReplyInputText?: boolean; choiceStance?: string; reviewedChoice?: Ticket;
};

const labels = (ns: number[]) => ns.map(n => "F" + n).join("、");
const id = (a: Anchor) => "F" + a.refs[0];
const target = (f: NarrativeFunnelState) => JSON.stringify([previous.key(f), f.recentClosedFocuses ?? []]);
const current = (f: NarrativeFunnelState): Lead | null =>
  f.mode === "converged" ? f.converged : f.mode === "candidate" ? f.candidate : null;

// Only recognise a canonical wire ID here. Membership in this request's
// offered choices is checked separately. Never parse narrative text.
export function isReference(value: string) {
  const n = Number(value.slice(1));
  return Number.isSafeInteger(n) && n >= 0 && value === "f" + n;
}

export function restoreRelease(raw: Release) {
  const saved = previous.restoreRelease(raw);
  const last = raw.lastActiveFloor;
  if (saved.release !== "elsewhere" || !saved.lastInputs?.length || last === undefined ||
      !Number.isSafeInteger(last) || last <= saved.lastInputs.at(-1)! || last >= raw.floor) return saved;
  return { ...saved, lastActiveFloor: last };
}

// Offer whole player contributions. Contiguous user floors can form one
// choice. Display one ID for the group, not one vote per message. Previously
// dropped/withdrawn subjects and raw facts do not create a menu of interests.
export function offer(f: NarrativeFunnelState, ctx: Context, binding: string) {
  const floor = ctx.latestAssistantTurn?.floor ?? -1;
  const inputs = ctx.replyInputFloors ?? [];
  const anchors: Anchor[] = [];
  const lines: string[] = [];
  function add(a: Anchor, title: string) {
    if (a.floor >= inputs[0] || anchors.some(b => id(b) === id(a))) return;
    const rows: string[] = [];
    for (const n of a.refs) {
      const hits = ctx.recentTurns.filter(r => r.floor === n);
      const t = hits[0];
      if (hits.length !== 1 || t.role !== "user" || t.wasTruncated || !t.proseExcerpt?.trim()) return;
      rows.push(JSON.stringify(t.proseExcerpt));
    }
    lines.push(id(a) + " " + title + " " + rows.join(" "));
    anchors.push(a);
  }
  const lead = current(f);
  if (lead?.choice) {
    const first = "originFloor" in lead ? lead.originFloor : lead.landedL0Floors[0];
    if (first !== lead.lastActiveFloor) add({ refs: lead.choice.origin, floor: first }, "先前");
    add({ refs: lead.choice.latest, floor: lead.lastActiveFloor }, "上次");
  }
  for (const record of (f.recentClosedFocuses ?? []) as Release[]) {
    if (record.outcome === "pivoted" && record.release === "elsewhere" && record.floor < inputs[0] &&
        record.lastInputs?.length && record.lastActiveFloor !== undefined) {
      add({ refs: record.lastInputs, floor: record.lastActiveFloor, pausedAt: record.floor }, "曾搁下");
    }
  }
  const active = anchors.some(a => a.pausedAt === undefined && a.floor === lead?.lastActiveFloor);
  return { lines: lines.join("\n"), ids: anchors.map(id), active,
    ticket: { binding, target: target(f), floor, inputs: [...inputs], anchors } };
}

export function advance(cur: NarrativeFunnelState, turn: Turn) {
  const stay = (funnel = cur) => ({
    funnel, convergePierceTriggered: false, convergePierceReason: "", softExitTriggered: false,
  });
  const { floor, replyInputFloors: refs, choiceStance: vote, reviewedChoice: q } = turn;
  const prev = current(cur);
  if (cur.mode === "directed" || !turn.isNewFloorAdvance || turn.hasExplicitDirectorNote ||
      !q || q.binding !== turn.binding || q.floor !== floor || q.target !== target(cur) ||
      !turn.hasReplyInputText || !refs?.length || refs.join() !== q.inputs.join() ||
      !refs.every((n, i) => Number.isSafeInteger(n) && n < floor && n > (i ? refs[i-1] : prev?.lastActiveFloor ?? -1)))
    return stay();

  const link = q.anchors.find(a => id(a) === vote);
  const withdraw = vote === "withdrawing" && q.anchors.some(a =>
    a.pausedAt === undefined && a.floor === prev?.lastActiveFloor);
  if (!link && !withdraw && vote !== "starting") return stay();

  const switching = !link || link.pausedAt !== undefined;
  const paused = link?.pausedAt === undefined ? undefined :
    cur.recentClosedFocuses?.find(r => r.floor === link.pausedAt);
  const closed: Release[] = (cur.recentClosedFocuses ?? []).filter(r => r !== paused);
  if (switching && prev?.choice) {
    closed.push({
      focus: prev.focus, floor, outcome: "pivoted",
      release: withdraw ? "withdrawn" : "elsewhere",
      lastInputs: [...prev.choice.latest], ...(withdraw ? {} : { lastActiveFloor: prev.lastActiveFloor }),
    });
  }
  const candidate: FunnelCandidateState & { choice: Choice } | null = vote === "starting" ? {
    focus: labels(refs), entities: [], originFloor: floor, lastActiveFloor: floor,
    engagedTurns: 1, evidenceExcerpts: [], sourceSparkIds: [], hasStructuredHook: true,
    choice: { origin: [...refs], latest: [...refs] },
  } : null;
  // The old box still owns its technical tag until retirement. For planning
  // and display keep only the directly supported pair, never A→C from A→B→C.
  const converged: FunnelFocusState & { choice: Choice } | null = link ? {
    focus: paused?.focus ?? prev?.focus ?? labels(link.refs), entities: [],
    choice: { origin: [...link.refs], latest: [...refs] },
    lastActiveFloor: floor, enteredFloor: switching ? floor : cur.converged?.enteredFloor ?? floor,
    landedL0Summary: "", landedL0Floors: [link.floor, floor],
    engagedInCurrentBox: true, unengagedBoxes: 0, pierceConsumed: true,
  } : null;
  const result = stay({
    ...cur, mode: candidate ? "candidate" : converged ? "converged" : "spread",
    candidate, converged, recentClosedFocuses: closed.slice(-8), // existing checkpoint format
  });
  // The player can attend to something else while this box still offers
  // a valid opportunity. Only an actual exit retires its tagged cards.
  return withdraw && cur.converged
    ? { ...result, softExitTriggered: true, exitedFocus: cur.converged.focus, exitedEntities: cur.converged.entities }
    : result;
}

export function review(f: NarrativeFunnelState, ctx: Context) {
  const evidence = previous.review(f, ctx);
  const choice = current(f)?.choice;
  const pair = !!choice && choice.origin[0] !== choice.latest[0] &&
    evidence.floors === labels(choice.origin) + " → " + labels(choice.latest);
  return { ...evidence, pair };
}

// Board tags stay stable so an explicit exit can retire the right cards
// after a detour. Do not cite those tags as evidence of a long chain.
export function prior(f: NarrativeFunnelState, since: number) {
  if (f.mode === "directed") return "";
  const rows = (f.recentClosedFocuses ?? []) as Release[];
  const held = rows.filter(r => r.floor >= since && r.release === "elsewhere" && r.lastInputs?.length);
  const exits = previous.prior({ ...f, recentClosedFocuses: rows.filter(r => !held.includes(r)) }, since);
  if (!held.length) return exits;
  const notes = held.map(r => labels(r.lastInputs!) + "（F" + r.floor + " 让位）");
  return [exits, "暂时搁下的玩家选择见 " + notes.join("、") +
    "。不算拒绝。若有人仍受影响，让他按自己的理由行动，别硬拉玩家回去。"].filter(Boolean).join("\n");
}
export function handoff(f: NarrativeFunnelState, ctx: Context, settled: number, since: number,
                        evidence: ReturnType<typeof review>) {
  if (f.mode !== "converged" || !evidence.floors) return previous.handoff(f, ctx, settled, since, evidence);
  if (!evidence.pair) return "⑦ 目前只看得到玩家输入 " + evidence.floors +
    "，前后联系缺少原文。按本人这回的选择和人物自己的事编排，别认作长期兴趣。";
  const latest = f.converged?.lastActiveFloor === settled;
  return "⑦ 场记提议对照玩家输入 " + evidence.floors +
    "。两次本人都想做成或享受到的，究竟是哪一部分？若只是同路或已转向，以当下为准。" +
    (latest ? "确有接续，沿它重排值得亲历的下一场，兼顾别人的打算。" :
      "后来未见主动接续。旁人若有打算照常办，别催玩家回头。") +
    "只供选戏，不能认定承诺、口味或人物知情。";
}
