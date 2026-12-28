import {estimateTokens} from "./llm";
import type {HarvestedContext} from "./types";

type Quote = { floor: number; text: string };

// Use only the space freed by compacting the catch-up headings. Never
// truncate dialogue, a player contribution or a fact to fit another.
export function withinSlot(original: string, compact: string, heading: string,
    quotes: Quote[], included: number[]) {
  const cap = estimateTokens(original);
  const fits = (text: string) => text.length <= original.length && estimateTokens(text) < cap;
  let text = compact;
  if (!fits(text)) return original;
  const picked: number[] = [];
  for (const q of quotes) {
    const candidate = text + (picked.length ? "\n" : "\n" + heading + "\n") + q.text;
    if (fits(candidate)) {
      picked.push(q.floor);
      text = candidate;
    }
  }
  included.push(...picked);
  return text;
}

export function priorInputs(ctx: HarvestedContext, floors: number[]): Quote[] {
  const rows = new Map(ctx.recentTurns.map(t => [t.floor, t]));
  const result: Quote[] = [];
  for (const floor of floors) {
    const text: string[] = [];
    let i = floor - 1;
    while (rows.get(i)?.role === "user") {
      const t = rows.get(i)!;
      if (t.wasTruncated || !t.proseExcerpt.trim()) break;
      text.unshift("F" + i + " " + JSON.stringify(t.proseExcerpt));
      i--;
    }
    // An incomplete left boundary might hide an earlier part of a choice.
    if (text.length && (i < 0 || rows.get(i)?.role === "assistant" || i === ctx.precedingReplyFloor)) {
      result.push({ floor, text: text.join(" ") + " → F" + floor });
    }
  }
  return result;
}
