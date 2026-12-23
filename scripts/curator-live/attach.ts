import { extractGameProse, parseTagList, stripNoiseTagsFromUserText } from "../../nde-v5/harvester";
import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";
import { attachLongHistory } from "../curator-retrieval/long-history";
import type { HistorySource } from "../curator-retrieval/retrieval";

type LiveTurn = HistorySource["chat"][number] & { swipes?: string[] };
type Session = {
  host: { getSTContext(): { chat: LiveTurn[]; name1: string } };
  apiSettings: { customProseTags?: string; customStripTags?: string };
  state: NdeV5State;
  resolveLiveChatIdentity(): {
    bindingKey: string; isReliable: boolean; groupId: string; charName: string; chatId: string;
  };
};

/** A read-only attachment to the final private Tick. Never harvest twice or use
 * an imported chat, checkpoint, unselected swipe or cached Curator report. */
export function curatorTick(
  session: Session, ctx: HarvestedContext, systemPrompt: string, userPrompt: string, tail: string,
): string {
  try {
    if (ctx.isBypassMode || !ctx.budgets || !Number.isFinite(ctx.budgets.totalChars) ||
        !Number.isFinite(ctx.budgets.historicalSummariesChars) || !ctx.recentTurns.length ||
        ctx.recentTurns[0].floor <= 2 || ctx.latestAssistantTurn?.wasTruncated ||
        !tail || !userPrompt.endsWith("\n" + tail) ||
        systemPrompt.length + userPrompt.length >= ctx.budgets.totalChars) return userPrompt;
    const { chat, name1 } = session.host.getSTContext();
    const live = session.resolveLiveChatIdentity();
    if (!Array.isArray(chat) || !live.isReliable || live.groupId || live.chatId !== ctx.chatId ||
        live.bindingKey !== ctx.chatBindingKey || chat.length !== ctx.totalFloors) return userPrompt;
    const stripTags = parseTagList(session.apiSettings.customStripTags);
    const proseTags = parseTagList(session.apiSettings.customProseTags);
    function selected(row: LiveTurn, swipe = row.swipe_id ?? 0): row is LiveTurn & { mes: string } {
      return !!row.mes && !row.is_system && Number.isSafeInteger(swipe) && swipe >= 0 &&
        (row.swipe_id ?? 0) === swipe && (!row.swipes?.length || row.swipes[swipe] === row.mes);
    }
    const player = chat[ctx.lastFloor - 1];
    if (!selected(chat[ctx.lastFloor]) || !selected(player) || !player.is_user ||
        stripNoiseTagsFromUserText(player.mes, stripTags) !== ctx.latestUserText) return userPrompt;
    const source = {
      chat, state: session.state, chatBindingKey: live.bindingKey,
      userName: name1.trim(), charName: live.charName,
    };
    const result = attachLongHistory(source, ctx, { systemPrompt, userPrompt }, tail);
    if (!result.passage) return userPrompt;

    // Curator and the actual player's preset must BOTH admit the quotation.
    // Some ST variants temporarily expose different mes and swipes during a roll.
    const compact = (s: string) => s.replace(/\s+/g, "");
    for (const t of result.passage.turns) {
      const row = chat[t.floor];
      if (!selected(row, t.swipeId)) return userPrompt;
      const visible = row.is_user ? stripNoiseTagsFromUserText(row.mes, stripTags)
        : extractGameProse(row.mes, { proseTags, stripTags });
      if (!compact(visible).includes(compact(t.prose))) return userPrompt;
    }
    return result.prompt.userPrompt;
  } catch {
    // Missing host fields, malformed chat rows, etc. must never block play.
    return userPrompt;
  }
}
