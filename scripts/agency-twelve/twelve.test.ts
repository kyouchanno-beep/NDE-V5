import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import type { NdeV5State } from "../../nde-v5/types";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildTwelve, deriveTwelve, twelveSpec, twelveAtlasSpec } from "./build.mjs";
import { twelfthTail } from "./arrangement.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-twelve-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const files = await buildTwelve(dir);
function load(path: string) {
  const pack = JSON.parse(readFileSync(path, "utf8"));
  return { pack, rt: probeBrowserScript(pack.content) };
}
const pairs = [
  { before: load(files.eleven), now: load(files.twelve), spec: twelveSpec },
  { before: load(files.elevenAtlas), now: load(files.twelveAtlas), spec: twelveAtlasSpec },
];

type Runtime = ReturnType<typeof probeBrowserScript>;
const key = "fixture::test";
const empty = (rt: Runtime) => rt.createDefaultState(key);
const compile = (rt: Runtime, state: NdeV5State, latestUserInput = "") =>
  rt.compileAdvisoryCompass(state, { d0MaxPlotSparks: 2, latestUserInput });
const ctx = context("回去看看。", "门卫开了门。", "这是旧泳池开放的最后一晚。");

// These are alternative human-written submissions. The parser can carry the
// useful one. It cannot tell them apart on literary merit or fix the bad one.
const swimming = {
  opening: "周教练翻开旧成绩册，各人按当年最好成绩错开发令，最快的严冬这回最后追。她来找老队友算时差。",
  premise: "老队员还在池边，旧成绩册在教练手里",
  stance: "严冬已说过想跟老队友并排游一程，周教练盼着拍下一起到边的照片。",
  closed: "教练照旧成绩发令。苏乐下水，严冬追上后改游仰泳，大家同时摸边合影。",
  plan: "若追上太早，她可能翻身改游仰泳。还不知苏乐是否下水。",
};
const painting = {
  opening: "画铺有亲笔保单。柳先生嫌画里的渡客没船，向掌柜借笔要补一条。掌柜磨墨，买主正往回收画轴。",
  premise: "原画仍在柜上，双方未退货",
  stance: "柳先生替别人添笔一向要另署日期。买主已经开口要退钱。",
  closed: "柳先生画船署上今天的日期，买主据此逼掌柜全额退款。",
  plan: "掌柜想借名家落款抬价。买主若先收画，添船便无从说起。",
};
type Scene = typeof swimming;
const hidden = "徒弟其实早已私下离城。";
const parallel = "街坊在为老字号的新门面凑份子。";
function offer(scene: Pick<Scene,"opening" | "premise" | "stance">, cue = scene.opening) {
  return `1. ${cue}｜适用时机：${scene.premise}｜角色当下态度：${scene.stance}`;
}
function result(cards: string, plan: string, secret = hidden) {
  return `===【导演便签】===
卷名：故地
潮汐：涨潮发酵
当前主调：熟人各有打算
===【后台底牌与后手】===
①【题材底色与红线】：小镇生活。
②【远景主轴与长期关系】：故人重逢。
③【当前中观一幕与选定局面】：${plan}
④【各方力场、热账与演化条件】：${secret}
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：安静。
关系与分寸：彼此相识。
${cards || "- 暂无新切口"}`;
}
function init(rt: Runtime, scene: Scene = swimming, cue = scene.opening): NdeV5State {
  return merge(rt, empty(rt), result(offer(scene, cue), scene.plan), 6);
}
function settle(rt: Runtime, state: NdeV5State, fields: object) {
  const checked = rt.validateAndSanitizeSyncResult(fields, {
    knownSparkIds: state.macro.sparks.map(s => s.id),
  });
  assert.ok(checked.ok, checked.reason);
  return rt.applySyncResult(state, checked.value, 8, 0, 4, {replyInputFloors: [7]}).state as NdeV5State;
}

