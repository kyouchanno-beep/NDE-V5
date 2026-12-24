import { buildSync } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildAgencyPair, probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { arrangeWorld } from "./arrangement.mjs";
import { sixthSpec } from "../agency-playtest/sixth.mjs";
import { REPO_ROOT, replaceExactOnce } from "../composition-playtest/transforms.mjs";

const spec = {
  id: "v5-world-4",
  versionTag: "5.4.0-world-draft4",
  scriptId: "nde_v5_world_trial_4",
  scriptName: "NDE 故事生态 (编排六稿 + 世界推演四稿)",
  shortLabel: "世界四稿 · 他们各自办的事，改变了谁的选择",
  summary:
    "独立试玩副本。魔杖 → 世界绘卷 → 人物图谱。世界推演默认关，开启后使用 Brain 接口，可能产生额外费用。",
};
function bundle() {
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: REPO_ROOT,
    write: false,
    metafile: true,
    bundle: true,
    format: "iife",
    globalName: "ndeWorld",
    platform: "browser",
    charset: "utf8",
    target: "es2020",
    stdin: {
      resolveDir: REPO_ROOT,
      contents: `
      export {division} from "./scripts/curator-world/world";
      export {prepare,after,cancel,attach} from "./scripts/curator-world/runtime";
      export {mount} from "./scripts/curator-world/graph";`,
    },
  });
  const allowed = [
    "<stdin>",
    "scripts/curator-world/graph.ts",
    "scripts/curator-world/runtime.ts",
    "scripts/curator-world/period.ts",
    "scripts/curator-world/retention.ts",
    "scripts/curator-world/delivery.ts",
    "scripts/curator-world/world.ts",
    "scripts/curator-live/visibility.ts",
  ];
  if (Object.keys(metafile.inputs).some((k) => !allowed.includes(k))) throw Error("意外的世界推演包依赖");
  return outputFiles[0].text.replace(/\n}\)\(\);\n$/, "\n  })();\n");
}
export function deriveWorld(six) {
  let src = six.content;
  if (six.id !== sixthSpec.scriptId || probeBrowserScript(src).spec.id !== sixthSpec.id)
    throw Error("必须从独立编排六稿生成");
  for (const [key, value] of Object.entries(spec)) {
    const parts = src.split(JSON.stringify(sixthSpec[key]));
    if (parts.length !== (key === "id" || key === "versionTag" ? 4 : 2)) throw Error("六稿标识已变化 " + key);
    src = parts.join(JSON.stringify(value));
  }
  const patch = (key, a, b) => {
    src = replaceExactOnce(src, a, b, "world:" + key);
  };
  patch(
    "header",
    `/* NDE ${sixthSpec.versionTag} · ${sixthSpec.id} + live_scene */`,
    `/* NDE ${spec.versionTag} · ${spec.id} + live_scene */`,
  );
  src = arrangeWorld(src);
  const marker = "  var curatorLiveSix = ((host) => {";
  patch("entry", marker, bundle() + "\n" + marker);
  const reader = "if (book) bindReader(doc, dialog, book, check);";
  patch(
    "graph",
    reader,
    `if (book) {
      bindReader(doc, dialog, book, check);
      ndeWorld.mount(dialog,book,check,ui.orch);
    }`,
  );
  const start = "let earlyReturnEmit = false;\n      const profile = this.apiSettings.brain;";
  patch("start", start, "let worldTicket, worldAttached = false;\n      " + start);
  const needle =
    "userPrompt = curatorLiveSix.curatorTick(this, hCtx, systemPrompt, userPrompt, COMPOSITION_CANDIDATE_SPEC.userTailReplacement);";
  patch(
    "capture",
    `if (kind === "brain_tick") {
          ${needle}`,
    `worldTicket = ndeWorld.prepare(this,hCtx);
        if (worldTicket?.enabled && profile.provider !== "st_fallback") systemPrompt += "\\n\\n" + ndeWorld.division;
        if (kind === "brain_tick") {
          const beforeWorld = userPrompt;
          userPrompt = ndeWorld.attach(this,hCtx,worldTicket,systemPrompt,userPrompt,COMPOSITION_CANDIDATE_SPEC.userTailReplacement);
          worldAttached = userPrompt !== beforeWorld;
          ${needle}`,
  );
  // An uncommitted suggestion must not be copied from the Tick tail into a
  // durable debug log, including the failed-request branch.
  patch("private-preview",
    "const userPreview = userPrompt.length > 2800 ?",
    'const userPreview = worldAttached ? "本次含幕后推演，已省略输入预览" : userPrompt.length > 2800 ?');
  const result = "return outcome.accepted;";
  patch(
    "dispatch",
    result,
    `if (outcome.accepted && worldTicket) {
        void ndeWorld.after(this,hCtx,worldTicket,{callLlmApi,resolveHostFetch,checkCircuitBreaker,saveFloorCheckpoint});
      }
      ${result}`,
  );
  const forget = "curatorLiveSix.forget(this);";
  patch("cancel", forget, forget + '\n        ndeWorld.cancel(this,reason !== "history_mutated");');
  const stop = "abortActiveTask() {";
  patch("stop", stop, stop + "\n      ndeWorld.cancel(this);");
  const disable = "setEnabled(enabled) {\n      this.state.enabled = enabled;";
  patch("disable", disable, disable + "\n      if (!enabled) ndeWorld.cancel(this,true);");
  if (probeBrowserScript(src).spec.id !== spec.id) throw Error("构建标识错误");
  return {
    ...six,
    id: spec.scriptId,
    name: spec.scriptName,
    enabled: false,
    content: src,
    info:
      spec.summary +
      "\n请使用副本，同时只开一份 NDE。刷新或切换聊天后需重新开启世界推演。回退请恢复原档和六稿。",
  };
}

export async function buildWorld(dir) {
  const pair = await buildAgencyPair(dir, 6);
  const world = deriveWorld(JSON.parse(fs.readFileSync(pair.candidate.path, "utf8")));
  const target = path.join(path.dirname(pair.candidate.path), "NDE-v5-world-4.json");
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("目标应为独立文件");
  fs.writeFileSync(target, JSON.stringify(world, null, 2));
  return { six: pair.candidate.path, world: target };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildWorld(process.argv[2]));
}
