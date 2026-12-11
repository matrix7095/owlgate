/**
 * Strict Orca Declarative Layout Validator
 *
 * Reference snapshot: Orca 1.4.304 (`PLUGIN_DECLARATIVE_CATALOG_VERSION = 4`).
 * Mirrors Orca's `plugin-declarative-tree.js`, `plugin-declarative-catalog.js`,
 * `plugin-declarative-limits.js`, and `plugin-declarative-*-props.js` with
 * zero-warning strictness so regressions are caught without Orca Desktop.
 */

export const ORCA_REFERENCE_VERSION = "1.4.304" as const;
export const ORCA_CATALOG_VERSION = 4 as const;

export const PLUGIN_DECLARATIVE_LIMITS = {
  maxNodes: 5000,
  maxDepth: 64,
  maxTreeBytes: 512 * 1024,
  maxTextLength: 16 * 1024,
  maxLabelLength: 1024,
  maxPropsPerNode: 32,
  maxSelectOptions: 500,
  maxCallbackIdLength: 64,
  maxRadioOptions: 50,
  maxTableColumns: 32,
  maxTableRows: 5000,
  maxTreeItems: 2000,
  maxTreeItemDepth: 16,
  maxKeyValueItems: 200,
  maxDocumentLength: 64 * 1024,
  maxBoxPx: 4096,
} as const;

export const PLUGIN_DECLARATIVE_TONES = [
  "neutral",
  "accent",
  "success",
  "warning",
  "danger",
] as const;

export const PLUGIN_DECLARATIVE_ICONS = [
  "activity",
  "bar-chart-3",
  "bell",
  "blocks",
  "book",
  "bot",
  "bug",
  "calendar",
  "cloud",
  "code",
  "database",
  "file-text",
  "flag",
  "folder",
  "gauge",
  "globe",
  "hammer",
  "layers",
  "lightbulb",
  "package",
  "plug",
  "puzzle",
  "rocket",
  "star",
  "terminal",
  "wrench",
  "zap",
  "add",
  "remove",
  "delete",
  "edit",
  "refresh",
  "search",
  "settings",
  "check",
  "close",
  "info",
  "warning",
  "error",
  "open-external",
  "copy",
  "download",
  "upload",
  "play",
  "pause",
  "stop",
  "more",
  "expand",
  "collapse",
  "next",
  "filter",
  "branch",
  "file",
  "agent",
  "link",
] as const;

export const PLUGIN_DECLARATIVE_ICON_SET: ReadonlySet<string> = new Set(PLUGIN_DECLARATIVE_ICONS);

export const PLUGIN_DECLARATIVE_INLINE_COMPONENTS: ReadonlySet<string> = new Set([
  "Text",
  "Link",
  "Code",
  "Badge",
  "RelativeTime",
]);

export const PLUGIN_DECLARATIVE_INTERACTIVE_COMPONENTS: ReadonlySet<string> = new Set([
  "Button",
  "IconButton",
  "Input",
  "Switch",
  "Select",
  "Link",
  "ListItem",
  "Textarea",
  "Checkbox",
  "RadioGroup",
  "Slider",
  "Tabs",
  "Collapsible",
  "Table",
  "Tree",
  "Markdown",
]);

export type ChildPolicy = "any" | "inline" | "text" | "none" | "items" | "tabs";

export type OrcaValidationSeverity = "refusal" | "warning";

export interface OrcaValidationIssue {
  readonly severity: OrcaValidationSeverity;
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface OrcaValidationOptions {
  /** Reject raw CSS color literals (`#rgb`, `#rrggbb`, `rgb(...)`, `hsl(...)`) in non-content props. Default: `true`. */
  readonly checkRawCssColors?: boolean;
  /** Treat degrading Orca warnings (unknown component/prop/icon, invalid prop, missing required prop) as failures. Default: `true`. */
  readonly strictWarnings?: boolean;
}

export interface OrcaValidationResult {
  readonly ok: boolean;
  readonly issues: readonly OrcaValidationIssue[];
  readonly nodes: number;
}

type PropValidator = (value: unknown) => string | null;

interface ComponentSpec {
  readonly children: ChildPolicy;
  readonly required: readonly string[];
  readonly props: Readonly<Record<string, PropValidator>>;
}

const GAP_SET = new Set(["none", "xs", "sm", "md", "lg"]);
const ALIGN_SET = new Set(["start", "center", "end", "stretch"]);
const JUSTIFY_SET = new Set(["start", "center", "end", "between"]);
const TONE_SET = new Set<string>(PLUGIN_DECLARATIVE_TONES);
const SIZE_SET = new Set(["xs", "sm", "md"]);
const IMAGE_SIZE_SET = new Set(["xs", "sm", "md", "lg", "full"]);
const VARIANT_SET = new Set(["solid", "outline", "ghost"]);
const MAX_HEIGHT_SET = new Set(["sm", "md", "lg", "none"]);
const BOX_BG_SET = new Set(["none", "muted", "card", ...PLUGIN_DECLARATIVE_TONES]);
const RADIUS_SET = new Set(["none", "sm", "md", "lg", "full"]);
const SCROLL_SET = new Set(["x", "y", "both"]);
const DIRECTION_SET = new Set(["row", "column"]);
const WEIGHT_SET = new Set(["regular", "medium", "semibold"]);
const ORIENTATION_SET = new Set(["horizontal", "vertical"]);
const INPUT_TYPE_SET = new Set(["text", "search", "password"]);
const GRID_MIN_WIDTH_SET = new Set(["xs", "sm", "md", "lg"]);
const TABLE_ALIGN_SET = new Set(["start", "center", "end"]);
const TABLE_WIDTH_SET = new Set(["auto", "xs", "sm", "md", "lg"]);
const TABLE_MIN_WIDTH_SET = new Set(["auto", "xs", "sm", "md"]);
const TABLE_HIDE_BELOW_SET = new Set(["sm", "md"]);
const TABLE_SORT_DIR_SET = new Set(["asc", "desc"]);
const TABLE_SEL_MODE_SET = new Set(["none", "single", "multiple"]);
const IMAGE_FIT_SET = new Set(["contain", "cover"]);
const SKELETON_SHAPE_SET = new Set(["text", "block", "circle"]);
const RELATIVE_TIME_FORMAT_SET = new Set(["long", "short", "duration"]);

const CALLBACK_ID_RE = /^[A-Za-z0-9_.:-]+$/;
const ICON_SYNTAX_RE = /^[a-z0-9-]{1,64}$/;
const UNKNOWN_COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9]{0,63}$/;
const LINK_HREF_RE = /^(https?:\/\/|mailto:)/i;
const BOX_PERCENT_RE = /^(100|[1-9]?[0-9])%$/;
const CODE_LANGUAGE_RE = /^[A-Za-z0-9_+#.-]{1,64}$/;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;
const EXACT_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const CSS_COLOR_FUNC_RE = /\b(?:rgba?|hsla?)\s*\([^)]*\)/i;
const CSS_DECL_HEX_RE = /(?:color|background|border|fill|stroke)\s*:\s*#[0-9a-fA-F]{3,8}\b/i;

const FRAGMENT_SYMBOL = Symbol.for("orca.declarative.fragment");
const NODE_KEYS = new Set(["type", "key", "props", "children", "$$typeof"]);
const IGNORED_JSX_PROPS = new Set(["children", "ref", "key"]);
const CONTENT_PROPS_BY_COMPONENT: Readonly<Record<string, ReadonlySet<string>>> = {
  CodeView: new Set(["code"]),
  Markdown: new Set(["content"]),
  Input: new Set(["value", "defaultValue", "placeholder"]),
  Textarea: new Set(["value", "defaultValue", "placeholder"]),
  Link: new Set(["href"]),
  Image: new Set(["src"]),
};

