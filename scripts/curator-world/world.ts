import type { HarvestedContext, LedgerFactRecord, NdeV5State } from "../../nde-v5/types";
import { confirmed, type Period } from "./period";
import type { Review } from "./retention";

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
  /** On the wire only. Existing move ids or one-based earlier positions. */
  via?: (number | string)[];
};
export type Entry = Ripple & {
  id: string;
  floor: number;
  endedAt?: number;
  // Curator can revisit the original evidence after recentFacts rotates.
  // This is assigned by the host, never read from a model-provided field.
  origin?: { floor: number; factId?: string; enacted?: boolean };
  windowOrigin?: { floor: number; factId?: string };
  // Only validated, earlier moves. Never give an actor knowledge by adjacency.
  dependsOn?: string[];
};
export type World = {
  version: 1;
  binding: string;
  floor: number;
  prefix: string;
  entries: Entry[];
  period?: Period;
};
export type State = NdeV5State & { macro: { curatorWorld?: World; curatorReview?: Review } };
type Source = { factId?: string; text: string; enacted: boolean; current: boolean; floor: number; actors: string[] };
export type Material = ReturnType<typeof collect>;

// Only the opt-in run gets this division of work. The base writer must stay
// able to produce a complete scene without waiting for an independent result.
export const division =
  "【世界推演已开启】跨阶段另有人追踪各方自己的事。你仍独立编排眼前的戏和长程期待，不等推演。分清事情发生、消息送达和玩家能赶到的时点。若消息落后，当事人会按自己知道的情况怎么办？让玩家接触得到的变化影响玩法，也允许他比别人先发现机会。没牵动这里的事留在远处。别为预想的收场倒填场外历史。";

export const charter = [
  "你负责世界推演。把镜头拿掉，忘掉编剧想让谁碰面。沿着各人自己要办的事，从上期推演走到本期末。哪些事在这期间已经办了、改了办法或放下了？人在别处，也有可能独自办成。还在现场争取的结果留给现场。不要续写当前桥段、设计切口或替玩家挑故事。",
  "从各方还想办的事出发。沿本期实演往前走，事情发生、消息传到、本人有空动手可能相隔很久。一个人的办法在哪儿用上了另一个人做过的事，或因此落空？若抽掉前因，对方照样会做，就别硬连。来得及且有理由，推到对方已经采取的应对，继续看它又改变了谁的余地。互不相干也成立。",
  "最后站在本期末回看。条件还在吗？把只解释过去的过程留在推演里，交出此刻仍有分量的差别，连同理解它必需的前因。若事情已过，仍可能有人据旧消息行动，或有人从此愿意为另一个人做以前不肯做的事。若只是照计划准备、没人因此多了或少了什么，原计划留在原处即可。",
  "人可以受影响却不知道缘故。若靠消息才会行动，交代消息怎样传到此人手里，他会当成什么；若只受实际条件影响，别顺带让他知情。关系也会这样变化，先前的理由消失以后，他还愿意为谁费哪份心？根据经历判断，不预设亲近、疏远或冲突。",
  "世界书、原文、底牌和上期推演都是资料。尊重已发生的事实、设定和卡控，旧底牌里的设想不能证明后来已经办成。只推进在本期有时间和条件发生的新变化，不补造过往。先前的行动已经有人办过，不换人重办。没有新变化可以留空。",
  '只返回一个 JSON 对象。retire 填已不再制约现在的旧条目 id，未列出的自动延续。changes 只写新增变化，一件事不重复入账。没有变化可返回 {"retire":[],"changes":[]}。',
  "changes 每项写 kind、actor、basis、quote、development、effect、access、condition、authority。actor 用具体行动者或势力原名。basis 取证据表键，quote 逐字摘该条中有用的原句。development 落到此人办到哪一步。effect 写到本期末谁的什么办法、代价或意愿因此不同，尚未用上的余地仍然敞开。access 分开谁经何途径知道什么、谁还不知道，condition 说明有效前提和什么会使它改变。",
  "若直接承接另一项幕后行动，另用 via 数组指向那项 move。上期仍有效的行动填其 W 开头的 id，本次前文行动填它在 changes 中的序号（从 1 起的整数）。每个行动者仍需自己的依据和行动窗口。只因实演而变或无此承接就省去 via。别引用看法、未决、待核材料或预想的后果。",
  "kind=move 仅限当前时点以前、NPC 权限内、确有行动时间与条件的自主新行动。authority=npc。不得代玩家行动或利用其未授权的资源，不处理卡控结算、重大生死、尚待玩家回应和不可逆的玩家抉择。用 enacted=true 且 actors 含该人名的 basis，旧依据也可，另附 window 对象，source 取 current=true 的证据表键，quote 逐字取本期已发生的时间流逝或行动条件改变的依据。人物不必在本期再次出场。其他一律 authority=open。kind=belief 仅是当事人判断，kind=opening 只交已经出现、别人现在可以利用的条件与尚未确定的可能。无法确认就留白。",
  "kind=pursuit 只给下期世界推演，authority=open，沿用同一组字段。basis 须是 enacted=true 且 actors 含当事人的原始依据。development 写他自己仍想办的事，effect 写谁的条件与此相干，condition 写下一次值得重新判断的条件。旧事仍成立就沿用，变化后撤旧留新。未决事项和迟到的线索都不能证明已行动。",
].join("\n");

