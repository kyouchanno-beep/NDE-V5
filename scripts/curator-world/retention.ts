import type { Period } from "./period";
import { originIntact, shape, type Entry, type State, type World } from "./world";

// One provisional return on the ordinary branch snapshot. There is no
// independent history here. Each verified survey reviews and replaces it.
// Dropping authority is deliberate: nothing here can be read as World.
export type Review = {
  version: 1;
  binding: string;
  session: string;
  floor: number;
  prefix: string;
  player: string;
  period: Period;
  priorFloor?: number;
  entries: Omit<Entry, "authority">[];
  retire: string[];
  deliveredAt?: number;
};

export function pending(w: World, session: string, player: string, period: Period, prior?: World): Review {
  return {
    version: 1,
    binding: w.binding,
    session,
    floor: w.floor,
    prefix: w.prefix,
    player,
    period,
    priorFloor: prior?.floor,
    entries: w.entries.filter(e => e.floor === w.floor).map(({ authority, ...hypothesis }) => hypothesis),
    retire: w.entries.filter(e => e.endedAt === w.floor).map(e => e.id),
  };
}

export function readReview(
  s: State,
  floor: number,
  player: string,
  prior: World | undefined,
  signature: (floor: number) => string,
): Review | undefined {
  const r = s.macro.curatorReview;
  if (!r) return;
  const validRef = (ref?: Entry["origin"]) => !!ref &&
    Number.isSafeInteger(ref.floor) && ref.floor >= 0 && ref.floor <= r.floor &&
    (ref.factId === undefined || (typeof ref.factId === "string" && !!ref.factId.trim()));
  if (
    r.version !== 1 || !r.binding || r.binding !== s.chatBindingKey || r.session !== s.chatSessionId ||
    r.player !== player || !Number.isSafeInteger(r.floor) || r.floor < 0 || r.floor >= floor ||
    r.priorFloor !== prior?.floor || (prior && r.floor <= prior.floor) ||
    !Number.isSafeInteger(r.period?.volume) || !["volume", "aftermath"].includes(r.period.end) ||
    (r.deliveredAt !== undefined &&
      (!Number.isSafeInteger(r.deliveredAt) || r.deliveredAt <= r.floor || r.deliveredAt > floor)) ||
    !r.prefix || r.prefix !== signature(r.floor) ||
    !Array.isArray(r.retire) ||
    r.retire.some(id => !prior?.entries.some(e => e.id === id && e.endedAt === undefined)) ||
    !Array.isArray(r.entries) ||
    !r.entries.every((e, i) =>
      e && e.id === "W" + r.floor + "-" + i && e.floor === r.floor && !("authority" in e) &&
      e.endedAt === undefined && shape({ ...e, authority: e.kind === "move" ? "npc" : "open" }) &&
      e.actor.trim() !== player && validRef(e.origin) &&
      ((e.kind !== "move" && e.kind !== "pursuit") || e.origin?.enacted === true) &&
      (e.kind !== "move" || validRef(e.windowOrigin)) &&
      (e.dependsOn === undefined || Array.isArray(e.dependsOn)))
  ) return;
  // The prefix protects the selected chat, not later corrections in the ledger.
  // If an earlier link no longer holds, don't hand over its downstream
  // opportunity in isolation as if the actor still had that option.
  const moves = new Set(prior?.entries
    .filter(e => e.kind === "move" && e.endedAt === undefined && originIntact(s, e))
    .map(e => e.id));
  const entries = r.entries.filter(e => {
    if (!originIntact(s, e) || e.dependsOn?.some(id => !moves.has(id))) return false;
    if (e.kind === "move") moves.add(e.id);
    return true;
  });
  return { ...r, entries };
}

// A delivery receipt concerns Brain only. Curator still gets the outstanding
// questions and original evidence, even after a successful authoring request.
export function forReview(r: Review) {
  if (r.deliveredAt !== undefined) return;
  const visible = r.entries.filter(e => e.kind !== "pursuit");
  const linked = new Set(visible.flatMap(e => e.dependsOn ?? []));
  const local = new Set(visible.map(e => e.id));
  const priorIds = [...linked].filter(id => !local.has(id));
  const items = visible.map(e => ({
    假设号: linked.has(e.id) ? e.id : undefined,
    承接假设不代表知情: e.dependsOn?.filter(id => local.has(id)),
    可能承接的旧行动: e.dependsOn?.some(id => !local.has(id)) ? e.dependsOn.filter(id => !local.has(id)) : undefined,
    人物: e.actor,
    [e.kind === "move" ? "行动假设" : e.kind === "belief" ? "认知假设" : "局面假设"]: e.development,
    可能影响: e.effect,
    知情前提: e.access,
    适用与失效条件: e.condition,
  }));
  if (!items.length) return;
  const text = [
    "【迟到的世界推演 · 仅供编剧复核】只看到了 F" + r.floor + "，下列全是未成立的假设。",
    "先核对此后实演、知情渠道和当前约束。冲突、过时或证据不足就舍弃。即使仍有可能，也只作备选，绝不能据此认定发生、授予权限、写进事实或透露幕后。",
    JSON.stringify(items),
  ].join("\n");
  return { floor: r.floor, text, retire: r.retire, priorIds };
}