test("从两个十一稿生成独立停用包，错版和模板漂移拒绝构建，运行提示不带示范故事", () => {
  for (const {now, before, spec} of pairs) {
    assert.equal(now.rt.spec.id, spec.id);
    assert.equal(now.pack.id, spec.scriptId);
    assert.equal(now.pack.enabled, false);
    assert.notEqual(now.pack.id, before.pack.id);
    assert.deepEqual(now.pack.button, before.pack.button);
    assert.equal(now.pack.content.includes("curatorLiveSix.recordAtlas(this);"), spec === twelveAtlasSpec);
    for (const fixture of ["严冬这回", "渡客没船", "周教练", hidden, parallel, swimming.closed, painting.closed]) {
      assert.ok(!now.pack.content.includes(fixture));
    }
    assert.throws(() => deriveTwelve(now.pack), /十一稿/);
    const drift = before.pack.content.replace("第一阶段草稿写定后，立刻从", "意外漂移");
    assert.throws(() => deriveTwelve({...before.pack, content: drift}), /锚点漂移/);
  }
});

test("开局、续编和打回都先创作后取舍。普通输出、工具请求的尾部与三个提供方契约一致", () => {
  for (const {now: {rt}} of pairs) {
    for (const entry of ["buildBrainInitPrompt","buildBrainTickPrompt"] as const) {
      for (const rejected of [false, true]) {
        const s = entry === "buildBrainInitPrompt" ? empty(rt) : init(rt);
        if (rejected) {
          s.macro.pendingRejectedReplan = true;
          s.macro.rejectedDrafts = [{summary:"合影", reason:"不下水", floor:6, timestamp:1}];
        }
        const prompt = rt[entry](ctx, s);
        const [creative, delivery] = prompt.systemPrompt.split("【第二阶段 · 分清眼下可演的事与有条件的后手】");
        assert.ok(creative.includes("若省掉过程直接看结果") && creative.includes("比设想中更早出手"));
        assert.ok(creative.includes("自在相伴也能尽兴") && creative.includes("他照自己的意思去办"));
        for (const fragment of ["还不知道玩家下一句", "代办的经过", "成败看实情", "自行演化或放下",
          "仍会影响此人取舍", "别当实绩", "看点就在办成", "暂无新切口", "不设硬性条数配额"]) {
          assert.ok(delivery.includes(fragment), fragment);
        }
        assert.ok(!delivery.includes("？") && !delivery.includes("忠实转译"));
        assert.equal(prompt.userPrompt.split(twelfthTail).length, 2);
        if (rejected) assert.ok(!prompt.userPrompt.includes(swimming.opening));
        for (const provider of ["openai","gemini","anthropic"]) {
          const opts = {profile:{provider, model:"fixture"}, ...prompt, expectJson:false};
          const plain = rt.buildProviderRequestBody({...opts, useArmor:false});
          assert.ok(!plain.tools && JSON.stringify(plain).includes(twelfthTail));
          const req = rt.buildProviderRequestBody({...opts, useArmor:true});
          const turns = req.messages ?? req.contents;
          const tool = req.tools[0].functionDeclarations?.[0] ?? req.tools[0].function ?? req.tools[0];
          const schema = tool.parameters ?? tool.input_schema;
          assert.equal(tool.name, "nde_deliver_result");
          assert.deepEqual([...schema.required], ["analysis","result"]);
          assert.ok(schema.properties.analysis.description.includes("剧情草稿"));
          assert.ok(schema.properties.result.description.includes("取决于回应的走法留在幕后"));
          assert.ok(JSON.stringify(turns.at(-1)).includes(tool.description));
          assert.ok(tool.description.includes("仍有变数的后续留在底牌"));
          for (const text of ["比设想中更早出手", "还不知道玩家下一句", twelfthTail]) {
            assert.ok(JSON.stringify(turns).includes(text));
            assert.ok(JSON.stringify(plain).includes(text));
          }
          assert.ok(!JSON.stringify(req).includes("compositionDraft"));
        }
      }
    }
  }
});

test("同样的输入，Sync、非编剧任务和旧卡原样保留，预设文字不能激活编剧交稿", () => {
  for (const {before, now: {rt}} of pairs) {
    const s = init(before.rt, painting);
    const sync = rt.buildSyncPrompt(ctx,s);
    assert.equal(JSON.stringify(sync), JSON.stringify(before.rt.buildSyncPrompt(ctx,s)));
    for (const provider of ["openai","gemini","anthropic"]) {
      for (const task of [
        {...sync, expectJson:true},
        {systemPrompt:rt.spec.systemBlock, userPrompt:twelfthTail, expectJson:false},
      ]) {
        const opts = {profile:{provider, model:"fixture"}, ...task, useArmor:true};
        assert.equal(JSON.stringify(rt.buildProviderRequestBody(opts)),
          JSON.stringify(before.rt.buildProviderRequestBody(opts)));
      }
    }
    for (const input of ["我递过保单。","我只是来看看。","算了，走吧。",""]) {
      const old = compile(before.rt,s,input), current = compile(rt,s,input);
      assert.equal(JSON.stringify(current), JSON.stringify(old));
      assert.ok(current.d0CuesText.includes(painting.opening));
    }
  }
});