const NODE_OVERHEAD_BYTES = 32;
const TEXT_OVERHEAD_BYTES = 8;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const isEnum = (allowed: ReadonlySet<string>, label: string): PropValidator => (v) =>
  typeof v === "string" && allowed.has(v) ? null : `expected ${label}`;

const isBool: PropValidator = (v) => (typeof v === "boolean" ? null : "expected boolean");

const isFiniteNumber: PropValidator = (v) =>
  typeof v === "number" && Number.isFinite(v) ? null : "expected finite number";

const isIntRange = (min: number, max: number): PropValidator => (v) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
    ? null
    : `expected integer in ${min}..${max}`;

const isNumberRange = (min: number, max: number): PropValidator => (v) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max
    ? null
    : `expected finite number in ${min}..${max}`;

const isLabel: PropValidator = (v) =>
  typeof v === "string" && v.length <= PLUGIN_DECLARATIVE_LIMITS.maxLabelLength
    ? null
    : `expected string <= ${PLUGIN_DECLARATIVE_LIMITS.maxLabelLength} chars`;

const isRequiredLabel: PropValidator = (v) =>
  typeof v === "string" && v.length >= 1 && v.length <= PLUGIN_DECLARATIVE_LIMITS.maxLabelLength
    ? null
    : `expected non-empty string <= ${PLUGIN_DECLARATIVE_LIMITS.maxLabelLength} chars`;

const isText: PropValidator = (v) =>
  typeof v === "string" && v.length <= PLUGIN_DECLARATIVE_LIMITS.maxTextLength
    ? null
    : `expected string <= ${PLUGIN_DECLARATIVE_LIMITS.maxTextLength} chars`;

const isDocumentText: PropValidator = (v) =>
  typeof v === "string" && v.length <= PLUGIN_DECLARATIVE_LIMITS.maxDocumentLength
    ? null
    : `expected string <= ${PLUGIN_DECLARATIVE_LIMITS.maxDocumentLength} chars`;

const isItemKey: PropValidator = isRequiredLabel;

const isColumnKey: PropValidator = (v) =>
  typeof v === "string" && v.length >= 1 && v.length <= 64
    ? null
    : "expected string of length 1..64";

const isCallback: PropValidator = (v) => {
  if (typeof v === "function") return null;
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    const id = v["$callback"];
    if (
      keys.length === 1 &&
      typeof id === "string" &&
      id.length >= 1 &&
      id.length <= PLUGIN_DECLARATIVE_LIMITS.maxCallbackIdLength &&
      CALLBACK_ID_RE.test(id)
    ) {
      return null;
    }
  }
  return "expected callback function or { $callback }";
};

const isEditAck: PropValidator = (v) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER
    ? null
    : "expected non-negative safe integer";

const isIconSyntax: PropValidator = (v) =>
  typeof v === "string" && ICON_SYNTAX_RE.test(v) ? null : "expected lowercase icon name";

const isBoxLength: PropValidator = (v) => {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= PLUGIN_DECLARATIVE_LIMITS.maxBoxPx) {
    return null;
  }
  if (typeof v === "string" && BOX_PERCENT_RE.test(v)) return null;
  return `expected number 0..${PLUGIN_DECLARATIVE_LIMITS.maxBoxPx} or whole percentage`;
};

const isBoxBorder: PropValidator = (v) =>
  typeof v === "boolean" || (typeof v === "string" && TONE_SET.has(v))
    ? null
    : "expected boolean or Tone";

const isLinkHref: PropValidator = (v) =>
  typeof v === "string" && v.length <= 2048 && LINK_HREF_RE.test(v)
    ? null
    : "expected http(s):// or mailto: URL <= 2048 chars";

const isImagePath: PropValidator = (v) => {
  if (typeof v !== "string" || v.length === 0 || v.length > 512) return "expected relative image path <= 512 chars";
  const ok =
    IMAGE_EXT_RE.test(v) &&
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v) &&
    !/[\\\0?#]/.test(v) &&
    v.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
  return ok ? null : "expected relative .png|.jpg|.jpeg|.webp path inside plugin";
};

function checkStrictKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return `unexpected key "${key}"`;
  }
  return null;
}

const SELECT_OPT_KEYS = new Set(["value", "label", "disabled"]);
const isSelectOptions: PropValidator = (v) => {
  if (!Array.isArray(v) || v.length > PLUGIN_DECLARATIVE_LIMITS.maxSelectOptions) {
    return `expected array <= ${PLUGIN_DECLARATIVE_LIMITS.maxSelectOptions} options`;
  }
  for (let i = 0; i < v.length; i += 1) {
    const opt = v[i];
    if (!isPlainObject(opt)) return `options[${i}] must be an object`;
    const extra = checkStrictKeys(opt, SELECT_OPT_KEYS);
    if (extra) return `options[${i}]: ${extra}`;
    if (isRequiredLabel(opt["value"])) return `options[${i}].value invalid`;
    if (isRequiredLabel(opt["label"])) return `options[${i}].label invalid`;
    if (opt["disabled"] !== undefined && isBool(opt["disabled"])) return `options[${i}].disabled invalid`;
  }
  return null;
};

const RADIO_OPT_KEYS = new Set(["value", "label", "description", "disabled"]);
const isRadioOptions: PropValidator = (v) => {
  if (!Array.isArray(v) || v.length > PLUGIN_DECLARATIVE_LIMITS.maxRadioOptions) {
    return `expected array <= ${PLUGIN_DECLARATIVE_LIMITS.maxRadioOptions} options`;
  }
  for (let i = 0; i < v.length; i += 1) {
    const opt = v[i];
    if (!isPlainObject(opt)) return `options[${i}] must be an object`;
    const extra = checkStrictKeys(opt, RADIO_OPT_KEYS);
    if (extra) return `options[${i}]: ${extra}`;
    if (isRequiredLabel(opt["value"])) return `options[${i}].value invalid`;
    if (isRequiredLabel(opt["label"])) return `options[${i}].label invalid`;
    if (opt["description"] !== undefined && isLabel(opt["description"])) return `options[${i}].description invalid`;
    if (opt["disabled"] !== undefined && isBool(opt["disabled"])) return `options[${i}].disabled invalid`;
  }
  return null;
};

const KV_ITEM_KEYS = new Set(["label", "value", "tone", "code"]);
const isKeyValueItems: PropValidator = (v) => {
  if (!Array.isArray(v) || v.length > PLUGIN_DECLARATIVE_LIMITS.maxKeyValueItems) {
    return `expected array <= ${PLUGIN_DECLARATIVE_LIMITS.maxKeyValueItems} items`;
  }
  for (let i = 0; i < v.length; i += 1) {
    const item = v[i];
    if (!isPlainObject(item)) return `items[${i}] must be an object`;
    const extra = checkStrictKeys(item, KV_ITEM_KEYS);
    if (extra) return `items[${i}]: ${extra}`;
    if (isRequiredLabel(item["label"])) return `items[${i}].label invalid`;
    const val = item["value"];
    const valOk =
      val === null ||
      typeof val === "boolean" ||
      (typeof val === "number" && Number.isFinite(val)) ||
      (typeof val === "string" && val.length <= PLUGIN_DECLARATIVE_LIMITS.maxLabelLength);
    if (!valOk) return `items[${i}].value invalid`;
    if (item["tone"] !== undefined && !(typeof item["tone"] === "string" && TONE_SET.has(item["tone"]))) {
      return `items[${i}].tone invalid`;
    }
    if (item["code"] !== undefined && isBool(item["code"])) return `items[${i}].code invalid`;
  }
  return null;
};

