import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import { COMPOSITION_CANDIDATE_SPEC } from "../composition-playtest/candidate";
import { buildReunionBridgePacket } from "../curator-reunion/reunion-bridge";
import { withReunion } from "./handoff";
import { boatCase, compositionTick, publicEnding, type Branch } from "./scenario";

const cases: Record<Branch, string> = {
  passing: "过船",
  refusal: "谢绝挑布",
  early: "提早搭架",
  changed: "染缸退租",
  away: "留在上游",
};
const requested = process.argv[2];
const branches = (Object.keys(cases) as Branch[]).filter(b => !requested || b === requested);
if (!branches.length) throw new Error(`用法：demo.ts [${Object.keys(cases).join("|")}]`);

for (const branch of branches) {
  const { live, review, quarantined } = boatCase(branch);
  const { ctx, base } = compositionTick(live);
  const d0 = compileAdvisoryCompass(live.state).d0Text;
  const pending = withReunion(base, ctx, live, { ...review, offscreenStore: quarantined });
  const result = withReunion(base, ctx, live, review);
  const bridge = buildReunionBridgePacket({ ...review, bindings: [review.binding], liveSource: live });
  const packet = bridge.brainPrivatePackets[0];
  const view = bridge.playerVisibleView.chronicleProjection;

  console.log(`\n【${cases[branch]} · 玩家已见，手写原文】`);
  console.log(live.chat.at(-2)?.mes, "\n" + live.chat.at(-1)?.mes);
  console.log("当楼绘卷出处", view.events.filter(e => e.floor === ctx.lastFloor).map(e => `F${e.floor} ${e.evidenceQuote}`).join("\n"));
  if (branch === "passing") {
    const { now } = publicEnding(live);
    console.log("【独立手写续篇，按公开正文重读】");
    for (const e of now.events.filter(e => e.floor > ctx.lastFloor)) console.log(`F${e.floor} ${e.evidenceQuote}`);
  }

  console.log("【开发核对 · 场外稿、审查、时日、赴约与事件关联均为人工样本】");
  console.log({
    recentFrom: ctx.recentTurns[0].floor, oldFloor: view.promises[0]?.madeAtFloor,
    link: live.state.micro.recentFacts.at(-1)?.relatedIds, eligibility: packet.bridgeStatus,
    failedPremises: packet.premiseChecks.filter(p => !p.passed).map(p => p.premiseId),
    pendingUnchanged: pending === base, systemUnchanged: result.systemPrompt === base.systemPrompt,
    addedChars: result.userPrompt.length - base.userPrompt.length,
    d0Unchanged: d0 === compileAdvisoryCompass(live.state).d0Text,
  });
  if (result !== base) {
    const tail = "\n" + COMPOSITION_CANDIDATE_SPEC.userTailReplacement;
    console.log(result.userPrompt.slice(base.userPrompt.length - tail.length, -tail.length));
  }
}
