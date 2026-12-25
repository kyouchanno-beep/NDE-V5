import type {
  FunnelCandidateState, FunnelFocusState, HarvestedContext, NarrativeFunnelState, PlayerStance,
} from "../../nde-v5/types";

// The two ends of a choice are pointers into this chat. No copy of player
// text, interpretation, NPC knowledge or favourite-topic list in a save.
type Choice = { origin: number[]; latest: number[] };
type Lead = (FunnelCandidateState | FunnelFocusState) & { choice?: Choice };
type Context = Pick<HarvestedContext, "recentTurns" | "latestAssistantTurn">;
type Review = { lines: string; floors: string };
type Turn = {
  floor: number;
  isNewFloorAdvance: boolean;
  hasExplicitDirectorNote?: boolean;
  replyInputFloors?: number[];
  hasReplyInputText?: boolean;
  choiceStance?: PlayerStance | "starting";
  reviewedChoice?: { target: string; linked: boolean };
};

function inputs(refs: unknown, after: number, before: number): refs is number[] {
  return Array.isArray(refs) && refs.length > 0 &&
    refs.every((n, i) => Number.isSafeInteger(n) && n > (i ? refs[i-1] : after) && n < before);
}

// State sanitisation also runs on checkpoints and old saves. A model-provided
// title or a fact mentioning a floor is never enough to create a link.
export function restore(raw: Lead): { choice?: Choice } {
  const c = raw.choice;
  if (!c) return {};
  const first = "originFloor" in raw ? raw.originFloor : raw.landedL0Floors?.[0];
  const last = raw.lastActiveFloor;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first ||
      !inputs(c.origin, -1, first) || !inputs(c.latest, last === first ? -1 : first, last) ||
      (last === first && c.origin.join() !== c.latest.join())) return {};
  return { choice: { origin: [...c.origin], latest: [...c.latest] } };
}

function current(f: NarrativeFunnelState): Lead | undefined {
  return (f.mode === "candidate" ? f.candidate : f.mode === "converged" ? f.converged : null) ?? undefined;
}

export function key(f: NarrativeFunnelState) {
  const lead = current(f);
  return JSON.stringify([f.mode, lead?.focus, lead?.lastActiveFloor, lead?.choice]);
}

function labels(refs: number[]) {
  return refs.map(n => "F" + n).join("、");
}

// Only look at separately attributed user messages already in this request's
// context window. Never search chat history or guess from a clipped fragment.
export function review(f: NarrativeFunnelState, ctx: Context): Review {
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

export function advance(cur: NarrativeFunnelState, turn: Turn) {
  const stay = (funnel = cur) => ({
    funnel, convergePierceTriggered: false, convergePierceReason: "", softExitTriggered: false,
  });
  const { floor, replyInputFloors: refs, choiceStance: stance } = turn;
  const prev = current(cur);
  if (cur.mode === "directed" || !turn.isNewFloorAdvance || turn.hasExplicitDirectorNote ||
      turn.hasReplyInputText !== true || !inputs(refs, prev?.lastActiveFloor ?? -1, floor)) return stay();

  // A response to the old question cannot upgrade or close a new subject
  // installed while Sync was in flight. Directed has its own contract.
  if (turn.reviewedChoice?.target !== key(cur)) return stay();
  const linked = Boolean(prev?.choice && turn.reviewedChoice.linked);
  if (stance === "starting" || (stance === "withdrawing" && linked)) {
    const newLead: Lead | null = stance === "starting" ? {
      focus: labels(refs), entities: [], originFloor: floor, lastActiveFloor: floor,
      engagedTurns: 1, evidenceExcerpts: [], sourceSparkIds: [], hasStructuredHook: true,
      choice: { origin: [...refs], latest: [...refs] },
    } : null;
    const old = cur.mode === "converged" ? cur.converged : null;
    const closed = cur.recentClosedFocuses ?? [];
    // A change of attention is not a refusal. Remember where the player
    // last touched the old thread, so a Tick between scenes can still
    // follow its consequences without binding the new choice to it.
    const release = prev && (old || stance === "withdrawing") ? {
      focus: prev.focus, floor, outcome: "pivoted" as const,
      release: stance === "withdrawing" ? "withdrawn" : "elsewhere",
      lastInputs: prev.choice?.latest ?? [],
    } : null;
    const result = stay({
      ...cur, mode: newLead ? "candidate" : "spread", candidate: newLead, converged: null,
      recentClosedFocuses: release ? [...closed, release].slice(-8) : closed,
    });
    // Only release the old depth cards. Parallel opportunities remain eligible.
    return old ? { ...result, softExitTriggered: true, exitedFocus: old.focus, exitedEntities: old.entities } : result;
  }
  // Absence, passive attendance, a consumed card (including a safe exit),
  // or a narrator's invention provide no evidence either way.
  if (stance !== "investing" || !prev?.choice || !linked) return stay();

  const choice = { origin: prev.choice.origin, latest: [...refs] };
  const cv: FunnelFocusState & { choice: Choice } = {
    focus: prev.focus, entities: [], choice, lastActiveFloor: floor,
    enteredFloor: cur.converged?.enteredFloor ?? floor,
    landedL0Summary: "",
    landedL0Floors: cur.converged?.landedL0Floors ?? [cur.candidate!.originFloor, floor],
    engagedInCurrentBox: true, unengagedBoxes: 0,
    // Plan in depth on the next natural Tick. No new wake, not even in a quiet scene.
    pierceConsumed: true,
  };
  return stay({ ...cur, mode: "converged", converged: cv, candidate: null });
}

// Do not treat a stale title as a player decision. The transcript is already
// in the private Brain request. Refer to it there rather than duplicating it.
export function handoff(f: NarrativeFunnelState, ctx: Context, settled: number, since: number, evidence: Review) {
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

type Release = { release?: string; lastInputs?: number[]; floor: number };
export function restoreRelease(raw: Release) {
  if (raw.release !== "withdrawn" && raw.release !== "elsewhere") return {};
  return { release: raw.release, lastInputs: inputs(raw.lastInputs, -1, raw.floor) ? [...raw.lastInputs] : [] };
}

export function prior(f: NarrativeFunnelState, since: number) {
  if (f.mode === "directed") return "";
  return (f.recentClosedFocuses ?? []).filter(r => r.floor >= since).map(r => {
    const rec = r as typeof r & Release;
    const end = rec.lastInputs?.length ? "，上次接续见 " + labels(rec.lastInputs) : "";
    const change = rec.release === "withdrawn" ? "场记判断本人抽身，核准拒绝范围，勿换皮再推。" :
      rec.release === "elsewhere" ? "眼下另有所往。原事若仍牵动旁人，顺着各人的理由保留后果，不算拒绝，也别硬拉回去。" :
      "已退出聚焦。按实演核对缘由，勿臆断玩家态度。";
    return "F" + rec.floor + " 先前方向「" + rec.focus + "」" + end + "。" + change;
  }).join("\n");
}
