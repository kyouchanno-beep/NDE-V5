import type { HarvestedContext, LedgerFactRecord, NdeV5State } from "../../nde-v5/types";
import { confirmed, type Period } from "./period";

// Extension of the trial's existing macro checkpoint. No second store of canonical chat.
export type Ripple = {
  kind: "move" | "belief" | "opening" | "pursuit";
  actor: string;
  basis: string;
  quote: string;
  development: string;
  effect: string;
  access: string;
  condition: string;
  authority: "npc" | "open";
  window?: { source: string; quote: string };
};
export type Entry = Ripple & {
  id: string;
  floor: number;
  endedAt?: number;
  // Curator can revisit the original evidence after recentFacts rotates.
  // This is assigned by the host, never read from a model-provided field.
  origin?: { floor: number; factId?: string };
};
export type Question = Pick<Ripple, "actor" | "development" | "condition" | "effect">;
export type World = {
  version: 1;
  binding: string;
  floor: number;
  prefix: string;
  entries: Entry[];
  period?: Period;
};
export type State = NdeV5State & { macro: { curatorWorld?: World } };
type Source = { factId?: string; text: string; enacted: boolean; current: boolean; floor: number; actors: string[] };
export type Material = ReturnType<typeof collect>;

// Only the opt-in run gets this division of work. The base writer must stay
// able to produce a complete scene without waiting for an independent result.
export const division =
  "【世界推演已开启】长程期待、人物主动性和这段经历怎样才值得玩，仍由你编排。现场与近处因果照常想透，即使没有推演也能独立成戏。跨阶段另有人追踪各方自己的事，别为等候结果拖戏或为预想的收场倒填场外历史。若已有变化，哪一件改变了眼下有人敢做、愿做或能做的事？选戏由你，和当下无关就不演。";

export const charter = [
  "你负责世界推演。把镜头拿掉，忘掉编剧想让谁碰面。沿着各人自己要办的事，从上期推演走到本期末。哪些事在这期间已经办了、改了办法或放下了？人在别处，也有可能独自办成。还在现场争取的结果留给现场。不要续写当前桥段、设计切口或替玩家挑故事。",
  "把不同阶段分开看，再对照。某个人做过的事，让谁原来的办法突然有用、失效或要付别的代价？抽掉早先那一环，今天的差别还成立吗？有人不必知道变化的来历也会受影响。谁能得到消息、会不会看错，与客观条件分开。能借势不等于已出手。",
  "有人还有自己的事未了，但促成它的条件还没变，可以只留给下期推演，写清此人要什么、眼下凭什么继续、什么改变会使他改主意。关系里一个人愿意主动到哪一步也可以有这样的来历。无需人人建档，不强求交集。",
  "世界书、原文、底牌和上期推演都是资料。尊重已发生的事实、设定和卡控，旧底牌里的设想不能证明后来已经办成。只推进在本期有时间和条件发生的新变化，不补造过往。先前的行动已经有人办过，不换人重办。没有新变化可以留空。",
  '只返回一个 JSON 对象。retire 填已不再制约现在的旧条目 id，未列出的自动延续。changes 只写新增变化，一件事不重复入账。没有变化可返回 {"retire":[],"changes":[]}。',
  "changes 每项写 kind、actor、basis、quote、development、effect、access、condition、authority。actor 用具体行动者或势力原名。basis 取证据表键，quote 逐字摘该条中有用的原句。development 交代人物处理此事的办法与缘由，effect 只写由此改变的行动条件，若有人据此又办成了事须独立有据，access 分开谁经何途径知道什么、谁还不知道，condition 说明有效前提和什么会使它改变。",
  "kind=move 仅限当前时点以前、NPC 权限内、确有行动时间与条件的自主新行动。authority=npc。不得代玩家行动或利用其未授权的资源，不处理卡控结算、重大生死、尚待玩家回应和不可逆的玩家抉择。用 enacted=true 且 actors 含该人名的 basis，旧依据也可，另附 window 对象，source 取 current=true 的证据表键，quote 逐字取本期已发生的时间流逝或行动条件改变的依据。人物不必在本期再次出场。其他一律 authority=open。kind=belief 仅是当事人判断，kind=opening 只交已经出现、别人现在可以利用的条件与尚未确定的可能。无法确认就留白。",
  "kind=pursuit 只给下期世界推演，authority=open，沿用同一组字段。basis 须是 enacted=true 且 actors 含当事人的原始依据。development 写他自己仍想办的事，effect 写谁的条件与此相干，condition 写下一次值得重新判断的条件。旧事仍成立就沿用，变化后撤旧留新。未决事项和迟到的线索都不能证明已行动。",
].join("\n");

