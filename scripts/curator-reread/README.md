# 史官重读 · 那半寸为什么值得留下

[本轮发现与取舍](../../DOC/RESEARCH/Curator_长篇重读与再发现.md) · [绘卷和史官的分工](../../DOC/项目档案/08_世界绘卷与史官.md) · [原有公开整理](../curator-public/README.md)

在银幕后替人配雨的阿满终于坐到了前排。学徒偏在这时弄错了。把阿满头一回教人时的反应和这一次放在一起，才看出当个观众有多难。

## 直接试读

在仓库根目录安装好原有依赖后执行。使用公开的原创故事，不读聊天、不联网、不写存档。

```sh
node --import tsx scripts/curator-reread/demo.ts
node --import tsx scripts/curator-reread/demo.ts evidence
node --import tsx scripts/curator-reread/demo.ts packet
```

第一条读重读稿，第二条展开出处，第三条查看独立读者当时拿到的材料。前两条回放已有解读，文字做过编辑，保留当时的分组。它们不会在本机自动想出解读。露台的两期原整理均为手写，走[既有收取与还原流程](../curator-public/sample.ts)。重读者拿到了选段，没有读到前人的解释和配对。

再试着设想第二年。林桥刚放下银幕，开了瓶汽水。这回谁会做什么？以下三份稿只打印写作材料，可离线分别交给没看过其他版本的读者。运行脚本本身不会发请求。

```sh
node --import tsx scripts/curator-reread/demo.ts baseline
node --import tsx scripts/curator-reread/demo.ts chronology
node --import tsx scripts/curator-reread/demo.ts paired
```

[三份稿](beside.ts)依次是原有整理、原有整理加时间顺序的全部选段、同样材料再加并读分组。后一份完整保留前一份。未被选为依据的原文也保留，避免删掉能推翻解释的后来一句。分组只给编号与读法说明，解读句和对人物的判断都不递。后一份多了提示，比较中有阅读注意力的差别。没有发现时不用做这份对照。

## 换一段经历的办法

这是供内部研究的 TypeScript 接口。公开素材已经由原有取材层核过可见性和逐字出处。这里不接收原始聊天、储存位置、待演卡或未经核验的模型回包作为材料。简例用露台，换真实素材时每次都要向宿主重新取得对应视图。

```ts
import { cinema } from "../curator-public/sample";
import { prepareReread } from "./reader";

const [, reading] = cinema();
const study = prepareReread(() => ({ branch: "roof", revision: "after", reading }));
if (study) {
  // 离线查看材料。只把同一轮的答卷交还这一个会话。
  console.log(study.messages);
  const result = study.review({ discoveries: [] });
  console.log(result?.throughFloor, study.read());
  study.revoke();
}
```

- [重读入口](reader.ts)只取每笔的楼号、引文和可选的旧分类。按楼、原句去重，相同文字在不同楼仍是不同出处。局部编号不跨请求。每个发现用 `reading` 写具体读法，`support` 引不同楼的原文，`counter` 留可能动摇它的原文，`limit` 说清不能断言什么。跨楼是这项研究的题意，跟一场独处是否值得收录无关。
- 同一会话只收一次结果。空数组表示这次读完没有发现，`undefined` 表示不可用。每次读取都通过原会话重查。换分支、换选本、改变材料、推进版本会撤下旧解读。宿主须更新 `revision`，包括内容碰巧一样的切换和仅有玩家楼的变化。换档、停止或取消时主动 `revoke()`。不要缓存旧副本、跨会话套用编号或把解读当作已核实的事实。
- **逐批保留更正。** 若有多期修订，先以同一选本校验全段历史。失败、截短、缺批或时点改变时停止。把逐批恢复的原句和起止楼传给 [fromCheckedEditions](batches.ts)，再用返回值作 `reading`。它保留变化、交汇和别称撤回的出处，舍弃映射和前人解释。若手头只有合并后的阅读视图，可以研究选段，不能宣称读完了更正。只留在玩家输入里的改口依然可能缺席。
- 上游对齐楼号、可见性和原字，这里只校验结构、时点和编号。两层都不保证含义正确。公开只是指本分支已展示的故事，绝不等于可以对外分享。仅供离线核对，不能自动进入人物身份、事实账、Brain、Sync 或 @D0。

## 回归

```sh
node --import tsx --test --test-concurrency=1 scripts/curator-reread/*.test.ts scripts/curator-public/*.test.ts
npm run lint
```

比较前先问原整理自己已经说清了什么。若差别只有语气，不为此加一个后台调用。正式绘卷、史官运行时和酒馆脚本没有引入本目录。
