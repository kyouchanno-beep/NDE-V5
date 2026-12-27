// R6 extracts the selected public assistant prose. Everything except the lines,
// through and attested names stays on this side of the writer boundary.
import type { Session } from '../../nde-v54/atlas'
import { isHiddenRow } from '../../scripts/curator-live/visibility'
import { collectSources, digest, type Interval, type Sources } from '../../scripts/chronicle-54/sources'
import { prepare } from './prepare'
import { failure } from './messages'
import { estimateTokens } from '../../nde-v54/llm'

export { digest }
export type Source = {
  edition: string
  through: number
  people: string[]
  chapters: { id: number; title: string }[]
  lines: Record<string, string>
}
export type Capture = Readonly<{ floor: number; key: string }>
type Snapshot = {
  check: Sources
  index: { floor: number; names: string[] }[]
  missingReplies: Set<number>
  source: Source
  proof: Interval
}
// Never put the raw passages, the live session or an API profile in a save.
// Serializing the handle gives just a floor and an opaque change detector.
const snapshots = new WeakMap<Capture, Snapshot>()
export const keyOf = (proof: Interval) => digest(['reading.1', proof.floor, proof.prefix, proof.revisions])

export function capture(o: Session): Capture | undefined {
  try {
    const { state, apiSettings } = o
    const { lastSyncedFloor: floor, unverifiedSwipeFloor } = state.micro
    const { chat } = o.host.getSTContext()
    if (o.isDisposed || !state.chatBindingKey?.trim() || !state.chatSessionId?.trim() ||
      !Array.isArray(chat) || !Number.isSafeInteger(floor) || floor < 0 || floor >= chat.length ||
      (unverifiedSwipeFloor !== undefined && unverifiedSwipeFloor !== -1) ||
      [apiSettings.customProseTags, apiSettings.customStripTags].some(v => v !== undefined && typeof v !== 'string')) return
    // Check only the selected row. Never dereference a sibling or hidden body.
    const missingReplies = new Set<number>()
    for (let i = 0; i <= floor; i++) {
      const row = chat[i]
      if (isHiddenRow(row)) continue
      const { mes, swipe_id: id = 0, swipes } = row
      if (typeof mes !== 'string' || !Number.isSafeInteger(id) || id < 0 ||
        (row.is_user !== undefined && typeof row.is_user !== 'boolean') ||
        (swipes !== undefined && !Array.isArray(swipes)) ||
        (swipes?.length ? (swipes.length > 1 && row.swipe_id === undefined) || swipes[id] !== mes : id !== 0)) return
      if (!row.is_user && mes.trim()) missingReplies.add(i)
    }
    const check = collectSources(o, state.worldAtlas, floor)
    if (!check || check.end !== floor || !check.current()) return
    const lines: Source['lines'] = {}
    const index: Snapshot['index'] = []
    for (const [f, page] of check.pages) {
      // A page with even one public passage counts, with or without names.
      missingReplies.delete(f)
      const passages = check.segments.get(f) ?? []
      let n = 0
      for (const p of passages) for (const t of p.split('\n')) {
        const line = t.trim()
        if (!line) continue
        if (/[|｜<]/u.test(line) || line.includes('{{')) return
        lines[f + '.' + (++n)] = line
      }
      const names = [...new Set(page.names)]
      if (names.some(name => !name.trim() || !passages.some(t => t.includes(name)))) return
      index.push({ floor: f, names })
    }
    if (index.at(-1)?.floor !== floor) index.push({ floor, names: [] })
    const people = [...new Set(index.flatMap(p => p.names))]
    const proof: Interval = {
      fromFloor: 0, floor, prefix: check.prefixes.get(floor) ?? '',
      revisions: [...check.revisions].sort(([a], [b]) => a - b)
    }
    // A gap at the tail can still display all prior names and editions.
    const key = proof.prefix ? keyOf(proof) : digest(['local', check.binding, proof, [...check.prefixes],
      apiSettings.customProseTags, apiSettings.customStripTags])
    const c = Object.freeze({ floor, key })
    if (!check.current()) return
    snapshots.set(c, { check, index, proof, missingReplies, source: { edition: key, through: floor, people, chapters: [], lines } })
    return c
  } catch { return }
}

export function snapshot(c: Capture, writing = false) {
  const s = snapshots.get(c)
  if (!s?.check.current()) throw failure('changed')
  if (writing) {
    if (s.check.tail !== c.floor) throw failure('pending')
    if (!s.proof.prefix || !s.source.people.length || !Object.keys(s.source.lines).length)
      throw failure('local')
  }
  return s
}

// Reading progresses while the writer is working. The writer is still
// replying to the exact material checked at dispatch. A draft never grants
// permission to publish it. valid() must run against a fresh live capture.
const issued = new WeakMap<Capture, Pick<Snapshot, 'source' | 'proof'> & { recent?: true }>()

// Tell the reader before a paid request. This does not issue a job or
// retain any excerpt. Recheck the final scope in makeJob at dispatch.
export function needsRecent(c: Capture, limit: number) {
  if (!(limit > 0)) return false
  const {system,user} = prepare(snapshot(c).source)
  return estimateTokens(system) + estimateTokens(user) > limit
}

// A normal edition is byte-for-byte the full job. When that won't fit the
// configured context, look for the longest continuous suffix of complete
// public pages. No earlier names, model-written book, notes or private rows
// go into this narrower job. Its proof still protects the entire timeline.
export function makeJob(c: Capture, limit = 0): ReturnType<typeof prepare> & { recent?: true } {
  const { source, proof, index } = snapshot(c, true)
  const job = prepare(source)
  if (!(limit > 0) || estimateTokens(job.system) + estimateTokens(job.user) <= limit) {
    issued.set(c, { source, proof })
    return job
  }
  issued.delete(c)
  const entries = Object.entries(source.lines)
  const available = new Set(entries.map(([key]) => Number(key.split('.')[0])))
  const pages = index.filter(p => available.has(p.floor))
  // A narrower source must start after the first readable page. In particular
  // never remove the end of a long reply, skip a costly middle scene, or ask
  // the model to fill in a missing ending.
  let lo = 1, hi = pages.length - 1
  let best: { chosen: Source; task: ReturnType<typeof prepare> } | undefined
  const system = job.system + '\n\n这期只读到了故事的近段，可能从一场戏中途开始。写这段里看得见的往来与变化。不要猜更早的经历、彼此初识或一贯如此。'
  const room = limit - estimateTokens(system)
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const start = pages[mid].floor
    const people = [...new Set(pages.slice(mid).flatMap(p => p.names))]
    if (!people.length) { hi = mid - 1; continue }
    const lines = Object.fromEntries(entries.filter(([k]) => Number(k.split('.')[0]) >= start))
    const chosen = { ...source, lines, people, chapters: [] }
    const task = { ...prepare(chosen), system }
    if (estimateTokens(task.user) > room) lo = mid + 1
    else {
      best = { chosen, task }
      hi = mid - 1
    }
  }
  if (!best) throw failure('tooLong')
  issued.set(c, { source: best.chosen, proof, recent: true })
  return { ...best.task, recent: true }
}

export function submitted(c: Capture): Pick<Snapshot, 'source' | 'proof'> & { recent?: true } {
  return issued.get(c) ?? snapshot(c, true)
}
