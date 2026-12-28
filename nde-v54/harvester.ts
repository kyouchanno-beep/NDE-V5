import * as v5 from "../nde-v5/harvester";
import { extractCleanTurnProse } from "../curator/isolation";
import { hasUnmergedPatch, isHiddenRow } from "../scripts/curator-live/visibility";
export * from "../nde-v5/harvester";

// ST Continue can append a second complete <game> after the first
// </game>, summary and state patch. Historical readers select just the
// first block. Only coalesce when the public-scope parser and the user's
// configured reader agree on the entire result. Never mine intervening
// markup or non-selected swipes for prose.
function forRead(raw: string, opts: v5.ProseExtractOptions): string {
  if (!raw || !/<\/game>[\s\S]*?<game[\s>]/i.test(raw) || hasUnmergedPatch(raw)) return raw;
  const re = /<game\b[^>]*>([\s\S]*?)<\/game>/gi;
  const blocks = [...raw.matchAll(re)];
  if (blocks.length < 2 || blocks.some(m => /<game\b/i.test(m[1]))) return raw;
  const publicRead = extractCleanTurnProse(raw, "assistant");
  if (publicRead.gapKind || !publicRead.prose) return raw;
  const text = blocks.map(block => v5.extractGameProse(block[0], opts));
  if (text.some(t => !t) || text[0] !== v5.extractGameProse(raw, opts)) return raw;
  const joined = text.join("\n\n");
  if (publicRead.prose.replace(/\s/g, "") !== joined.replace(/\s/g, "")) return raw;
  // Temporary reader input only. Keep surrounding tags (notably summary)
  // and rawLength. No assignment to an ST message, swipe, or metadata.
  const first = "<game>" + blocks.map(m => m[1]).join("\n\n") + "</game>";
  let head = true;
  const local = raw.replace(re, () => {
    if (!head) return "";
    head = false;
    return first;
  }).padEnd(raw.length);
  return v5.extractGameProse(local, opts).replace(/\s/g, "") === joined.replace(/\s/g, "") ? local : raw;
}

export function extractGameProse(mes: string, opts: v5.ProseExtractOptions = {}) {
  return v5.extractGameProse(forRead(mes, opts), opts);
}

// The legacy gatherer and its preview call their local extractor. Adapt
// only the rows they read, so a long chat does not need a second full scan.
function readable(chat: v5.RawChatMessage[], opts: Pick<v5.HarvestInput, "customProseTags" | "customStripTags">) {
  if (!Array.isArray(chat)) return chat;
  // A proxy cannot substitute a frozen array element. Only copy the
  // outer list for read-only snapshots, never the messages or swipes.
  return new Proxy(Object.isFrozen(chat) ? chat.slice() : chat, {
    get(target, key) {
      const row = Reflect.get(target, key);
      if (typeof key !== "string" || !/^\d+$/.test(key) || !row) return row;
      // The legacy latest-user scan also tests is_user without is_system.
      if (isHiddenRow(row)) return { is_system: true };
      if (row.is_user || !row.mes) return row;
      // A <details> caption is UI, not a story synopsis. Mask only the
      // caption tag names in the temporary view, retaining lengths.
      const source = String(row.mes).replace(/(<details\b[^>]*>\s*)<summary\b([^>]*)>([\s\S]*?)<\/summary>/gi,
        "$1<caption$2>$3</caption>");
      const mes = forRead(source, { proseTags: opts.customProseTags, stripTags: opts.customStripTags });
      return mes === row.mes ? row : { ...row, mes };
    },
  });
}

export function harvestContext(input: v5.HarvestInput) {
  return v5.harvestContext({ ...input, chat: readable(input.chat, input) });
}

export function buildReadContentPreview(...[chat, opts = {}]: Parameters<typeof v5.buildReadContentPreview>) {
  return v5.buildReadContentPreview(readable(chat, opts), opts);
}