export function collect(ctx: HarvestedContext, s: State, previous?: World, questions?: Question[]) {
  const evidence: Record<string, Source> = Object.create(null);
  const add = (
    id: string,
    text: string,
    floor: number,
    actors: string[] = [],
    enacted = false,
    current = false,
    factId?: string,
  ) => {
    if (text?.trim() && floor <= ctx.lastFloor) evidence[id] = { text, floor, actors, enacted, current, factId };
  };
  const m = s.macro;
  const recent = s.micro.recentFacts.filter((f) => f.floor <= ctx.lastFloor && !f.supersededById);
  // On first use the earlier record supplies causes, never a free window
  // to retroactively invent actions throughout the entire chat.
  const since = previous?.floor ?? m.lastBrainFloor;
  const active = (f: LedgerFactRecord) =>
    confirmed(f) && f.source === "sync" && f.floor > since;
  for (const [i, f] of recent.entries()) {
    add("F" + f.floor + "-" + i, f.fact, f.floor, f.involvedEntities, confirmed(f), active(f), f.id);
  }
  const cold = m.dormantFacts?.filter((f) => !f.supersededById && f.floor <= ctx.lastFloor) ?? [];
  for (const [i, f] of cold.entries()) {
    add("D" + i, f.fact, f.floor, f.involvedEntities, confirmed(f), active(f), f.id);
  }
  for (const t of ctx.recentTurns) {
    if (t.role === "assistant") {
      const linked = recent.filter((f) => active(f) && f.floor === t.floor && f.swipeId === t.swipeId);
      const actors = linked
        .flatMap((f) => f.involvedEntities ?? [])
        .filter((a) => t.proseExcerpt.includes(a));
      add(
        "T" + t.floor,
        t.proseExcerpt,
        t.floor,
        actors,
        !!actors.length && !t.wasTruncated,
        !!linked.length && !t.wasTruncated,
      );
    }
  }
  add("card", ctx.charCardBio, 0);
  add("lore", ctx.activeWorldbookLore, ctx.lastFloor);
  add("mvu", ctx.mvuSnapshot, ctx.lastFloor);
  const live = previous?.entries.filter(e => e.endedAt === undefined) ?? [];
  const facts = [...s.micro.recentFacts, ...(m.dormantFacts ?? [])];
  const pursuits = [];
  for (const old of live) {
    if (old.kind === "pursuit") {
      // Only the original quote can be evidence. A conjecture, however often
      // repeated, never turns into proof of the actor having carried it out.
      const ref = old.origin;
      if (!ref) continue;
      const overwritten = facts.some(f =>
        (ref.factId ? f.id === ref.factId : f.floor === ref.floor && f.fact.includes(old.quote)) &&
        (!confirmed(f) || !f.fact.includes(old.quote) || !f.involvedEntities?.includes(old.actor)));
      const basis = old.id + "-origin";
      if (overwritten) {
        pursuits.push({ id: old.id, 依据已被更正请撤下: true });
        continue;
      }
      add(basis, old.quote, ref.floor, [old.actor], true, false, ref.factId);
      pursuits.push({ ...old, basis });
    } else {
      add(old.id, old.development, old.floor, [old.actor], old.kind === "move");
    }
  }
  // Reference existing records instead of duplicating raw history. Participation
  // is distinct from knowledge. Keep plans and uncertain claims typed.
  const actors = new Map<string, string[]>();
  for (const [key, src] of Object.entries(evidence)) {
    if (key.startsWith("T")) continue;
    for (const actor of new Set(src.actors)) {
      if (!actor || actor === ctx.userName.trim()) continue;
      if (!actors.has(actor)) actors.set(actor, []);
      actors.get(actor)!.push(key);
    }
  }
  const payload = {
    本次截至: ctx.lastFloor,
    玩家: ctx.userName,
    上次推演: previous?.floor,
    本期行动窗口起点不含: since,
    上版编排截至: m.lastBrainFloor,
    时间参考: s.micro.inWorldTimeAnchor,
    跨期涉及者不代表知情: [...actors].map(([name, refs]) => ({
      名称: name,
      依据按时序: refs.sort((a, b) => evidence[a].floor - evidence[b].floor),
    })),
    尚在追踪仅供复核: pursuits,
    迟到线索未经核实: questions,
    证据表: evidence,
    近期账属性: recent.map((f, i) => ({
      basis: "F" + f.floor + "-" + i,
      类型: f.epistemicType,
      核实: f.certainty,
      知情: f.holders,
    })),
    旧账属性: cold.map((f, i) => ({
      basis: "D" + i,
      类型: f.epistemicType,
      核实: f.certainty,
      知情: f.holders,
    })),
    转折: m.coldMilestones,
    关系: m.relationNotes?.filter((r) => r.status === "active"),
    筹码: m.hardLedgers,
    时限与压力: m.clocks,
    上版底牌含设想: m.backstageVault,
    旧推演: live.filter(e => e.kind !== "pursuit"),
  };
  return {
    evidence,
    systemPrompt: charter,
    userPrompt: JSON.stringify(payload),
    binding: s.chatBindingKey,
    player: ctx.userName.trim(),
    floor: ctx.lastFloor,
    previous,
  };
}

