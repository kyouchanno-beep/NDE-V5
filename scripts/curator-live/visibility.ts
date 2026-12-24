import type { RawChatMessage } from "../../nde-v5/harvester";
type LiveRow = RawChatMessage & { is_hidden?: boolean; hidden?: boolean };

// Match the importer's narrator/system boundary and the live host's hide flags.
export function isHiddenRow(row: LiveRow): boolean {
  return Boolean(!row || row.is_system || row.hidden || row.is_hidden || row.extra?.is_system ||
    row.extra?.hidden || row.extra?.is_hidden || row.extra?.type === "narrator_system");
}

// An unmerged preset patch can include free-standing instructions outside
// its XML element. Its surroundings also have no confirmed final reading.
export function hasUnmergedPatch(mes: string): boolean {
  return /<\/?patch(?=[\s/>]|$)/i.test(mes);
}
