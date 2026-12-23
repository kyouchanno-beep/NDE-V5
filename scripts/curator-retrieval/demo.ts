import { COMPOSITION_CANDIDATE_SPEC } from "../composition-playtest/candidate";
import { buildHistoryTick } from "./retrieval";
import { privateRequest, radioCase, type Variant } from "./sample";

const modes: Variant[] = ["radio", "trace", "title", "refusal", "ambiguous", "alone", "later", "trace_later"];
const selected = modes.filter(m => !process.argv[2] || process.argv[2] === m);
if (!selected.length) throw new Error(`用法 demo.ts [${modes.join("|")}]`);
for (const mode of selected) {
  const source = radioCase(mode);
  const { prompt, base, passage, reason } = buildHistoryTick(source);
  const before = privateRequest(base).messages as Array<{role: string; content: string}>;
  const after = privateRequest(prompt).messages as typeof before;
  console.log(`\n【${mode} · 原创手写情节与 Sync 回答，以下为离线核对】`);
  console.log({
    reason, route: passage?.route, anchors: passage?.anchors, oldFloor: passage?.floor, omitted: passage?.omittedFloors,
    currentFloor: source.state.micro.lastSyncedFloor,
    changedMessages: after.filter((m, i) => m.content !== before[i].content).map(m => m.role),
    addedChars: prompt.userPrompt.length - base.userPrompt.length,
  });
  if (passage && (selected.length === 1 || mode === "radio")) {
    const tail = "\n" + COMPOSITION_CANDIDATE_SPEC.userTailReplacement;
    console.log("【当前两楼】", source.chat.at(-2)?.mes, source.chat.at(-1)?.mes);
    console.log(prompt.userPrompt.slice(base.userPrompt.length - tail.length, -tail.length));
  }
}