const REL_CELL_KEYS = new Set(["type", "at", "format"]);
function isTableCell(v: unknown): boolean {
  if (v === null || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "string") return v.length <= PLUGIN_DECLARATIVE_LIMITS.maxLabelLength;
  if (isPlainObject(v)) {
    if (checkStrictKeys(v, REL_CELL_KEYS)) return false;
    if (v["type"] !== "relative") return false;
    if (isFiniteNumber(v["at"])) return false;
    if (v["format"] !== undefined && !(typeof v["format"] === "string" && RELATIVE_TIME_FORMAT_SET.has(v["format"]))) {
      return false;
    }
    return true;
  }
  return false;
}

const TABLE_COL_KEYS = new Set(["key", "label", "align", "width", "minWidth", "hideBelow", "sortable"]);
const isTableColumns: PropValidator = (v) => {
  if (!Array.isArray(v) || v.length < 1 || v.length > PLUGIN_DECLARATIVE_LIMITS.maxTableColumns) {
    return `expected 1..${PLUGIN_DECLARATIVE_LIMITS.maxTableColumns} columns`;
  }
  const seen = new Set<string>();
  for (let i = 0; i < v.length; i += 1) {
    const col = v[i];
    if (!isPlainObject(col)) return `columns[${i}] must be an object`;
    const extra = checkStrictKeys(col, TABLE_COL_KEYS);
    if (extra) return `columns[${i}]: ${extra}`;
    if (isColumnKey(col["key"])) return `columns[${i}].key invalid`;
    const colKey = col["key"] as string;
    if (seen.has(colKey)) return `duplicate column key "${colKey}"`;
    seen.add(colKey);
    if (isRequiredLabel(col["label"])) return `columns[${i}].label invalid`;
    if (col["align"] !== undefined && !(typeof col["align"] === "string" && TABLE_ALIGN_SET.has(col["align"]))) return `columns[${i}].align invalid`;
    if (col["width"] !== undefined && !(typeof col["width"] === "string" && TABLE_WIDTH_SET.has(col["width"]))) return `columns[${i}].width invalid`;
    if (col["minWidth"] !== undefined && !(typeof col["minWidth"] === "string" && TABLE_MIN_WIDTH_SET.has(col["minWidth"]))) return `columns[${i}].minWidth invalid`;
    if (col["hideBelow"] !== undefined && !(typeof col["hideBelow"] === "string" && TABLE_HIDE_BELOW_SET.has(col["hideBelow"]))) return `columns[${i}].hideBelow invalid`;
    if (col["sortable"] !== undefined && isBool(col["sortable"])) return `columns[${i}].sortable invalid`;
  }
  return null;
};

const TABLE_ROW_KEYS = new Set(["key", "cells", "disabled"]);
const isTableRows: PropValidator = (v) => {
  if (!Array.isArray(v) || v.length > PLUGIN_DECLARATIVE_LIMITS.maxTableRows) {
    return `expected <= ${PLUGIN_DECLARATIVE_LIMITS.maxTableRows} rows`;
  }
  const seen = new Set<string>();
  for (let i = 0; i < v.length; i += 1) {
    const row = v[i];
    if (!isPlainObject(row)) return `rows[${i}] must be an object`;
    const extra = checkStrictKeys(row, TABLE_ROW_KEYS);
    if (extra) return `rows[${i}]: ${extra}`;
    if (isItemKey(row["key"])) return `rows[${i}].key invalid`;
    const rowKey = row["key"] as string;
    if (seen.has(rowKey)) return `duplicate row key "${rowKey}"`;
    seen.add(rowKey);
    const cells = row["cells"];
    if (!isPlainObject(cells)) return `rows[${i}].cells must be an object`;
    const cellKeys = Object.keys(cells);
    if (cellKeys.length > PLUGIN_DECLARATIVE_LIMITS.maxTableColumns) return `rows[${i}].cells exceeds max columns`;
    for (const ck of cellKeys) {
      if (isColumnKey(ck)) return `rows[${i}].cells key "${ck}" invalid`;
      if (!isTableCell(cells[ck])) return `rows[${i}].cells["${ck}"] invalid`;
    }
    if (row["disabled"] !== undefined && isBool(row["disabled"])) return `rows[${i}].disabled invalid`;
  }
  return null;
};

const TABLE_SORT_KEYS = new Set(["column", "direction"]);
const isTableSort: PropValidator = (v) => {
  if (!isPlainObject(v)) return "expected sort object";
  const extra = checkStrictKeys(v, TABLE_SORT_KEYS);
  if (extra) return extra;
  if (isColumnKey(v["column"])) return "sort.column invalid";
  if (!(typeof v["direction"] === "string" && TABLE_SORT_DIR_SET.has(v["direction"]))) return "sort.direction invalid";
  return null;
};

const isItemKeyArray = (max: number): PropValidator => (v) => {
  if (!Array.isArray(v) || v.length > max) return `expected array <= ${max} keys`;
  for (let i = 0; i < v.length; i += 1) {
    if (isItemKey(v[i])) return `item[${i}] key invalid`;
  }
  return null;
};

const TREE_ITEM_KEYS = new Set(["key", "label", "description", "icon", "disabled", "hasChildren", "children"]);
const isTreeItems: PropValidator = (v) => {
  if (!Array.isArray(v)) return "expected array of tree items";
  const seen = new Set<string>();
  const pending: Array<{ raw: unknown[]; depth: number }> = [{ raw: v, depth: 1 }];
  let count = 0;
  for (let level = pending.pop(); level; level = pending.pop()) {
    if (level.depth > PLUGIN_DECLARATIVE_LIMITS.maxTreeItemDepth) {
      return `items nest deeper than ${PLUGIN_DECLARATIVE_LIMITS.maxTreeItemDepth}`;
    }
    for (const entry of level.raw) {
      count += 1;
      if (count > PLUGIN_DECLARATIVE_LIMITS.maxTreeItems) {
        return `more than ${PLUGIN_DECLARATIVE_LIMITS.maxTreeItems} items`;
      }
      if (!isPlainObject(entry)) return "each tree item must be an object";
      const extra = checkStrictKeys(entry, TREE_ITEM_KEYS);
      if (extra) return extra;
      if (isItemKey(entry["key"])) return "tree item key invalid";
      const key = entry["key"] as string;
      if (seen.has(key)) return `duplicate item key "${key.slice(0, 64)}"`;
      seen.add(key);
      if (isRequiredLabel(entry["label"])) return "tree item label invalid";
      if (entry["description"] !== undefined && isLabel(entry["description"])) return "tree item description invalid";
      if (entry["icon"] !== undefined) {
        if (isIconSyntax(entry["icon"])) return "tree item icon syntax invalid";
        if (!PLUGIN_DECLARATIVE_ICON_SET.has(entry["icon"] as string)) {
          return `unknown tree item icon "${String(entry["icon"])}"`;
        }
      }
      if (entry["disabled"] !== undefined && isBool(entry["disabled"])) return "tree item disabled invalid";
      if (entry["hasChildren"] !== undefined && isBool(entry["hasChildren"])) return "tree item hasChildren invalid";
      if (entry["children"] !== undefined) {
        if (!Array.isArray(entry["children"])) return "tree item children must be an array";
        pending.push({ raw: entry["children"], depth: level.depth + 1 });
      }
    }
  }
  return null;
};

