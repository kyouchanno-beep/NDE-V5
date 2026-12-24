import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { buildTen, deriveTen, tenSpec, tenAtlasSpec } from "./build.mjs";
import { tenthTail } from "./arrangement.mjs";
import type { NdeV5State } from "../../nde-v5/types";

const dir = mkdtempSync(join(tmpdir(), "nde-ten-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const files = await buildTen(dir);
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const plain = read(files.ten), pack = read(files.tenAtlas);
const previous = read(files.nineAtlas);
const rt = probeBrowserScript(pack.content), old = probeBrowserScript(previous.content);
const internals = vm.runInNewContext(replaceExactOnce(pack.content, "\n})();\n",
  "\n  return { Engine:_NdeV5Orchestrator, sanitizeFunnelState, focusEvidence, saveFloorCheckpoint, rollbackToFloor, sanitizeLedgerFactRecord, correctReviewedFacts, formatLedgerFactLine, enforcePromptSectionBudget, migrateV531StateFields };\n})();\n",
  "ten-test"), { console, setTimeout, clearTimeout, AbortController, URL, Headers, Response }, { timeout: 5000 });

const key = "fixture::test";
const oldScene = "船厂里潮水已经漫上了台阶。";
const oldRelation = "码头暂由行会接管。";
const oldRule = "起航前不得上岸。";
const bargain = "船主想把祖船留下，行会只肯保住仍在跑航线的船。";
const past = "她当年给全镇孩子教过水性。";
const privateIdea = "行会账上有一笔来路不明的款子。";
const offer = "码头来了几个当年的学生，水里排成一支船队，向船主买渡票。";
const newStance = "他们答应教会下一届，愿意用自己的工钱来凑。";
const wait = "她在船厂找人手写联名信。";
const noReply = "我什么也没答应。";
function draft(cards: string, extra = "", title = "渡口") {
  return `===【导演便签】===
卷名：${title}
潮汐：涨潮发酵
当前主调：摆渡。
===【后台底牌与后手】===
①【题材底色与红线】：江边。
②【远景主轴与长期关系】：${past}
③【当前中观一幕与选定局面】：${bargain}
④【各方力场、热账与演化条件】：${privateIdea}
⑤【休眠闲笔仓】：无。
${extra}
===【当期台前风向与引子】===
场域气压：${oldScene}
关系与分寸：${oldRelation}
世界重力：${oldRule}
${cards || "- 暂无新切口"}`;
}
const normal = `1. ${wait}｜适用时机：在船厂｜角色当下态度：${bargain}
2. ${offer}｜适用时机：有人真能坐船的时候｜角色当下态度：${newStance}
3. 山上有人在放风筝。｜适用时机：在山上｜角色当下态度：想找搭档。`;
function start(runtime = rt, cards = normal, extra = ""): NdeV5State {
  return merge(runtime, runtime.createDefaultState(key), draft(cards, extra), 6);
}
function settle(s: NdeV5State, fields: object, floor = 8, options = {}, runtime = rt) {
  const checked = runtime.validateAndSanitizeSyncResult({
    fact_line: "我到了江边，船厂的事过去了。", ...fields,
  }, { knownSparkIds: s.macro.sparks.map(sp => sp.id) });
  assert.ok(checked.ok, checked.reason);
  return runtime.applySyncResult(s, checked.value, floor, 0, 4, options).state as NdeV5State;
}
const ctx = (f = 8) => context("我直接去江边。", "孩子们到了码头。", "江边人家", f);
const tick = (s: NdeV5State, floor = 8) => rt.buildBrainTickPrompt(ctx(floor), s).userPrompt;
const d0 = (s: NdeV5State) => rt.compileAdvisoryCompass(s, { d0MaxPlotSparks: 1 });
const wanted = (s: NdeV5State) => ({
  next_stage_mode: "play_picks", scene_shifted: true, d0_pick_ids: [s.macro.sparks[1].id],
  consumed_spark_ids: [s.macro.sparks[0].id],
});

test("候选可独立回退，工作台和九稿标识不变，变换锚点漂移会停止构建", () => {
  for (const [p, parent, spec] of [[pack, previous, tenAtlasSpec], [plain, read(files.nine), tenSpec]]) {
    assert.equal(probeBrowserScript(p.content).spec.id, spec.id);
    assert.equal(p.enabled, false);
    assert.notEqual(p.id, parent.id);
    assert.deepEqual(p.button, parent.button);
    assert.equal(p.content.includes("curatorLiveSix.recordAtlas(this);"), p === pack);
    for (const part of [privateIdea, offer, "单盒受引擎容量保护最多收纳", "30~60字", "scoreSparkForCrossBox"]) assert.ok(!p.content.includes(part));
    assert.throws(() => deriveTen(p));
    assert.throws(() => deriveTen({ ...parent, content: parent.content.replace("factText.slice(0, 220)", "factText") }), /漂移/);
  }
});

test("开卷、续编、打回的真实工具封装都把戏放到相遇时，不把换章授权给主角", () => {
  for (const runtime of [rt, probeBrowserScript(plain.content)]) {
    for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"] as const) {
      for (const rejected of [false, true]) {
        const s = entry === "buildBrainInitPrompt" ? runtime.createDefaultState(key) : start(runtime);
        if (rejected) {
          s.macro.pendingRejectedReplan = true;
          s.macro.rejectedDrafts = [{ summary:"出海", reason:"太远了", floor:6, timestamp:1 }];
        }
        const msg = runtime.buildProviderRequestBody({
          profile:{ provider:"openai", model:"fixture" }, ...runtime[entry](ctx(),s),
          expectJson:false, useArmor:true,
        });
        const body = msg.messages.find((m: {role:string}) => m.role === "tool").content;
        for (const x of ["拿掉那段往事","省去中间的安排","别把它耗在事前准备","确认经过不等于玩家本人授权","略过准备仍能接",tenthTail]) assert.ok(body.includes(x),x);
        assert.equal(msg.tool_choice.function.name,"nde_deliver_result");
        if (rejected) assert.ok(!body.includes(offer));
      }
    }
  }
});

test("换场时只递 Sync 明确挑中且原本有资格的机会，清掉旧战况并仍拒收迟到规划", () => {
  const s = start(), before = start(old);
  assert.equal(d0(s).selectedSparkIds.length, 1);
  assert.ok(!old.compileAdvisoryCompass(settle(before, wanted(before), 8, {}, old)).d0Text.includes(offer));
  const next = settle(s, wanted(s));
  const out = d0(next);
  assert.deepEqual([...out.selectedSparkIds], [s.macro.sparks[1].id]);
  assert.ok(out.d0CuesText.includes(offer) && out.d0CuesText.includes(newStance));
  for (const x of [wait, bargain, privateIdea, oldScene, oldRule, oldRelation]) assert.ok(!out.d0Text.includes(x),x);
  const first = rt.buildSyncPrompt(ctx(), s);
  assert.ok(first.userPrompt.includes(bargain) && first.userPrompt.includes(newStance));
  const second = rt.buildSyncPrompt(ctx(10), next);
  assert.ok(!second.userPrompt.includes(oldScene));
  assert.ok(!second.userPrompt.includes(privateIdea));
  const late = rt.mergeBrainPayload(next, { onstage_direction:oldScene }, 6, false);
  assert.equal(late.accepted,false);
  const noop = rt.mergeBrainPayload(next, { noop:true }, 8, false).state;
  assert.ok(!d0(noop).d0Text.includes(oldScene) && !d0(noop).d0Text.includes(offer));
  assert.ok(d0(merge(rt, next, draft(normal),8)).d0Text.includes(oldScene));
});

test("前置、泄漏隔离、整盒退场、主动留白与新钉板不会被换场越过", () => {
  for (const reason of ["prereq","leak","retired","freeze","changed","newlyUnlocked"]) {
    const s = start();
    const chosen = s.macro.sparks[1];
    if (reason === "prereq") chosen.requiresSparkIds = [s.macro.sparks[2].id];
    if (reason === "newlyUnlocked") chosen.requiresSparkIds = [s.macro.sparks[0].id];
    if (reason === "leak") chosen.blockedLeak = true;
    if (reason === "retired") s.micro.staleOnstageDirection = true;
    if (reason === "freeze") s.directives = [{ id:"p", text:"先不要过河", enabled:true, createdAt:1 } as any];
    if (reason === "changed") chosen.status = "expired";
    const post = settle(s, wanted(s));
    assert.equal(d0(post).selectedSparkIds.length,0,reason);
    for (const term of [offer,wait,privateIdea]) assert.ok(!d0(post).d0Text.includes(term),reason);
  }
  for (const mode of ["live_scene","climax_blank","decelerate","replan_urgent"]) {
    const s = start();
    const post = settle(s,{...wanted(s),next_stage_mode:mode,d0_pick_ids:[]});
    assert.ok(!d0(post).d0Text.includes(offer) && !d0(post).d0Text.includes(oldScene),mode);
  }
});

test("眼下留白后机会仍可用，续演沿用关切并让开场退场，不携带私下判断", () => {
  const s = start(), sid = s.macro.sparks[1].id;
  const paused = settle(s,{...wanted(s),next_stage_mode:"live_scene",d0_pick_ids:[]});
  assert.equal(d0(paused).stageMode,"live_scene");
  assert.ok(rt.buildSyncPrompt(ctx(10), paused).userPrompt.includes(newStance));
  const active = settle(paused,{next_stage_mode:"play_picks",d0_pick_ids:[sid]},10);
  assert.ok(d0(active).d0CuesText.includes(offer));
  const kept = settle(active,{next_stage_mode:"play_picks",d0_pick_ids:[sid],in_progress_spark_ids:[sid],
    fact_line:privateIdea,fact_holders:["会长"],fact_epistemic:"belief"},12);
  assert.ok(d0(kept).d0CuesText.includes(newStance));
  for (const x of [offer,privateIdea,oldScene]) assert.ok(!d0(kept).d0Text.includes(x));
});

test("九稿180字处看似相同的结局，十稿结算、读档、补记、存档、勘误与重编保留相反结果", () => {
  const base = "她把合同从头到尾又读了一遍。".repeat(20).slice(0,177) + "她最终";
  assert.equal(base.length,180);
  const tails = ["签了字。","没有签字。"];
  const witnesses = Array.from({length:10}, (_,i) => "镇上靠近钟楼的那栋旧房子里".repeat(3) + i);
  const appendix = "她仍在等律师来信。".repeat(30) + "后来撤回了。";
  const text = base + tails[1] + appendix;
  for (const suffix of tails) {
    const raw = {fact_line:base + suffix};
    assert.equal(settle(start(old),raw,8,{},old).micro.recentFacts[0].fact,base);
    assert.equal(settle(start(),raw).micro.recentFacts[0].fact,base + suffix);
  }
  const s = settle(start(),{
    fact_line:text, fact_holders:witnesses, fact_involved:witnesses, fact_evidence:appendix,
    recovered_facts:[{floor:4, fact:appendix, evidence:text, holders:witnesses}],
  },8,{allowedCatchupFloors:[{floor:4,swipeId:0}],replyInputFloors:[7,7,-2,10]});
  const [catchup, actual] = s.micro.recentFacts;
  assert.equal(actual.fact,text);
  assert.equal(actual.evidence,appendix);
  assert.deepEqual(Array.from(actual.holders!),witnesses);
  assert.deepEqual(Array.from(actual.involvedEntities!),witnesses);
  assert.equal(catchup.fact,appendix);
  assert.equal(catchup.evidence,text);
  assert.deepEqual(Array.from(catchup.holders!),witnesses);
  const cp = internals.saveFloorCheckpoint(s,8);
  const later = internals.saveFloorCheckpoint(settle(cp,{fact_line:"几年后。"},10),10);
  const restored = internals.rollbackToFloor(JSON.parse(JSON.stringify(later)),8,0,8);
  assert.ok(restored.rolledBack);
  const again = restored.state.micro.recentFacts.at(-1);
  assert.equal(again.fact,text);
  assert.deepEqual(Array.from(again.replyInputFloors),[7]);
  assert.ok(tick(restored.state,10).includes(text));
  assert.ok(!d0(restored.state).d0Text.includes(text));
  const archived = merge(rt, start(), draft("", `- [归档事实] F4 ${text}｜类型：事实｜知情：${witnesses.join("、")}｜证据：${appendix}`),8);
  assert.equal(archived.macro.dormantFacts![0].fact,text);
  assert.deepEqual([...archived.macro.dormantFacts![0].holders!],witnesses);
  assert.equal(archived.macro.dormantFacts![0].evidence,appendix);
  const correction = {fact:appendix, certainty:"uncertain"};
  internals.correctReviewedFacts(s,8,[{fact:text}],()=>correction);
  assert.equal(correction.fact,text);
  const body = rt.buildSyncPrompt(context(text.repeat(7), "她在家。"),s);
  assert.ok(body.userPrompt.includes(text.repeat(7)));
  assert.ok(body.userPrompt.includes(text));
});

test("按记录整体让出请求空间，长行被跳过也不会把肯定半句留下", () => {
  const fact = "前提很长".repeat(1000) + "后来完全取消。";
  const original = "标题\n" + fact + "\n当晚见面。";
  for (const keepTail of [true,false]) {
    const result = internals.enforcePromptSectionBudget([{key:"handoff", text:original, priority:1, minChars:100, keepTail}], 900);
    assert.ok(!result.includes("前提很长") && !result.includes("后来完全取消。"));
    assert.equal(original.length, fact.length + 9);
  }
});

test("多人局面保留交换与失效条件，只有在场的公开边界参与台前", () => {
  const full = "甲方需提供有效证件，".repeat(26) + "材料全部验讫才准入场。";
  const hidden = "内部票据只凭编号兑换";
  const ledgers = Array.from({length:5}, (_,i) =>
    `- [硬底账] HL_${i}｜水道${i}｜关联方：会长、管事｜诉求：找回船票${i}｜底线：${hidden}｜筹码：金、银、铜、木、纸、铜印｜交换口：票据换人手${i}｜失效条件：涨水${i}｜台前边界：${i===4?full:"未到场"+i}｜台前状态：${i===4?"在场":"暂隐"}`).join("\n");
  const notes = Array.from({length:14}, (_,i)=>`- [权限与分寸] 学徒${i}：${full}`).join("\n");
  const s = start(rt,normal,ledgers+"\n"+notes);
  assert.equal(s.macro.hardLedgers?.filter(x => x.status==="active").length,5);
  assert.equal(s.macro.relationNotes?.length,14);
  assert.ok(s.macro.relationNotes?.every(r => r.note===full));
  assert.equal(s.macro.hardLedgers?.[0].chipsAndLeverage.at(-1),"铜印");
  for (const part of ["找回船票4","票据换人手4","涨水4",hidden]) {
    assert.ok(tick(s).includes(part),part);
    assert.ok(rt.buildSyncPrompt(ctx(),s).userPrompt.includes(part),part);
    assert.ok(!d0(s).d0Text.includes(part),part);
  }
  assert.ok(d0(s).d0Text.includes(full));
  assert.ok(!d0(s).d0Text.includes("未到场"));
});

test("第九张仍可被挑选，长条件、立场与妙处不截尾，交接不丢后排", () => {
  const long = "前提仍要看他们商量的结果。".repeat(100);
  const cards = Array.from({length:9}, (_,i) =>
    `${i+1}. ${long}各家方案第${i}号。｜适用时机：${long}最后条件${i}｜角色当下态度：${long}最终态度${i}`).join("\n");
  const s = start(rt,cards);
  assert.equal(s.macro.sparks.length,9);
  assert.equal(d0(s).selectedSparkIds.length,1);
  const target = s.macro.sparks[8];
  const out = d0(settle(s,{next_stage_mode:"play_picks",d0_pick_ids:[target.id]}));
  assert.equal(out.selectedSparkIds.length,1);
  for (const x of ["各家方案第8号。","最后条件8","最终态度8"]) {
    for (const source of [tick(s),rt.buildSyncPrompt(ctx(),s).userPrompt,out.d0CuesText]) assert.ok(source.includes(long+x),x);
  }
  assert.ok(!out.d0Text.includes("各家方案第7号。"));
});

test("已退场原案的立场只交给下次编剧，跳过、撤回、泄密隔离、回滚与拒稿分别处理", () => {
  for(const field of ["consumed_spark_ids","expired_spark_ids"]) {
    const first = "她想重开学堂。", plan = "请人替她写请柬。";
    const s = start(rt,`1. ${plan}｜适用时机：取笔前｜角色当下态度：${first}\n2. 风停了。｜适用时机：山中`);
    const id = s.macro.sparks[0].id;
    const end = (more = {}) => settle(s,{[field]:[id],next_stage_mode:"live_scene", ...more});
    const after = end();
    const text = tick(after,10);
    assert.ok(text.includes(first) && text.includes("旧做法已退场·仅原案") && !text.includes(plan));
    const sync = rt.buildSyncPrompt(ctx(10),after).userPrompt;
    assert.ok(!sync.includes(first) && !sync.includes(plan));
    assert.ok(!JSON.stringify(after.micro.recentFacts).includes(first));
    assert.ok(!d0(after).d0Text.includes(first));
    const cp = internals.saveFloorCheckpoint(s,6);
    const saved = internals.saveFloorCheckpoint({...after,checkpoints:cp.checkpoints,cpVaults:cp.cpVaults},8);
    assert.ok(!tick(internals.rollbackToFloor(saved,6).state).includes("旧做法已退场"));
    assert.ok(!tick(end({leaked_spark_ids:[id]})).includes(first));
    assert.ok(!tick(end({player_stance:"withdrawing"})).includes(first));
    assert.ok(!tick(merge(rt,after,draft(""),8),10).includes(first));
    after.macro.pendingRejectedReplan = true;
    assert.ok(!tick(after,10).includes(first));
  }
});

test("酒馆真实宿主路径，正文代演不会借用下一条授权，Continue 不复用玩家楼，来源不进 D0", async () => {
  const reply = (mes:string) => ({is_user:false,mes});
  const user = (mes:string) => ({is_user:true,mes});
  const privateLine = "我私下在想另一件事，但只问票价。";
  const future = "我同意买下整条船。";
  for (const [chat,floors] of [
    [[reply("到了。"),user(privateLine),reply("他说替我签了。"),user(future)],[1]],
    [[reply("到了。"),user(privateLine),reply("问过价了。"),reply("船主在等答复。")],[]],
    [[reply("到了。"),user(privateLine),user("还要等多久？"),reply("她摊开海图。")],[1,2]],
  ] as const) {
    const live = {chatId:"ten-roles",name1:"水手",name2:"旁白",chat,chatMetadata:{},extensionSettings:{}};
    const requests: string[] = [];
    const engine = new internals.Engine({
      topWindow:{},getSTContext:()=>live,eventOn:()=>{},
      fetchImpl:async (_url:string, init:RequestInit)=>{
        const {messages}=JSON.parse(String(init.body));
        requests.push(messages.find((m:{role:string})=>m.role==="user").content);
        const content=JSON.stringify({fact_line:"正文写水手签字。",fact_epistemic:"fact",
          fact_certainty:"confirmed",replyInputFloors:[888],intensity:"calm",next_stage_mode:"live_scene",
          d0_pick_ids:[],consumed_spark_ids:[]});
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      }
    });
    engine.loadStateFromChat();
    engine.updateApiSettings({...engine.apiSettings,sync:{...engine.apiSettings.sync,apiKey:"fixture",model:"offline"}});
    engine.state.macro.initialized=true;
    engine.state.macro.lastBrainFloor=0;
    engine.state.micro.lastSyncedFloor=0;
    engine.runBrain=async()=>false;
    assert.ok(await engine.runMicroSync(true),engine.statusBanner);
    assert.equal(requests.length,1);
    assert.ok(!requests[0].includes(future));
    const row = engine.state.micro.recentFacts.at(-1);
    assert.deepEqual(Array.from(row.replyInputFloors),floors);
    assert.ok(!JSON.stringify(row).includes(privateLine));
    const note=internals.formatLedgerFactLine(row);
    assert.ok(note.includes("不作授权"));
    assert.ok(note.includes(floors.length ? "玩家输入另见F1" : "无本轮玩家输入"));
    const compiled=d0(engine.state);
    for (const part of [privateLine, future, "玩家输入另见", "正文写水手签字。"]) assert.ok(!compiled.d0Text.includes(part));
    assert.ok(tick(engine.state,8).includes(note));
  }
});

test("实际桥接只扫描公开的当前机会，不扫描退场设想、世界底牌和场记证据", () => {
  const rows:{content:string;should_scan:boolean}[]=[];
  const engine=new internals.Engine({
    getSTContext:()=>({chat:[],name1:"甲",chatMetadata:{},extensionSettings:{}}),
    injectPrompts:(p:typeof rows)=>rows.push(...p),
  });
  const s=start();
  engine.state=settle(s,{...wanted(s),fact_evidence:"旁白在私下构思。"});
  engine.apiSettings.d0WorldbookScan=true;
  engine.syncBridgeToTavern(false,{latestUserInput:"我站着看。"});
  assert.deepEqual(rows.map(row=>row.should_scan),[false,true]);
  assert.ok(rows[1].content.includes(newStance) && rows[1].content.includes(offer));
  for(const row of rows) for(const x of [privateIdea,bargain,wait,oldScene,"旁白在私下构思。","旧做法已退场"])
    assert.ok(!row.content.includes(x),x);
});

test("未报换场也能换戏，已演完的临场说明不跟去新卡，独立底账继续有效", () => {
  const line = "帮工的工钱由船主本人领取。";
  const s = start(rt,normal,"- [硬底账] HL_A｜码头｜关联方：工头、船主｜诉求：领钱｜底线：独取｜筹码：签单｜台前边界：" + line + "｜台前状态：在场");
  const [a,b] = s.macro.sparks;
  const after = (shown:string[]) => settle(rt.incrementShownSparks(s,shown,8),{...wanted(s),scene_shifted:false});
  const next = after([a.id]);
  assert.equal(next.micro.topologyDriftFloor,-1);
  assert.ok(d0(next).d0Text.includes(line));
  assert.ok(d0(next).d0CuesText.includes(offer));
  for (const x of [oldScene, oldRelation, oldRule]) assert.ok(!d0(next).d0Text.includes(x));
  const quiet = structuredClone(next);
  quiet.macro.sparks.find(sp => sp.id===b.id)!.isSafeExit = true;
  assert.ok(d0(quiet).d0Text.includes(offer));
  assert.ok(!d0(quiet).d0Text.includes(oldScene));
  assert.ok(d0(quiet).d0Text.includes(line));
  // A card retired without being shown proves nothing about the frame,
  // and another card from that same staging may still be playing.
  for (const shown of [[], [a.id,b.id]]) assert.ok(d0(after(shown)).d0Text.includes(oldScene));
  const continuing = settle(rt.incrementShownSparks(next,[b.id],10),{
    next_stage_mode:"play_picks",d0_pick_ids:[b.id],in_progress_spark_ids:[b.id]
  },10);
  assert.ok(d0(continuing).d0Text.includes(newStance));
  assert.ok(!d0(continuing).d0Text.includes(oldRule));
  assert.ok(d0(merge(rt,continuing,draft(normal),10)).d0Text.includes(oldScene));
});

test("七十二小时按原单位走，跳时、休眠、校准、重放与独立事件各认自己的依据", () => {
  const prefix = "港务处逐一记下船队入港离港的时刻。".repeat(10);
  const row = (n:number) => `- [态势时钟] CL_${n}｜${prefix}${n}｜类型：客观期限｜0/72｜推进中｜条件：${prefix}每小时一格｜溢出：停船`;
  const clocks = Array.from({length:5},(_,i)=>row(i)).concat(
    "- [态势时钟] CL_E｜船队起航｜类型：事件压力｜0/1｜推进中｜条件：船长发令｜溢出：离港"
  ).join("\n");
  const before = start(old,normal,row(0));
  assert.equal(before.macro.clocks[0].maxSteps,24);
  const s = start(rt,normal,clocks);
  assert.equal(s.macro.clocks.length,6);
  assert.ok(s.macro.clocks.every(c => c.status==="ticking"));
  const at = (s:NdeV5State,id:string) => s.macro.clocks.find(c => c.id===id)!;
  assert.equal(at(s,"CL_0").maxSteps,72);
  assert.equal(at(s,"CL_E").maxSteps,1);
  const step = (n:number, delta:number, anchor:string) =>
    ({id:"CL_"+n,delta,elapsed_anchor:prefix+anchor,reason:prefix+anchor});
  const post = settle(s,{clock_ticks:[step(0,47,"第一段"),{...step(1,40,"未过时"),no_time_elapsed:true},
    {id:"CL_E",delta:1,reason:"确实发令。"},step(4,96,"第四天")]});
  assert.equal(at(post,"CL_0").progress,47);
  assert.equal(at(post,"CL_0").lastCountedAnchor,prefix+"第一段");
  assert.equal(at(post,"CL_0").status,"ticking");
  assert.equal(at(post,"CL_1").progress,0);
  assert.equal(at(post,"CL_E").status,"ready");
  assert.equal(at(post,"CL_4").overflowSteps,24);
  const restored = internals.migrateV531StateFields(post).state;
  assert.equal(at(restored,"CL_0").maxSteps,72);
  assert.ok(rt.buildSyncPrompt(ctx(10),restored).userPrompt.includes(prefix+"第一段"));
  const again = settle(restored,{clock_ticks:[step(0,47,"第一段")]},10);
  assert.equal(at(again,"CL_0").progress,47);
  const final = settle(again,{clock_ticks:[step(0,25,"第二段")]},12);
  assert.equal(at(final,"CL_0").status,"ready");
  assert.equal(at(final,"CL_0").progress,72);
  const revised = merge(rt,final,draft(normal,row(1)+"｜校准：93/72｜校准理由：补记漏跑｜校准锚点："+prefix+"第三段"),12);
  assert.equal(at(revised,"CL_1").overflowSteps,21);
  assert.equal(at(revised,"CL_1").lastCountedAnchor,prefix+"第三段");
});

test("未用的微痕不因展示两次就作废，刚展示过仍让戏", () => {
  const s=start();
  const id = "TR_6_1";
  s.macro.sparks.push({...s.macro.sparks[0],sourceType:"trace",id,shownCount:2,lastShownFloor:4,onstage_spark:"船桨上的旧印"});
  s.micro.lastTraceLandedFloor=6;
  const fields = {next_stage_mode:"play_picks",d0_pick_ids:[s.macro.sparks[0].id,id]};
  assert.equal(d0(settle(s,fields)).stagedTraceId,id);
  const justShown=rt.incrementShownSparks(s,[id],8);
  assert.ok(!d0(settle(justShown,fields)).stagedTraceId);
  assert.ok(!rt.buildSyncPrompt(ctx(),s).userPrompt.includes("已满2次"));
});

test("同一方相关的旧事可以跨过召回名额，第三项公开交易条件不被挤走", () => {
  const oldRows=Array.from({length:17},(_,i)=>`- [归档事实] F${i+1} 逐一登记的旧承诺编号${i}。｜类型：事实｜涉及：江边`).join("\n");
  const deals=Array.from({length:3},(_,i)=>`- [硬底账] HL_D${i}｜水道${i}｜关联方：工头、船主｜诉求：领钱｜底线：独取｜筹码：签单｜台前边界：可领凭证编号${i}。｜台前状态：在场`).join("\n");
  const s=merge(rt,start(),draft(normal,oldRows+"\n"+deals),18);
  const body=tick(s,20);
  for (let i=0;i<17;i++) assert.ok(body.includes("旧承诺编号"+i+"。"),String(i));
  const out=d0(s).d0Text;
  for (let i=0;i<3;i++) assert.ok(out.includes("可领凭证编号"+i+"。"));
  assert.ok(!out.includes("旧承诺编号"));
});

test("换盒没有重抄底账不等于交易失效，分寸仍能暂隐，明确退场仍生效", () => {
  const title = "为船坞搬迁打算的工头和代表们。".repeat(7);
  const line = (i:number) => `- [硬底账] HL_W${i}｜${title}${i}｜关联方：工头、船主｜诉求：领钱｜底线：独取｜筹码：签单｜台前边界：出示证件${i}。｜台前状态：在场`;
  let s=start(rt,normal,line(0)+"\n"+line(1));
  for(const floor of [8,10,12,14]) s=merge(rt,s,draft(normal),floor);
  assert.deepEqual(Array.from(s.macro.hardLedgers!,l=>l.title),[title+"0",title+"1"]);
  assert.ok(s.macro.hardLedgers!.every(l => l.status==="active"));
  s=settle(s,{next_stage_mode:"live_scene",scene_shifted:true},16);
  assert.ok(tick(s,16).includes(title+"1"));
  assert.ok(!d0(s).d0Text.includes("出示证件1。"));
  s=merge(rt,s,draft(normal,"- [硬底账退场] "+title+"1｜已解决｜已经领到"),16);
  assert.equal(s.macro.hardLedgers!.filter(l => l.status==="active").length,1);
  assert.ok(s.macro.hardLedgers!.some(l => l.title===title+"0" && l.status==="active"));
});

test("多人聚焦跨过旧名单和来源名额，已收束的事实复述仍保留玩家来源", () => {
  const people=Array.from({length:9},(_,i)=>"这个人的姓名很长。".repeat(5)+i);
  const ids=people.map((_,i)=>"SP_6_"+i);
  const focus="村民想让渡船再跑起来。".repeat(10);
  const cand=internals.sanitizeFunnelState({mode:"candidate",candidate:{focus,entities:people,sourceSparkIds:ids}}).candidate;
  assert.deepEqual(Array.from(cand.entities),people);
  assert.deepEqual(Array.from(cand.sourceSparkIds),ids);
  assert.equal(cand.focus,focus);
  const s=settle(start(),{fact_line:noReply},8,{replyInputFloors:[7]});
  const cv=internals.sanitizeFunnelState({mode:"converged",converged:{
    focus,entities:people,landedL0Summary:"F8: "+noReply,landedL0Floors:[8]
  }}).converged;
  assert.deepEqual(Array.from(cv.entities),people);
  assert.ok(internals.focusEvidence(s,cv).includes("玩家输入另见F7"));
});