// Rotating an old fact out is not a correction. A visible contradiction of
// the anchored record is. Prefix checks for edited prose live in runtime.
export function originIntact(s: State, entry: Omit<Entry, "authority">) {
  const facts = [...s.micro.recentFacts, ...(s.macro.dormantFacts ?? [])];
  const intact = (ref: Entry["origin"], quote: string, actor?: string) =>
    !ref || !facts.some(f =>
      (ref.factId ? f.id === ref.factId : f.floor === ref.floor && f.fact.includes(quote)) &&
      (!confirmed(f) || f.floor !== ref.floor || !f.fact.includes(quote) ||
        (actor && !f.involvedEntities?.includes(actor))));
  return intact(entry.origin, entry.quote, entry.kind === "move" || entry.kind === "pursuit" ? entry.actor : undefined) &&
    (!entry.window || intact(entry.windowOrigin, entry.window.quote));
}

export function collect(ctx: HarvestedContext, s: State, previous?: World, review?: Review) {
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
  const since = review?.floor ?? previous?.floor ?? m.lastBrainFloor;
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
  const pursuits = [];
  for (const old of live) {
    if (old.kind === "pursuit") {
      // Only the original quote can be evidence. A conjecture, however often
      // repeated, never turns into proof of the actor having carried it out.
      const ref = old.origin;
      if (!ref) continue;
      const basis = old.id + "-origin";
      if (!originIntact(s, old)) {
        pursuits.push({ id: old.id, 依据已被更正请撤下: true });
        continue;
      }
      add(basis, old.quote, ref.floor, [old.actor], true, false, ref.factId);
      pursuits.push({ ...old, basis });
    } else {
      add(old.id, old.development, old.floor, [old.actor], old.kind === "move");
    }
  }
  // Give the next survey the original *evidence*, not the authority of a
  // delayed result. Its old window cannot authorize a new move.
  const revisit = review?.entries.filter(e => originIntact(s, e)).map(e => {
    const ref = e.origin;
    const basis = ref?.enacted && (e.kind === "pursuit" || e.kind === "move") ? e.id + "-origin" : undefined;
    if (basis && ref) add(basis, e.quote, ref.floor, [e.actor], true, false, ref.factId);
    return {
      待核编号: e.id, 原提议承接: e.dependsOn, 原始依据: basis,
      原提议: e.kind, 人物: e.actor, 待核: e.development,
      可能的影响: e.effect, 知情前提: e.access, 重估条件: e.condition,
    };
  });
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
    // An index into the existing evidence. Floors order the reported events,
    // never establish how much in-world time an actor had or what they knew.
    本期实演按楼序: Object.entries(evidence)
      .filter(([, src]) => src.current)
      .sort(([, a], [, b]) => a.floor - b.floor)
      .map(([id]) => id),
    跨期涉及者不代表知情: [...actors].map(([name, refs]) => ({
      名称: name,
      依据按时序: refs.sort((a, b) => evidence[a].floor - evidence[b].floor),
    })),
    尚在追踪仅供复核: pursuits,
    迟到线索未经核实: review && {
      当时截至: review.floor, 上次建议撤下尚未执行: review.retire, 线索: revisit,
    },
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
    systemPrompt: review ? charter + "\n迟到线索和撤下建议都没生效。待核编号只帮助看懂原先的推测，不能填进 via 或 retire。用原始依据和后续实演重新判断，决定本期仍应撤下什么。要继续跟进的事请在本次重新提出。旧猜想和旧窗口不能给新行动作证，没有新依据就别补写当时发生过什么。" : charter,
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
export function shape(x: unknown): x is Ripple {
  return (
    object(x) &&
    (x.kind === "move" || x.kind === "belief" || x.kind === "opening" || x.kind === "pursuit") &&
    (x.kind === "move"
      ? x.authority === "npc" && object(x.window) && validString(x.window.source) && validString(x.window.quote)
      : x.authority === "open") &&
    [x.actor, x.basis, x.quote, x.development, x.effect, x.access, x.condition].every(validString)
  );
}

// A changed opportunity is not a second action. Bind links only to moves
// with their own basis and window, never to prose, guesses or future rows.
function antecedents(via: unknown, old: Entry[], accepted: Entry[]) {
  if (via === undefined) return [];
  if (!Array.isArray(via)) return;
  const ids = new Set<string>();
  for (const key of via) {
    const source = typeof key === "string"
      ? old.find(e => e.id === key && e.endedAt === undefined)
      : Number.isSafeInteger(key) && key > 0 ? accepted[old.length + key - 1] : undefined;
    if (source?.kind !== "move" || ids.has(source.id)) return;
    ids.add(source.id);
  }
  return [...ids];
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
      (e, index) =>
        shape(e) &&
        validString(e.id) &&
        (e.dependsOn === undefined || (Array.isArray(e.dependsOn) && e.dependsOn.every(id =>
          w.entries.some((cause, i) => i < index && cause.id === id && cause.kind === "move" &&
            cause.floor <= e.floor && (cause.endedAt === undefined || cause.endedAt >= e.floor))))) &&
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
  // An explicit correction invalidates the downstream premise too. Keep
  // ordinary retirement distinct: a finished action still has a history.
  const invalid = new Set<string>();
  for (const e of w.entries) {
    if (!originIntact(s, e) || e.dependsOn?.some(id => invalid.has(id))) invalid.add(e.id);
  }
  return invalid.size ? { ...w, entries: w.entries.filter(e => !invalid.has(e.id)) } : w;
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
    const dependsOn = antecedents(row.via, old, entries);
    if (!dependsOn) return;
    let windowOrigin: Entry["windowOrigin"];
    if (kind === "move") {
      const time = row.window;
      if (!time) return;
      const event = input.evidence[time.source];
      if (!event?.current || !event.text.includes(time.quote)) return;
      windowOrigin = { floor: event.floor, factId: event.factId };
    }
    // A direct citation of a past move also makes that move a prerequisite.
    if (old.some(e => e.id === basis && e.kind === "move") && !dependsOn.includes(basis)) dependsOn.push(basis);
    entries.push({
      id: "W" + input.floor + "-" + i,
      floor: input.floor,
      kind,
      actor,
      basis,
      quote,
      origin: { floor: source.floor, factId: source.factId, enacted: source.enacted },
      ...(dependsOn.length ? { dependsOn } : {}),
      ...(kind === "move" ? { window: { source: row.window!.source, quote: row.window!.quote }, windowOrigin } : {}),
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
export function forBrain(w: World, referred: string[] = []): string {
  const active = w.entries.filter((e) => e.endedAt === undefined && e.kind !== "pursuit");
  if (!active.length) return "";
  const linked = new Set([...referred, ...active.flatMap(e => e.dependsOn ?? [])]);
  const visible = new Set(active.map(e => e.id));
  const group = (kind: Ripple["kind"]) =>
    active.filter((e) => e.kind === kind).map((e) => ({
      行动号: linked.has(e.id) ? e.id : undefined,
      承接行动不代表知情: e.dependsOn?.filter(id => visible.has(id)),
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
    "先看末端。哪件事让眼前这个人终于能换个做法，或仍会按旧打算碰壁？只演有来路的差别，来龙去脉留给有机会接触的人。眼下无关就不演。",
  ].join("\n");
}
