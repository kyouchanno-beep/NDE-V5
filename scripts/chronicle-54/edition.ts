import type { Sources } from "./sources";

export type Evidence = { floor: number; quote: string };
export type Span = { floor: number; start: number; length: number };
type Note<Q> = { text: string; sources: Q[] };
export type Change<Q = Evidence> = Note<Q> & { kind: "event" | "report" | "reply" | "revision" | "pending" };
export type Thread<Q = Evidence> = { id: number; title: string; names: string[]; changes: Change<Q>[] };
export type Link<Q = Evidence> = Note<Q> & { from: number; to: number };
export type Alias<Q = Evidence> = {
  thread: number; name: string; alias: string; op: "link" | "unlink"; sources: Q[];
};
export type ChronicleEdition<Q = Evidence> = {
  threads: Thread<Q>[]; links?: Link<Q>[]; aliases?: Alias<Q>[]; echo?: Note<Q>;
};
export type ChronicleReading = ChronicleEdition & { fromFloor: number; throughFloor: number };

export { instructions } from "./instructions";

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("公开整理缺少对应出处");
}
const label = (v: unknown): v is string => typeof v === "string" && !!v.trim();
const validId = (id: number) => Number.isSafeInteger(id) && id >= 0;
const cites = (t: Thread) => t.changes.flatMap(c => c.sources);
const same = (a: Evidence, b: Evidence) => a.floor === b.floor && a.quote === b.quote;
const pair = (a: Alias, b: Alias) => a.thread === b.thread && (
  (a.name === b.name && a.alias === b.alias) || (a.name === b.alias && a.alias === b.name)
);

// Copy only protocol fields, in both directions. A saved quote is a location,
// never a second copy of a message. The provider cannot add a source channel.
export function mapSources<A, B>(input: ChronicleEdition<A>, convert: (source: A) => B): ChronicleEdition<B> {
  const note = ({ text, sources }: Note<A>) => ({ text, sources: sources.map(convert) });
  const result: ChronicleEdition<B> = {
    threads: input.threads.map(({ id, title, names, changes }) => ({
      id, title, names: [...names], changes: changes.map(c => ({ kind: c.kind, ...note(c) })),
    })),
  };
  if (input.links?.length) result.links = input.links.map(l => ({ from: l.from, to: l.to, ...note(l) }));
  if (input.aliases?.length) result.aliases = input.aliases.map(({ thread, name, alias, op, sources }) =>
    ({ thread, name, alias, op, sources: sources.map(convert) }));
  if (input.echo) result.echo = note(input.echo);
  return result;
}

export function expand(s: Sources, edition: ChronicleEdition<Span>): ChronicleEdition {
  return mapSources(edition, ({ floor, start, length }) => {
    const page = s.pages.get(floor);
    check(page && validId(start) && validId(length) && length && start + length <= page.text.length);
    return { floor, quote: page.text.slice(start, start + length) };
  });
}

