import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { installCurator } from "./install.mjs";

// Attach a callback only to the observed Tick. Hook the actual request channels
// rather than inferring dispatch from a successful prompt build or a model reply.
export function installCuratorSix(js, { scroll = false } = {}) {
  let next = installCurator(js, { six: true, scroll });
  const patch = (key, from, to) => {
    next = replaceExactOnce(next, from, to, "curator-six:" + key);
  };
  const tick = `        if (kind === "brain_tick") {
          userPrompt = curatorLiveSix.curatorTick(this, hCtx, systemPrompt, userPrompt, COMPOSITION_CANDIDATE_SPEC.userTailReplacement);
        }
        res = await callLlmApi({`;
  patch("tick", tick, tick + `
          onCuratorRequest: kind === "brain_tick" ? curatorLiveSix.onRequest(this) : void 0,`);
  patch("transport", "const fetchFn = resolveHostFetch(params.fetchImpl);", `const transport = resolveHostFetch(params.fetchImpl);
    const fetchFn = transport && params.onCuratorRequest ? (url, opts) => {
      if (opts?.method === "POST") params.onCuratorRequest();
      return transport(url, opts);
    } : transport;`);
  const fallback = "            rawText = await waitOrAbort(\n              params.stGenerateRaw({";
  patch("generate-raw", fallback, "            params.onCuratorRequest?.();\n" + fallback);
  const reset = 'if (reason === "chat_switch" || reason === "history_mutated" || reason === "reset") {';
  patch("invalidate", reset, reset + "\n        curatorLiveSix.forget(this);");

  // Only in Settings → Usage and logs, without invoking copy/export actions.
  const row = '<div class="nde5-telemetry-head">';
  patch("telemetry", row, `<div class="nde5-diag-notice" data-curator-reference style="white-space:pre-line;overflow-wrap:anywhere;max-height:8em;overflow:auto">\${esc(curatorLiveSix.describe(this.orch))}</div>
        ` + row);
  return next;
}
