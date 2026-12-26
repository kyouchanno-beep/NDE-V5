// Replays one independent reading of the public, fictional cinema example.
// No file input, chat access, network, or calls to a provider.
import { compareReadings } from "./beside";
import { rooftop } from "./rooftop";

const { baseline, session } = rooftop();
const mode = process.argv[2] ?? "read";
const review = session.review({
  discoveries: [
    {
      reading: "去年那把椅子上还坐着一串枇杷。到今年散场，林桥问起果子，阿满摊开一把核。",
      support: [1, 2, 3, 7, 9, 12, 13], counter: [],
      limit: "阿满坐下有明文。单凭那把核，分不出谁吃了几个，也算不出她在椅子上坐了多久。",
    },
    {
      reading: "上回吴桐摇出一锅炒蚕豆，阿满伸手就托住他的腕子。这回交筛时还叮嘱他等车灯，偏偏雨下早了。把那只托人的手和离座的半寸放在一起，才觉得好笑又有点难得。真轮到自己当观众，得容得下这场下错时候的雨。",
      support: [4, 7, 8, 10, 11], counter: [],
      limit: "只写到阿满又坐回去笑了。那半寸像是还想上手帮忙，笑里究竟有什么，文中没点破。",
    },
  ],
});
if (!review) throw Error("无法核对重读稿");

if (mode === "read" || mode === "evidence") {
  console.log("露台放映会 · 散场以后\n离线试读，解读仅供讨论");
  for (const note of review.discoveries) {
    console.log("\n" + note.reading + "\n" + note.limit);
    if (mode !== "evidence") continue;
    for (const s of note.support) console.log(`  F${s.floor}　${s.quote}`);
    for (const s of note.counter) console.log(`  另看 F${s.floor}　${s.quote}`);
  }
} else if (mode === "packet") {
  console.log(JSON.stringify(session.messages, null, 2));
} else if (mode === "baseline" || mode === "chronology" || mode === "paired") {
  const comparison = compareReadings(baseline, session);
  if (!comparison) throw Error("无法复核当前材料");
  process.stdout.write(comparison[mode]);
} else {
  throw Error("可选 read / evidence / packet / baseline / chronology / paired");
}
