import { cinema } from "../curator-public/sample";
import { prepareReread } from "./reader";

// A fictional continuation for an offline workshop. The only previous
// information in the base brief is the existing hand-edited thread text.
export function rooftop() {
  const [, reading] = cinema();
  const session = prepareReread(() => ({ branch: "rooftop", revision: "after-show", reading }));
  if (!session) throw Error("无法核对放映会摘录");
  const baseline = [
    "为一段互动故事构思眼前最值得玩的一场戏。写出人物自己会做的事，留给玩家真正可以参与、改道或离开的机会。用一个具体的开场让我看见它，别替玩家接话或行动。不需要讲解。",
    "镇上每年夏天在露台放同一部旧片。玩家是林桥。以下是上次散场时整理的往事。",
    ...reading.threads.map(t => t.changes.map(c => c.text).join("")),
    "又到第二年。阿满和吴桐都来了，电影还没开场。林桥刚说『我把银幕靠在墙边，开了瓶汽水。』",
  ].join("\n\n");
  return { baseline, session };
}
