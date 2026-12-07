// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `npm run contracts:generate` instead.

export * from "./types.generated.js";
import {
  validateAttestation as raw_validateAttestation,
  validateCliOutput as raw_validateCliOutput,
  validateOwlGateConfig as raw_validateOwlGateConfig,
  validateFrameMetadata as raw_validateFrameMetadata,
  validateKetchupBrief as raw_validateKetchupBrief,
  validateModelSelection as raw_validateModelSelection,
  validateOracleConclusion as raw_validateOracleConclusion,
  validateOwlGatePolicy as raw_validateOwlGatePolicy,
  validateReviewerConclusion as raw_validateReviewerConclusion,
  validateVerdict as raw_validateVerdict,
  type RawValidationError,
  type RawValidator,
} from "./validators.generated.mjs";
import type { Attestation, CliOutput, OwlGateConfig, FrameMetadata, KetchupBrief, ModelSelection, OracleConclusion, OwlGatePolicy, ReviewerConclusion, Verdict } from "./types.generated.js";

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

export function validateAttestation(input: unknown): ContractValidationResult<Attestation> {
  return runValidator(raw_validateAttestation, input);
}

export function validateCliOutput(input: unknown): ContractValidationResult<CliOutput> {
  return runValidator(raw_validateCliOutput, input);
}

export function validateOwlGateConfig(input: unknown): ContractValidationResult<OwlGateConfig> {
  return runValidator(raw_validateOwlGateConfig, input);
}

export function validateFrameMetadata(input: unknown): ContractValidationResult<FrameMetadata> {
  return runValidator(raw_validateFrameMetadata, input);
}

export function validateKetchupBrief(input: unknown): ContractValidationResult<KetchupBrief> {
  return runValidator(raw_validateKetchupBrief, input);
}

export function validateModelSelection(input: unknown): ContractValidationResult<ModelSelection> {
  return runValidator(raw_validateModelSelection, input);
}

export function validateOracleConclusion(input: unknown): ContractValidationResult<OracleConclusion> {
  return runValidator(raw_validateOracleConclusion, input);
}

export function validateOwlGatePolicy(input: unknown): ContractValidationResult<OwlGatePolicy> {
  return runValidator(raw_validateOwlGatePolicy, input);
}

export function validateReviewerConclusion(input: unknown): ContractValidationResult<ReviewerConclusion> {
  return runValidator(raw_validateReviewerConclusion, input);
}

export function validateVerdict(input: unknown): ContractValidationResult<Verdict> {
  return runValidator(raw_validateVerdict, input);
}

