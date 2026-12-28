import assert from "node:assert/strict";
import test from "node:test";
import { getPhase2Exp1Chains } from "./phase2-exp1-exp2.ts";
import { replayExp1ChainOffline, runR04Exp1OfflineStudy } from "./r04-exp1-study.ts";

test("R04 Exp 1: missing archives cannot produce a historical study", () => {
  assert.throws(() => runR04Exp1OfflineStudy(import.meta.dirname), /R04 Exp 1 历史回放需要/);
});

test("R04 Exp 1: a synthetic replay stops at missing Sync evidence and isolates counterfactual changes", () => {
  const spec = getPhase2Exp1Chains().find((chain) => chain.chainId === "SYNC-P1")!;
  const runChain = {
    turns: spec.turns.map((turn) => ({
      ...turn,
      segment: "synthetic" as const,
      status: "ok" as const,
      parsedSync: turn.turnIndex === 2 ? null : {
        consumed_spark_ids: [],
        intensity: "calm" as const,
        fact_line: "夜班管事借出了备用钥匙。",
      },
    })),
  };
  const before = structuredClone({ spec, runChain });
  const result = replayExp1ChainOffline({
    spec, runChain,
    mutateTurn: (_turn, _state, sync) => {
      sync.fact_line = "管事请我在值班亭等他。";
    },
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].segment, "synthetic");
  assert.equal(result[0].floor, 22);
  assert.equal(result[0].stateAfter.micro.recentFacts.at(-1)?.fact, "管事请我在值班亭等他。");
  assert.deepEqual({ spec, runChain }, before);
});
