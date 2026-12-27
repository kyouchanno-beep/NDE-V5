import { extractCleanTurnProse } from "../../curator/isolation";
import type { ScrollBook, ScrollPage, ScrollSession } from "../curator-scroll/source";
import { isHiddenRow } from "../curator-live/visibility";
import { projectAtlas, type Atlas, type AtlasIndex, type AtlasSession } from "../world-atlas/data";

// An extension can render a pipe-delimited record as dialogue, a button
// opening private thoughts, or something else entirely. No field, including
// the "speaker", is public by position. Keep independent, unmodified lines.
// Track nested / multiline records even when the separator is on a later line.
const closes = new Map([["[", "]"], ["［", "］"], ["【", "】"], ["(", ")"], ["（", "）"], ["{", "}"]]);
const ends = new Set(closes.values());

const hasFields = (text: string) => text.includes("|") || text.includes("｜");

function passages(text: string, raw?: string): string[] {
  // A <game> inside a record can remove the outer delimiters during prose
  // extraction. Require each surviving line to exist outside the raw record
  // too. Never expose or substitute a line from raw input.
  const outside = raw && raw !== text && hasFields(raw) ? passages(raw) : undefined;
  if (!outside && !hasFields(text)) return [text];
  // An identical sentence under <think> or another private wrapper cannot
  // be used to vouch for a hidden field. The second pass is a veto only.
  const rechecked = outside && extractCleanTurnProse(outside.join("\n\n"), "assistant").prose;
  const lines = text.split("\n");
  const omitted = new Set<number>();
  const stack: string[] = [];
  let start = 0, divided = false;
  function omit(end: number) {
    for (let i = start; i <= end; i++) omitted.add(i);
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (outside && line && (!rechecked?.includes(line) || !outside.some(part => part.includes(line)))) omitted.add(i);
    let escaped = false;
    for (const c of lines[i]) {
      if (c === "|" || c === "｜") {
        if (stack.length) divided = true;
        else omitted.add(i);
      } else if (closes.has(c)) {
        if (!stack.length) start = i;
        stack.push(closes.get(c)!);
      } else if (!escaped && ends.has(c) && stack.length) {
        // Never let a mismatched closing token expose a continuation.
        if (stack.at(-1) === c) stack.pop();
        if (!stack.length && divided) {
          omit(i);
          divided = false;
        }
      }
      escaped = c === "\\" && !escaped;
    }
  }
  if (divided) omit(lines.length - 1);
  const parts: string[] = [];
  for (let i = 0; i < lines.length;) {
    if (omitted.has(i)) { i++; continue; }
    const first = i;
    while (i < lines.length && !omitted.has(i)) i++;
    const segment = lines.slice(first, i).join("\n").trim();
    if (segment) parts.push(segment);
  }
  return parts;
}

export type PublicBook = ScrollBook & { segments: Map<number, string[]> };

/** Feed the unmodified result of openScroll. Keep the original floor
 * numbers, with no user-authored text even in the local public projection. */
export function publicScroll(book: ScrollBook, o: ScrollSession): PublicBook {
  const segments = new Map<number, string[]>();
  const blank: PublicBook = { pages: [], segments: new Map(), throughFloor: book.throughFloor, isCurrent: () => false };
  if (!book.isCurrent()) return blank;
  const { chat } = o.host.getSTContext();
  const pages = book.pages.map(({ floor, role, text }): ScrollPage => {
    if (role === "assistant" && !isHiddenRow(chat[floor]) && !chat[floor].is_user) {
      const parts = passages(text, chat[floor].mes);
      if (parts.length) {
        segments.set(floor, parts);
        return { floor, role, text: parts.join("\n\n") };
      }
    }
    return { floor, role: "gap", text: "" };
  });
  return book.isCurrent() ? { pages, segments, throughFloor: book.throughFloor, isCurrent: book.isCurrent } : blank;
}

/** Verify the original page signatures before filtering. Redacted pages
 * cannot be used as if their offsets were those of the original index. */
export function projectPublicAtlas(o: AtlasSession, book: ScrollBook, index?: AtlasIndex): Atlas {
  return projectVisible(projectAtlas(o, book, index), publicScroll(book, o));
}

export function projectVisible(full: Atlas, book: PublicBook): Atlas {
  const blank: Atlas = { names: [], scenes: [] };
  const { segments } = book;
  const scenes: Atlas["scenes"] = [];
  const latest = new Set<string>();
  for (const scene of full.scenes) {
    const { floor } = scene;
    const parts = segments.get(floor);
    if (!parts) continue;
    const names = scene.names.filter(n => parts.some(p => p.includes(n)));
    if (!names.length) continue;
    const quotes = parts.flatMap(p => p.split("\n")).filter(q => names.some(n => q.includes(n)));
    for (const name of [...names].reverse()) {
      latest.delete(name);
      latest.add(name);
    }
    scenes.push({ floor, names, quotes });
  }
  return book.isCurrent() ? { names: [...latest].reverse(), scenes } : blank;
}