export const CONTRACTS_SCHEMA_DIGEST = "58095698007a483a54727bed92cf281e941f63ac7eb34541fb9f93525bee983f";
export const VERDICT_SCHEMA_JSON = "{\n  \"$schema\": \"http://json-schema.org/draft-07/schema#\",\n  \"$id\": \"https://owlgate.dev/schemas/verdict.schema.json\",\n  \"title\": \"Verdict\",\n  \"type\": \"object\",\n  \"additionalProperties\": false,\n  \"required\": [\n    \"schema_version\",\n    \"run_id\",\n    \"nonce\",\n    \"gate\",\n    \"head_sha\",\n    \"decision\",\n    \"summary\",\n    \"findings\"\n  ],\n  \"properties\": {\n    \"schema_version\": {\n      \"const\": 1\n    },\n    \"run_id\": {\n      \"type\": \"string\",\n      \"minLength\": 1\n    },\n    \"nonce\": {\n      \"type\": \"string\",\n      \"minLength\": 1\n    },\n    \"gate\": {\n      \"type\": \"string\",\n      \"enum\": [\n        \"plan-review\",\n        \"decision\",\n        \"release-qa\",\n        \"arbitration\"\n      ]\n    },\n    \"head_sha\": {\n      \"type\": \"string\",\n      \"pattern\": \"^[0-9a-f]{40}$\"\n    },\n    \"decision\": {\n      \"type\": \"string\",\n      \"enum\": [\n        \"APPROVED\",\n        \"REJECTED\",\n        \"DECIDE\",\n        \"WAIVE_AND_MERGE\",\n        \"EXTEND\",\n        \"ESCALATE_HUMAN\"\n      ]\n    },\n    \"summary\": {\n      \"type\": \"string\",\n      \"minLength\": 1\n    },\n    \"findings\": {\n      \"type\": \"array\",\n      \"items\": {\n        \"$ref\": \"#/definitions/VerdictFinding\"\n      }\n    },\n    \"safety_facts\": {\n      \"type\": \"array\",\n      \"items\": {\n        \"$ref\": \"#/definitions/SafetyFact\"\n      }\n    },\n    \"follow_ups\": {\n      \"type\": \"array\",\n      \"items\": {\n        \"$ref\": \"#/definitions/FollowUp\"\n      }\n    },\n    \"option_id\": {\n      \"type\": \"string\",\n      \"minLength\": 1\n    },\n    \"rollback_plan\": {\n      \"type\": \"string\",\n      \"minLength\": 1\n    },\n    \"same_family\": {\n      \"type\": \"boolean\"\n    },\n    \"risk_flags\": {\n      \"type\": \"array\",\n      \"items\": {\n        \"$ref\": \"#/definitions/RiskFlag\"\n      },\n      \"uniqueItems\": true\n    },\n    \"review_scope\": {\n      \"type\": \"string\",\n      \"enum\": [\n        \"full\",\n        \"diff_review\",\n        \"delta\",\n        \"convergence\"\n      ]\n    },\n    \"prior_finding_statuses\": {\n      \"type\": \"array\",\n      \"items\": {\n        \"$ref\": \"#/definitions/PriorFindingStatus\"\n      }\n    },\n    \"waived_finding_ids\": {\n      \"type\": \"array\",\n      \"items\": {\n        \"type\": \"string\",\n        \"pattern\": \"^F[1-9][0-9]*$\"\n      },\n      \"uniqueItems\": true\n    }\n  },\n  \"definitions\": {\n    \"PriorFindingStatus\": {\n      \"type\": \"object\",\n      \"additionalProperties\": false,\n      \"required\": [\n        \"id\",\n        \"status\"\n      ],\n      \"properties\": {\n        \"id\": {\n          \"type\": \"string\",\n          \"pattern\": \"^F[1-9][0-9]*$\"\n        },\n        \"status\": {\n          \"type\": \"string\",\n          \"enum\": [\n            \"ADDRESSED\",\n            \"NOT_ADDRESSED\"\n          ]\n        },\n        \"note\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        }\n      }\n    },\n    \"RiskFlag\": {\n      \"type\": \"string\",\n      \"enum\": [\n        \"security\",\n        \"data_loss\",\n        \"irreversible\"\n      ]\n    },\n    \"ReproFile\": {\n      \"type\": \"object\",\n      \"additionalProperties\": false,\n      \"required\": [\n        \"path\",\n        \"content\"\n      ],\n      \"properties\": {\n        \"path\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"content\": {\n          \"type\": \"string\"\n        }\n      }\n    },\n    \"ReproExpect\": {\n      \"type\": \"object\",\n      \"additionalProperties\": false,\n      \"required\": [\n        \"exit\"\n      ],\n      \"properties\": {\n        \"exit\": {\n          \"oneOf\": [\n            {\n              \"const\": \"nonzero\"\n            },\n            {\n              \"type\": \"integer\",\n              \"minimum\": 0,\n              \"maximum\": 255\n            }\n          ]\n        },\n        \"output_regex\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        }\n      }\n    },\n    \"ReproSpec\": {\n      \"type\": \"object\",\n      \"additionalProperties\": false,\n      \"required\": [\n        \"cmd\",\n        \"expect\"\n      ],\n      \"properties\": {\n        \"cmd\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"files\": {\n          \"type\": \"array\",\n          \"items\": {\n            \"$ref\": \"#/definitions/ReproFile\"\n          }\n        },\n        \"expect\": {\n          \"$ref\": \"#/definitions/ReproExpect\"\n        }\n      }\n    },\n    \"VerdictFinding\": {\n      \"type\": \"object\",\n      \"additionalProperties\": false,\n      \"required\": [\n        \"id\",\n        \"severity\",\n        \"category\",\n        \"title\",\n        \"proof_type\"\n      ],\n      \"properties\": {\n        \"id\": {\n          \"type\": \"string\",\n          \"pattern\": \"^F[1-9][0-9]*$\"\n        },\n        \"severity\": {\n          \"type\": \"string\",\n          \"enum\": [\n            \"P0\",\n            \"P1\",\n            \"P2\"\n          ]\n        },\n        \"category\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"title\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"file\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"line\": {\n          \"type\": \"integer\",\n          \"minimum\": 1\n        },\n        \"proof_type\": {\n          \"type\": \"string\",\n          \"enum\": [\n            \"command_output\",\n            \"failing_test\",\n            \"file_line_trace\"\n          ]\n        },\n        \"repro\": {\n          \"$ref\": \"#/definitions/ReproSpec\"\n        },\n        \"trace\": {\n          \"type\": \"array\",\n          \"items\": {\n            \"type\": \"string\",\n            \"minLength\": 1\n          }\n        },\n        \"risk_flags\": {\n          \"type\": \"array\",\n          \"items\": {\n            \"$ref\": \"#/definitions/RiskFlag\"\n          },\n          \"uniqueItems\": true\n        },\n        \"resolved\": {\n          \"type\": \"boolean\"\n        },\n        \"covers\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        }\n      }\n    },\n    \"SafetyFact\": {\n      \"type\": \"object\",\n      \"additionalProperties\": false,\n      \"required\": [\n        \"fact\",\n        \"proof_level\"\n      ],\n      \"properties\": {\n        \"fact\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"proof_level\": {\n          \"type\": \"integer\",\n          \"enum\": [\n            1,\n            2,\n            3,\n            4,\n            5\n          ]\n        },\n        \"ref\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        }\n      }\n    },\n    \"FollowUp\": {\n      \"type\": \"object\",\n      \"additionalProperties\": false,\n      \"required\": [\n        \"title\",\n        \"category\",\n        \"details\"\n      ],\n      \"properties\": {\n        \"title\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"category\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"details\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"file\": {\n          \"type\": \"string\",\n          \"minLength\": 1\n        },\n        \"line\": {\n          \"type\": \"integer\",\n          \"minimum\": 1\n        }\n      }\n    }\n  }\n}";
