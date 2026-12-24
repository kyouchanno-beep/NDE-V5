// Browser-only fixture. The HTML builder bundles this entry separately from ST.
// Both the prose and simulated Sync clues are original, never a player's chat.
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { openScroll } from "../curator-scroll/source";
import { collectAtlas, projectAtlas, type AtlasIndex, type AtlasSession } from "./data";
import { mountAtlas } from "./view";

const sample: [string[], string][] = [
  [["林夏", "圆圆"], "圆圆第一次走进播音室，给林夏带了只空磁带盒。她爸爸的船夜里回来，在海湾口拉两声长笛。她想把笛声录给住在山里的外婆听。"],
  [["何叔", "林夏"], "何叔把耳机摘下来递给林夏。大风在话筒里响得像一列火车，船笛一点也听不见。"],
  [["林夏", "阿照"], "阿照带着林夏下到旧盐仓，关上两扇沉甸甸的木门。风声忽然断了，一只鸥在窗台上跺了跺脚。"],
  [["阿照", "于师傅"], "于师傅把一把钥匙抛给阿照，叫他天亮前把盐仓的门锁好。"],
  [["白鲟号", "林夏"], "夜里十一点，白鲟号在湾口拉响汽笛。林夏靠着盐袋坐在地上，看录音机上两根细针分别跳了两次。"],
  [["林夏", "于师傅"], "于师傅来收钥匙的时候，林夏把录下的汽笛放给他听。老头从头听到尾，说，明早我把漏雨的那块瓦也换了。"],
  [["圆圆", "林夏"], "林夏再见到圆圆时，盒里已经多了一盘磁带。圆圆把它翻到背面。外婆寄回来的山雨，在播音室里下了整整半个钟头。"],
  [["青禾", "林夏"], "林夏把山雨放完，正要报明天的潮汐，青禾从玻璃那头举起一张纸，写着「我也想寄一段」。纸底下画了一口井。"],
  [["林夏", "圆圆"], "暑假还剩最后一天，林夏从播音室门上揭下自己的值班表，圆圆把一张新表贴上去。周日夜里那一格，第一次填的是圆圆的名字。"],
];

const chatBindingKey = "fictional-harbour";
const chat: { mes: string }[] = [];
const session: AtlasSession = {
  host: { getSTContext: () => ({ chat }) },
  apiSettings: {},
  resolveLiveChatIdentity: () => ({ bindingKey: chatBindingKey, isReliable: true, groupId: "" }),
  state: { chatBindingKey, chatSessionId: "summer", micro: { lastSyncedFloor: -1, recentFacts: [] } },
};
let index: AtlasIndex | undefined;
sample.forEach(([involvedEntities, text], floor) => {
  chat.push({ mes: text });
  session.state.micro.lastSyncedFloor = floor;
  // Exercise incremental retention. Only the newest clue survives here.
  session.state.micro.recentFacts = [{
    id: "sample-" + floor, floor, swipeId: 0, fact: text, involvedEntities,
    source: "sync", epistemicType: "fact", certainty: "confirmed",
    branchSig: computeBranchSig({ chatBindingKey, floor, swipeId: 0, proseAnchor: normalizeProseForTimelineGuard(text) }),
  }];
  index = collectAtlas(session, index);
});

const book = openScroll(session)!;
const atlas = projectAtlas(session, book, index);
document.title = "世界绘卷 · 海湾电台";
document.documentElement.lang = "zh-CN";
document.body.innerHTML = `
<style>
  html{background:#08141d}
  body{--paper:#0b1821;--ink:#f2f0e6;--quiet:#b1c7c8;--accent:#f5cf8e;--line:#afced938;--wash:#a8cece16;
    background:radial-gradient(ellipse at 50% 36%,#183341,#08141d 78%);min-height:100dvh;color:var(--ink);margin:0;
    font:15px/1.6 system-ui,sans-serif;color-scheme:dark}
  main{max-width:590px;margin:auto;padding:clamp(14px,3vw,30px) 16px}
  header,details{color:var(--quiet);font-size:14px}
  header{border-bottom:1px solid var(--line);padding-bottom:12px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  header strong{font:600 22px "Noto Serif CJK SC",serif;letter-spacing:.08em;color:var(--accent)}
  header span{margin-left:auto;font-size:13px}
  #atlas{margin-top:8px;overflow:auto;max-height:max(216px,100dvh - 156px)}
  #atlas:has(.wa-sky){max-height:none}
  details{border-top:1px solid var(--line);padding-top:8px}
  summary{cursor:pointer;line-height:2.7;color:var(--accent)}
  details p{margin:8px 0}
</style>
<main>
  <header><strong>世界绘卷</strong>海湾电台<span>模拟场记 · 自动索引</span></header>
  <div id="atlas"></div>
  <details>
    <summary>史官会怎样整理这段往来？〈手写示意〉</summary>
    <p>第一次进播音室，圆圆拿着空磁带盒，请林夏帮她录两声船笛。暑假结束，周日夜里值班的人换成了圆圆。</p>
    <p>上图按模拟场记中的称呼核对正文。这里的跨段整理为人工试写，尚未接入史官。</p>
  </details>
</main>`;
mountAtlas(document.getElementById("atlas")!, atlas, book.isCurrent);
