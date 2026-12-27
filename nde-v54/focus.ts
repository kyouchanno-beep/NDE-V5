import type {
  FunnelCandidateState, FunnelClosedRecord, FunnelFocusState, HarvestedContext, NarrativeFunnelState,
} from "./types";

type Choice = { origin: number[]; latest: number[] };
type Lead = (FunnelCandidateState | FunnelFocusState) & { choice?: Choice };
type Release = FunnelClosedRecord;
type Context = Pick<HarvestedContext, "recentTurns" | "latestAssistantTurn"> & { replyInputFloors?: number[] };
type Anchor = { refs: number[]; floor: number; pausedAt?: number };
export type Ticket = { ongoingIds?: string[]; target: string; binding: string; floor: number; inputs: number[]; anchors: Anchor[] };
export type Turn = {
  floor: number; isNewFloorAdvance: boolean; binding: string; hasExplicitDirectorNote?: boolean;
  replyInputFloors?: number[]; hasReplyInputText?: boolean; choiceStance?: string; reviewedChoice?: Ticket;
};

const labels = (ns: number[]) => ns.map(n => "F" + n).join("、");
const id = (a: Anchor) => "F" + a.refs[0];
const current = (f: NarrativeFunnelState): Lead | null =>
  f.mode === "converged" ? f.converged : f.mode === "candidate" ? f.candidate : null;

function target(f: NarrativeFunnelState) {
  const lead = current(f);
  const key = JSON.stringify([f.mode, lead?.focus, lead?.lastActiveFloor, lead?.choice]);
  return JSON.stringify([key, f.recentClosedFocuses ?? []]);
}

function inputs(refs: unknown, after: number, before: number): refs is number[] {
  return Array.isArray(refs) && refs.length > 0 &&
    refs.every((n, i) => Number.isSafeInteger(n) && n > (i ? refs[i-1] : after) && n < before);
}

// State sanitisation also runs on checkpoints and old saves. A model-provided
// title or a fact mentioning a floor is never enough to create a link.
export function restore(raw: Partial<Lead>): { choice?: Choice } {
  const c = raw.choice;
  if (!c) return {};
  const first = "originFloor" in raw ? raw.originFloor : ("landedL0Floors" in raw ? raw.landedL0Floors?.[0] : undefined);
  const last = raw.lastActiveFloor;
  if (first == null || last == null || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first ||
      !inputs(c.origin, -1, first) || !inputs(c.latest, last === first ? -1 : first, last) ||
      (last === first && c.origin.join() !== c.latest.join())) return {};
  return { choice: { origin: [...c.origin], latest: [...c.latest] } };
}

// Only recognise a canonical wire ID here. Membership in this request's
// offered choices is checked separately. Never parse narrative text.
export function isReference(value: string) {
  const n = Number(value.slice(1));
  return Number.isSafeInteger(n) && n >= 0 && value === "f" + n;
}

export function restoreRelease(raw: Release): Partial<Release> {
  const spread = raw.outcome === "pivoted" && raw.release === "spread";
  if (!spread && raw.release !== "elsewhere" && raw.release !== "withdrawn") return {};
  const last = raw.lastActiveFloor;
  const refs = inputs(raw.lastInputs, -1, raw.floor) ? [...raw.lastInputs] : [];
  const saved = { release: raw.release, lastInputs: refs };
  if (raw.release === "withdrawn" || !refs.length || last === undefined ||
      !Number.isSafeInteger(last) || last <= refs.at(-1)! || last > raw.floor ||
      (!spread && last === raw.floor)) return spread ? {} : saved;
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
    if (record.outcome === "pivoted" && (record.release === "elsewhere" || record.release === "spread") && record.floor < inputs[0] &&
        record.lastInputs?.length && record.lastActiveFloor !== undefined) {
      add({ refs: record.lastInputs, floor: record.lastActiveFloor, pausedAt: record.floor }, record.release === "spread" ? "铺开前" : "曾搁下");
    }
  }
  const active = anchors.some(a => a.pausedAt === undefined && a.floor === lead?.lastActiveFloor);
  return { lines: lines.join("\n"), ids: anchors.map(id), active,
    ticket: { binding, target: target(f), floor, inputs: [...inputs], anchors } as Ticket };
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
    cur.recentClosedFocuses?.find(r => r.floor === link.pausedAt &&
      r.lastActiveFloor === link.floor && r.lastInputs?.join() === link.refs.join());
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

type Review = { lines: string; floors: string };

// Only look at separately attributed user messages already in this request's
// context window. Never search chat history or guess from a clipped fragment.
function reviewInputs(f: NarrativeFunnelState, ctx: Context): Review {
  const lead = current(f);
  const refs = lead?.choice;
  const unavailable = { lines: "", floors: "" };
  if (!lead || !refs || !ctx.latestAssistantTurn || lead.lastActiveFloor > ctx.latestAssistantTurn.floor)
    return unavailable;
  const rows = (ns: number[]) => {
    const result: string[] = [];
    for (const n of ns) {
      const matches = ctx.recentTurns.filter(t => t.floor === n);
      const t = matches[0];
      if (matches.length !== 1 || t.role !== "user" || t.wasTruncated || !t.proseExcerpt?.trim()) return [];
      result.push("F" + n + " " + JSON.stringify(t.proseExcerpt));
    }
    return result;
  };
  const latest = rows(refs.latest);
  if (!latest.length) return unavailable;
  const first = refs.origin[0] !== refs.latest[0] ? rows(refs.origin) : [];
  return {
    lines: [...first, ...latest].join("\n"),
    floors: (first.length ? labels(refs.origin) + " → " : "") + labels(refs.latest),
  };
}

