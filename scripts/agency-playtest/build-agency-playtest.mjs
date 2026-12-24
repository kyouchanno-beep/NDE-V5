import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { buildCompositionPlaytestBundle } from "../composition-playtest/build-composition-playtest.mjs";
import { REPO_ROOT, replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { arrangementLines, arrangementSpec, reviseInstructions, reviseStageRows } from "./arrangement.mjs";
import { agencyLines, agencySpec } from "./candidate.mjs";
import { thirdLines, thirdSpec, reviseThirdInstructions } from "./third.mjs";
import { fifthLines, fifthSpec, reviseFifthInstructions } from "./fifth.mjs";
import { sixthLines, sixthSpec, reviseSixthInstructions } from "./sixth.mjs";
import { installSix } from "../curator-scroll/install.mjs";
import { installCurator } from "../curator-live/install.mjs";
import { fourthLines, fourthSpec, reviseFourthInstructions } from "./fourth.mjs";

function secondSource(js) {
  return reviseStageRows(reviseInstructions(js));
}

function thirdSource(js) {
  return reviseThirdInstructions(secondSource(js));
}

function fourthSource(js) {
  return reviseFourthInstructions(thirdSource(js));
}

function fifthSource(js) {
  return reviseFifthInstructions(fourthSource(js));
}

const drafts = new Map([
  [1, { spec: agencySpec, lines: agencyLines, prepare: js => js }],
  [2, { spec: arrangementSpec, lines: arrangementLines, prepare: secondSource }],
  [3, { spec: thirdSpec, lines: thirdLines, prepare: thirdSource }],
  [4, { spec: fourthSpec, lines: fourthLines, prepare: fourthSource }],
  [5, { spec: fifthSpec, lines: fifthLines, prepare: fifthSource, install: installCurator }],
  [6, { spec: sixthSpec, lines: sixthLines, prepare: js => reviseSixthInstructions(fifthSource(js)), install: installSix }],
]);

function getDraft(number) {
  const selected = drafts.get(number);
  if (!selected) throw new Error("未知试玩稿");
  return selected;
}

// Probe a copy of the exact browser IIFE, without window/document or autoboot.
// No test exports or VM helpers are written back to either SillyTavern file.
export function probeBrowserScript(content) {
  const probe = replaceExactOnce(content, "\n})();\n", `
    return {
      spec: COMPOSITION_CANDIDATE_SPEC,
      lines: { ${Object.keys(agencyLines).join(", ")} },
      buildBrainInitPrompt, buildBrainTickPrompt, buildSyncPrompt,
      buildProviderRequestBody, parseProviderResponseText, validateBrainCommitPayload,
      parseBrainProseOutput, mergeBrainPayload, createDefaultState, createDefaultApiSettings,
      incrementShownSparks, validateAndSanitizeSyncResult, applySyncResult,
      evaluateBrainWakeup, compileAdvisoryCompass
    };
  })();
`, "agency:browser-probe");
  return vm.runInNewContext(probe, { console }, { timeout: 5000 });
}

// A emits an unminified UTF-8 bundle. Read the values of its named constants
// from that build and replace complete quoted literals only. Fail on drift.
export function deriveAgencyScript(control, draft = 1) {
  const { spec: variant, lines: newLines, prepare, install } = getDraft(draft);
  const source = prepare(control.content);
  const { spec, lines } = probeBrowserScript(source);
  const info = [
    variant.summary,
    "导入前先关闭其他 NDE 脚本。仅启用一份，用新档或副本试玩。回退时关掉本稿，重新启用 A 并恢复原档。",
  ].join("\n");
  if (!control.content.startsWith(`/* NDE ${spec.versionTag} `) || spec.id !== "v5-composition") {
    throw new Error("对照必须来自 v5-composition 的酒馆包");
  }
  let content = source.slice(source.indexOf("\n"));
  let block = spec.systemBlock;
  for (const [key, value] of Object.entries(newLines)) {
    block = replaceExactOnce(block, lines[key], value, key);
    content = replaceExactOnce(content, JSON.stringify(lines[key]), JSON.stringify(value), key);
  }
  for (const [key, value] of Object.entries(variant)) {
    // Variant id occurs in the spec and both wrappers. Version occurs in
    // the spec and twice in NDE_DISPLAY_VERSION. All other fields are unique.
    const count = key === "id" || key === "versionTag" ? 3 : 1;
    const parts = content.split(JSON.stringify(spec[key]));
    if (parts.length !== count + 1) throw new Error(`A 脚本标识或字段已变更 ${key}`);
    content = parts.join(JSON.stringify(value));
  }
  content = `/* NDE ${variant.versionTag} · ${variant.id} + live_scene */${content}`;
  if (install) content = install(content);
  const candidate = probeBrowserScript(content);
  if (candidate.spec.systemBlock !== block ||
      Object.entries(variant).some(([key, value]) => candidate.spec[key] !== value)) {
    throw new Error("酒馆脚本中未找到预期的完整候选");
  }
  return { ...control, id: variant.scriptId, name: variant.scriptName, content, info };
}

export async function buildAgencyPair(outputDir, draft = 1) {
  const { spec } = getDraft(draft);
  const dir = path.resolve(outputDir);
  // Check existing parents before creating directories, including symlinks.
  let parent = dir;
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  const relative = path.relative(fs.realpathSync(REPO_ROOT),
    path.resolve(fs.realpathSync(parent), path.relative(parent, dir)));
  if (!relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep))) {
    throw new Error("请指定仓库外的输出目录");
  }

  const controlPath = path.join(dir, "NDE-control-v5-composition-live-scene.json");
  const candidatePath = path.join(dir, `NDE-${spec.id}-live-scene.json`);
  for (const file of [controlPath, candidatePath]) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error(`输出路径不是独立文件 ${file}`);
  }

  // A's default candidate is this round's control. Its --mode=control
  // would instead build the older v5-choice.
  const control = await buildCompositionPlaytestBundle({ mode: "candidate", outPath: controlPath });
  const candidate = deriveAgencyScript(JSON.parse(fs.readFileSync(controlPath, "utf8")), draft);
  const json = JSON.stringify(candidate, null, 2);
  fs.writeFileSync(candidatePath, json);
  return {
    control: { path: controlPath, sha256: control.sha256 },
    candidate: { path: candidatePath, sha256: createHash("sha256").update(json).digest("hex") },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const draft = process.argv.length === 3 ? 1 :
    [...drafts.keys()].find(n => process.argv.length === 4 && process.argv[3] === `--draft=${n}`);
  if (!draft) throw new Error("用法 node scripts/agency-playtest/build-agency-playtest.mjs <仓库外目录> [--draft=2|--draft=3|--draft=4|--draft=5|--draft=6]");
  console.log(await buildAgencyPair(process.argv[2], draft));
}
