import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { buildSeven, deriveSeven, sevenSpec } from "./build.mjs";
import { seventhTail } from "./arrangement.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-seven-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const paths = await buildSeven(dir);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const six = read(paths.six), control = read(paths.control), pack = read(paths.seven);
const rt = probeBrowserScript(pack.content), five = probeBrowserScript(control.content);

test("七稿独立派生，重建的旧稿不含新任务，锚点漂移停止编译", () => {
  assert.equal(pack.enabled, false);
  assert.equal(pack.id, sevenSpec.scriptId);
  assert.equal(rt.spec.versionTag, sevenSpec.versionTag);
  assert.deepEqual(pack.button, six.button);
  assert.deepEqual(pack.data, six.data);
  assert.ok(!control.content.includes(seventhTail) && !six.content.includes(seventhTail));
  assert.ok(!pack.content.includes("ndeWorld.after") && !pack.content.includes("recordAtlas("));
  assert.throws(() => deriveSeven(control));
  assert.throws(() => deriveSeven({ ...six, content: six.content.replace("哪件远处的事仍值得牵挂", "漂移") }), /锚点/);
});

for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"]) {
  test(entry + " 真实工具请求用同一批材料另排，保留玩家原话和打回，Sync 与五稿一致", () => {
    const tick = entry === "buildBrainTickPrompt";
    const input = "“站到受影响的人那边”，这是我在信里看到的。";
    const ctx = context(input, "书桌上摊着一叠信。");
    for (const rejected of [false, true]) {
      const s = rt.createDefaultState(ctx.chatBindingKey);
      s.macro.initialized = tick;
      s.macro.lastBrainFloor = tick ? 2 : 0;
      if (tick) s.macro.backstageVault = "行会只肯送还原件。";
      const reason = "别安排会长登门";
      if (rejected) {
        s.macro.pendingRejectedReplan = true;
        s.macro.rejectedDrafts = [{ summary: "登门", reason, floor: 4, timestamp: 1 }];
      }
      const prompt = rt[entry](ctx, s);
      const body = rt.buildProviderRequestBody({
        profile: { provider: "openai", model: "fixture" },
        ...prompt, expectJson: false, useArmor: true,
      });
      assert.equal(body.tool_choice.function.name, "nde_deliver_result");
      const text = body.messages.find((m: { role: string }) => m.role === "tool").content;
      assert.ok(text.includes(input));
      assert.equal(text.split(rt.spec.systemBlock).length, 2);
      for (const part of ["用同一批人和条件另排一次", "从那里倒推欠缺的条件", "各凭所知和本事",
        "过程也能只属于这两个人", "依赖回应的都作设想", "下一场预支回应", "值得再去亲历的局面",
        "只用换种回应也有用的公开依据", seventhTail]) assert.ok(text.includes(part), part);
      // A rejected plan must never invite the model to revive that promise.
      assert.equal(text.includes("对照上回想让人期待的事"), tick && !rejected);
      assert.equal(text.includes("已有篇章，找眼下仍能由人做出差别的地方"), !tick && !rejected);
      assert.equal(text.includes(tick ? "本次任务【中盘改道重编】" : "本次任务【开卷改道重编】"), rejected);
      assert.equal(text.includes(reason), rejected);
      assert.equal(text.includes("行会只肯送还原件"), tick);
      assert.ok(!prompt.systemPrompt.includes("先替人物想出值得玩家接手"));
      assert.deepEqual(structuredClone(rt.buildSyncPrompt(ctx, s)), structuredClone(five.buildSyncPrompt(ctx, s)));
    }
  });
}

// These are hand-authored storyboards. Check what the shipped parser,
// state machine and firewall do with them, not the creativity of any model.
const draft = "若空船过了，船东或许会拿它来压价。";
const horizon = "满载粮船能否独自进港，仍取决于内湾水深和担保。";
const hidden = "船东想借艇位辨认险滩，卢闻还不知道水手报了什么。";
const opportunity = "救生艇分守险处，图钱尚未过秤，船东忽然让没拿图的空船先开。";
const stance = "师父肯救人，没答应替人引航。";
const parallel = "铸字铺开放旧版藏品。";
const scene = (long: string, now: string, privateLine: string, front: string, tie = "师父允许我坐她的小艇。") =>
`===【导演便签】===
卷名：港口
潮汐：涨潮发酵
当前主调：春汛试航。
===【后台底牌与后手】===
①【题材底色与红线】：引水行靠手艺吃饭。
②【远景主轴与长期关系】：${long}
③【当前中观一幕与选定局面】：${now}
④【各方力场、热账与演化条件】：${privateLine}
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：看热闹的兴致。
关系与分寸：${tie}
世界重力：
${front || "- 暂无新切口"}`;
const init = draft + "\n" + scene(horizon, "图已印好，整批印本尚未成交。", hidden,
  `1. ${opportunity}｜适用时机：两船仍在港外｜角色当下态度：${stance}
2. ${parallel}｜适用时机：到了铸字铺｜角色当下态度：老板愿借人看。`);
const start = merge(rt, rt.createDefaultState("test"), init, 6);
const [spark] = start.macro.sparks;
function settle(mode: string, fact: string) {
  const next = rt.incrementShownSparks(start, [spark.id], 7);
  const sync = rt.validateAndSanitizeSyncResult({
    fact_line: fact, next_stage_mode: mode,
    d0_pick_ids: mode === "play_picks" ? [spark.id] : [],
    ...(mode === "replan_urgent" ? { expired_spark_ids: [spark.id] } : { in_progress_spark_ids: [spark.id] }),
  }, { knownSparkIds: next.macro.sparks.map((s: { id: string }) => s.id) });
  assert.ok(sync.ok);
  return rt.applySyncResult(next, sync.value, 8, 0, 4).state;
}