const gap = isEnum(GAP_SET, "Gap");
const align = isEnum(ALIGN_SET, "Align");
const justify = isEnum(JUSTIFY_SET, "Justify");
const tone = isEnum(TONE_SET, "Tone");
const size = isEnum(SIZE_SET, "Size");
const variant = isEnum(VARIANT_SET, "Variant");
const maxHeight = isEnum(MAX_HEIGHT_SET, "MaxHeight");

const CATALOG: Readonly<Record<string, ComponentSpec>> = {
  // Catalog 1 (19 components)
  Stack: { children: "any", required: [], props: { gap, align } },
  Row: { children: "any", required: [], props: { gap, align, justify, wrap: isBool } },
  Text: {
    children: "inline",
    required: [],
    props: { tone, muted: isBool, size, weight: isEnum(WEIGHT_SET, "weight"), truncate: isBool },
  },
  Heading: {
    children: "inline",
    required: [],
    props: { level: (v) => (v === 1 || v === 2 || v === 3 ? null : "expected 1 | 2 | 3") },
  },
  Button: {
    children: "text",
    required: [],
    props: { variant, tone, size, icon: isIconSyntax, tooltip: isLabel, disabled: isBool, onPress: isCallback },
  },
  IconButton: {
    children: "none",
    required: ["icon", "label"],
    props: { icon: isIconSyntax, label: isRequiredLabel, tooltip: isLabel, variant, tone, size, disabled: isBool, onPress: isCallback },
  },
  Badge: { children: "text", required: [], props: { tone } },
  Card: { children: "any", required: [], props: { title: isLabel, description: isLabel } },
  List: { children: "items", required: [], props: { label: isLabel } },
  ListItem: {
    children: "any",
    required: [],
    props: { title: isLabel, description: isLabel, icon: isIconSyntax, current: isBool, disabled: isBool, onPress: isCallback },
  },
  Input: {
    children: "none",
    required: ["label"],
    props: {
      label: isRequiredLabel,
      labelHidden: isBool,
      value: isText,
      defaultValue: isText,
      placeholder: isLabel,
      type: isEnum(INPUT_TYPE_SET, "InputType"),
      maxLength: isIntRange(1, PLUGIN_DECLARATIVE_LIMITS.maxTextLength),
      invalid: isBool,
      disabled: isBool,
      onChange: isCallback,
      onSubmit: isCallback,
      $edit: isEditAck,
    },
  },
  Switch: {
    children: "none",
    required: ["label"],
    props: { label: isRequiredLabel, checked: isBool, defaultChecked: isBool, disabled: isBool, onChange: isCallback, $edit: isEditAck },
  },
  Select: {
    children: "none",
    required: ["label", "options"],
    props: {
      label: isRequiredLabel,
      labelHidden: isBool,
      value: isLabel,
      defaultValue: isLabel,
      placeholder: isLabel,
      options: isSelectOptions,
      disabled: isBool,
      onChange: isCallback,
      $edit: isEditAck,
    },
  },
  Separator: { children: "none", required: [], props: { orientation: isEnum(ORIENTATION_SET, "orientation") } },
  Progress: {
    children: "none",
    required: ["label"],
    props: { label: isRequiredLabel, labelHidden: isBool, value: isNumberRange(0, 100) },
  },
  Spinner: { children: "none", required: ["label"], props: { label: isRequiredLabel, labelHidden: isBool } },
  EmptyState: { children: "any", required: ["title"], props: { title: isRequiredLabel, description: isLabel, icon: isIconSyntax } },
  Link: { children: "text", required: [], props: { href: isLinkHref, onPress: isCallback } },
  Code: { children: "text", required: [], props: { block: isBool } },

  // Catalog 2 Form (5 components)
  Textarea: {
    children: "none",
    required: ["label"],
    props: {
      label: isRequiredLabel,
      labelHidden: isBool,
      value: isText,
      defaultValue: isText,
      placeholder: isLabel,
      rows: isIntRange(2, 20),
      maxLength: isIntRange(1, PLUGIN_DECLARATIVE_LIMITS.maxTextLength),
      invalid: isBool,
      disabled: isBool,
      onChange: isCallback,
      onSubmit: isCallback,
      $edit: isEditAck,
    },
  },
  Checkbox: {
    children: "none",
    required: ["label"],
    props: {
      label: isRequiredLabel,
      description: isLabel,
      checked: isBool,
      defaultChecked: isBool,
      disabled: isBool,
      onChange: isCallback,
      $edit: isEditAck,
    },
  },
  RadioGroup: {
    children: "none",
    required: ["label", "options"],
    props: {
      label: isRequiredLabel,
      labelHidden: isBool,
      value: isLabel,
      defaultValue: isLabel,
      options: isRadioOptions,
      orientation: isEnum(ORIENTATION_SET, "orientation"),
      disabled: isBool,
      onChange: isCallback,
      $edit: isEditAck,
    },
  },
  Slider: {
    children: "none",
    required: ["label"],
    props: {
      label: isRequiredLabel,
      labelHidden: isBool,
      value: isFiniteNumber,
      defaultValue: isFiniteNumber,
      min: isFiniteNumber,
      max: isFiniteNumber,
      step: (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? null : "expected finite number > 0"),
      showValue: isBool,
      disabled: isBool,
      onChange: isCallback,
      $edit: isEditAck,
    },
  },
  Field: {
    children: "any",
    required: ["label"],
    props: { label: isRequiredLabel, description: isLabel, error: isLabel, required: isBool },
  },

  // Catalog 2 Layout (5 components)
  Tabs: {
    children: "tabs",
    required: ["label"],
    props: { label: isRequiredLabel, value: isLabel, defaultValue: isLabel, onChange: isCallback, $edit: isEditAck },
  },
  Tab: {
    children: "any",
    required: ["value", "label"],
    props: { value: isRequiredLabel, label: isRequiredLabel, icon: isIconSyntax, disabled: isBool },
  },
  Collapsible: {
    children: "any",
    required: ["title"],
    props: {
      title: isRequiredLabel,
      description: isLabel,
      open: isBool,
      defaultOpen: isBool,
      disabled: isBool,
      onChange: isCallback,
      $edit: isEditAck,
    },
  },
  Toolbar: { children: "any", required: ["label"], props: { label: isRequiredLabel, gap } },
  Grid: {
    children: "any",
    required: [],
    props: { columns: isIntRange(1, 6), minItemWidth: isEnum(GRID_MIN_WIDTH_SET, "minItemWidth"), gap },
  },

  // Catalog 2 Data (2 components)
  Table: {
    children: "none",
    required: ["label", "columns", "rows"],
    props: {
      label: isRequiredLabel,
      columns: isTableColumns,
      rows: isTableRows,
      sort: isTableSort,
      selectionMode: isEnum(TABLE_SEL_MODE_SET, "selectionMode"),
      selected: isItemKeyArray(PLUGIN_DECLARATIVE_LIMITS.maxTableRows),
      defaultSelected: isItemKeyArray(PLUGIN_DECLARATIVE_LIMITS.maxTableRows),
      hasMore: isBool,
      loading: isBool,
      emptyText: isLabel,
      maxHeight,
      onSortChange: isCallback,
      onSelectionChange: isCallback,
      onRowAction: isCallback,
      onLoadMore: isCallback,
      $edit: isEditAck,
    },
  },
  Tree: {
    children: "none",
    required: ["label", "items"],
    props: {
      label: isRequiredLabel,
      items: isTreeItems,
      selected: isLabel,
      defaultSelected: isLabel,
      expanded: isItemKeyArray(PLUGIN_DECLARATIVE_LIMITS.maxTreeItems),
      defaultExpanded: isItemKeyArray(PLUGIN_DECLARATIVE_LIMITS.maxTreeItems),
      maxHeight,
      onSelect: isCallback,
      onToggle: isCallback,
      onAction: isCallback,
      $edit: isEditAck,
    },
  },

  // Catalog 2 Content (6 components)
  Markdown: { children: "none", required: ["content"], props: { content: isDocumentText } },
  CodeView: {
    children: "none",
    required: ["code"],
    props: {
      code: isDocumentText,
      language: (v) => (typeof v === "string" && CODE_LANGUAGE_RE.test(v) ? null : "expected language id"),
      label: isLabel,
      lineNumbers: isBool,
      wrap: isBool,
      maxHeight,
    },
  },
  Image: {
    children: "none",
    required: ["src", "alt"],
    props: {
      src: isImagePath,
      alt: isLabel,
      size: isEnum(IMAGE_SIZE_SET, "ImageSize"),
      fit: isEnum(IMAGE_FIT_SET, "ImageFit"),
      rounded: isBool,
    },
  },
  KeyValue: { children: "none", required: ["items"], props: { label: isLabel, items: isKeyValueItems } },
  Callout: { children: "any", required: [], props: { tone, title: isLabel, icon: isIconSyntax } },
  Skeleton: {
    children: "none",
    required: [],
    props: { shape: isEnum(SKELETON_SHAPE_SET, "SkeletonShape"), lines: isIntRange(1, 10), label: isLabel },
  },

  // Catalog 3 (1 component)
  RelativeTime: {
    children: "none",
    required: ["at"],
    props: { at: isFiniteNumber, format: isEnum(RELATIVE_TIME_FORMAT_SET, "RelativeTimeFormat"), tone, muted: isBool },
  },

  // Catalog 4 (1 component)
  Box: {
    children: "any",
    required: [],
    props: {
      direction: isEnum(DIRECTION_SET, "direction"),
      gap,
      padding: gap,
      paddingX: gap,
      paddingY: gap,
      margin: gap,
      align,
      justify,
      wrap: isBool,
      grow: isBool,
      shrink: isBool,
      width: isBoxLength,
      height: isBoxLength,
      minWidth: isBoxLength,
      minHeight: isBoxLength,
      maxWidth: isBoxLength,
      maxHeight: isBoxLength,
      columns: isIntRange(1, 6),
      scroll: isEnum(SCROLL_SET, "scroll"),
      border: isBoxBorder,
      radius: isEnum(RADIUS_SET, "radius"),
      background: isEnum(BOX_BG_SET, "background"),
    },
  },
};

