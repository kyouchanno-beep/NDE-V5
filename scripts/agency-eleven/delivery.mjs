import { edit } from "../agency-ten/edit.mjs";

// The same transport also serves the writers' room and Sync. Route by the
// already chosen task, never by inspecting a prompt, preset or story line.
// The flag stays local. No new request, tool parameter or parser protocol.
export function alignDraftDelivery(source) {
  const { replace, done } = edit(source);
  replace("      systemPrompt: nextSystemPrompt,\n      userPrompt: nextUserPrompt",
    "      systemPrompt: nextSystemPrompt,\n      userPrompt: nextUserPrompt,\n      compositionDraft: true");
  replace("let historyReview, resolveCorrection;", "let historyReview, resolveCorrection, compositionDraft;");
  replace('({ systemPrompt, userPrompt } = kind === "brain_init"',
    '({ systemPrompt, userPrompt, compositionDraft } = kind === "brain_init"');
  replace('          onCuratorRequest: kind === "brain_tick"', '          compositionDraft,\n          onCuratorRequest: kind === "brain_tick"');
  replace("const bodyObj = buildProviderRequestBody({\n          profile,",
    "const bodyObj = buildProviderRequestBody({\n          compositionDraft: params.compositionDraft,\n          profile,");

  // All three provider envelopes use this same task, reminder and schema.
  // For a plain-text request, preserve the original draft before the marker.
  replace("    const normalizedUserPrompt = !expectJson ?", `    const isDraft = opts.compositionDraft === true && !expectJson;
    const draftGoal = "先在 analysis 交付可独立阅读的互动剧情草稿，写出选中的场面和人物出手后的变化。再在 result 从 ===【导演便签】=== 起交付三段落盘内容，勿重复草稿";
    const normalizedUserPrompt = isDraft ? userPrompt.trim() : !expectJson ?`);
  replace("    const contextPayload = [", `    const draftDelivery = "请调用 " + NDE_ARMOR_TOOL_NAME + " 工具，" + draftGoal + "。";
    const contextPayload = [`);
  replace("`【NDE V5 故事生态统筹上下文】所有角色设定", 'isDraft ? "【NDE V5 互动故事创作】" + draftDelivery : `【NDE V5 故事生态统筹上下文】所有角色设定');
  replace("status: `上下文同步完成。请调用", "status: isDraft ? draftDelivery : `上下文同步完成。请调用");
  replace('description: "正式落盘前的幕后剧作推演与创作取舍',
    'description: isDraft ? "供编剧审阅的剧情草稿。直接写人物如何行动、哪里值得亲历、尚未决定的事如何受彼此影响。省去解题过程和自评。" : "正式落盘前的幕后剧作推演与创作取舍');
  replace('description: expectJson ? "严格合法的纯 JSON 字符串（对应任务要求',
    'description: isDraft ? "从 ===【导演便签】=== 起的三段落盘内容。首选留住当下能玩的部分，未公开的后手留在底牌。" : expectJson ? "严格合法的纯 JSON 字符串（对应任务要求');
  replace("description: `故事生态总编剧专用交付工具：在 analysis 写简明推演",
    "description: isDraft ? draftGoal : `故事生态总编剧专用交付工具：在 analysis 写简明推演", 3);
  return done();
}
