// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `npm run contracts:generate` instead.

import type { Attestation, CliOutput, OwlGateConfig, FrameMetadata, KetchupBrief, ModelSelection, OracleConclusion, OwlGatePolicy, ReviewerConclusion, Verdict } from "./types.generated.js";

export interface RawValidationError {
  instancePath: string;
  schemaPath: string;
  keyword: string;
  params: Record<string, unknown>;
  message?: string;
}

export interface RawValidator<T> {
  (data: unknown): data is T;
  errors?: RawValidationError[] | null;
}

export declare const validateAttestation: RawValidator<Attestation>;
export declare const validateCliOutput: RawValidator<CliOutput>;
export declare const validateOwlGateConfig: RawValidator<OwlGateConfig>;
export declare const validateFrameMetadata: RawValidator<FrameMetadata>;
export declare const validateKetchupBrief: RawValidator<KetchupBrief>;
export declare const validateModelSelection: RawValidator<ModelSelection>;
export declare const validateOracleConclusion: RawValidator<OracleConclusion>;
export declare const validateOwlGatePolicy: RawValidator<OwlGatePolicy>;
export declare const validateReviewerConclusion: RawValidator<ReviewerConclusion>;
export declare const validateVerdict: RawValidator<Verdict>;
