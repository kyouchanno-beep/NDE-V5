import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const shared = join(root, "nde-v5");
const editions = {
  next8: { suffix: "next.8-sync1-pause1-account1", label: "独立编排试验 · 用量与暂停验证" },
  playtest2: { suffix: "playtest2-sync1-pause1-account1", label: "世界绘卷与史官 · 用量与暂停验证" },
  standard: { suffix: "", label: "世界绘卷与史官" },
  atlas: { suffix: "atlas", label: "本地绘卷版" },
  chronicle: { suffix: "chronicle", label: "绘卷整理版" },
};
const version = "5.4.0";

// Link the shared panel to the V5.4 controller and
// selectors. All links bind whole TS modules. No source or bundle is rewritten.
function selectEdition(mode) {
  return {
    name: "nde-v54",
    setup(es) {
      const destinations = new Map();
      function link(from, specifier, to) {
        destinations.set(from + "#" + specifier, join(here, to + ".ts"));
      }
      for (const name of ["firewall", "funnel", "ledger", "state", "llm"]) {
        link(join(shared, "ui.ts"), "./" + name, name);
      }
      link(join(root, "scripts/curator-scroll/source.ts"), "../../nde-v5/harvester", "harvester");
      if (mode === "playtest2") {
        link(join(here, "ui.ts"), "./reader", "companion");
        link(join(here, "orchestrator.ts"), "./edition", "../book/runtime");
      } else if (mode !== "standard") {
        link(join(here, "ui.ts"), "./reader", "atlas-reader");
        link(join(here, "orchestrator.ts"), "./edition", mode);
        link(join(here, "atlas-reader.ts"), "./edition", mode);
      }
      es.onResolve({ filter: /^\.\.?\// }, ({ importer, path }) => {
        const destination = destinations.get(importer + "#" + path);
        if (destination) return { path: destination };
      });
    },
  };
}

function checkInputs(inputs, mode) {
  const patterns = [
    /^nde-v54\/[\w-]+\.ts$/,
    /^nde-v5\/[\w-]+\.ts$/,
    /^scripts\/curator-live\/(?:trace|visibility)\.ts$/,
    /^scripts\/curator-world\/(?:runtime|delivery|period|retention|world)\.ts$/,
    /^scripts\/curator-scroll\/[\w-]+\.ts$/,
    /^curator\/isolation\.ts$/,
  ];
  if (mode !== "standard") patterns.push(
    /^scripts\/world-atlas\/[\w-]+\.ts$/,
    /^scripts\/atlas-ui\/(?:style|view)\.ts$/,
    /^scripts\/chronicle-54\/safe-scroll\.ts$/,
  );
  if (mode === "playtest2") patterns.push(
    /^book\/(?:runtime|(?:ui|data|reader)\/[\w-]+)\.ts$/,
    /^scripts\/chronicle-54\/(?:sources|safe-scroll)\.ts$/,
  );
  if (mode === "chronicle") patterns.push(/^scripts\/chronicle-54\/[\w-]+\.ts$/);
  const unexpected = inputs.filter(name =>
    !patterns.some(p => p.test(name)) ||
    name === "nde-v5/orchestrator.ts" || name === "nde-v5/index.ts" ||
    (mode === "standard" && /^nde-v54\/atlas/.test(name)) ||
    (mode !== "chronicle" && /^nde-v54\/chronicle/.test(name))
  );
  if (unexpected.length) throw Error("包内有未授权的源码模块 " + unexpected.join(", "));
  const required = ["nde-v54/index.ts", "nde-v54/orchestrator.ts", "nde-v54/ui.ts",
    mode === "playtest2" ? "nde-v54/companion.ts" : mode === "standard" ? "nde-v54/reader.ts" : "nde-v54/atlas-reader.ts",
    mode === "playtest2" ? "book/runtime.ts" : mode === "standard" ? "nde-v54/edition.ts" : `nde-v54/${mode}.ts`];
  for (const name of required) if (!inputs.includes(name)) throw Error("包内缺少 " + name);
}

