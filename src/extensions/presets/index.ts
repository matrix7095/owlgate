import type { OwlGateConfig } from "../../contracts/index.js";
import type { PresetName } from "../../kernel/ports.js";

export interface PresetDefinition {
  readonly name: PresetName;
  readonly minSafetyProofLevel: 1 | 2 | 3 | 4 | 5;
  readonly requiresSandboxContainer: boolean;
  readonly requirePlanReviewForL2: boolean;
  readonly limits: OwlGateConfig["limits"];
  readonly overnightWindow: OwlGateConfig["overnightWindow"];
}

export const BUILTIN_PRESETS: Readonly<Record<PresetName, PresetDefinition>> = {
  "balanced-overnight": {
    name: "balanced-overnight",
    minSafetyProofLevel: 2,
    requiresSandboxContainer: false,
    requirePlanReviewForL2: false,
    limits: {
      maxQaRounds: 3,
      maxExtendedRounds: 5,
      maxWaiveFollowUps: 3,
      diffReviewMaxLines: 150,
      staleMultiplier: 1.5,
      defaultTimeoutMinutes: 30,
    },
    overnightWindow: { start: "23:00", end: "09:00" },
  },
  "afk-autopilot": {
    name: "afk-autopilot",
    minSafetyProofLevel: 3,
    requiresSandboxContainer: false,
    requirePlanReviewForL2: false,
    limits: {
      maxQaRounds: 3,
      maxExtendedRounds: 5,
      maxWaiveFollowUps: 3,
      diffReviewMaxLines: 150,
      staleMultiplier: 1.5,
      defaultTimeoutMinutes: 30,
    },
    overnightWindow: { start: "00:00", end: "23:59" },
  },
  "strict-guard": {
    name: "strict-guard",
    minSafetyProofLevel: 4,
    requiresSandboxContainer: true,
    requirePlanReviewForL2: true,
    limits: {
      maxQaRounds: 3,
      maxExtendedRounds: 5,
      maxWaiveFollowUps: 2,
      diffReviewMaxLines: 50,
      staleMultiplier: 1.5,
      defaultTimeoutMinutes: 30,
    },
    overnightWindow: { start: "23:00", end: "09:00" },
  },
  "lightweight-gate": {
    name: "lightweight-gate",
    minSafetyProofLevel: 1,
    requiresSandboxContainer: false,
    requirePlanReviewForL2: false,
    limits: {
      maxQaRounds: 2,
      maxExtendedRounds: 3,
      maxWaiveFollowUps: 3,
      diffReviewMaxLines: 200,
      staleMultiplier: 1.5,
      defaultTimeoutMinutes: 20,
    },
    overnightWindow: { start: "23:00", end: "09:00" },
  },
};