export const PLUGIN_DECLARATIVE_COMPONENT_NAMES: readonly string[] = Object.keys(CATALOG);

function containsNonFiniteNumber(value: unknown, depth = 0): boolean {
  if (depth > 40) return false;
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some((item) => containsNonFiniteNumber(item, depth + 1));
  if (isPlainObject(value)) {
    for (const v of Object.values(value)) {
      if (containsNonFiniteNumber(v, depth + 1)) return true;
    }
  }
  return false;
}

function hasRawCssColorLiteral(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  return EXACT_HEX_COLOR_RE.test(trimmed) || CSS_COLOR_FUNC_RE.test(trimmed) || CSS_DECL_HEX_RE.test(trimmed);
}

function formatNodeSegment(type: string, props: Record<string, unknown>, key?: string): string {
  for (const attr of ["title", "label", "value"]) {
    const v = props[attr];
    if (typeof v === "string" && v.length > 0) {
      const clipped = v.length > 32 ? `${v.slice(0, 29)}...` : v;
      return `${type}[${attr}=${JSON.stringify(clipped)}]`;
    }
  }
  if (key !== undefined && key.length > 0) {
    return `${type}[key=${JSON.stringify(key.slice(0, 32))}]`;
  }
  return type;
}

function approximatePropBytes(props: Record<string, unknown>): number {
  try {
    return JSON.stringify(props, (_k, v) => (typeof v === "function" ? { $callback: "cb" } : v)).length;
  } catch {
    return 0;
  }
}

function flattenChildren(raw: unknown, out: unknown[], fnDepth = 0): void {
  if (raw === null || raw === undefined || typeof raw === "boolean") return;
  if (Array.isArray(raw)) {
    for (const item of raw) flattenChildren(item, out, fnDepth);
    return;
  }
  if (isPlainObject(raw) && "type" in raw) {
    const t = raw["type"];
    if (t === FRAGMENT_SYMBOL) {
      const p = isPlainObject(raw["props"]) ? raw["props"] : {};
      flattenChildren(raw["children"] ?? p["children"], out, fnDepth);
      return;
    }
    if (typeof t === "function") {
      if (fnDepth > 256) {
        out.push(raw);
        return;
      }
      const p = isPlainObject(raw["props"]) ? raw["props"] : {};
      flattenChildren((t as (props: Record<string, unknown>) => unknown)(p), out, fnDepth + 1);
      return;
    }
  }
  out.push(raw);
}

/**
 * Validates a JSX VNode tree or wire declarative tree against Orca 1.4.304 catalog v4.
 */
