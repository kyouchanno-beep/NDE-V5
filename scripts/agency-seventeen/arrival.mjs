import { edit } from "../agency-ten/edit.mjs";

// Only a successful automatic soft request with a matching offer and a
// second settlement of the same live activity can reserve the current scene.
// This argument is local to the request. It never enters a model payload.
export function protectScene(source) {
  const { replace, done } = edit(source);
  replace("        void this.runBrain(wake.kind, false, wake.reason);",
    `        const prepareAhead = !manual && isNewAssistantFloor && reviewedChoice?.ongoingIds?.length &&
          !wakeupOpts.controllerChanged && !hasNewWb && syncCommitted &&
          syncValidation.value.next_stage_mode === "replan_now" && syncValidation.value.scene_shifted === false &&
          this.state.micro.lastPartnerWakeDecision === "soft" && !hasUnappliedDirectiveChange(this.state) &&
          sharedPlay(this.state, hCtx, this.state.macro.funnel).some(id => reviewedChoice.ongoingIds.includes(id));
        void this.runBrain(wake.kind, false, wake.reason, prepareAhead ? latest.floor : undefined);`);
  replace('    async runBrain(kind, manual = false, wakeReason = "") {',
    '    async runBrain(kind, manual = false, wakeReason = "", liveFloor) {');
  // A reply that has already advanced takes the original late-ideas path.
  // Otherwise retain the new plan and let Sync select from it after play,
  // rather than previewing an unconfirmed future appointment immediately.
  replace("      this.state = outcome.state;\n      if (outcome.accepted) {",
    `      if (outcome.accepted && !manual && kind === "brain_tick" && !parsedPayload.noop &&
          liveFloor === baseFloor && liveFloor === this.state.micro.lastSyncedFloor &&
          this.state.micro.lastPartnerWakeDecision === "soft" && !hCtx.hasExplicitDirectorNote &&
          !isManualPickReason(this.state.micro) && !isManualBlankReason(this.state.micro) &&
          outcome.state.micro.nextD0Action === "auto" && outcome.state.macro.funnel?.mode !== "directed") {
        const micro = outcome.state.micro;
        micro.nextD0Action = "keep_blank";
        micro.nextD0ReasonCode = "live_scene_continue";
        micro.nextD0Reason = "现场正在续演，新安排留给场记按实况选用";
      }
      this.state = outcome.state;
      if (outcome.accepted) {`);
  return done();
}
