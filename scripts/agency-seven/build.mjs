import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { probeBrowserScript, buildAgencyPair } from "../agency-playtest/build-agency-playtest.mjs";
import { sixthSpec } from "../agency-playtest/sixth.mjs";
import { deriveWorld } from "../curator-world/build.mjs";
import { REPO_ROOT, replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { arrangeSeventh, seventhTail } from "./arrangement.mjs";

export const sevenSpec = {
  id: "v5-agency-7",
  versionTag: "5.4.0-agency-draft7",
  scriptId: "nde_v5_agency_playtest_draft7",
  scriptName: "NDE 故事生态 (编排七稿)",
  shortLabel: "编排七稿 · 旁人先走了一步",
  summary: "独立试玩。人物各有打算，给玩家留出亲自参与的机会。无新增推演。重编仍可能把本聊天的旧楼原文（含玩家输入）随请求发送给配置的 Brain 服务。",
  userTailReplacement: seventhTail,
};

export function identify(js, before, after) {
  let src = replaceExactOnce(js,
    `/* NDE ${before.versionTag} · ${before.id} + live_scene */`,
    `/* NDE ${after.versionTag} · ${after.id} + live_scene */`, "seven:header");
  for (const [key, value] of Object.entries(after)) {
    if (before[key] === value) continue;
    const parts = src.split(JSON.stringify(before[key]));
    if (parts.length !== (key === "id" || key === "versionTag" ? 4 : 2))
      throw Error("编排稿标识或模板变化 " + key);
    src = parts.join(JSON.stringify(value));
  }
  return src;
}

// Reuse world five's *disabled* path for saves that already contain NPC moves.
// Nothing can opt in, dispatch a survey, or forward pending suggestions here.
function previousMoves() {
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: REPO_ROOT, bundle: true, write: false, metafile: true,
    platform: "browser", target: "es2020", charset: "utf8", format: "iife",
    globalName: "ndePrior",
    stdin: {
      resolveDir: REPO_ROOT,
      contents: `
        import { prepare, attach } from "./scripts/curator-world/runtime";
        export function resume(session, ctx, system, user, tail) {
          if (!session.state.macro.curatorWorld) return user;
          const ticket = prepare(session, ctx);
          return ticket && !ticket.enabled && ticket.prior
            ? attach(session, ctx, ticket, system, user, tail) : user;
        }`,
    },
  });
  const allowed = new Set(["<stdin>", "scripts/curator-live/visibility.ts",
    ...["runtime", "world", "period", "delivery", "retention"].map(m => "scripts/curator-world/" + m + ".ts")]);
  if (Object.keys(metafile.inputs).some(k => !allowed.has(k))) throw Error("意外的旧档读取依赖");
  // Keep the outer browser entry unambiguous for probeBrowserScript.
  return outputFiles[0].text.replace(/\n}\)\(\);\n$/, "\n  })();\n");
}

export function packCandidate(source, spec, content) {
  const actual = probeBrowserScript(content).spec;
  if (Object.entries(spec).some(([k, v]) => actual[k] !== v))
    throw Error("编排候选标识与脚本不一致");
  return {
    ...source, content, enabled: false, id: spec.scriptId, name: spec.scriptName,
    info: spec.summary + "\n请用新档或副本，同时只开一份 NDE。回退请关闭本稿并恢复原档与原脚本。",
  };
}

export function deriveSeven(six) {
  if (six.id !== sixthSpec.scriptId || probeBrowserScript(six.content).spec.id !== sixthSpec.id)
    throw Error("请从独立编排六稿构建");
  let js = identify(arrangeSeventh(six.content), sixthSpec, sevenSpec);
  const patch = (key, a, b) => { js = replaceExactOnce(js, a, b, "seven:" + key); };
  const marker = "  var curatorLiveSix = ((host) => {";
  patch("entry", marker, previousMoves() + "\n" + marker);
  const start = "let earlyReturnEmit = false;\n      const profile = this.apiSettings.brain;";
  patch("start", start, "let hasPriorMoves = false;\n      " + start);
  const tick = "userPrompt = curatorLiveSix.curatorTick(this, hCtx, systemPrompt, userPrompt, COMPOSITION_CANDIDATE_SPEC.userTailReplacement);";
  patch("moves", tick, `const beforeMoves = userPrompt;
          userPrompt = ndePrior.resume(this, hCtx, systemPrompt, userPrompt, COMPOSITION_CANDIDATE_SPEC.userTailReplacement);
          hasPriorMoves = beforeMoves !== userPrompt;
          ${tick}`);
  const preview = "const userPreview = userPrompt.length > 2800 ?";
  patch("preview", preview, 'const userPreview = hasPriorMoves ? "本次含幕后推演，已省略输入预览" : userPrompt.length > 2800 ?');
  return packCandidate(six, sevenSpec, js);
}

// buildAgencyPair has already checked the real parent directory and ensures
// it is outside the repository. Never follow a pre-existing output alias.
export function writeArtifact(dir, leaf, body) {
  const file = path.join(dir, leaf);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("目标应为独立文件");
  fs.writeFileSync(file, body);
  return file;
}

export async function buildSeven(dir) {
  const pair = await buildAgencyPair(dir, 6);
  const six = JSON.parse(fs.readFileSync(pair.candidate.path, "utf8"));
  const candidate = deriveSeven(six);
  const control = deriveWorld(six);
  const out = path.dirname(pair.candidate.path);
  return {
    six: pair.candidate.path,
    control: writeArtifact(out, "NDE-v5-world-5.json", JSON.stringify(control, null, 2)),
    seven: writeArtifact(out, "NDE-v5-agency-7.json", JSON.stringify(candidate, null, 2)),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildSeven(process.argv[2]));
}
