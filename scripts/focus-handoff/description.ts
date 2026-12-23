import type {
  FunnelCandidateState,
  FunnelClosedRecord,
  FunnelFocusState,
  NdeV5State,
} from "../../nde-v5/types.ts";

// A prompt can quote existing evidence but cannot recover a discarded Brain directive.
// Keep a newly minted depth card's title separate from the authoritative focus name.
export function describeFocus(
  state: NdeV5State,
  focus: FunnelCandidateState | (FunnelFocusState & { displayFocus?: string })
): string {
  const candidate = "originFloor" in focus;
  const floors = new Set(candidate
    ? [focus.originFloor, focus.lastActiveFloor]
    : [...focus.landedL0Floors, focus.enteredFloor, focus.lastActiveFloor]);
  const records = (state.micro.recentFacts || []).filter(
    (rec) => floors.has(rec.floor) && !rec.supersededById
  );
  const unconfirmed = records.some(
    (rec) => rec.epistemicType !== "fact" || rec.certainty !== "confirmed"
  );
  const seeds = (state.micro.improvSeeds || []).filter((seed) => floors.has(seed.floor));
  const origin = candidate && records.filter((rec) => rec.floor === focus.originFloor);
  // An unbound title can be the content of a belief. A second, objective fact
  // on that floor does not establish where the title came from.
  const hideTitle = candidate && !focus.sourceSparkIds.length &&
    (!origin || origin.length !== 1 || unconfirmed);
  const parts = [
    `先核对玩家本人输入和相关楼层（${[...floors].map((f) => "F" + f).join("、")}）的可见记录，缺证据时保留不确定`,
  ];
  const label = (!candidate && focus.displayFocus) || focus.focus;
  if (!hideTitle) {
    parts.push(`待核标题「${label}」（仅供定位）`);
  } else if (candidate && focus.hasStructuredHook && seeds.length === 1 && seeds[0].floor === focus.originFloor) {
    parts.push(`同楼即兴切口「${seeds[0].detail}」（仅供核对）`);
  }
  if (!candidate && state.macro.lastBrainFloor >= focus.enteredFloor) {
    const tags = new Set((state.macro.sparks || [])
      .filter((sp) => sp.createdFloor === state.macro.lastBrainFloor && sp.funnelLayer &&
        sp.status === "available" && !sp.isSafeExit && !sp.blockedLeak && sp.sourceType !== "trace")
      .map((sp) => sp.focusTag?.trim())
      .filter(Boolean));
    const [tag] = tags;
    if (tag && tag !== label && tags.size === 1) {
      parts.push(`本盒纵深卡题「${tag}」（备选，是否同一件事仍须核对）`);
    }
  }

  if (unconfirmed) {
    parts.push("人物看法、猜测和计划请按持有者保留，不作既成事实或玩家兴趣依据");
  }
  if (seeds.length || records.length > new Set(records.map((rec) => rec.floor)).size) {
    parts.push("同楼层可能混有另一件事，勿整段绑定");
  }
  return parts.join("；");
}

export function describeExit(record: FunnelClosedRecord & { exitReason?: string }): string {
  switch (record.exitReason) {
    case "player_withdrawing":
      return "场记标记 player_stance=withdrawing，除非玩家主动重提，勿反复推销旧线";
    case "safe_exit":
      return "已核销退路切口，勿立刻拉回旧焦点";
    case "scene_shifted":
      return "场记标记 scene_shifted=true，不能据此断言玩家放弃";
    case "unengaged_timeout":
      return "连续两盒未见继续投入，勿反复推销";
    case "brain_spread":
      return "编剧标记铺开";
    case "brain_abort":
      return "编剧标记止损，勿反复推销";
    default:
      return "记录未细分具体原因，请核对近期正文和玩家选择，勿臆断放弃或反复推销";
  }
}
