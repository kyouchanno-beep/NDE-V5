/**
 * Frozen Pre-P1 Baseline Snapshot captured from untouched NDE V5.3.3
 * BEFORE any Phase 1 / Pizza Model modifications to `nde-v5/`.
 * Mirror of `eval/reports/baseline-v5.3.3-pre-p1.json` for browser & unit-test diffs.
 */
export interface PreP1BaselineSnapshot {
  capturedAt: string;
  version: string;
  l0: {
    total: number;
    passed: number;
    failedIds: string[];
  };
  q4Verification: {
    shownCount_0: { syncUserPromptDiffers: boolean; brainUserPromptDiffers: boolean; brainUserContainsCardText: boolean };
    shownCount_1: { syncUserPromptDiffers: boolean; brainUserPromptDiffers: boolean; brainUserContainsCardText: boolean };
    shownCount_2: { syncUserPromptDiffers: boolean; brainUserPromptDiffers: boolean; brainUserContainsCardText: boolean; brainUserContainsWeiLuoBi: boolean };
  };
  p1DefectsBeforeFix: {
    candidateFocusPassedToSync: boolean;
    syncHasInProgressField: boolean;
    d0VerbatimRepeatsOpening: boolean;
    caseBFunnelModeAfterInvestingWithoutConsume: string;
    requiresSparkIdsBlindAutoPickedIds: string[];
    stalePlotExposedToSync: boolean;
    staleTraceExposedToSync: boolean;
    brainUsesWeiLuoBiWording: boolean;
  };
  promptFootprint: {
    syncSystemCharsSimple: number;
    brainTickSystemChars: number;
    loadTiers: Array<{
      id: string;
      tierLabel: string;
      systemChars: number;
      userChars: number;
      jsonTopLevelFieldCount: number;
    }>;
  };
}

export const PRE_P1_BASELINE_V533: PreP1BaselineSnapshot = {
  capturedAt: "2026-12-18T00:46:08.466Z",
  version: "V5.3.3-pre-P1",
  l0: {
    total: 9,
    passed: 7,
    failedIds: ["L0-01B", "L0-02B"],
  },
  q4Verification: {
    shownCount_0: {
      syncUserPromptDiffers: true,
      brainUserPromptDiffers: false,
      brainUserContainsCardText: false,
    },
    shownCount_1: {
      syncUserPromptDiffers: true,
      brainUserPromptDiffers: false,
      brainUserContainsCardText: false,
    },
    shownCount_2: {
      syncUserPromptDiffers: true,
      brainUserPromptDiffers: true,
      brainUserContainsCardText: true,
      brainUserContainsWeiLuoBi: true,
    },
  },
  p1DefectsBeforeFix: {
    candidateFocusPassedToSync: false,
    syncHasInProgressField: false,
    d0VerbatimRepeatsOpening: true,
    caseBFunnelModeAfterInvestingWithoutConsume: "spread",
    requiresSparkIdsBlindAutoPickedIds: ["SP_L2"],
    stalePlotExposedToSync: true,
    staleTraceExposedToSync: true,
    brainUsesWeiLuoBiWording: true,
  },
  promptFootprint: {
    syncSystemCharsSimple: 3467,
    brainTickSystemChars: 5716,
    loadTiers: [
      { id: "LOAD-A", tierLabel: "Tier A", systemChars: 4147, userChars: 619, jsonTopLevelFieldCount: 19 },
      { id: "LOAD-B", tierLabel: "Tier B", systemChars: 4147, userChars: 824, jsonTopLevelFieldCount: 19 },
      { id: "LOAD-C", tierLabel: "Tier C", systemChars: 4334, userChars: 809, jsonTopLevelFieldCount: 20 },
      { id: "LOAD-D", tierLabel: "Tier D", systemChars: 5237, userChars: 875, jsonTopLevelFieldCount: 21 },
      { id: "LOAD-E", tierLabel: "Tier E", systemChars: 5648, userChars: 938, jsonTopLevelFieldCount: 22 },
      { id: "LOAD-F", tierLabel: "Tier F", systemChars: 5445, userChars: 2922, jsonTopLevelFieldCount: 22 },
      { id: "ATTN-POS-MID", tierLabel: "Middle Position", systemChars: 3882, userChars: 1308, jsonTopLevelFieldCount: 18 },
      { id: "ATTN-DISTRACTOR", tierLabel: "High-Salience Distractor", systemChars: 3882, userChars: 366, jsonTopLevelFieldCount: 18 },
      { id: "ATTN-CONFLICT", tierLabel: "Prose > History", systemChars: 3882, userChars: 544, jsonTopLevelFieldCount: 18 },
    ],
  },
};
