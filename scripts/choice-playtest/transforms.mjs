/**
 * Isolated in-memory source transforms for Build A's choice-continuity candidate
 * (`fde1ef4` + `live_scene` + `v5-choice` Brain).
 *
 * Parity guarantee against the controlled baseline (`scripts/scene-playtest --mode=candidate`):
 * - Reuses `transformPromptsSourceForLiveScene`, `transformLlmSourceForLiveScene`,
 *   `transformStateSourceForLiveScene`, and `transformFirewallSourceForLiveScene` directly from
 *   `../scene-playtest/transforms.mjs` so Sync (`live_scene`), validator, state, funnel (including
 *   Build B's `fde1ef4` attribution fix), and `@D0` firewall are 100% IDENTICAL to the control.
 * - Replaces ONLY the Brain candidate module import and variant ID inside the wrapped
 *   `buildBrainInitPrompt` / `buildBrainTickPrompt` footer so the sole experimental delta is
 *   the Brain screenwriting block + 1-line user tail in `scripts/choice-playtest/candidate.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import {
  BASELINE_BRAIN_VARIANT,
  LIVE_SCENE_MODE_VALUE,
  LIVE_SCENE_REASON_CODE,
  PROD_ENTRY,
  PROD_FIREWALL,
  PROD_LLM,
  PROD_PROMPTS,
  PROD_STATE,
  REPO_ROOT,
  replaceExactOnce,
  transformFirewallSourceForLiveScene,
  transformLlmSourceForLiveScene,
  transformPromptsSourceForLiveScene,
  transformStateSourceForLiveScene,
} from "../scene-playtest/transforms.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const CHOICE_CANDIDATE_MODULE = path.join(__dirname, "candidate.ts");
export const CHOICE_VARIANT_ID = "v5-choice";

export {
  LIVE_SCENE_MODE_VALUE,
  LIVE_SCENE_REASON_CODE,
  PROD_ENTRY,
  PROD_FIREWALL,
  PROD_LLM,
  PROD_PROMPTS,
  PROD_STATE,
  REPO_ROOT,
  replaceExactOnce,
};

/**
 * Reuses `transformPromptsSourceForLiveScene` verbatim for Sync (`live_scene`), then swaps ONLY
 * the wrapped Brain variant ID from `"v5-timing"` to `"v5-choice"` via exact-1-match replacement.
 */
export function transformPromptsSourceForChoice(source, choiceCandidateImportPath) {
  let next = transformPromptsSourceForLiveScene(source, choiceCandidateImportPath);

  const oldWrapperBlock = [
    "export function buildBrainInitPrompt(",
    "  ...args: Parameters<typeof _prod_buildBrainInitPrompt>",
    "): ReturnType<typeof _prod_buildBrainInitPrompt> {",
    `  return _ndePlaytestTransformBrainPromptPair(_prod_buildBrainInitPrompt(...args), ${JSON.stringify(BASELINE_BRAIN_VARIANT)});`,
    "}",
    "",
    "export function buildBrainTickPrompt(",
    "  ...args: Parameters<typeof _prod_buildBrainTickPrompt>",
    "): ReturnType<typeof _prod_buildBrainTickPrompt> {",
    `  return _ndePlaytestTransformBrainPromptPair(_prod_buildBrainTickPrompt(...args), ${JSON.stringify(BASELINE_BRAIN_VARIANT)});`,
    "}",
  ].join("\n");

  const newWrapperBlock = [
    "export function buildBrainInitPrompt(",
    "  ...args: Parameters<typeof _prod_buildBrainInitPrompt>",
    "): ReturnType<typeof _prod_buildBrainInitPrompt> {",
    `  return _ndePlaytestTransformBrainPromptPair(_prod_buildBrainInitPrompt(...args), ${JSON.stringify(CHOICE_VARIANT_ID)});`,
    "}",
    "",
    "export function buildBrainTickPrompt(",
    "  ...args: Parameters<typeof _prod_buildBrainTickPrompt>",
    "): ReturnType<typeof _prod_buildBrainTickPrompt> {",
    `  return _ndePlaytestTransformBrainPromptPair(_prod_buildBrainTickPrompt(...args), ${JSON.stringify(CHOICE_VARIANT_ID)});`,
    "}",
  ].join("\n");

  next = replaceExactOnce(
    next,
    oldWrapperBlock,
    newWrapperBlock,
    "choice:prompts_swap_brain_variant_id"
  );

  return next;
}

