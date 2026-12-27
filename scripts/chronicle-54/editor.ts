// No transport, scheduling, storage, engine mutation or implicit permission.
// The host owns consent and supplies the live archive on each call.
import type { ArcWave, MacroBoard, MicroLedger, NdeV5State } from "../../nde-v5/types";
import { periodAt, type Period, type Survey } from "../curator-world/period";
import type { AtlasIndex } from "../world-atlas/data";
import { append, expand, instructions, validate, type ChronicleEdition, type ChronicleReading, type Span } from "./edition";
import { collectSources, digest, matches, type ChronicleSession, type Interval, type Sources } from "./sources";

export type { ChronicleSession } from "./sources";
export type { Alias, Change, ChronicleEdition, ChronicleReading, Evidence, Link, Thread } from "./edition";
export { projectPublicAtlas, publicScroll } from "./safe-scroll";

export type ChronicleTicket = {
  fromFloor: number; throughFloor: number;
  messages: [{ role: "system"; content: string }, { role: "user"; content: string }];
};
type Attempt = Interval & { period?: Period };
type Batch = Attempt & { edition: ChronicleEdition<Span>; seal: string };
export type ChronicleHistory = { version: 1; binding: string; batches: Batch[] };
type Pending = { ticket: ChronicleTicket; attempt: Attempt; request: string; base: string; prior: string };
type Control = { binding: string; pending?: Pending; automatic?: Attempt };
const controls = new WeakMap<ChronicleSession, Control>();

// Invalidate the first changed batch and all its dependants. Even an
// unquoted later correction might have influenced an editor's interpretation.
function restore(s: Sources, history?: ChronicleHistory) {
  const batches: Batch[] = [];
  const reading: ChronicleReading = { threads: [], fromFloor: 0, throughFloor: -1 };
  let prior = s.binding;
  if (history?.version === 1 && history.binding === s.binding && Array.isArray(history.batches)) {
    for (const batch of history.batches) {
      try {
        const { seal, ...body } = batch;
        if ((batches.length && batch.fromFloor !== reading.throughFloor + 1) ||
            !matches(s, batch) || seal !== digest([prior, body])) break;
        const delta = expand(s, batch.edition);
        validate(s, batch.fromFloor, batch.floor, reading, delta, "archive");
        if (!batches.length) reading.fromFloor = batch.fromFloor;
        append(reading, delta, batch.floor);
        batches.push(batch);
        prior = seal;
        if (batch.floor === s.tail && delta.echo) reading.echo = delta.echo;
      } catch { break; }
    }
  }
  return { batches, reading, prior };
}

/** An optional inclusive display limit is the last visible ST floor. */
export function readChronicle(
  o: ChronicleSession, index?: AtlasIndex, history?: ChronicleHistory, throughFloor?: number,
): ChronicleReading | undefined {
  try {
    if (!history) return;
    const s = collectSources(o, index, throughFloor);
    if (!s) return;
    const { reading, batches } = restore(s, history);
    if (batches.length && s.current()) return reading;
  } catch { return; }
}

/** Optional on settlement/rollback. Undefined means no safe write. An empty
 * archive means that even the first batch should be dropped. */
export function pruneChronicle(
  o: ChronicleSession, index: AtlasIndex | undefined, history: ChronicleHistory,
): ChronicleHistory | undefined {
  try {
    const s = collectSources(o, index);
    if (!s || s.binding !== history.binding) return;
    const { batches } = restore(s, history);
    if (s.current()) return { version: 1, binding: s.binding, batches };
  } catch { return; }
}

export type ChronicleCommit = Pick<MacroBoard, "lastBrainFloor" | "volumeStartFloor"> & {
  arcWave: Pick<ArcWave, "volumeNumber" | "tidalPhase">;
};
export type ChronicleBefore = Pick<NdeV5State, "chatBindingKey" | "chatSessionId"> & {
  macro: ChronicleCommit & Pick<MacroBoard, "initialized" | "dormantFacts">;
  micro: Pick<MicroLedger, "recentFacts" | "pendingTopologyChange" | "staleOnstageDirection" | "topologyDriftFloor">;
};
type Transition = { before: ChronicleBefore; committed: ChronicleCommit };

// The historical periodAt declares the entire V5 state. This path passes
// neither private simulation nor review. Keep only the actual fields it
// reads, so a different D0 code in V5.4 is immaterial to the reader.
const periodFor = periodAt as (
  source: ChronicleBefore, committed: ChronicleCommit, floor: number, previous?: undefined, attempted?: Survey,
) => Period | undefined;

