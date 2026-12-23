import { buildLongHistoryTick } from "./long-history";
import { atlasCase } from "./long-sample";
import { buildHistoryTick } from "./retrieval";

for (const mode of ["title", "trace", "entities", "alone", "changed", "competing"] as const) {
  const src = atlasCase(mode);
  const { base, prompt, reason, passage } = buildLongHistoryTick(src);
  console.log({
    mode, current: src.state.micro.lastSyncedFloor,
    retainedFrom: src.state.micro.recentFacts[0].floor,
    previous: buildHistoryTick(src).reason, reason,
    route: passage?.route, read: passage?.turns.map(t => t.floor),
    skipped: passage?.omittedFloors, extraChars: prompt.userPrompt.length - base.userPrompt.length,
  });
  if (mode === "title") {
    for (const t of passage?.turns ?? []) console.log(`F${t.floor}/S${t.swipeId} ${t.role} ${t.prose}`);
    console.log("此刻", src.chat.at(-1)?.mes);
  }
}
