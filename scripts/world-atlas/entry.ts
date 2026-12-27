import type { ScrollBook } from "../curator-scroll/source";
import { collectAtlas, projectAtlas, type AtlasIndex, type AtlasSession, type ParentOfPage } from "./data";
import { mountAtlas } from "./view";

type Session = AtlasSession & { state: { worldAtlas?: AtlasIndex } };

// The host owns the save. Only the active root gets a reconstructible index,
// not the macro/micro boards copied into every checkpoint or the Tick packet.
export function recordAtlas(o: Session, settledFloor?: number, parent?: ParentOfPage) {
  const next = collectAtlas(o, o.state.worldAtlas, settledFloor, parent);
  if (next) o.state.worldAtlas = next;
}

// Reuse the existing modal's theme, scroll position, visibility, selection,
// close and keyboard handling. All strings come from projectAtlas.
export function showAtlas(dialog: HTMLDialogElement, book: ScrollBook, check: () => boolean, o: Session) {
  const space = dialog.ownerDocument.createElement("div");
  space.style.cssText = "min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;padding:0 var(--pad) 20px";
  dialog.replaceChildren(dialog.querySelector("header")!, space);
  mountAtlas(space, projectAtlas(o, book, o.state.worldAtlas), check);
}