export function validateOrcaDeclarativeTree(
  tree: unknown,
  options: OrcaValidationOptions = {},
): OrcaValidationResult {
  const checkRawCssColors = options.checkRawCssColors ?? true;
  const strictWarnings = options.strictWarnings ?? true;
  const issues: OrcaValidationIssue[] = [];

  const push = (severity: OrcaValidationSeverity, code: string, path: string, message: string): void => {
    issues.push({ severity, code, path, message });
  };

  if (tree === null) {
    return { ok: true, issues: [], nodes: 0 };
  }

  // Resolve top-level functional component(s) before root shape validation.
  let root: unknown = tree;
  let resolveSteps = 0;
  while (isPlainObject(root) && "type" in root && typeof root["type"] === "function") {
    if (++resolveSteps > 256) {
      push("refusal", "max-depth", "Root", "functional component nesting exceeded 256");
      return { ok: false, issues, nodes: 0 };
    }
    const p = isPlainObject(root["props"]) ? root["props"] : {};
    root = (root["type"] as (props: Record<string, unknown>) => unknown)(p);
  }

  if (root === null) {
    return { ok: true, issues: [], nodes: 0 };
  }
  if (typeof root === "string" || typeof root === "number") {
    push("refusal", "root-text", "Root", "the root does not accept text");
    return { ok: false, issues, nodes: 0 };
  }
  if (!isPlainObject(root) || !("type" in root)) {
    push("refusal", "root-invalid", "Root", "expected a node or null at root");
    return { ok: false, issues, nodes: 0 };
  }

  let nodes = 0;
  let texts = 0;
  let bytes = 0;

  interface Frame {
    readonly raw: unknown;
    readonly depth: number;
    readonly parentType: string | null;
    readonly policy: ChildPolicy;
    readonly inPressable: boolean;
    readonly siblingKeys: Set<string>;
    readonly parentPath: string;
  }

  const stack: Frame[] = [
    {
      raw: root,
      depth: 1,
      parentType: null,
      policy: "any",
      inPressable: false,
      siblingKeys: new Set<string>(),
      parentPath: "",
    },
  ];

  while (stack.length > 0) {
    const frame = stack.pop()!;
    const { raw, depth, parentType, policy, inPressable, siblingKeys, parentPath } = frame;
    const pathHere = parentPath || "Root";

    if (typeof raw === "string" || typeof raw === "number") {
      if (policy === "none" || policy === "items" || policy === "tabs" || parentType === null) {
        push("refusal", "disallowed-text", pathHere, `${parentType ?? "the root"} does not accept text`);
        continue;
      }
      if (typeof raw === "number" && !Number.isFinite(raw)) {
        push("refusal", "non-finite-number", pathHere, "numbers must be finite");
        continue;
      }
      const str = String(raw);
      if (str.length > PLUGIN_DECLARATIVE_LIMITS.maxTextLength) {
        push("refusal", "text-too-long", pathHere, "text is too long");
      }
      texts += 1;
      if (nodes + texts > PLUGIN_DECLARATIVE_LIMITS.maxNodes) {
        push("refusal", "max-nodes", pathHere, `more than ${PLUGIN_DECLARATIVE_LIMITS.maxNodes} nodes`);
        break;
      }
      bytes += TEXT_OVERHEAD_BYTES + str.length;
      if (bytes > PLUGIN_DECLARATIVE_LIMITS.maxTreeBytes) {
        push("refusal", "max-tree-bytes", pathHere, `tree exceeds ${PLUGIN_DECLARATIVE_LIMITS.maxTreeBytes} bytes`);
        break;
      }
      continue;
    }

    if (!isPlainObject(raw)) {
      push("refusal", "invalid-node", pathHere, "expected a node, string or number");
      continue;
    }

    for (const field of Object.keys(raw)) {
      if (!NODE_KEYS.has(field)) {
        push("refusal", "unknown-node-field", pathHere, `unknown node field ${field.slice(0, 64)}`);
      }
    }

    const typeVal = raw["type"];
    const known = typeof typeVal === "string" && Object.hasOwn(CATALOG, typeVal);
    if (!known && (typeof typeVal !== "string" || !UNKNOWN_COMPONENT_NAME_RE.test(typeVal))) {
      push("refusal", "invalid-component-name", pathHere, `invalid component name ${JSON.stringify(String(typeVal)).slice(0, 80)}`);
      continue;
    }
    const typeName = typeVal as string;

    const rawPropsCandidate = raw["props"];
    if (rawPropsCandidate !== undefined && !isPlainObject(rawPropsCandidate)) {
      push("refusal", "invalid-props-object", pathHere, "props must be an object");
      continue;
    }
    const rawProps: Record<string, unknown> = rawPropsCandidate ?? {};

    const rawKey = raw["key"] !== undefined ? raw["key"] : rawProps["key"];
    let keyStr: string | undefined;
    if (rawKey !== undefined && rawKey !== null) {
      if (typeof rawKey !== "string" || rawKey.length > PLUGIN_DECLARATIVE_LIMITS.maxLabelLength) {
        push("refusal", "invalid-key", pathHere, "key must be a short string");
      } else {
        keyStr = rawKey;
        if (siblingKeys.has(rawKey)) {
          push("refusal", "duplicate-key", pathHere, `duplicate key ${JSON.stringify(rawKey.slice(0, 64))} among siblings`);
        } else {
          siblingKeys.add(rawKey);
        }
      }
    }

    const seg = formatNodeSegment(typeName, rawProps, keyStr);
    const nodePath = parentPath ? `${parentPath} > ${seg}` : seg;

    // Parent child-policy checks
    if (policy === "text") {
      push("refusal", "child-policy-text", nodePath, `${parentType} accepts only text`);
    } else if (policy === "none") {
      push("refusal", "child-policy-none", nodePath, `${parentType} does not accept children`);
    } else if (policy === "inline" && known && !PLUGIN_DECLARATIVE_INLINE_COMPONENTS.has(typeName)) {
      push(
        "refusal",
        "child-policy-inline",
        nodePath,
        `${parentType} accepts only text, Text, Link, Code, Badge and RelativeTime`,
      );
    }

    if (policy === "items" && typeName !== "ListItem") {
      push("refusal", "child-policy-items", nodePath, "List holds only ListItem");
    }
    if (policy === "tabs" && typeName !== "Tab") {
      push("refusal", "child-policy-tabs", nodePath, "Tabs holds only Tab");
    }
    if (typeName === "ListItem" && policy !== "items") {
      push("refusal", "slot-parent", nodePath, "ListItem must be a direct child of List");
    }
    if (typeName === "Tab" && policy !== "tabs") {
      push("refusal", "slot-parent", nodePath, "Tab must be a direct child of Tabs");
    }

    if (inPressable && PLUGIN_DECLARATIVE_INTERACTIVE_COMPONENTS.has(typeName)) {
      push("refusal", "nested-interactive", nodePath, `a ListItem with onPress cannot contain a ${typeName}`);
    }

    nodes += 1;
    if (nodes + texts > PLUGIN_DECLARATIVE_LIMITS.maxNodes) {
      push("refusal", "max-nodes", nodePath, `more than ${PLUGIN_DECLARATIVE_LIMITS.maxNodes} nodes`);
      break;
    }
    if (depth > PLUGIN_DECLARATIVE_LIMITS.maxDepth) {
      push("refusal", "max-depth", nodePath, `deeper than ${PLUGIN_DECLARATIVE_LIMITS.maxDepth}`);
      continue;
    }

    if (!known) {
      push("warning", "unknown-component", nodePath, `unknown component ${typeName}; showing a placeholder`);
      bytes += NODE_OVERHEAD_BYTES + typeName.length;
      continue;
    }

    const spec = CATALOG[typeName]!;
    const userProps: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawProps)) {
      if (IGNORED_JSX_PROPS.has(k) || v === undefined) continue;
      userProps[k] = v;
    }

    if (Object.keys(userProps).length > PLUGIN_DECLARATIVE_LIMITS.maxPropsPerNode) {
      push("refusal", "too-many-props", nodePath, "props must be an object with few fields");
    }

    const contentProps = CONTENT_PROPS_BY_COMPONENT[typeName];
    for (const [propName, propVal] of Object.entries(userProps)) {
      if (containsNonFiniteNumber(propVal)) {
        push("refusal", "non-finite-prop", nodePath, `${typeName}: prop "${propName}" contains non-finite number`);
        continue;
      }

      if (checkRawCssColors && typeof propVal === "string" && !contentProps?.has(propName)) {
        if (hasRawCssColorLiteral(propVal)) {
          push(
            "warning",
            "raw-css-color",
            nodePath,
            `${typeName}: raw CSS color literal in prop "${propName}" (${JSON.stringify(propVal.slice(0, 48))}); use semantic Tone tokens`,
          );
        }
      }

      const validator = spec.props[propName];
      if (!validator) {
        push("warning", "unknown-prop", nodePath, `${typeName}: ignored unknown prop "${propName.slice(0, 64)}"`);
        continue;
      }
      const err = validator(propVal);
      if (err !== null) {
        push("warning", "invalid-prop", nodePath, `${typeName}: ignored invalid ${propName} (${err})`);
        continue;
      }
      if (propName === "icon" && typeof propVal === "string" && !PLUGIN_DECLARATIVE_ICON_SET.has(propVal)) {
        push("warning", "unknown-icon", nodePath, `${typeName}: unknown icon "${propVal}"; showing a fallback glyph`);
      }
    }

    for (const reqProp of spec.required) {
      if (!Object.hasOwn(userProps, reqProp)) {
        push("warning", "missing-required-prop", nodePath, `${typeName}: missing required ${reqProp}; showing a placeholder`);
      }
    }

    bytes += NODE_OVERHEAD_BYTES + approximatePropBytes(userProps);
    if (bytes > PLUGIN_DECLARATIVE_LIMITS.maxTreeBytes) {
      push("refusal", "max-tree-bytes", nodePath, `tree exceeds ${PLUGIN_DECLARATIVE_LIMITS.maxTreeBytes} bytes`);
      break;
    }

    // Extract children (wire node `raw.children` takes precedence, else JSX `rawProps.children`)
    const hasWireChildren = raw["children"] !== undefined;
    if (hasWireChildren && !Array.isArray(raw["children"])) {
      push("refusal", "invalid-children", nodePath, "children must be an array");
      continue;
    }

    const flattened: unknown[] = [];
    flattenChildren(hasWireChildren ? raw["children"] : rawProps["children"], flattened);
    if (flattened.length > PLUGIN_DECLARATIVE_LIMITS.maxNodes) {
      push("refusal", "too-many-children", nodePath, `more than ${PLUGIN_DECLARATIVE_LIMITS.maxNodes} children`);
      continue;
    }

    const childKeys = new Set<string>();
    const childInPressable = inPressable || (typeName === "ListItem" && userProps["onPress"] !== undefined);
    for (let i = flattened.length - 1; i >= 0; i -= 1) {
      stack.push({
        raw: flattened[i],
        depth: depth + 1,
        parentType: typeName,
        policy: spec.children,
        inPressable: childInPressable,
        siblingKeys: childKeys,
        parentPath: nodePath,
      });
    }
  }

  const failing = strictWarnings ? issues : issues.filter((i) => i.severity === "refusal");
  return { ok: failing.length === 0, issues, nodes };
}

