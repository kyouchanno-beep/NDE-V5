import assert from 'node:assert/strict'
import test from 'node:test'
import { compileAdvisoryCompass } from '../../nde-v54/firewall'
import { carriage, changes, passenger, reading } from './carriage'
import { study } from './study'

const answer = JSON.stringify({ changes })

function run() {
  const story = carriage()
  const lab = study(story.o)
  story.wait()
  story.skip()
  const job = lab.investigate()!
  const report = job.receive(answer)!
  return { ...story, lab, job, report }
}

test('手动勤翻和最后一并整理，最后读到同一份跨期材料，公私互不触发', () => {
  function mode(frequent: boolean) {
    const { o,wait,skip } = carriage()
    const lab = study(o)
    if (frequent) {
      const first = lab.edition()!
      assert.equal(lab.edition(),undefined)
      assert.equal(first.receive(reading())?.stages.length,1)
      assert.equal(lab.edition(),undefined)
    }
    wait()
    if (frequent) {
      const early = lab.investigate()!
      assert.ok(early.request.user.includes('半刻钟'))
      assert.ok(!early.request.user.includes('末班车的合影'))
      assert.equal(early.receive('{"changes":[]}')?.inspect()?.changes.size,0)
      assert.equal(lab.investigate(),undefined)
      assert.ok(lab.edition()?.receive(reading()))
    }
    skip()
    const job = lab.edition()!
    const latest = job.receive(reading(true))!.stages.at(-1)
    assert.equal(latest?.frame?.chapters[0]?.title,'缺一个人的合影')
    const before = lab.read()
    const other = lab.investigate()!
    const claimed = other.receive(answer)!.inspect()!
    assert.ok(claimed.wholeValid)
    assert.deepEqual(lab.read(), before)
    assert.equal(lab.edition(),undefined)
    assert.equal(lab.investigate(),undefined)
    for (const raw of [job.request.user, other.request.user, JSON.stringify(before)]) {
      for (const token of ['编剧私藏','手写场记','想慢慢看','气囊拉线','悄悄踩']) assert.ok(!raw.includes(token),token)
    }
    return [job.request, other.request, latest, claimed.changes]
  }
  assert.deepEqual(mode(true), mode(false))
})

test('旧楼和近楼都可复核，重读与增加私稿的两份请求只差设想。撤掉交集则不交稿', () => {
  const { o,report,meet,job } = run()
  assert.equal(job.receive(answer),undefined)
  assert.ok(!job.request.user.includes('喊我等一等'))
  const old = report.inspect()!
  assert.equal(old.approve([1,2]),undefined)
  meet()
  assert.equal(old.approve([1,2]),undefined)
  const initial = structuredClone(o.state)
  const d0 = compileAdvisoryCompass(o.state)
  const now = report.inspect()!
  assert.equal(now.through,26)
  assert.equal(now.today,28)
  assert.equal(now.approve([2]),undefined)
  assert.equal(now.approve([1,2,3]),undefined)
  const pair = now.approve([1,2])!
  const p = pair.prompts()!
  assert.ok(p.ordinary.includes('谁那一刻没板着脸'))
  assert.ok(p.reread.includes('两个月过去'))
  assert.ok(!p.reread.includes('悄悄踩'))
  assert.ok(p.trial.includes('悄悄踩'))
  assert.ok(!p.trial.includes('出门前备下的请柬'))
  assert.equal(p.trial.replace(p.supplement,''),p.reread)
  pair.receiveTrial('手写混合稿，含私稿的推测')
  assert.ok(pair.trial())
  report.revoke(3)
  assert.ok(pair.trial())
  report.revoke(1)
  assert.equal(report.inspect()?.changes.size,0)
  assert.equal(pair.prompts(),undefined)
  assert.equal(pair.trial(),undefined)
  assert.deepEqual(compileAdvisoryCompass(o.state),d0)
  assert.deepEqual(o.state,initial)
})

test('普通轮转移出近期的来源可回原分支复核。新正文即使只改口也要另审', () => {
  const { o,report,add,meet } = run()
  for (let i=0; i<55; i++) add('嗯。','丁婶在教我打毛衣。',['丁婶'])
  assert.ok(!o.state.micro.recentFacts.some(f => f.floor === 4))
  meet()
  const seen = report.inspect()!
  const p = seen.approve([1,2])!
  assert.ok(p.prompts()?.trial.includes('江伯接过旧快门'))
  add('他没送来？','桑枝说江伯昨晚才把旧快门退回来，一直没动过。',['桑枝'])
  assert.equal(p.prompts(),undefined)
  assert.equal(seen.approve([1,2]),undefined)
  // Only a human re-reading the later story can judge this contradiction.
  assert.ok(Object.values(report.inspect()!.lines).some(s => s.includes('一直没动过')))
  report.revoke(1)
  assert.deepEqual([...report.inspect()!.changes.keys()],[3])
})

