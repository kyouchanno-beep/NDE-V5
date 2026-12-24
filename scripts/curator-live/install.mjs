import { buildSync, transformSync } from "esbuild";
import { REPO_ROOT, replaceExactOnce } from "../composition-playtest/transforms.mjs";

// Reuse the exact parser and ledger already in the browser. The offline
// wrappers are dead code. Reject all new bundle inputs and runtime imports.
export function curatorRuntime(js, { six = false, scroll = false, atlas = false } = {}) {
  const entry = "scripts/curator-live/attach.ts";
  const inputs = new Set([entry, "curator/isolation.ts", "scripts/curator-retrieval/retrieval.ts",
    "scripts/curator-retrieval/long-history.ts", "scripts/curator-live/trace.ts", "scripts/curator-live/visibility.ts"]);
  const name = six ? "curatorLiveSix" : "curatorTick";
  const ui = "ensureScroll, removeScroll, openScroll";
  if (scroll) for (const leaf of ["view", "source", "style"]) inputs.add(`scripts/curator-scroll/${leaf}.ts`);
  if (atlas) {
    if (!six || !scroll) throw Error("绘卷需共用已读正文阅读器");
    for (const leaf of ["entry", "data", "view", "view-style"]) inputs.add(`scripts/world-atlas/${leaf}.ts`);
  }
  if (six) inputs.add("<stdin>");
  const source = six ? {
    stdin: { resolveDir: REPO_ROOT, contents: `
      import { curatorTick } from "./scripts/curator-live/attach";
      import { describe, forget, onRequest } from "./scripts/curator-live/trace";
      ${scroll ? `import { ${ui} } from "./scripts/curator-scroll/view";` : ""}
      ${atlas ? 'import { recordAtlas, showAtlas } from "./scripts/world-atlas/entry";' : ""}
      export const curatorLiveSix = { curatorTick, describe, forget, onRequest${scroll ? ", " + ui : ""}${atlas ? ", recordAtlas, showAtlas" : ""} };
    ` },
  } : { entryPoints: [entry], dropLabels: ["diagnostic", "sixth"] };
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: REPO_ROOT, ...source, write: false, metafile: true,
    bundle: true, format: "esm", platform: "browser", charset: "utf8", target: "es2020",
    external: ["*/nde-v5/ledger", "*/nde-v5/harvester", "*/nde-v5/prompts", "*/composition-playtest/candidate"],
  });
  for (const file of Object.keys(metafile.inputs)) {
    if (!inputs.has(file)) throw new Error("Curator 意外打包来源 " + file);
  }
  // TS import elision removes unused external bindings after tree shaking.
  const { code } = transformSync(outputFiles[0].text, { loader: "ts", format: "esm", charset: "utf8" });
  const allowed = new Set(["extractGameProse", "normalizeProseForTimelineGuard", "computeBranchSig",
    "DEFAULT_STRIP_TAGS", "stripSillyTavernComments", "parseTagList", "stripNoiseTagsFromUserText"]);
  const bindings = new Set();
  const core = code.replace(/^import \{([^}]+)\} from "(?:\.\.\/)+nde-v5\/(?:ledger|harvester)";/gm,
    (_, names) => {
      const fields = names.trim().split(/\s*,\s*/).map(spec => {
        const [key, alias] = spec.split(" as ");
        if (!allowed.has(key) || !js.includes(key === "DEFAULT_STRIP_TAGS" ? "var DEFAULT_STRIP_TAGS = " : "function " + key + "(")) {
          throw new Error("Curator 缺少宿主依赖或意外引用 " + key);
        }
        bindings.add(key);
        return alias ? key + ": " + alias : key;
      });
      return "const { " + fields.join(", ") + " } = host;";
    });
  const body = replaceExactOnce(core, `export {\n  ${name}\n};`, `return ${name};`, "curator:entry");
  if (/^(import|export)\b/m.test(body) || /\brequire\(/.test(body)) throw new Error("Curator 禁止加载外部模块");
  return "  var " + (six ? name : "attachCuratorHistory") + " = ((host) => {\n" + body + "  })({ " + [...bindings].join(", ") + " });\n";
}

export function installCurator(js, { six = false, scroll = false } = {}) {
  const marker = "  var _NdeV5Orchestrator = class _NdeV5Orchestrator {";
  const anchor = `        }) : buildBrainTickPrompt(hCtx, this.state, resolvedWakeReason, {
          narrativeProfile: effectiveNarrative,
          rhythmProfile: effectiveRhythm
        }));
        res = await callLlmApi({`;
  const next = replaceExactOnce(js, anchor, anchor.replace("        res = await", `        if (kind === "brain_tick") {
          userPrompt = ${six ? "curatorLiveSix.curatorTick" : "attachCuratorHistory"}(this, hCtx, systemPrompt, userPrompt, COMPOSITION_CANDIDATE_SPEC.userTailReplacement);
        }
        res = await`), "curator:tick");
  return replaceExactOnce(next, marker, curatorRuntime(js, { six, scroll }) + marker, "curator:orchestrator");
}
