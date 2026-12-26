import type { RereadReading } from "./reader";

type Note = { sources: readonly { floor: number; quote: string }[] };
type CheckedEdition = {
  fromFloor: number;
  throughFloor: number;
  threads: RereadReading["threads"];
  links?: readonly Note[];
  aliases?: readonly (Note & { op: "link" | "unlink" })[];
};

// Call AFTER each batch has been expanded and revalidated against the current
// branch. A flattened view may have forgotten an unlink. Keep the evidence
// from each step, never the old identity mappings or editorial conclusions.
// Do not pass unverified replies, stages with gaps, or the final snapshot.
export function fromCheckedEditions(checked: readonly CheckedEdition[]): RereadReading | undefined {
  if (!checked.length) return;
  const fromFloor = checked[0].fromFloor;
  let throughFloor = fromFloor - 1;
  const changes: Array<{ kind?: string } & Note> = [];
  for (const batch of checked) {
    if (!Number.isSafeInteger(batch.fromFloor) || batch.fromFloor < 0 ||
        batch.fromFloor !== throughFloor + 1 || !Number.isSafeInteger(batch.throughFloor) ||
        batch.throughFloor < batch.fromFloor) return;
    const start = changes.length;
    for (const thread of batch.threads) {
      for (const { kind, sources } of thread.changes) changes.push({ kind, sources });
    }
    for (const { sources } of batch.links ?? []) changes.push({ sources });
    for (const { op, sources } of batch.aliases ?? []) {
      if (op !== "unlink" && op !== "link") return;
      changes.push({ kind: op === "unlink" ? "revision" : undefined, sources });
    }
    for (const { sources } of changes.slice(start)) {
      if (!sources.length || sources.some(s => s.floor < fromFloor || s.floor > batch.throughFloor)) return;
    }
    throughFloor = batch.throughFloor;
  }
  return { fromFloor, throughFloor, threads: [{ changes }] };
}