// This checks what was delivered and what each claim can point to. It cannot
// prove that a paraphrase is true, or that a character's account is reliable.
export function validate(
  s: Sources, from: number, end: number, old: ChronicleReading, output: unknown,
  origin: "reply" | "archive" = "archive",
) {
  const delta: ChronicleEdition = typeof output === "string" ? JSON.parse(output) : output;
  check(delta && Array.isArray(delta.threads) && (delta.links == null || Array.isArray(delta.links)) &&
    (delta.aliases == null || Array.isArray(delta.aliases)));
  const previous = [
    ...old.threads.flatMap(cites), ...(old.links ?? []).flatMap(l => l.sources),
    ...(old.aliases ?? []).flatMap(a => a.sources),
  ];
  const current = (q: Evidence) => q.floor >= from;
  function match(q: Evidence): Span | undefined {
    const { floor, quote } = q;
    check(validId(floor) && label(quote));
    if (floor > end || (!current(q) && !previous.some(p => same(p, q)))) return;
    const page = s.pages.get(floor);
    if (!page || !s.segments.get(floor)?.some(part => part.includes(quote))) return;
    const start = page.text.indexOf(quote);
    if (start < 0 || page.text.lastIndexOf(quote) !== start) return;
    return { floor, start, length: quote.length };
  }
  function locate(q: Evidence) {
    const span = match(q);
    check(span);
    return span;
  }
  function evidence(sources: Evidence[]) {
    check(Array.isArray(sources) && sources.some(current));
    return sources.map(locate);
  }
  function note(n: Note<Evidence>) {
    check(label(n.text));
    return evidence(n.sources);
  }
  function separate(spans: Span[]) {
    return spans.some(a => spans.some(b => a.floor !== b.floor || a.start + a.length <= b.start));
  }

  const ids = new Set<number>();
  const lines = new Map(old.threads.map(t => [t.id, t]));
  for (const t of delta.threads) {
    check(validId(t.id) && !ids.has(t.id) && label(t.title) && Array.isArray(t.names) &&
      Array.isArray(t.changes) && t.changes.length);
    ids.add(t.id);
    for (const c of t.changes) {
      const spans = note(c);
      check(c.kind === "event" || c.kind === "report" || c.kind === "reply" || c.kind === "pending" ||
        (c.kind === "revision" && separate(spans)));
    }
    const earlier = lines.get(t.id);
    const quotes = cites(t);
    if (earlier) check(cites(earlier).some(p => quotes.some(q => same(p, q))));
    for (const name of t.names) {
      check(label(name) && (earlier?.names.includes(name) || quotes.some(q => q.quote.includes(name))));
    }
    lines.set(t.id, t);
  }
  const onLine = (id: number) => [...old.threads, ...delta.threads].filter(t => t.id === id).flatMap(cites);
  for (const l of delta.links ?? []) {
    check(l.from !== l.to && lines.has(l.from) && lines.has(l.to));
    check(separate(note(l)));
    const left = onLine(l.from), right = onLine(l.to);
    check(l.sources.some(q => left.some(p => same(p, q)) &&
      l.sources.some(r => !same(r, q) && right.some(p => same(p, r)))));
  }
  const changed: Alias[] = [];
  for (const a of delta.aliases ?? []) {
    const { thread, name, alias, op, sources } = a;
    check(lines.has(thread) && label(name) && label(alias) && name !== alias && !changed.some(p => pair(a, p)));
    evidence(sources);
    const active = old.aliases?.some(p => pair(a, p));
    if (op === "unlink") {
      check(active && sources.some(q => current(q) && (q.quote.includes(name) || q.quote.includes(alias))));
    } else {
      const names = [...(old.threads.find(t => t.id === thread)?.names ?? []), ...lines.get(thread)!.names];
      check(op === "link" && !active && names.includes(name) && names.includes(alias));
      check(sources.some(q => {
        if (!current(q) || !onLine(thread).some(p => p.floor === q.floor && p.quote.includes(q.quote))) return false;
        const text = q.quote;
        if (!text.includes(name) || !text.includes(alias)) return false;
        return text.indexOf(name) + name.length <= text.lastIndexOf(alias) ||
          text.indexOf(alias) + alias.length <= text.lastIndexOf(name);
      }));
    }
    changed.push(a);
  }
  // All material that can reach the next edition, including links, must
  // stand together. Only a freshly proposed display-only echo may go quiet
  // on a citation mismatch. Do not repair a saved record on read.
  const { threads, links, aliases, echo } = delta;
  const stored = mapSources({ threads, links, aliases }, locate);
  if (echo != null) {
    check(threads.length && label(echo.text) && Array.isArray(echo.sources));
    const spans = echo.sources.map(match);
    if (spans.every((p): p is Span => !!p) && echo.sources.some(current) && separate(spans)) {
      stored.echo = { text: echo.text, sources: spans };
    } else check(origin === "reply");
  }
  return stored;
}

export function append(reading: ChronicleReading, delta: ChronicleEdition, floor: number) {
  for (const t of delta.threads) {
    const existing = reading.threads.find(x => x.id === t.id);
    if (!existing) reading.threads.push(t);
    else {
      existing.title = t.title;
      existing.names = [...new Set([...existing.names, ...t.names])];
      existing.changes.push(...t.changes);
    }
  }
  if (delta.links) (reading.links ??= []).push(...delta.links);
  for (const a of delta.aliases ?? []) {
    if (a.op === "link") (reading.aliases ??= []).push(a);
    else reading.aliases = reading.aliases?.filter(p => !pair(a, p));
  }
  reading.throughFloor = floor;
}
