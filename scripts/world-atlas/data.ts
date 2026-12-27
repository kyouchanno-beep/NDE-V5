import { hashFullString } from "../../curator/isolation";
import { computeBranchSig } from "../../nde-v5/ledger";
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import type { LedgerFactRecord } from "../../nde-v5/types";
import { isHiddenRow } from "../curator-live/visibility";
import { openScroll, type ScrollBook, type ScrollSession } from "../curator-scroll/source";

export type AtlasSession = ScrollSession & {
  state: {
    chatSessionId: string;
    micro: { lastSyncedFloor: number; recentFacts: LedgerFactRecord[] };
  };
};

// A name is an index term, not an identity. A scene quotes observed prose,
// including any co-acting. An adjacent use of the same term is not a sequel.
export type AtlasScene = { floor: number; names: string[]; quotes: string[] };
export type Atlas = { names: string[]; scenes: AtlasScene[] };

type Anchor = {
  floor: number;
  swipe: number;
  ref: string;
  revision: string;
  page: string;
  spans: [number, number][];
  /** Only when the original Sync belonged to the direct parent. */
  inputs?: string;
};

// Only fingerprints and offsets go into the save. No prose, fact labels,
// relationship, dialogue speaker or promise is reconstructed from the cache.
export type AtlasIndex = { version: 1; binding: string; anchors: Anchor[] };

function binding(o: AtlasSession): string | undefined {
  const id = o.resolveLiveChatIdentity();
  const { chatBindingKey: key, chatSessionId: session } = o.state;
  if (key && session && id.isReliable && !id.groupId && key === id.bindingKey)
    return hashFullString(JSON.stringify([key, session]));
}

function valid(a: Anchor) {
  return a && Number.isSafeInteger(a.floor) && a.floor >= 0 && Number.isSafeInteger(a.swipe) && a.swipe >= 0 &&
    typeof a.ref === "string" && typeof a.revision === "string" && typeof a.page === "string" && Array.isArray(a.spans) &&
    a.spans.every(p => Array.isArray(p) && p.length === 2 &&
      Number.isSafeInteger(p[0]) && p[0] >= 0 && Number.isSafeInteger(p[1]) && p[1] > p[0]);
}

// A copied position depends on the *same* visible question even after the
// corresponding checkpoint rotates away. pageReceipt also includes preceding
// player messages. Reject hidden or inconsistent selections before asking
// for the receipt, then recheck this stamp on every read, including export.
function selectedInputs(chat: ReturnType<AtlasSession["host"]["getSTContext"]>["chat"], floor: number) {
  const inputs = [];
  for (let i = floor; i >= 0; --i) {
    const row = chat[i];
    if (isHiddenRow(row)) return;
    if (i < floor && !row.is_user) break;
    const { swipes, swipe_id: id = 0, mes } = row;
    if (typeof mes !== "string" || !Number.isSafeInteger(id) || id < 0 ||
        (swipes !== undefined && !Array.isArray(swipes)) ||
        (swipes?.length ? (swipes.length > 1 && row.swipe_id === undefined) || swipes[id] !== mes : id !== 0)) return;
    if (i < floor) inputs.push([i, id, mes]);
  }
  return hashFullString(JSON.stringify(inputs));
}

// Optional only at load. A verified copy of a settled page may still bear
// the direct parent's signature. It never grants access to that chat.
export type ParentOfPage = (fact: LedgerFactRecord) => string | undefined;

