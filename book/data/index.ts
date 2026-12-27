// Read-only browser counterpart of the offline portrait and story compiler.
// A model can propose prose. It cannot declare the edition it belongs to.
import { matches, type Interval } from '../../scripts/chronicle-54/sources'
import type { Volume, Stage } from '../reader/view'
import type { Correction } from '../reader/errata'
import { digest, keyOf, snapshot, submitted, type Capture } from './source'
import { bind, receive } from './receive'
import { failure } from './messages'
import { storyFrame, storyPortraits } from './projection'

export { capture, makeJob, type Capture } from './source'
export { notice } from './messages'

type Draft = Pick<Stage, 'profiles' | 'frame' | 'recent'>
export type Entry = {
  version: 1
  floor: number
  key: string
  proof: Interval
  draft: Draft
  seal: string
  corrections?: Correction[]
  contactNotes?: Correction[]
}

const literal = (s: string) => s.normalize('NFC').replace(/\s+/gu, '')

export function consume(c: Capture, answer: string): Entry {
  const { source, proof, recent } = submitted(c)
  if (typeof answer !== 'string' || !answer.trim()) throw failure('empty')
  const text = answer.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  // Drop copied lines just like the offline reader, before retaining a title,
  // paragraph, or meeting. Never save the original reply or rejected fields.
  const lines = Object.values(source.lines).map(literal)
  const quoted = new Set(lines)
  const full = lines.join('')
  let parsed: unknown
  try {
    parsed = JSON.parse(text, (field, value: unknown) => {
      if ((field === 'text' || field === 'title') && typeof value === 'string') {
        const normalized = literal(value)
        if (quoted.has(normalized) || normalized.includes(full) || /[<|｜]|\{\{/u.test(value)) return ''
      }
      return value
    })
  } catch { throw failure('malformed') }
  // Do not let the legacy string decoder skip the checks above by unwrapping
  // JSON a second time. Only one complete object belongs to this response.
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw failure('malformed')
  const reading = receive(source, bind(source.edition, parsed))
  if (reading.mode !== 'current') throw failure('unknownSource')
  const frame = storyFrame(reading.book)
  const draft: Draft = { profiles: storyPortraits(reading).people, ...(recent && { recent }), ...(frame && { frame }) }
  const { floor, key } = c
  return { version: 1, floor, key, proof: structuredClone(proof), draft, seal: digest([key, draft]) }
}

// The entire prefix could have influenced this reading, including a correction
// not explicitly quoted. Later replies alone do not retire a previous edition.
function verified(s: ReturnType<typeof snapshot>, e: Entry): boolean {
  try {
    return e?.version === 1 && e.floor === e.proof.floor && e.floor <= s.check.end && e.proof.fromFloor === 0 &&
      e.key === keyOf(e.proof) && matches(s.check, e.proof) && e.seal === digest([e.key, e.draft])
  } catch { return false }
}
export function valid(c: Capture, e: Entry): boolean {
  try { return verified(snapshot(c), e) } catch { return false }
}

// A reader edit belongs to exactly the same verified edition as the text
// it amends. Keep the map local to the runtime. Only the public volume goes
// to the view, with no evidence, session data or writable entries.
export function readEdition(c: Capture, entries: Entry[], label: string) {
  const source = new Map<number, Entry>()
  const s = snapshot(c)
  const positions = new Map(s.index.map((p, i) => [p.floor, i]))
  const byTime = new Map<number, Stage>()
  for (const e of entries) {
    if (!verified(s, e)) continue
    const at = positions.get(e.floor)
    if (at === undefined) continue
    const { profiles, frame, recent } = structuredClone(e.draft)
    // Corroborate an absent reply with this verified edition's own settlement
    // record. A recent-only edition does not attest where its reading began.
    const missingReply = !recent && s.missingReplies.size > 0 && Array.isArray(e.proof.revisions) &&
      e.proof.revisions.some(row => Array.isArray(row) && row[0] <= e.floor && s.missingReplies.has(row[0]))
    source.set(at, e)
    byTime.set(at, { at, kind: 'direct', profiles, ...(recent && { recent }), ...(frame && { frame }),
      ...(missingReply && { missingReply: true }) })
  }
  const index = s.index.map(p => [...p.names])
  const stages = [...byTime.values()].sort((a, b) => a.at - b.at)
  const volume: Volume = { uid: digest(['reader.1', c.key, label, index, stages]), label, index, stages }
  return { volume, source }
}

export function volume(c: Capture, entries: Entry[], label: string): Volume {
  return readEdition(c, entries, label).volume
}
