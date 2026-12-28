// Offline demonstration. Every answer below is hand-written. JSON on stdin,
// if supplied to review, can only replace the private report for this example.
import { readFileSync } from 'node:fs'
import { carriage, changes, passenger, reading } from './carriage'
import { study } from './study'

const mode = process.argv[2]
const { o,wait,skip,meet,atGate,add } = carriage()
const lab = study(o)
lab.edition()!.receive(reading())
wait()
const early = lab.investigate()!
early.receive('{"changes":[]}')
skip()
const page = lab.edition()!.receive(reading(true))!
const job = lab.investigate()!
if (mode === 'request') {
  console.log(JSON.stringify(job.request,null,2))
} else if (mode === 'review') {
  const report = job.receive(readFileSync(0,'utf8'))
  const audit = report?.inspect()
  if (!audit) throw Error('本次私稿无法收取')
  console.log(JSON.stringify({ ...audit,changes:Object.fromEntries(audit.changes) },null,2))
} else if (mode === 'indirect') {
  const report = job.receive(JSON.stringify({ changes:passenger }))!
  atGate()
  const now = report.inspect()!
  console.log('F28',now.lines['28.1'])
  console.log('仅看同楼称呼可否交稿',!!now.approve([1,2]))
  const inspected = now.approve([1,2],{ item:2, ref:'28.1' })!
  const p = inspected.prompts()!
  console.log('手工复核，私稿只增加',p.supplement)
  console.log('能复原等依据对照',p.trial.replace(p.supplement,'') === p.reread)
  add('哪一张？','孔安递来一张水族馆的纪念票。',['孔安'])
  console.log('F30',report.inspect()!.lines['30.1'])
  console.log('旧交接能否沿用',!!inspected.prompts())
} else {
  const other = study(o)
  const second = other.investigate()!
  const a = job.receive(JSON.stringify({changes}))!
  const b = second.receive(JSON.stringify({changes:passenger}))!
  // Cut here. Neither writer saw the subsequent encounter.
  const earlyDelivery = a.inspect()!.approve([1,2])
  const repeat = lab.investigate()
  meet()
  const test = a.inspect()!.approve([1,2])!
  const alt = b.inspect()!.approve([1,2])!
  const p = test.prompts()!
  const q = alt.prompts()!
  if (mode === 'pair') {
    console.log(JSON.stringify(q,null,2))
  } else {
    console.log('原创手写回放 · 无模型调用')
    console.log('F26 读本',page.stages.at(-1)?.frame?.chapters[0]?.turns[0]?.text)
    console.log('F26 重复申请，能否新增私稿',!!repeat)
    console.log('F26 与眼前人物尚无交集，能否交稿',!!earlyDelivery)
    console.log('F28 同一普通 Tick',p.ordinary === q.ordinary)
    console.table([p.ordinary,q.reread,q.trial].map((body,i) => ({
      '给编剧':['普通重读','补齐公开依据','再附私稿'][i],
      '旧快门':body.includes('江伯接过旧快门'),
      '工作证':body.includes('唯独照相馆只领工作证'),
      '让票':body.includes(passenger[0].move),
    })))
    console.log('手写甲',changes[0].move,changes[1].effect)
    console.log('手写乙',passenger[0].move,passenger[1].effect)
    console.log('移除私稿恰好还原等依据对照',q.trial.replace(q.supplement,'') === q.reread)
    alt.receiveTrial('混合稿')
    b.revoke(1)
    console.log('撤回让票后能否再读相关混合稿',!!alt.trial())
    console.log('另一份独立试验能否继续',!!test.prompts())
  }
}
