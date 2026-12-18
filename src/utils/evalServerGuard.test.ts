import test from "node:test";
import assert from "node:assert/strict";
import {
  checkEvalAccessControl,
  EvalQuotaGuard,
  validateLiveEvalRequest,
} from "./evalServerGuard";

test("validateLiveEvalRequest validates provider, prompt bounds, and explicit model IDs", () => {
  const okRes = validateLiveEvalRequest({
    provider: "deepseek",
    systemPrompt: "sys",
    userPrompt: "usr",
    model: "deepseek-chat",
    expectJson: true,
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.value.model, "deepseek-chat");
    assert.equal(okRes.value.expectJson, true);
  }

  const badProvider = validateLiveEvalRequest({
    provider: "openai",
    systemPrompt: "sys",
    userPrompt: "usr",
  });
  assert.equal(badProvider.ok, false);

  const badModel = validateLiveEvalRequest({
    provider: "deepseek",
    systemPrompt: "sys",
    userPrompt: "usr",
    model: "bad model; rm -rf /",
  });
  assert.equal(badModel.ok, false);
});

test("checkEvalAccessControl blocks cross-origin and enforces optional NDE_EVAL_ACCESS_TOKEN", () => {
  assert.equal(
    checkEvalAccessControl({
      origin: "http://localhost:3000",
      host: "localhost:3000",
      secFetchSite: "same-origin",
    }).ok,
    true
  );

  const crossSite = checkEvalAccessControl({
    origin: "https://evil.example",
    host: "localhost:3000",
    secFetchSite: "cross-site",
  });
  assert.equal(crossSite.ok, false);
  if (!crossSite.ok) assert.equal(crossSite.statusCode, 403);

  const mismatchedOrigin = checkEvalAccessControl({
    origin: "https://other-host.example",
    host: "localhost:3000",
  });
  assert.equal(mismatchedOrigin.ok, false);
  if (!mismatchedOrigin.ok) assert.equal(mismatchedOrigin.statusCode, 403);

  const missingToken = checkEvalAccessControl(
    { origin: "http://localhost:3000", host: "localhost:3000" },
    "secret-eval-token"
  );
  assert.equal(missingToken.ok, false);
  if (!missingToken.ok) assert.equal(missingToken.statusCode, 401);

  const validToken = checkEvalAccessControl(
    {
      origin: "http://localhost:3000",
      host: "localhost:3000",
      evalToken: "secret-eval-token",
    },
    "secret-eval-token"
  );
  assert.equal(validToken.ok, true);
});

test("EvalQuotaGuard enforces per-minute rate limit, per-hour cap, and sliding-window recovery", () => {
  let now = 1_000_000;
  const guard = new EvalQuotaGuard({
    maxCallsPerMinute: 2,
    maxCallsPerHour: 3,
    nowFn: () => now,
  });

  assert.equal(guard.tryConsume().ok, true);
  assert.equal(guard.tryConsume().ok, true);

  const minLimited = guard.tryConsume();
  assert.equal(minLimited.ok, false);
  if (!minLimited.ok) assert.equal(minLimited.errorCode, "RATE_LIMITED");

  // Advance 61 seconds -> per-minute window clears, 3rd call succeeds
  now += 61_000;
  assert.equal(guard.tryConsume().ok, true);

  // 4th call within the same hour hits cumulative hourly quota cap
  const hourLimited = guard.tryConsume();
  assert.equal(hourLimited.ok, false);
  if (!hourLimited.ok) assert.equal(hourLimited.errorCode, "QUOTA_EXCEEDED");

  // Advance 1 hour -> hourly quota resets cleanly
  now += 3_600_000;
  assert.equal(guard.tryConsume().ok, true);
});

test("resolveUpstreamActualModel marks omitted upstream model as unknown instead of faking requestedModel", async () => {
  const mod = (await import("./evalServerGuard.ts")) as unknown as {
    resolveUpstreamActualModel?: (raw: unknown) => string;
  };
  assert.equal(typeof mod.resolveUpstreamActualModel, "function");
  assert.equal(mod.resolveUpstreamActualModel!("deepseek-chat-v3"), "deepseek-chat-v3");
  assert.equal(mod.resolveUpstreamActualModel!(""), "unknown");
  assert.equal(mod.resolveUpstreamActualModel!(undefined), "unknown");
  assert.equal(mod.resolveUpstreamActualModel!(null), "unknown");
});

