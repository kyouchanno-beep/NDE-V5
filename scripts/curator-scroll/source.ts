import { hasUnmergedPatch, isHiddenRow } from "../curator-live/visibility";
import { extractCleanTurnProse } from "../../curator/isolation";
import {
  extractGameProse, parseTagList, stripNoiseTagsFromUserText,
  type ProseExtractOptions, type RawChatMessage,
} from "../../nde-v5/harvester";

type LiveRow = RawChatMessage & { swipes?: string[]; is_hidden?: boolean; hidden?: boolean };

export interface ScrollSession {
  host: { getSTContext(): { chat: LiveRow[] } };
  apiSettings: { customProseTags?: string; customStripTags?: string };
  state: { chatBindingKey: string };
  resolveLiveChatIdentity(): { bindingKey: string; isReliable: boolean; groupId: string };
}

export type ScrollPage = { floor: number; role: "user" | "assistant" | "gap"; text: string };
export type ScrollBook = { pages: ScrollPage[]; throughFloor: number; isCurrent(): boolean };

// Never read a hidden message's body, a non-selected swipe, metadata prose or a
// generated narrative judgement. Keep ST's floor numbers even across omissions.
function selected(row: LiveRow) {
  if (isHiddenRow(row)) return null;
  const { mes, swipe_id: id, swipes } = row;
  const swipe = id === undefined ? 0 : id;
  if (typeof mes !== "string" || !Number.isSafeInteger(swipe) || swipe < 0 ||
      (row.is_user !== undefined && typeof row.is_user !== "boolean") ||
      (swipes !== undefined && !Array.isArray(swipes)) ||
      (swipes && swipes.length > 1 && id === undefined) ||
      (swipes?.length ? swipes[swipe] !== mes : swipe !== 0)) {
    return { role: "gap", swipe: -1, mes: "" } as const;
  }
  return { role: row.is_user ? "user" : "assistant", swipe, mes } as const;
}

type Selected = ReturnType<typeof selected>;

function readPage(row: NonNullable<Selected>, opts: ProseExtractOptions): string {
  const { mes, role } = row;
  if (!mes || role === "gap" || hasUnmergedPatch(mes)) return "";
  const clean = extractCleanTurnProse(mes, role);
  const text = clean.prose;
  // The reader cannot reproduce a preset's display rules or run ST macros.
  // Leave ambiguous markup out, even if the text inside was syntactically valid.
  if (!text || clean.gapKind || text.includes("{{") || text.includes("<%") ||
      /<[^<>\n]+>/.test(text) || /<[a-z_][\w-]*\s+[^<>]*\b(?:hidden\b|style\s*=|class\s*=)/i.test(mes)) return "";

  // Both the scope-aware Curator parser and the player's configured collector
  // must admit this prose. Never fall back to a summary or the raw message.
  const visible = role === "user"
    ? stripNoiseTagsFromUserText(mes, opts.stripTags)
    : extractGameProse(mes, opts);
  if (visible === text) return text;
  const checked = extractCleanTurnProse(visible, role);
  return !checked.gapKind && checked.prose.replace(/\s+/g, "") === text.replace(/\s+/g, "") ? text : "";
}

function liveKey(session: ScrollSession): string | null {
  const id = session.resolveLiveChatIdentity();
  return id.isReliable && !id.groupId && id.bindingKey && id.bindingKey === session.state.chatBindingKey
    ? id.bindingKey : null;
}

/** One ephemeral, inclusive, zero-based prefix of the currently bound solo chat.
 * The view drops it on close. Polling and interaction checks compare the selected
 * source strings directly, without parsing the archive again or hashing history.
 */
export function openScroll(session: ScrollSession, throughFloor?: number): ScrollBook | null {
  try {
    const key = liveKey(session);
    if (!key) return null;
    const { chat } = session.host.getSTContext();
    if (!Array.isArray(chat) || !chat.length) return null;
    const size = chat.length;
    const end = throughFloor === undefined ? size - 1 : throughFloor;
    if (!Number.isSafeInteger(end) || end < 0 || end >= size) return null;
    const { customProseTags, customStripTags } = session.apiSettings;
    const opts = { proseTags: parseTagList(customProseTags), stripTags: parseTagList(customStripTags) };
    const before: Selected[] = [];
    const pages: ScrollPage[] = [];
    for (let floor = 0; floor <= end; floor++) {
      const row = selected(chat[floor]);
      before.push(row);
      if (!row) continue;
      const text = readPage(row, opts);
      pages.push({ floor, role: text ? row.role : "gap", text });
    }

    function isCurrent(): boolean {
      try {
        if (liveKey(session) !== key || session.apiSettings.customStripTags !== customStripTags ||
            session.apiSettings.customProseTags !== customProseTags) return false;
        const current = session.host.getSTContext().chat;
        return Array.isArray(current) && current.length === size && before.every((old, floor) => {
          const now = selected(current[floor]);
          return old?.role === now?.role && old?.swipe === now?.swipe && old?.mes === now?.mes;
        });
      } catch {
        return false;
      }
    }
    return isCurrent() ? { pages, throughFloor: end, isCurrent } : null;
  } catch {
    return null;
  }
}