/**
 * Throws a detailed error if `tree` violates any Orca 1.4.304 declarative layout rule.
 */
export function assertValidOrcaTree(
  tree: unknown,
  context?: string,
  options?: OrcaValidationOptions,
): void {
  const result = validateOrcaDeclarativeTree(tree, options);
  if (result.ok) return;
  const prefix = context ? `[${context}] ` : "";
  const lines = result.issues.map((i) => `  - [${i.severity}:${i.code}] ${i.path}: ${i.message}`);
  throw new Error(
    `${prefix}Orca ${ORCA_REFERENCE_VERSION} declarative layout validation failed (${result.issues.length} issue${result.issues.length === 1 ? "" : "s"}):\n${lines.join("\n")}`,
  );
}

export type DesignSystemIssueCode =
  | "contrast-muted-solid-neutral"
  | "contrast-muted-neutral-badge"
  | "semantic-status-tone"
  | "semantic-danger-budget"
  | "locale-en-cjk-leak"
  | "text-interpolation-leak"
  | "header-duplicate-label";

export interface DesignSystemIssue {
  readonly code: DesignSystemIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface DesignSystemAuditOptions {
  readonly locale?: "zh-CN" | "en";
  readonly maxDangerElements?: number;
}

export interface DesignSystemAuditResult {
  readonly ok: boolean;
  readonly issues: readonly DesignSystemIssue[];
}

const CJK_RE = /[\u4e00-\u9fff]/;
const UNRESOLVED_INTERP_RE = /\{[A-Za-z_][A-Za-z0-9_]*\}/;
const RAW_I18N_KEY_RE = /\b(?:timeline|settings|delegation|rubrics|common|scope|status|header|footer|guidance|quota|diag)_[a-z0-9_]{3,}\b/;
const BAD_LITERAL_RE = /\b(?:undefined|NaN)\b/;
const NON_ACCENT_STATUS_LABELS = new Set(["进行中", "拦截", "打回", "Running", "Block", "Revise"]);
const NON_DANGER_STATUS_LABELS = new Set(["拦截", "Block"]);

function extractNodeOwnText(raw: unknown): string {
  if (typeof raw === "string" || typeof raw === "number") return String(raw);
  if (raw === null || raw === undefined || typeof raw === "boolean") return "";
  if (Array.isArray(raw)) return raw.map(extractNodeOwnText).join("");
  if (typeof raw !== "object") return "";
  const rec = raw as Record<string, unknown>;
  const children = rec["children"] !== undefined ? rec["children"] : (rec["props"] as Record<string, unknown> | undefined)?.["children"];
  return extractNodeOwnText(children);
}

function getDirectChildren(raw: Record<string, unknown>): unknown[] {
  const out: unknown[] = [];
  const rawProps = isPlainObject(raw["props"]) ? (raw["props"] as Record<string, unknown>) : {};
  flattenChildren(raw["children"] !== undefined ? raw["children"] : rawProps["children"], out);
  return out;
}

/**
 * Design-system fitness auditor (R-22): walks a rendered Orca declarative tree
 * and enforces contrast pairings (WCAG SC 1.4.11), semantic color rules
 * (`docs/design/panel-design-system.md` §3.1–§3.3), English CJK purity,
 * interpolation integrity, and ScopeHeader duplicate-label guards.
 */
export function auditDesignSystemInvariants(
  tree: unknown,
  options: DesignSystemAuditOptions = {},
): DesignSystemAuditResult {
  const issues: DesignSystemIssue[] = [];
  const maxDanger = options.maxDangerElements ?? 3;
  let dangerElementCount = 0;

  interface AuditFrame {
    readonly raw: unknown;
    readonly path: string;
    readonly surface: "canvas" | "muted" | "card";
    readonly inDanger: boolean;
  }

  const stack: AuditFrame[] = [{ raw: tree, path: "root", surface: "canvas", inDanger: false }];

  while (stack.length > 0) {
    const frame = stack.pop()!;
    const { raw, path, surface, inDanger } = frame;

    if (typeof raw === "string" || typeof raw === "number") {
      const s = String(raw);
      if (options.locale === "en" && CJK_RE.test(s)) {
        issues.push({ code: "locale-en-cjk-leak", path, message: `English view contains CJK text: "${s}"` });
      }
      if (BAD_LITERAL_RE.test(s) || UNRESOLVED_INTERP_RE.test(s) || RAW_I18N_KEY_RE.test(s)) {
        issues.push({ code: "text-interpolation-leak", path, message: `Suspicious raw/unresolved text token: "${s}"` });
      }
      continue;
    }
    if (raw === null || raw === undefined || typeof raw === "boolean") continue;
    if (Array.isArray(raw)) {
      for (let i = raw.length - 1; i >= 0; i -= 1) {
        stack.push({ raw: raw[i], path: `${path}[${i}]`, surface, inDanger });
      }
      continue;
    }
    if (typeof raw !== "object") continue;

    const rec = raw as Record<string, unknown>;
    const type = rec["type"];
    if (type === FRAGMENT_SYMBOL) {
      const kids = getDirectChildren(rec);
      for (let i = kids.length - 1; i >= 0; i -= 1) {
        stack.push({ raw: kids[i], path: `${path}<>`, surface, inDanger });
      }
      continue;
    }
    if (typeof type !== "string") continue;

    const props = isPlainObject(rec["props"]) ? (rec["props"] as Record<string, unknown>) : {};
    const nodePath = `${path}.${type}`;

    // Check string label/title/description props for locale purity & interpolation leaks
    for (const propName of ["label", "title", "description", "placeholder"] as const) {
      const val = props[propName];
      if (typeof val !== "string" || val.length === 0) continue;
      if (options.locale === "en" && CJK_RE.test(val)) {
        issues.push({ code: "locale-en-cjk-leak", path: `${nodePath}.${propName}`, message: `English prop contains CJK text: "${val}"` });
      }
      if (BAD_LITERAL_RE.test(val) || UNRESOLVED_INTERP_RE.test(val) || RAW_I18N_KEY_RE.test(val)) {
        issues.push({ code: "text-interpolation-leak", path: `${nodePath}.${propName}`, message: `Suspicious raw/unresolved prop token: "${val}"` });
      }
    }

    // Rule 1: Button[variant="solid"][tone="neutral"] inside muted surface => 0 RGB contrast
    if (
      type === "Button" &&
      surface === "muted" &&
      props["variant"] === "solid" &&
      (props["tone"] === undefined || props["tone"] === "neutral")
    ) {
      issues.push({
        code: "contrast-muted-solid-neutral",
        path: nodePath,
        message: 'Button variant="solid" tone="neutral" inside muted surface has zero contrast; use tone="accent" for active segments',
      });
    }

    // Rule 2: Borderless Badge[tone="neutral"] inside muted surface (including ListItem current=true) => 0 RGB contrast in light mode
    if (
      type === "Badge" &&
      surface === "muted" &&
      (props["tone"] === undefined || props["tone"] === "neutral")
    ) {
      issues.push({
        code: "contrast-muted-neutral-badge",
        path: nodePath,
        message: 'Badge tone="neutral" inside muted/current surface vanishes in light theme; use a bordered card Chip or accent tone for current selection',
      });
    }

    // Rule 3: Status color semantics (§3.1–§3.3)
    const tone = props["tone"];
    if (type === "Text" || type === "Badge") {
      const text = extractNodeOwnText(rec).trim();
      if (NON_ACCENT_STATUS_LABELS.has(text) && tone === "accent") {
        issues.push({
          code: "semantic-status-tone",
          path: nodePath,
          message: `Status "${text}" must not use tone="accent" (design system §3.3)`,
        });
      }
      if (NON_DANGER_STATUS_LABELS.has(text) && tone === "danger") {
        issues.push({
          code: "semantic-status-tone",
          path: nodePath,
          message: `Status "${text}" must use neutral tone, never danger (design system §3.3)`,
        });
      }
    }

    // Rule 4: Single-screen danger element budget (§3.3: count top-level danger controls/badges/callouts/surfaces)
    const isDangerContainer =
      !inDanger &&
      ((type === "Badge" && tone === "danger") ||
        (type === "Callout" && tone === "danger") ||
        (type === "Button" && tone === "danger") ||
        (type === "Box" && props["background"] === "danger"));
    if (isDangerContainer) {
      dangerElementCount += 1;
      if (dangerElementCount > maxDanger) {
        issues.push({
          code: "semantic-danger-budget",
          path: nodePath,
          message: `View exceeds danger element budget (${dangerElementCount} > ${maxDanger}; design system §3.3)`,
        });
      }
    }

    // Rule 5: Duplicate adjacent primary title + muted subtitle inside a Row (e.g., "rorqual rorqual")
    const kids = getDirectChildren(rec);
    if (type === "Row" && kids.length >= 2) {
      const textRuns: { readonly text: string; readonly muted: boolean; readonly semibold: boolean }[] = [];
      for (const k of kids) {
        if (!k || typeof k !== "object") continue;
        const kr = k as Record<string, unknown>;
        let target: Record<string, unknown> | null = null;
        if (kr["type"] === "Text") {
          target = kr;
        } else if (kr["type"] === "Box") {
          const inner = getDirectChildren(kr);
          if (inner.length === 1 && inner[0] && typeof inner[0] === "object" && (inner[0] as Record<string, unknown>)["type"] === "Text") {
            target = inner[0] as Record<string, unknown>;
          }
        }
        if (target) {
          const tp = isPlainObject(target["props"]) ? (target["props"] as Record<string, unknown>) : {};
          const txt = extractNodeOwnText(target).trim();
          if (txt.length > 0) {
            textRuns.push({ text: txt, muted: tp["muted"] === true, semibold: tp["weight"] === "semibold" });
          }
        }
      }
      for (let i = 0; i + 1 < textRuns.length; i += 1) {
        const cur = textRuns[i]!;
        const next = textRuns[i + 1]!;
        if (cur.semibold && !cur.muted && next.muted && cur.text.toLowerCase() === next.text.toLowerCase()) {
          issues.push({
            code: "header-duplicate-label",
            path: nodePath,
            message: `Duplicate adjacent header title and muted subtitle: "${cur.text}" / "${next.text}"`,
          });
        }
      }
    }

    // Propagate surface context downward
    let childSurface: "canvas" | "muted" | "card" = surface;
    if (type === "Box") {
      if (props["background"] === "muted") childSurface = "muted";
      else if (props["background"] === "card") childSurface = "card";
    } else if (type === "ListItem" && props["current"] === true) {
      childSurface = "muted";
    }
    const childInDanger = inDanger || isDangerContainer;

    for (let i = kids.length - 1; i >= 0; i -= 1) {
      stack.push({ raw: kids[i], path: nodePath, surface: childSurface, inDanger: childInDanger });
    }
  }

  return { ok: issues.length === 0, issues };
}

export function assertDesignSystemInvariants(
  tree: unknown,
  context?: string,
  options?: DesignSystemAuditOptions,
): void {
  const res = auditDesignSystemInvariants(tree, options);
  if (res.ok) return;
  const prefix = context ? `[${context}] ` : "";
  const lines = res.issues.map((i) => `  - [${i.code}] ${i.path}: ${i.message}`);
  throw new Error(`${prefix}Design-system fitness check failed (${res.issues.length} issue${res.issues.length === 1 ? "" : "s"}):\n${lines.join("\n")}`);
}

const SNAPSHOT_PROP_KEYS = ["tone", "variant", "background", "border", "radius", "current", "muted", "weight", "truncate", "columns", "open", "defaultOpen", "checked", "disabled", "label", "title"] as const;

/**
 * Produces a compact, date-independent structural representation of a rendered
 * Orca declarative tree for fast Vitest snapshot diffs.
 */
export function serializePanelStructure(tree: unknown): string {
  const lines: string[] = [];
  const visit = (node: unknown, indent: number): void => {
    if (node === null || node === undefined || typeof node === "boolean") return;
    if (typeof node === "string" || typeof node === "number") {
      const trimmed = String(node).trim();
      if (trimmed) lines.push(`${"  ".repeat(indent)}"${trimmed}"`);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, indent);
      return;
    }
    if (typeof node !== "object") return;
    const rec = node as Record<string, unknown>;
    if (rec["type"] === FRAGMENT_SYMBOL) {
      for (const child of getDirectChildren(rec)) visit(child, indent);
      return;
    }
    if (typeof rec["type"] !== "string") return;
    const props = isPlainObject(rec["props"]) ? (rec["props"] as Record<string, unknown>) : {};
    const attrs: string[] = [];
    for (const k of SNAPSHOT_PROP_KEYS) {
      const v = props[k];
      if (v === undefined || v === false) continue;
      attrs.push(v === true ? k : `${k}=${JSON.stringify(v)}`);
    }
    if (rec["type"] === "RelativeTime") attrs.push("at=<ts>");
    if (rec["type"] === "Image" && typeof props["src"] === "string") attrs.push(`src=${JSON.stringify(props["src"])}`);
    const kids = getDirectChildren(rec);
    const attrStr = attrs.length > 0 ? `[${attrs.join(" ")}]` : "";
    if (kids.length === 1 && (typeof kids[0] === "string" || typeof kids[0] === "number")) {
      lines.push(`${"  ".repeat(indent)}${rec["type"]}${attrStr} ${JSON.stringify(String(kids[0]))}`);
      return;
    }
    lines.push(`${"  ".repeat(indent)}${rec["type"]}${attrStr}`);
    for (const child of kids) visit(child, indent + 1);
  };
  visit(tree, 0);
  return lines.join("\n");
}
