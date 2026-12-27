// Rebuild positions in this copy only. Never open the parent chat, re-sign
// a fact, copy a book, or use kinship, plans or unseen names from metadata.
import type { LiveReceipt, Session } from '../../nde-v54/atlas'
import type { ParentOfPage } from '../../scripts/world-atlas/data'

export function fromBranch(o: Session, receipt: LiveReceipt): ParentOfPage | undefined {
  const { state } = o
  const live = o.resolveLiveChatIdentity()
  const ctx = o.host.getSTContext()
  const parent = (ctx as {chatMetadata?: {main_chat?: unknown}}).chatMetadata?.main_chat
  if (!live.isReliable || live.groupId || !live.chatId || !live.bindingKey.startsWith(live.chatId+'::') ||
      live.bindingKey !== state.chatBindingKey || typeof parent !== 'string' || !parent.trim() || parent === live.chatId ||
      !Array.isArray(state.checkpoints) || (state.micro.unverifiedSwipeFloor ?? -1) !== -1) return
  const key = parent + live.bindingKey.slice(live.chatId.length)
  return fact => {
    const { floor, swipeId } = fact
    if (swipeId === undefined || fact.source !== 'sync') return
    const copies = state.checkpoints.filter(x => x?.floor === floor && x.swipeId === swipeId)
    if (copies.length !== 1) return
    const m = copies[0].micro
    const seen = m?.settledPage
    if (!seen || seen.floor !== floor || m.lastSyncedFloor !== floor || m.activeSwipeFloor !== floor ||
        m.activeSwipeId !== swipeId || (m.unverifiedSwipeFloor ?? -1) !== -1 ||
        !m.recentFacts?.some(f => f.floor === floor && f.swipeId === swipeId && f.id === fact.id &&
          f.source === 'sync' && !f.supersededById && f.epistemicType === 'fact' && f.certainty === 'confirmed' &&
          f.branchSig === fact.branchSig && f.fact === fact.fact &&
          JSON.stringify(f.involvedEntities) === JSON.stringify(fact.involvedEntities))) return

    // The caller has checked visibility and the selections used by this receipt.
    const now = receipt(floor, swipeId)
    if (now?.floor === floor && now.size === seen.size && now.digest === seen.digest) return key
  }
}
