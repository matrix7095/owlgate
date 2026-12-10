// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `npm run contracts:generate` instead.

export * from "./types.generated.js";
import {
  validateCliOutput as raw_validateCliOutput,
  validateOracleConclusion as raw_validateOracleConclusion,
  validateOwlGatePolicyOverlay as raw_validateOwlGatePolicyOverlay,
  validateOwlGatePolicy as raw_validateOwlGatePolicy,
  validateReviewerConclusion as raw_validateReviewerConclusion,
  type RawValidationError,
  type RawValidator,
} from "./validators.generated.mjs";
import type { CliOutput, OracleConclusion, OwlGatePolicyOverlay, OwlGatePolicy, ReviewerConclusion } from "./types.generated.js";

export interface ContractValidationIssue {
  readonly path: string;
  readonly keyword: string;
  readonly message: string;
}

export type ContractValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ContractValidationIssue[] };

function runValidator<T>(
  validator: RawValidator<T>,
  input: unknown,
): ContractValidationResult<T> {
  if (validator(input)) {
    return { ok: true, value: input };
  }
  const rawErrors: readonly RawValidationError[] = validator.errors ?? [];
  return {
    ok: false,
    issues: rawErrors.map((err) => {
      const extraProp =
        typeof err.params["additionalProperty"] === "string"
          ? ` (additionalProperty: "${err.params["additionalProperty"]}")`
          : typeof err.params["missingProperty"] === "string"
            ? ` (missingProperty: "${err.params["missingProperty"]}")`
            : "";
      return {
        path: err.instancePath || "/",
        keyword: err.keyword,
        message: `${err.message ?? "validation failed"}${extraProp}`,
      };
    }),
  };
}

export function validateCliOutput(input: unknown): ContractValidationResult<CliOutput> {
  return runValidator(raw_validateCliOutput, input);
}

export function validateOracleConclusion(input: unknown): ContractValidationResult<OracleConclusion> {
  return runValidator(raw_validateOracleConclusion, input);
}

export function validateOwlGatePolicyOverlay(input: unknown): ContractValidationResult<OwlGatePolicyOverlay> {
  return runValidator(raw_validateOwlGatePolicyOverlay, input);
}

export function validateOwlGatePolicy(input: unknown): ContractValidationResult<OwlGatePolicy> {
  return runValidator(raw_validateOwlGatePolicy, input);
}

export function validateReviewerConclusion(input: unknown): ContractValidationResult<ReviewerConclusion> {
  return runValidator(raw_validateReviewerConclusion, input);
}

export const CONTRACTS_SCHEMA_DIGEST = "54c1a8500ed6ce1b82d81b9f7e57f91de1135344fadccf91f8750d17df67f9ea";
