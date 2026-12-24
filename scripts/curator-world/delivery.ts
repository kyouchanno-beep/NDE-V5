import type { HarvestedContext } from "../../nde-v5/types";
import { division, forBrain, type Entry, type State, type World } from "./world";

type Review = { text: string; floor: number; retire: string[] };

// Tick can already exceed the shared harvest budget before optional additions.
// Rebuild the two dispensable sections from the actual inputs to the compiler.
// Never infer where to cut from a word in dialogue, a tag, or a heading alone.
function makeRoom(ctx: HarvestedContext, state: State, user: string, needed: number) {
  if (needed <= 0) return user;
  const recent = ctx.recentTurns.map(t =>
    `[F${t.floor} ${t.role}] ${t.summary ? `摘要:${t.summary}\n` : ""}${t.proseExcerpt}`,
  ).join("\n\n");
  const protectedText = `\n【近轮真实正文（最高事实基准）】\n${recent}\n`;
  const bound = user.indexOf(protectedText);
  if (!recent || bound < 0 || bound !== user.lastIndexOf(protectedText)) return;
  const owns = (block: string) => {
    const index = user.indexOf(block);
    return index !== -1 && index + block.length <= bound && index === user.lastIndexOf(block);
  };

  const catalog = ctx.worldbookCatalogText
    ? `\n【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${ctx.worldbookCatalogCount || 0} 条，供识别潜在线索与宏观排布远线参考，勿凭空自造冲突设定）】\n${ctx.worldbookCatalogText}\n`
    : "";
  const spare = catalog && owns(catalog) ? catalog.length : 0;
  const catalogAloneFits = needed <= spare;
  // A shortfall smaller than the preview catalog might only require one
  // summary. Prefer the smaller change where either choice is sufficient.
  const shortfall = catalogAloneFits ? needed : needed - spare;
  const summaries = ctx.historicalSummaries;
  if (summaries.length > 2) {
    const first = ctx.recentTurns[0].floor;
    const covered = ctx.externalMemoryReplacesSummaries ? ctx.externalMemoryBeforeFloor ?? first : 0;
    const floors = new Set(summaries.map(s => s.floor));
    const rows = [
      ...summaries.map((h, i) => ({
        floor: h.floor, text: `[F${h.floor} 摘要] ${h.summary}`,
        // Preserve the opening anchor, newest summary and every archived fact.
        optional: i > 0 && i < summaries.length - 1 && h.floor < first,
      })),
      ...state.micro.recentFacts
        .filter(f => f.floor >= covered && f.floor < first && !floors.has(f.floor))
        .map(f => ({ floor: f.floor, text: `[F${f.floor} 场记归档] ${f.fact}`, optional: false })),
    ].sort((a, b) => a.floor - b.floor);
    const heading = "\n【早年剧情编年史（历史摘要）】\n";
    const history = heading + rows.map(r => r.text).join("\n") + "\n";
    if (owns(history)) {
      const note = "…[本次略去部分早年摘要，勿据此推定期间没有变化]…";
      const kept: string[] = [];
      let saved = 0;
      for (const row of rows) {
        if (row.optional && saved < shortfall) {
          if (!kept.includes(note)) {
            kept.push(note);
            saved -= note.length + 1;
          }
          saved += row.text.length + 1;
        } else kept.push(row.text);
      }
      if (saved >= shortfall && (!catalogAloneFits || saved < spare)) {
        // Avoid replacement patterns in imported summaries (e.g. "$&").
        const next = user.replace(history, () => heading + kept.join("\n") + "\n");
        if (catalogAloneFits || !spare) return next;
        if (next.indexOf(catalog) >= 0 && next.indexOf(catalog) === next.lastIndexOf(catalog))
          return next.replace(catalog, "");
      }
    }
  }
  if (catalogAloneFits) return user.replace(catalog, "");
}

// The review is indivisible. Only its exact delivery can consume a pending
// handoff. Older world entries can use remaining space but cannot buy it by
// pushing out more of the player's history.
export function deliver(
  ctx: HarvestedContext, system: string, user: string, tail: string,
  prior?: World, late?: Review, enabledSource?: State, previouslyFlagged?: string[],
): { user: string; attached: boolean } {
  const unchanged = { user, attached: false };
  if (!tail || !user.endsWith("\n" + tail)) return unchanged;
  const budget = ctx.budgets?.totalChars;
  if (ctx.budgets && (!Number.isSafeInteger(budget) || budget! <= 0)) return unchanged;
  let limit = (budget ?? Infinity) - system.length;
  const live = prior?.entries.filter(e => e.endedAt === undefined && e.kind !== "pursuit") ?? [];
  const render = (entries: Entry[]) => prior && entries.length ? forBrain({ ...prior, entries }) + "\n\n" : "";
  const insert = (base: string, block: string) => base.slice(0, -tail.length) + block + tail;
  if (!enabledSource) {
    // Disabled runs still respect established moves, using only unclaimed space.
    const moves = render(live.filter(e => e.kind === "move"));
    return moves && user.length + moves.length <= limit
      ? { user: insert(user, moves), attached: false } : unchanged;
  }

  const review = late?.text ? late.text + "\n\n" : "";
  const fresh = prior && prior.floor >= enabledSource.macro.lastBrainFloor
    ? live.filter(e => e.floor === prior.floor) : [];
  const primary = review || render(fresh);
  // Tick already allows 1.15 × the harvest estimate. If the actual base
  // request uses that margin, exchange whole optional records at no growth.
  // Do not spend the margin on old results or pay for a pre-existing overrun.
  if (primary && budget && user.length > limit) {
    const extra = "\n\n" + division;
    const baseline = user.length - (system.endsWith(extra) ? extra.length : 0);
    if (baseline + system.length > Math.round(budget * 1.15)) return unchanged;
    limit = Math.max(limit, baseline);
  }
  const reserved = primary
    ? makeRoom(ctx, enabledSource, user, user.length + primary.length - limit) : undefined;
  const base = reserved ?? user;
  const attached = !!review && base.length + review.length <= limit;
  const pending = attached ? review : "";
  const available = limit - base.length - pending.length;
  if (available < 0) return unchanged;
  // Re-reading the old world on a later Tick must not silently remove the
  // caveat that accompanied the review. Only a new survey can retire it.
  const disputed = new Set(attached ? late?.retire : previouslyFlagged);
  const predecessors = new Set(fresh.flatMap(e => e.dependsOn ?? []));
  const rank = (e: Entry) => disputed.has(e.id) ? 3 :
    e.floor === prior?.floor ? 0 : predecessors.has(e.id) ? 1 : 2;
  const ordered = live
    .map(e => disputed.has(e.id)
      ? { ...e, condition: "该项可能已经失效，须对照此后实演复核。" + e.condition }
      : e)
    .sort((a, b) => rank(a) - rank(b) || b.floor - a.floor);
  let history = render(ordered);
  if (history.length > available) {
    const selected: Entry[] = [];
    history = "";
    for (const item of ordered) {
      const proposal = render([...selected, item]);
      if (proposal.length <= available) {
        history = proposal;
        selected.push(item);
      }
    }
  }
  const block = history + pending;
  if (!block || base.length + block.length > limit) return unchanged;
  return { user: insert(base, block), attached };
}
