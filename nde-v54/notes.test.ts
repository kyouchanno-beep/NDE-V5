import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {createDefaultState, saveFloorCheckpoint, rollbackToFloor} from './state'

function prepared(){
 const s=createDefaultState('book')
 s.enabled = s.macro.initialized = true
 s.macro.initializedAtFloor=s.macro.lastBrainFloor=s.micro.lastSyncedFloor=2
 s.macro.backstageVault='商会按已交付的批次结算。'
 s.micro.lastBranchSig='row A'
 s.macro.directorPitch='交货'
 s.macro.latestBrainNotes='码头今晚歇工。'
 return saveFloorCheckpoint(s,2,0)
}

test('同一楼重抽两种开卷，底牌一致也不能把另一页手记借回来',()=>{
 const old=prepared()
 old.micro.lastBranchSig='row B'
 old.macro.directorPitch='退单'
 old.macro.latestBrainNotes='商人想拿回押金。'
 const next=saveFloorCheckpoint(old,2,1)
 const back=rollbackToFloor(next,2,0,2).state
 assert.equal(back.macro.directorPitch,'交货')
 assert.equal(back.macro.backstageVault,next.macro.backstageVault)
 assert.equal(back.macro.latestBrainNotes,'')
 assert.equal(back.micro.activeSwipeId,0)
 assert.equal(rollbackToFloor(next,2,1,2).state.macro.latestBrainNotes,next.macro.latestBrainNotes)
})

test('在后来一楼换页，两个版本共用的较早编排仍有手记',()=>{
 const s=prepared()
 s.micro.lastSyncedFloor=4
 s.micro.lastBranchSig='row C'
 const played=saveFloorCheckpoint(s,4,0)
 const back=rollbackToFloor(played,4,1,4).state
 assert.equal(back.macro.latestBrainNotes,s.macro.latestBrainNotes)
 assert.equal(back.micro.lastSyncedFloor,2)
})

test('从后楼回到编剧当楼，单一来源保留，多个开卷来源不猜',()=>{
  const s = prepared()
  const later = saveFloorCheckpoint(s, 4, 0)
  assert.equal(rollbackToFloor(later, 2).state.macro.latestBrainNotes, s.macro.latestBrainNotes)
  s.macro.latestBrainNotes = '另一条船。'
  const changed = saveFloorCheckpoint(saveFloorCheckpoint(s, 2, 1), 4, 0)
  // Normal checkpoint compaction discards the older sibling. No target
  // means a clean reset, not a reconstruction from the other edition.
  assert.equal(rollbackToFloor(changed, 2, 0, 2).restoredFloor, -1)
  // A restored/merged history can retain the skipped sibling as well.
  changed.checkpoints.unshift(s.checkpoints[0])
  const back = rollbackToFloor(changed, 2, 0, 2).state
  assert.equal(back.macro.latestBrainNotes, '')
  assert.equal(back.micro.activeSwipeId, 0)
})
