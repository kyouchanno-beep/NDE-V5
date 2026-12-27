// Never surface provider, parser or host errors. Only errors created here
// carry a notice, independently of Error.message and possible subclasses.
const messages = {
  changed: '聊天或选中的回复已经改变，请重新打开绘卷。',
  pending: '请等本轮结算完成后再整理。',
  local: '本次没找到可核对的正文或称呼，未发出请求。可以继续玩，等名录更新。',
  tooLong: '最近的完整剧情仍放不下，或找不到可核对的称呼。未发出请求，已有读本仍在。',
  empty: '未收到有效稿件，已保留上次整理。',
  malformed: '稿件格式不完整，已保留上次整理。',
  unknownSource: '没有能核对出处的稿件，已保留上次整理。',
} as const
const known = new WeakMap<object, keyof typeof messages>()

export function failure(code: keyof typeof messages): Error {
  const error = new Error(messages[code])
  known.set(error, code)
  return error
}

export function notice(error: unknown): string {
  const code = error && typeof error === 'object' ? known.get(error) : undefined
  return code ? messages[code] : '本次整理未完成，聊天不受影响。'
}
