import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

// Only the automatic, pre-settlement view. Keep the permanent ledger and
// the settled drift filter intact. A newer branch's row is no better than
// an older row here. Floor equality is a freshness check, not a fact check.
export function protectPendingBoundary(source) {
  return replaceExactOnce(source,
    "(l) => !l.onstageMuted && l.lastUpdatedFloor >= driftFloor",
    "(l) => !l.onstageMuted && l.lastUpdatedFloor >= driftFloor &&\n" +
      "        (!pendingSync || l.lastUpdatedFloor === options.observedAssistantFloor)",
    "twenty-one:pending-boundary");
}