test("同一手写构思的两种交法都如实送达，模拟不良交稿不靠编译器猜语义修补", () => {
  for (const {now: {rt}} of pairs) {
    for (const scene of [swimming, painting]) {
      for (const text of [scene.opening, scene.closed]) {
        const s = init(rt,scene,text);
        const c = compile(rt,s);
        assert.deepEqual(Array.from(c.selectedSparkIds), [s.macro.sparks[0].id]);
        for (const part of [text, scene.premise, scene.stance]) assert.ok(c.d0CuesText.includes(part),part);
        for (const part of [hidden, scene.plan, twelfthTail]) assert.ok(!c.d0Text.includes(part),part);
        assert.ok(s.macro.backstageVault.includes(scene.plan));
        assert.equal(c.d0CuesText.includes(scene.closed), text === scene.closed);
      }
    }
  }
});

test("我先把收据垫在笔下。继续交锋只保留分寸，重新编排可以换掉原先的办法", () => {
  const input = "把收据垫在笔下，请他写明是哪一年画的。";
  const shift = "苏乐垫上收据。掌柜把刚磨好的砚台端了回去。";
  const revised = "买主翻过柜面上的印泥盒，只求柳先生在收据上按个指印。";
  for (const {now: {rt}} of pairs) {
    const s = init(rt, painting);
    const id = s.macro.sparks[0].id;
    const played = settle(rt, rt.incrementShownSparks(s,[id],8), {
      fact_line: shift, player_stance:"investing", in_progress_spark_ids:[id],
      next_stage_mode:"play_picks", d0_pick_ids:[id],
    });
    const carry = compile(rt,played).d0CuesText;
    assert.ok(carry.includes(painting.stance));
    for (const text of [painting.opening,painting.closed,painting.plan,hidden,shift]) assert.ok(!carry.includes(text));
    const tick = rt.buildBrainTickPrompt(context(input,shift,"画铺当面对质。",8),played);
    for (const text of [input,shift,painting.plan,hidden]) assert.ok(tick.userPrompt.includes(text),text);
    const updated = merge(rt,played,result(offer({
      opening:revised, premise:"收据在柜上，砚台已收回", stance:"买主只认书面的凭据。",
    }),"尚不知先生是否愿意作证。"),8);
    const next = compile(rt,updated);
    assert.ok(next.d0CuesText.includes(revised));
    for (const text of [painting.opening,painting.closed,hidden,input]) assert.ok(!next.d0Text.includes(text));
  }
});

test("留在岸上、已交托、安静旁观或提前离场。依各自的实演结算，可给到结果也可空盒", () => {
  // Each row supplies an independent handwritten Sync and Tick. These tests
  // cover retention, withdrawal and resolution, not a classifier of intent.
  const photo = "教练冲洗的合照送到了。严冬落后半个身位，头一个笑出了声。";
  const price = "严冬拿橘子汽水跟新计时员商量，能不能给她便宜两秒。";
  const cases = [
    ["我留在岸上按表。","苏乐接过秒表。严冬上了跳台。",price,"计时员就在池边"],
    ["交给教练发令，游完回家。","教练照旧成绩发了令。众人游完上岸，照片已送洗。",photo,"照片洗好了"],
    ["我在岸上看。","严冬追到最后仍差半臂，赛后大家看过合照，各自散去。","",""],
    ["你们游，我得回去了。","苏乐先行离开，其他队员仍在泳池。","",""],
  ];
  for (const {now: {rt}} of pairs) {
    for (const [input,fact,exposed,when] of cases) {
      const s = init(rt);
      const id = s.macro.sparks[0].id;
      const settled = settle(rt,rt.incrementShownSparks(s,[id],8),{
        fact_line:fact, consumed_spark_ids:[id], next_stage_mode:"live_scene", d0_pick_ids:[],
      });
      const old = compile(rt,settled);
      assert.equal(old.selectedSparkIds.length,0);
      assert.ok(!old.d0Text.includes(swimming.opening));
      const tick = rt.buildBrainTickPrompt(context(input,fact,"旧队重聚。",8),settled);
      assert.ok(tick.userPrompt.includes("[F7 user] 【玩家输入】\n" + input));
      assert.ok(tick.userPrompt.includes(fact));
      const cards = exposed ? offer({opening:exposed, premise:when, stance:"严冬乐意同老队友说笑。"}) : "";
      const updated = merge(rt,settled,result(cards, fact, "门卫负责收回场馆钥匙。"),8);
      const stage = compile(rt,updated);
      assert.equal(stage.selectedSparkIds.length,exposed ? 1 : 0);
      if (exposed) assert.ok(stage.d0CuesText.includes(exposed));
      for (const text of [swimming.opening,swimming.closed,swimming.plan,input,hidden]) {
        assert.ok(!stage.d0Text.includes(text),text);
      }
    }
  }
});

