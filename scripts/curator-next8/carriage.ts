// Original fiction. Only the settlement, source selection, public book reader,
// history lookup and private Brain prompt builder come from the working engine.
import type { Session } from '../../nde-v54/atlas'
import { normalizeProseForTimelineGuard } from '../../nde-v54/harvester'
import { computeBranchSig } from '../../nde-v54/ledger'
import { applySyncResult, createDefaultApiSettings, createDefaultState } from '../../nde-v54/state'
import { recordAtlas } from '../world-atlas/entry'

export function carriage() {
  const id = { bindingKey: 'carriage', isReliable: true, chatId: 'negative', charName: '旧车站', groupId: '' }
  const chat: ReturnType<Session['host']['getSTContext']>['chat'] = [{ mes: '窄轨车快停运了。' }]
  const o: Session = {
    state: createDefaultState(id.bindingKey), apiSettings: createDefaultApiSettings(), isDisposed: false,
    resolveLiveChatIdentity: () => id, host: { getSTContext: () => ({ chat, name1: '童禾' }) },
    emit() {}, persistState() { throw Error('本实验不写档') },
  }
  o.state.enabled = o.state.macro.initialized = true
  o.state.macro.backstageVault = '编剧私藏的底牌'
  function add(player: string, prose: string, names: string[]) {
    chat.push({ is_user: true, mes: player }, { mes: '<game>' + prose + '</game>', swipe_id: 0 })
    const floor = chat.length - 1
    o.state = applySyncResult(o.state,{
      fact_line: '手写场记 F' + floor, fact_involved: names, fact_holders: [],
      fact_epistemic: 'fact', fact_certainty: 'confirmed', consumed_spark_ids: [], expired_spark_ids: [], intensity: 'calm',
    },floor,0,5,{ branchSig: computeBranchSig({
      floor, swipeId: 0, chatBindingKey: id.bindingKey, proseAnchor: normalizeProseForTimelineGuard(prose),
    }) }).state
    recordAtlas(o,floor)
  }
  add('（想慢慢看旧相册。）', '桑枝给我翻《沿线人家》。每年车厢合影里都没有她。“我按快门，才知道谁那一刻没板着脸。”', ['桑枝'])
  add('这只淘汰的快门，你拿回去试吧。', '江伯接过旧快门。他给病房修的气囊铃，胶管够绕车厢一圈。等修完这批铃，他也想给隔壁照相馆试做一个。', ['江伯'])
  function wait() {
    add('茶还有吗？', '丁婶把壶给我。我走后她要沿街送请柬。', ['丁婶'])
    add('这张怎么算？', '丁婶把硬纸工作证和一叠客票分开放。“站里每年发纪念票，唯独照相馆只领工作证。我们还能当一天乘客，她连这一天也没有。”', ['丁婶'])
    for (let i = 2; i <= 8; i++) {
      add('再认一张。', '丁婶报出第' + i + '张车票上的站名。', ['丁婶'])
    }
    add('别添水了。', '丁婶笑说这盏茶才喝了半刻钟。', ['丁婶'])
  }
  const skip = () => add('又过了两个月。', '两个月过去。末班车的合影定在明早。', [])
  const meet = () => add('车站还开着门吗？', '桑枝抱着《沿线人家》从照相馆出来，喊我等一等。', ['桑枝'])
  const atGate = () => add('站里还有座吗？', '临时值班的孔安把乘车须知翻了个遍。“纪念票能让给别人用吗？上面没写。”', ['孔安'])
  return { o, chat, add, wait, skip, meet, atGate }
}

export function reading(later = false) {
  return JSON.stringify({
    profiles: [{name:'桑枝', intro:[{text:'年年留下一车厢人的笑脸，自己却总在照片外头。',refs:['2.1']}], together:[], memories:[]}],
    stories: later ? [{ id:1, title:'缺一个人的合影', steps:[
      {text:'每年她把握按快门的时机，照片里从来没有她。丁婶翻到旧票，照相馆领的原来一直是工作证。明早就要拍末班车合影了。', people:['桑枝','丁婶'], refs:['2.1','8.1','26.1']},
    ]}] : [],
  })
}

export const changes = [
  { actor:'江伯', origin:'4.1', window:'26.1', via:[],
    move:'江伯试出旧快门的行程，给照相馆送去一套脚踩的气囊拉线。',
    effect:'坐在车厢里也能按快门。', limit:'器件是否适合新相机、谁愿意试，都不能由他作主。' },
  { actor:'桑枝', origin:'2.1', window:'26.1', via:[1],
    move:'桑枝接到隔壁送来的拉线，试过后换了段管子，坐在长椅上能悄悄踩到。',
    effect:'她不用交出选时机的权利，也能坐进合影。', limit:'明天还没到，想不想入镜、跟谁坐、能否拍成都还没定。' },
  { actor:'丁婶', origin:'6.1', window:'26.1', via:[],
    move:'丁婶沿街发了请柬。', effect:'出门前备下的请柬用完了。', limit:'谁来还不知道。' },
]

// Same future opportunity, a different person makes room for her.
// These are mutually exclusive handwritten alternatives, never stacked.
export const passenger = [
  { actor:'丁婶', origin:'8.1', window:'26.1', via:[],
    move:'丁婶把自己领的纪念票送到了照相馆。', effect:'这回有一张客票留给桑枝。', limit:'丁婶自己还上不上车、为什么肯让，旁人不知。' },
  { actor:'桑枝', origin:'2.1', window:'26.1', via:[1],
    move:'桑枝接了丁婶的客票，仍要亲自拍集体照，却给自己多备了一张底片。',
    effect:'拍完公家的，她也有了坐回乘客里面的余地。', limit:'谁按第二次快门、两个人能否同时入镜仍未定。' },
]