function prepare(o: ChronicleSession, index?: AtlasIndex, history?: ChronicleHistory, auto?: Transition) {
  const floor = o.state.micro.lastSyncedFloor;
  if (auto && (auto.before.chatBindingKey !== o.state.chatBindingKey ||
      auto.before.chatSessionId !== o.state.chatSessionId || auto.committed.lastBrainFloor !== floor ||
      !periodFor(auto.before, auto.committed, floor))) return;
  const s = collectSources(o, index);
  const prefix = s?.prefixes.get(floor);
  if (!s || !prefix || floor !== s.tail) return;
  const previous = controls.get(o);
  const c: Control = previous?.binding === s.binding ? previous : { binding: s.binding };
  if (c.pending && matches(s, c.pending.attempt)) return;
  if (c.automatic && !matches(s, c.automatic)) delete c.automatic;
  const { batches, reading, prior } = restore(s, history);
  if (reading.throughFloor >= floor) return;

  const attempted = c.automatic;
  const lastAuto = [...batches].reverse().find(b => b.period);
  const last = attempted && attempted.floor > (lastAuto?.floor ?? -1) ? attempted : lastAuto;
  let period: Period | undefined;
  if (auto) {
    if (last && last.floor >= floor) return;
    const mark = last?.period && { ...last.period, floor: last.floor };
    period = periodFor(auto.before, auto.committed, floor, undefined, mark);
    if (!period) return;
  }
  // If a request failed, keep the unreviewed interval even across a volume
  // boundary. A reader-triggered retry never erases the automatic attempt.
  const macro = auto?.before.macro ?? o.state.macro;
  const start = macro?.volumeStartFloor ?? -1;
  const origin = start >= 0 ? start : macro?.arcWave.volumeNumber === 1 ? 0 : s.firstScene;
  const fromFloor = batches.length ? reading.throughFloor + 1 : attempted?.fromFloor ?? origin;
  if (fromFloor === undefined || !Number.isSafeInteger(fromFloor) || fromFloor < 0 || fromFloor > floor) return;
  // Preserve the same boundaries locate() enforces. The joined text is
  // only a local address space for stored offsets, never a quoted passage.
  const pages = [...s.pages.values()].filter(p => p.floor >= fromFloor)
    .map(({ floor, names }) => ({ floor, names, passages: s.segments.get(floor)! }));
  if (!pages.length || (auto && !pages.some(p => p.names.length))) return;
  const ticket: ChronicleTicket = {
    fromFloor, throughFloor: floor,
    messages: [
      { role: "system", content: instructions },
      { role: "user", content: JSON.stringify({ fromFloor, throughFloor: floor, previous: reading, pages }) },
    ],
  };
  if (!s.current()) return;
  const attempt: Attempt = {
    fromFloor, floor, prefix, revisions: [...s.revisions].filter(([f]) => f >= fromFloor),
    ...(period && { period }),
  };
  c.pending = { ticket, attempt, request: digest(ticket), base: digest(history ?? null), prior };
  if (auto) c.automatic = attempt;
  controls.set(o, c);
  return ticket;
}

/** Call only across an accepted Brain transition, after Sync. */
export function prepareChronicle(
  o: ChronicleSession, index: AtlasIndex | undefined, before: ChronicleBefore, committed: ChronicleCommit,
  history?: ChronicleHistory,
): ChronicleTicket | undefined {
  try { return prepare(o, index, history, { before, committed }); } catch { return; }
}

/** An explicit request to review, never a side effect of opening the atlas. */
export function prepareManualChronicle(
  o: ChronicleSession, index?: AtlasIndex, history?: ChronicleHistory,
): ChronicleTicket | undefined {
  try { return prepare(o, index, history); } catch { return; }
}

export function cancelChronicle(o: ChronicleSession, ticket: ChronicleTicket) {
  const c = controls.get(o);
  if (c && c.pending?.ticket === ticket) delete c.pending;
}

function resolve(o: ChronicleSession, index: AtlasIndex | undefined, ticket: ChronicleTicket, history?: ChronicleHistory) {
  const c = controls.get(o);
  const p = c?.pending;
  if (!c || !p || p.ticket !== ticket || digest(ticket) !== p.request || digest(history ?? null) !== p.base) return;
  const s = collectSources(o, index);
  if (!s || c.binding !== s.binding || !matches(s, p.attempt)) return;
  const { batches, reading, prior } = restore(s, history);
  if (prior !== p.prior || reading.throughFloor >= p.attempt.floor ||
      (batches.length && reading.throughFloor + 1 !== p.attempt.fromFloor)) return;
  return { s, batches, reading, prior, attempt: p.attempt };
}

export function isChronicleCurrent(
  o: ChronicleSession, index: AtlasIndex | undefined, ticket: ChronicleTicket, history?: ChronicleHistory,
) {
  try {
    const live = resolve(o, index, ticket, history);
    return !!live && live.s.tail === ticket.throughFloor && live.s.current();
  } catch { return false; }
}

/** A later append may keep this as dated history. Only the host can persist
 * the returned replacement archive, and only while still authorized. */
export function acceptChronicle(
  o: ChronicleSession, index: AtlasIndex | undefined, ticket: ChronicleTicket, output: unknown,
  history?: ChronicleHistory,
): ChronicleHistory | undefined {
  try {
    const live = resolve(o, index, ticket, history);
    if (!live) return;
    const { s, batches, reading, prior, attempt } = live;
    const edition = validate(s, attempt.fromFloor, attempt.floor, reading, output, "reply");
    const body = { ...attempt, edition };
    const batch = { ...body, seal: digest([prior, body]) };
    if (s.current()) return { version: 1, binding: s.binding, batches: [...batches, batch] };
  } catch { return; }
  finally { cancelChronicle(o, ticket); }
}