/**
 * Creates the esbuild plugin intercepting ONLY the 4 target `nde-v5` modules (`prompts.ts`,
 * `llm.ts`, `state.ts`, `firewall.ts`), reusing `scene-playtest`'s exact Sync/`live_scene`
 * transforms and swapping ONLY Brain's candidate module to `scripts/choice-playtest/candidate.ts`.
 */
export function createChoicePlaytestPlugin() {
  const targets = {
    prompts: path.resolve(PROD_PROMPTS),
    llm: path.resolve(PROD_LLM),
    state: path.resolve(PROD_STATE),
    firewall: path.resolve(PROD_FIREWALL),
  };

  const relativeCandidate = path
    .relative(path.dirname(targets.prompts), CHOICE_CANDIDATE_MODULE)
    .replace(/\\/g, "/");
  const choiceImportPath = relativeCandidate.startsWith(".")
    ? relativeCandidate
    : `./${relativeCandidate}`;

  const hits = { prompts: 0, llm: 0, state: 0, firewall: 0 };

  const plugin = {
    name: "nde-choice-playtest-v5-choice-transform",
    setup(build) {
      build.onLoad({ filter: /(prompts|llm|state|firewall)\.ts$/ }, async (args) => {
        const resolved = path.resolve(args.path);
        if (resolved === targets.prompts) {
          hits.prompts += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformPromptsSourceForChoice(src, choiceImportPath),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.llm) {
          hits.llm += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformLlmSourceForLiveScene(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.state) {
          hits.state += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformStateSourceForLiveScene(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        if (resolved === targets.firewall) {
          hits.firewall += 1;
          const src = fs.readFileSync(args.path, "utf8");
          return {
            contents: transformFirewallSourceForLiveScene(src),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        }
        return null;
      });
    },
  };

  return {
    plugin,
    assertAllInterceptedOnce(stageLabel) {
      for (const [key, count] of Object.entries(hits)) {
        if (count !== 1) {
          throw new Error(
            `[choice-playtest:${stageLabel}] 预期拦截 nde-v5/${key}.ts 恰好 1 次，实际 ${count} 次`
          );
        }
      }
    },
    getHits() {
      return { ...hits };
    },
  };
}

/**
 * Loads the EXACT transformed choice-playtest runtime into a clean Node VM sandbox
 * (0 files written, 0 Node built-in requires allowed).
 */
export async function loadTransformedChoiceRuntime() {
  const { plugin, assertAllInterceptedOnce } = createChoicePlaytestPlugin();
  const entrySource = `
    export { buildBrainInitPrompt, buildBrainTickPrompt, buildSyncPrompt } from "./nde-v5/prompts.ts";
    export { validateAndSanitizeSyncResult, parseBrainProseOutput } from "./nde-v5/llm.ts";
    export {
      createDefaultState,
      createDefaultApiSettings,
      applySyncResult,
      mergeBrainPayload,
      incrementShownSparks,
      evaluateBrainWakeup,
      adoptDirectedDraftState,
      isLiveSceneContinue,
    } from "./nde-v5/state.ts";
    export { compileAdvisoryCompass, getKeepBlankState } from "./nde-v5/firewall.ts";
    export {
      CHOICE_CANDIDATE_SPEC,
      CHOICE_VARIANT_ID,
      BRAIN_PROTOCOL_DELIMITERS,
      BRAIN_SYSTEM_REPLACE_START_ANCHOR,
      BRAIN_SYSTEM_REPLACE_END_ANCHOR,
      BRAIN_USER_TAIL_ANCHOR,
    } from "./scripts/choice-playtest/candidate.ts";
  `;

  const result = await esbuild.build({
    stdin: {
      contents: entrySource,
      resolveDir: REPO_ROOT,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    target: ["node20"],
    plugins: [plugin],
  });

  assertAllInterceptedOnce("runtime-probe");

  const code = result.outputFiles[0].text;
  const sandboxModule = { exports: {} };
  const script = new vm.Script(code, { filename: "choice-playtest-runtime.cjs" });
  script.runInNewContext({
    exports: sandboxModule.exports,
    module: sandboxModule,
    require: () => {
      throw new Error("[choice-playtest] 运行时产物不得动态 require 任何 Node 模块");
    },
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    Map,
    Set,
    String,
    Number,
    Boolean,
    Error,
    TypeError,
    Promise,
  });

  return sandboxModule.exports;
}
