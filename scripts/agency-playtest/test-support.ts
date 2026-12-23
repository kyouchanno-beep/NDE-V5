import assert from "node:assert/strict";
import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";
import type { probeBrowserScript } from "./build-agency-playtest.mjs";

export function context(user: string, prose: string, bio = "周叔答应给跑团拍冲线。", floor = 6): HarvestedContext {
  const latest = { floor, role: "assistant" as const, proseExcerpt: prose, summary: "", rawLength: prose.length, swipeId: 0 };
  return {
    chatId: "test", chatBindingKey: "fixture::test", charHash: "fixture", charName: "旁白", userName: "苏乐",
    totalFloors: floor + 1, lastFloor: floor, lastIsUser: false, latestUserText: user,
    hasExplicitDirectorNote: false, isBypassMode: false, historicalSummaries: [], mvuSnapshot: "",
    charCardBio: bio, activeWorldbookLore: "", activeWorldbookKeys: [], isBlankOrMinimalCard: !bio,
    assistantTurnCount: floor / 2, latestAssistantTurn: latest,
    recentTurns: [
      { ...latest, floor: floor - 1, role: "user", proseExcerpt: user, rawLength: user.length },
      latest,
    ],
  };
}

// Handwritten output -> provider tool envelope -> real browser parser, validation and commit.
export function merge(rt: ReturnType<typeof probeBrowserScript>, state: NdeV5State, result: string, floor: number) {
  const fn = { name: "nde_deliver_result", arguments: JSON.stringify({ result }) };
  const tool = { choices: [{ message: { tool_calls: [{ function: fn }] }, finish_reason: "tool_calls" }] };
  const response = rt.parseProviderResponseText("openai", JSON.stringify(tool));
  assert.equal(response.rawText, result);
  const payload = rt.parseBrainProseOutput(response.rawText, response.explicitReasoning);
  const isInit = !state.macro.initialized;
  const check = rt.validateBrainCommitPayload(payload, {
    isInit, finishReason: response.finishReason, existingBackstageVault: state.macro.backstageVault,
  });
  assert.ok(check.ok, check.reason);
  const merged = rt.mergeBrainPayload(state, payload, floor, isInit);
  assert.ok(merged.accepted, merged.reason);
  return merged.state;
}