test("只递当前能遇见的变化，保留角色分寸，续演不重播。与五稿同状态下台前全文和扫描材料相同", () => {
  assert.equal(start.macro.sparks.length, 2);
  assert.ok(start.macro.latestBrainNotes.includes(draft));
  assert.ok(start.macro.backstageVault.includes(horizon));
  for (const mode of ["start", "play_picks", "climax_blank", "live_scene"]) {
    const state = mode === "start" ? start : settle(mode, "船东向外海打了旗号。");
    for (const d0PressureMode of ["auto", "guided", "assertive", "subtle"]) {
      const d0 = rt.compileAdvisoryCompass(state, { d0PressureMode, d0MaxPlotSparks: 2 });
      assert.deepEqual(structuredClone(d0),
        structuredClone(five.compileAdvisoryCompass(state, { d0PressureMode, d0MaxPlotSparks: 2 })));
      assert.equal(d0.d0Text.includes(opportunity), mode === "start");
      assert.equal(d0.d0Text.includes(stance), mode === "start" || mode === "play_picks");
      for (const line of [draft, hidden, horizon, parallel]) {
        assert.ok(!d0.d0Text.includes(line) && !d0.d0CuesText.includes(line));
        assert.ok(!pack.content.includes(line));
      }
    }
  }
});

for (const [label, user, result, next, premise] of [
  ["持续追查", "我上救生艇看看。", "师父载我出发，舵手紧盯着白艇。", "舵手追着白艇转舵。", "船东等舵手回报。"],
  ["改办法", "空船算什么，有种装满了走。", "船东真让人搬货上船。", "卢闻要先量满载时的吃水。", "空船试验搁置。"],
  ["拒绝离开", "我不管了，回家。", "我离港了，没答应替人引航。", "", "货还没有运到。"],
]) {
  test(label + "，重编请求同时有旧局与实演，撤下旧路，后续按新五区接手", () => {
    const state = settle("replan_urgent", result);
    const msg = rt.buildBrainTickPrompt(context(user, result, "港口试航。", 8), state).userPrompt;
    for (const t of [horizon, hidden, user, result]) assert.ok(msg.includes(t), t);
    assert.ok(!msg.includes(draft));
    const updated = merge(rt, state, scene("商会还没作价。", result, premise,
      next && `1. ${next}｜适用时机：尚在船边｜角色当下态度：试航仍可取消。`), 8);
    const d0 = rt.compileAdvisoryCompass(updated);
    assert.equal(d0.selectedSparkIds.length, next ? 1 : 0);
    if (next) assert.ok(d0.d0Text.includes(next));
    for (const t of [opportunity, stance, draft, hidden, premise]) assert.ok(!d0.d0Text.includes(t));
    const later = rt.buildBrainTickPrompt(context("后来呢？", "太阳落下。", "港口试航。", 12), updated).userPrompt;
    assert.ok(later.includes(result) && later.includes(premise));
    assert.ok(!later.includes(horizon));
  });
}

test("两个人的玩法今天就成立。正文只收到共同经历和她的主意，不提前演完回应", () => {
  const shared = "两人以前常在小厨房跳舞，副歌时会停下来。";
  const offer = "空客厅里，阿棠用胶带贴出冰箱的位置，分给对方一只耳机。";
  const hope = "她盼着这次也有那段停顿。";
  const later = "倘若两人更喜欢跳开来，阿棠可以考虑换张折叠桌。";
  const state = merge(rt, rt.createDefaultState("test"), later + "\n" +
    scene("新居要一起布置。", "家具明天到。", hope,
      `1. ${offer}｜适用时机：一起看新居｜角色当下态度：阿棠想试试客厅够不够跳舞。`, shared), 6);
  const { d0Text } = rt.compileAdvisoryCompass(state);
  assert.ok(d0Text.includes(offer) && d0Text.includes(shared));
  assert.ok(!d0Text.includes(hope) && !d0Text.includes(later));
  assert.ok(!pack.content.includes(offer));
});
