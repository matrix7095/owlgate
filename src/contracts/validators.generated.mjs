// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `npm run contracts:generate` instead.
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// node_modules/ajv/dist/runtime/ucs2length.js
var require_ucs2length = __commonJS({
  "node_modules/ajv/dist/runtime/ucs2length.js"(exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    function ucs2length(str) {
      const len = str.length;
      let length = 0;
      let pos = 0;
      let value;
      while (pos < len) {
        length++;
        value = str.charCodeAt(pos++);
        if (value >= 55296 && value <= 56319 && pos < len) {
          value = str.charCodeAt(pos);
          if ((value & 64512) === 56320)
            pos++;
        }
      }
      return length;
    }
    exports.default = ucs2length;
    ucs2length.code = 'require("ajv/dist/runtime/ucs2length").default';
  }
});

// <stdin>
var validateCliOutput = validate10;
var func2 = require_ucs2length().default;
function validate10(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  ;
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.schema_version === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "schema_version" }, message: "must have required property 'schema_version'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.ok === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "ok" }, message: "must have required property 'ok'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    if (data.command === void 0) {
      const err2 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "command" }, message: "must have required property 'command'" };
      if (vErrors === null) {
        vErrors = [err2];
      } else {
        vErrors.push(err2);
      }
      errors++;
    }
    if (data.protocol_version === void 0) {
      const err3 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "protocol_version" }, message: "must have required property 'protocol_version'" };
      if (vErrors === null) {
        vErrors = [err3];
      } else {
        vErrors.push(err3);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "schema_version" || key0 === "ok" || key0 === "command" || key0 === "protocol_version" || key0 === "data" || key0 === "error" || key0 === "warnings" || key0 === "next_cursor")) {
        const err4 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      }
    }
    if (data.schema_version !== void 0) {
      if (1 !== data.schema_version) {
        const err5 = { instancePath: instancePath + "/schema_version", schemaPath: "#/properties/schema_version/const", keyword: "const", params: { allowedValue: 1 }, message: "must be equal to constant" };
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      }
    }
    if (data.ok !== void 0) {
      if (typeof data.ok !== "boolean") {
        const err6 = { instancePath: instancePath + "/ok", schemaPath: "#/properties/ok/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
        if (vErrors === null) {
          vErrors = [err6];
        } else {
          vErrors.push(err6);
        }
        errors++;
      }
    }
    if (data.command !== void 0) {
      let data2 = data.command;
      if (typeof data2 === "string") {
        if (func2(data2) < 1) {
          const err7 = { instancePath: instancePath + "/command", schemaPath: "#/properties/command/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
          if (vErrors === null) {
            vErrors = [err7];
          } else {
            vErrors.push(err7);
          }
          errors++;
        }
      } else {
        const err8 = { instancePath: instancePath + "/command", schemaPath: "#/properties/command/type", keyword: "type", params: { type: "string" }, message: "must be string" };
        if (vErrors === null) {
          vErrors = [err8];
        } else {
          vErrors.push(err8);
        }
        errors++;
      }
    }
    if (data.protocol_version !== void 0) {
      let data3 = data.protocol_version;
      if (!(typeof data3 == "number" && (!(data3 % 1) && !isNaN(data3)) && isFinite(data3))) {
        const err9 = { instancePath: instancePath + "/protocol_version", schemaPath: "#/properties/protocol_version/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
        if (vErrors === null) {
          vErrors = [err9];
        } else {
          vErrors.push(err9);
        }
        errors++;
      }
      if (typeof data3 == "number" && isFinite(data3)) {
        if (data3 < 1 || isNaN(data3)) {
          const err10 = { instancePath: instancePath + "/protocol_version", schemaPath: "#/properties/protocol_version/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
          if (vErrors === null) {
            vErrors = [err10];
          } else {
            vErrors.push(err10);
          }
          errors++;
        }
      }
    }
    if (data.data !== void 0) {
      let data4 = data.data;
      if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
      } else {
        const err11 = { instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      }
    }
    if (data.error !== void 0) {
      let data5 = data.error;
      if (data5 && typeof data5 == "object" && !Array.isArray(data5)) {
        if (data5.code === void 0) {
          const err12 = { instancePath: instancePath + "/error", schemaPath: "#/properties/error/required", keyword: "required", params: { missingProperty: "code" }, message: "must have required property 'code'" };
          if (vErrors === null) {
            vErrors = [err12];
          } else {
            vErrors.push(err12);
          }
          errors++;
        }
        if (data5.message === void 0) {
          const err13 = { instancePath: instancePath + "/error", schemaPath: "#/properties/error/required", keyword: "required", params: { missingProperty: "message" }, message: "must have required property 'message'" };
          if (vErrors === null) {
            vErrors = [err13];
          } else {
            vErrors.push(err13);
          }
          errors++;
        }
        for (const key1 in data5) {
          if (!(key1 === "code" || key1 === "message" || key1 === "next_command" || key1 === "details")) {
            const err14 = { instancePath: instancePath + "/error", schemaPath: "#/properties/error/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err14];
            } else {
              vErrors.push(err14);
            }
            errors++;
          }
        }
        if (data5.code !== void 0) {
          let data6 = data5.code;
          if (typeof data6 === "string") {
            if (func2(data6) < 1) {
              const err15 = { instancePath: instancePath + "/error/code", schemaPath: "#/properties/error/properties/code/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err15];
              } else {
                vErrors.push(err15);
              }
              errors++;
            }
          } else {
            const err16 = { instancePath: instancePath + "/error/code", schemaPath: "#/properties/error/properties/code/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err16];
            } else {
              vErrors.push(err16);
            }
            errors++;
          }
        }
        if (data5.message !== void 0) {
          let data7 = data5.message;
          if (typeof data7 === "string") {
            if (func2(data7) < 1) {
              const err17 = { instancePath: instancePath + "/error/message", schemaPath: "#/properties/error/properties/message/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err17];
              } else {
                vErrors.push(err17);
              }
              errors++;
            }
          } else {
            const err18 = { instancePath: instancePath + "/error/message", schemaPath: "#/properties/error/properties/message/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err18];
            } else {
              vErrors.push(err18);
            }
            errors++;
          }
        }
        if (data5.next_command !== void 0) {
          let data8 = data5.next_command;
          if (typeof data8 === "string") {
            if (func2(data8) < 1) {
              const err19 = { instancePath: instancePath + "/error/next_command", schemaPath: "#/properties/error/properties/next_command/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err19];
              } else {
                vErrors.push(err19);
              }
              errors++;
            }
          } else {
            const err20 = { instancePath: instancePath + "/error/next_command", schemaPath: "#/properties/error/properties/next_command/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err20];
            } else {
              vErrors.push(err20);
            }
            errors++;
          }
        }
        if (data5.details !== void 0) {
          let data9 = data5.details;
          if (data9 && typeof data9 == "object" && !Array.isArray(data9)) {
          } else {
            const err21 = { instancePath: instancePath + "/error/details", schemaPath: "#/properties/error/properties/details/type", keyword: "type", params: { type: "object" }, message: "must be object" };
            if (vErrors === null) {
              vErrors = [err21];
            } else {
              vErrors.push(err21);
            }
            errors++;
          }
        }
      } else {
        const err22 = { instancePath: instancePath + "/error", schemaPath: "#/properties/error/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err22];
        } else {
          vErrors.push(err22);
        }
        errors++;
      }
    }
    if (data.warnings !== void 0) {
      let data10 = data.warnings;
      if (Array.isArray(data10)) {
        const len0 = data10.length;
        for (let i0 = 0; i0 < len0; i0++) {
          if (typeof data10[i0] !== "string") {
            const err23 = { instancePath: instancePath + "/warnings/" + i0, schemaPath: "#/properties/warnings/items/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err23];
            } else {
              vErrors.push(err23);
            }
            errors++;
          }
        }
      } else {
        const err24 = { instancePath: instancePath + "/warnings", schemaPath: "#/properties/warnings/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err24];
        } else {
          vErrors.push(err24);
        }
        errors++;
      }
    }
    if (data.next_cursor !== void 0) {
      let data12 = data.next_cursor;
      if (typeof data12 === "string") {
        if (func2(data12) < 1) {
          const err25 = { instancePath: instancePath + "/next_cursor", schemaPath: "#/properties/next_cursor/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
          if (vErrors === null) {
            vErrors = [err25];
          } else {
            vErrors.push(err25);
          }
          errors++;
        }
      } else {
        const err26 = { instancePath: instancePath + "/next_cursor", schemaPath: "#/properties/next_cursor/type", keyword: "type", params: { type: "string" }, message: "must be string" };
        if (vErrors === null) {
          vErrors = [err26];
        } else {
          vErrors.push(err26);
        }
        errors++;
      }
    }
  } else {
    const err27 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err27];
    } else {
      vErrors.push(err27);
    }
    errors++;
  }
  validate10.errors = vErrors;
  return errors === 0;
}
var validateOracleConclusion = validate11;
var schema12 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/oracle-conclusion.schema.json", "title": "OracleConclusion", "type": "object", "additionalProperties": false, "required": ["kind", "result"], "properties": { "kind": { "type": "string", "enum": ["plan", "decide", "arbitrate"] }, "result": { "type": "string", "enum": ["APPROVE", "REVISE", "DECIDE", "ESCALATE_HUMAN", "RULED"] }, "option_id": { "type": ["string", "null"] }, "rollback_plan": { "type": ["string", "null"] }, "points": { "type": "array", "items": { "type": "string", "minLength": 1 } }, "findings": { "type": "array", "items": { "$ref": "#/definitions/OraclePlanFinding" } }, "resolved_prior_ids": { "type": "array", "items": { "type": "string", "minLength": 1 } }, "rulings": { "type": "array", "items": { "$ref": "#/definitions/OracleRuling" } } }, "definitions": { "OraclePlanFinding": { "type": "object", "additionalProperties": false, "required": ["id", "severity", "section", "claim", "acceptance_criteria", "prior_id"], "properties": { "id": { "type": "string", "minLength": 1 }, "severity": { "type": "string", "enum": ["blocker", "major", "minor"] }, "section": { "type": ["string", "null"] }, "claim": { "type": "string", "minLength": 1 }, "acceptance_criteria": { "type": ["string", "null"] }, "prior_id": { "type": ["string", "null"] } } }, "OracleRuling": { "type": "object", "additionalProperties": false, "required": ["finding_id", "ruling", "reason"], "properties": { "finding_id": { "type": "string", "minLength": 1 }, "ruling": { "type": "string", "enum": ["upheld", "overruled"] }, "reason": { "type": "string", "minLength": 1 } } } } };
var schema13 = { "type": "object", "additionalProperties": false, "required": ["id", "severity", "section", "claim", "acceptance_criteria", "prior_id"], "properties": { "id": { "type": "string", "minLength": 1 }, "severity": { "type": "string", "enum": ["blocker", "major", "minor"] }, "section": { "type": ["string", "null"] }, "claim": { "type": "string", "minLength": 1 }, "acceptance_criteria": { "type": ["string", "null"] }, "prior_id": { "type": ["string", "null"] } } };
var schema14 = { "type": "object", "additionalProperties": false, "required": ["finding_id", "ruling", "reason"], "properties": { "finding_id": { "type": "string", "minLength": 1 }, "ruling": { "type": "string", "enum": ["upheld", "overruled"] }, "reason": { "type": "string", "minLength": 1 } } };
function validate11(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  ;
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.kind === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "kind" }, message: "must have required property 'kind'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.result === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "result" }, message: "must have required property 'result'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "kind" || key0 === "result" || key0 === "option_id" || key0 === "rollback_plan" || key0 === "points" || key0 === "findings" || key0 === "resolved_prior_ids" || key0 === "rulings")) {
        const err2 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.kind !== void 0) {
      let data0 = data.kind;
      if (typeof data0 !== "string") {
        const err3 = { instancePath: instancePath + "/kind", schemaPath: "#/properties/kind/type", keyword: "type", params: { type: "string" }, message: "must be string" };
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      }
      if (!(data0 === "plan" || data0 === "decide" || data0 === "arbitrate")) {
        const err4 = { instancePath: instancePath + "/kind", schemaPath: "#/properties/kind/enum", keyword: "enum", params: { allowedValues: schema12.properties.kind.enum }, message: "must be equal to one of the allowed values" };
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      }
    }
    if (data.result !== void 0) {
      let data1 = data.result;
      if (typeof data1 !== "string") {
        const err5 = { instancePath: instancePath + "/result", schemaPath: "#/properties/result/type", keyword: "type", params: { type: "string" }, message: "must be string" };
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      }
      if (!(data1 === "APPROVE" || data1 === "REVISE" || data1 === "DECIDE" || data1 === "ESCALATE_HUMAN" || data1 === "RULED")) {
        const err6 = { instancePath: instancePath + "/result", schemaPath: "#/properties/result/enum", keyword: "enum", params: { allowedValues: schema12.properties.result.enum }, message: "must be equal to one of the allowed values" };
        if (vErrors === null) {
          vErrors = [err6];
        } else {
          vErrors.push(err6);
        }
        errors++;
      }
    }
    if (data.option_id !== void 0) {
      let data2 = data.option_id;
      if (typeof data2 !== "string" && data2 !== null) {
        const err7 = { instancePath: instancePath + "/option_id", schemaPath: "#/properties/option_id/type", keyword: "type", params: { type: schema12.properties.option_id.type }, message: "must be string,null" };
        if (vErrors === null) {
          vErrors = [err7];
        } else {
          vErrors.push(err7);
        }
        errors++;
      }
    }
    if (data.rollback_plan !== void 0) {
      let data3 = data.rollback_plan;
      if (typeof data3 !== "string" && data3 !== null) {
        const err8 = { instancePath: instancePath + "/rollback_plan", schemaPath: "#/properties/rollback_plan/type", keyword: "type", params: { type: schema12.properties.rollback_plan.type }, message: "must be string,null" };
        if (vErrors === null) {
          vErrors = [err8];
        } else {
          vErrors.push(err8);
        }
        errors++;
      }
    }
    if (data.points !== void 0) {
      let data4 = data.points;
      if (Array.isArray(data4)) {
        const len0 = data4.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data5 = data4[i0];
          if (typeof data5 === "string") {
            if (func2(data5) < 1) {
              const err9 = { instancePath: instancePath + "/points/" + i0, schemaPath: "#/properties/points/items/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err9];
              } else {
                vErrors.push(err9);
              }
              errors++;
            }
          } else {
            const err10 = { instancePath: instancePath + "/points/" + i0, schemaPath: "#/properties/points/items/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err10];
            } else {
              vErrors.push(err10);
            }
            errors++;
          }
        }
      } else {
        const err11 = { instancePath: instancePath + "/points", schemaPath: "#/properties/points/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      }
    }
    if (data.findings !== void 0) {
      let data6 = data.findings;
      if (Array.isArray(data6)) {
        const len1 = data6.length;
        for (let i1 = 0; i1 < len1; i1++) {
          let data7 = data6[i1];
          if (data7 && typeof data7 == "object" && !Array.isArray(data7)) {
            if (data7.id === void 0) {
              const err12 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/required", keyword: "required", params: { missingProperty: "id" }, message: "must have required property 'id'" };
              if (vErrors === null) {
                vErrors = [err12];
              } else {
                vErrors.push(err12);
              }
              errors++;
            }
            if (data7.severity === void 0) {
              const err13 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/required", keyword: "required", params: { missingProperty: "severity" }, message: "must have required property 'severity'" };
              if (vErrors === null) {
                vErrors = [err13];
              } else {
                vErrors.push(err13);
              }
              errors++;
            }
            if (data7.section === void 0) {
              const err14 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/required", keyword: "required", params: { missingProperty: "section" }, message: "must have required property 'section'" };
              if (vErrors === null) {
                vErrors = [err14];
              } else {
                vErrors.push(err14);
              }
              errors++;
            }
            if (data7.claim === void 0) {
              const err15 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/required", keyword: "required", params: { missingProperty: "claim" }, message: "must have required property 'claim'" };
              if (vErrors === null) {
                vErrors = [err15];
              } else {
                vErrors.push(err15);
              }
              errors++;
            }
            if (data7.acceptance_criteria === void 0) {
              const err16 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/required", keyword: "required", params: { missingProperty: "acceptance_criteria" }, message: "must have required property 'acceptance_criteria'" };
              if (vErrors === null) {
                vErrors = [err16];
              } else {
                vErrors.push(err16);
              }
              errors++;
            }
            if (data7.prior_id === void 0) {
              const err17 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/required", keyword: "required", params: { missingProperty: "prior_id" }, message: "must have required property 'prior_id'" };
              if (vErrors === null) {
                vErrors = [err17];
              } else {
                vErrors.push(err17);
              }
              errors++;
            }
            for (const key1 in data7) {
              if (!(key1 === "id" || key1 === "severity" || key1 === "section" || key1 === "claim" || key1 === "acceptance_criteria" || key1 === "prior_id")) {
                const err18 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                  vErrors = [err18];
                } else {
                  vErrors.push(err18);
                }
                errors++;
              }
            }
            if (data7.id !== void 0) {
              let data8 = data7.id;
              if (typeof data8 === "string") {
                if (func2(data8) < 1) {
                  const err19 = { instancePath: instancePath + "/findings/" + i1 + "/id", schemaPath: "#/definitions/OraclePlanFinding/properties/id/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err19];
                  } else {
                    vErrors.push(err19);
                  }
                  errors++;
                }
              } else {
                const err20 = { instancePath: instancePath + "/findings/" + i1 + "/id", schemaPath: "#/definitions/OraclePlanFinding/properties/id/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err20];
                } else {
                  vErrors.push(err20);
                }
                errors++;
              }
            }
            if (data7.severity !== void 0) {
              let data9 = data7.severity;
              if (typeof data9 !== "string") {
                const err21 = { instancePath: instancePath + "/findings/" + i1 + "/severity", schemaPath: "#/definitions/OraclePlanFinding/properties/severity/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err21];
                } else {
                  vErrors.push(err21);
                }
                errors++;
              }
              if (!(data9 === "blocker" || data9 === "major" || data9 === "minor")) {
                const err22 = { instancePath: instancePath + "/findings/" + i1 + "/severity", schemaPath: "#/definitions/OraclePlanFinding/properties/severity/enum", keyword: "enum", params: { allowedValues: schema13.properties.severity.enum }, message: "must be equal to one of the allowed values" };
                if (vErrors === null) {
                  vErrors = [err22];
                } else {
                  vErrors.push(err22);
                }
                errors++;
              }
            }
            if (data7.section !== void 0) {
              let data10 = data7.section;
              if (typeof data10 !== "string" && data10 !== null) {
                const err23 = { instancePath: instancePath + "/findings/" + i1 + "/section", schemaPath: "#/definitions/OraclePlanFinding/properties/section/type", keyword: "type", params: { type: schema13.properties.section.type }, message: "must be string,null" };
                if (vErrors === null) {
                  vErrors = [err23];
                } else {
                  vErrors.push(err23);
                }
                errors++;
              }
            }
            if (data7.claim !== void 0) {
              let data11 = data7.claim;
              if (typeof data11 === "string") {
                if (func2(data11) < 1) {
                  const err24 = { instancePath: instancePath + "/findings/" + i1 + "/claim", schemaPath: "#/definitions/OraclePlanFinding/properties/claim/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err24];
                  } else {
                    vErrors.push(err24);
                  }
                  errors++;
                }
              } else {
                const err25 = { instancePath: instancePath + "/findings/" + i1 + "/claim", schemaPath: "#/definitions/OraclePlanFinding/properties/claim/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err25];
                } else {
                  vErrors.push(err25);
                }
                errors++;
              }
            }
            if (data7.acceptance_criteria !== void 0) {
              let data12 = data7.acceptance_criteria;
              if (typeof data12 !== "string" && data12 !== null) {
                const err26 = { instancePath: instancePath + "/findings/" + i1 + "/acceptance_criteria", schemaPath: "#/definitions/OraclePlanFinding/properties/acceptance_criteria/type", keyword: "type", params: { type: schema13.properties.acceptance_criteria.type }, message: "must be string,null" };
                if (vErrors === null) {
                  vErrors = [err26];
                } else {
                  vErrors.push(err26);
                }
                errors++;
              }
            }
            if (data7.prior_id !== void 0) {
              let data13 = data7.prior_id;
              if (typeof data13 !== "string" && data13 !== null) {
                const err27 = { instancePath: instancePath + "/findings/" + i1 + "/prior_id", schemaPath: "#/definitions/OraclePlanFinding/properties/prior_id/type", keyword: "type", params: { type: schema13.properties.prior_id.type }, message: "must be string,null" };
                if (vErrors === null) {
                  vErrors = [err27];
                } else {
                  vErrors.push(err27);
                }
                errors++;
              }
            }
          } else {
            const err28 = { instancePath: instancePath + "/findings/" + i1, schemaPath: "#/definitions/OraclePlanFinding/type", keyword: "type", params: { type: "object" }, message: "must be object" };
            if (vErrors === null) {
              vErrors = [err28];
            } else {
              vErrors.push(err28);
            }
            errors++;
          }
        }
      } else {
        const err29 = { instancePath: instancePath + "/findings", schemaPath: "#/properties/findings/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err29];
        } else {
          vErrors.push(err29);
        }
        errors++;
      }
    }
    if (data.resolved_prior_ids !== void 0) {
      let data14 = data.resolved_prior_ids;
      if (Array.isArray(data14)) {
        const len2 = data14.length;
        for (let i2 = 0; i2 < len2; i2++) {
          let data15 = data14[i2];
          if (typeof data15 === "string") {
            if (func2(data15) < 1) {
              const err30 = { instancePath: instancePath + "/resolved_prior_ids/" + i2, schemaPath: "#/properties/resolved_prior_ids/items/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err30];
              } else {
                vErrors.push(err30);
              }
              errors++;
            }
          } else {
            const err31 = { instancePath: instancePath + "/resolved_prior_ids/" + i2, schemaPath: "#/properties/resolved_prior_ids/items/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err31];
            } else {
              vErrors.push(err31);
            }
            errors++;
          }
        }
      } else {
        const err32 = { instancePath: instancePath + "/resolved_prior_ids", schemaPath: "#/properties/resolved_prior_ids/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err32];
        } else {
          vErrors.push(err32);
        }
        errors++;
      }
    }
    if (data.rulings !== void 0) {
      let data16 = data.rulings;
      if (Array.isArray(data16)) {
        const len3 = data16.length;
        for (let i3 = 0; i3 < len3; i3++) {
          let data17 = data16[i3];
          if (data17 && typeof data17 == "object" && !Array.isArray(data17)) {
            if (data17.finding_id === void 0) {
              const err33 = { instancePath: instancePath + "/rulings/" + i3, schemaPath: "#/definitions/OracleRuling/required", keyword: "required", params: { missingProperty: "finding_id" }, message: "must have required property 'finding_id'" };
              if (vErrors === null) {
                vErrors = [err33];
              } else {
                vErrors.push(err33);
              }
              errors++;
            }
            if (data17.ruling === void 0) {
              const err34 = { instancePath: instancePath + "/rulings/" + i3, schemaPath: "#/definitions/OracleRuling/required", keyword: "required", params: { missingProperty: "ruling" }, message: "must have required property 'ruling'" };
              if (vErrors === null) {
                vErrors = [err34];
              } else {
                vErrors.push(err34);
              }
              errors++;
            }
            if (data17.reason === void 0) {
              const err35 = { instancePath: instancePath + "/rulings/" + i3, schemaPath: "#/definitions/OracleRuling/required", keyword: "required", params: { missingProperty: "reason" }, message: "must have required property 'reason'" };
              if (vErrors === null) {
                vErrors = [err35];
              } else {
                vErrors.push(err35);
              }
              errors++;
            }
            for (const key2 in data17) {
              if (!(key2 === "finding_id" || key2 === "ruling" || key2 === "reason")) {
                const err36 = { instancePath: instancePath + "/rulings/" + i3, schemaPath: "#/definitions/OracleRuling/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                  vErrors = [err36];
                } else {
                  vErrors.push(err36);
                }
                errors++;
              }
            }
            if (data17.finding_id !== void 0) {
              let data18 = data17.finding_id;
              if (typeof data18 === "string") {
                if (func2(data18) < 1) {
                  const err37 = { instancePath: instancePath + "/rulings/" + i3 + "/finding_id", schemaPath: "#/definitions/OracleRuling/properties/finding_id/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err37];
                  } else {
                    vErrors.push(err37);
                  }
                  errors++;
                }
              } else {
                const err38 = { instancePath: instancePath + "/rulings/" + i3 + "/finding_id", schemaPath: "#/definitions/OracleRuling/properties/finding_id/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err38];
                } else {
                  vErrors.push(err38);
                }
                errors++;
              }
            }
            if (data17.ruling !== void 0) {
              let data19 = data17.ruling;
              if (typeof data19 !== "string") {
                const err39 = { instancePath: instancePath + "/rulings/" + i3 + "/ruling", schemaPath: "#/definitions/OracleRuling/properties/ruling/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err39];
                } else {
                  vErrors.push(err39);
                }
                errors++;
              }
              if (!(data19 === "upheld" || data19 === "overruled")) {
                const err40 = { instancePath: instancePath + "/rulings/" + i3 + "/ruling", schemaPath: "#/definitions/OracleRuling/properties/ruling/enum", keyword: "enum", params: { allowedValues: schema14.properties.ruling.enum }, message: "must be equal to one of the allowed values" };
                if (vErrors === null) {
                  vErrors = [err40];
                } else {
                  vErrors.push(err40);
                }
                errors++;
              }
            }
            if (data17.reason !== void 0) {
              let data20 = data17.reason;
              if (typeof data20 === "string") {
                if (func2(data20) < 1) {
                  const err41 = { instancePath: instancePath + "/rulings/" + i3 + "/reason", schemaPath: "#/definitions/OracleRuling/properties/reason/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err41];
                  } else {
                    vErrors.push(err41);
                  }
                  errors++;
                }
              } else {
                const err42 = { instancePath: instancePath + "/rulings/" + i3 + "/reason", schemaPath: "#/definitions/OracleRuling/properties/reason/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err42];
                } else {
                  vErrors.push(err42);
                }
                errors++;
              }
            }
          } else {
            const err43 = { instancePath: instancePath + "/rulings/" + i3, schemaPath: "#/definitions/OracleRuling/type", keyword: "type", params: { type: "object" }, message: "must be object" };
            if (vErrors === null) {
              vErrors = [err43];
            } else {
              vErrors.push(err43);
            }
            errors++;
          }
        }
      } else {
        const err44 = { instancePath: instancePath + "/rulings", schemaPath: "#/properties/rulings/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err44];
        } else {
          vErrors.push(err44);
        }
        errors++;
      }
    }
  } else {
    const err45 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err45];
    } else {
      vErrors.push(err45);
    }
    errors++;
  }
  validate11.errors = vErrors;
  return errors === 0;
}
var validateOwlGatePolicyOverlay = validate12;
var schema15 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/policy-overlay.schema.json", "title": "OwlGatePolicyOverlay", "type": "object", "additionalProperties": false, "properties": { "version": { "const": 1 }, "enforce": { "type": "boolean" }, "cross_family": { "type": "object", "additionalProperties": false, "properties": { "reviewer": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "oracle": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] } } }, "roles": { "type": "object", "additionalProperties": false, "properties": { "oracle": { "type": "array", "items": { "$ref": "#/definitions/OverlayRoleCandidate" } }, "reviewer": { "type": "array", "items": { "$ref": "#/definitions/OverlayRoleCandidate" } } } }, "review": { "type": "object", "additionalProperties": false, "properties": { "arbitrate_after": { "type": "integer", "minimum": 1 }, "max_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_tokens": { "type": "integer", "minimum": 1 }, "timeout_minutes": { "type": "integer", "minimum": 1 } } }, "oracle": { "type": "object", "additionalProperties": false, "properties": { "plan_max_rounds": { "type": "integer", "minimum": 1 } } }, "quota": { "type": "object", "additionalProperties": false, "properties": { "agents": { "type": "object", "propertyNames": { "pattern": "^[a-z0-9_-]+$" }, "additionalProperties": { "$ref": "#/definitions/OverlayAgentQuotaRule" } } } }, "rules": { "type": "array", "minItems": 1, "items": { "$ref": "#/definitions/OverlayPolicyRule" } } }, "definitions": { "OverlayAgentQuotaRule": { "type": "object", "additionalProperties": false, "properties": { "session": { "type": "integer", "minimum": 0, "maximum": 100 }, "weekly": { "type": "integer", "minimum": 0, "maximum": 100 } } }, "OverlayRoleCandidate": { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } }, "OverlayRuleCondition": { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } }, "OverlayRuleAction": { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } }, "OverlayConditionalPolicyRule": { "type": "object", "additionalProperties": false, "required": ["when", "then"], "properties": { "when": { "$ref": "#/definitions/OverlayRuleCondition" }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } }, "OverlayDefaultPolicyRule": { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } }, "OverlayPolicyRule": { "oneOf": [{ "$ref": "#/definitions/OverlayConditionalPolicyRule" }, { "$ref": "#/definitions/OverlayDefaultPolicyRule" }] } } };
var schema16 = { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } };
var pattern0 = new RegExp("^[a-z0-9_-]+$", "u");
var schema21 = { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } };
var schema22 = { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } };
var pattern1 = new RegExp("^(>=|<=|==|>|<)\\s*\\d+$", "u");
function validate14(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.when === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "when" }, message: "must have required property 'when'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.then === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "then" }, message: "must have required property 'then'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "when" || key0 === "then")) {
        const err2 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.when !== void 0) {
      let data0 = data.when;
      if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
        if (Object.keys(data0).length < 1) {
          const err3 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/OverlayRuleCondition/minProperties", keyword: "minProperties", params: { limit: 1 }, message: "must NOT have fewer than 1 properties" };
          if (vErrors === null) {
            vErrors = [err3];
          } else {
            vErrors.push(err3);
          }
          errors++;
        }
        for (const key1 in data0) {
          if (!(key1 === "paths" || key1 === "only" || key1 === "lines_changed" || key1 === "risk" || key1 === "event")) {
            const err4 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/OverlayRuleCondition/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err4];
            } else {
              vErrors.push(err4);
            }
            errors++;
          }
        }
        if (data0.only !== void 0) {
          if (data0.paths === void 0) {
            const err5 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/OverlayRuleCondition/dependencies", keyword: "dependencies", params: {
              property: "only",
              missingProperty: "paths",
              depsCount: 1,
              deps: "paths"
            }, message: "must have property paths when property only is present" };
            if (vErrors === null) {
              vErrors = [err5];
            } else {
              vErrors.push(err5);
            }
            errors++;
          }
        }
        if (data0.paths !== void 0) {
          let data1 = data0.paths;
          if (Array.isArray(data1)) {
            if (data1.length < 1) {
              const err6 = { instancePath: instancePath + "/when/paths", schemaPath: "#/definitions/OverlayRuleCondition/properties/paths/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
              if (vErrors === null) {
                vErrors = [err6];
              } else {
                vErrors.push(err6);
              }
              errors++;
            }
            const len0 = data1.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data2 = data1[i0];
              if (typeof data2 === "string") {
                if (func2(data2) < 1) {
                  const err7 = { instancePath: instancePath + "/when/paths/" + i0, schemaPath: "#/definitions/OverlayRuleCondition/properties/paths/items/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err7];
                  } else {
                    vErrors.push(err7);
                  }
                  errors++;
                }
              } else {
                const err8 = { instancePath: instancePath + "/when/paths/" + i0, schemaPath: "#/definitions/OverlayRuleCondition/properties/paths/items/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err8];
                } else {
                  vErrors.push(err8);
                }
                errors++;
              }
            }
          } else {
            const err9 = { instancePath: instancePath + "/when/paths", schemaPath: "#/definitions/OverlayRuleCondition/properties/paths/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err9];
            } else {
              vErrors.push(err9);
            }
            errors++;
          }
        }
        if (data0.only !== void 0) {
          if (typeof data0.only !== "boolean") {
            const err10 = { instancePath: instancePath + "/when/only", schemaPath: "#/definitions/OverlayRuleCondition/properties/only/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
            if (vErrors === null) {
              vErrors = [err10];
            } else {
              vErrors.push(err10);
            }
            errors++;
          }
        }
        if (data0.lines_changed !== void 0) {
          let data4 = data0.lines_changed;
          if (typeof data4 === "string") {
            if (!pattern1.test(data4)) {
              const err11 = { instancePath: instancePath + "/when/lines_changed", schemaPath: "#/definitions/OverlayRuleCondition/properties/lines_changed/pattern", keyword: "pattern", params: { pattern: "^(>=|<=|==|>|<)\\s*\\d+$" }, message: 'must match pattern "^(>=|<=|==|>|<)\\s*\\d+$"' };
              if (vErrors === null) {
                vErrors = [err11];
              } else {
                vErrors.push(err11);
              }
              errors++;
            }
          } else {
            const err12 = { instancePath: instancePath + "/when/lines_changed", schemaPath: "#/definitions/OverlayRuleCondition/properties/lines_changed/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err12];
            } else {
              vErrors.push(err12);
            }
            errors++;
          }
        }
        if (data0.risk !== void 0) {
          let data5 = data0.risk;
          if (typeof data5 !== "string") {
            const err13 = { instancePath: instancePath + "/when/risk", schemaPath: "#/definitions/OverlayRuleCondition/properties/risk/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err13];
            } else {
              vErrors.push(err13);
            }
            errors++;
          }
          if (!(data5 === "L0" || data5 === "L1" || data5 === "L2")) {
            const err14 = { instancePath: instancePath + "/when/risk", schemaPath: "#/definitions/OverlayRuleCondition/properties/risk/enum", keyword: "enum", params: { allowedValues: schema21.properties.risk.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err14];
            } else {
              vErrors.push(err14);
            }
            errors++;
          }
        }
        if (data0.event !== void 0) {
          let data6 = data0.event;
          if (typeof data6 !== "string") {
            const err15 = { instancePath: instancePath + "/when/event", schemaPath: "#/definitions/OverlayRuleCondition/properties/event/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err15];
            } else {
              vErrors.push(err15);
            }
            errors++;
          }
          if (!(data6 === "push" || data6 === "pr_create" || data6 === "pr_merge" || data6 === "manual")) {
            const err16 = { instancePath: instancePath + "/when/event", schemaPath: "#/definitions/OverlayRuleCondition/properties/event/enum", keyword: "enum", params: { allowedValues: schema21.properties.event.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err16];
            } else {
              vErrors.push(err16);
            }
            errors++;
          }
        }
      } else {
        const err17 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/OverlayRuleCondition/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err17];
        } else {
          vErrors.push(err17);
        }
        errors++;
      }
    }
    if (data.then !== void 0) {
      let data7 = data.then;
      if (data7 && typeof data7 == "object" && !Array.isArray(data7)) {
        if (data7.action === void 0) {
          const err18 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/OverlayRuleAction/required", keyword: "required", params: { missingProperty: "action" }, message: "must have required property 'action'" };
          if (vErrors === null) {
            vErrors = [err18];
          } else {
            vErrors.push(err18);
          }
          errors++;
        }
        for (const key2 in data7) {
          if (!(key2 === "action" || key2 === "effort" || key2 === "model")) {
            const err19 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/OverlayRuleAction/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err19];
            } else {
              vErrors.push(err19);
            }
            errors++;
          }
        }
        if (data7.action !== void 0) {
          let data8 = data7.action;
          if (typeof data8 !== "string") {
            const err20 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/OverlayRuleAction/properties/action/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err20];
            } else {
              vErrors.push(err20);
            }
            errors++;
          }
          if (!(data8 === "review" || data8 === "skip" || data8 === "human")) {
            const err21 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/OverlayRuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema22.properties.action.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err21];
            } else {
              vErrors.push(err21);
            }
            errors++;
          }
        }
        if (data7.effort !== void 0) {
          let data9 = data7.effort;
          if (typeof data9 !== "string") {
            const err22 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/OverlayRuleAction/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err22];
            } else {
              vErrors.push(err22);
            }
            errors++;
          }
          if (!(data9 === "low" || data9 === "medium" || data9 === "high" || data9 === "xhigh")) {
            const err23 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/OverlayRuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema22.properties.effort.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err23];
            } else {
              vErrors.push(err23);
            }
            errors++;
          }
        }
        if (data7.model !== void 0) {
          let data10 = data7.model;
          if (typeof data10 === "string") {
            if (func2(data10) < 1) {
              const err24 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/OverlayRuleAction/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err24];
              } else {
                vErrors.push(err24);
              }
              errors++;
            }
          } else {
            const err25 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/OverlayRuleAction/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err25];
            } else {
              vErrors.push(err25);
            }
            errors++;
          }
        }
      } else {
        const err26 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/OverlayRuleAction/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err26];
        } else {
          vErrors.push(err26);
        }
        errors++;
      }
    }
  } else {
    const err27 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err27];
    } else {
      vErrors.push(err27);
    }
    errors++;
  }
  validate14.errors = vErrors;
  return errors === 0;
}
var schema23 = { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } };
function validate16(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.default === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "default" }, message: "must have required property 'default'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.then === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "then" }, message: "must have required property 'then'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "default" || key0 === "then")) {
        const err2 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.default !== void 0) {
      let data0 = data.default;
      if (!(data0 === null || data0 === true)) {
        const err3 = { instancePath: instancePath + "/default", schemaPath: "#/properties/default/enum", keyword: "enum", params: { allowedValues: schema23.properties.default.enum }, message: "must be equal to one of the allowed values" };
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      }
    }
    if (data.then !== void 0) {
      let data1 = data.then;
      if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
        if (data1.action === void 0) {
          const err4 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/OverlayRuleAction/required", keyword: "required", params: { missingProperty: "action" }, message: "must have required property 'action'" };
          if (vErrors === null) {
            vErrors = [err4];
          } else {
            vErrors.push(err4);
          }
          errors++;
        }
        for (const key1 in data1) {
          if (!(key1 === "action" || key1 === "effort" || key1 === "model")) {
            const err5 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/OverlayRuleAction/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err5];
            } else {
              vErrors.push(err5);
            }
            errors++;
          }
        }
        if (data1.action !== void 0) {
          let data2 = data1.action;
          if (typeof data2 !== "string") {
            const err6 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/OverlayRuleAction/properties/action/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err6];
            } else {
              vErrors.push(err6);
            }
            errors++;
          }
          if (!(data2 === "review" || data2 === "skip" || data2 === "human")) {
            const err7 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/OverlayRuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema22.properties.action.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err7];
            } else {
              vErrors.push(err7);
            }
            errors++;
          }
        }
        if (data1.effort !== void 0) {
          let data3 = data1.effort;
          if (typeof data3 !== "string") {
            const err8 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/OverlayRuleAction/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err8];
            } else {
              vErrors.push(err8);
            }
            errors++;
          }
          if (!(data3 === "low" || data3 === "medium" || data3 === "high" || data3 === "xhigh")) {
            const err9 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/OverlayRuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema22.properties.effort.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err9];
            } else {
              vErrors.push(err9);
            }
            errors++;
          }
        }
        if (data1.model !== void 0) {
          let data4 = data1.model;
          if (typeof data4 === "string") {
            if (func2(data4) < 1) {
              const err10 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/OverlayRuleAction/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err10];
              } else {
                vErrors.push(err10);
              }
              errors++;
            }
          } else {
            const err11 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/OverlayRuleAction/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err11];
            } else {
              vErrors.push(err11);
            }
            errors++;
          }
        }
      } else {
        const err12 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/OverlayRuleAction/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err12];
        } else {
          vErrors.push(err12);
        }
        errors++;
      }
    }
  } else {
    const err13 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err13];
    } else {
      vErrors.push(err13);
    }
    errors++;
  }
  validate16.errors = vErrors;
  return errors === 0;
}
function validate13(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  let passing0 = null;
  const _errs1 = errors;
  if (!validate14(data, { instancePath, parentData, parentDataProperty, rootData })) {
    vErrors = vErrors === null ? validate14.errors : vErrors.concat(validate14.errors);
    errors = vErrors.length;
  }
  var _valid0 = _errs1 === errors;
  if (_valid0) {
    valid0 = true;
    passing0 = 0;
  }
  const _errs2 = errors;
  if (!validate16(data, { instancePath, parentData, parentDataProperty, rootData })) {
    vErrors = vErrors === null ? validate16.errors : vErrors.concat(validate16.errors);
    errors = vErrors.length;
  }
  var _valid0 = _errs2 === errors;
  if (_valid0 && valid0) {
    valid0 = false;
    passing0 = [passing0, 1];
  } else {
    if (_valid0) {
      valid0 = true;
      passing0 = 1;
    }
  }
  if (!valid0) {
    const err0 = { instancePath, schemaPath: "#/oneOf", keyword: "oneOf", params: { passingSchemas: passing0 }, message: "must match exactly one schema in oneOf" };
    if (vErrors === null) {
      vErrors = [err0];
    } else {
      vErrors.push(err0);
    }
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate13.errors = vErrors;
  return errors === 0;
}
function validate12(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  ;
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 in data) {
      if (!(key0 === "version" || key0 === "enforce" || key0 === "cross_family" || key0 === "roles" || key0 === "review" || key0 === "oracle" || key0 === "quota" || key0 === "rules")) {
        const err0 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err0];
        } else {
          vErrors.push(err0);
        }
        errors++;
      }
    }
    if (data.version !== void 0) {
      if (1 !== data.version) {
        const err1 = { instancePath: instancePath + "/version", schemaPath: "#/properties/version/const", keyword: "const", params: { allowedValue: 1 }, message: "must be equal to constant" };
        if (vErrors === null) {
          vErrors = [err1];
        } else {
          vErrors.push(err1);
        }
        errors++;
      }
    }
    if (data.enforce !== void 0) {
      if (typeof data.enforce !== "boolean") {
        const err2 = { instancePath: instancePath + "/enforce", schemaPath: "#/properties/enforce/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.cross_family !== void 0) {
      let data2 = data.cross_family;
      if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
        for (const key1 in data2) {
          if (!(key1 === "reviewer" || key1 === "oracle")) {
            const err3 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err3];
            } else {
              vErrors.push(err3);
            }
            errors++;
          }
        }
        if (data2.reviewer !== void 0) {
          let data3 = data2.reviewer;
          if (typeof data3 !== "string") {
            const err4 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err4];
            } else {
              vErrors.push(err4);
            }
            errors++;
          }
          if (!(data3 === "prefer_cross" || data3 === "require_cross" || data3 === "any")) {
            const err5 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/enum", keyword: "enum", params: { allowedValues: schema15.properties.cross_family.properties.reviewer.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err5];
            } else {
              vErrors.push(err5);
            }
            errors++;
          }
        }
        if (data2.oracle !== void 0) {
          let data4 = data2.oracle;
          if (typeof data4 !== "string") {
            const err6 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err6];
            } else {
              vErrors.push(err6);
            }
            errors++;
          }
          if (!(data4 === "prefer_cross" || data4 === "require_cross" || data4 === "any")) {
            const err7 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/enum", keyword: "enum", params: { allowedValues: schema15.properties.cross_family.properties.oracle.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err7];
            } else {
              vErrors.push(err7);
            }
            errors++;
          }
        }
      } else {
        const err8 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err8];
        } else {
          vErrors.push(err8);
        }
        errors++;
      }
    }
    if (data.roles !== void 0) {
      let data5 = data.roles;
      if (data5 && typeof data5 == "object" && !Array.isArray(data5)) {
        for (const key2 in data5) {
          if (!(key2 === "oracle" || key2 === "reviewer")) {
            const err9 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err9];
            } else {
              vErrors.push(err9);
            }
            errors++;
          }
        }
        if (data5.oracle !== void 0) {
          let data6 = data5.oracle;
          if (Array.isArray(data6)) {
            const len0 = data6.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data7 = data6[i0];
              if (data7 && typeof data7 == "object" && !Array.isArray(data7)) {
                if (data7.agent === void 0) {
                  const err10 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err10];
                  } else {
                    vErrors.push(err10);
                  }
                  errors++;
                }
                if (data7.model === void 0) {
                  const err11 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err11];
                  } else {
                    vErrors.push(err11);
                  }
                  errors++;
                }
                for (const key3 in data7) {
                  if (!(key3 === "agent" || key3 === "model" || key3 === "effort" || key3 === "enabled")) {
                    const err12 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key3 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err12];
                    } else {
                      vErrors.push(err12);
                    }
                    errors++;
                  }
                }
                if (data7.agent !== void 0) {
                  let data8 = data7.agent;
                  if (typeof data8 === "string") {
                    if (func2(data8) < 1) {
                      const err13 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err13];
                      } else {
                        vErrors.push(err13);
                      }
                      errors++;
                    }
                  } else {
                    const err14 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err14];
                    } else {
                      vErrors.push(err14);
                    }
                    errors++;
                  }
                }
                if (data7.model !== void 0) {
                  let data9 = data7.model;
                  if (typeof data9 === "string") {
                    if (func2(data9) < 1) {
                      const err15 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err15];
                      } else {
                        vErrors.push(err15);
                      }
                      errors++;
                    }
                  } else {
                    const err16 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err16];
                    } else {
                      vErrors.push(err16);
                    }
                    errors++;
                  }
                }
                if (data7.effort !== void 0) {
                  let data10 = data7.effort;
                  if (typeof data10 !== "string") {
                    const err17 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err17];
                    } else {
                      vErrors.push(err17);
                    }
                    errors++;
                  }
                  if (!(data10 === "low" || data10 === "medium" || data10 === "high" || data10 === "xhigh")) {
                    const err18 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema16.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err18];
                    } else {
                      vErrors.push(err18);
                    }
                    errors++;
                  }
                }
                if (data7.enabled !== void 0) {
                  if (typeof data7.enabled !== "boolean") {
                    const err19 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/enabled", schemaPath: "#/definitions/OverlayRoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err19];
                    } else {
                      vErrors.push(err19);
                    }
                    errors++;
                  }
                }
              } else {
                const err20 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err20];
                } else {
                  vErrors.push(err20);
                }
                errors++;
              }
            }
          } else {
            const err21 = { instancePath: instancePath + "/roles/oracle", schemaPath: "#/properties/roles/properties/oracle/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err21];
            } else {
              vErrors.push(err21);
            }
            errors++;
          }
        }
        if (data5.reviewer !== void 0) {
          let data12 = data5.reviewer;
          if (Array.isArray(data12)) {
            const len1 = data12.length;
            for (let i1 = 0; i1 < len1; i1++) {
              let data13 = data12[i1];
              if (data13 && typeof data13 == "object" && !Array.isArray(data13)) {
                if (data13.agent === void 0) {
                  const err22 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err22];
                  } else {
                    vErrors.push(err22);
                  }
                  errors++;
                }
                if (data13.model === void 0) {
                  const err23 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err23];
                  } else {
                    vErrors.push(err23);
                  }
                  errors++;
                }
                for (const key4 in data13) {
                  if (!(key4 === "agent" || key4 === "model" || key4 === "effort" || key4 === "enabled")) {
                    const err24 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key4 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err24];
                    } else {
                      vErrors.push(err24);
                    }
                    errors++;
                  }
                }
                if (data13.agent !== void 0) {
                  let data14 = data13.agent;
                  if (typeof data14 === "string") {
                    if (func2(data14) < 1) {
                      const err25 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err25];
                      } else {
                        vErrors.push(err25);
                      }
                      errors++;
                    }
                  } else {
                    const err26 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err26];
                    } else {
                      vErrors.push(err26);
                    }
                    errors++;
                  }
                }
                if (data13.model !== void 0) {
                  let data15 = data13.model;
                  if (typeof data15 === "string") {
                    if (func2(data15) < 1) {
                      const err27 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err27];
                      } else {
                        vErrors.push(err27);
                      }
                      errors++;
                    }
                  } else {
                    const err28 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err28];
                    } else {
                      vErrors.push(err28);
                    }
                    errors++;
                  }
                }
                if (data13.effort !== void 0) {
                  let data16 = data13.effort;
                  if (typeof data16 !== "string") {
                    const err29 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err29];
                    } else {
                      vErrors.push(err29);
                    }
                    errors++;
                  }
                  if (!(data16 === "low" || data16 === "medium" || data16 === "high" || data16 === "xhigh")) {
                    const err30 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema16.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err30];
                    } else {
                      vErrors.push(err30);
                    }
                    errors++;
                  }
                }
                if (data13.enabled !== void 0) {
                  if (typeof data13.enabled !== "boolean") {
                    const err31 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/enabled", schemaPath: "#/definitions/OverlayRoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err31];
                    } else {
                      vErrors.push(err31);
                    }
                    errors++;
                  }
                }
              } else {
                const err32 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err32];
                } else {
                  vErrors.push(err32);
                }
                errors++;
              }
            }
          } else {
            const err33 = { instancePath: instancePath + "/roles/reviewer", schemaPath: "#/properties/roles/properties/reviewer/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err33];
            } else {
              vErrors.push(err33);
            }
            errors++;
          }
        }
      } else {
        const err34 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err34];
        } else {
          vErrors.push(err34);
        }
        errors++;
      }
    }
    if (data.review !== void 0) {
      let data18 = data.review;
      if (data18 && typeof data18 == "object" && !Array.isArray(data18)) {
        for (const key5 in data18) {
          if (!(key5 === "arbitrate_after" || key5 === "max_rounds" || key5 === "rotate_after_rounds" || key5 === "rotate_after_tokens" || key5 === "timeout_minutes")) {
            const err35 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err35];
            } else {
              vErrors.push(err35);
            }
            errors++;
          }
        }
        if (data18.arbitrate_after !== void 0) {
          let data19 = data18.arbitrate_after;
          if (!(typeof data19 == "number" && (!(data19 % 1) && !isNaN(data19)) && isFinite(data19))) {
            const err36 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err36];
            } else {
              vErrors.push(err36);
            }
            errors++;
          }
          if (typeof data19 == "number" && isFinite(data19)) {
            if (data19 < 1 || isNaN(data19)) {
              const err37 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err37];
              } else {
                vErrors.push(err37);
              }
              errors++;
            }
          }
        }
        if (data18.max_rounds !== void 0) {
          let data20 = data18.max_rounds;
          if (!(typeof data20 == "number" && (!(data20 % 1) && !isNaN(data20)) && isFinite(data20))) {
            const err38 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err38];
            } else {
              vErrors.push(err38);
            }
            errors++;
          }
          if (typeof data20 == "number" && isFinite(data20)) {
            if (data20 < 1 || isNaN(data20)) {
              const err39 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err39];
              } else {
                vErrors.push(err39);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_rounds !== void 0) {
          let data21 = data18.rotate_after_rounds;
          if (!(typeof data21 == "number" && (!(data21 % 1) && !isNaN(data21)) && isFinite(data21))) {
            const err40 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          }
          if (typeof data21 == "number" && isFinite(data21)) {
            if (data21 < 1 || isNaN(data21)) {
              const err41 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err41];
              } else {
                vErrors.push(err41);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_tokens !== void 0) {
          let data22 = data18.rotate_after_tokens;
          if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
            const err42 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err42];
            } else {
              vErrors.push(err42);
            }
            errors++;
          }
          if (typeof data22 == "number" && isFinite(data22)) {
            if (data22 < 1 || isNaN(data22)) {
              const err43 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err43];
              } else {
                vErrors.push(err43);
              }
              errors++;
            }
          }
        }
        if (data18.timeout_minutes !== void 0) {
          let data23 = data18.timeout_minutes;
          if (!(typeof data23 == "number" && (!(data23 % 1) && !isNaN(data23)) && isFinite(data23))) {
            const err44 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err44];
            } else {
              vErrors.push(err44);
            }
            errors++;
          }
          if (typeof data23 == "number" && isFinite(data23)) {
            if (data23 < 1 || isNaN(data23)) {
              const err45 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err45];
              } else {
                vErrors.push(err45);
              }
              errors++;
            }
          }
        }
      } else {
        const err46 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err46];
        } else {
          vErrors.push(err46);
        }
        errors++;
      }
    }
    if (data.oracle !== void 0) {
      let data24 = data.oracle;
      if (data24 && typeof data24 == "object" && !Array.isArray(data24)) {
        for (const key6 in data24) {
          if (!(key6 === "plan_max_rounds")) {
            const err47 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key6 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err47];
            } else {
              vErrors.push(err47);
            }
            errors++;
          }
        }
        if (data24.plan_max_rounds !== void 0) {
          let data25 = data24.plan_max_rounds;
          if (!(typeof data25 == "number" && (!(data25 % 1) && !isNaN(data25)) && isFinite(data25))) {
            const err48 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err48];
            } else {
              vErrors.push(err48);
            }
            errors++;
          }
          if (typeof data25 == "number" && isFinite(data25)) {
            if (data25 < 1 || isNaN(data25)) {
              const err49 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err49];
              } else {
                vErrors.push(err49);
              }
              errors++;
            }
          }
        }
      } else {
        const err50 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err50];
        } else {
          vErrors.push(err50);
        }
        errors++;
      }
    }
    if (data.quota !== void 0) {
      let data26 = data.quota;
      if (data26 && typeof data26 == "object" && !Array.isArray(data26)) {
        for (const key7 in data26) {
          if (!(key7 === "agents")) {
            const err51 = { instancePath: instancePath + "/quota", schemaPath: "#/properties/quota/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key7 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err51];
            } else {
              vErrors.push(err51);
            }
            errors++;
          }
        }
        if (data26.agents !== void 0) {
          let data27 = data26.agents;
          if (data27 && typeof data27 == "object" && !Array.isArray(data27)) {
            for (const key8 in data27) {
              const _errs66 = errors;
              if (typeof key8 === "string") {
                if (!pattern0.test(key8)) {
                  const err52 = { instancePath: instancePath + "/quota/agents", schemaPath: "#/properties/quota/properties/agents/propertyNames/pattern", keyword: "pattern", params: { pattern: "^[a-z0-9_-]+$" }, message: 'must match pattern "^[a-z0-9_-]+$"', propertyName: key8 };
                  if (vErrors === null) {
                    vErrors = [err52];
                  } else {
                    vErrors.push(err52);
                  }
                  errors++;
                }
              }
              var valid14 = _errs66 === errors;
              if (!valid14) {
                const err53 = { instancePath: instancePath + "/quota/agents", schemaPath: "#/properties/quota/properties/agents/propertyNames", keyword: "propertyNames", params: { propertyName: key8 }, message: "property name must be valid" };
                if (vErrors === null) {
                  vErrors = [err53];
                } else {
                  vErrors.push(err53);
                }
                errors++;
              }
            }
            for (const key9 in data27) {
              let data28 = data27[key9];
              if (data28 && typeof data28 == "object" && !Array.isArray(data28)) {
                for (const key10 in data28) {
                  if (!(key10 === "session" || key10 === "weekly")) {
                    const err54 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/definitions/OverlayAgentQuotaRule/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key10 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err54];
                    } else {
                      vErrors.push(err54);
                    }
                    errors++;
                  }
                }
                if (data28.session !== void 0) {
                  let data29 = data28.session;
                  if (!(typeof data29 == "number" && (!(data29 % 1) && !isNaN(data29)) && isFinite(data29))) {
                    const err55 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/session", schemaPath: "#/definitions/OverlayAgentQuotaRule/properties/session/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
                    if (vErrors === null) {
                      vErrors = [err55];
                    } else {
                      vErrors.push(err55);
                    }
                    errors++;
                  }
                  if (typeof data29 == "number" && isFinite(data29)) {
                    if (data29 > 100 || isNaN(data29)) {
                      const err56 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/session", schemaPath: "#/definitions/OverlayAgentQuotaRule/properties/session/maximum", keyword: "maximum", params: { comparison: "<=", limit: 100 }, message: "must be <= 100" };
                      if (vErrors === null) {
                        vErrors = [err56];
                      } else {
                        vErrors.push(err56);
                      }
                      errors++;
                    }
                    if (data29 < 0 || isNaN(data29)) {
                      const err57 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/session", schemaPath: "#/definitions/OverlayAgentQuotaRule/properties/session/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 }, message: "must be >= 0" };
                      if (vErrors === null) {
                        vErrors = [err57];
                      } else {
                        vErrors.push(err57);
                      }
                      errors++;
                    }
                  }
                }
                if (data28.weekly !== void 0) {
                  let data30 = data28.weekly;
                  if (!(typeof data30 == "number" && (!(data30 % 1) && !isNaN(data30)) && isFinite(data30))) {
                    const err58 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/weekly", schemaPath: "#/definitions/OverlayAgentQuotaRule/properties/weekly/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
                    if (vErrors === null) {
                      vErrors = [err58];
                    } else {
                      vErrors.push(err58);
                    }
                    errors++;
                  }
                  if (typeof data30 == "number" && isFinite(data30)) {
                    if (data30 > 100 || isNaN(data30)) {
                      const err59 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/weekly", schemaPath: "#/definitions/OverlayAgentQuotaRule/properties/weekly/maximum", keyword: "maximum", params: { comparison: "<=", limit: 100 }, message: "must be <= 100" };
                      if (vErrors === null) {
                        vErrors = [err59];
                      } else {
                        vErrors.push(err59);
                      }
                      errors++;
                    }
                    if (data30 < 0 || isNaN(data30)) {
                      const err60 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/weekly", schemaPath: "#/definitions/OverlayAgentQuotaRule/properties/weekly/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 }, message: "must be >= 0" };
                      if (vErrors === null) {
                        vErrors = [err60];
                      } else {
                        vErrors.push(err60);
                      }
                      errors++;
                    }
                  }
                }
              } else {
                const err61 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/definitions/OverlayAgentQuotaRule/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err61];
                } else {
                  vErrors.push(err61);
                }
                errors++;
              }
            }
          } else {
            const err62 = { instancePath: instancePath + "/quota/agents", schemaPath: "#/properties/quota/properties/agents/type", keyword: "type", params: { type: "object" }, message: "must be object" };
            if (vErrors === null) {
              vErrors = [err62];
            } else {
              vErrors.push(err62);
            }
            errors++;
          }
        }
      } else {
        const err63 = { instancePath: instancePath + "/quota", schemaPath: "#/properties/quota/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err63];
        } else {
          vErrors.push(err63);
        }
        errors++;
      }
    }
    if (data.rules !== void 0) {
      let data31 = data.rules;
      if (Array.isArray(data31)) {
        if (data31.length < 1) {
          const err64 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
          if (vErrors === null) {
            vErrors = [err64];
          } else {
            vErrors.push(err64);
          }
          errors++;
        }
        const len2 = data31.length;
        for (let i2 = 0; i2 < len2; i2++) {
          if (!validate13(data31[i2], { instancePath: instancePath + "/rules/" + i2, parentData: data31, parentDataProperty: i2, rootData })) {
            vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err65 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err65];
        } else {
          vErrors.push(err65);
        }
        errors++;
      }
    }
  } else {
    const err66 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err66];
    } else {
      vErrors.push(err66);
    }
    errors++;
  }
  validate12.errors = vErrors;
  return errors === 0;
}
var validateOwlGatePolicy = validate19;
var schema25 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/policy.schema.json", "title": "OwlGatePolicy", "type": "object", "additionalProperties": false, "required": ["version", "roles", "rules"], "properties": { "version": { "const": 1 }, "enforce": { "type": "boolean" }, "cross_family": { "type": "object", "additionalProperties": false, "properties": { "reviewer": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "oracle": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] } } }, "roles": { "type": "object", "additionalProperties": false, "required": ["oracle", "reviewer"], "properties": { "oracle": { "type": "array", "items": { "$ref": "#/definitions/RoleCandidate" } }, "reviewer": { "type": "array", "items": { "$ref": "#/definitions/RoleCandidate" } } } }, "review": { "type": "object", "additionalProperties": false, "properties": { "arbitrate_after": { "type": "integer", "minimum": 1 }, "max_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_tokens": { "type": "integer", "minimum": 1 }, "timeout_minutes": { "type": "integer", "minimum": 1 } } }, "oracle": { "type": "object", "additionalProperties": false, "properties": { "plan_max_rounds": { "type": "integer", "minimum": 1 } } }, "quota": { "type": "object", "additionalProperties": false, "properties": { "agents": { "type": "object", "propertyNames": { "pattern": "^[a-z0-9_-]+$" }, "additionalProperties": { "$ref": "#/definitions/AgentQuotaRule" } } } }, "rules": { "type": "array", "minItems": 1, "items": { "$ref": "#/definitions/PolicyRule" } } }, "definitions": { "AgentQuotaRule": { "type": "object", "additionalProperties": false, "properties": { "session": { "type": "integer", "minimum": 0, "maximum": 100 }, "weekly": { "type": "integer", "minimum": 0, "maximum": 100 } } }, "RoleCandidate": { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } }, "RuleCondition": { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } }, "RuleAction": { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } }, "ConditionalPolicyRule": { "type": "object", "additionalProperties": false, "required": ["when", "then"], "properties": { "when": { "$ref": "#/definitions/RuleCondition" }, "then": { "$ref": "#/definitions/RuleAction" } } }, "DefaultPolicyRule": { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/RuleAction" } } }, "PolicyRule": { "oneOf": [{ "$ref": "#/definitions/ConditionalPolicyRule" }, { "$ref": "#/definitions/DefaultPolicyRule" }] } } };
var schema26 = { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } };
var schema31 = { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } };
var schema32 = { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } };
function validate21(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.when === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "when" }, message: "must have required property 'when'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.then === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "then" }, message: "must have required property 'then'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "when" || key0 === "then")) {
        const err2 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.when !== void 0) {
      let data0 = data.when;
      if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
        if (Object.keys(data0).length < 1) {
          const err3 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/RuleCondition/minProperties", keyword: "minProperties", params: { limit: 1 }, message: "must NOT have fewer than 1 properties" };
          if (vErrors === null) {
            vErrors = [err3];
          } else {
            vErrors.push(err3);
          }
          errors++;
        }
        for (const key1 in data0) {
          if (!(key1 === "paths" || key1 === "only" || key1 === "lines_changed" || key1 === "risk" || key1 === "event")) {
            const err4 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/RuleCondition/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err4];
            } else {
              vErrors.push(err4);
            }
            errors++;
          }
        }
        if (data0.only !== void 0) {
          if (data0.paths === void 0) {
            const err5 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/RuleCondition/dependencies", keyword: "dependencies", params: {
              property: "only",
              missingProperty: "paths",
              depsCount: 1,
              deps: "paths"
            }, message: "must have property paths when property only is present" };
            if (vErrors === null) {
              vErrors = [err5];
            } else {
              vErrors.push(err5);
            }
            errors++;
          }
        }
        if (data0.paths !== void 0) {
          let data1 = data0.paths;
          if (Array.isArray(data1)) {
            if (data1.length < 1) {
              const err6 = { instancePath: instancePath + "/when/paths", schemaPath: "#/definitions/RuleCondition/properties/paths/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
              if (vErrors === null) {
                vErrors = [err6];
              } else {
                vErrors.push(err6);
              }
              errors++;
            }
            const len0 = data1.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data2 = data1[i0];
              if (typeof data2 === "string") {
                if (func2(data2) < 1) {
                  const err7 = { instancePath: instancePath + "/when/paths/" + i0, schemaPath: "#/definitions/RuleCondition/properties/paths/items/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err7];
                  } else {
                    vErrors.push(err7);
                  }
                  errors++;
                }
              } else {
                const err8 = { instancePath: instancePath + "/when/paths/" + i0, schemaPath: "#/definitions/RuleCondition/properties/paths/items/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err8];
                } else {
                  vErrors.push(err8);
                }
                errors++;
              }
            }
          } else {
            const err9 = { instancePath: instancePath + "/when/paths", schemaPath: "#/definitions/RuleCondition/properties/paths/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err9];
            } else {
              vErrors.push(err9);
            }
            errors++;
          }
        }
        if (data0.only !== void 0) {
          if (typeof data0.only !== "boolean") {
            const err10 = { instancePath: instancePath + "/when/only", schemaPath: "#/definitions/RuleCondition/properties/only/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
            if (vErrors === null) {
              vErrors = [err10];
            } else {
              vErrors.push(err10);
            }
            errors++;
          }
        }
        if (data0.lines_changed !== void 0) {
          let data4 = data0.lines_changed;
          if (typeof data4 === "string") {
            if (!pattern1.test(data4)) {
              const err11 = { instancePath: instancePath + "/when/lines_changed", schemaPath: "#/definitions/RuleCondition/properties/lines_changed/pattern", keyword: "pattern", params: { pattern: "^(>=|<=|==|>|<)\\s*\\d+$" }, message: 'must match pattern "^(>=|<=|==|>|<)\\s*\\d+$"' };
              if (vErrors === null) {
                vErrors = [err11];
              } else {
                vErrors.push(err11);
              }
              errors++;
            }
          } else {
            const err12 = { instancePath: instancePath + "/when/lines_changed", schemaPath: "#/definitions/RuleCondition/properties/lines_changed/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err12];
            } else {
              vErrors.push(err12);
            }
            errors++;
          }
        }
        if (data0.risk !== void 0) {
          let data5 = data0.risk;
          if (typeof data5 !== "string") {
            const err13 = { instancePath: instancePath + "/when/risk", schemaPath: "#/definitions/RuleCondition/properties/risk/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err13];
            } else {
              vErrors.push(err13);
            }
            errors++;
          }
          if (!(data5 === "L0" || data5 === "L1" || data5 === "L2")) {
            const err14 = { instancePath: instancePath + "/when/risk", schemaPath: "#/definitions/RuleCondition/properties/risk/enum", keyword: "enum", params: { allowedValues: schema31.properties.risk.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err14];
            } else {
              vErrors.push(err14);
            }
            errors++;
          }
        }
        if (data0.event !== void 0) {
          let data6 = data0.event;
          if (typeof data6 !== "string") {
            const err15 = { instancePath: instancePath + "/when/event", schemaPath: "#/definitions/RuleCondition/properties/event/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err15];
            } else {
              vErrors.push(err15);
            }
            errors++;
          }
          if (!(data6 === "push" || data6 === "pr_create" || data6 === "pr_merge" || data6 === "manual")) {
            const err16 = { instancePath: instancePath + "/when/event", schemaPath: "#/definitions/RuleCondition/properties/event/enum", keyword: "enum", params: { allowedValues: schema31.properties.event.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err16];
            } else {
              vErrors.push(err16);
            }
            errors++;
          }
        }
      } else {
        const err17 = { instancePath: instancePath + "/when", schemaPath: "#/definitions/RuleCondition/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err17];
        } else {
          vErrors.push(err17);
        }
        errors++;
      }
    }
    if (data.then !== void 0) {
      let data7 = data.then;
      if (data7 && typeof data7 == "object" && !Array.isArray(data7)) {
        if (data7.action === void 0) {
          const err18 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/RuleAction/required", keyword: "required", params: { missingProperty: "action" }, message: "must have required property 'action'" };
          if (vErrors === null) {
            vErrors = [err18];
          } else {
            vErrors.push(err18);
          }
          errors++;
        }
        for (const key2 in data7) {
          if (!(key2 === "action" || key2 === "effort" || key2 === "model")) {
            const err19 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/RuleAction/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err19];
            } else {
              vErrors.push(err19);
            }
            errors++;
          }
        }
        if (data7.action !== void 0) {
          let data8 = data7.action;
          if (typeof data8 !== "string") {
            const err20 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/RuleAction/properties/action/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err20];
            } else {
              vErrors.push(err20);
            }
            errors++;
          }
          if (!(data8 === "review" || data8 === "skip" || data8 === "human")) {
            const err21 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/RuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema32.properties.action.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err21];
            } else {
              vErrors.push(err21);
            }
            errors++;
          }
        }
        if (data7.effort !== void 0) {
          let data9 = data7.effort;
          if (typeof data9 !== "string") {
            const err22 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/RuleAction/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err22];
            } else {
              vErrors.push(err22);
            }
            errors++;
          }
          if (!(data9 === "low" || data9 === "medium" || data9 === "high" || data9 === "xhigh")) {
            const err23 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/RuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema32.properties.effort.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err23];
            } else {
              vErrors.push(err23);
            }
            errors++;
          }
        }
        if (data7.model !== void 0) {
          let data10 = data7.model;
          if (typeof data10 === "string") {
            if (func2(data10) < 1) {
              const err24 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/RuleAction/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err24];
              } else {
                vErrors.push(err24);
              }
              errors++;
            }
          } else {
            const err25 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/RuleAction/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err25];
            } else {
              vErrors.push(err25);
            }
            errors++;
          }
        }
      } else {
        const err26 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/RuleAction/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err26];
        } else {
          vErrors.push(err26);
        }
        errors++;
      }
    }
  } else {
    const err27 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err27];
    } else {
      vErrors.push(err27);
    }
    errors++;
  }
  validate21.errors = vErrors;
  return errors === 0;
}
var schema33 = { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/RuleAction" } } };
function validate23(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.default === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "default" }, message: "must have required property 'default'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.then === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "then" }, message: "must have required property 'then'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "default" || key0 === "then")) {
        const err2 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err2];
        } else {
          vErrors.push(err2);
        }
        errors++;
      }
    }
    if (data.default !== void 0) {
      let data0 = data.default;
      if (!(data0 === null || data0 === true)) {
        const err3 = { instancePath: instancePath + "/default", schemaPath: "#/properties/default/enum", keyword: "enum", params: { allowedValues: schema33.properties.default.enum }, message: "must be equal to one of the allowed values" };
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      }
    }
    if (data.then !== void 0) {
      let data1 = data.then;
      if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
        if (data1.action === void 0) {
          const err4 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/RuleAction/required", keyword: "required", params: { missingProperty: "action" }, message: "must have required property 'action'" };
          if (vErrors === null) {
            vErrors = [err4];
          } else {
            vErrors.push(err4);
          }
          errors++;
        }
        for (const key1 in data1) {
          if (!(key1 === "action" || key1 === "effort" || key1 === "model")) {
            const err5 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/RuleAction/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err5];
            } else {
              vErrors.push(err5);
            }
            errors++;
          }
        }
        if (data1.action !== void 0) {
          let data2 = data1.action;
          if (typeof data2 !== "string") {
            const err6 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/RuleAction/properties/action/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err6];
            } else {
              vErrors.push(err6);
            }
            errors++;
          }
          if (!(data2 === "review" || data2 === "skip" || data2 === "human")) {
            const err7 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/RuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema32.properties.action.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err7];
            } else {
              vErrors.push(err7);
            }
            errors++;
          }
        }
        if (data1.effort !== void 0) {
          let data3 = data1.effort;
          if (typeof data3 !== "string") {
            const err8 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/RuleAction/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err8];
            } else {
              vErrors.push(err8);
            }
            errors++;
          }
          if (!(data3 === "low" || data3 === "medium" || data3 === "high" || data3 === "xhigh")) {
            const err9 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/RuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema32.properties.effort.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err9];
            } else {
              vErrors.push(err9);
            }
            errors++;
          }
        }
        if (data1.model !== void 0) {
          let data4 = data1.model;
          if (typeof data4 === "string") {
            if (func2(data4) < 1) {
              const err10 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/RuleAction/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err10];
              } else {
                vErrors.push(err10);
              }
              errors++;
            }
          } else {
            const err11 = { instancePath: instancePath + "/then/model", schemaPath: "#/definitions/RuleAction/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err11];
            } else {
              vErrors.push(err11);
            }
            errors++;
          }
        }
      } else {
        const err12 = { instancePath: instancePath + "/then", schemaPath: "#/definitions/RuleAction/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err12];
        } else {
          vErrors.push(err12);
        }
        errors++;
      }
    }
  } else {
    const err13 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err13];
    } else {
      vErrors.push(err13);
    }
    errors++;
  }
  validate23.errors = vErrors;
  return errors === 0;
}
function validate20(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  let passing0 = null;
  const _errs1 = errors;
  if (!validate21(data, { instancePath, parentData, parentDataProperty, rootData })) {
    vErrors = vErrors === null ? validate21.errors : vErrors.concat(validate21.errors);
    errors = vErrors.length;
  }
  var _valid0 = _errs1 === errors;
  if (_valid0) {
    valid0 = true;
    passing0 = 0;
  }
  const _errs2 = errors;
  if (!validate23(data, { instancePath, parentData, parentDataProperty, rootData })) {
    vErrors = vErrors === null ? validate23.errors : vErrors.concat(validate23.errors);
    errors = vErrors.length;
  }
  var _valid0 = _errs2 === errors;
  if (_valid0 && valid0) {
    valid0 = false;
    passing0 = [passing0, 1];
  } else {
    if (_valid0) {
      valid0 = true;
      passing0 = 1;
    }
  }
  if (!valid0) {
    const err0 = { instancePath, schemaPath: "#/oneOf", keyword: "oneOf", params: { passingSchemas: passing0 }, message: "must match exactly one schema in oneOf" };
    if (vErrors === null) {
      vErrors = [err0];
    } else {
      vErrors.push(err0);
    }
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate20.errors = vErrors;
  return errors === 0;
}
function validate19(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  ;
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.version === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "version" }, message: "must have required property 'version'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.roles === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "roles" }, message: "must have required property 'roles'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    if (data.rules === void 0) {
      const err2 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "rules" }, message: "must have required property 'rules'" };
      if (vErrors === null) {
        vErrors = [err2];
      } else {
        vErrors.push(err2);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "version" || key0 === "enforce" || key0 === "cross_family" || key0 === "roles" || key0 === "review" || key0 === "oracle" || key0 === "quota" || key0 === "rules")) {
        const err3 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err3];
        } else {
          vErrors.push(err3);
        }
        errors++;
      }
    }
    if (data.version !== void 0) {
      if (1 !== data.version) {
        const err4 = { instancePath: instancePath + "/version", schemaPath: "#/properties/version/const", keyword: "const", params: { allowedValue: 1 }, message: "must be equal to constant" };
        if (vErrors === null) {
          vErrors = [err4];
        } else {
          vErrors.push(err4);
        }
        errors++;
      }
    }
    if (data.enforce !== void 0) {
      if (typeof data.enforce !== "boolean") {
        const err5 = { instancePath: instancePath + "/enforce", schemaPath: "#/properties/enforce/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      }
    }
    if (data.cross_family !== void 0) {
      let data2 = data.cross_family;
      if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
        for (const key1 in data2) {
          if (!(key1 === "reviewer" || key1 === "oracle")) {
            const err6 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err6];
            } else {
              vErrors.push(err6);
            }
            errors++;
          }
        }
        if (data2.reviewer !== void 0) {
          let data3 = data2.reviewer;
          if (typeof data3 !== "string") {
            const err7 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err7];
            } else {
              vErrors.push(err7);
            }
            errors++;
          }
          if (!(data3 === "prefer_cross" || data3 === "require_cross" || data3 === "any")) {
            const err8 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/enum", keyword: "enum", params: { allowedValues: schema25.properties.cross_family.properties.reviewer.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err8];
            } else {
              vErrors.push(err8);
            }
            errors++;
          }
        }
        if (data2.oracle !== void 0) {
          let data4 = data2.oracle;
          if (typeof data4 !== "string") {
            const err9 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err9];
            } else {
              vErrors.push(err9);
            }
            errors++;
          }
          if (!(data4 === "prefer_cross" || data4 === "require_cross" || data4 === "any")) {
            const err10 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/enum", keyword: "enum", params: { allowedValues: schema25.properties.cross_family.properties.oracle.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err10];
            } else {
              vErrors.push(err10);
            }
            errors++;
          }
        }
      } else {
        const err11 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      }
    }
    if (data.roles !== void 0) {
      let data5 = data.roles;
      if (data5 && typeof data5 == "object" && !Array.isArray(data5)) {
        if (data5.oracle === void 0) {
          const err12 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/required", keyword: "required", params: { missingProperty: "oracle" }, message: "must have required property 'oracle'" };
          if (vErrors === null) {
            vErrors = [err12];
          } else {
            vErrors.push(err12);
          }
          errors++;
        }
        if (data5.reviewer === void 0) {
          const err13 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/required", keyword: "required", params: { missingProperty: "reviewer" }, message: "must have required property 'reviewer'" };
          if (vErrors === null) {
            vErrors = [err13];
          } else {
            vErrors.push(err13);
          }
          errors++;
        }
        for (const key2 in data5) {
          if (!(key2 === "oracle" || key2 === "reviewer")) {
            const err14 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err14];
            } else {
              vErrors.push(err14);
            }
            errors++;
          }
        }
        if (data5.oracle !== void 0) {
          let data6 = data5.oracle;
          if (Array.isArray(data6)) {
            const len0 = data6.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data7 = data6[i0];
              if (data7 && typeof data7 == "object" && !Array.isArray(data7)) {
                if (data7.agent === void 0) {
                  const err15 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err15];
                  } else {
                    vErrors.push(err15);
                  }
                  errors++;
                }
                if (data7.model === void 0) {
                  const err16 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err16];
                  } else {
                    vErrors.push(err16);
                  }
                  errors++;
                }
                for (const key3 in data7) {
                  if (!(key3 === "agent" || key3 === "model" || key3 === "effort" || key3 === "enabled")) {
                    const err17 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key3 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err17];
                    } else {
                      vErrors.push(err17);
                    }
                    errors++;
                  }
                }
                if (data7.agent !== void 0) {
                  let data8 = data7.agent;
                  if (typeof data8 === "string") {
                    if (func2(data8) < 1) {
                      const err18 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err18];
                      } else {
                        vErrors.push(err18);
                      }
                      errors++;
                    }
                  } else {
                    const err19 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err19];
                    } else {
                      vErrors.push(err19);
                    }
                    errors++;
                  }
                }
                if (data7.model !== void 0) {
                  let data9 = data7.model;
                  if (typeof data9 === "string") {
                    if (func2(data9) < 1) {
                      const err20 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err20];
                      } else {
                        vErrors.push(err20);
                      }
                      errors++;
                    }
                  } else {
                    const err21 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err21];
                    } else {
                      vErrors.push(err21);
                    }
                    errors++;
                  }
                }
                if (data7.effort !== void 0) {
                  let data10 = data7.effort;
                  if (typeof data10 !== "string") {
                    const err22 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err22];
                    } else {
                      vErrors.push(err22);
                    }
                    errors++;
                  }
                  if (!(data10 === "low" || data10 === "medium" || data10 === "high" || data10 === "xhigh")) {
                    const err23 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema26.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err23];
                    } else {
                      vErrors.push(err23);
                    }
                    errors++;
                  }
                }
                if (data7.enabled !== void 0) {
                  if (typeof data7.enabled !== "boolean") {
                    const err24 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/enabled", schemaPath: "#/definitions/RoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err24];
                    } else {
                      vErrors.push(err24);
                    }
                    errors++;
                  }
                }
              } else {
                const err25 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err25];
                } else {
                  vErrors.push(err25);
                }
                errors++;
              }
            }
          } else {
            const err26 = { instancePath: instancePath + "/roles/oracle", schemaPath: "#/properties/roles/properties/oracle/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err26];
            } else {
              vErrors.push(err26);
            }
            errors++;
          }
        }
        if (data5.reviewer !== void 0) {
          let data12 = data5.reviewer;
          if (Array.isArray(data12)) {
            const len1 = data12.length;
            for (let i1 = 0; i1 < len1; i1++) {
              let data13 = data12[i1];
              if (data13 && typeof data13 == "object" && !Array.isArray(data13)) {
                if (data13.agent === void 0) {
                  const err27 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err27];
                  } else {
                    vErrors.push(err27);
                  }
                  errors++;
                }
                if (data13.model === void 0) {
                  const err28 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err28];
                  } else {
                    vErrors.push(err28);
                  }
                  errors++;
                }
                for (const key4 in data13) {
                  if (!(key4 === "agent" || key4 === "model" || key4 === "effort" || key4 === "enabled")) {
                    const err29 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key4 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err29];
                    } else {
                      vErrors.push(err29);
                    }
                    errors++;
                  }
                }
                if (data13.agent !== void 0) {
                  let data14 = data13.agent;
                  if (typeof data14 === "string") {
                    if (func2(data14) < 1) {
                      const err30 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err30];
                      } else {
                        vErrors.push(err30);
                      }
                      errors++;
                    }
                  } else {
                    const err31 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err31];
                    } else {
                      vErrors.push(err31);
                    }
                    errors++;
                  }
                }
                if (data13.model !== void 0) {
                  let data15 = data13.model;
                  if (typeof data15 === "string") {
                    if (func2(data15) < 1) {
                      const err32 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err32];
                      } else {
                        vErrors.push(err32);
                      }
                      errors++;
                    }
                  } else {
                    const err33 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err33];
                    } else {
                      vErrors.push(err33);
                    }
                    errors++;
                  }
                }
                if (data13.effort !== void 0) {
                  let data16 = data13.effort;
                  if (typeof data16 !== "string") {
                    const err34 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err34];
                    } else {
                      vErrors.push(err34);
                    }
                    errors++;
                  }
                  if (!(data16 === "low" || data16 === "medium" || data16 === "high" || data16 === "xhigh")) {
                    const err35 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema26.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err35];
                    } else {
                      vErrors.push(err35);
                    }
                    errors++;
                  }
                }
                if (data13.enabled !== void 0) {
                  if (typeof data13.enabled !== "boolean") {
                    const err36 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/enabled", schemaPath: "#/definitions/RoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err36];
                    } else {
                      vErrors.push(err36);
                    }
                    errors++;
                  }
                }
              } else {
                const err37 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err37];
                } else {
                  vErrors.push(err37);
                }
                errors++;
              }
            }
          } else {
            const err38 = { instancePath: instancePath + "/roles/reviewer", schemaPath: "#/properties/roles/properties/reviewer/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err38];
            } else {
              vErrors.push(err38);
            }
            errors++;
          }
        }
      } else {
        const err39 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err39];
        } else {
          vErrors.push(err39);
        }
        errors++;
      }
    }
    if (data.review !== void 0) {
      let data18 = data.review;
      if (data18 && typeof data18 == "object" && !Array.isArray(data18)) {
        for (const key5 in data18) {
          if (!(key5 === "arbitrate_after" || key5 === "max_rounds" || key5 === "rotate_after_rounds" || key5 === "rotate_after_tokens" || key5 === "timeout_minutes")) {
            const err40 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          }
        }
        if (data18.arbitrate_after !== void 0) {
          let data19 = data18.arbitrate_after;
          if (!(typeof data19 == "number" && (!(data19 % 1) && !isNaN(data19)) && isFinite(data19))) {
            const err41 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err41];
            } else {
              vErrors.push(err41);
            }
            errors++;
          }
          if (typeof data19 == "number" && isFinite(data19)) {
            if (data19 < 1 || isNaN(data19)) {
              const err42 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err42];
              } else {
                vErrors.push(err42);
              }
              errors++;
            }
          }
        }
        if (data18.max_rounds !== void 0) {
          let data20 = data18.max_rounds;
          if (!(typeof data20 == "number" && (!(data20 % 1) && !isNaN(data20)) && isFinite(data20))) {
            const err43 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err43];
            } else {
              vErrors.push(err43);
            }
            errors++;
          }
          if (typeof data20 == "number" && isFinite(data20)) {
            if (data20 < 1 || isNaN(data20)) {
              const err44 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err44];
              } else {
                vErrors.push(err44);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_rounds !== void 0) {
          let data21 = data18.rotate_after_rounds;
          if (!(typeof data21 == "number" && (!(data21 % 1) && !isNaN(data21)) && isFinite(data21))) {
            const err45 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err45];
            } else {
              vErrors.push(err45);
            }
            errors++;
          }
          if (typeof data21 == "number" && isFinite(data21)) {
            if (data21 < 1 || isNaN(data21)) {
              const err46 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err46];
              } else {
                vErrors.push(err46);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_tokens !== void 0) {
          let data22 = data18.rotate_after_tokens;
          if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
            const err47 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err47];
            } else {
              vErrors.push(err47);
            }
            errors++;
          }
          if (typeof data22 == "number" && isFinite(data22)) {
            if (data22 < 1 || isNaN(data22)) {
              const err48 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err48];
              } else {
                vErrors.push(err48);
              }
              errors++;
            }
          }
        }
        if (data18.timeout_minutes !== void 0) {
          let data23 = data18.timeout_minutes;
          if (!(typeof data23 == "number" && (!(data23 % 1) && !isNaN(data23)) && isFinite(data23))) {
            const err49 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err49];
            } else {
              vErrors.push(err49);
            }
            errors++;
          }
          if (typeof data23 == "number" && isFinite(data23)) {
            if (data23 < 1 || isNaN(data23)) {
              const err50 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err50];
              } else {
                vErrors.push(err50);
              }
              errors++;
            }
          }
        }
      } else {
        const err51 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err51];
        } else {
          vErrors.push(err51);
        }
        errors++;
      }
    }
    if (data.oracle !== void 0) {
      let data24 = data.oracle;
      if (data24 && typeof data24 == "object" && !Array.isArray(data24)) {
        for (const key6 in data24) {
          if (!(key6 === "plan_max_rounds")) {
            const err52 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key6 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err52];
            } else {
              vErrors.push(err52);
            }
            errors++;
          }
        }
        if (data24.plan_max_rounds !== void 0) {
          let data25 = data24.plan_max_rounds;
          if (!(typeof data25 == "number" && (!(data25 % 1) && !isNaN(data25)) && isFinite(data25))) {
            const err53 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err53];
            } else {
              vErrors.push(err53);
            }
            errors++;
          }
          if (typeof data25 == "number" && isFinite(data25)) {
            if (data25 < 1 || isNaN(data25)) {
              const err54 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err54];
              } else {
                vErrors.push(err54);
              }
              errors++;
            }
          }
        }
      } else {
        const err55 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err55];
        } else {
          vErrors.push(err55);
        }
        errors++;
      }
    }
    if (data.quota !== void 0) {
      let data26 = data.quota;
      if (data26 && typeof data26 == "object" && !Array.isArray(data26)) {
        for (const key7 in data26) {
          if (!(key7 === "agents")) {
            const err56 = { instancePath: instancePath + "/quota", schemaPath: "#/properties/quota/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key7 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err56];
            } else {
              vErrors.push(err56);
            }
            errors++;
          }
        }
        if (data26.agents !== void 0) {
          let data27 = data26.agents;
          if (data27 && typeof data27 == "object" && !Array.isArray(data27)) {
            for (const key8 in data27) {
              const _errs66 = errors;
              if (typeof key8 === "string") {
                if (!pattern0.test(key8)) {
                  const err57 = { instancePath: instancePath + "/quota/agents", schemaPath: "#/properties/quota/properties/agents/propertyNames/pattern", keyword: "pattern", params: { pattern: "^[a-z0-9_-]+$" }, message: 'must match pattern "^[a-z0-9_-]+$"', propertyName: key8 };
                  if (vErrors === null) {
                    vErrors = [err57];
                  } else {
                    vErrors.push(err57);
                  }
                  errors++;
                }
              }
              var valid14 = _errs66 === errors;
              if (!valid14) {
                const err58 = { instancePath: instancePath + "/quota/agents", schemaPath: "#/properties/quota/properties/agents/propertyNames", keyword: "propertyNames", params: { propertyName: key8 }, message: "property name must be valid" };
                if (vErrors === null) {
                  vErrors = [err58];
                } else {
                  vErrors.push(err58);
                }
                errors++;
              }
            }
            for (const key9 in data27) {
              let data28 = data27[key9];
              if (data28 && typeof data28 == "object" && !Array.isArray(data28)) {
                for (const key10 in data28) {
                  if (!(key10 === "session" || key10 === "weekly")) {
                    const err59 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/definitions/AgentQuotaRule/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key10 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err59];
                    } else {
                      vErrors.push(err59);
                    }
                    errors++;
                  }
                }
                if (data28.session !== void 0) {
                  let data29 = data28.session;
                  if (!(typeof data29 == "number" && (!(data29 % 1) && !isNaN(data29)) && isFinite(data29))) {
                    const err60 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/session", schemaPath: "#/definitions/AgentQuotaRule/properties/session/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
                    if (vErrors === null) {
                      vErrors = [err60];
                    } else {
                      vErrors.push(err60);
                    }
                    errors++;
                  }
                  if (typeof data29 == "number" && isFinite(data29)) {
                    if (data29 > 100 || isNaN(data29)) {
                      const err61 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/session", schemaPath: "#/definitions/AgentQuotaRule/properties/session/maximum", keyword: "maximum", params: { comparison: "<=", limit: 100 }, message: "must be <= 100" };
                      if (vErrors === null) {
                        vErrors = [err61];
                      } else {
                        vErrors.push(err61);
                      }
                      errors++;
                    }
                    if (data29 < 0 || isNaN(data29)) {
                      const err62 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/session", schemaPath: "#/definitions/AgentQuotaRule/properties/session/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 }, message: "must be >= 0" };
                      if (vErrors === null) {
                        vErrors = [err62];
                      } else {
                        vErrors.push(err62);
                      }
                      errors++;
                    }
                  }
                }
                if (data28.weekly !== void 0) {
                  let data30 = data28.weekly;
                  if (!(typeof data30 == "number" && (!(data30 % 1) && !isNaN(data30)) && isFinite(data30))) {
                    const err63 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/weekly", schemaPath: "#/definitions/AgentQuotaRule/properties/weekly/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
                    if (vErrors === null) {
                      vErrors = [err63];
                    } else {
                      vErrors.push(err63);
                    }
                    errors++;
                  }
                  if (typeof data30 == "number" && isFinite(data30)) {
                    if (data30 > 100 || isNaN(data30)) {
                      const err64 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/weekly", schemaPath: "#/definitions/AgentQuotaRule/properties/weekly/maximum", keyword: "maximum", params: { comparison: "<=", limit: 100 }, message: "must be <= 100" };
                      if (vErrors === null) {
                        vErrors = [err64];
                      } else {
                        vErrors.push(err64);
                      }
                      errors++;
                    }
                    if (data30 < 0 || isNaN(data30)) {
                      const err65 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1") + "/weekly", schemaPath: "#/definitions/AgentQuotaRule/properties/weekly/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 }, message: "must be >= 0" };
                      if (vErrors === null) {
                        vErrors = [err65];
                      } else {
                        vErrors.push(err65);
                      }
                      errors++;
                    }
                  }
                }
              } else {
                const err66 = { instancePath: instancePath + "/quota/agents/" + key9.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/definitions/AgentQuotaRule/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err66];
                } else {
                  vErrors.push(err66);
                }
                errors++;
              }
            }
          } else {
            const err67 = { instancePath: instancePath + "/quota/agents", schemaPath: "#/properties/quota/properties/agents/type", keyword: "type", params: { type: "object" }, message: "must be object" };
            if (vErrors === null) {
              vErrors = [err67];
            } else {
              vErrors.push(err67);
            }
            errors++;
          }
        }
      } else {
        const err68 = { instancePath: instancePath + "/quota", schemaPath: "#/properties/quota/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err68];
        } else {
          vErrors.push(err68);
        }
        errors++;
      }
    }
    if (data.rules !== void 0) {
      let data31 = data.rules;
      if (Array.isArray(data31)) {
        if (data31.length < 1) {
          const err69 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
          if (vErrors === null) {
            vErrors = [err69];
          } else {
            vErrors.push(err69);
          }
          errors++;
        }
        const len2 = data31.length;
        for (let i2 = 0; i2 < len2; i2++) {
          if (!validate20(data31[i2], { instancePath: instancePath + "/rules/" + i2, parentData: data31, parentDataProperty: i2, rootData })) {
            vErrors = vErrors === null ? validate20.errors : vErrors.concat(validate20.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err70 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err70];
        } else {
          vErrors.push(err70);
        }
        errors++;
      }
    }
  } else {
    const err71 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err71];
    } else {
      vErrors.push(err71);
    }
    errors++;
  }
  validate19.errors = vErrors;
  return errors === 0;
}
var validateReviewerConclusion = validate26;
var schema35 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/reviewer-conclusion.schema.json", "title": "ReviewerConclusion", "type": "object", "additionalProperties": false, "required": ["verdict", "head_sha", "summary", "findings", "resolved_prior_ids"], "properties": { "verdict": { "type": "string", "enum": ["PASS", "BLOCK"] }, "head_sha": { "type": "string", "minLength": 7, "maxLength": 40, "pattern": "^[0-9a-fA-F]{7,40}$" }, "summary": { "type": "string", "minLength": 1 }, "findings": { "type": "array", "items": { "$ref": "#/definitions/ReviewerFinding" } }, "resolved_prior_ids": { "type": "array", "items": { "type": "string", "minLength": 1 } } }, "definitions": { "ReviewerFinding": { "type": "object", "additionalProperties": false, "required": ["id", "severity", "file", "line", "claim", "evidence", "repro", "prior_id"], "properties": { "id": { "type": "string", "minLength": 1 }, "severity": { "type": "string", "enum": ["blocker", "major", "minor"] }, "file": { "type": ["string", "null"] }, "line": { "type": ["integer", "null"], "minimum": 1 }, "claim": { "type": "string", "minLength": 1 }, "evidence": { "type": "string", "minLength": 1 }, "repro": { "type": ["string", "null"] }, "acceptance_criteria": { "type": ["string", "null"] }, "prior_id": { "type": ["string", "null"] } } } } };
var schema36 = { "type": "object", "additionalProperties": false, "required": ["id", "severity", "file", "line", "claim", "evidence", "repro", "prior_id"], "properties": { "id": { "type": "string", "minLength": 1 }, "severity": { "type": "string", "enum": ["blocker", "major", "minor"] }, "file": { "type": ["string", "null"] }, "line": { "type": ["integer", "null"], "minimum": 1 }, "claim": { "type": "string", "minLength": 1 }, "evidence": { "type": "string", "minLength": 1 }, "repro": { "type": ["string", "null"] }, "acceptance_criteria": { "type": ["string", "null"] }, "prior_id": { "type": ["string", "null"] } } };
var func30 = Object.prototype.hasOwnProperty;
var pattern4 = new RegExp("^[0-9a-fA-F]{7,40}$", "u");
function validate26(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  ;
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.verdict === void 0) {
      const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "verdict" }, message: "must have required property 'verdict'" };
      if (vErrors === null) {
        vErrors = [err0];
      } else {
        vErrors.push(err0);
      }
      errors++;
    }
    if (data.head_sha === void 0) {
      const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "head_sha" }, message: "must have required property 'head_sha'" };
      if (vErrors === null) {
        vErrors = [err1];
      } else {
        vErrors.push(err1);
      }
      errors++;
    }
    if (data.summary === void 0) {
      const err2 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "summary" }, message: "must have required property 'summary'" };
      if (vErrors === null) {
        vErrors = [err2];
      } else {
        vErrors.push(err2);
      }
      errors++;
    }
    if (data.findings === void 0) {
      const err3 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "findings" }, message: "must have required property 'findings'" };
      if (vErrors === null) {
        vErrors = [err3];
      } else {
        vErrors.push(err3);
      }
      errors++;
    }
    if (data.resolved_prior_ids === void 0) {
      const err4 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "resolved_prior_ids" }, message: "must have required property 'resolved_prior_ids'" };
      if (vErrors === null) {
        vErrors = [err4];
      } else {
        vErrors.push(err4);
      }
      errors++;
    }
    for (const key0 in data) {
      if (!(key0 === "verdict" || key0 === "head_sha" || key0 === "summary" || key0 === "findings" || key0 === "resolved_prior_ids")) {
        const err5 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
        if (vErrors === null) {
          vErrors = [err5];
        } else {
          vErrors.push(err5);
        }
        errors++;
      }
    }
    if (data.verdict !== void 0) {
      let data0 = data.verdict;
      if (typeof data0 !== "string") {
        const err6 = { instancePath: instancePath + "/verdict", schemaPath: "#/properties/verdict/type", keyword: "type", params: { type: "string" }, message: "must be string" };
        if (vErrors === null) {
          vErrors = [err6];
        } else {
          vErrors.push(err6);
        }
        errors++;
      }
      if (!(data0 === "PASS" || data0 === "BLOCK")) {
        const err7 = { instancePath: instancePath + "/verdict", schemaPath: "#/properties/verdict/enum", keyword: "enum", params: { allowedValues: schema35.properties.verdict.enum }, message: "must be equal to one of the allowed values" };
        if (vErrors === null) {
          vErrors = [err7];
        } else {
          vErrors.push(err7);
        }
        errors++;
      }
    }
    if (data.head_sha !== void 0) {
      let data1 = data.head_sha;
      if (typeof data1 === "string") {
        if (func2(data1) > 40) {
          const err8 = { instancePath: instancePath + "/head_sha", schemaPath: "#/properties/head_sha/maxLength", keyword: "maxLength", params: { limit: 40 }, message: "must NOT have more than 40 characters" };
          if (vErrors === null) {
            vErrors = [err8];
          } else {
            vErrors.push(err8);
          }
          errors++;
        }
        if (func2(data1) < 7) {
          const err9 = { instancePath: instancePath + "/head_sha", schemaPath: "#/properties/head_sha/minLength", keyword: "minLength", params: { limit: 7 }, message: "must NOT have fewer than 7 characters" };
          if (vErrors === null) {
            vErrors = [err9];
          } else {
            vErrors.push(err9);
          }
          errors++;
        }
        if (!pattern4.test(data1)) {
          const err10 = { instancePath: instancePath + "/head_sha", schemaPath: "#/properties/head_sha/pattern", keyword: "pattern", params: { pattern: "^[0-9a-fA-F]{7,40}$" }, message: 'must match pattern "^[0-9a-fA-F]{7,40}$"' };
          if (vErrors === null) {
            vErrors = [err10];
          } else {
            vErrors.push(err10);
          }
          errors++;
        }
      } else {
        const err11 = { instancePath: instancePath + "/head_sha", schemaPath: "#/properties/head_sha/type", keyword: "type", params: { type: "string" }, message: "must be string" };
        if (vErrors === null) {
          vErrors = [err11];
        } else {
          vErrors.push(err11);
        }
        errors++;
      }
    }
    if (data.summary !== void 0) {
      let data2 = data.summary;
      if (typeof data2 === "string") {
        if (func2(data2) < 1) {
          const err12 = { instancePath: instancePath + "/summary", schemaPath: "#/properties/summary/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
          if (vErrors === null) {
            vErrors = [err12];
          } else {
            vErrors.push(err12);
          }
          errors++;
        }
      } else {
        const err13 = { instancePath: instancePath + "/summary", schemaPath: "#/properties/summary/type", keyword: "type", params: { type: "string" }, message: "must be string" };
        if (vErrors === null) {
          vErrors = [err13];
        } else {
          vErrors.push(err13);
        }
        errors++;
      }
    }
    if (data.findings !== void 0) {
      let data3 = data.findings;
      if (Array.isArray(data3)) {
        const len0 = data3.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data4 = data3[i0];
          if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
            if (data4.id === void 0) {
              const err14 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "id" }, message: "must have required property 'id'" };
              if (vErrors === null) {
                vErrors = [err14];
              } else {
                vErrors.push(err14);
              }
              errors++;
            }
            if (data4.severity === void 0) {
              const err15 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "severity" }, message: "must have required property 'severity'" };
              if (vErrors === null) {
                vErrors = [err15];
              } else {
                vErrors.push(err15);
              }
              errors++;
            }
            if (data4.file === void 0) {
              const err16 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "file" }, message: "must have required property 'file'" };
              if (vErrors === null) {
                vErrors = [err16];
              } else {
                vErrors.push(err16);
              }
              errors++;
            }
            if (data4.line === void 0) {
              const err17 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "line" }, message: "must have required property 'line'" };
              if (vErrors === null) {
                vErrors = [err17];
              } else {
                vErrors.push(err17);
              }
              errors++;
            }
            if (data4.claim === void 0) {
              const err18 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "claim" }, message: "must have required property 'claim'" };
              if (vErrors === null) {
                vErrors = [err18];
              } else {
                vErrors.push(err18);
              }
              errors++;
            }
            if (data4.evidence === void 0) {
              const err19 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "evidence" }, message: "must have required property 'evidence'" };
              if (vErrors === null) {
                vErrors = [err19];
              } else {
                vErrors.push(err19);
              }
              errors++;
            }
            if (data4.repro === void 0) {
              const err20 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "repro" }, message: "must have required property 'repro'" };
              if (vErrors === null) {
                vErrors = [err20];
              } else {
                vErrors.push(err20);
              }
              errors++;
            }
            if (data4.prior_id === void 0) {
              const err21 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/required", keyword: "required", params: { missingProperty: "prior_id" }, message: "must have required property 'prior_id'" };
              if (vErrors === null) {
                vErrors = [err21];
              } else {
                vErrors.push(err21);
              }
              errors++;
            }
            for (const key1 in data4) {
              if (!func30.call(schema36.properties, key1)) {
                const err22 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                  vErrors = [err22];
                } else {
                  vErrors.push(err22);
                }
                errors++;
              }
            }
            if (data4.id !== void 0) {
              let data5 = data4.id;
              if (typeof data5 === "string") {
                if (func2(data5) < 1) {
                  const err23 = { instancePath: instancePath + "/findings/" + i0 + "/id", schemaPath: "#/definitions/ReviewerFinding/properties/id/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err23];
                  } else {
                    vErrors.push(err23);
                  }
                  errors++;
                }
              } else {
                const err24 = { instancePath: instancePath + "/findings/" + i0 + "/id", schemaPath: "#/definitions/ReviewerFinding/properties/id/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err24];
                } else {
                  vErrors.push(err24);
                }
                errors++;
              }
            }
            if (data4.severity !== void 0) {
              let data6 = data4.severity;
              if (typeof data6 !== "string") {
                const err25 = { instancePath: instancePath + "/findings/" + i0 + "/severity", schemaPath: "#/definitions/ReviewerFinding/properties/severity/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err25];
                } else {
                  vErrors.push(err25);
                }
                errors++;
              }
              if (!(data6 === "blocker" || data6 === "major" || data6 === "minor")) {
                const err26 = { instancePath: instancePath + "/findings/" + i0 + "/severity", schemaPath: "#/definitions/ReviewerFinding/properties/severity/enum", keyword: "enum", params: { allowedValues: schema36.properties.severity.enum }, message: "must be equal to one of the allowed values" };
                if (vErrors === null) {
                  vErrors = [err26];
                } else {
                  vErrors.push(err26);
                }
                errors++;
              }
            }
            if (data4.file !== void 0) {
              let data7 = data4.file;
              if (typeof data7 !== "string" && data7 !== null) {
                const err27 = { instancePath: instancePath + "/findings/" + i0 + "/file", schemaPath: "#/definitions/ReviewerFinding/properties/file/type", keyword: "type", params: { type: schema36.properties.file.type }, message: "must be string,null" };
                if (vErrors === null) {
                  vErrors = [err27];
                } else {
                  vErrors.push(err27);
                }
                errors++;
              }
            }
            if (data4.line !== void 0) {
              let data8 = data4.line;
              if (!(typeof data8 == "number" && (!(data8 % 1) && !isNaN(data8)) && isFinite(data8)) && data8 !== null) {
                const err28 = { instancePath: instancePath + "/findings/" + i0 + "/line", schemaPath: "#/definitions/ReviewerFinding/properties/line/type", keyword: "type", params: { type: schema36.properties.line.type }, message: "must be integer,null" };
                if (vErrors === null) {
                  vErrors = [err28];
                } else {
                  vErrors.push(err28);
                }
                errors++;
              }
              if (typeof data8 == "number" && isFinite(data8)) {
                if (data8 < 1 || isNaN(data8)) {
                  const err29 = { instancePath: instancePath + "/findings/" + i0 + "/line", schemaPath: "#/definitions/ReviewerFinding/properties/line/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
                  if (vErrors === null) {
                    vErrors = [err29];
                  } else {
                    vErrors.push(err29);
                  }
                  errors++;
                }
              }
            }
            if (data4.claim !== void 0) {
              let data9 = data4.claim;
              if (typeof data9 === "string") {
                if (func2(data9) < 1) {
                  const err30 = { instancePath: instancePath + "/findings/" + i0 + "/claim", schemaPath: "#/definitions/ReviewerFinding/properties/claim/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err30];
                  } else {
                    vErrors.push(err30);
                  }
                  errors++;
                }
              } else {
                const err31 = { instancePath: instancePath + "/findings/" + i0 + "/claim", schemaPath: "#/definitions/ReviewerFinding/properties/claim/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err31];
                } else {
                  vErrors.push(err31);
                }
                errors++;
              }
            }
            if (data4.evidence !== void 0) {
              let data10 = data4.evidence;
              if (typeof data10 === "string") {
                if (func2(data10) < 1) {
                  const err32 = { instancePath: instancePath + "/findings/" + i0 + "/evidence", schemaPath: "#/definitions/ReviewerFinding/properties/evidence/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                  if (vErrors === null) {
                    vErrors = [err32];
                  } else {
                    vErrors.push(err32);
                  }
                  errors++;
                }
              } else {
                const err33 = { instancePath: instancePath + "/findings/" + i0 + "/evidence", schemaPath: "#/definitions/ReviewerFinding/properties/evidence/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                  vErrors = [err33];
                } else {
                  vErrors.push(err33);
                }
                errors++;
              }
            }
            if (data4.repro !== void 0) {
              let data11 = data4.repro;
              if (typeof data11 !== "string" && data11 !== null) {
                const err34 = { instancePath: instancePath + "/findings/" + i0 + "/repro", schemaPath: "#/definitions/ReviewerFinding/properties/repro/type", keyword: "type", params: { type: schema36.properties.repro.type }, message: "must be string,null" };
                if (vErrors === null) {
                  vErrors = [err34];
                } else {
                  vErrors.push(err34);
                }
                errors++;
              }
            }
            if (data4.acceptance_criteria !== void 0) {
              let data12 = data4.acceptance_criteria;
              if (typeof data12 !== "string" && data12 !== null) {
                const err35 = { instancePath: instancePath + "/findings/" + i0 + "/acceptance_criteria", schemaPath: "#/definitions/ReviewerFinding/properties/acceptance_criteria/type", keyword: "type", params: { type: schema36.properties.acceptance_criteria.type }, message: "must be string,null" };
                if (vErrors === null) {
                  vErrors = [err35];
                } else {
                  vErrors.push(err35);
                }
                errors++;
              }
            }
            if (data4.prior_id !== void 0) {
              let data13 = data4.prior_id;
              if (typeof data13 !== "string" && data13 !== null) {
                const err36 = { instancePath: instancePath + "/findings/" + i0 + "/prior_id", schemaPath: "#/definitions/ReviewerFinding/properties/prior_id/type", keyword: "type", params: { type: schema36.properties.prior_id.type }, message: "must be string,null" };
                if (vErrors === null) {
                  vErrors = [err36];
                } else {
                  vErrors.push(err36);
                }
                errors++;
              }
            }
          } else {
            const err37 = { instancePath: instancePath + "/findings/" + i0, schemaPath: "#/definitions/ReviewerFinding/type", keyword: "type", params: { type: "object" }, message: "must be object" };
            if (vErrors === null) {
              vErrors = [err37];
            } else {
              vErrors.push(err37);
            }
            errors++;
          }
        }
      } else {
        const err38 = { instancePath: instancePath + "/findings", schemaPath: "#/properties/findings/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err38];
        } else {
          vErrors.push(err38);
        }
        errors++;
      }
    }
    if (data.resolved_prior_ids !== void 0) {
      let data14 = data.resolved_prior_ids;
      if (Array.isArray(data14)) {
        const len1 = data14.length;
        for (let i1 = 0; i1 < len1; i1++) {
          let data15 = data14[i1];
          if (typeof data15 === "string") {
            if (func2(data15) < 1) {
              const err39 = { instancePath: instancePath + "/resolved_prior_ids/" + i1, schemaPath: "#/properties/resolved_prior_ids/items/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
              if (vErrors === null) {
                vErrors = [err39];
              } else {
                vErrors.push(err39);
              }
              errors++;
            }
          } else {
            const err40 = { instancePath: instancePath + "/resolved_prior_ids/" + i1, schemaPath: "#/properties/resolved_prior_ids/items/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          }
        }
      } else {
        const err41 = { instancePath: instancePath + "/resolved_prior_ids", schemaPath: "#/properties/resolved_prior_ids/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err41];
        } else {
          vErrors.push(err41);
        }
        errors++;
      }
    }
  } else {
    const err42 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err42];
    } else {
      vErrors.push(err42);
    }
    errors++;
  }
  validate26.errors = vErrors;
  return errors === 0;
}
export {
  validateCliOutput,
  validateOracleConclusion,
  validateOwlGatePolicy,
  validateOwlGatePolicyOverlay,
  validateReviewerConclusion
};