test('未知人物、未来行、假来源、悬空依赖分别隔离，不改原编号。自动整份拒收与人工看单项分开', () => {
  const { o,wait,skip,meet } = carriage()
  wait(); skip()
  const task = study(o).investigate()!
  const result = task.receive(JSON.stringify({changes:[
    ...changes,
    {...changes[0],actor:'江伯和桑枝'},
    {...changes[0],window:'28.1'},
    {...changes[1],origin:'4.1'},
    {...changes[1],via:[4]},
    {...changes[1],via:[8]},
    {...changes[1],window:'1.1'},
    {...changes[1],window:'2.1'},
  ]}))!
  meet()
  const seen = result.inspect()!
  assert.equal(seen.wholeValid,false)
  assert.deepEqual(seen.rejected,[4,5,6,7,8,9,10])
  assert.ok(seen.approve([1,2])?.prompts())
})

for (const kind of ['编辑玩家楼','改正文','换选','删楼','切分支','场记更正','宿主通知撤销']) {
  test(kind + '时撤回审批与下游混写，拒收晚到回包', () => {
    const { o,chat,lab,report,meet } = run()
    meet()
    const pair = report.inspect()!.approve([1,2])!
    assert.ok(pair.prompts())
    const late = study(o).investigate()!
    if (kind === '编辑玩家楼') chat[1].mes = '别拍我。'
    if (kind === '改正文') chat[4].mes = '<game>江伯没有来。</game>'
    if (kind === '换选') Object.assign(chat[4],{ swipe_id:1,swipes:[chat[4].mes,chat[4].mes] })
    if (kind === '删楼') chat.splice(-2)
    if (kind === '切分支') o.state.chatSessionId += '-fork'
    if (kind === '场记更正') o.state.micro.recentFacts[0].fact += '已更正'
    if (kind === '宿主通知撤销') { lab.close(); late.revoke() }
    assert.equal(late.receive(answer),undefined)
    pair.receiveTrial('迟到的混合稿')
    assert.equal(pair.trial(),undefined)
    assert.equal(pair.prompts(),undefined)
    assert.equal(report.inspect(),undefined)
  })
}

test('同样能入镜，江伯换办法和丁婶让客票分属两份试写。普通重读本已能拿到旧快门', () => {
  const { o, wait,skip,meet } = carriage()
  wait()
  skip()
  const a = study(o).investigate()!
  const b = study(o).investigate()!
  assert.deepEqual(a.request,b.request)
  const first = a.receive(answer)!
  const second = b.receive(JSON.stringify({changes:passenger}))!
  meet()
  const x = first.inspect()!.approve([1,2])!.prompts()!
  const y = second.inspect()!.approve([1,2])!.prompts()!
  assert.deepEqual([x.system,x.ordinary],[y.system,y.ordinary])
  assert.ok(x.ordinary.includes('旧快门'))
  assert.ok(!y.ordinary.includes('领工作证'))
  assert.ok(y.reread.includes('领工作证'))
  assert.ok(!y.reread.includes('多备了一张底片'))
  assert.ok(y.trial.includes('多备了一张底片'))
  assert.equal(y.trial.replace(y.supplement,''),y.reread)
  assert.ok(!y.trial.includes('悄悄踩'))
  assert.ok(!x.trial.includes('多备了一张底片'))
})

test('换掉旧人的依据，就算照常重逢也不能照搬她让票的故事', () => {
  const { o, chat, wait,skip,meet } = carriage()
  wait()
  skip()
  // Counterfactual branch. The proposed benefactor does not appear on this page.
  chat[8].mes = '<game>墙上只剩一幅线路图。</game>'
  const task = study(o).investigate()!
  const result = task.receive(JSON.stringify({changes:passenger}))!
  meet()
  const review = result.inspect()!
  assert.deepEqual(review.rejected,[1,2])
  assert.equal(review.approve([1,2]),undefined)
})

