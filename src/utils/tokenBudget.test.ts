import test from "node:test";
import assert from "node:assert/strict";
import {
  DRAFT_CONTEXT_SAMPLES,
  analyzeContextBudget,
  formatTokenCount,
} from "./tokenBudget";

test("analyzeContextBudget returns comfortable usage for normal scenario at 100K", () => {
  const res = analyzeContextBudget(100_000, DRAFT_CONTEXT_SAMPLES.normal);
  assert.equal(res.status, "comfortable");
  assert.equal(res.worldbookOverflowEntries, 0);
  assert.equal(res.advisoryText, null);
  assert.ok(res.usedTokens > 30_000 && res.usedTokens < 55_000);
  assert.equal(res.segments.length, 5);
  assert.equal(res.segments[0].key, "worldbook");
});

test("analyzeContextBudget detects worldbook overflow on heavy card at 64K and clears it at 200K", () => {
  const tight = analyzeContextBudget(64_000, DRAFT_CONTEXT_SAMPLES.heavy);
  assert.equal(tight.status, "overflow");
  assert.ok(tight.worldbookOverflowEntries > 0, "64K must report overflowed worldbook entries on heavy card");
  assert.ok(tight.advisoryText && tight.advisoryText.includes("100K"));

  const roomy = analyzeContextBudget(200_000, DRAFT_CONTEXT_SAMPLES.heavy);
  assert.equal(roomy.worldbookOverflowEntries, 0, "200K must fit all heavy worldbook entries");
  assert.equal(roomy.storyDemotedTokens, 0, "200K must fit all heavy story prose");
  assert.equal(roomy.status, "comfortable");
});

test("analyzeContextBudget handles empty unmeasured state cleanly", () => {
  const empty = analyzeContextBudget(100_000, DRAFT_CONTEXT_SAMPLES.empty);
  assert.equal(empty.status, "empty");
  assert.equal(empty.usedTokens, 0);
  assert.equal(empty.segments.length, 0);
  assert.equal(formatTokenCount(850), "850");
  assert.equal(formatTokenCount(14_240), "14.2K");
});