function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
const validString = (x: unknown): x is string => typeof x === "string" && !!x.trim();
function shape(x: unknown): x is Ripple {
  return (
    object(x) &&
    (x.kind === "move" || x.kind === "belief" || x.kind === "opening" || x.kind === "pursuit") &&
    (x.kind === "move"
      ? x.authority === "npc" && object(x.window) && validString(x.window.source) && validString(x.window.quote)
      : x.authority === "open") &&
    [x.actor, x.basis, x.quote, x.development, x.effect, x.access, x.condition].every(validString)
  );
}

export function readWorld(s: State, floor: number, signature: (floor: number) => string): World | undefined {
  const w = s.macro.curatorWorld;
  if (
    w?.version !== 1 ||
    !s.chatBindingKey ||
    w.binding !== s.chatBindingKey ||
    !Number.isSafeInteger(w.floor) ||
    w.floor > floor ||
    w.floor < 0 ||
    !w.prefix ||
    !Array.isArray(w.entries) ||
    !w.entries.every(
      (e) =>
        shape(e) &&
        validString(e.id) &&
        (e.kind !== "pursuit" || (!!e.origin && Number.isSafeInteger(e.origin.floor) &&
          e.origin.floor >= 0 && e.origin.floor <= e.floor &&
          (e.origin.factId === undefined || validString(e.origin.factId)))) &&
        Number.isSafeInteger(e.floor) &&
        e.floor >= 0 &&
        e.floor <= w.floor &&
        (e.endedAt === undefined ||
          (Number.isSafeInteger(e.endedAt) && e.endedAt <= w.floor && e.endedAt >= e.floor)),
    ) ||
    w.prefix !== signature(w.floor)
  )
    return;
  return w;
}

// All or nothing. Model text never becomes a patch to the host's facts, actors or clocks.
export function accept(input: Material, raw: unknown, prefix: string): World | undefined {
  if (
    !prefix ||
    !input.binding ||
    !object(raw) ||
    !Array.isArray(raw.retire) ||
    !Array.isArray(raw.changes) ||
    Object.keys(raw).some((k) => k !== "changes" && k !== "retire")
  )
    return;
  const old = input.previous?.entries ?? [];
  if (input.previous && (input.previous.binding !== input.binding || input.floor <= input.previous.floor))
    return;
  const retire = new Set(raw.retire);
  if (
    retire.size !== raw.retire.length ||
    raw.retire.some((id) => !old.some((e) => e.id === id && e.endedAt === undefined))
  )
    return;
  const entries = old.map((e) => (retire.has(e.id) ? { ...e, endedAt: input.floor } : e));
  for (const [i, row] of raw.changes.entries()) {
    if (!shape(row)) return;
    const { actor, basis, quote, development, effect, access, condition, kind, authority } = row;
    const source = input.evidence[basis];
    if (
      !source ||
      !source.text.includes(quote) ||
      actor.trim() === input.player ||
      entries.some((e) => e.actor === actor && e.development === development)
    )
      return;
    if ((kind === "pursuit" || kind === "move") && (!source.enacted || !source.actors.includes(actor))) return;
    if (kind === "move") {
      const time = row.window;
      if (!time) return;
      const event = input.evidence[time.source];
      if (!event?.current || !event.text.includes(time.quote)) return;
    }
    entries.push({
      id: "W" + input.floor + "-" + i,
      floor: input.floor,
      kind,
      actor,
      basis,
      quote,
      ...(kind === "pursuit" ? { origin: { floor: source.floor, factId: source.factId } } : {}),
      ...(kind === "move" ? { window: { source: row.window!.source, quote: row.window!.quote } } : {}),
      development,
      effect,
      access,
      condition,
      authority,
    });
  }
  return { version: 1, binding: input.binding, floor: input.floor, prefix, entries };
}

// Only the actor's own move has happened. Never promote its projected
// effects, witnesses' beliefs or opportunities along with it. The full
// evidence remains on the world record, not in each new five-zone draft.
export function forBrain(w: World): string {
  const active = w.entries.filter((e) => e.endedAt === undefined && e.kind !== "pursuit");
  if (!active.length) return "";
  const group = (kind: Ripple["kind"]) =>
    active.filter((e) => e.kind === kind).map((e) => ({
      截至: e.floor,
      当事方: e.actor,
      内容: e.development,
      知情途径: e.access,
      影响与可能: e.effect,
      有效前提: e.condition,
    }));
  return [
    "【幕后世界推演 · 仅供编剧】截至 F" + w.floor + "。以此后实演、卡控和当前条件复核，已失效的放下。",
    "只有行动本身已经做过。影响是改变的条件，不能替下一个人确认结果。看法只属于持有人，可能性不作事实。别把这些材料当成所有人的知识或归档为公开事实。",
    JSON.stringify({
      幕后已采取的行动: group("move"),
      当事人的看法: group("belief"),
      尚未确定的可能: group("opening"),
    }),
    "让有来路的人凭自己的打算利用变化。只递现场接触得到的差别。值得亲自发现的留出机会，不必交代幕后，眼下无关也可以不演。",
  ].join("\n");
}