test('有真实行号仍可能编错时间。晚到的合影回包保持待核，不自动出现在读本、账或 D0', () => {
  const { o, wait, skip, meet } = carriage()
  const lab = study(o)
  wait()
  skip()
  const late = lab.investigate()!
  meet()
  const before = structuredClone(o.state)
  const counterfeit = {
    ...changes[1], via:[], move:'桑枝已经把明早那张合影寄给了我。', effect:'大家都看过明早的照片。'
  }
  const report = late.receive(JSON.stringify({changes:[counterfeit]}))!
  const view = report.inspect()!
  // Intentionally demonstrate a semantic false positive. The manual reviewer
  // can see the contradiction in 26.1. No simple chronology filter proves it.
  assert.equal(view.wholeValid,true)
  assert.equal(view.through,26)
  assert.equal(view.today,28)
  assert.ok(view.lines['26.1'].includes('明早'))
  report.revoke(1)
  assert.equal(view.approve([1]),undefined)
  assert.ok(!JSON.stringify(lab.read()).includes('寄给了我'))
  assert.ok(!compileAdvisoryCompass(o.state).d0Text.includes('寄给了我'))
  assert.deepEqual(o.state,before)
})

test('独立整理可继续。新一期开工不销毁早先依据，也不把旧猜想当作这次的历史', () => {
  const {o,lab,report,meet} = run()
  meet()
  const more = lab.investigate()!
  assert.ok(!more.request.user.includes('悄悄踩'))
  const empty = more.receive('{"changes":[]}')
  assert.equal(empty?.inspect()?.changes.size,0)
  const old = report.inspect()!.approve([1,2])!
  assert.ok(old.prompts()?.trial.includes('悄悄踩'))
  assert.ok(lab.edition()?.receive(reading(true)))
  assert.equal(lab.investigate(),undefined)
  assert.ok(!JSON.stringify(o.state).includes('悄悄踩'))
  assert.ok(!JSON.stringify(lab.read()).includes('悄悄踩'))
})

test('隐藏选段与未选 swipe 不进读本、取材或对照。外部替换当楼，审批作废', () => {
  const {o,chat,wait,skip,meet} = carriage()
  wait()
  skip()
  Object.assign(chat[14],{ hidden:true, mes:'<game>隐藏的楼</game>' })
  Object.assign(chat[16],{ swipes:[chat[16].mes,'<game>另一次摇出的私稿</game>'] })
  const lab = study(o)
  const pub = lab.edition()!
  const hidden = lab.investigate()!
  const report = hidden.receive(answer)!
  meet()
  const pair = report.inspect()!.approve([1,2])!
  for (const p of [pub.request.user, hidden.request.user, pair.prompts()!.trial]) {
    assert.ok(!p.includes('隐藏的楼'))
    assert.ok(!p.includes('另一次摇出的私稿'))
  }
  chat.at(-1)!.mes += '（改口）'
  assert.equal(pair.prompts(),undefined)
})

test('没见到旧人，第三个人在处理一张票。人物筛选会漏，手工复核只带回指定的依赖链', () => {
  const { o,wait,skip,atGate,add } = carriage()
  wait()
  skip()
  const job = study(o).investigate()!
  const report = job.receive(JSON.stringify({changes:[...passenger,changes[2]]}))!
  assert.equal(report.inspect()?.approve([1,2],{item:2,ref:'26.1'}),undefined)
  atGate()
  const review = report.inspect()!
  assert.equal(review.approve([1,2]),undefined)
  const witness = {item:2,ref:'28.1'}
  assert.equal(review.approve([1,2],{item:2,ref:'8.1'}),undefined)
  assert.equal(review.approve([1,2],{item:2,ref:'28.9'}),undefined)
  assert.equal(review.approve([2],witness),undefined)
  assert.equal(review.approve([1,2,3],witness),undefined)
  const alternate = review.approve([1,2],witness)!
  assert.equal(alternate.route,'manual_link')
  const p = alternate.prompts()!
  assert.ok(p.ordinary.includes('孔安'))
  assert.ok(p.reread.includes('照相馆只领工作证'))
  assert.ok(!p.reread.includes('多备了一张底片'))
  assert.ok(p.trial.includes('丁婶把自己领的纪念票'))
  assert.equal(p.trial.replace(p.supplement,''),p.reread)
  add('哪一张？','孔安递来一张水族馆的纪念票。',['孔安'])
  assert.equal(alternate.prompts(),undefined)
})

test('父项的行动窗口还没到，子项不能拿较早的一楼证明当时已来得及', () => {
  const { o,wait,skip } = carriage()
  wait()
  skip()
  const job = study(o).investigate()!
  const review = job.receive(JSON.stringify({ changes:[
    passenger[0], {...passenger[1], window:'24.1'}, changes[2],
  ] }))!.inspect()!
  assert.deepEqual(review.rejected,[2])
  assert.deepEqual([...review.changes.keys()],[1,3])
})