export function review(f: NarrativeFunnelState, ctx: Context) {
  const evidence = reviewInputs(f, ctx);
  const choice = current(f)?.choice;
  const pair = !!choice && choice.origin[0] !== choice.latest[0] &&
    evidence.floors === labels(choice.origin) + " → " + labels(choice.latest);
  return { ...evidence, pair };
}

// Board tags stay stable so an explicit exit can retire the right cards
// after a detour. Do not cite those tags as evidence of a long chain.
export function prior(f: NarrativeFunnelState, since: number) {
  if (f.mode === "directed") return "";
  const rows = f.recentClosedFocuses ?? [];
  const held = rows.filter(r => r.floor >= since && (r.release === "elsewhere" || r.release === "spread") && r.lastInputs?.length);
  const exits = rows.filter(r => !held.includes(r) && r.floor >= since).map(rec => {
    const end = rec.lastInputs?.length ? "，上次接续见 " + labels(rec.lastInputs) : "";
    const change = rec.release === "withdrawn" ? "场记判断本人抽身，核准拒绝范围，勿换皮再推。" :
      rec.release === "elsewhere" ? "眼下另有所往。原事若仍牵动旁人，顺着各人的理由保留后果，不算拒绝，也别硬拉回去。" :
      "已退出聚焦。按实演核对缘由，勿臆断玩家态度。";
    return "F" + rec.floor + " 先前方向「" + rec.focus + "」" + end + "。" + change;
  }).join("\n");
  if (!held.length) return exits;
  const notes = held.map(r => labels(r.lastInputs!) + "（F" + r.floor + (r.release === "spread" ? " 编排铺开）" : " 让位）"));
  return [exits, "可回看玩家选择 " + notes.join("、") +
    "。换事或重新铺开都不代表本人满足或拒绝。若有人仍受影响，让他按自己的理由行动，别硬拉玩家回去。"].filter(Boolean).join("\n");
}

// Do not treat a stale title as a player decision. The transcript is already
// in the private Brain request. Refer to it there rather than duplicating it.
function briefHandoff(f: NarrativeFunnelState, ctx: Context, settled: number, since: number, evidence: Review) {
  const lead = current(f);
  if (f.mode === "directed") return "";
  if (!lead) {
    // A missed/old model verdict is not evidence of disinterest either.
    // Only point at complete user rows in the existing private transcript.
    const after = Math.max(since, f.recentClosedFocuses?.at(-1)?.floor ?? -1);
    const turns = ctx.recentTurns.filter(t => t.role === "user" && t.floor > after && t.floor < settled &&
      !t.wasTruncated && t.proseExcerpt?.trim());
    if (!turns.length) return "";
    return "⑦ 本次未确认持续方向。回看玩家输入 " + labels(turns.map(t => t.floor)) +
      "。若有本人改了办法还在追的事，按新办法重排。分不清就让人物依自己的打算行动。";
  }
  if (!evidence.floors)
    return "⑦ 旧焦点缺少可核的本人输入。按近轮实演另作取舍，勿据旧题认定玩家兴趣。";
  const active = lead.lastActiveFloor === settled;
  const emphasis = !active ? "后来未见新的主动接续。看人物自己的事是否仍会带来影响，别催玩家回头。" :
    f.mode === "candidate" ? "只见这一次选择。若有意思就让人接得住，保留别的可能。" :
    "场记认为前后有联系。沿本人仍在追的事多想下去，现场已尽兴就让它收住。";
  return "⑦ 回看玩家输入 " + evidence.floors + " 与各自之后的实演。核清其中哪件事是本人在做、哪件只是顺带或已经推掉。"
    + emphasis + "只供编排取舍，不代表承诺、口味或人物知情。";
}

export function handoff(f: NarrativeFunnelState, ctx: Context, settled: number, since: number,
                        evidence: ReturnType<typeof review>) {
  if (f.mode !== "converged" || !evidence.floors) return briefHandoff(f, ctx, settled, since, evidence);
  if (!evidence.pair) return "⑦ 目前只看得到玩家输入 " + evidence.floors +
    "，前后联系缺少原文。按本人这回的选择和人物自己的事编排，别认作长期兴趣。";
  const latest = f.converged?.lastActiveFloor === settled;
  return "⑦ 场记提议对照玩家输入 " + evidence.floors +
    "。两次本人都想做成或享受到的，究竟是哪一部分？若只是同路或已转向，以当下为准。" +
    (latest ? "确有接续，优先编排这份投入改变了谁接下来的做法。" :
      "后来未见主动接续。旁人若有打算照常办，别催玩家回头。") +
    "只供选戏，不能认定承诺、口味或人物知情。";
}