export async function buildPackage(mode = "standard") {
  if (!Object.hasOwn(editions, mode)) throw Error("无法识别的版本 " + mode);
  const { label, suffix } = editions[mode];
  const tag = version + (suffix ? "-" + suffix : "");
  // Select the tested reader and its hooks together, including for the
  // unsuffixed product. Only next8 opts in to the alternate writer.
  const base = mode === "next8" || mode === "standard" ? "playtest2" : mode;
  const plugins = [selectEdition(base)];
  if (mode === "next8") plugins.push((await import("../scripts/next8/edition.mjs")).next8());
  const result = await build({
    absWorkingDir: root,
    entryPoints: [join(here, "index.ts")],
    plugins,
    define: { __NDE_BUILD_VERSION__: JSON.stringify(tag) },
    banner: { js: `/* NDE 故事生态 · v${tag} · ${label} */` },
    bundle: true, treeShaking: true, minify: false, write: false, metafile: true,
    format: "iife", platform: "browser", target: "es2020", charset: "utf8", legalComments: "none",
  });
  const inputs = Object.keys(result.metafile.inputs).sort();
  checkInputs(inputs, base);
  if (result.outputFiles.length !== 1 || Object.values(result.metafile.outputs).some(o => o.imports.length)) {
    throw Error("脚本必须是独立文件");
  }
  const script = {
    type: "script",
    enabled: false,
    name: `NDE 故事生态 (V${tag} · ${label})`,
    id: mode === "next8" ? "nde_v5_story_ecology_engine_next8" : mode === "playtest2" ? "nde_v5_story_ecology_engine_beta" : "nde_v5_story_ecology_engine" + (suffix ? "_" + suffix : ""),
    info: mode === "next8"
      ? `NDE V${tag}。独立试验编剧开卷与重编，含用量与结算修订。暂停本聊天会中止当前编排与场记，已发送的请求仍可能计费。保留 Playtest 2 的世界绘卷与史官整理，未接入场外推演。先备份并在新聊天或副本试用，停用其它 NDE 后只开启这一份。模型调用会产生费用。`
      : mode === "standard"
      ? `NDE V${tag} ${label}。备份聊天与设置，停用旧版、等保存并刷新，另开新聊天或从选中的末条另开分支。确认已换档，只启用这一份。核对当前酒馆账号的编剧和场记配置。仅保存在浏览器的旧接口需重填。暂停会中止当前编排和场记，已发请求仍可能计费。自动重写接手太晚可能重复计费。阅读绘卷不请求模型。史官整理使用编剧接口，可能另计费用，自动整理默认关闭。`
      : mode === "playtest2"
      ? `NDE V${tag} ${label}。在设置的用量与日志查看发起次数、场记结算和总编剧调度。暂停本聊天会中止当前编排与场记，已发送的请求仍可能计费。请先备份聊天和设置，关闭旧 NDE，只启用这一份。开启 Auto Rewrite 自动重写时，给原稿预留 2 秒。重写启动过晚仍可能重复计费。打开第三页「世界绘卷」不调用模型，主动请史官整理会使用编剧接口，可能另计费用。`
      : `NDE V${tag} ${label}${suffix ? "（内部试验）" : ""}。先备份聊天与设置，同一时间只启用一个版本。初次使用到「设置」核对两路模型。`,
    button: { enabled: true, buttons: [{ name: "NDE", visible: true }] },
    data: {},
    export_with: { data: true, button: true },
    content: result.outputFiles[0].text,
  };
  const json = JSON.stringify(script, null, 2) + "\n";
  return { script, inputs, json, filename: `NDE-V${tag}.json`,
    sha256: createHash("sha256").update(json).digest("hex") };
}

function outputDirectory(dir) {
  const target = resolve(dir);
  let ancestor = target;
  while (!existsSync(ancestor)) {
    if (dirname(ancestor) === ancestor) throw Error("找不到构建目录所在的文件系统");
    ancestor = dirname(ancestor);
  }
  const dest = resolve(realpathSync(ancestor), relative(ancestor, target));
  const rel = relative(realpathSync(root), dest);
  if (!(isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep))) throw Error("请指定仓库外的构建目录");
  mkdirSync(dest, { recursive: true });
  return dest;
}

export async function writePackages(dir, modes) {
  // Keep the comparison packages at the project root immutable.
  if (dir === undefined) throw Error("请指定仓库外的构建目录");
  const dest = outputDirectory(dir);
  for (const mode of modes) {
    const { filename, json, sha256 } = await buildPackage(mode);
    const path = join(dest, filename);
    try {
      writeFileSync(path, json, { encoding: "utf8", flag: "wx" });
    } catch (err) {
      if (err.code !== "EEXIST" || !lstatSync(path).isFile() || readFileSync(path, "utf8") !== json) {
        throw err;
      }
    }
    console.log(sha256, path);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const release = args[0] === "--release";
  const [dir, ...rest] = release ? args.slice(1) : args;
  if (dir?.startsWith("--") || rest.length) {
    throw Error("用法：node nde-v54/build.mjs [--release] 仓库外目录");
  }
  await writePackages(dir, [release ? "standard" : "playtest2"]);
}
