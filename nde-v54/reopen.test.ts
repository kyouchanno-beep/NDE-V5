import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { NdeV5Orchestrator, LAST_ACTIVE_CHAT_SLIM_KEY, type RuntimeHost } from "./orchestrator";

const base = "我回到渡口，等着验票放行。".repeat(20);
const red = base + "船员亮出一张红票。";
const green = base + "船员拿出一张绿票。";
const purple = green + "他划掉了旧票，递来紫票。";
const frame = (s: string) => "<game>" + s + "</game>";
function dock(t: TestContext) {
  const cache = new Map<string, string>();
  const localStorage = {getItem: (k: string) => cache.get(k) ?? null,
    setItem: (k: string, v: string) => cache.set(k, v), removeItem: (k: string) => cache.delete(k)};
  const row = {mes: frame(green), swipe_id: 0, swipes: [frame(green), frame(red)]};
  const player = {mes: "我出示票据。", is_user: true};
  const data = {accountStorage: {getItem: () => "test", setItem() {}}, chatId: "dock", name1: "旅人", name2: "船员",
    chat: [{mes: "渡船靠岸。"},player,row], chatMetadata: {}, extensionSettings: {}, chatCompletionSettings: {}};
  let fact = "", count = 0;
  const events = new Map<string, (...args: unknown[]) => unknown>();
  let flight = () => {};
  const o = new NdeV5Orchestrator({
    topWindow: {localStorage} as unknown as RuntimeHost["topWindow"],
    getSTContext: () => data, eventOn: (name, fn) => {events.set(name,fn);}, eventOff: name => {events.delete(name);},
    fetchImpl: async () => {
      count++; flight();
      const result = {fact_line: fact, fact_epistemic: "fact", fact_certainty: "confirmed", player_stance: "observing",
        intensity: "calm", scene_shifted: false, next_stage_mode: "live_scene", d0_pick_ids: []};
      return Response.json({choices:[{message:{content:JSON.stringify(result)}, finish_reason:"stop"}]});
    },
  });
  t.after(() => o.destroy());
  o.loadStateFromChat();
  o.bindTavernEvents();
  o.state.enabled = true;
  o.state.macro.initialized = true;
  o.apiSettings.brainTriggerMode = "manual";
  Object.assign(o.apiSettings.sync, {baseUrl:"https://example.invalid/v1", model:"sync", apiKey:"offline",
    provider:"openai", proxyMode:"direct", antiRefusalMode:"off"});
  const record = async (s:string, update=()=>{}) => {
    flight=update; fact=s;
    o.state.enabled=true; o.state.macro.initialized=true;
    const ok = await o.runMicroSync(true);
    flight=()=>{};return ok;
  };
  const select = (page:number) => {
    row.swipe_id = page; row.mes = row.swipes[page];
    events.get("message_swiped")!(2);
  };
  const now = () => o.state.micro.recentFacts.find(f=>f.floor===2)?.fact;
  const at = (page:number) => o.state.checkpoints.find(c=>c.floor===2 && c.swipeId===page)?.micro.recentFacts.find(f=>f.floor===2)?.fact;
  return {o,record,select,now,at,player,row,data,cache,count:()=>count};
}

async function between(t: TestContext) {
  const s=dock(t);
  assert.ok(await s.record("给了绿票。"));
  s.select(1);
  assert.ok(await s.record("给了红票。"));
  s.select(0);
  assert.equal(s.now(),"给了绿票。");
  const old=structuredClone(s.data.chatMetadata);
  s.row.mes=s.row.swipes[0]=frame(purple);
  assert.ok(await s.record("改给紫票。"));
  assert.equal(s.at(0),"改给紫票。");
  // The host has written the new text, but not the settlement metadata.
  s.data.chatMetadata=old;
  assert.ok(s.cache.get("nde.v54.cache.test." + LAST_ACTIVE_CHAT_SLIM_KEY));
  return s;
}
test("同页续写结算后先关页，旧回退点不会在切回或重开时盖过新事实", async t=>{
  const s=await between(t);
  s.o.loadStateFromChat();
  assert.equal(s.now(),"改给紫票。");
  assert.equal(s.at(0),"改给紫票。");
  assert.equal(s.at(1),"给了红票。");
  s.select(1);assert.equal(s.now(),"给了红票。");
  s.select(0);assert.equal(s.now(),"改给紫票。");
  s.o.loadStateFromChat();assert.equal(s.now(),"改给紫票。");
  assert.equal(s.count(),3);
  assert.equal(s.cache.get("nde.v54.cache.test." + LAST_ACTIVE_CHAT_SLIM_KEY)!.includes(base),false);
});
test("同页再有未结算的续段，也仍能救回前两段",async t=>{
  const s=await between(t);
  s.row.mes+=frame("船上又来了两名客人。");
  s.o.loadStateFromChat();
  assert.equal(s.at(0),"改给紫票。");
  s.select(1);s.select(0);assert.equal(s.now(),"改给紫票。");
});
test("还原旧正文后不认较新同名缓存，普通设置保存不能把新事实绑到旧正文",async t=>{
  const s=await between(t);
  s.row.mes=s.row.swipes[0]=frame(green);
  const backup=structuredClone(s.data.chatMetadata);
  s.o.persistState();
  s.data.chatMetadata=backup;
  s.o.loadStateFromChat();
  assert.equal(s.now(),"给了绿票。");
});
test("在途同楼末字改写作废，追加摘要不误判",async t=>{
  const s=dock(t);
  assert.equal(await s.record("给了绿票。",()=>{s.row.mes=frame(red);}),false);
  assert.equal(s.now(),undefined);
  assert.ok(await s.record("给了红票。",()=>{s.row.mes+="<summary>另一份描述</summary>";}));
  assert.equal(s.now(),"给了红票。");
});
test("在途排版或正文中插图不改变已经交给场记的字",async t=>{
  const s=dock(t);
  assert.ok(await s.record("给了绿票。",()=>{s.row.mes=frame(green.replace("船员","![船](local.png)<b>船员</b>"));}));
  assert.equal(s.now(),"给了绿票。");
});
test("关页前另有下一楼尚待结算，已核实的是此前那一页",async t=>{
  const s=await between(t);
  s.data.chat.push({mes:"我去甲板。",is_user:true},{mes:frame("汽笛响了。")});
  s.o.loadStateFromChat();
  assert.equal(s.at(0),"改给紫票。");
  assert.equal(s.at(1),"给了红票。");
  assert.equal(s.o.state.micro.lastSyncedFloor,2);
  assert.ok(!s.o.state.checkpoints.some(c=>c.floor>2));
});