test("模拟宿主各发一次开卷或续编请求，真实正文注入只拿首选。创作稿、后台和候场机会不混入扫书区", async () => {
  const manuscript = "画家若在画上落了今天的款，买主就更难出手。";
  for (const {now: {pack,rt}} of pairs) {
    const api = vm.runInNewContext(replaceExactOnce(pack.content, "\n})();\n",
      "\n return {Engine:_NdeV5Orchestrator};\n})();\n", "twelve-host"),
      {console, setTimeout, clearTimeout, AbortController, URL, Headers, Response}, {timeout:5000});
    for (const kind of ["brain_init","brain_tick"]) {
      const host = {
        chatId:"twelve-paint", name1:"苏乐", name2:"旁白", chatMetadata:{}, extensionSettings:{},
        chat:[{mes:"画铺里。",is_user:false},{mes:"我来看看。",is_user:true},
          {mes:"画还没收走，柳先生刚来。",is_user:false}],
      };
      const calls:string[] = [];
      const rows:{content:string; should_scan:boolean}[] = [];
      const cards = offer(painting) + "\n2. " + parallel + "｜适用时机：散场后｜角色当下态度：街坊愿意帮忙。";
      const engine = new api.Engine({
        getSTContext:()=>host, eventOn:()=>{},topWindow:{},
        injectPrompts:(items:typeof rows)=>rows.push(...items),
        fetchImpl:async(_url:string, init:RequestInit)=>{
          calls.push(String(init.body));
          const args = {analysis:manuscript, result:result(cards,painting.plan)};
          const fn = {name:"nde_deliver_result",arguments:JSON.stringify(args)};
          return Response.json({choices:[{finish_reason:"tool_calls",message:{tool_calls:[{function:fn}]}}]});
        },
      });
      engine.loadStateFromChat();
      engine.apiSettings.brain = {provider:"openai", baseUrl:"https://example.invalid", model:"fixture",
        proxyMode:"direct", antiRefusalMode:"tool_armor", apiKey:"offline"};
      engine.state.macro.initialized = kind === "brain_tick";
      engine.state.macro.lastBrainFloor = 0;
      assert.ok(await engine.runBrain(kind,false),engine.statusBanner);
      assert.equal(calls.length,1);
      assert.ok(calls[0].includes(twelfthTail));
      assert.ok(JSON.parse(calls[0]).messages.at(-1).content.includes("仍有变数的后续留在底牌"));
      assert.ok(engine.state.macro.sparks.some((x:{onstage_spark:string})=>x.onstage_spark===parallel));
      assert.ok(engine.state.macro.backstageVault.includes(painting.plan));
      assert.ok(!engine.state.macro.backstageVault.includes(manuscript));
      assert.equal(compile(rt,engine.state).selectedSparkIds.length,1);
      rows.length = 0;
      engine.apiSettings.d0WorldbookScan = true;
      engine.syncBridgeToTavern(false,{latestUserInput:"等等。"});
      assert.deepEqual(rows.map(r=>r.should_scan),[false,true]);
      for (const text of [painting.opening, painting.premise, painting.stance]) {
        assert.ok(rows[1].content.includes(text), text);
      }
      for (const row of rows) {
        for (const text of [manuscript, painting.plan, hidden, parallel, twelfthTail]) {
          assert.ok(!row.content.includes(text),text);
        }
      }
    }
  }
});
