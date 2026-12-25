// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `pnpm run contracts:generate` instead.
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const esc = (s) => String(s).replace(/~/g, "~0").replace(/\//g, "~1");
const rxCache = new Map();
const getRx = (pat) => {
  let r = rxCache.get(pat);
  if (!r) { r = new RegExp(pat, "u"); rxCache.set(pat, r); }
  return r;
};
function deepEq(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEq(x, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => hasOwn(b, k) && deepEq(a[k], b[k]));
}
function cpAtLeast(v, target) {
  if (target <= 1) return target <= 0 || v.length > 0;
  if (v.length < target) return false;
  if (v.length >= target * 2) return true;
  let n = 0;
  for (let i = 0; i < v.length; i += 1) {
    const c = v.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < v.length) {
      const d = v.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i += 1;
    }
    if (++n >= target) return true;
  }
  return false;
}
function matchType(v, t) {
  if (t === "null") return v === null;
  if (t === "boolean") return typeof v === "boolean";
  if (t === "string") return typeof v === "string";
  if (t === "number") return typeof v === "number" && Number.isFinite(v);
  if (t === "integer") return typeof v === "number" && Number.isInteger(v);
  if (t === "array") return Array.isArray(v);
  if (t === "object") return isObj(v);
  return false;
}
function resolveRef(root, ref) {
  if (!ref.startsWith("#/definitions/")) throw new Error("Unsupported $ref: " + ref);
  const name = ref.slice("#/definitions/".length);
  const target = root.definitions && hasOwn(root.definitions, name) ? root.definitions[name] : null;
  if (!target) throw new Error("Missing $ref target: " + ref);
  return target;
}
function checkNode(root, s, v, ip, sp, errs) {
  if (s.$ref) { checkNode(root, resolveRef(root, s.$ref), v, ip, s.$ref, errs); return; }
  if (s.type !== undefined) {
    const ok = typeof s.type === "string" ? matchType(v, s.type) : s.type.some((t) => matchType(v, t));
    if (!ok) {
      errs.push({ instancePath: ip, schemaPath: sp + "/type", keyword: "type", params: { type: s.type }, message: "must be " + (typeof s.type === "string" ? s.type : s.type.join(",")) });
      return;
    }
  }
  if (hasOwn(s, "const") && !deepEq(v, s.const)) {
    errs.push({ instancePath: ip, schemaPath: sp + "/const", keyword: "const", params: { allowedValue: s.const }, message: "must be equal to constant" });
  }
  if (s.enum && !s.enum.some((e) => deepEq(v, e))) {
    errs.push({ instancePath: ip, schemaPath: sp + "/enum", keyword: "enum", params: { allowedValues: s.enum }, message: "must be equal to one of the allowed values" });
  }
  if (typeof v === "string") {
    if (s.minLength !== undefined && !cpAtLeast(v, s.minLength)) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minLength", keyword: "minLength", params: { limit: s.minLength }, message: "must NOT have fewer than " + s.minLength + " characters" });
    }
    if (s.maxLength !== undefined && cpAtLeast(v, s.maxLength + 1)) {
      errs.push({ instancePath: ip, schemaPath: sp + "/maxLength", keyword: "maxLength", params: { limit: s.maxLength }, message: "must NOT have more than " + s.maxLength + " characters" });
    }
    if (s.pattern !== undefined && !getRx(s.pattern).test(v)) {
      errs.push({ instancePath: ip, schemaPath: sp + "/pattern", keyword: "pattern", params: { pattern: s.pattern }, message: 'must match pattern "' + s.pattern + '"' });
    }
  } else if (typeof v === "number") {
    if (s.minimum !== undefined && v < s.minimum) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minimum", keyword: "minimum", params: { comparison: ">=", limit: s.minimum }, message: "must be >= " + s.minimum });
    }
    if (s.maximum !== undefined && v > s.maximum) {
      errs.push({ instancePath: ip, schemaPath: sp + "/maximum", keyword: "maximum", params: { comparison: "<=", limit: s.maximum }, message: "must be <= " + s.maximum });
    }
  } else if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minItems", keyword: "minItems", params: { limit: s.minItems }, message: "must NOT have fewer than " + s.minItems + " items" });
    }
    if (s.items && isObj(s.items)) {
      for (let i = 0; i < v.length; i += 1) checkNode(root, s.items, v[i], ip + "/" + i, sp + "/items", errs);
    }
  } else if (isObj(v)) {
    const keys = Object.keys(v);
    if (s.minProperties !== undefined && keys.length < s.minProperties) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minProperties", keyword: "minProperties", params: { limit: s.minProperties }, message: "must NOT have fewer than " + s.minProperties + " properties" });
    }
    if (s.required) {
      for (const req of s.required) {
        if (!hasOwn(v, req) || v[req] === undefined) {
          errs.push({ instancePath: ip, schemaPath: sp + "/required", keyword: "required", params: { missingProperty: req }, message: "must have required property '" + req + "'" });
        }
      }
    }
    if (s.dependencies) {
      for (const [prop, dep] of Object.entries(s.dependencies)) {
        if (!hasOwn(v, prop) || v[prop] === undefined) continue;
        if (Array.isArray(dep)) {
          for (const req of dep) {
            if (!hasOwn(v, req) || v[req] === undefined) {
              errs.push({ instancePath: ip, schemaPath: sp + "/dependencies", keyword: "dependencies", params: { property: prop, missingProperty: req, depsCount: dep.length, deps: dep.join(", ") }, message: "must have property " + req + " when property " + prop + " is present" });
            }
          }
        } else if (isObj(dep)) {
          checkNode(root, dep, v, ip, sp + "/dependencies/" + esc(prop), errs);
        }
      }
    }
    if (s.propertyNames) {
      for (const k of keys) {
        const sub = [];
        checkNode(root, s.propertyNames, k, ip, sp + "/propertyNames", sub);
        if (sub.length > 0) {
          errs.push(...sub, { instancePath: ip, schemaPath: sp + "/propertyNames", keyword: "propertyNames", params: { propertyName: k }, message: "property name must be valid" });
        }
      }
    }
    for (const k of keys) {
      if (s.properties && hasOwn(s.properties, k)) {
        if (v[k] !== undefined) {
          checkNode(root, s.properties[k], v[k], ip + "/" + esc(k), sp + "/properties/" + esc(k), errs);
        }
      } else if (s.additionalProperties === false) {
        errs.push({ instancePath: ip, schemaPath: sp + "/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: k }, message: "must NOT have additional properties" });
      } else if (isObj(s.additionalProperties)) {
        checkNode(root, s.additionalProperties, v[k], ip + "/" + esc(k), sp + "/additionalProperties", errs);
      }
    }
  }
  if (s.anyOf) {
    const branchErrs = [];
    let matched = false;
    for (let i = 0; i < s.anyOf.length; i += 1) {
      const sub = [];
      checkNode(root, s.anyOf[i], v, ip, sp + "/anyOf/" + i, sub);
      if (sub.length === 0) { matched = true; break; }
      branchErrs.push(...sub);
    }
    if (!matched) {
      errs.push(...branchErrs, { instancePath: ip, schemaPath: sp + "/anyOf", keyword: "anyOf", params: {}, message: "must match a schema in anyOf" });
    }
  }
  if (s.oneOf) {
    const passing = [];
    const branchErrs = [];
    for (let i = 0; i < s.oneOf.length; i += 1) {
      const sub = [];
      checkNode(root, s.oneOf[i], v, ip, sp + "/oneOf/" + i, sub);
      if (sub.length === 0) passing.push(i);
      else branchErrs.push(...sub);
    }
    if (passing.length !== 1) {
      if (passing.length === 0) errs.push(...branchErrs);
      errs.push({ instancePath: ip, schemaPath: sp + "/oneOf", keyword: "oneOf", params: { passingSchemas: passing.length > 1 ? passing : null }, message: "must match exactly one schema in oneOf" });
    }
  }
}
function createValidator(schema) {
  function validate(data) {
    const errs = [];
    checkNode(schema, schema, data, "", "#", errs);
    validate.errors = errs.length > 0 ? errs : null;
    return errs.length === 0;
  }
  validate.errors = null;
  return validate;
}
export const validateCliOutput = createValidator({"type":"object","additionalProperties":false,"required":["schema_version","ok","command","protocol_version"],"properties":{"schema_version":{"const":1},"ok":{"type":"boolean"},"command":{"type":"string","minLength":1},"protocol_version":{"type":"integer","minimum":1},"data":{"type":"object","additionalProperties":true},"error":{"type":"object","additionalProperties":false,"required":["code","message"],"properties":{"code":{"type":"string","minLength":1},"message":{"type":"string","minLength":1},"next_command":{"type":"string","minLength":1},"details":{"type":"object","additionalProperties":true}}},"warnings":{"type":"array","items":{"type":"string"}}}});
export const validateOracleConclusion = createValidator({"type":"object","additionalProperties":false,"required":["kind","result"],"properties":{"kind":{"type":"string","enum":["plan","decide","arbitrate"]},"result":{"type":"string","enum":["APPROVE","REVISE","NO_CHANGE","ASK_OWNER","DECIDE","ESCALATE_HUMAN","RULED"]},"summary":{"type":["string","null"]},"option_id":{"type":["string","null"]},"rollback_plan":{"type":["string","null"]},"confidence":{"type":["string","null"],"enum":["high","medium","low",null]},"rationale":{"type":["string","null"]},"compensation":{"anyOf":[{"type":"null"},{"$ref":"#/definitions/OracleCompensation"}]},"findings":{"type":"array","items":{"$ref":"#/definitions/OraclePlanFinding"}},"resolved_prior_ids":{"type":"array","items":{"type":"string","minLength":1}},"same_plan":{"type":["boolean","null"]},"revisit_when":{"type":["string","null"]},"reopen_reason":{"type":["string","null"]},"rulings":{"type":"array","items":{"$ref":"#/definitions/OracleRuling"}},"ask_owner_reason":{"type":["string","null"],"enum":["scope_change","new_responsibility","user_cost","low_confidence","red_line",null]},"recommendation":{"type":["string","null"]},"owner_options":{"type":"array","items":{"$ref":"#/definitions/OracleOwnerOption"}},"if_no_decision":{"type":["string","null"]},"ledger":{"type":["string","null"]}},"definitions":{"OracleCompensation":{"type":"object","additionalProperties":false,"required":["kind","summary"],"properties":{"kind":{"type":"string","enum":["git_revert","command","manual_steps"]},"base_sha":{"type":["string","null"]},"command":{"type":["string","null"]},"summary":{"type":"string","minLength":1}}},"OraclePlanFinding":{"type":"object","additionalProperties":false,"required":["id","severity","section","claim","acceptance_criteria","prior_id"],"properties":{"id":{"type":"string","minLength":1},"severity":{"type":"string","enum":["blocker","major","minor"]},"section":{"type":["string","null"]},"claim":{"type":"string","minLength":1},"acceptance_criteria":{"type":["string","null"]},"prior_id":{"type":["string","null"]},"rubric_id":{"type":["string","null"]}}},"OracleOwnerOption":{"type":"object","additionalProperties":false,"required":["id","label","tradeoffs","reversible"],"properties":{"id":{"type":"string","minLength":1},"label":{"type":"string","minLength":1},"tradeoffs":{"type":"string","minLength":1},"reversible":{"type":"boolean"}}},"OracleRuling":{"type":"object","additionalProperties":false,"required":["finding_id","ruling","reason"],"properties":{"finding_id":{"type":"string","minLength":1},"ruling":{"type":"string","enum":["upheld","overruled"]},"reason":{"type":"string","minLength":1}}}}});
export const validateOwlGatePolicyOverlay = createValidator({"type":"object","additionalProperties":false,"properties":{"version":{"const":1},"cross_family":{"type":"object","additionalProperties":false,"properties":{"reviewer":{"type":"string","enum":["prefer_cross","require_cross","any"]},"oracle":{"type":"string","enum":["prefer_cross","require_cross","any"]}}},"roles":{"type":"object","additionalProperties":false,"properties":{"oracle":{"type":"array","items":{"$ref":"#/definitions/OverlayRoleCandidate"}},"reviewer":{"type":"array","items":{"$ref":"#/definitions/OverlayRoleCandidate"}}}},"review":{"type":"object","additionalProperties":false,"properties":{"arbitrate_after":{"type":"integer","minimum":1},"max_rounds":{"type":"integer","minimum":1},"rotate_after_rounds":{"type":"integer","minimum":1},"rotate_after_tokens":{"type":"integer","minimum":1},"timeout_minutes":{"type":"integer","minimum":1},"max_concurrent_per_agent":{"type":"integer","minimum":1},"generated_paths":{"type":"array","items":{"type":"string","minLength":1}}}},"oracle":{"type":"object","additionalProperties":false,"properties":{"require_plan_for":{"type":"array","minItems":1,"items":{"type":"string","minLength":1,"pattern":"^(?![!/]|[A-Za-z]:|.*(?:^|/)\\.{1,2}(?:/|$)|.*//)(?!.*[\\\\\\s]$)[^\\\\\\u0000-\\u001f]+$"}},"plan_max_rounds":{"type":"integer","minimum":1},"confirm_plans":{"type":"boolean"}}},"quota":{"type":"object","additionalProperties":false,"properties":{"agents":{"type":"object","propertyNames":{"pattern":"^[a-z0-9_-]+$"},"additionalProperties":{"$ref":"#/definitions/OverlayAgentQuotaRule"}}}},"delegation":{"$ref":"#/definitions/OverlayDelegationPolicy"},"rubrics":{"$ref":"#/definitions/OverlayRubricsPolicy"},"rules":{"type":"array","minItems":1,"items":{"$ref":"#/definitions/OverlayPolicyRule"}}},"definitions":{"OverlayDelegationQuietWindow":{"type":"object","additionalProperties":false,"required":["start","end","timezone"],"properties":{"start":{"type":"string","pattern":"^([01]\\d|2[0-3]):[0-5]\\d$"},"end":{"type":"string","pattern":"^([01]\\d|2[0-3]):[0-5]\\d$"},"timezone":{"type":"string","minLength":1}}},"OverlayDelegationPolicy":{"type":"object","additionalProperties":false,"properties":{"enabled":{"type":"boolean"},"quiet_window":{"anyOf":[{"type":"null"},{"$ref":"#/definitions/OverlayDelegationQuietWindow"}]},"script":{"type":["string","null"]},"default_lease_ttl":{"type":"string","pattern":"^\\d+\\s*[smhd]$"},"max_decisions_per_lease":{"type":"integer","minimum":1},"allowed_paths":{"type":"array","items":{"type":"string","minLength":1}}}},"OverlayRubricPolicyEntry":{"type":"object","additionalProperties":false,"properties":{"enforcement":{"type":"string","enum":["off","advisory","blocking"]},"paths":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}}}},"OverlayRubricsPolicy":{"type":"object","additionalProperties":false,"properties":{"max_tokens_per_stage":{"type":"integer","minimum":100},"items":{"type":"object","propertyNames":{"pattern":"^(?:owlgate|user|repo)/[a-z0-9][a-z0-9-]*$"},"additionalProperties":{"$ref":"#/definitions/OverlayRubricPolicyEntry"}}}},"OverlayAgentQuotaRule":{"type":"object","additionalProperties":false,"properties":{"session":{"type":"integer","minimum":0,"maximum":100},"weekly":{"type":"integer","minimum":0,"maximum":100}}},"OverlayRoleCandidate":{"type":"object","additionalProperties":false,"required":["agent","model"],"properties":{"agent":{"type":"string","minLength":1},"model":{"type":"string","minLength":1},"effort":{"type":"string","enum":["low","medium","high","xhigh"]},"enabled":{"type":"boolean"}}},"OverlayRuleCondition":{"type":"object","additionalProperties":false,"minProperties":1,"properties":{"paths":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"only":{"type":"boolean"},"lines_changed":{"type":"string","pattern":"^(>=|<=|==|>|<)\\s*\\d+$"},"risk":{"type":"string","enum":["L0","L1","L2"]},"event":{"type":"string","enum":["push","pr_create","pr_merge","manual"]}},"dependencies":{"only":["paths"]}},"OverlayRuleAction":{"type":"object","additionalProperties":false,"required":["action"],"properties":{"action":{"type":"string","enum":["review","skip","human"]},"effort":{"type":"string","enum":["low","medium","high","xhigh"]},"model":{"type":"string","minLength":1}}},"OverlayConditionalPolicyRule":{"type":"object","additionalProperties":false,"required":["when","then"],"properties":{"when":{"$ref":"#/definitions/OverlayRuleCondition"},"then":{"$ref":"#/definitions/OverlayRuleAction"}}},"OverlayDefaultPolicyRule":{"type":"object","additionalProperties":false,"required":["default","then"],"properties":{"default":{"enum":[null,true]},"then":{"$ref":"#/definitions/OverlayRuleAction"}}},"OverlayPolicyRule":{"oneOf":[{"$ref":"#/definitions/OverlayConditionalPolicyRule"},{"$ref":"#/definitions/OverlayDefaultPolicyRule"}]}}});
export const validateOwlGatePolicy = createValidator({"type":"object","additionalProperties":false,"required":["version","roles","rules"],"properties":{"version":{"const":1},"cross_family":{"type":"object","additionalProperties":false,"properties":{"reviewer":{"type":"string","enum":["prefer_cross","require_cross","any"]},"oracle":{"type":"string","enum":["prefer_cross","require_cross","any"]}}},"roles":{"type":"object","additionalProperties":false,"required":["oracle","reviewer"],"properties":{"oracle":{"type":"array","items":{"$ref":"#/definitions/RoleCandidate"}},"reviewer":{"type":"array","items":{"$ref":"#/definitions/RoleCandidate"}}}},"review":{"type":"object","additionalProperties":false,"properties":{"arbitrate_after":{"type":"integer","minimum":1},"max_rounds":{"type":"integer","minimum":1},"rotate_after_rounds":{"type":"integer","minimum":1},"rotate_after_tokens":{"type":"integer","minimum":1},"timeout_minutes":{"type":"integer","minimum":1},"max_concurrent_per_agent":{"type":"integer","minimum":1},"generated_paths":{"type":"array","items":{"type":"string","minLength":1}}}},"oracle":{"type":"object","additionalProperties":false,"properties":{"require_plan_for":{"type":"array","minItems":1,"items":{"type":"string","minLength":1,"pattern":"^(?![!/]|[A-Za-z]:|.*(?:^|/)\\.{1,2}(?:/|$)|.*//)(?!.*[\\\\\\s]$)[^\\\\\\u0000-\\u001f]+$"}},"plan_max_rounds":{"type":"integer","minimum":1},"confirm_plans":{"type":"boolean"}}},"quota":{"type":"object","additionalProperties":false,"properties":{"agents":{"type":"object","propertyNames":{"pattern":"^[a-z0-9_-]+$"},"additionalProperties":{"$ref":"#/definitions/AgentQuotaRule"}}}},"delegation":{"$ref":"#/definitions/DelegationPolicy"},"rubrics":{"$ref":"#/definitions/RubricsPolicy"},"rules":{"type":"array","minItems":1,"items":{"$ref":"#/definitions/PolicyRule"}}},"definitions":{"DelegationQuietWindow":{"type":"object","additionalProperties":false,"required":["start","end","timezone"],"properties":{"start":{"type":"string","pattern":"^([01]\\d|2[0-3]):[0-5]\\d$"},"end":{"type":"string","pattern":"^([01]\\d|2[0-3]):[0-5]\\d$"},"timezone":{"type":"string","minLength":1}}},"DelegationPolicy":{"type":"object","additionalProperties":false,"properties":{"enabled":{"type":"boolean"},"quiet_window":{"anyOf":[{"type":"null"},{"$ref":"#/definitions/DelegationQuietWindow"}]},"script":{"type":["string","null"]},"default_lease_ttl":{"type":"string","pattern":"^\\d+\\s*[smhd]$"},"max_decisions_per_lease":{"type":"integer","minimum":1},"allowed_paths":{"type":"array","items":{"type":"string","minLength":1}}}},"RubricPolicyEntry":{"type":"object","additionalProperties":false,"properties":{"enforcement":{"type":"string","enum":["off","advisory","blocking"]},"paths":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}}}},"RubricsPolicy":{"type":"object","additionalProperties":false,"properties":{"max_tokens_per_stage":{"type":"integer","minimum":100},"items":{"type":"object","propertyNames":{"pattern":"^(?:owlgate|user|repo)/[a-z0-9][a-z0-9-]*$"},"additionalProperties":{"$ref":"#/definitions/RubricPolicyEntry"}}}},"AgentQuotaRule":{"type":"object","additionalProperties":false,"properties":{"session":{"type":"integer","minimum":0,"maximum":100},"weekly":{"type":"integer","minimum":0,"maximum":100}}},"RoleCandidate":{"type":"object","additionalProperties":false,"required":["agent","model"],"properties":{"agent":{"type":"string","minLength":1},"model":{"type":"string","minLength":1},"effort":{"type":"string","enum":["low","medium","high","xhigh"]},"enabled":{"type":"boolean"}}},"RuleCondition":{"type":"object","additionalProperties":false,"minProperties":1,"properties":{"paths":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"only":{"type":"boolean"},"lines_changed":{"type":"string","pattern":"^(>=|<=|==|>|<)\\s*\\d+$"},"risk":{"type":"string","enum":["L0","L1","L2"]},"event":{"type":"string","enum":["push","pr_create","pr_merge","manual"]}},"dependencies":{"only":["paths"]}},"RuleAction":{"type":"object","additionalProperties":false,"required":["action"],"properties":{"action":{"type":"string","enum":["review","skip","human"]},"effort":{"type":"string","enum":["low","medium","high","xhigh"]},"model":{"type":"string","minLength":1}}},"ConditionalPolicyRule":{"type":"object","additionalProperties":false,"required":["when","then"],"properties":{"when":{"$ref":"#/definitions/RuleCondition"},"then":{"$ref":"#/definitions/RuleAction"}}},"DefaultPolicyRule":{"type":"object","additionalProperties":false,"required":["default","then"],"properties":{"default":{"enum":[null,true]},"then":{"$ref":"#/definitions/RuleAction"}}},"PolicyRule":{"oneOf":[{"$ref":"#/definitions/ConditionalPolicyRule"},{"$ref":"#/definitions/DefaultPolicyRule"}]}}});
export const validateReviewerConclusion = createValidator({"type":"object","additionalProperties":false,"required":["verdict","head_sha","summary","findings","resolved_prior_ids"],"properties":{"verdict":{"type":"string","enum":["PASS","BLOCK"]},"head_sha":{"type":"string","minLength":7,"maxLength":40,"pattern":"^[0-9a-fA-F]{7,40}$"},"summary":{"type":"string","minLength":1},"findings":{"type":"array","items":{"$ref":"#/definitions/ReviewerFinding"}},"resolved_prior_ids":{"type":"array","items":{"type":"string","minLength":1}}},"definitions":{"ReviewerFinding":{"type":"object","additionalProperties":false,"required":["id","severity","file","line","claim","evidence","repro","prior_id"],"properties":{"id":{"type":"string","minLength":1},"severity":{"type":"string","enum":["blocker","major","minor"]},"file":{"type":["string","null"]},"line":{"type":["integer","null"],"minimum":1},"claim":{"type":"string","minLength":1},"evidence":{"type":"string","minLength":1},"repro":{"type":["string","null"]},"acceptance_criteria":{"type":["string","null"]},"prior_id":{"type":["string","null"]},"rubric_id":{"type":["string","null"]}}}}});
export const validateStatusSnapshot = createValidator({"type":"object","required":["snapshotVersion","presence","paused","delegation","worktreeBadge","pipelines"],"properties":{"snapshotVersion":{"const":1},"presence":{"type":"string","enum":["online","resting"]},"paused":{"type":"boolean"},"delegation":{"$ref":"#/definitions/StatusDelegation"},"worktreeBadge":{"$ref":"#/definitions/StatusBadge"},"pipelines":{"type":"array","items":{"$ref":"#/definitions/StatusPipeline"}},"projectReports":{"type":"array","items":{"$ref":"#/definitions/StatusProjectReport"}},"worktreeDiff":{"$ref":"#/definitions/StatusWorktreeDiff"},"rubricsCatalog":{"type":"array","items":{"$ref":"#/definitions/StatusRubric"}},"rubricsWarnings":{"type":"array","items":{"type":"string"}}},"definitions":{"StatusFinding":{"type":"object","required":["caseId","id","severity","claim","file","line","acceptanceCriteria","status","firstRound","lastRound","dispute","rulingReason"],"properties":{"id":{"type":"string","minLength":1},"severity":{"type":"string","enum":["blocker","major","minor"]},"claim":{"type":"string"},"file":{"type":["string","null"]},"line":{"type":["number","null"]},"acceptanceCriteria":{"type":["string","null"]},"status":{"type":"string","enum":["open","resolved","overruled","upheld"]},"firstRound":{"type":"number"},"lastRound":{"type":"number"},"dispute":{"type":["string","null"]},"rulingReason":{"type":["string","null"]},"caseId":{"type":"string","minLength":1},"evidence":{"type":["string","null"]},"repro":{"type":["string","null"]}}},"StatusRiskMatch":{"type":"object","required":["id","reason","matchedPaths","reviewMode"],"properties":{"id":{"type":"string"},"reason":{"type":"string"},"matchedPaths":{"type":"array","items":{"type":"string"}},"reviewMode":{"type":"string","enum":["block","warn"]}}},"StatusRisk":{"type":"object","required":["tier","reviewBlocking","ruleIds","reasons","matchedFiles","matches"],"properties":{"tier":{"type":"string","enum":["L0","L1","L2"]},"reviewBlocking":{"type":"boolean"},"ruleIds":{"type":"array","items":{"type":"string"}},"reasons":{"type":"array","items":{"type":"string"}},"matchedFiles":{"type":"array","items":{"type":"string"}},"matches":{"type":"array","items":{"$ref":"#/definitions/StatusRiskMatch"}}}},"StatusTrigger":{"type":"object","required":["kind","ruleIndex","reason","headSha"],"properties":{"kind":{"type":"string"},"ruleIndex":{"type":["number","null"]},"reason":{"type":"string"},"headSha":{"type":["string","null"]}}},"StatusRuling":{"type":"object","required":["findingId","ruling","reason"],"properties":{"findingId":{"type":"string"},"ruling":{"type":"string"},"reason":{"type":"string"}}},"StatusOwnerQuestion":{"type":"object","required":["reason","recommendation","options","ifNoDecision"],"properties":{"reason":{"type":["string","null"]},"recommendation":{"type":["string","null"]},"options":{"type":"array","items":{"type":"object","required":["id","label","tradeoffs","reversible"],"properties":{"id":{"type":"string","minLength":1},"label":{"type":"string"},"tradeoffs":{"type":"string"},"reversible":{"type":"boolean"}}}},"ifNoDecision":{"type":["string","null"]}}},"StatusStep":{"type":"object","required":["key","caseId","role","kind","label","round","agent","model","effort","family","startedAt","endedAt","durationMs","tokens","verdict","conclusion","summary","trigger","raised","resolved","sessionId","terminalHandle","sessionAlive"],"properties":{"key":{"type":"string","minLength":1},"caseId":{"type":"string","minLength":1},"role":{"type":"string","enum":["reviewer","oracle"]},"kind":{"type":"string"},"label":{"type":"string"},"round":{"type":"number"},"agent":{"type":["string","null"]},"model":{"type":["string","null"]},"effort":{"type":["string","null"]},"family":{"type":["string","null"]},"startedAt":{"type":"string"},"endedAt":{"type":["string","null"]},"durationMs":{"type":["number","null"]},"tokens":{"type":["number","null"]},"verdict":{"type":"string","enum":["running","block","pass","approve","revise","decided","ruled","skipped","human","error","tampered"]},"conclusion":{"type":["string","null"]},"summary":{"type":["string","null"]},"trigger":{"$ref":"#/definitions/StatusTrigger"},"raised":{"type":"array","items":{"type":"string"}},"resolved":{"type":"array","items":{"type":"string"}},"sessionId":{"type":["string","null"]},"terminalHandle":{"type":["string","null"]},"sessionAlive":{"type":"boolean"},"unconfirmedSince":{"type":"string"},"attention":{"type":"string","enum":["reviewer_question","invalid_conclusion"]},"ownerQuestion":{"$ref":"#/definitions/StatusOwnerQuestion"},"remaining":{"type":"array","items":{"type":"string"}},"targetCaseId":{"type":["string","null"]},"ruledFindingIds":{"type":"array","items":{"type":"string"}},"rulings":{"type":"array","items":{"$ref":"#/definitions/StatusRuling"}},"risk":{"$ref":"#/definitions/StatusRisk"}}},"StatusTotals":{"type":"object","required":["durationMs","tokens","findings","resolved","open"],"properties":{"durationMs":{"type":["number","null"]},"tokens":{"type":["number","null"]},"findings":{"type":"number"},"resolved":{"type":"number"},"open":{"type":"number"},"blockers":{"type":"number"},"blockersResolved":{"type":"number"},"blockersOpen":{"type":"number"},"advisories":{"type":"number"}}},"StatusPipeline":{"type":"object","required":["worktreePath","repo","branch","updatedAt","state","totals","steps","findings"],"properties":{"worktreePath":{"type":"string","minLength":1},"repo":{"type":"string"},"branch":{"type":["string","null"]},"updatedAt":{"type":"string"},"state":{"type":"string","enum":["running","pass","blocked","human","idle"]},"totals":{"$ref":"#/definitions/StatusTotals"},"steps":{"type":"array","items":{"$ref":"#/definitions/StatusStep"}},"findings":{"type":"array","items":{"$ref":"#/definitions/StatusFinding"}}}},"StatusLease":{"type":"object","required":["leaseId","scopeType","repo","maxDecisions","usedDecisions","grantedAt","expiresAt"],"properties":{"leaseId":{"type":"string","minLength":1},"scopeType":{"type":"string","enum":["repo","global"]},"repo":{"type":["string","null"]},"maxDecisions":{"type":"integer","minimum":1},"usedDecisions":{"type":"integer","minimum":0},"grantedAt":{"type":"string"},"expiresAt":{"type":"string"}}},"StatusDecision":{"type":"object","required":["caseId","leaseId","route","optionId","confidence","rationale","compensationJson","reviewStatus","reviewedAt","createdAt"],"properties":{"caseId":{"type":"string","minLength":1},"leaseId":{"type":["string","null"]},"route":{"type":"string"},"optionId":{"type":["string","null"]},"confidence":{"type":["string","null"]},"rationale":{"type":["string","null"]},"compensationJson":{"type":["string","null"]},"reviewStatus":{"type":"string","enum":["pending","accepted","rolled_back"]},"reviewedAt":{"type":["string","null"]},"createdAt":{"type":"string"}}},"StatusScriptProbe":{"type":"object","required":["ok"],"properties":{"ok":{"type":"boolean"},"state":{"type":"string","enum":["online","resting","default"]},"reason":{"type":["string","null"]},"error":{"type":"string"},"durationMs":{"type":"number"}}},"StatusQuietWindow":{"type":"object","required":["start","end","timezone"],"properties":{"start":{"type":"string"},"end":{"type":"string"},"timezone":{"type":"string"}}},"StatusDelegation":{"type":"object","required":["presence","route","reason","allowOracleDecide","enabled","activeLease","remainingLeaseMs","remainingBudget","quietWindow","script","scriptProbe","pendingDecisions"],"properties":{"presence":{"type":"string","enum":["online","resting"]},"route":{"type":"string","enum":["paused","pep_blocked","lease","script_resting","script_online","quiet_window","default_online"]},"reason":{"type":"string"},"allowOracleDecide":{"type":"boolean"},"enabled":{"type":"boolean"},"activeLease":{"anyOf":[{"type":"null"},{"$ref":"#/definitions/StatusLease"}]},"remainingLeaseMs":{"type":["number","null"]},"remainingBudget":{"type":["number","null"]},"quietWindow":{"anyOf":[{"type":"null"},{"$ref":"#/definitions/StatusQuietWindow"}]},"script":{"type":["string","null"]},"scriptProbe":{"anyOf":[{"type":"null"},{"$ref":"#/definitions/StatusScriptProbe"}]},"pendingDecisions":{"type":"array","items":{"$ref":"#/definitions/StatusDecision"}},"reasonCode":{"type":"string"},"reasonParams":{"type":"object","additionalProperties":{"anyOf":[{"type":"string"},{"type":"number"}]}},"onlineOverrideUntil":{"type":["string","null"]},"recentDecisions":{"type":"array","items":{"$ref":"#/definitions/StatusDecision"}}}},"StatusBadge":{"type":"object","required":["enabled","style"],"properties":{"enabled":{"type":"boolean"},"style":{"type":"string","enum":["emoji","minimal","text"]}}},"StatusWorktreeDiff":{"type":"object","required":["worktreePath","scope","files","added","deleted"],"properties":{"worktreePath":{"type":"string","minLength":1},"scope":{"type":"string","enum":["working","branch","clean"]},"files":{"type":"integer","minimum":0},"added":{"type":"integer","minimum":0},"deleted":{"type":"integer","minimum":0}}},"StatusHotspotFile":{"type":"object","required":["file","casesCount","findingsCount","blockerCount"],"properties":{"file":{"type":"string"},"casesCount":{"type":"number"},"findingsCount":{"type":"number"},"blockerCount":{"type":"number"}}},"StatusRubricStat":{"type":"object","required":["rubricId","total","overruled","effectiveFalsePositiveRate"],"properties":{"rubricId":{"type":"string"},"total":{"type":"number"},"overruled":{"type":"number"},"effectiveFalsePositiveRate":{"type":"number"}}},"StatusProjectReport":{"type":"object","required":["repo","repoRoot","worktreePath","worktreePaths","windowDays","reviewedCases","firstPassCount","averageRounds","medianRoundDurationMs","multiRoundBlockers","hotspotFiles","rubricStats"],"properties":{"repo":{"type":"string"},"repoRoot":{"type":["string","null"]},"worktreePath":{"type":"string"},"worktreePaths":{"type":"array","items":{"type":"string"}},"windowDays":{"type":"number"},"reviewedCases":{"type":"number"},"firstPassCount":{"type":"number"},"averageRounds":{"type":["number","null"]},"medianRoundDurationMs":{"type":["number","null"]},"multiRoundBlockers":{"type":"number"},"hotspotFiles":{"type":"array","items":{"$ref":"#/definitions/StatusHotspotFile"}},"rubricStats":{"type":"array","items":{"$ref":"#/definitions/StatusRubricStat"}}}},"StatusRubric":{"type":"object","required":["id","namespace","version","description","roles","stages","paths","defaultEnforcement","estimatedTokens","sourcePath","hasPrecheck","preview"],"properties":{"id":{"type":"string","minLength":1},"namespace":{"type":"string","enum":["owlgate","user","repo"]},"version":{"type":"number"},"description":{"type":"string"},"roles":{"type":"array","items":{"type":"string","enum":["reviewer","oracle"]}},"stages":{"type":"array","items":{"type":"string","enum":["review","plan","decide","arbitrate"]}},"paths":{"type":"array","items":{"type":"string"}},"defaultEnforcement":{"type":"string","enum":["off","advisory","blocking"]},"estimatedTokens":{"type":"number"},"sourcePath":{"type":"string"},"hasPrecheck":{"type":"boolean"},"preview":{"type":"string"}}}}});
