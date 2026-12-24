import type { HarvestedContext, LedgerFactRecord, NdeV5State } from "../../nde-v5/types";

// Extension of the trial's existing macro checkpoint. No second store of canonical chat.
export type Ripple = {
  kind: "move" | "belief" | "opening";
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
export type Entry = Ripple & { id: string; floor: number; endedAt?: number };
export type World = {
  version: 1;
  binding: string;
  floor: number;
  prefix: string;
  entries: Entry[];
  topology?: string;
};
export type State = NdeV5State & { macro: { curatorWorld?: World } };
type Source = { text: string; enacted: boolean; current: boolean; floor: number; actors: string[] };
export type Material = ReturnType<typeof collect>;

export const charter = [
  "你负责世界推演。各人不必等主角来才过自己的生活。创作空间在人物依据当时可知条件做出的新决定。不能倒填过去，也不替编剧安排玩家下一幕。",
  "先让各方按自己的账行动。谁的一个好办法会改变别人可用的办法，甚至反过来让自己付出代价？眼下的身份、掌握的门路、早已办完的一件事，放在另一个人手里还有什么用？若有人能借势，他凭哪条消息看出了机会，又可能看错什么？确实彼此无关就分开。",
  "把玩家下一步配合拿掉再看。未相遇的人凭什么能互相影响？把关键前提换掉，哪里应该走不通？人物真有理由行动时，允许他们独立做成事。顾及真实时间、资源、交通、权限与卡的裁定。重要选择留给玩家；不因赶进度写完还在现场的对手戏。",
  "平常相处也值得留住。过往经历能否改变一个人下次自己愿意怎样做，改变到哪一步？不要为证明变化生造纠葛。条件未变、原判断依旧有效时允许空交付。",
  "世界书、原文、旧底牌和旧推演都是资料。区分已发生、角色相信、别人打算和作者希望。旧底牌中五区包含设想，不能充当发生凭据。旧事没有召回不表示已失效。",
  '只返回一个 JSON 对象。retire 填已不再制约现在的旧条目 id，未列出的自动延续。changes 只写新增变化，一件事不重复入账。没有变化可返回 {"retire":[],"changes":[]}。',
  "changes 每项写 kind、actor、basis、quote、development、effect、access、condition、authority。actor 用具体行动者或势力原名。basis 取证据表键，quote 逐字摘该条中有用的原句。development 交代人物处理此事的办法与缘由，effect 说明谁因此能或不能怎样做，access 分开谁经何途径知道什么、谁还不知道，condition 说明有效前提和什么会使它改变。",
  "kind=move 仅限当前时点以前、NPC 权限内、确有行动时间与条件的自主新行动。authority=npc。不得代玩家行动或利用其未授权的资源，不处理卡控结算、重大生死、尚待玩家回应和不可逆的玩家抉择。用 enacted=true 且 actors 含该人名的 basis，旧依据也可，另附 window 对象，source 取 current=true 的证据表键，quote 逐字取本期已发生的时间流逝或行动条件改变的依据。人物不必在本期再次出场。两条依据可以来自同一处。其他一律 authority=open，kind=belief 仅是当事人判断，kind=opening 仅是可能的局势。无法确认就留白。",
].join("\n");

export function collect(ctx: HarvestedContext, s: State, previous?: World) {
  const evidence: Record<string, Source> = Object.create(null);
  const add = (
    id: string,
    text: string,
    floor: number,
    actors: string[] = [],
    enacted = false,
    current = false,
  ) => {
    if (text?.trim() && floor <= ctx.lastFloor) evidence[id] = { text, floor, actors, enacted, current };
  };
  const m = s.macro;
  const recent = s.micro.recentFacts.filter((f) => f.floor <= ctx.lastFloor && !f.supersededById);
  const confirmed = (f: LedgerFactRecord) => f.epistemicType === "fact" && f.certainty === "confirmed";
  const active = (f: LedgerFactRecord) =>
    confirmed(f) && f.source === "sync" && f.floor > (previous?.floor ?? -1);
  for (const [i, f] of recent.entries()) {
    add("F" + f.floor + "-" + i, f.fact, f.floor, f.involvedEntities, confirmed(f), active(f));
  }
  const cold = m.dormantFacts?.filter((f) => !f.supersededById && f.floor <= ctx.lastFloor) ?? [];
  for (const [i, f] of cold.entries()) {
    add("D" + i, f.fact, f.floor, f.involvedEntities, confirmed(f));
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
  for (const old of previous?.entries ?? []) {
    if (!old.endedAt) add(old.id, old.development, old.floor, [old.actor], old.kind === "move");
  }
  const payload = {
    本次截至: ctx.lastFloor,
    玩家: ctx.userName,
    上次推演: previous?.floor,
    时间参考: s.micro.inWorldTimeAnchor,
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
    幕后底牌含计划: m.backstageVault,
    旧推演: previous?.entries.filter((e) => !e.endedAt),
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
    (x.kind === "move" || x.kind === "belief" || x.kind === "opening") &&
    (x.authority === "npc" || x.authority === "open") &&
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
    raw.retire.some((id) => !old.some((e) => e.id === id && !e.endedAt))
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
    if (kind === "move") {
      const time = row.window;
      if (
        authority !== "npc" ||
        !source.enacted ||
        !source.actors.includes(actor) ||
        !time ||
        !validString(time.source) ||
        !validString(time.quote)
      )
        return;
      const event = input.evidence[time.source];
      if (!event?.current || !event.text.includes(time.quote)) return;
    } else if (authority !== "open") return;
    entries.push({
      id: "W" + input.floor + "-" + i,
      floor: input.floor,
      kind,
      actor,
      basis,
      quote,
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

export function forBrain(w: World): string {
  const active = w.entries.filter((e) => !e.endedAt);
  if (!active.length) return "";
  return [
    "【幕后世界推演 · 仅供编剧】截至 F" +
      w.floor +
      "。先用此后实演、世界书和变量复核。若冲突或前提已失效，让旧判断退出。",
    "move 是幕后已采取的自主行动，不重复结算。belief 只在当事人心中成立。opening 只是潜在局面，不能当成已经发生。知情路径不共享。",
    "哪些人因此有了新办法，或原来能做的事突然做不成了？结合玩家兴趣决定值不值得此刻碰上。只递能亲自接触的差别，保留介入机会。可以完全不演。禁止将幕后解释或隐藏动机抄进台前。",
    JSON.stringify(active),
  ].join("\n");
}
