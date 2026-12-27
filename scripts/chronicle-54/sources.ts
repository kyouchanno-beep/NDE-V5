// Read through the same visibility checks as the local scroll. The request
// carries separate passages. Joined text and revision checks stay local.
import { hashFullString } from "../../curator/isolation";
import type { MacroBoard, MicroLedger } from "../../nde-v5/types";
import { openScroll } from "../curator-scroll/source";
import { collectAtlas, projectAtlas, type AtlasIndex, type AtlasSession } from "../world-atlas/data";
import { projectVisible, publicScroll } from "./safe-scroll";

export type ChronicleSession = AtlasSession & {
  state: {
    macro?: Pick<MacroBoard, "arcWave" | "volumeStartFloor">;
    micro: Pick<MicroLedger, "activeSwipeFloor" | "activeSwipeId" | "unverifiedSwipeFloor">;
  };
};

export type Page = { floor: number; names: string[]; text: string };
export type Interval = { fromFloor: number; floor: number; prefix: string; revisions: [number, string][] };
export type Sources = NonNullable<ReturnType<typeof collectSources>>;
export const digest = (value: unknown) => hashFullString(JSON.stringify(value));

export function collectSources(o: ChronicleSession, index?: AtlasIndex, throughFloor?: number) {
  const { chat } = o.host.getSTContext();
  const { chatBindingKey, chatSessionId, micro } = o.state;
  const { lastSyncedFloor, recentFacts, unverifiedSwipeFloor } = micro;
  const tail = chat.length - 1;
  if (!Number.isSafeInteger(lastSyncedFloor) || (throughFloor !== undefined &&
      (!Number.isSafeInteger(throughFloor) || throughFloor < 0 || throughFloor > tail))) return;
  const end = Math.min(lastSyncedFloor, throughFloor ?? tail);
  if (end < 0 || (unverifiedSwipeFloor ?? -1) >= end) return;
  const raw = openScroll(o, end);
  if (!raw) return;
  const book = publicScroll(raw, o);
  if (micro.activeSwipeFloor === end && micro.activeSwipeId !== undefined &&
      micro.activeSwipeId !== (chat[end].swipe_id ?? 0)) return;

  // Do not touch a later row, even to recover the name of an earlier speaker.
  const facts = recentFacts.filter(f => f && f.floor >= 0 && f.floor <= end);
  const bounded: AtlasSession = {
    host: o.host, apiSettings: o.apiSettings,
    resolveLiveChatIdentity: () => o.resolveLiveChatIdentity(),
    state: { chatBindingKey, chatSessionId, micro: { lastSyncedFloor: end, recentFacts: facts } },
  };
  const atlas = collectAtlas(bounded, index);
  if (!atlas) return;
  const scenes = projectVisible(projectAtlas(bounded, raw, atlas), book).scenes;
  const names = new Map(scenes.map(scene => [scene.floor, scene.names]));
  const pages = new Map<number, Page>();
  const prefixes = new Map<number, string>();
  const { customProseTags, customStripTags } = o.apiSettings;
  let prefix = digest([atlas.binding, customProseTags, customStripTags]);
  // book.pages omits hidden rows. A changed user turn or a Continue beyond
  // the short Sync signature still invalidates every dependent reading.
  for (const { floor, role, text } of book.pages) {
    const row = chat[floor];
    const terms = names.get(floor) ?? [];
    prefix = digest([prefix, floor, role, row.is_user, row.swipe_id ?? 0, hashFullString(row.mes ?? ""),
      hashFullString(text), terms]);
    if (role !== "assistant") continue;
    pages.set(floor, { floor, names: terms, text });
    prefixes.set(floor, prefix);
  }

  // A Brain correction can keep the Sync ID, terms and entire prose intact.
  // Fingerprint the addressed records, without passing their claims to the model.
  const grouped = new Map<number, string[]>();
  for (const f of facts) {
    if (f.source !== "sync" && f.source !== "catchup") continue;
    const row = grouped.get(f.floor) ?? [];
    row.push(digest([f.id, f.source, f.swipeId, f.branchSig, f.fact, f.epistemicType, f.certainty,
      f.involvedEntities, f.holders, f.evidence, f.supersededById]));
    grouped.set(f.floor, row);
  }
  const revisions = new Map([...grouped].map(([f, rows]) => [f, digest(rows.sort())]));
  // A reviewed Sync row may remain at the same floor under source "brain".
  // Count its position when deciding what has rotated away. Its contents
  // still supply neither a public anchor nor any text to the request.
  const oldest = recentFacts.reduce((min, f) => f && Number.isSafeInteger(f.floor) && f.floor >= 0
    ? Math.min(min, f.floor) : min, Infinity);
  const current = () => book.isCurrent() && chatSessionId === o.state.chatSessionId &&
    lastSyncedFloor === o.state.micro.lastSyncedFloor;
  return { binding: atlas.binding, pages, segments: book.segments, prefixes, revisions, oldest,
    current, end, tail, firstScene: scenes[0]?.floor };
}

export function matches(s: Sources, b: Interval) {
  if (!Number.isSafeInteger(b.fromFloor) || b.fromFloor < 0 || !Number.isSafeInteger(b.floor) ||
      b.floor < b.fromFloor || !b.prefix || s.prefixes.get(b.floor) !== b.prefix) return false;
  const old = new Map(b.revisions);
  for (const [f, hash] of s.revisions) {
    if (f >= b.fromFloor && f <= b.floor && old.get(f) !== hash) return false;
  }
  // Normal rotation out of the short ledger is not a correction.
  for (const f of old.keys()) {
    if (!s.revisions.has(f) && (!Number.isFinite(s.oldest) || f >= s.oldest)) return false;
  }
  return true;
}