function index(o: AtlasSession, previous?: AtlasIndex, book?: ScrollBook, settledFloor?: number,
               parent?: ParentOfPage): AtlasIndex | undefined {
  const key = binding(o);
  const { recentFacts, lastSyncedFloor } = o.state.micro;
  if (!key || !Number.isSafeInteger(lastSyncedFloor) || !Array.isArray(recentFacts)) return;
  const { chat } = o.host.getSTContext();
  if (!Array.isArray(chat)) return;
  const end = Math.min(lastSyncedFloor, chat.length - 1, book?.throughFloor ?? Infinity);
  const old = previous?.version === 1 && previous.binding === key && Array.isArray(previous.anchors)
    ? previous.anchors.filter(a => valid(a) && a.floor <= end &&
      (a.inputs === undefined || a.inputs === selectedInputs(chat, a.floor))) : [];
  const byRef = new Map(old.map(a => [a.ref, a]));
  const available = (floor: number, swipe: number) => {
    const row = chat[floor];
    return !isHiddenRow(row) && !row.is_user && (row.swipe_id ?? 0) === swipe;
  };

  // Rebuild only addressed floors. A late catch-up for an old floor does not
  // make the rolling ledger authoritative for all the intervening history.
  const touched = new Set<number>();
  if (settledFloor === lastSyncedFloor) touched.add(settledFloor);
  const refs = new Set<string>();
  const anchors: Anchor[] = [];
  const pages = new Map(book?.pages.map(p => [p.floor, p]));
  for (const f of recentFacts) {
    if (!f || !Number.isSafeInteger(f.floor) || f.floor < 0) continue;
    touched.add(f.floor);
    if (!f.id || typeof f.id !== "string") continue;
    const ref = hashFullString(f.id);
    refs.add(ref);
    if (f.floor > end || f.supersededById || (f.source !== "sync" && f.source !== "catchup") ||
        f.epistemicType !== "fact" || f.certainty !== "confirmed" || !f.branchSig ||
        !Array.isArray(f.involvedEntities) || !f.involvedEntities.length ||
        f.swipeId === undefined || !available(f.floor, f.swipeId)) continue;
    const { floor, swipeId: swipe } = f;
    const revision = hashFullString(JSON.stringify([f.branchSig, f.involvedEntities]));
    const prior = byRef.get(ref);
    // Continue can keep the same ID, names and short prose signature. Only
    // an accepted Sync may recapture that floor after a change at the tail.
    if (prior && settledFloor !== floor && prior.floor === floor && prior.swipe === swipe && prior.revision === revision) {
      anchors.push(prior);
      continue;
    }
    // Run the reader's normal double extraction only on a new or corrected
    // selected row. Preserve the original floor in every branch/signature check.
    const page = book ? pages.get(floor) : openScroll({
      state: o.state, apiSettings: o.apiSettings,
      resolveLiveChatIdentity: () => o.resolveLiveChatIdentity(),
      host: { getSTContext: () => ({ chat: [o.host.getSTContext().chat[floor]] }) },
    })?.pages[0];
    if (page?.role !== "assistant" || !page.text) continue;
    const proseAnchor = normalizeProseForTimelineGuard(page.text);
    if (!proseAnchor) continue;
    const matches = (chatBindingKey: string) =>
      f.branchSig === computeBranchSig({ chatBindingKey, floor, swipeId: swipe, proseAnchor });
    let inputs: string | undefined;
    if (!matches(o.state.chatBindingKey)) {
      if (!parent || !(inputs = selectedInputs(chat, floor))) continue;
      const origin = parent(f);
      if (!origin || !matches(origin)) continue;
    }
    const spans: Anchor["spans"] = [];
    for (const term of new Set(f.involvedEntities)) {
      if (typeof term !== "string" || !term.trim()) continue;
      const start = page.text.indexOf(term);
      if (start >= 0) spans.push([start, start + term.length]);
    }
    if (spans.length) anchors.push({ floor, swipe, ref, revision, page: hashFullString(page.text), spans, ...(inputs && { inputs }) });
  }
  const retained = old.filter(a => a.floor <= end && !touched.has(a.floor) &&
    !refs.has(a.ref) && available(a.floor, a.swipe));
  if (key === binding(o)) return {
    version: 1, binding: key,
    anchors: retained.concat(anchors).map(({ floor, swipe, ref, revision, page, spans, inputs }) =>
      ({ floor, swipe, ref, revision, page, ...(inputs && { inputs }), spans: spans.map(([start, end]) => [start, end]) })),
  };
}

/** Pure return value for the same commit as the settlement. Never read the
 * macro board or mutate the state, and never block the host on a bad row. */
export function collectAtlas(o: AtlasSession, previous?: AtlasIndex, settledFloor?: number, parent?: ParentOfPage): AtlasIndex | undefined {
  try {
    return index(o, previous, undefined, settledFloor, parent);
  } catch {
    return undefined;
  }
}

/** All displayed strings are re-read from the bound, currently visible book.
 * A prefix is usable without future rows. No later aliases are searched back. */
export function projectAtlas(o: AtlasSession, book: ScrollBook, previous?: AtlasIndex): Atlas {
  const blank: Atlas = { names: [], scenes: [] };
  try {
    if (!book.isCurrent()) return blank;
    const data = index(o, previous, book);
    if (!data) return blank;
    const sources = new Map<number, Anchor[]>();
    for (const a of data.anchors) {
      const group = sources.get(a.floor) ?? [];
      group.push(a);
      sources.set(a.floor, group);
    }
    const scenes: AtlasScene[] = [];
    const latest = new Set<string>();
    for (const page of book.pages) {
      const { floor, text, role } = page;
      const group = sources.get(floor);
      if (!group || role !== "assistant" || !text) continue;
      const stamp = hashFullString(text);
      const terms = new Set<string>();
      for (const a of group) {
        if (a.page !== stamp) continue;
        for (const [start, end] of a.spans) if (end <= text.length) terms.add(text.slice(start, end));
      }
      const names = [...terms].filter(name => name.trim() && !name.includes("\n"));
      if (!names.length) continue;
      const quotes = text.split("\n").filter(line => names.some(name => line.includes(name)));
      for (const name of [...names].reverse()) {
        latest.delete(name);
        latest.add(name);
      }
      scenes.push({ floor, names, quotes });
    }
    return book.isCurrent() && data.binding === binding(o)
      ? { names: [...latest].reverse(), scenes } : blank;
  } catch {
    return blank;
  }
}
