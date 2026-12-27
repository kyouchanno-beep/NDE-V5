import type { Session as LiveSession } from "../scripts/curator-live/attach";
import { recordAtlas } from "../scripts/world-atlas/entry";
import { mount } from "../scripts/atlas-ui/view";
import { projectPublicAtlas } from "../scripts/chronicle-54/safe-scroll";
import type { ScrollBook } from "../scripts/curator-scroll/source";
import type { ApiSettings, NdeV5State } from "./types";
import type { RuntimeHost } from "../nde-v5/orchestrator";

export interface Session extends Omit<LiveSession, "state"> {
  state: NdeV5State;
  host: LiveSession["host"] & Pick<RuntimeHost, "fetchImpl" | "generateRaw">;
  apiSettings: ApiSettings;
  readonly isDisposed: boolean;
  persistState(): void;
  emit(): void;
}

export type Invalidation = "chat_switch" | "history_mutated" | "reset" | "disabled" | "destroy";

// Only the current page can be inspected. No parent chat or stored text is loaded.
export type LiveReceipt = (floor: number, swipe: number) => NdeV5State["micro"]["settledPage"];

export interface AtlasHooks {
  load?(o: Session, receipt?: LiveReceipt): void;
  settled?(o: Session, floor: number): void;
  accepted?(o: Session, before: NdeV5State): void;
  invalidate?(o: Session, reason: Invalidation): void;
  show?(dialog: HTMLDialogElement, book: ScrollBook, check: () => boolean, o: Session): void;
}

export const localHooks: AtlasHooks = {
  load: o => recordAtlas(o),
  settled: (o, floor) => recordAtlas(o, floor),
  accepted: o => recordAtlas(o),
  show(dialog, book, check, o) {
    // Even an old, unfiltered index must pass the current public view.
    // Validate offsets before omitting ambiguous inline fields.
    const atlas = projectPublicAtlas(o, book, o.state.worldAtlas);
    if (!check()) return;
    mount(dialog, atlas, check);
  },
};

export { localHooks as hooks };
