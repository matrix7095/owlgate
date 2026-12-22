// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `pnpm run contracts:generate` instead.

import type { CliOutput, OracleConclusion, OwlGatePolicyOverlay, OwlGatePolicy, ReviewerConclusion, StatusSnapshot } from "./types.generated.js";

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

export declare const validateCliOutput: RawValidator<CliOutput>;
export declare const validateOracleConclusion: RawValidator<OracleConclusion>;
export declare const validateOwlGatePolicyOverlay: RawValidator<OwlGatePolicyOverlay>;
export declare const validateOwlGatePolicy: RawValidator<OwlGatePolicy>;
export declare const validateReviewerConclusion: RawValidator<ReviewerConclusion>;
export declare const validateStatusSnapshot: RawValidator<StatusSnapshot>;
