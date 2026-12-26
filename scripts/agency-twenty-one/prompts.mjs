import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

// Rewrite fixed source literals in draft 20, never a player's text or an answer.
// A dormant possibility belongs to Brain alone. No new format for Sync or D0.
export function arrange(source) {
  const js = reviseInstructions(source, [
    ["本次任务【顺势续脉与主动编排】：",
      "本次任务【顺势续脉与主动编排】：顺着实演重选，谁会先动，带来什么原来玩不到的乐趣？若玩家持续投入，从他亲自做的事看，如今最上心的是哪一处？把那里编深，哪怕早已偏离最初的目标。正文做到了就从那里往后想，改道照接，拒绝过的别换皮重推，尽兴就收。"],
    ["- 若乐趣就在相处，",
      "- 若乐趣就在相处，哪一刻让这个人自己也来了兴致，或有所保留？他以为对方喜欢的是什么，听到回应后还会照原来的办法吗？让人尝到他自己的趣味。坦率相伴也很好，旧许可不替今天作主。"],
    ["  3. 当下临时策略与局势条件",
      "  3. `[硬底账]` 只记仍生效的筹码、交换口或临时博弈门槛。关联方未直接约束眼前场景时标 `暂隐`。失效、已解决或被绕过就退场，纯日常或已平账不硬凑。未演构思不入账。"],
    ["  4. `角色当下态度` 写这个人",
      "  4. `角色当下态度` 写这个人已经表现出的关切或本事，哪怕引子从未发生也成立。眼下能公开的办法归引子，必要前提归适用时机。尚未显露的动机和猜测留在幕后。"],
  ]);
  // The shared Init/Tick literal interpolates different evidence for the two.
  return replaceExactOnce(js,
    "若眼前的机会错过，分清谁还在意什么、凭什么再行动，谁已改变主意。写清还有用的现实制约与时机。单方说法注明归属，推测、尚未出手的计划与未决的场外进展留清前提。别替玩家追加承诺。已结清或失效的移出，勿抄未进场设定。",
    "单方说法注明归属，推测、计划与未决进展留清前提。设想引子一次也没演。换个场合仍值得一试、又难从实演或账上找回的办法，才留作未演构思。记谁凭什么能怎样做，少了什么就不成立。别抄整卡或当成人物已作的决定。重编按当事人最新选择取舍，已结清或失效的移出。别替玩家追加承诺，勿抄未进场设定。",
    "twenty-one:backstage");
}
