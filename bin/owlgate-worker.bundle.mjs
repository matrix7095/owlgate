// owlgate single-file Orca plugin worker bundle (Node >= 24)
import { createRequire as __owlgateCreateRequire } from "node:module";
const require = __owlgateCreateRequire(import.meta.url);
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __commonJS = (cb, mod) => function __require2() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// <define:__OWLGATE_EMBEDDED_ASSETS__>
var init_define_OWLGATE_EMBEDDED_ASSETS = __esm({
  "<define:__OWLGATE_EMBEDDED_ASSETS__>"() {
  }
});

// node_modules/yaml/dist/nodes/identity.js
var require_identity = __commonJS({
  "node_modules/yaml/dist/nodes/identity.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var ALIAS = /* @__PURE__ */ Symbol.for("yaml.alias");
    var DOC = /* @__PURE__ */ Symbol.for("yaml.document");
    var MAP = /* @__PURE__ */ Symbol.for("yaml.map");
    var PAIR = /* @__PURE__ */ Symbol.for("yaml.pair");
    var SCALAR = /* @__PURE__ */ Symbol.for("yaml.scalar");
    var SEQ = /* @__PURE__ */ Symbol.for("yaml.seq");
    var NODE_TYPE = /* @__PURE__ */ Symbol.for("yaml.node.type");
    var isAlias = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === ALIAS;
    var isDocument = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === DOC;
    var isMap = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP;
    var isPair = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR;
    var isScalar = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR;
    var isSeq = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ;
    function isCollection(node) {
      if (node && typeof node === "object")
        switch (node[NODE_TYPE]) {
          case MAP:
          case SEQ:
            return true;
        }
      return false;
    }
    function isNode(node) {
      if (node && typeof node === "object")
        switch (node[NODE_TYPE]) {
          case ALIAS:
          case MAP:
          case SCALAR:
          case SEQ:
            return true;
        }
      return false;
    }
    var hasAnchor = (node) => (isScalar(node) || isCollection(node)) && !!node.anchor;
    exports.ALIAS = ALIAS;
    exports.DOC = DOC;
    exports.MAP = MAP;
    exports.NODE_TYPE = NODE_TYPE;
    exports.PAIR = PAIR;
    exports.SCALAR = SCALAR;
    exports.SEQ = SEQ;
    exports.hasAnchor = hasAnchor;
    exports.isAlias = isAlias;
    exports.isCollection = isCollection;
    exports.isDocument = isDocument;
    exports.isMap = isMap;
    exports.isNode = isNode;
    exports.isPair = isPair;
    exports.isScalar = isScalar;
    exports.isSeq = isSeq;
  }
});

// node_modules/yaml/dist/visit.js
var require_visit = __commonJS({
  "node_modules/yaml/dist/visit.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var BREAK = /* @__PURE__ */ Symbol("break visit");
    var SKIP = /* @__PURE__ */ Symbol("skip children");
    var REMOVE = /* @__PURE__ */ Symbol("remove node");
    function visit(node, visitor) {
      const visitor_ = initVisitor(visitor);
      if (identity.isDocument(node)) {
        const cd = visit_(null, node.contents, visitor_, Object.freeze([node]));
        if (cd === REMOVE)
          node.contents = null;
      } else
        visit_(null, node, visitor_, Object.freeze([]));
    }
    visit.BREAK = BREAK;
    visit.SKIP = SKIP;
    visit.REMOVE = REMOVE;
    function visit_(key, node, visitor, path) {
      const ctrl = callVisitor(key, node, visitor, path);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path, ctrl);
        return visit_(key, ctrl, visitor, path);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path = Object.freeze(path.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = visit_(i, node.items[i], visitor, path);
            if (typeof ci === "number")
              i = ci - 1;
            else if (ci === BREAK)
              return BREAK;
            else if (ci === REMOVE) {
              node.items.splice(i, 1);
              i -= 1;
            }
          }
        } else if (identity.isPair(node)) {
          path = Object.freeze(path.concat(node));
          const ck = visit_("key", node.key, visitor, path);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = visit_("value", node.value, visitor, path);
          if (cv === BREAK)
            return BREAK;
          else if (cv === REMOVE)
            node.value = null;
        }
      }
      return ctrl;
    }
    async function visitAsync(node, visitor) {
      const visitor_ = initVisitor(visitor);
      if (identity.isDocument(node)) {
        const cd = await visitAsync_(null, node.contents, visitor_, Object.freeze([node]));
        if (cd === REMOVE)
          node.contents = null;
      } else
        await visitAsync_(null, node, visitor_, Object.freeze([]));
    }
    visitAsync.BREAK = BREAK;
    visitAsync.SKIP = SKIP;
    visitAsync.REMOVE = REMOVE;
    async function visitAsync_(key, node, visitor, path) {
      const ctrl = await callVisitor(key, node, visitor, path);
      if (identity.isNode(ctrl) || identity.isPair(ctrl)) {
        replaceNode(key, path, ctrl);
        return visitAsync_(key, ctrl, visitor, path);
      }
      if (typeof ctrl !== "symbol") {
        if (identity.isCollection(node)) {
          path = Object.freeze(path.concat(node));
          for (let i = 0; i < node.items.length; ++i) {
            const ci = await visitAsync_(i, node.items[i], visitor, path);
            if (typeof ci === "number")
              i = ci - 1;
            else if (ci === BREAK)
              return BREAK;
            else if (ci === REMOVE) {
              node.items.splice(i, 1);
              i -= 1;
            }
          }
        } else if (identity.isPair(node)) {
          path = Object.freeze(path.concat(node));
          const ck = await visitAsync_("key", node.key, visitor, path);
          if (ck === BREAK)
            return BREAK;
          else if (ck === REMOVE)
            node.key = null;
          const cv = await visitAsync_("value", node.value, visitor, path);
          if (cv === BREAK)
            return BREAK;
          else if (cv === REMOVE)
            node.value = null;
        }
      }
      return ctrl;
    }
    function initVisitor(visitor) {
      if (typeof visitor === "object" && (visitor.Collection || visitor.Node || visitor.Value)) {
        return Object.assign({
          Alias: visitor.Node,
          Map: visitor.Node,
          Scalar: visitor.Node,
          Seq: visitor.Node
        }, visitor.Value && {
          Map: visitor.Value,
          Scalar: visitor.Value,
          Seq: visitor.Value
        }, visitor.Collection && {
          Map: visitor.Collection,
          Seq: visitor.Collection
        }, visitor);
      }
      return visitor;
    }
    function callVisitor(key, node, visitor, path) {
      if (typeof visitor === "function")
        return visitor(key, node, path);
      if (identity.isMap(node))
        return visitor.Map?.(key, node, path);
      if (identity.isSeq(node))
        return visitor.Seq?.(key, node, path);
      if (identity.isPair(node))
        return visitor.Pair?.(key, node, path);
      if (identity.isScalar(node))
        return visitor.Scalar?.(key, node, path);
      if (identity.isAlias(node))
        return visitor.Alias?.(key, node, path);
      return void 0;
    }
    function replaceNode(key, path, node) {
      const parent = path[path.length - 1];
      if (identity.isCollection(parent)) {
        parent.items[key] = node;
      } else if (identity.isPair(parent)) {
        if (key === "key")
          parent.key = node;
        else
          parent.value = node;
      } else if (identity.isDocument(parent)) {
        parent.contents = node;
      } else {
        const pt = identity.isAlias(parent) ? "alias" : "scalar";
        throw new Error(`Cannot replace node with ${pt} parent`);
      }
    }
    exports.visit = visit;
    exports.visitAsync = visitAsync;
  }
});

// node_modules/yaml/dist/doc/directives.js
var require_directives = __commonJS({
  "node_modules/yaml/dist/doc/directives.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var visit = require_visit();
    var escapeChars = {
      "!": "%21",
      ",": "%2C",
      "[": "%5B",
      "]": "%5D",
      "{": "%7B",
      "}": "%7D"
    };
    var escapeTagName = (tn) => tn.replace(/[!,[\]{}]/g, (ch) => escapeChars[ch]);
    var Directives = class _Directives {
      constructor(yaml, tags) {
        this.docStart = null;
        this.docEnd = false;
        this.yaml = Object.assign({}, _Directives.defaultYaml, yaml);
        this.tags = Object.assign({}, _Directives.defaultTags, tags);
      }
      clone() {
        const copy = new _Directives(this.yaml, this.tags);
        copy.docStart = this.docStart;
        return copy;
      }
      /**
       * During parsing, get a Directives instance for the current document and
       * update the stream state according to the current version's spec.
       */
      atDocument() {
        const res = new _Directives(this.yaml, this.tags);
        switch (this.yaml.version) {
          case "1.1":
            this.atNextDocument = true;
            break;
          case "1.2":
            this.atNextDocument = false;
            this.yaml = {
              explicit: _Directives.defaultYaml.explicit,
              version: "1.2"
            };
            this.tags = Object.assign({}, _Directives.defaultTags);
            break;
        }
        return res;
      }
      /**
       * @param onError - May be called even if the action was successful
       * @returns `true` on success
       */
      add(line, onError) {
        if (this.atNextDocument) {
          this.yaml = { explicit: _Directives.defaultYaml.explicit, version: "1.1" };
          this.tags = Object.assign({}, _Directives.defaultTags);
          this.atNextDocument = false;
        }
        const parts = line.trim().split(/[ \t]+/);
        const name = parts.shift();
        switch (name) {
          case "%TAG": {
            if (parts.length !== 2) {
              onError(0, "%TAG directive should contain exactly two parts");
              if (parts.length < 2)
                return false;
            }
            const [handle, prefix] = parts;
            this.tags[handle] = prefix;
            return true;
          }
          case "%YAML": {
            this.yaml.explicit = true;
            if (parts.length !== 1) {
              onError(0, "%YAML directive should contain exactly one part");
              return false;
            }
            const [version] = parts;
            if (version === "1.1" || version === "1.2") {
              this.yaml.version = version;
              return true;
            } else {
              const isValid = /^\d+\.\d+$/.test(version);
              onError(6, `Unsupported YAML version ${version}`, isValid);
              return false;
            }
          }
          default:
            onError(0, `Unknown directive ${name}`, true);
            return false;
        }
      }
      /**
       * Resolves a tag, matching handles to those defined in %TAG directives.
       *
       * @returns Resolved tag, which may also be the non-specific tag `'!'` or a
       *   `'!local'` tag, or `null` if unresolvable.
       */
      tagName(source, onError) {
        if (source === "!")
          return "!";
        if (source[0] !== "!") {
          onError(`Not a valid tag: ${source}`);
          return null;
        }
        if (source[1] === "<") {
          const verbatim = source.slice(2, -1);
          if (verbatim === "!" || verbatim === "!!") {
            onError(`Verbatim tags aren't resolved, so ${source} is invalid.`);
            return null;
          }
          if (source[source.length - 1] !== ">")
            onError("Verbatim tags must end with a >");
          return verbatim;
        }
        const [, handle, suffix] = source.match(/^(.*!)([^!]*)$/s);
        if (!suffix)
          onError(`The ${source} tag has no suffix`);
        const prefix = this.tags[handle];
        if (prefix) {
          try {
            return prefix + decodeURIComponent(suffix);
          } catch (error) {
            onError(String(error));
            return null;
          }
        }
        if (handle === "!")
          return source;
        onError(`Could not resolve tag: ${source}`);
        return null;
      }
      /**
       * Given a fully resolved tag, returns its printable string form,
       * taking into account current tag prefixes and defaults.
       */
      tagString(tag) {
        for (const [handle, prefix] of Object.entries(this.tags)) {
          if (tag.startsWith(prefix))
            return handle + escapeTagName(tag.substring(prefix.length));
        }
        return tag[0] === "!" ? tag : `!<${tag}>`;
      }
      toString(doc) {
        const lines = this.yaml.explicit ? [`%YAML ${this.yaml.version || "1.2"}`] : [];
        const tagEntries = Object.entries(this.tags);
        let tagNames;
        if (doc && tagEntries.length > 0 && identity.isNode(doc.contents)) {
          const tags = {};
          visit.visit(doc.contents, (_key, node) => {
            if (identity.isNode(node) && node.tag)
              tags[node.tag] = true;
          });
          tagNames = Object.keys(tags);
        } else
          tagNames = [];
        for (const [handle, prefix] of tagEntries) {
          if (handle === "!!" && prefix === "tag:yaml.org,2002:")
            continue;
          if (!doc || tagNames.some((tn) => tn.startsWith(prefix)))
            lines.push(`%TAG ${handle} ${prefix}`);
        }
        return lines.join("\n");
      }
    };
    Directives.defaultYaml = { explicit: false, version: "1.2" };
    Directives.defaultTags = { "!!": "tag:yaml.org,2002:" };
    exports.Directives = Directives;
  }
});

// node_modules/yaml/dist/doc/anchors.js
var require_anchors = __commonJS({
  "node_modules/yaml/dist/doc/anchors.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var visit = require_visit();
    function anchorIsValid(anchor) {
      if (/[\x00-\x19\s,[\]{}]/.test(anchor)) {
        const sa = JSON.stringify(anchor);
        const msg = `Anchor must not contain whitespace or control characters: ${sa}`;
        throw new Error(msg);
      }
      return true;
    }
    function anchorNames(root) {
      const anchors = /* @__PURE__ */ new Set();
      visit.visit(root, {
        Value(_key, node) {
          if (node.anchor)
            anchors.add(node.anchor);
        }
      });
      return anchors;
    }
    function findNewAnchor(prefix, exclude) {
      for (let i = 1; true; ++i) {
        const name = `${prefix}${i}`;
        if (!exclude.has(name))
          return name;
      }
    }
    function createNodeAnchors(doc, prefix) {
      const aliasObjects = [];
      const sourceObjects = /* @__PURE__ */ new Map();
      let prevAnchors = null;
      return {
        onAnchor: (source) => {
          aliasObjects.push(source);
          prevAnchors ?? (prevAnchors = anchorNames(doc));
          const anchor = findNewAnchor(prefix, prevAnchors);
          prevAnchors.add(anchor);
          return anchor;
        },
        /**
         * With circular references, the source node is only resolved after all
         * of its child nodes are. This is why anchors are set only after all of
         * the nodes have been created.
         */
        setAnchors: () => {
          for (const source of aliasObjects) {
            const ref = sourceObjects.get(source);
            if (typeof ref === "object" && ref.anchor && (identity.isScalar(ref.node) || identity.isCollection(ref.node))) {
              ref.node.anchor = ref.anchor;
            } else {
              const error = new Error("Failed to resolve repeated object (this should not happen)");
              error.source = source;
              throw error;
            }
          }
        },
        sourceObjects
      };
    }
    exports.anchorIsValid = anchorIsValid;
    exports.anchorNames = anchorNames;
    exports.createNodeAnchors = createNodeAnchors;
    exports.findNewAnchor = findNewAnchor;
  }
});

// node_modules/yaml/dist/doc/applyReviver.js
var require_applyReviver = __commonJS({
  "node_modules/yaml/dist/doc/applyReviver.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    function applyReviver(reviver, obj, key, val) {
      if (val && typeof val === "object") {
        if (Array.isArray(val)) {
          for (let i = 0, len = val.length; i < len; ++i) {
            const v0 = val[i];
            const v1 = applyReviver(reviver, val, String(i), v0);
            if (v1 === void 0)
              delete val[i];
            else if (v1 !== v0)
              val[i] = v1;
          }
        } else if (val instanceof Map) {
          for (const k of Array.from(val.keys())) {
            const v0 = val.get(k);
            const v1 = applyReviver(reviver, val, k, v0);
            if (v1 === void 0)
              val.delete(k);
            else if (v1 !== v0)
              val.set(k, v1);
          }
        } else if (val instanceof Set) {
          for (const v0 of Array.from(val)) {
            const v1 = applyReviver(reviver, val, v0, v0);
            if (v1 === void 0)
              val.delete(v0);
            else if (v1 !== v0) {
              val.delete(v0);
              val.add(v1);
            }
          }
        } else {
          for (const [k, v0] of Object.entries(val)) {
            const v1 = applyReviver(reviver, val, k, v0);
            if (v1 === void 0)
              delete val[k];
            else if (v1 !== v0)
              val[k] = v1;
          }
        }
      }
      return reviver.call(obj, key, val);
    }
    exports.applyReviver = applyReviver;
  }
});

// node_modules/yaml/dist/nodes/toJS.js
var require_toJS = __commonJS({
  "node_modules/yaml/dist/nodes/toJS.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    function toJS(value, arg, ctx) {
      if (Array.isArray(value))
        return value.map((v, i) => toJS(v, String(i), ctx));
      if (value && typeof value.toJSON === "function") {
        if (!ctx || !identity.hasAnchor(value))
          return value.toJSON(arg, ctx);
        const data = { aliasCount: 0, count: 1, res: void 0 };
        ctx.anchors.set(value, data);
        ctx.onCreate = (res2) => {
          data.res = res2;
          delete ctx.onCreate;
        };
        const res = value.toJSON(arg, ctx);
        if (ctx.onCreate)
          ctx.onCreate(res);
        return res;
      }
      if (typeof value === "bigint" && !ctx?.keep)
        return Number(value);
      return value;
    }
    exports.toJS = toJS;
  }
});

// node_modules/yaml/dist/nodes/Node.js
var require_Node = __commonJS({
  "node_modules/yaml/dist/nodes/Node.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var applyReviver = require_applyReviver();
    var identity = require_identity();
    var toJS = require_toJS();
    var NodeBase = class {
      constructor(type) {
        Object.defineProperty(this, identity.NODE_TYPE, { value: type });
      }
      /** Create a copy of this node.  */
      clone() {
        const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
        if (this.range)
          copy.range = this.range.slice();
        return copy;
      }
      /** A plain JavaScript representation of this node. */
      toJS(doc, { mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
        if (!identity.isDocument(doc))
          throw new TypeError("A document argument is required");
        const ctx = {
          anchors: /* @__PURE__ */ new Map(),
          doc,
          keep: true,
          mapAsMap: mapAsMap === true,
          mapKeyWarned: false,
          maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
        };
        const res = toJS.toJS(this, "", ctx);
        if (typeof onAnchor === "function")
          for (const { count, res: res2 } of ctx.anchors.values())
            onAnchor(res2, count);
        return typeof reviver === "function" ? applyReviver.applyReviver(reviver, { "": res }, "", res) : res;
      }
    };
    exports.NodeBase = NodeBase;
  }
});

// node_modules/yaml/dist/nodes/Alias.js
var require_Alias = __commonJS({
  "node_modules/yaml/dist/nodes/Alias.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var anchors = require_anchors();
    var visit = require_visit();
    var identity = require_identity();
    var Node = require_Node();
    var toJS = require_toJS();
    var Alias = class extends Node.NodeBase {
      constructor(source) {
        super(identity.ALIAS);
        this.source = source;
        Object.defineProperty(this, "tag", {
          set() {
            throw new Error("Alias nodes cannot have tags");
          }
        });
      }
      /**
       * Resolve the value of this alias within `doc`, finding the last
       * instance of the `source` anchor before this node.
       */
      resolve(doc, ctx) {
        if (ctx?.maxAliasCount === 0)
          throw new ReferenceError("Alias resolution is disabled");
        let nodes;
        if (ctx?.aliasResolveCache) {
          nodes = ctx.aliasResolveCache;
        } else {
          nodes = [];
          visit.visit(doc, {
            Node: (_key, node) => {
              if (identity.isAlias(node) || identity.hasAnchor(node))
                nodes.push(node);
            }
          });
          if (ctx)
            ctx.aliasResolveCache = nodes;
        }
        let found = void 0;
        for (const node of nodes) {
          if (node === this)
            break;
          if (node.anchor === this.source)
            found = node;
        }
        if (found && ctx) {
          const { anchors: anchors2, doc: doc2, maxAliasCount } = ctx;
          let data = anchors2.get(found);
          if (!data) {
            toJS.toJS(found, null, ctx);
            data = anchors2.get(found);
          }
          if (data?.res === void 0) {
            const msg = "This should not happen: Alias anchor was not resolved?";
            throw new ReferenceError(msg);
          }
          if (maxAliasCount >= 0) {
            data.count += 1;
            if (data.aliasCount === 0)
              data.aliasCount = getAliasCount(doc2, found, anchors2);
            if (data.count * data.aliasCount > maxAliasCount) {
              const msg = "Excessive alias count indicates a resource exhaustion attack";
              throw new ReferenceError(msg);
            }
          }
        }
        return found;
      }
      toJSON(_arg, ctx) {
        if (!ctx)
          return { source: this.source };
        const source = this.resolve(ctx.doc, ctx);
        if (!source) {
          const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
          throw new ReferenceError(msg);
        }
        return ctx.anchors.get(source).res;
      }
      toString(ctx, _onComment, _onChompKeep) {
        const src = `*${this.source}`;
        if (ctx) {
          anchors.anchorIsValid(this.source);
          if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
            const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
            throw new Error(msg);
          }
          if (ctx.implicitKey)
            return `${src} `;
        }
        return src;
      }
    };
    function getAliasCount(doc, node, anchors2) {
      if (identity.isAlias(node)) {
        const source = node.resolve(doc);
        const anchor = anchors2 && source && anchors2.get(source);
        return anchor ? anchor.count * anchor.aliasCount : 0;
      } else if (identity.isCollection(node)) {
        let count = 0;
        for (const item of node.items) {
          const c = getAliasCount(doc, item, anchors2);
          if (c > count)
            count = c;
        }
        return count;
      } else if (identity.isPair(node)) {
        const kc = getAliasCount(doc, node.key, anchors2);
        const vc = getAliasCount(doc, node.value, anchors2);
        return Math.max(kc, vc);
      }
      return 1;
    }
    exports.Alias = Alias;
  }
});

// node_modules/yaml/dist/nodes/Scalar.js
var require_Scalar = __commonJS({
  "node_modules/yaml/dist/nodes/Scalar.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Node = require_Node();
    var toJS = require_toJS();
    var isScalarValue = (value) => !value || typeof value !== "function" && typeof value !== "object";
    var Scalar = class extends Node.NodeBase {
      constructor(value) {
        super(identity.SCALAR);
        this.value = value;
      }
      toJSON(arg, ctx) {
        return ctx?.keep ? this.value : toJS.toJS(this.value, arg, ctx);
      }
      toString() {
        return String(this.value);
      }
    };
    Scalar.BLOCK_FOLDED = "BLOCK_FOLDED";
    Scalar.BLOCK_LITERAL = "BLOCK_LITERAL";
    Scalar.PLAIN = "PLAIN";
    Scalar.QUOTE_DOUBLE = "QUOTE_DOUBLE";
    Scalar.QUOTE_SINGLE = "QUOTE_SINGLE";
    exports.Scalar = Scalar;
    exports.isScalarValue = isScalarValue;
  }
});

// node_modules/yaml/dist/doc/createNode.js
var require_createNode = __commonJS({
  "node_modules/yaml/dist/doc/createNode.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Alias = require_Alias();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var defaultTagPrefix = "tag:yaml.org,2002:";
    function findTagObject(value, tagName, tags) {
      if (tagName) {
        const match = tags.filter((t) => t.tag === tagName);
        const tagObj = match.find((t) => !t.format) ?? match[0];
        if (!tagObj)
          throw new Error(`Tag ${tagName} not found`);
        return tagObj;
      }
      return tags.find((t) => t.identify?.(value) && !t.format);
    }
    function createNode(value, tagName, ctx) {
      if (identity.isDocument(value))
        value = value.contents;
      if (identity.isNode(value))
        return value;
      if (identity.isPair(value)) {
        const map = ctx.schema[identity.MAP].createNode?.(ctx.schema, null, ctx);
        map.items.push(value);
        return map;
      }
      if (value instanceof String || value instanceof Number || value instanceof Boolean || typeof BigInt !== "undefined" && value instanceof BigInt) {
        value = value.valueOf();
      }
      const { aliasDuplicateObjects, onAnchor, onTagObj, schema, sourceObjects } = ctx;
      let ref = void 0;
      if (aliasDuplicateObjects && value && typeof value === "object") {
        ref = sourceObjects.get(value);
        if (ref) {
          ref.anchor ?? (ref.anchor = onAnchor(value));
          return new Alias.Alias(ref.anchor);
        } else {
          ref = { anchor: null, node: null };
          sourceObjects.set(value, ref);
        }
      }
      if (tagName?.startsWith("!!"))
        tagName = defaultTagPrefix + tagName.slice(2);
      let tagObj = findTagObject(value, tagName, schema.tags);
      if (!tagObj) {
        if (value && typeof value.toJSON === "function") {
          value = value.toJSON();
        }
        if (!value || typeof value !== "object") {
          const node2 = new Scalar.Scalar(value);
          if (ref)
            ref.node = node2;
          return node2;
        }
        tagObj = value instanceof Map ? schema[identity.MAP] : Symbol.iterator in Object(value) ? schema[identity.SEQ] : schema[identity.MAP];
      }
      if (onTagObj) {
        onTagObj(tagObj);
        delete ctx.onTagObj;
      }
      const node = tagObj?.createNode ? tagObj.createNode(ctx.schema, value, ctx) : typeof tagObj?.nodeClass?.from === "function" ? tagObj.nodeClass.from(ctx.schema, value, ctx) : new Scalar.Scalar(value);
      if (tagName)
        node.tag = tagName;
      else if (!tagObj.default)
        node.tag = tagObj.tag;
      if (ref)
        ref.node = node;
      return node;
    }
    exports.createNode = createNode;
  }
});

// node_modules/yaml/dist/nodes/Collection.js
var require_Collection = __commonJS({
  "node_modules/yaml/dist/nodes/Collection.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var createNode = require_createNode();
    var identity = require_identity();
    var Node = require_Node();
    function collectionFromPath(schema, path, value) {
      let v = value;
      for (let i = path.length - 1; i >= 0; --i) {
        const k = path[i];
        if (typeof k === "number" && Number.isInteger(k) && k >= 0) {
          const a = [];
          a[k] = v;
          v = a;
        } else {
          v = /* @__PURE__ */ new Map([[k, v]]);
        }
      }
      return createNode.createNode(v, void 0, {
        aliasDuplicateObjects: false,
        keepUndefined: false,
        onAnchor: () => {
          throw new Error("This should not happen, please report a bug.");
        },
        schema,
        sourceObjects: /* @__PURE__ */ new Map()
      });
    }
    var isEmptyPath = (path) => path == null || typeof path === "object" && !!path[Symbol.iterator]().next().done;
    var Collection = class extends Node.NodeBase {
      constructor(type, schema) {
        super(type);
        Object.defineProperty(this, "schema", {
          value: schema,
          configurable: true,
          enumerable: false,
          writable: true
        });
      }
      /**
       * Create a copy of this collection.
       *
       * @param schema - If defined, overwrites the original's schema
       */
      clone(schema) {
        const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
        if (schema)
          copy.schema = schema;
        copy.items = copy.items.map((it) => identity.isNode(it) || identity.isPair(it) ? it.clone(schema) : it);
        if (this.range)
          copy.range = this.range.slice();
        return copy;
      }
      /**
       * Adds a value to the collection. For `!!map` and `!!omap` the value must
       * be a Pair instance or a `{ key, value }` object, which may not have a key
       * that already exists in the map.
       */
      addIn(path, value) {
        if (isEmptyPath(path))
          this.add(value);
        else {
          const [key, ...rest] = path;
          const node = this.get(key, true);
          if (identity.isCollection(node))
            node.addIn(rest, value);
          else if (node === void 0 && this.schema)
            this.set(key, collectionFromPath(this.schema, rest, value));
          else
            throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
        }
      }
      /**
       * Removes a value from the collection.
       * @returns `true` if the item was found and removed.
       */
      deleteIn(path) {
        const [key, ...rest] = path;
        if (rest.length === 0)
          return this.delete(key);
        const node = this.get(key, true);
        if (identity.isCollection(node))
          return node.deleteIn(rest);
        else
          throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
      }
      /**
       * Returns item at `key`, or `undefined` if not found. By default unwraps
       * scalar values from their surrounding node; to disable set `keepScalar` to
       * `true` (collections are always returned intact).
       */
      getIn(path, keepScalar) {
        const [key, ...rest] = path;
        const node = this.get(key, true);
        if (rest.length === 0)
          return !keepScalar && identity.isScalar(node) ? node.value : node;
        else
          return identity.isCollection(node) ? node.getIn(rest, keepScalar) : void 0;
      }
      hasAllNullValues(allowScalar) {
        return this.items.every((node) => {
          if (!identity.isPair(node))
            return false;
          const n = node.value;
          return n == null || allowScalar && identity.isScalar(n) && n.value == null && !n.commentBefore && !n.comment && !n.tag;
        });
      }
      /**
       * Checks if the collection includes a value with the key `key`.
       */
      hasIn(path) {
        const [key, ...rest] = path;
        if (rest.length === 0)
          return this.has(key);
        const node = this.get(key, true);
        return identity.isCollection(node) ? node.hasIn(rest) : false;
      }
      /**
       * Sets a value in this collection. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path, value) {
        const [key, ...rest] = path;
        if (rest.length === 0) {
          this.set(key, value);
        } else {
          const node = this.get(key, true);
          if (identity.isCollection(node))
            node.setIn(rest, value);
          else if (node === void 0 && this.schema)
            this.set(key, collectionFromPath(this.schema, rest, value));
          else
            throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
        }
      }
    };
    exports.Collection = Collection;
    exports.collectionFromPath = collectionFromPath;
    exports.isEmptyPath = isEmptyPath;
  }
});

// node_modules/yaml/dist/stringify/stringifyComment.js
var require_stringifyComment = __commonJS({
  "node_modules/yaml/dist/stringify/stringifyComment.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var stringifyComment = (str2) => str2.replace(/^(?!$)(?: $)?/gm, "#");
    function indentComment(comment, indent) {
      if (/^\n+$/.test(comment))
        return comment.substring(1);
      return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
    }
    var lineComment = (str2, indent, comment) => str2.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str2.endsWith(" ") ? "" : " ") + comment;
    exports.indentComment = indentComment;
    exports.lineComment = lineComment;
    exports.stringifyComment = stringifyComment;
  }
});

// node_modules/yaml/dist/stringify/foldFlowLines.js
var require_foldFlowLines = __commonJS({
  "node_modules/yaml/dist/stringify/foldFlowLines.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var FOLD_FLOW = "flow";
    var FOLD_BLOCK = "block";
    var FOLD_QUOTED = "quoted";
    function foldFlowLines(text, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
      if (!lineWidth || lineWidth < 0)
        return text;
      if (lineWidth < minContentWidth)
        minContentWidth = 0;
      const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
      if (text.length <= endStep)
        return text;
      const folds = [];
      const escapedFolds = {};
      let end = lineWidth - indent.length;
      if (typeof indentAtStart === "number") {
        if (indentAtStart > lineWidth - Math.max(2, minContentWidth))
          folds.push(0);
        else
          end = lineWidth - indentAtStart;
      }
      let split = void 0;
      let prev = void 0;
      let overflow = false;
      let i = -1;
      let escStart = -1;
      let escEnd = -1;
      if (mode === FOLD_BLOCK) {
        i = consumeMoreIndentedLines(text, i, indent.length);
        if (i !== -1)
          end = i + endStep;
      }
      for (let ch; ch = text[i += 1]; ) {
        if (mode === FOLD_QUOTED && ch === "\\") {
          escStart = i;
          switch (text[i + 1]) {
            case "x":
              i += 3;
              break;
            case "u":
              i += 5;
              break;
            case "U":
              i += 9;
              break;
            default:
              i += 1;
          }
          escEnd = i;
        }
        if (ch === "\n") {
          if (mode === FOLD_BLOCK)
            i = consumeMoreIndentedLines(text, i, indent.length);
          end = i + indent.length + endStep;
          split = void 0;
        } else {
          if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
            const next = text[i + 1];
            if (next && next !== " " && next !== "\n" && next !== "	")
              split = i;
          }
          if (i >= end) {
            if (split) {
              folds.push(split);
              end = split + endStep;
              split = void 0;
            } else if (mode === FOLD_QUOTED) {
              while (prev === " " || prev === "	") {
                prev = ch;
                ch = text[i += 1];
                overflow = true;
              }
              const j = i > escEnd + 1 ? i - 2 : escStart - 1;
              if (escapedFolds[j])
                return text;
              folds.push(j);
              escapedFolds[j] = true;
              end = j + endStep;
              split = void 0;
            } else {
              overflow = true;
            }
          }
        }
        prev = ch;
      }
      if (overflow && onOverflow)
        onOverflow();
      if (folds.length === 0)
        return text;
      if (onFold)
        onFold();
      let res = text.slice(0, folds[0]);
      for (let i2 = 0; i2 < folds.length; ++i2) {
        const fold = folds[i2];
        const end2 = folds[i2 + 1] || text.length;
        if (fold === 0)
          res = `
${indent}${text.slice(0, end2)}`;
        else {
          if (mode === FOLD_QUOTED && escapedFolds[fold])
            res += `${text[fold]}\\`;
          res += `
${indent}${text.slice(fold + 1, end2)}`;
        }
      }
      return res;
    }
    function consumeMoreIndentedLines(text, i, indent) {
      let end = i;
      let start = i + 1;
      let ch = text[start];
      while (ch === " " || ch === "	") {
        if (i < start + indent) {
          ch = text[++i];
        } else {
          do {
            ch = text[++i];
          } while (ch && ch !== "\n");
          end = i;
          start = i + 1;
          ch = text[start];
        }
      }
      return end;
    }
    exports.FOLD_BLOCK = FOLD_BLOCK;
    exports.FOLD_FLOW = FOLD_FLOW;
    exports.FOLD_QUOTED = FOLD_QUOTED;
    exports.foldFlowLines = foldFlowLines;
  }
});

// node_modules/yaml/dist/stringify/stringifyString.js
var require_stringifyString = __commonJS({
  "node_modules/yaml/dist/stringify/stringifyString.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    var foldFlowLines = require_foldFlowLines();
    var getFoldOptions = (ctx, isBlock) => ({
      indentAtStart: isBlock ? ctx.indent.length : ctx.indentAtStart,
      lineWidth: ctx.options.lineWidth,
      minContentWidth: ctx.options.minContentWidth
    });
    var containsDocumentMarker = (str2) => /^(%|---|\.\.\.)/m.test(str2);
    function lineLengthOverLimit(str2, lineWidth, indentLength) {
      if (!lineWidth || lineWidth < 0)
        return false;
      const limit = lineWidth - indentLength;
      const strLen = str2.length;
      if (strLen <= limit)
        return false;
      for (let i = 0, start = 0; i < strLen; ++i) {
        if (str2[i] === "\n") {
          if (i - start > limit)
            return true;
          start = i + 1;
          if (strLen - start <= limit)
            return false;
        }
      }
      return true;
    }
    function doubleQuotedString(value, ctx) {
      const json = JSON.stringify(value);
      if (ctx.options.doubleQuotedAsJSON)
        return json;
      const { implicitKey } = ctx;
      const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
      const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
      let str2 = "";
      let start = 0;
      for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
        if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
          str2 += json.slice(start, i) + "\\ ";
          i += 1;
          start = i;
          ch = "\\";
        }
        if (ch === "\\")
          switch (json[i + 1]) {
            case "u":
              {
                str2 += json.slice(start, i);
                const code = json.substr(i + 2, 4);
                switch (code) {
                  case "0000":
                    str2 += "\\0";
                    break;
                  case "0007":
                    str2 += "\\a";
                    break;
                  case "000b":
                    str2 += "\\v";
                    break;
                  case "001b":
                    str2 += "\\e";
                    break;
                  case "0085":
                    str2 += "\\N";
                    break;
                  case "00a0":
                    str2 += "\\_";
                    break;
                  case "2028":
                    str2 += "\\L";
                    break;
                  case "2029":
                    str2 += "\\P";
                    break;
                  default:
                    if (code.substr(0, 2) === "00")
                      str2 += "\\x" + code.substr(2);
                    else
                      str2 += json.substr(i, 6);
                }
                i += 5;
                start = i + 1;
              }
              break;
            case "n":
              if (implicitKey || json[i + 2] === '"' || json.length < minMultiLineLength) {
                i += 1;
              } else {
                str2 += json.slice(start, i) + "\n\n";
                while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== '"') {
                  str2 += "\n";
                  i += 2;
                }
                str2 += indent;
                if (json[i + 2] === " ")
                  str2 += "\\";
                i += 1;
                start = i + 1;
              }
              break;
            default:
              i += 1;
          }
      }
      str2 = start ? str2 + json.slice(start) : json;
      return implicitKey ? str2 : foldFlowLines.foldFlowLines(str2, indent, foldFlowLines.FOLD_QUOTED, getFoldOptions(ctx, false));
    }
    function singleQuotedString(value, ctx) {
      if (ctx.options.singleQuote === false || ctx.implicitKey && value.includes("\n") || /[ \t]\n|\n[ \t]/.test(value))
        return doubleQuotedString(value, ctx);
      const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
      const res = "'" + value.replace(/'/g, "''").replace(/\n+/g, `$&
${indent}`) + "'";
      return ctx.implicitKey ? res : foldFlowLines.foldFlowLines(res, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
    }
    function quotedString(value, ctx) {
      const { singleQuote } = ctx.options;
      let qs;
      if (singleQuote === false)
        qs = doubleQuotedString;
      else {
        const hasDouble = value.includes('"');
        const hasSingle = value.includes("'");
        if (hasDouble && !hasSingle)
          qs = singleQuotedString;
        else if (hasSingle && !hasDouble)
          qs = doubleQuotedString;
        else
          qs = singleQuote ? singleQuotedString : doubleQuotedString;
      }
      return qs(value, ctx);
    }
    var blockEndNewlines;
    try {
      blockEndNewlines = new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
    } catch {
      blockEndNewlines = /\n+(?!\n|$)/g;
    }
    function blockString({ comment, type, value }, ctx, onComment, onChompKeep) {
      const { blockQuote, commentString, lineWidth } = ctx.options;
      if (!blockQuote || /\n[\t ]+$/.test(value)) {
        return quotedString(value, ctx);
      }
      const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value) ? "  " : "");
      const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type === Scalar.Scalar.BLOCK_FOLDED ? false : type === Scalar.Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value, lineWidth, indent.length);
      if (!value)
        return literal ? "|\n" : ">\n";
      let chomp;
      let endStart;
      for (endStart = value.length; endStart > 0; --endStart) {
        const ch = value[endStart - 1];
        if (ch !== "\n" && ch !== "	" && ch !== " ")
          break;
      }
      let end = value.substring(endStart);
      const endNlPos = end.indexOf("\n");
      if (endNlPos === -1) {
        chomp = "-";
      } else if (value === end || endNlPos !== end.length - 1) {
        chomp = "+";
        if (onChompKeep)
          onChompKeep();
      } else {
        chomp = "";
      }
      if (end) {
        value = value.slice(0, -end.length);
        if (end[end.length - 1] === "\n")
          end = end.slice(0, -1);
        end = end.replace(blockEndNewlines, `$&${indent}`);
      }
      let startWithSpace = false;
      let startEnd;
      let startNlPos = -1;
      for (startEnd = 0; startEnd < value.length; ++startEnd) {
        const ch = value[startEnd];
        if (ch === " ")
          startWithSpace = true;
        else if (ch === "\n")
          startNlPos = startEnd;
        else
          break;
      }
      let start = value.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
      if (start) {
        value = value.substring(start.length);
        start = start.replace(/\n+/g, `$&${indent}`);
      }
      const indentSize = indent ? "2" : "1";
      let header = (startWithSpace ? indentSize : "") + chomp;
      if (comment) {
        header += " " + commentString(comment.replace(/ ?[\r\n]+/g, " "));
        if (onComment)
          onComment();
      }
      if (!literal) {
        const foldedValue = value.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
        let literalFallback = false;
        const foldOptions = getFoldOptions(ctx, true);
        if (blockQuote !== "folded" && type !== Scalar.Scalar.BLOCK_FOLDED) {
          foldOptions.onOverflow = () => {
            literalFallback = true;
          };
        }
        const body = foldFlowLines.foldFlowLines(`${start}${foldedValue}${end}`, indent, foldFlowLines.FOLD_BLOCK, foldOptions);
        if (!literalFallback)
          return `>${header}
${indent}${body}`;
      }
      value = value.replace(/\n+/g, `$&${indent}`);
      return `|${header}
${indent}${start}${value}${end}`;
    }
    function plainString(item, ctx, onComment, onChompKeep) {
      const { type, value } = item;
      const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
      if (implicitKey && value.includes("\n") || inFlow && /[[\]{},]/.test(value)) {
        return quotedString(value, ctx);
      }
      if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value)) {
        return implicitKey || inFlow || !value.includes("\n") ? quotedString(value, ctx) : blockString(item, ctx, onComment, onChompKeep);
      }
      if (!implicitKey && !inFlow && type !== Scalar.Scalar.PLAIN && value.includes("\n")) {
        return blockString(item, ctx, onComment, onChompKeep);
      }
      if (containsDocumentMarker(value)) {
        if (indent === "") {
          ctx.forceBlockIndent = true;
          return blockString(item, ctx, onComment, onChompKeep);
        } else if (implicitKey && indent === indentStep) {
          return quotedString(value, ctx);
        }
      }
      const str2 = value.replace(/\n+/g, `$&
${indent}`);
      if (actualString) {
        const test = (tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str2);
        const { compat, tags } = ctx.doc.schema;
        if (tags.some(test) || compat?.some(test))
          return quotedString(value, ctx);
      }
      return implicitKey ? str2 : foldFlowLines.foldFlowLines(str2, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
    }
    function stringifyString(item, ctx, onComment, onChompKeep) {
      const { implicitKey, inFlow } = ctx;
      const ss = typeof item.value === "string" ? item : Object.assign({}, item, { value: String(item.value) });
      let { type } = item;
      if (type !== Scalar.Scalar.QUOTE_DOUBLE) {
        if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{D800}-\u{DFFF}]/u.test(ss.value))
          type = Scalar.Scalar.QUOTE_DOUBLE;
      }
      const _stringify = (_type) => {
        switch (_type) {
          case Scalar.Scalar.BLOCK_FOLDED:
          case Scalar.Scalar.BLOCK_LITERAL:
            return implicitKey || inFlow ? quotedString(ss.value, ctx) : blockString(ss, ctx, onComment, onChompKeep);
          case Scalar.Scalar.QUOTE_DOUBLE:
            return doubleQuotedString(ss.value, ctx);
          case Scalar.Scalar.QUOTE_SINGLE:
            return singleQuotedString(ss.value, ctx);
          case Scalar.Scalar.PLAIN:
            return plainString(ss, ctx, onComment, onChompKeep);
          default:
            return null;
        }
      };
      let res = _stringify(type);
      if (res === null) {
        const { defaultKeyType, defaultStringType } = ctx.options;
        const t = implicitKey && defaultKeyType || defaultStringType;
        res = _stringify(t);
        if (res === null)
          throw new Error(`Unsupported default string type ${t}`);
      }
      return res;
    }
    exports.stringifyString = stringifyString;
  }
});

// node_modules/yaml/dist/stringify/stringify.js
var require_stringify = __commonJS({
  "node_modules/yaml/dist/stringify/stringify.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var anchors = require_anchors();
    var identity = require_identity();
    var stringifyComment = require_stringifyComment();
    var stringifyString = require_stringifyString();
    function createStringifyContext(doc, options) {
      const opt = Object.assign({
        blockQuote: true,
        commentString: stringifyComment.stringifyComment,
        defaultKeyType: null,
        defaultStringType: "PLAIN",
        directives: null,
        doubleQuotedAsJSON: false,
        doubleQuotedMinMultiLineLength: 40,
        falseStr: "false",
        flowCollectionPadding: true,
        indentSeq: true,
        lineWidth: 80,
        minContentWidth: 20,
        nullStr: "null",
        simpleKeys: false,
        singleQuote: null,
        trailingComma: false,
        trueStr: "true",
        verifyAliasOrder: true
      }, doc.schema.toStringOptions, options);
      let inFlow;
      switch (opt.collectionStyle) {
        case "block":
          inFlow = false;
          break;
        case "flow":
          inFlow = true;
          break;
        default:
          inFlow = null;
      }
      return {
        anchors: /* @__PURE__ */ new Set(),
        doc,
        flowCollectionPadding: opt.flowCollectionPadding ? " " : "",
        indent: "",
        indentStep: typeof opt.indent === "number" ? " ".repeat(opt.indent) : "  ",
        inFlow,
        options: opt
      };
    }
    function getTagObject(tags, item) {
      if (item.tag) {
        const match = tags.filter((t) => t.tag === item.tag);
        if (match.length > 0)
          return match.find((t) => t.format === item.format) ?? match[0];
      }
      let tagObj = void 0;
      let obj;
      if (identity.isScalar(item)) {
        obj = item.value;
        let match = tags.filter((t) => t.identify?.(obj));
        if (match.length > 1) {
          const testMatch = match.filter((t) => t.test);
          if (testMatch.length > 0)
            match = testMatch;
        }
        tagObj = match.find((t) => t.format === item.format) ?? match.find((t) => !t.format);
      } else {
        obj = item;
        tagObj = tags.find((t) => t.nodeClass && obj instanceof t.nodeClass);
      }
      if (!tagObj) {
        const name = obj?.constructor?.name ?? (obj === null ? "null" : typeof obj);
        throw new Error(`Tag not resolved for ${name} value`);
      }
      return tagObj;
    }
    function stringifyProps(node, tagObj, { anchors: anchors$1, doc }) {
      if (!doc.directives)
        return "";
      const props = [];
      const anchor = (identity.isScalar(node) || identity.isCollection(node)) && node.anchor;
      if (anchor && anchors.anchorIsValid(anchor)) {
        anchors$1.add(anchor);
        props.push(`&${anchor}`);
      }
      const tag = node.tag ?? (tagObj.default ? null : tagObj.tag);
      if (tag)
        props.push(doc.directives.tagString(tag));
      return props.join(" ");
    }
    function stringify(item, ctx, onComment, onChompKeep) {
      if (identity.isPair(item))
        return item.toString(ctx, onComment, onChompKeep);
      if (identity.isAlias(item)) {
        if (ctx.doc.directives)
          return item.toString(ctx);
        if (ctx.resolvedAliases?.has(item)) {
          throw new TypeError(`Cannot stringify circular structure without alias nodes`);
        } else {
          if (ctx.resolvedAliases)
            ctx.resolvedAliases.add(item);
          else
            ctx.resolvedAliases = /* @__PURE__ */ new Set([item]);
          item = item.resolve(ctx.doc);
        }
      }
      let tagObj = void 0;
      const node = identity.isNode(item) ? item : ctx.doc.createNode(item, { onTagObj: (o) => tagObj = o });
      tagObj ?? (tagObj = getTagObject(ctx.doc.schema.tags, node));
      const props = stringifyProps(node, tagObj, ctx);
      if (props.length > 0)
        ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1;
      const str2 = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : identity.isScalar(node) ? stringifyString.stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
      if (!props)
        return str2;
      return identity.isScalar(node) || str2[0] === "{" || str2[0] === "[" ? `${props} ${str2}` : `${props}
${ctx.indent}${str2}`;
    }
    exports.createStringifyContext = createStringifyContext;
    exports.stringify = stringify;
  }
});

// node_modules/yaml/dist/stringify/stringifyPair.js
var require_stringifyPair = __commonJS({
  "node_modules/yaml/dist/stringify/stringifyPair.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var stringify = require_stringify();
    var stringifyComment = require_stringifyComment();
    function stringifyPair({ key, value }, ctx, onComment, onChompKeep) {
      const { allNullValues, doc, indent, indentStep, options: { commentString, indentSeq, simpleKeys } } = ctx;
      let keyComment = identity.isNode(key) && key.comment || null;
      if (simpleKeys) {
        if (keyComment) {
          throw new Error("With simple keys, key nodes cannot have comments");
        }
        if (identity.isCollection(key) || !identity.isNode(key) && typeof key === "object") {
          const msg = "With simple keys, collection cannot be used as a key value";
          throw new Error(msg);
        }
      }
      let explicitKey = !simpleKeys && (!key || keyComment && value == null && !ctx.inFlow || identity.isCollection(key) || (identity.isScalar(key) ? key.type === Scalar.Scalar.BLOCK_FOLDED || key.type === Scalar.Scalar.BLOCK_LITERAL : typeof key === "object"));
      ctx = Object.assign({}, ctx, {
        allNullValues: false,
        implicitKey: !explicitKey && (simpleKeys || !allNullValues),
        indent: indent + indentStep
      });
      let keyCommentDone = false;
      let chompKeep = false;
      let str2 = stringify.stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
      if (!explicitKey && !ctx.inFlow && str2.length > 1024) {
        if (simpleKeys)
          throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
        explicitKey = true;
      }
      if (ctx.inFlow) {
        if (allNullValues || value == null) {
          if (keyCommentDone && onComment)
            onComment();
          return str2 === "" ? "?" : explicitKey ? `? ${str2}` : str2;
        }
      } else if (allNullValues && !simpleKeys || value == null && explicitKey) {
        str2 = `? ${str2}`;
        if (keyComment && !keyCommentDone) {
          str2 += stringifyComment.lineComment(str2, ctx.indent, commentString(keyComment));
        } else if (chompKeep && onChompKeep)
          onChompKeep();
        return str2;
      }
      if (keyCommentDone)
        keyComment = null;
      if (explicitKey) {
        if (keyComment)
          str2 += stringifyComment.lineComment(str2, ctx.indent, commentString(keyComment));
        str2 = `? ${str2}
${indent}:`;
      } else {
        str2 = `${str2}:`;
        if (keyComment)
          str2 += stringifyComment.lineComment(str2, ctx.indent, commentString(keyComment));
      }
      let vsb, vcb, valueComment;
      if (identity.isNode(value)) {
        vsb = !!value.spaceBefore;
        vcb = value.commentBefore;
        valueComment = value.comment;
      } else {
        vsb = false;
        vcb = null;
        valueComment = null;
        if (value && typeof value === "object")
          value = doc.createNode(value);
      }
      ctx.implicitKey = false;
      if (!explicitKey && !keyComment && identity.isScalar(value))
        ctx.indentAtStart = str2.length + 1;
      chompKeep = false;
      if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && identity.isSeq(value) && !value.flow && !value.tag && !value.anchor) {
        ctx.indent = ctx.indent.substring(2);
      }
      let valueCommentDone = false;
      const valueStr = stringify.stringify(value, ctx, () => valueCommentDone = true, () => chompKeep = true);
      let ws = " ";
      if (keyComment || vsb || vcb) {
        ws = vsb ? "\n" : "";
        if (vcb) {
          const cs = commentString(vcb);
          ws += `
${stringifyComment.indentComment(cs, ctx.indent)}`;
        }
        if (valueStr === "" && !ctx.inFlow) {
          if (ws === "\n" && valueComment)
            ws = "\n\n";
        } else {
          ws += `
${ctx.indent}`;
        }
      } else if (!explicitKey && identity.isCollection(value)) {
        const vs0 = valueStr[0];
        const nl0 = valueStr.indexOf("\n");
        const hasNewline = nl0 !== -1;
        const flow = ctx.inFlow ?? value.flow ?? value.items.length === 0;
        if (hasNewline || !flow) {
          let hasPropsLine = false;
          if (hasNewline && (vs0 === "&" || vs0 === "!")) {
            let sp0 = valueStr.indexOf(" ");
            if (vs0 === "&" && sp0 !== -1 && sp0 < nl0 && valueStr[sp0 + 1] === "!") {
              sp0 = valueStr.indexOf(" ", sp0 + 1);
            }
            if (sp0 === -1 || nl0 < sp0)
              hasPropsLine = true;
          }
          if (!hasPropsLine)
            ws = `
${ctx.indent}`;
        }
      } else if (valueStr === "" || valueStr[0] === "\n") {
        ws = "";
      }
      str2 += ws + valueStr;
      if (ctx.inFlow) {
        if (valueCommentDone && onComment)
          onComment();
      } else if (valueComment && !valueCommentDone) {
        str2 += stringifyComment.lineComment(str2, ctx.indent, commentString(valueComment));
      } else if (chompKeep && onChompKeep) {
        onChompKeep();
      }
      return str2;
    }
    exports.stringifyPair = stringifyPair;
  }
});

// node_modules/yaml/dist/log.js
var require_log = __commonJS({
  "node_modules/yaml/dist/log.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var node_process = __require("process");
    function debug(logLevel, ...messages) {
      if (logLevel === "debug")
        console.log(...messages);
    }
    function warn(logLevel, warning) {
      if (logLevel === "debug" || logLevel === "warn") {
        if (typeof node_process.emitWarning === "function")
          node_process.emitWarning(warning);
        else
          console.warn(warning);
      }
    }
    exports.debug = debug;
    exports.warn = warn;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/merge.js
var require_merge = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/merge.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var MERGE_KEY = "<<";
    var merge = {
      identify: (value) => value === MERGE_KEY || typeof value === "symbol" && value.description === MERGE_KEY,
      default: "key",
      tag: "tag:yaml.org,2002:merge",
      test: /^<<$/,
      resolve: () => Object.assign(new Scalar.Scalar(Symbol(MERGE_KEY)), {
        addToJSMap: addMergeToJSMap
      }),
      stringify: () => MERGE_KEY
    };
    var isMergeKey = (ctx, key) => (merge.identify(key) || identity.isScalar(key) && (!key.type || key.type === Scalar.Scalar.PLAIN) && merge.identify(key.value)) && ctx?.doc.schema.tags.some((tag) => tag.tag === merge.tag && tag.default);
    function addMergeToJSMap(ctx, map, value) {
      const source = resolveAliasValue(ctx, value);
      if (identity.isSeq(source))
        for (const it of source.items)
          mergeValue(ctx, map, it);
      else if (Array.isArray(source))
        for (const it of source)
          mergeValue(ctx, map, it);
      else
        mergeValue(ctx, map, source);
    }
    function mergeValue(ctx, map, value) {
      const source = resolveAliasValue(ctx, value);
      if (!identity.isMap(source))
        throw new Error("Merge sources must be maps or map aliases");
      const srcMap = source.toJSON(null, ctx, Map);
      for (const [key, value2] of srcMap) {
        if (map instanceof Map) {
          if (!map.has(key))
            map.set(key, value2);
        } else if (map instanceof Set) {
          map.add(key);
        } else if (!Object.prototype.hasOwnProperty.call(map, key)) {
          Object.defineProperty(map, key, {
            value: value2,
            writable: true,
            enumerable: true,
            configurable: true
          });
        }
      }
      return map;
    }
    function resolveAliasValue(ctx, value) {
      return ctx && identity.isAlias(value) ? value.resolve(ctx.doc, ctx) : value;
    }
    exports.addMergeToJSMap = addMergeToJSMap;
    exports.isMergeKey = isMergeKey;
    exports.merge = merge;
  }
});

// node_modules/yaml/dist/nodes/addPairToJSMap.js
var require_addPairToJSMap = __commonJS({
  "node_modules/yaml/dist/nodes/addPairToJSMap.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var log = require_log();
    var merge = require_merge();
    var stringify = require_stringify();
    var identity = require_identity();
    var toJS = require_toJS();
    function addPairToJSMap(ctx, map, { key, value }) {
      if (identity.isNode(key) && key.addToJSMap)
        key.addToJSMap(ctx, map, value);
      else if (merge.isMergeKey(ctx, key))
        merge.addMergeToJSMap(ctx, map, value);
      else {
        const jsKey = toJS.toJS(key, "", ctx);
        if (map instanceof Map) {
          map.set(jsKey, toJS.toJS(value, jsKey, ctx));
        } else if (map instanceof Set) {
          map.add(jsKey);
        } else {
          const stringKey = stringifyKey(key, jsKey, ctx);
          const jsValue = toJS.toJS(value, stringKey, ctx);
          if (stringKey in map)
            Object.defineProperty(map, stringKey, {
              value: jsValue,
              writable: true,
              enumerable: true,
              configurable: true
            });
          else
            map[stringKey] = jsValue;
        }
      }
      return map;
    }
    function stringifyKey(key, jsKey, ctx) {
      if (jsKey === null)
        return "";
      if (typeof jsKey !== "object")
        return String(jsKey);
      if (identity.isNode(key) && ctx?.doc) {
        const strCtx = stringify.createStringifyContext(ctx.doc, {});
        strCtx.anchors = /* @__PURE__ */ new Set();
        for (const node of ctx.anchors.keys())
          strCtx.anchors.add(node.anchor);
        strCtx.inFlow = true;
        strCtx.inStringifyKey = true;
        const strKey = key.toString(strCtx);
        if (!ctx.mapKeyWarned) {
          let jsonStr = JSON.stringify(strKey);
          if (jsonStr.length > 40)
            jsonStr = jsonStr.substring(0, 36) + '..."';
          log.warn(ctx.doc.options.logLevel, `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`);
          ctx.mapKeyWarned = true;
        }
        return strKey;
      }
      return JSON.stringify(jsKey);
    }
    exports.addPairToJSMap = addPairToJSMap;
  }
});

// node_modules/yaml/dist/nodes/Pair.js
var require_Pair = __commonJS({
  "node_modules/yaml/dist/nodes/Pair.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var createNode = require_createNode();
    var stringifyPair = require_stringifyPair();
    var addPairToJSMap = require_addPairToJSMap();
    var identity = require_identity();
    function createPair(key, value, ctx) {
      const k = createNode.createNode(key, void 0, ctx);
      const v = createNode.createNode(value, void 0, ctx);
      return new Pair(k, v);
    }
    var Pair = class _Pair {
      constructor(key, value = null) {
        Object.defineProperty(this, identity.NODE_TYPE, { value: identity.PAIR });
        this.key = key;
        this.value = value;
      }
      clone(schema) {
        let { key, value } = this;
        if (identity.isNode(key))
          key = key.clone(schema);
        if (identity.isNode(value))
          value = value.clone(schema);
        return new _Pair(key, value);
      }
      toJSON(_, ctx) {
        const pair = ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
        return addPairToJSMap.addPairToJSMap(ctx, pair, this);
      }
      toString(ctx, onComment, onChompKeep) {
        return ctx?.doc ? stringifyPair.stringifyPair(this, ctx, onComment, onChompKeep) : JSON.stringify(this);
      }
    };
    exports.Pair = Pair;
    exports.createPair = createPair;
  }
});

// node_modules/yaml/dist/stringify/stringifyCollection.js
var require_stringifyCollection = __commonJS({
  "node_modules/yaml/dist/stringify/stringifyCollection.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var stringify = require_stringify();
    var stringifyComment = require_stringifyComment();
    function stringifyCollection(collection, ctx, options) {
      const flow = ctx.inFlow ?? collection.flow;
      const stringify2 = flow ? stringifyFlowCollection : stringifyBlockCollection;
      return stringify2(collection, ctx, options);
    }
    function stringifyBlockCollection({ comment, items }, ctx, { blockItemPrefix, flowChars, itemIndent, onChompKeep, onComment }) {
      const { indent, options: { commentString } } = ctx;
      const itemCtx = Object.assign({}, ctx, { indent: itemIndent, type: null });
      let chompKeep = false;
      const lines = [];
      for (let i = 0; i < items.length; ++i) {
        const item = items[i];
        let comment2 = null;
        if (identity.isNode(item)) {
          if (!chompKeep && item.spaceBefore)
            lines.push("");
          addCommentBefore(ctx, lines, item.commentBefore, chompKeep);
          if (item.comment)
            comment2 = item.comment;
        } else if (identity.isPair(item)) {
          const ik = identity.isNode(item.key) ? item.key : null;
          if (ik) {
            if (!chompKeep && ik.spaceBefore)
              lines.push("");
            addCommentBefore(ctx, lines, ik.commentBefore, chompKeep);
          }
        }
        chompKeep = false;
        let str3 = stringify.stringify(item, itemCtx, () => comment2 = null, () => chompKeep = true);
        if (comment2)
          str3 += stringifyComment.lineComment(str3, itemIndent, commentString(comment2));
        if (chompKeep && comment2)
          chompKeep = false;
        lines.push(blockItemPrefix + str3);
      }
      let str2;
      if (lines.length === 0) {
        str2 = flowChars.start + flowChars.end;
      } else {
        str2 = lines[0];
        for (let i = 1; i < lines.length; ++i) {
          const line = lines[i];
          str2 += line ? `
${indent}${line}` : "\n";
        }
      }
      if (comment) {
        str2 += "\n" + stringifyComment.indentComment(commentString(comment), indent);
        if (onComment)
          onComment();
      } else if (chompKeep && onChompKeep)
        onChompKeep();
      return str2;
    }
    function stringifyFlowCollection({ items }, ctx, { flowChars, itemIndent }) {
      const { indent, indentStep, flowCollectionPadding: fcPadding, options: { commentString } } = ctx;
      itemIndent += indentStep;
      const itemCtx = Object.assign({}, ctx, {
        indent: itemIndent,
        inFlow: true,
        type: null
      });
      let reqNewline = false;
      let linesAtValue = 0;
      const lines = [];
      for (let i = 0; i < items.length; ++i) {
        const item = items[i];
        let comment = null;
        if (identity.isNode(item)) {
          if (item.spaceBefore)
            lines.push("");
          addCommentBefore(ctx, lines, item.commentBefore, false);
          if (item.comment)
            comment = item.comment;
        } else if (identity.isPair(item)) {
          const ik = identity.isNode(item.key) ? item.key : null;
          if (ik) {
            if (ik.spaceBefore)
              lines.push("");
            addCommentBefore(ctx, lines, ik.commentBefore, false);
            if (ik.comment)
              reqNewline = true;
          }
          const iv = identity.isNode(item.value) ? item.value : null;
          if (iv) {
            if (iv.comment)
              comment = iv.comment;
            if (iv.commentBefore)
              reqNewline = true;
          } else if (item.value == null && ik?.comment) {
            comment = ik.comment;
          }
        }
        if (comment)
          reqNewline = true;
        let str2 = stringify.stringify(item, itemCtx, () => comment = null);
        reqNewline || (reqNewline = lines.length > linesAtValue || str2.includes("\n"));
        if (i < items.length - 1) {
          str2 += ",";
        } else if (ctx.options.trailingComma) {
          if (ctx.options.lineWidth > 0) {
            reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str2.length + 2) > ctx.options.lineWidth);
          }
          if (reqNewline) {
            str2 += ",";
          }
        }
        if (comment)
          str2 += stringifyComment.lineComment(str2, itemIndent, commentString(comment));
        lines.push(str2);
        linesAtValue = lines.length;
      }
      const { start, end } = flowChars;
      if (lines.length === 0) {
        return start + end;
      } else {
        if (!reqNewline) {
          const len = lines.reduce((sum, line) => sum + line.length + 2, 2);
          reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth;
        }
        if (reqNewline) {
          let str2 = start;
          for (const line of lines)
            str2 += line ? `
${indentStep}${indent}${line}` : "\n";
          return `${str2}
${indent}${end}`;
        } else {
          return `${start}${fcPadding}${lines.join(" ")}${fcPadding}${end}`;
        }
      }
    }
    function addCommentBefore({ indent, options: { commentString } }, lines, comment, chompKeep) {
      if (comment && chompKeep)
        comment = comment.replace(/^\n+/, "");
      if (comment) {
        const ic = stringifyComment.indentComment(commentString(comment), indent);
        lines.push(ic.trimStart());
      }
    }
    exports.stringifyCollection = stringifyCollection;
  }
});

// node_modules/yaml/dist/nodes/YAMLMap.js
var require_YAMLMap = __commonJS({
  "node_modules/yaml/dist/nodes/YAMLMap.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var stringifyCollection = require_stringifyCollection();
    var addPairToJSMap = require_addPairToJSMap();
    var Collection = require_Collection();
    var identity = require_identity();
    var Pair = require_Pair();
    var Scalar = require_Scalar();
    function findPair(items, key) {
      const k = identity.isScalar(key) ? key.value : key;
      for (const it of items) {
        if (identity.isPair(it)) {
          if (it.key === key || it.key === k)
            return it;
          if (identity.isScalar(it.key) && it.key.value === k)
            return it;
        }
      }
      return void 0;
    }
    var YAMLMap = class extends Collection.Collection {
      static get tagName() {
        return "tag:yaml.org,2002:map";
      }
      constructor(schema) {
        super(identity.MAP, schema);
        this.items = [];
      }
      /**
       * A generic collection parsing method that can be extended
       * to other node classes that inherit from YAMLMap
       */
      static from(schema, obj, ctx) {
        const { keepUndefined, replacer } = ctx;
        const map = new this(schema);
        const add = (key, value) => {
          if (typeof replacer === "function")
            value = replacer.call(obj, key, value);
          else if (Array.isArray(replacer) && !replacer.includes(key))
            return;
          if (value !== void 0 || keepUndefined)
            map.items.push(Pair.createPair(key, value, ctx));
        };
        if (obj instanceof Map) {
          for (const [key, value] of obj)
            add(key, value);
        } else if (obj && typeof obj === "object") {
          for (const key of Object.keys(obj))
            add(key, obj[key]);
        }
        if (typeof schema.sortMapEntries === "function") {
          map.items.sort(schema.sortMapEntries);
        }
        return map;
      }
      /**
       * Adds a value to the collection.
       *
       * @param overwrite - If not set `true`, using a key that is already in the
       *   collection will throw. Otherwise, overwrites the previous value.
       */
      add(pair, overwrite) {
        let _pair;
        if (identity.isPair(pair))
          _pair = pair;
        else if (!pair || typeof pair !== "object" || !("key" in pair)) {
          _pair = new Pair.Pair(pair, pair?.value);
        } else
          _pair = new Pair.Pair(pair.key, pair.value);
        const prev = findPair(this.items, _pair.key);
        const sortEntries = this.schema?.sortMapEntries;
        if (prev) {
          if (!overwrite)
            throw new Error(`Key ${_pair.key} already set`);
          if (identity.isScalar(prev.value) && Scalar.isScalarValue(_pair.value))
            prev.value.value = _pair.value;
          else
            prev.value = _pair.value;
        } else if (sortEntries) {
          const i = this.items.findIndex((item) => sortEntries(_pair, item) < 0);
          if (i === -1)
            this.items.push(_pair);
          else
            this.items.splice(i, 0, _pair);
        } else {
          this.items.push(_pair);
        }
      }
      delete(key) {
        const it = findPair(this.items, key);
        if (!it)
          return false;
        const del = this.items.splice(this.items.indexOf(it), 1);
        return del.length > 0;
      }
      get(key, keepScalar) {
        const it = findPair(this.items, key);
        const node = it?.value;
        return (!keepScalar && identity.isScalar(node) ? node.value : node) ?? void 0;
      }
      has(key) {
        return !!findPair(this.items, key);
      }
      set(key, value) {
        this.add(new Pair.Pair(key, value), true);
      }
      /**
       * @param ctx - Conversion context, originally set in Document#toJS()
       * @param {Class} Type - If set, forces the returned collection type
       * @returns Instance of Type, Map, or Object
       */
      toJSON(_, ctx, Type) {
        const map = Type ? new Type() : ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
        if (ctx?.onCreate)
          ctx.onCreate(map);
        for (const item of this.items)
          addPairToJSMap.addPairToJSMap(ctx, map, item);
        return map;
      }
      toString(ctx, onComment, onChompKeep) {
        if (!ctx)
          return JSON.stringify(this);
        for (const item of this.items) {
          if (!identity.isPair(item))
            throw new Error(`Map items must all be pairs; found ${JSON.stringify(item)} instead`);
        }
        if (!ctx.allNullValues && this.hasAllNullValues(false))
          ctx = Object.assign({}, ctx, { allNullValues: true });
        return stringifyCollection.stringifyCollection(this, ctx, {
          blockItemPrefix: "",
          flowChars: { start: "{", end: "}" },
          itemIndent: ctx.indent || "",
          onChompKeep,
          onComment
        });
      }
    };
    exports.YAMLMap = YAMLMap;
    exports.findPair = findPair;
  }
});

// node_modules/yaml/dist/schema/common/map.js
var require_map = __commonJS({
  "node_modules/yaml/dist/schema/common/map.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var YAMLMap = require_YAMLMap();
    var map = {
      collection: "map",
      default: true,
      nodeClass: YAMLMap.YAMLMap,
      tag: "tag:yaml.org,2002:map",
      resolve(map2, onError) {
        if (!identity.isMap(map2))
          onError("Expected a mapping for this tag");
        return map2;
      },
      createNode: (schema, obj, ctx) => YAMLMap.YAMLMap.from(schema, obj, ctx)
    };
    exports.map = map;
  }
});

// node_modules/yaml/dist/nodes/YAMLSeq.js
var require_YAMLSeq = __commonJS({
  "node_modules/yaml/dist/nodes/YAMLSeq.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var createNode = require_createNode();
    var stringifyCollection = require_stringifyCollection();
    var Collection = require_Collection();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var toJS = require_toJS();
    var YAMLSeq = class extends Collection.Collection {
      static get tagName() {
        return "tag:yaml.org,2002:seq";
      }
      constructor(schema) {
        super(identity.SEQ, schema);
        this.items = [];
      }
      add(value) {
        this.items.push(value);
      }
      /**
       * Removes a value from the collection.
       *
       * `key` must contain a representation of an integer for this to succeed.
       * It may be wrapped in a `Scalar`.
       *
       * @returns `true` if the item was found and removed.
       */
      delete(key) {
        const idx = asItemIndex(key);
        if (typeof idx !== "number")
          return false;
        const del = this.items.splice(idx, 1);
        return del.length > 0;
      }
      get(key, keepScalar) {
        const idx = asItemIndex(key);
        if (typeof idx !== "number")
          return void 0;
        const it = this.items[idx];
        return !keepScalar && identity.isScalar(it) ? it.value : it;
      }
      /**
       * Checks if the collection includes a value with the key `key`.
       *
       * `key` must contain a representation of an integer for this to succeed.
       * It may be wrapped in a `Scalar`.
       */
      has(key) {
        const idx = asItemIndex(key);
        return typeof idx === "number" && idx < this.items.length;
      }
      /**
       * Sets a value in this collection. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       *
       * If `key` does not contain a representation of an integer, this will throw.
       * It may be wrapped in a `Scalar`.
       */
      set(key, value) {
        const idx = asItemIndex(key);
        if (typeof idx !== "number")
          throw new Error(`Expected a valid index, not ${key}.`);
        const prev = this.items[idx];
        if (identity.isScalar(prev) && Scalar.isScalarValue(value))
          prev.value = value;
        else
          this.items[idx] = value;
      }
      toJSON(_, ctx) {
        const seq = [];
        if (ctx?.onCreate)
          ctx.onCreate(seq);
        let i = 0;
        for (const item of this.items)
          seq.push(toJS.toJS(item, String(i++), ctx));
        return seq;
      }
      toString(ctx, onComment, onChompKeep) {
        if (!ctx)
          return JSON.stringify(this);
        return stringifyCollection.stringifyCollection(this, ctx, {
          blockItemPrefix: "- ",
          flowChars: { start: "[", end: "]" },
          itemIndent: (ctx.indent || "") + "  ",
          onChompKeep,
          onComment
        });
      }
      static from(schema, obj, ctx) {
        const { replacer } = ctx;
        const seq = new this(schema);
        if (obj && Symbol.iterator in Object(obj)) {
          let i = 0;
          for (let it of obj) {
            if (typeof replacer === "function") {
              const key = obj instanceof Set ? it : String(i++);
              it = replacer.call(obj, key, it);
            }
            seq.items.push(createNode.createNode(it, void 0, ctx));
          }
        }
        return seq;
      }
    };
    function asItemIndex(key) {
      let idx = identity.isScalar(key) ? key.value : key;
      if (idx && typeof idx === "string")
        idx = Number(idx);
      return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
    }
    exports.YAMLSeq = YAMLSeq;
  }
});

// node_modules/yaml/dist/schema/common/seq.js
var require_seq = __commonJS({
  "node_modules/yaml/dist/schema/common/seq.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var YAMLSeq = require_YAMLSeq();
    var seq = {
      collection: "seq",
      default: true,
      nodeClass: YAMLSeq.YAMLSeq,
      tag: "tag:yaml.org,2002:seq",
      resolve(seq2, onError) {
        if (!identity.isSeq(seq2))
          onError("Expected a sequence for this tag");
        return seq2;
      },
      createNode: (schema, obj, ctx) => YAMLSeq.YAMLSeq.from(schema, obj, ctx)
    };
    exports.seq = seq;
  }
});

// node_modules/yaml/dist/schema/common/string.js
var require_string = __commonJS({
  "node_modules/yaml/dist/schema/common/string.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var stringifyString = require_stringifyString();
    var string = {
      identify: (value) => typeof value === "string",
      default: true,
      tag: "tag:yaml.org,2002:str",
      resolve: (str2) => str2,
      stringify(item, ctx, onComment, onChompKeep) {
        ctx = Object.assign({ actualString: true }, ctx);
        return stringifyString.stringifyString(item, ctx, onComment, onChompKeep);
      }
    };
    exports.string = string;
  }
});

// node_modules/yaml/dist/schema/common/null.js
var require_null = __commonJS({
  "node_modules/yaml/dist/schema/common/null.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    var nullTag = {
      identify: (value) => value == null,
      createNode: () => new Scalar.Scalar(null),
      default: true,
      tag: "tag:yaml.org,2002:null",
      test: /^(?:~|[Nn]ull|NULL)?$/,
      resolve: () => new Scalar.Scalar(null),
      stringify: ({ source }, ctx) => typeof source === "string" && nullTag.test.test(source) ? source : ctx.options.nullStr
    };
    exports.nullTag = nullTag;
  }
});

// node_modules/yaml/dist/schema/core/bool.js
var require_bool = __commonJS({
  "node_modules/yaml/dist/schema/core/bool.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    var boolTag = {
      identify: (value) => typeof value === "boolean",
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
      resolve: (str2) => new Scalar.Scalar(str2[0] === "t" || str2[0] === "T"),
      stringify({ source, value }, ctx) {
        if (source && boolTag.test.test(source)) {
          const sv = source[0] === "t" || source[0] === "T";
          if (value === sv)
            return source;
        }
        return value ? ctx.options.trueStr : ctx.options.falseStr;
      }
    };
    exports.boolTag = boolTag;
  }
});

// node_modules/yaml/dist/stringify/stringifyNumber.js
var require_stringifyNumber = __commonJS({
  "node_modules/yaml/dist/stringify/stringifyNumber.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    function stringifyNumber({ format, minFractionDigits, tag, value }) {
      if (typeof value === "bigint")
        return String(value);
      const num = typeof value === "number" ? value : Number(value);
      if (!isFinite(num))
        return isNaN(num) ? ".nan" : num < 0 ? "-.inf" : ".inf";
      let n = Object.is(value, -0) ? "-0" : JSON.stringify(value);
      if (!format && minFractionDigits && (!tag || tag === "tag:yaml.org,2002:float") && /^-?\d/.test(n) && !n.includes("e")) {
        let i = n.indexOf(".");
        if (i < 0) {
          i = n.length;
          n += ".";
        }
        let d = minFractionDigits - (n.length - i - 1);
        while (d-- > 0)
          n += "0";
      }
      return n;
    }
    exports.stringifyNumber = stringifyNumber;
  }
});

// node_modules/yaml/dist/schema/core/float.js
var require_float = __commonJS({
  "node_modules/yaml/dist/schema/core/float.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    var stringifyNumber = require_stringifyNumber();
    var floatNaN = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: (str2) => str2.slice(-3).toLowerCase() === "nan" ? NaN : str2[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "EXP",
      test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
      resolve: (str2) => parseFloat(str2),
      stringify(node) {
        const num = Number(node.value);
        return isFinite(num) ? num.toExponential() : stringifyNumber.stringifyNumber(node);
      }
    };
    var float = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/,
      resolve(str2) {
        const node = new Scalar.Scalar(parseFloat(str2));
        const dot = str2.indexOf(".");
        if (dot !== -1 && str2[str2.length - 1] === "0")
          node.minFractionDigits = str2.length - dot - 1;
        return node;
      },
      stringify: stringifyNumber.stringifyNumber
    };
    exports.float = float;
    exports.floatExp = floatExp;
    exports.floatNaN = floatNaN;
  }
});

// node_modules/yaml/dist/schema/core/int.js
var require_int = __commonJS({
  "node_modules/yaml/dist/schema/core/int.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var stringifyNumber = require_stringifyNumber();
    var intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
    var intResolve = (str2, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str2) : parseInt(str2.substring(offset), radix);
    function intStringify(node, radix, prefix) {
      const { value } = node;
      if (intIdentify(value) && value >= 0)
        return prefix + value.toString(radix);
      return stringifyNumber.stringifyNumber(node);
    }
    var intOct = {
      identify: (value) => intIdentify(value) && value >= 0,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "OCT",
      test: /^0o[0-7]+$/,
      resolve: (str2, _onError, opt) => intResolve(str2, 2, 8, opt),
      stringify: (node) => intStringify(node, 8, "0o")
    };
    var int = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      test: /^[-+]?[0-9]+$/,
      resolve: (str2, _onError, opt) => intResolve(str2, 0, 10, opt),
      stringify: stringifyNumber.stringifyNumber
    };
    var intHex = {
      identify: (value) => intIdentify(value) && value >= 0,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "HEX",
      test: /^0x[0-9a-fA-F]+$/,
      resolve: (str2, _onError, opt) => intResolve(str2, 2, 16, opt),
      stringify: (node) => intStringify(node, 16, "0x")
    };
    exports.int = int;
    exports.intHex = intHex;
    exports.intOct = intOct;
  }
});

// node_modules/yaml/dist/schema/core/schema.js
var require_schema = __commonJS({
  "node_modules/yaml/dist/schema/core/schema.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var map = require_map();
    var _null = require_null();
    var seq = require_seq();
    var string = require_string();
    var bool = require_bool();
    var float = require_float();
    var int = require_int();
    var schema = [
      map.map,
      seq.seq,
      string.string,
      _null.nullTag,
      bool.boolTag,
      int.intOct,
      int.int,
      int.intHex,
      float.floatNaN,
      float.floatExp,
      float.float
    ];
    exports.schema = schema;
  }
});

// node_modules/yaml/dist/schema/json/schema.js
var require_schema2 = __commonJS({
  "node_modules/yaml/dist/schema/json/schema.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    var map = require_map();
    var seq = require_seq();
    function intIdentify(value) {
      return typeof value === "bigint" || Number.isInteger(value);
    }
    var stringifyJSON = ({ value }) => JSON.stringify(value);
    var jsonScalars = [
      {
        identify: (value) => typeof value === "string",
        default: true,
        tag: "tag:yaml.org,2002:str",
        resolve: (str2) => str2,
        stringify: stringifyJSON
      },
      {
        identify: (value) => value == null,
        createNode: () => new Scalar.Scalar(null),
        default: true,
        tag: "tag:yaml.org,2002:null",
        test: /^null$/,
        resolve: () => null,
        stringify: stringifyJSON
      },
      {
        identify: (value) => typeof value === "boolean",
        default: true,
        tag: "tag:yaml.org,2002:bool",
        test: /^true$|^false$/,
        resolve: (str2) => str2 === "true",
        stringify: stringifyJSON
      },
      {
        identify: intIdentify,
        default: true,
        tag: "tag:yaml.org,2002:int",
        test: /^-?(?:0|[1-9][0-9]*)$/,
        resolve: (str2, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str2) : parseInt(str2, 10),
        stringify: ({ value }) => intIdentify(value) ? value.toString() : JSON.stringify(value)
      },
      {
        identify: (value) => typeof value === "number",
        default: true,
        tag: "tag:yaml.org,2002:float",
        test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
        resolve: (str2) => parseFloat(str2),
        stringify: stringifyJSON
      }
    ];
    var jsonError = {
      default: true,
      tag: "",
      test: /^/,
      resolve(str2, onError) {
        onError(`Unresolved plain scalar ${JSON.stringify(str2)}`);
        return str2;
      }
    };
    var schema = [map.map, seq.seq].concat(jsonScalars, jsonError);
    exports.schema = schema;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/binary.js
var require_binary = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/binary.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var node_buffer = __require("buffer");
    var Scalar = require_Scalar();
    var stringifyString = require_stringifyString();
    var binary = {
      identify: (value) => value instanceof Uint8Array,
      // Buffer inherits from Uint8Array
      default: false,
      tag: "tag:yaml.org,2002:binary",
      /**
       * Returns a Buffer in node and an Uint8Array in browsers
       *
       * To use the resulting buffer as an image, you'll want to do something like:
       *
       *   const blob = new Blob([buffer], { type: 'image/jpeg' })
       *   document.querySelector('#photo').src = URL.createObjectURL(blob)
       */
      resolve(src, onError) {
        if (typeof node_buffer.Buffer === "function") {
          return node_buffer.Buffer.from(src, "base64");
        } else if (typeof atob === "function") {
          const str2 = atob(src.replace(/[\n\r]/g, ""));
          const buffer = new Uint8Array(str2.length);
          for (let i = 0; i < str2.length; ++i)
            buffer[i] = str2.charCodeAt(i);
          return buffer;
        } else {
          onError("This environment does not support reading binary tags; either Buffer or atob is required");
          return src;
        }
      },
      stringify({ comment, type, value }, ctx, onComment, onChompKeep) {
        if (!value)
          return "";
        const buf = value;
        let str2;
        if (typeof node_buffer.Buffer === "function") {
          str2 = buf instanceof node_buffer.Buffer ? buf.toString("base64") : node_buffer.Buffer.from(buf.buffer).toString("base64");
        } else if (typeof btoa === "function") {
          let s = "";
          for (let i = 0; i < buf.length; ++i)
            s += String.fromCharCode(buf[i]);
          str2 = btoa(s);
        } else {
          throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
        }
        type ?? (type = Scalar.Scalar.BLOCK_LITERAL);
        if (type !== Scalar.Scalar.QUOTE_DOUBLE) {
          const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
          const n = Math.ceil(str2.length / lineWidth);
          const lines = new Array(n);
          for (let i = 0, o = 0; i < n; ++i, o += lineWidth) {
            lines[i] = str2.substr(o, lineWidth);
          }
          str2 = lines.join(type === Scalar.Scalar.BLOCK_LITERAL ? "\n" : " ");
        }
        return stringifyString.stringifyString({ comment, type, value: str2 }, ctx, onComment, onChompKeep);
      }
    };
    exports.binary = binary;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/pairs.js
var require_pairs = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/pairs.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Pair = require_Pair();
    var Scalar = require_Scalar();
    var YAMLSeq = require_YAMLSeq();
    function resolvePairs(seq, onError) {
      if (identity.isSeq(seq)) {
        for (let i = 0; i < seq.items.length; ++i) {
          let item = seq.items[i];
          if (identity.isPair(item))
            continue;
          else if (identity.isMap(item)) {
            if (item.items.length > 1)
              onError("Each pair must have its own sequence indicator");
            const pair = item.items[0] || new Pair.Pair(new Scalar.Scalar(null));
            if (item.commentBefore)
              pair.key.commentBefore = pair.key.commentBefore ? `${item.commentBefore}
${pair.key.commentBefore}` : item.commentBefore;
            if (item.comment) {
              const cn = pair.value ?? pair.key;
              cn.comment = cn.comment ? `${item.comment}
${cn.comment}` : item.comment;
            }
            item = pair;
          }
          seq.items[i] = identity.isPair(item) ? item : new Pair.Pair(item);
        }
      } else
        onError("Expected a sequence for this tag");
      return seq;
    }
    function createPairs(schema, iterable, ctx) {
      const { replacer } = ctx;
      const pairs2 = new YAMLSeq.YAMLSeq(schema);
      pairs2.tag = "tag:yaml.org,2002:pairs";
      let i = 0;
      if (iterable && Symbol.iterator in Object(iterable))
        for (let it of iterable) {
          if (typeof replacer === "function")
            it = replacer.call(iterable, String(i++), it);
          let key, value;
          if (Array.isArray(it)) {
            if (it.length === 2) {
              key = it[0];
              value = it[1];
            } else
              throw new TypeError(`Expected [key, value] tuple: ${it}`);
          } else if (it && it instanceof Object) {
            const keys = Object.keys(it);
            if (keys.length === 1) {
              key = keys[0];
              value = it[key];
            } else {
              throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
            }
          } else {
            key = it;
          }
          pairs2.items.push(Pair.createPair(key, value, ctx));
        }
      return pairs2;
    }
    var pairs = {
      collection: "seq",
      default: false,
      tag: "tag:yaml.org,2002:pairs",
      resolve: resolvePairs,
      createNode: createPairs
    };
    exports.createPairs = createPairs;
    exports.pairs = pairs;
    exports.resolvePairs = resolvePairs;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/omap.js
var require_omap = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/omap.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var toJS = require_toJS();
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var pairs = require_pairs();
    var YAMLOMap = class _YAMLOMap extends YAMLSeq.YAMLSeq {
      constructor() {
        super();
        this.add = YAMLMap.YAMLMap.prototype.add.bind(this);
        this.delete = YAMLMap.YAMLMap.prototype.delete.bind(this);
        this.get = YAMLMap.YAMLMap.prototype.get.bind(this);
        this.has = YAMLMap.YAMLMap.prototype.has.bind(this);
        this.set = YAMLMap.YAMLMap.prototype.set.bind(this);
        this.tag = _YAMLOMap.tag;
      }
      /**
       * If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
       * but TypeScript won't allow widening the signature of a child method.
       */
      toJSON(_, ctx) {
        if (!ctx)
          return super.toJSON(_);
        const map = /* @__PURE__ */ new Map();
        if (ctx?.onCreate)
          ctx.onCreate(map);
        for (const pair of this.items) {
          let key, value;
          if (identity.isPair(pair)) {
            key = toJS.toJS(pair.key, "", ctx);
            value = toJS.toJS(pair.value, key, ctx);
          } else {
            key = toJS.toJS(pair, "", ctx);
          }
          if (map.has(key))
            throw new Error("Ordered maps must not include duplicate keys");
          map.set(key, value);
        }
        return map;
      }
      static from(schema, iterable, ctx) {
        const pairs$1 = pairs.createPairs(schema, iterable, ctx);
        const omap2 = new this();
        omap2.items = pairs$1.items;
        return omap2;
      }
    };
    YAMLOMap.tag = "tag:yaml.org,2002:omap";
    var omap = {
      collection: "seq",
      identify: (value) => value instanceof Map,
      nodeClass: YAMLOMap,
      default: false,
      tag: "tag:yaml.org,2002:omap",
      resolve(seq, onError) {
        const pairs$1 = pairs.resolvePairs(seq, onError);
        const seenKeys = [];
        for (const { key } of pairs$1.items) {
          if (identity.isScalar(key)) {
            if (seenKeys.includes(key.value)) {
              onError(`Ordered maps must not include duplicate keys: ${key.value}`);
            } else {
              seenKeys.push(key.value);
            }
          }
        }
        return Object.assign(new YAMLOMap(), pairs$1);
      },
      createNode: (schema, iterable, ctx) => YAMLOMap.from(schema, iterable, ctx)
    };
    exports.YAMLOMap = YAMLOMap;
    exports.omap = omap;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/bool.js
var require_bool2 = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/bool.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    function boolStringify({ value, source }, ctx) {
      const boolObj = value ? trueTag : falseTag;
      if (source && boolObj.test.test(source))
        return source;
      return value ? ctx.options.trueStr : ctx.options.falseStr;
    }
    var trueTag = {
      identify: (value) => value === true,
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
      resolve: () => new Scalar.Scalar(true),
      stringify: boolStringify
    };
    var falseTag = {
      identify: (value) => value === false,
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:N|n|[Nn]o|NO|[Ff]alse|FALSE|[Oo]ff|OFF)$/,
      resolve: () => new Scalar.Scalar(false),
      stringify: boolStringify
    };
    exports.falseTag = falseTag;
    exports.trueTag = trueTag;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/float.js
var require_float2 = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/float.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    var stringifyNumber = require_stringifyNumber();
    var floatNaN = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: (str2) => str2.slice(-3).toLowerCase() === "nan" ? NaN : str2[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "EXP",
      test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
      resolve: (str2) => parseFloat(str2.replace(/_/g, "")),
      stringify(node) {
        const num = Number(node.value);
        return isFinite(num) ? num.toExponential() : stringifyNumber.stringifyNumber(node);
      }
    };
    var float = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*$/,
      resolve(str2) {
        const node = new Scalar.Scalar(parseFloat(str2.replace(/_/g, "")));
        const dot = str2.indexOf(".");
        if (dot !== -1) {
          const f = str2.substring(dot + 1).replace(/_/g, "");
          if (f[f.length - 1] === "0")
            node.minFractionDigits = f.length;
        }
        return node;
      },
      stringify: stringifyNumber.stringifyNumber
    };
    exports.float = float;
    exports.floatExp = floatExp;
    exports.floatNaN = floatNaN;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/int.js
var require_int2 = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/int.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var stringifyNumber = require_stringifyNumber();
    var intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
    function intResolve(str2, offset, radix, { intAsBigInt }) {
      const sign = str2[0];
      if (sign === "-" || sign === "+")
        offset += 1;
      str2 = str2.substring(offset).replace(/_/g, "");
      if (intAsBigInt) {
        switch (radix) {
          case 2:
            str2 = `0b${str2}`;
            break;
          case 8:
            str2 = `0o${str2}`;
            break;
          case 16:
            str2 = `0x${str2}`;
            break;
        }
        const n2 = BigInt(str2);
        return sign === "-" ? BigInt(-1) * n2 : n2;
      }
      const n = parseInt(str2, radix);
      return sign === "-" ? -1 * n : n;
    }
    function intStringify(node, radix, prefix) {
      const { value } = node;
      if (intIdentify(value)) {
        const str2 = value.toString(radix);
        return value < 0 ? "-" + prefix + str2.substr(1) : prefix + str2;
      }
      return stringifyNumber.stringifyNumber(node);
    }
    var intBin = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "BIN",
      test: /^[-+]?0b[0-1_]+$/,
      resolve: (str2, _onError, opt) => intResolve(str2, 2, 2, opt),
      stringify: (node) => intStringify(node, 2, "0b")
    };
    var intOct = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "OCT",
      test: /^[-+]?0[0-7_]+$/,
      resolve: (str2, _onError, opt) => intResolve(str2, 1, 8, opt),
      stringify: (node) => intStringify(node, 8, "0")
    };
    var int = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      test: /^[-+]?[0-9][0-9_]*$/,
      resolve: (str2, _onError, opt) => intResolve(str2, 0, 10, opt),
      stringify: stringifyNumber.stringifyNumber
    };
    var intHex = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "HEX",
      test: /^[-+]?0x[0-9a-fA-F_]+$/,
      resolve: (str2, _onError, opt) => intResolve(str2, 2, 16, opt),
      stringify: (node) => intStringify(node, 16, "0x")
    };
    exports.int = int;
    exports.intBin = intBin;
    exports.intHex = intHex;
    exports.intOct = intOct;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/set.js
var require_set = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/set.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Pair = require_Pair();
    var YAMLMap = require_YAMLMap();
    var YAMLSet = class _YAMLSet extends YAMLMap.YAMLMap {
      constructor(schema) {
        super(schema);
        this.tag = _YAMLSet.tag;
      }
      add(key) {
        let pair;
        if (identity.isPair(key))
          pair = key;
        else if (key && typeof key === "object" && "key" in key && "value" in key && key.value === null)
          pair = new Pair.Pair(key.key, null);
        else
          pair = new Pair.Pair(key, null);
        const prev = YAMLMap.findPair(this.items, pair.key);
        if (!prev)
          this.items.push(pair);
      }
      /**
       * If `keepPair` is `true`, returns the Pair matching `key`.
       * Otherwise, returns the value of that Pair's key.
       */
      get(key, keepPair) {
        const pair = YAMLMap.findPair(this.items, key);
        return !keepPair && identity.isPair(pair) ? identity.isScalar(pair.key) ? pair.key.value : pair.key : pair;
      }
      set(key, value) {
        if (typeof value !== "boolean")
          throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
        const prev = YAMLMap.findPair(this.items, key);
        if (prev && !value) {
          this.items.splice(this.items.indexOf(prev), 1);
        } else if (!prev && value) {
          this.items.push(new Pair.Pair(key));
        }
      }
      toJSON(_, ctx) {
        return super.toJSON(_, ctx, Set);
      }
      toString(ctx, onComment, onChompKeep) {
        if (!ctx)
          return JSON.stringify(this);
        if (this.hasAllNullValues(true))
          return super.toString(Object.assign({}, ctx, { allNullValues: true }), onComment, onChompKeep);
        else
          throw new Error("Set items must all have null values");
      }
      static from(schema, iterable, ctx) {
        const { replacer } = ctx;
        const set2 = new this(schema);
        if (iterable && Symbol.iterator in Object(iterable))
          for (let value of iterable) {
            if (typeof replacer === "function")
              value = replacer.call(iterable, value, value);
            set2.items.push(Pair.createPair(value, null, ctx));
          }
        return set2;
      }
    };
    YAMLSet.tag = "tag:yaml.org,2002:set";
    var set = {
      collection: "map",
      identify: (value) => value instanceof Set,
      nodeClass: YAMLSet,
      default: false,
      tag: "tag:yaml.org,2002:set",
      createNode: (schema, iterable, ctx) => YAMLSet.from(schema, iterable, ctx),
      resolve(map, onError) {
        if (identity.isMap(map)) {
          if (map.hasAllNullValues(true))
            return Object.assign(new YAMLSet(), map);
          else
            onError("Set items must all have null values");
        } else
          onError("Expected a mapping for this tag");
        return map;
      }
    };
    exports.YAMLSet = YAMLSet;
    exports.set = set;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/timestamp.js
var require_timestamp = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/timestamp.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var stringifyNumber = require_stringifyNumber();
    function parseSexagesimal(str2, asBigInt) {
      const sign = str2[0];
      const parts = sign === "-" || sign === "+" ? str2.substring(1) : str2;
      const num = (n) => asBigInt ? BigInt(n) : Number(n);
      const res = parts.replace(/_/g, "").split(":").reduce((res2, p) => res2 * num(60) + num(p), num(0));
      return sign === "-" ? num(-1) * res : res;
    }
    function stringifySexagesimal(node) {
      let { value } = node;
      let num = (n) => n;
      if (typeof value === "bigint")
        num = (n) => BigInt(n);
      else if (isNaN(value) || !isFinite(value))
        return stringifyNumber.stringifyNumber(node);
      let sign = "";
      if (value < 0) {
        sign = "-";
        value *= num(-1);
      }
      const _60 = num(60);
      const parts = [value % _60];
      if (value < 60) {
        parts.unshift(0);
      } else {
        value = (value - parts[0]) / _60;
        parts.unshift(value % _60);
        if (value >= 60) {
          value = (value - parts[0]) / _60;
          parts.unshift(value);
        }
      }
      return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
    }
    var intTime = {
      identify: (value) => typeof value === "bigint" || Number.isInteger(value),
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "TIME",
      test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
      resolve: (str2, _onError, { intAsBigInt }) => parseSexagesimal(str2, intAsBigInt),
      stringify: stringifySexagesimal
    };
    var floatTime = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "TIME",
      test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
      resolve: (str2) => parseSexagesimal(str2, false),
      stringify: stringifySexagesimal
    };
    var timestamp = {
      identify: (value) => value instanceof Date,
      default: true,
      tag: "tag:yaml.org,2002:timestamp",
      // If the time zone is omitted, the timestamp is assumed to be specified in UTC. The time part
      // may be omitted altogether, resulting in a date format. In such a case, the time part is
      // assumed to be 00:00:00Z (start of day, UTC).
      test: RegExp("^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?:(?:t|T|[ \\t]+)([0-9]{1,2}):([0-9]{1,2}):([0-9]{1,2}(\\.[0-9]+)?)(?:[ \\t]*(Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?$"),
      resolve(str2) {
        const match = str2.match(timestamp.test);
        if (!match)
          throw new Error("!!timestamp expects a date, starting with yyyy-mm-dd");
        const [, year, month, day, hour, minute, second] = match.map(Number);
        const millisec = match[7] ? Number((match[7] + "00").substr(1, 3)) : 0;
        let date = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0, millisec);
        const tz = match[8];
        if (tz && tz !== "Z") {
          let d = parseSexagesimal(tz, false);
          if (Math.abs(d) < 30)
            d *= 60;
          date -= 6e4 * d;
        }
        return new Date(date);
      },
      stringify: ({ value }) => value?.toISOString().replace(/(T00:00:00)?\.000Z$/, "") ?? ""
    };
    exports.floatTime = floatTime;
    exports.intTime = intTime;
    exports.timestamp = timestamp;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/schema.js
var require_schema3 = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/schema.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var map = require_map();
    var _null = require_null();
    var seq = require_seq();
    var string = require_string();
    var binary = require_binary();
    var bool = require_bool2();
    var float = require_float2();
    var int = require_int2();
    var merge = require_merge();
    var omap = require_omap();
    var pairs = require_pairs();
    var set = require_set();
    var timestamp = require_timestamp();
    var schema = [
      map.map,
      seq.seq,
      string.string,
      _null.nullTag,
      bool.trueTag,
      bool.falseTag,
      int.intBin,
      int.intOct,
      int.int,
      int.intHex,
      float.floatNaN,
      float.floatExp,
      float.float,
      binary.binary,
      merge.merge,
      omap.omap,
      pairs.pairs,
      set.set,
      timestamp.intTime,
      timestamp.floatTime,
      timestamp.timestamp
    ];
    exports.schema = schema;
  }
});

// node_modules/yaml/dist/schema/tags.js
var require_tags = __commonJS({
  "node_modules/yaml/dist/schema/tags.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var map = require_map();
    var _null = require_null();
    var seq = require_seq();
    var string = require_string();
    var bool = require_bool();
    var float = require_float();
    var int = require_int();
    var schema = require_schema();
    var schema$1 = require_schema2();
    var binary = require_binary();
    var merge = require_merge();
    var omap = require_omap();
    var pairs = require_pairs();
    var schema$2 = require_schema3();
    var set = require_set();
    var timestamp = require_timestamp();
    var schemas = /* @__PURE__ */ new Map([
      ["core", schema.schema],
      ["failsafe", [map.map, seq.seq, string.string]],
      ["json", schema$1.schema],
      ["yaml11", schema$2.schema],
      ["yaml-1.1", schema$2.schema]
    ]);
    var tagsByName = {
      binary: binary.binary,
      bool: bool.boolTag,
      float: float.float,
      floatExp: float.floatExp,
      floatNaN: float.floatNaN,
      floatTime: timestamp.floatTime,
      int: int.int,
      intHex: int.intHex,
      intOct: int.intOct,
      intTime: timestamp.intTime,
      map: map.map,
      merge: merge.merge,
      null: _null.nullTag,
      omap: omap.omap,
      pairs: pairs.pairs,
      seq: seq.seq,
      set: set.set,
      timestamp: timestamp.timestamp
    };
    var coreKnownTags = {
      "tag:yaml.org,2002:binary": binary.binary,
      "tag:yaml.org,2002:merge": merge.merge,
      "tag:yaml.org,2002:omap": omap.omap,
      "tag:yaml.org,2002:pairs": pairs.pairs,
      "tag:yaml.org,2002:set": set.set,
      "tag:yaml.org,2002:timestamp": timestamp.timestamp
    };
    function getTags(customTags, schemaName, addMergeTag) {
      const schemaTags = schemas.get(schemaName);
      if (schemaTags && !customTags) {
        return addMergeTag && !schemaTags.includes(merge.merge) ? schemaTags.concat(merge.merge) : schemaTags.slice();
      }
      let tags = schemaTags;
      if (!tags) {
        if (Array.isArray(customTags))
          tags = [];
        else {
          const keys = Array.from(schemas.keys()).filter((key) => key !== "yaml11").map((key) => JSON.stringify(key)).join(", ");
          throw new Error(`Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`);
        }
      }
      if (Array.isArray(customTags)) {
        for (const tag of customTags)
          tags = tags.concat(tag);
      } else if (typeof customTags === "function") {
        tags = customTags(tags.slice());
      }
      if (addMergeTag)
        tags = tags.concat(merge.merge);
      return tags.reduce((tags2, tag) => {
        const tagObj = typeof tag === "string" ? tagsByName[tag] : tag;
        if (!tagObj) {
          const tagName = JSON.stringify(tag);
          const keys = Object.keys(tagsByName).map((key) => JSON.stringify(key)).join(", ");
          throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`);
        }
        if (!tags2.includes(tagObj))
          tags2.push(tagObj);
        return tags2;
      }, []);
    }
    exports.coreKnownTags = coreKnownTags;
    exports.getTags = getTags;
  }
});

// node_modules/yaml/dist/schema/Schema.js
var require_Schema = __commonJS({
  "node_modules/yaml/dist/schema/Schema.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var map = require_map();
    var seq = require_seq();
    var string = require_string();
    var tags = require_tags();
    var sortMapEntriesByKey = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    var Schema = class _Schema {
      constructor({ compat, customTags, merge, resolveKnownTags, schema, sortMapEntries, toStringDefaults }) {
        this.compat = Array.isArray(compat) ? tags.getTags(compat, "compat") : compat ? tags.getTags(null, compat) : null;
        this.name = typeof schema === "string" && schema || "core";
        this.knownTags = resolveKnownTags ? tags.coreKnownTags : {};
        this.tags = tags.getTags(customTags, this.name, merge);
        this.toStringOptions = toStringDefaults ?? null;
        Object.defineProperty(this, identity.MAP, { value: map.map });
        Object.defineProperty(this, identity.SCALAR, { value: string.string });
        Object.defineProperty(this, identity.SEQ, { value: seq.seq });
        this.sortMapEntries = typeof sortMapEntries === "function" ? sortMapEntries : sortMapEntries === true ? sortMapEntriesByKey : null;
      }
      clone() {
        const copy = Object.create(_Schema.prototype, Object.getOwnPropertyDescriptors(this));
        copy.tags = this.tags.slice();
        return copy;
      }
    };
    exports.Schema = Schema;
  }
});

// node_modules/yaml/dist/stringify/stringifyDocument.js
var require_stringifyDocument = __commonJS({
  "node_modules/yaml/dist/stringify/stringifyDocument.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var stringify = require_stringify();
    var stringifyComment = require_stringifyComment();
    function stringifyDocument(doc, options) {
      const lines = [];
      let hasDirectives = options.directives === true;
      if (options.directives !== false && doc.directives) {
        const dir = doc.directives.toString(doc);
        if (dir) {
          lines.push(dir);
          hasDirectives = true;
        } else if (doc.directives.docStart)
          hasDirectives = true;
      }
      if (hasDirectives)
        lines.push("---");
      const ctx = stringify.createStringifyContext(doc, options);
      const { commentString } = ctx.options;
      if (doc.commentBefore) {
        if (lines.length !== 1)
          lines.unshift("");
        const cs = commentString(doc.commentBefore);
        lines.unshift(stringifyComment.indentComment(cs, ""));
      }
      let chompKeep = false;
      let contentComment = null;
      if (doc.contents) {
        if (identity.isNode(doc.contents)) {
          if (doc.contents.spaceBefore && hasDirectives)
            lines.push("");
          if (doc.contents.commentBefore) {
            const cs = commentString(doc.contents.commentBefore);
            lines.push(stringifyComment.indentComment(cs, ""));
          }
          ctx.forceBlockIndent = !!doc.comment;
          contentComment = doc.contents.comment;
        }
        const onChompKeep = contentComment ? void 0 : () => chompKeep = true;
        let body = stringify.stringify(doc.contents, ctx, () => contentComment = null, onChompKeep);
        if (contentComment)
          body += stringifyComment.lineComment(body, "", commentString(contentComment));
        if ((body[0] === "|" || body[0] === ">") && lines[lines.length - 1] === "---") {
          lines[lines.length - 1] = `--- ${body}`;
        } else
          lines.push(body);
      } else {
        lines.push(stringify.stringify(doc.contents, ctx));
      }
      if (doc.directives?.docEnd) {
        if (doc.comment) {
          const cs = commentString(doc.comment);
          if (cs.includes("\n")) {
            lines.push("...");
            lines.push(stringifyComment.indentComment(cs, ""));
          } else {
            lines.push(`... ${cs}`);
          }
        } else {
          lines.push("...");
        }
      } else {
        let dc = doc.comment;
        if (dc && chompKeep)
          dc = dc.replace(/^\n+/, "");
        if (dc) {
          if ((!chompKeep || contentComment) && lines[lines.length - 1] !== "")
            lines.push("");
          lines.push(stringifyComment.indentComment(commentString(dc), ""));
        }
      }
      return lines.join("\n") + "\n";
    }
    exports.stringifyDocument = stringifyDocument;
  }
});

// node_modules/yaml/dist/doc/Document.js
var require_Document = __commonJS({
  "node_modules/yaml/dist/doc/Document.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Alias = require_Alias();
    var Collection = require_Collection();
    var identity = require_identity();
    var Pair = require_Pair();
    var toJS = require_toJS();
    var Schema = require_Schema();
    var stringifyDocument = require_stringifyDocument();
    var anchors = require_anchors();
    var applyReviver = require_applyReviver();
    var createNode = require_createNode();
    var directives = require_directives();
    var Document = class _Document {
      constructor(value, replacer, options) {
        this.commentBefore = null;
        this.comment = null;
        this.errors = [];
        this.warnings = [];
        Object.defineProperty(this, identity.NODE_TYPE, { value: identity.DOC });
        let _replacer = null;
        if (typeof replacer === "function" || Array.isArray(replacer)) {
          _replacer = replacer;
        } else if (options === void 0 && replacer) {
          options = replacer;
          replacer = void 0;
        }
        const opt = Object.assign({
          intAsBigInt: false,
          keepSourceTokens: false,
          logLevel: "warn",
          prettyErrors: true,
          strict: true,
          stringKeys: false,
          uniqueKeys: true,
          version: "1.2"
        }, options);
        this.options = opt;
        let { version } = opt;
        if (options?._directives) {
          this.directives = options._directives.atDocument();
          if (this.directives.yaml.explicit)
            version = this.directives.yaml.version;
        } else
          this.directives = new directives.Directives({ version });
        this.setSchema(version, options);
        this.contents = value === void 0 ? null : this.createNode(value, _replacer, options);
      }
      /**
       * Create a deep copy of this Document and its contents.
       *
       * Custom Node values that inherit from `Object` still refer to their original instances.
       */
      clone() {
        const copy = Object.create(_Document.prototype, {
          [identity.NODE_TYPE]: { value: identity.DOC }
        });
        copy.commentBefore = this.commentBefore;
        copy.comment = this.comment;
        copy.errors = this.errors.slice();
        copy.warnings = this.warnings.slice();
        copy.options = Object.assign({}, this.options);
        if (this.directives)
          copy.directives = this.directives.clone();
        copy.schema = this.schema.clone();
        copy.contents = identity.isNode(this.contents) ? this.contents.clone(copy.schema) : this.contents;
        if (this.range)
          copy.range = this.range.slice();
        return copy;
      }
      /** Adds a value to the document. */
      add(value) {
        if (assertCollection(this.contents))
          this.contents.add(value);
      }
      /** Adds a value to the document. */
      addIn(path, value) {
        if (assertCollection(this.contents))
          this.contents.addIn(path, value);
      }
      /**
       * Create a new `Alias` node, ensuring that the target `node` has the required anchor.
       *
       * If `node` already has an anchor, `name` is ignored.
       * Otherwise, the `node.anchor` value will be set to `name`,
       * or if an anchor with that name is already present in the document,
       * `name` will be used as a prefix for a new unique anchor.
       * If `name` is undefined, the generated anchor will use 'a' as a prefix.
       */
      createAlias(node, name) {
        if (!node.anchor) {
          const prev = anchors.anchorNames(this);
          node.anchor = // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
          !name || prev.has(name) ? anchors.findNewAnchor(name || "a", prev) : name;
        }
        return new Alias.Alias(node.anchor);
      }
      createNode(value, replacer, options) {
        let _replacer = void 0;
        if (typeof replacer === "function") {
          value = replacer.call({ "": value }, "", value);
          _replacer = replacer;
        } else if (Array.isArray(replacer)) {
          const keyToStr = (v) => typeof v === "number" || v instanceof String || v instanceof Number;
          const asStr2 = replacer.filter(keyToStr).map(String);
          if (asStr2.length > 0)
            replacer = replacer.concat(asStr2);
          _replacer = replacer;
        } else if (options === void 0 && replacer) {
          options = replacer;
          replacer = void 0;
        }
        const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options ?? {};
        const { onAnchor, setAnchors, sourceObjects } = anchors.createNodeAnchors(
          this,
          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
          anchorPrefix || "a"
        );
        const ctx = {
          aliasDuplicateObjects: aliasDuplicateObjects ?? true,
          keepUndefined: keepUndefined ?? false,
          onAnchor,
          onTagObj,
          replacer: _replacer,
          schema: this.schema,
          sourceObjects
        };
        const node = createNode.createNode(value, tag, ctx);
        if (flow && identity.isCollection(node))
          node.flow = true;
        setAnchors();
        return node;
      }
      /**
       * Convert a key and a value into a `Pair` using the current schema,
       * recursively wrapping all values as `Scalar` or `Collection` nodes.
       */
      createPair(key, value, options = {}) {
        const k = this.createNode(key, null, options);
        const v = this.createNode(value, null, options);
        return new Pair.Pair(k, v);
      }
      /**
       * Removes a value from the document.
       * @returns `true` if the item was found and removed.
       */
      delete(key) {
        return assertCollection(this.contents) ? this.contents.delete(key) : false;
      }
      /**
       * Removes a value from the document.
       * @returns `true` if the item was found and removed.
       */
      deleteIn(path) {
        if (Collection.isEmptyPath(path)) {
          if (this.contents == null)
            return false;
          this.contents = null;
          return true;
        }
        return assertCollection(this.contents) ? this.contents.deleteIn(path) : false;
      }
      /**
       * Returns item at `key`, or `undefined` if not found. By default unwraps
       * scalar values from their surrounding node; to disable set `keepScalar` to
       * `true` (collections are always returned intact).
       */
      get(key, keepScalar) {
        return identity.isCollection(this.contents) ? this.contents.get(key, keepScalar) : void 0;
      }
      /**
       * Returns item at `path`, or `undefined` if not found. By default unwraps
       * scalar values from their surrounding node; to disable set `keepScalar` to
       * `true` (collections are always returned intact).
       */
      getIn(path, keepScalar) {
        if (Collection.isEmptyPath(path))
          return !keepScalar && identity.isScalar(this.contents) ? this.contents.value : this.contents;
        return identity.isCollection(this.contents) ? this.contents.getIn(path, keepScalar) : void 0;
      }
      /**
       * Checks if the document includes a value with the key `key`.
       */
      has(key) {
        return identity.isCollection(this.contents) ? this.contents.has(key) : false;
      }
      /**
       * Checks if the document includes a value at `path`.
       */
      hasIn(path) {
        if (Collection.isEmptyPath(path))
          return this.contents !== void 0;
        return identity.isCollection(this.contents) ? this.contents.hasIn(path) : false;
      }
      /**
       * Sets a value in this document. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      set(key, value) {
        if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, [key], value);
        } else if (assertCollection(this.contents)) {
          this.contents.set(key, value);
        }
      }
      /**
       * Sets a value in this document. For `!!set`, `value` needs to be a
       * boolean to add/remove the item from the set.
       */
      setIn(path, value) {
        if (Collection.isEmptyPath(path)) {
          this.contents = value;
        } else if (this.contents == null) {
          this.contents = Collection.collectionFromPath(this.schema, Array.from(path), value);
        } else if (assertCollection(this.contents)) {
          this.contents.setIn(path, value);
        }
      }
      /**
       * Change the YAML version and schema used by the document.
       * A `null` version disables support for directives, explicit tags, anchors, and aliases.
       * It also requires the `schema` option to be given as a `Schema` instance value.
       *
       * Overrides all previously set schema options.
       */
      setSchema(version, options = {}) {
        if (typeof version === "number")
          version = String(version);
        let opt;
        switch (version) {
          case "1.1":
            if (this.directives)
              this.directives.yaml.version = "1.1";
            else
              this.directives = new directives.Directives({ version: "1.1" });
            opt = { resolveKnownTags: false, schema: "yaml-1.1" };
            break;
          case "1.2":
          case "next":
            if (this.directives)
              this.directives.yaml.version = version;
            else
              this.directives = new directives.Directives({ version });
            opt = { resolveKnownTags: true, schema: "core" };
            break;
          case null:
            if (this.directives)
              delete this.directives;
            opt = null;
            break;
          default: {
            const sv = JSON.stringify(version);
            throw new Error(`Expected '1.1', '1.2' or null as first argument, but found: ${sv}`);
          }
        }
        if (options.schema instanceof Object)
          this.schema = options.schema;
        else if (opt)
          this.schema = new Schema.Schema(Object.assign(opt, options));
        else
          throw new Error(`With a null YAML version, the { schema: Schema } option is required`);
      }
      // json & jsonArg are only used from toJSON()
      toJS({ json, jsonArg, mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
        const ctx = {
          anchors: /* @__PURE__ */ new Map(),
          doc: this,
          keep: !json,
          mapAsMap: mapAsMap === true,
          mapKeyWarned: false,
          maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
        };
        const res = toJS.toJS(this.contents, jsonArg ?? "", ctx);
        if (typeof onAnchor === "function")
          for (const { count, res: res2 } of ctx.anchors.values())
            onAnchor(res2, count);
        return typeof reviver === "function" ? applyReviver.applyReviver(reviver, { "": res }, "", res) : res;
      }
      /**
       * A JSON representation of the document `contents`.
       *
       * @param jsonArg Used by `JSON.stringify` to indicate the array index or
       *   property name.
       */
      toJSON(jsonArg, onAnchor) {
        return this.toJS({ json: true, jsonArg, mapAsMap: false, onAnchor });
      }
      /** A YAML representation of the document. */
      toString(options = {}) {
        if (this.errors.length > 0)
          throw new Error("Document with errors cannot be stringified");
        if ("indent" in options && (!Number.isInteger(options.indent) || Number(options.indent) <= 0)) {
          const s = JSON.stringify(options.indent);
          throw new Error(`"indent" option must be a positive integer, not ${s}`);
        }
        return stringifyDocument.stringifyDocument(this, options);
      }
    };
    function assertCollection(contents) {
      if (identity.isCollection(contents))
        return true;
      throw new Error("Expected a YAML collection as document contents");
    }
    exports.Document = Document;
  }
});

// node_modules/yaml/dist/errors.js
var require_errors = __commonJS({
  "node_modules/yaml/dist/errors.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var YAMLError = class extends Error {
      constructor(name, pos, code, message) {
        super();
        this.name = name;
        this.code = code;
        this.message = message;
        this.pos = pos;
      }
    };
    var YAMLParseError = class extends YAMLError {
      constructor(pos, code, message) {
        super("YAMLParseError", pos, code, message);
      }
    };
    var YAMLWarning = class extends YAMLError {
      constructor(pos, code, message) {
        super("YAMLWarning", pos, code, message);
      }
    };
    var prettifyError = (src, lc) => (error) => {
      if (error.pos[0] === -1)
        return;
      error.linePos = error.pos.map((pos) => lc.linePos(pos));
      const { line, col } = error.linePos[0];
      error.message += ` at line ${line}, column ${col}`;
      let ci = col - 1;
      let lineStr = src.substring(lc.lineStarts[line - 1], lc.lineStarts[line]).replace(/[\n\r]+$/, "");
      if (ci >= 60 && lineStr.length > 80) {
        const trimStart = Math.min(ci - 39, lineStr.length - 79);
        lineStr = "\u2026" + lineStr.substring(trimStart);
        ci -= trimStart - 1;
      }
      if (lineStr.length > 80)
        lineStr = lineStr.substring(0, 79) + "\u2026";
      if (line > 1 && /^ *$/.test(lineStr.substring(0, ci))) {
        let prev = src.substring(lc.lineStarts[line - 2], lc.lineStarts[line - 1]);
        if (prev.length > 80)
          prev = prev.substring(0, 79) + "\u2026\n";
        lineStr = prev + lineStr;
      }
      if (/[^ ]/.test(lineStr)) {
        let count = 1;
        const end = error.linePos[1];
        if (end?.line === line && end.col > col) {
          count = Math.max(1, Math.min(end.col - col, 80 - ci));
        }
        const pointer = " ".repeat(ci) + "^".repeat(count);
        error.message += `:

${lineStr}
${pointer}
`;
      }
    };
    exports.YAMLError = YAMLError;
    exports.YAMLParseError = YAMLParseError;
    exports.YAMLWarning = YAMLWarning;
    exports.prettifyError = prettifyError;
  }
});

// node_modules/yaml/dist/compose/resolve-props.js
var require_resolve_props = __commonJS({
  "node_modules/yaml/dist/compose/resolve-props.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    function resolveProps(tokens, { flow, indicator, next, offset, onError, parentIndent, startOnNewline }) {
      let spaceBefore = false;
      let atNewline = startOnNewline;
      let hasSpace = startOnNewline;
      let comment = "";
      let commentSep = "";
      let hasNewline = false;
      let reqSpace = false;
      let tab = null;
      let anchor = null;
      let tag = null;
      let newlineAfterProp = null;
      let comma = null;
      let found = null;
      let start = null;
      for (const token of tokens) {
        if (reqSpace) {
          if (token.type !== "space" && token.type !== "newline" && token.type !== "comma")
            onError(token.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
          reqSpace = false;
        }
        if (tab) {
          if (atNewline && token.type !== "comment" && token.type !== "newline") {
            onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
          }
          tab = null;
        }
        switch (token.type) {
          case "space":
            if (!flow && (indicator !== "doc-start" || next?.type !== "flow-collection") && token.source.includes("	")) {
              tab = token;
            }
            hasSpace = true;
            break;
          case "comment": {
            if (!hasSpace)
              onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
            const cb = token.source.substring(1) || " ";
            if (!comment)
              comment = cb;
            else
              comment += commentSep + cb;
            commentSep = "";
            atNewline = false;
            break;
          }
          case "newline":
            if (atNewline) {
              if (comment)
                comment += token.source;
              else if (!found || indicator !== "seq-item-ind")
                spaceBefore = true;
            } else
              commentSep += token.source;
            atNewline = true;
            hasNewline = true;
            if (anchor || tag)
              newlineAfterProp = token;
            hasSpace = true;
            break;
          case "anchor":
            if (anchor)
              onError(token, "MULTIPLE_ANCHORS", "A node can have at most one anchor");
            if (token.source.endsWith(":"))
              onError(token.offset + token.source.length - 1, "BAD_ALIAS", "Anchor ending in : is ambiguous", true);
            anchor = token;
            start ?? (start = token.offset);
            atNewline = false;
            hasSpace = false;
            reqSpace = true;
            break;
          case "tag": {
            if (tag)
              onError(token, "MULTIPLE_TAGS", "A node can have at most one tag");
            tag = token;
            start ?? (start = token.offset);
            atNewline = false;
            hasSpace = false;
            reqSpace = true;
            break;
          }
          case indicator:
            if (anchor || tag)
              onError(token, "BAD_PROP_ORDER", `Anchors and tags must be after the ${token.source} indicator`);
            if (found)
              onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.source} in ${flow ?? "collection"}`);
            found = token;
            atNewline = indicator === "seq-item-ind" || indicator === "explicit-key-ind";
            hasSpace = false;
            break;
          case "comma":
            if (flow) {
              if (comma)
                onError(token, "UNEXPECTED_TOKEN", `Unexpected , in ${flow}`);
              comma = token;
              atNewline = false;
              hasSpace = false;
              break;
            }
          // else fallthrough
          default:
            onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.type} token`);
            atNewline = false;
            hasSpace = false;
        }
      }
      const last = tokens[tokens.length - 1];
      const end = last ? last.offset + last.source.length : offset;
      if (reqSpace && next && next.type !== "space" && next.type !== "newline" && next.type !== "comma" && (next.type !== "scalar" || next.source !== "")) {
        onError(next.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
      }
      if (tab && (atNewline && tab.indent <= parentIndent || next?.type === "block-map" || next?.type === "block-seq"))
        onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
      return {
        comma,
        found,
        spaceBefore,
        comment,
        hasNewline,
        anchor,
        tag,
        newlineAfterProp,
        end,
        start: start ?? end
      };
    }
    exports.resolveProps = resolveProps;
  }
});

// node_modules/yaml/dist/compose/util-contains-newline.js
var require_util_contains_newline = __commonJS({
  "node_modules/yaml/dist/compose/util-contains-newline.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    function containsNewline(key) {
      if (!key)
        return null;
      switch (key.type) {
        case "alias":
        case "scalar":
        case "double-quoted-scalar":
        case "single-quoted-scalar":
          if (key.source.includes("\n"))
            return true;
          if (key.end) {
            for (const st of key.end)
              if (st.type === "newline")
                return true;
          }
          return false;
        case "flow-collection":
          for (const it of key.items) {
            for (const st of it.start)
              if (st.type === "newline")
                return true;
            if (it.sep) {
              for (const st of it.sep)
                if (st.type === "newline")
                  return true;
            }
            if (containsNewline(it.key) || containsNewline(it.value))
              return true;
          }
          return false;
        default:
          return true;
      }
    }
    exports.containsNewline = containsNewline;
  }
});

// node_modules/yaml/dist/compose/util-flow-indent-check.js
var require_util_flow_indent_check = __commonJS({
  "node_modules/yaml/dist/compose/util-flow-indent-check.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var utilContainsNewline = require_util_contains_newline();
    function flowIndentCheck(indent, fc, onError) {
      if (fc?.type === "flow-collection") {
        const end = fc.end[0];
        if (end.indent === indent && (end.source === "]" || end.source === "}") && utilContainsNewline.containsNewline(fc)) {
          const msg = "Flow end indicator should be more indented than parent";
          onError(end, "BAD_INDENT", msg, true);
        }
      }
    }
    exports.flowIndentCheck = flowIndentCheck;
  }
});

// node_modules/yaml/dist/compose/util-map-includes.js
var require_util_map_includes = __commonJS({
  "node_modules/yaml/dist/compose/util-map-includes.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    function mapIncludes(ctx, items, search) {
      const { uniqueKeys } = ctx.options;
      if (uniqueKeys === false)
        return false;
      const isEqual = typeof uniqueKeys === "function" ? uniqueKeys : (a, b) => a === b || identity.isScalar(a) && identity.isScalar(b) && a.value === b.value;
      return items.some((pair) => isEqual(pair.key, search));
    }
    exports.mapIncludes = mapIncludes;
  }
});

// node_modules/yaml/dist/compose/resolve-block-map.js
var require_resolve_block_map = __commonJS({
  "node_modules/yaml/dist/compose/resolve-block-map.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Pair = require_Pair();
    var YAMLMap = require_YAMLMap();
    var resolveProps = require_resolve_props();
    var utilContainsNewline = require_util_contains_newline();
    var utilFlowIndentCheck = require_util_flow_indent_check();
    var utilMapIncludes = require_util_map_includes();
    var startColMsg = "All mapping items must start at the same column";
    function resolveBlockMap({ composeNode, composeEmptyNode }, ctx, bm, onError, tag) {
      const NodeClass = tag?.nodeClass ?? YAMLMap.YAMLMap;
      const map = new NodeClass(ctx.schema);
      if (ctx.atRoot)
        ctx.atRoot = false;
      let offset = bm.offset;
      let commentEnd = null;
      for (const collItem of bm.items) {
        const { start, key, sep, value } = collItem;
        const keyProps = resolveProps.resolveProps(start, {
          indicator: "explicit-key-ind",
          next: key ?? sep?.[0],
          offset,
          onError,
          parentIndent: bm.indent,
          startOnNewline: true
        });
        const implicitKey = !keyProps.found;
        if (implicitKey) {
          if (key) {
            if (key.type === "block-seq")
              onError(offset, "BLOCK_AS_IMPLICIT_KEY", "A block sequence may not be used as an implicit map key");
            else if ("indent" in key && key.indent !== bm.indent)
              onError(offset, "BAD_INDENT", startColMsg);
          }
          if (!keyProps.anchor && !keyProps.tag && !sep) {
            commentEnd = keyProps.end;
            if (keyProps.comment) {
              if (map.comment)
                map.comment += "\n" + keyProps.comment;
              else
                map.comment = keyProps.comment;
            }
            continue;
          }
          if (keyProps.newlineAfterProp || utilContainsNewline.containsNewline(key)) {
            onError(key ?? start[start.length - 1], "MULTILINE_IMPLICIT_KEY", "Implicit keys need to be on a single line");
          }
        } else if (keyProps.found?.indent !== bm.indent) {
          onError(offset, "BAD_INDENT", startColMsg);
        }
        ctx.atKey = true;
        const keyStart = keyProps.end;
        const keyNode = key ? composeNode(ctx, key, keyProps, onError) : composeEmptyNode(ctx, keyStart, start, null, keyProps, onError);
        if (ctx.schema.compat)
          utilFlowIndentCheck.flowIndentCheck(bm.indent, key, onError);
        ctx.atKey = false;
        if (utilMapIncludes.mapIncludes(ctx, map.items, keyNode))
          onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
        const valueProps = resolveProps.resolveProps(sep ?? [], {
          indicator: "map-value-ind",
          next: value,
          offset: keyNode.range[2],
          onError,
          parentIndent: bm.indent,
          startOnNewline: !key || key.type === "block-scalar"
        });
        offset = valueProps.end;
        if (valueProps.found) {
          if (implicitKey) {
            if (value?.type === "block-map" && !valueProps.hasNewline)
              onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
            if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024)
              onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
          }
          const valueNode = value ? composeNode(ctx, value, valueProps, onError) : composeEmptyNode(ctx, offset, sep, null, valueProps, onError);
          if (ctx.schema.compat)
            utilFlowIndentCheck.flowIndentCheck(bm.indent, value, onError);
          offset = valueNode.range[2];
          const pair = new Pair.Pair(keyNode, valueNode);
          if (ctx.options.keepSourceTokens)
            pair.srcToken = collItem;
          map.items.push(pair);
        } else {
          if (implicitKey)
            onError(keyNode.range, "MISSING_CHAR", "Implicit map keys need to be followed by map values");
          if (valueProps.comment) {
            if (keyNode.comment)
              keyNode.comment += "\n" + valueProps.comment;
            else
              keyNode.comment = valueProps.comment;
          }
          const pair = new Pair.Pair(keyNode);
          if (ctx.options.keepSourceTokens)
            pair.srcToken = collItem;
          map.items.push(pair);
        }
      }
      if (commentEnd && commentEnd < offset)
        onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
      map.range = [bm.offset, offset, commentEnd ?? offset];
      return map;
    }
    exports.resolveBlockMap = resolveBlockMap;
  }
});

// node_modules/yaml/dist/compose/resolve-block-seq.js
var require_resolve_block_seq = __commonJS({
  "node_modules/yaml/dist/compose/resolve-block-seq.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var YAMLSeq = require_YAMLSeq();
    var resolveProps = require_resolve_props();
    var utilFlowIndentCheck = require_util_flow_indent_check();
    function resolveBlockSeq({ composeNode, composeEmptyNode }, ctx, bs, onError, tag) {
      const NodeClass = tag?.nodeClass ?? YAMLSeq.YAMLSeq;
      const seq = new NodeClass(ctx.schema);
      if (ctx.atRoot)
        ctx.atRoot = false;
      if (ctx.atKey)
        ctx.atKey = false;
      let offset = bs.offset;
      let commentEnd = null;
      for (const { start, value } of bs.items) {
        const props = resolveProps.resolveProps(start, {
          indicator: "seq-item-ind",
          next: value,
          offset,
          onError,
          parentIndent: bs.indent,
          startOnNewline: true
        });
        if (!props.found) {
          if (props.anchor || props.tag || value) {
            if (value?.type === "block-seq")
              onError(props.end, "BAD_INDENT", "All sequence items must start at the same column");
            else
              onError(offset, "MISSING_CHAR", "Sequence item without - indicator");
          } else {
            commentEnd = props.end;
            if (props.comment)
              seq.comment = props.comment;
            continue;
          }
        }
        const node = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
        if (ctx.schema.compat)
          utilFlowIndentCheck.flowIndentCheck(bs.indent, value, onError);
        offset = node.range[2];
        seq.items.push(node);
      }
      seq.range = [bs.offset, offset, commentEnd ?? offset];
      return seq;
    }
    exports.resolveBlockSeq = resolveBlockSeq;
  }
});

// node_modules/yaml/dist/compose/resolve-end.js
var require_resolve_end = __commonJS({
  "node_modules/yaml/dist/compose/resolve-end.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    function resolveEnd(end, offset, reqSpace, onError) {
      let comment = "";
      if (end) {
        let hasSpace = false;
        let sep = "";
        for (const token of end) {
          const { source, type } = token;
          switch (type) {
            case "space":
              hasSpace = true;
              break;
            case "comment": {
              if (reqSpace && !hasSpace)
                onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
              const cb = source.substring(1) || " ";
              if (!comment)
                comment = cb;
              else
                comment += sep + cb;
              sep = "";
              break;
            }
            case "newline":
              if (comment)
                sep += source;
              hasSpace = true;
              break;
            default:
              onError(token, "UNEXPECTED_TOKEN", `Unexpected ${type} at node end`);
          }
          offset += source.length;
        }
      }
      return { comment, offset };
    }
    exports.resolveEnd = resolveEnd;
  }
});

// node_modules/yaml/dist/compose/resolve-flow-collection.js
var require_resolve_flow_collection = __commonJS({
  "node_modules/yaml/dist/compose/resolve-flow-collection.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Pair = require_Pair();
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    var utilContainsNewline = require_util_contains_newline();
    var utilMapIncludes = require_util_map_includes();
    var blockMsg = "Block collections are not allowed within flow collections";
    var isBlock = (token) => token && (token.type === "block-map" || token.type === "block-seq");
    function resolveFlowCollection({ composeNode, composeEmptyNode }, ctx, fc, onError, tag) {
      const isMap = fc.start.source === "{";
      const fcName = isMap ? "flow map" : "flow sequence";
      const NodeClass = tag?.nodeClass ?? (isMap ? YAMLMap.YAMLMap : YAMLSeq.YAMLSeq);
      const coll = new NodeClass(ctx.schema);
      coll.flow = true;
      const atRoot = ctx.atRoot;
      if (atRoot)
        ctx.atRoot = false;
      if (ctx.atKey)
        ctx.atKey = false;
      let offset = fc.offset + fc.start.source.length;
      for (let i = 0; i < fc.items.length; ++i) {
        const collItem = fc.items[i];
        const { start, key, sep, value } = collItem;
        const props = resolveProps.resolveProps(start, {
          flow: fcName,
          indicator: "explicit-key-ind",
          next: key ?? sep?.[0],
          offset,
          onError,
          parentIndent: fc.indent,
          startOnNewline: false
        });
        if (!props.found) {
          if (!props.anchor && !props.tag && !sep && !value) {
            if (i === 0 && props.comma)
              onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
            else if (i < fc.items.length - 1)
              onError(props.start, "UNEXPECTED_TOKEN", `Unexpected empty item in ${fcName}`);
            if (props.comment) {
              if (coll.comment)
                coll.comment += "\n" + props.comment;
              else
                coll.comment = props.comment;
            }
            offset = props.end;
            continue;
          }
          if (!isMap && ctx.options.strict && utilContainsNewline.containsNewline(key))
            onError(
              key,
              // checked by containsNewline()
              "MULTILINE_IMPLICIT_KEY",
              "Implicit keys of flow sequence pairs need to be on a single line"
            );
        }
        if (i === 0) {
          if (props.comma)
            onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
        } else {
          if (!props.comma)
            onError(props.start, "MISSING_CHAR", `Missing , between ${fcName} items`);
          if (props.comment) {
            let prevItemComment = "";
            loop: for (const st of start) {
              switch (st.type) {
                case "comma":
                case "space":
                  break;
                case "comment":
                  prevItemComment = st.source.substring(1);
                  break loop;
                default:
                  break loop;
              }
            }
            if (prevItemComment) {
              let prev = coll.items[coll.items.length - 1];
              if (identity.isPair(prev))
                prev = prev.value ?? prev.key;
              if (prev.comment)
                prev.comment += "\n" + prevItemComment;
              else
                prev.comment = prevItemComment;
              props.comment = props.comment.substring(prevItemComment.length + 1);
            }
          }
        }
        if (!isMap && !sep && !props.found) {
          const valueNode = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, sep, null, props, onError);
          coll.items.push(valueNode);
          offset = valueNode.range[2];
          if (isBlock(value))
            onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
        } else {
          ctx.atKey = true;
          const keyStart = props.end;
          const keyNode = key ? composeNode(ctx, key, props, onError) : composeEmptyNode(ctx, keyStart, start, null, props, onError);
          if (isBlock(key))
            onError(keyNode.range, "BLOCK_IN_FLOW", blockMsg);
          ctx.atKey = false;
          const valueProps = resolveProps.resolveProps(sep ?? [], {
            flow: fcName,
            indicator: "map-value-ind",
            next: value,
            offset: keyNode.range[2],
            onError,
            parentIndent: fc.indent,
            startOnNewline: false
          });
          if (valueProps.found) {
            if (!isMap && !props.found && ctx.options.strict) {
              if (sep)
                for (const st of sep) {
                  if (st === valueProps.found)
                    break;
                  if (st.type === "newline") {
                    onError(st, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
                    break;
                  }
                }
              if (props.start < valueProps.found.offset - 1024)
                onError(valueProps.found, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit flow sequence key");
            }
          } else if (value) {
            if ("source" in value && value.source?.[0] === ":")
              onError(value, "MISSING_CHAR", `Missing space after : in ${fcName}`);
            else
              onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
          }
          const valueNode = value ? composeNode(ctx, value, valueProps, onError) : valueProps.found ? composeEmptyNode(ctx, valueProps.end, sep, null, valueProps, onError) : null;
          if (valueNode) {
            if (isBlock(value))
              onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
          } else if (valueProps.comment) {
            if (keyNode.comment)
              keyNode.comment += "\n" + valueProps.comment;
            else
              keyNode.comment = valueProps.comment;
          }
          const pair = new Pair.Pair(keyNode, valueNode);
          if (ctx.options.keepSourceTokens)
            pair.srcToken = collItem;
          if (isMap) {
            const map = coll;
            if (utilMapIncludes.mapIncludes(ctx, map.items, keyNode))
              onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
            map.items.push(pair);
          } else {
            const map = new YAMLMap.YAMLMap(ctx.schema);
            map.flow = true;
            map.items.push(pair);
            const endRange = (valueNode ?? keyNode).range;
            map.range = [keyNode.range[0], endRange[1], endRange[2]];
            coll.items.push(map);
          }
          offset = valueNode ? valueNode.range[2] : valueProps.end;
        }
      }
      const expectedEnd = isMap ? "}" : "]";
      const [ce, ...ee] = fc.end;
      let cePos = offset;
      if (ce?.source === expectedEnd)
        cePos = ce.offset + ce.source.length;
      else {
        const name = fcName[0].toUpperCase() + fcName.substring(1);
        const msg = atRoot ? `${name} must end with a ${expectedEnd}` : `${name} in block collection must be sufficiently indented and end with a ${expectedEnd}`;
        onError(offset, atRoot ? "MISSING_CHAR" : "BAD_INDENT", msg);
        if (ce && ce.source.length !== 1)
          ee.unshift(ce);
      }
      if (ee.length > 0) {
        const end = resolveEnd.resolveEnd(ee, cePos, ctx.options.strict, onError);
        if (end.comment) {
          if (coll.comment)
            coll.comment += "\n" + end.comment;
          else
            coll.comment = end.comment;
        }
        coll.range = [fc.offset, cePos, end.offset];
      } else {
        coll.range = [fc.offset, cePos, cePos];
      }
      return coll;
    }
    exports.resolveFlowCollection = resolveFlowCollection;
  }
});

// node_modules/yaml/dist/compose/compose-collection.js
var require_compose_collection = __commonJS({
  "node_modules/yaml/dist/compose/compose-collection.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var resolveBlockMap = require_resolve_block_map();
    var resolveBlockSeq = require_resolve_block_seq();
    var resolveFlowCollection = require_resolve_flow_collection();
    function resolveCollection(CN, ctx, token, onError, tagName, tag) {
      const coll = token.type === "block-map" ? resolveBlockMap.resolveBlockMap(CN, ctx, token, onError, tag) : token.type === "block-seq" ? resolveBlockSeq.resolveBlockSeq(CN, ctx, token, onError, tag) : resolveFlowCollection.resolveFlowCollection(CN, ctx, token, onError, tag);
      const Coll = coll.constructor;
      if (tagName === "!" || tagName === Coll.tagName) {
        coll.tag = Coll.tagName;
        return coll;
      }
      if (tagName)
        coll.tag = tagName;
      return coll;
    }
    function composeCollection(CN, ctx, token, props, onError) {
      const tagToken = props.tag;
      const tagName = !tagToken ? null : ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg));
      if (token.type === "block-seq") {
        const { anchor, newlineAfterProp: nl } = props;
        const lastProp = anchor && tagToken ? anchor.offset > tagToken.offset ? anchor : tagToken : anchor ?? tagToken;
        if (lastProp && (!nl || nl.offset < lastProp.offset)) {
          const message = "Missing newline after block sequence props";
          onError(lastProp, "MISSING_CHAR", message);
        }
      }
      const expType = token.type === "block-map" ? "map" : token.type === "block-seq" ? "seq" : token.start.source === "{" ? "map" : "seq";
      if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap.YAMLMap.tagName && expType === "map" || tagName === YAMLSeq.YAMLSeq.tagName && expType === "seq") {
        return resolveCollection(CN, ctx, token, onError, tagName);
      }
      let tag = ctx.schema.tags.find((t) => t.tag === tagName && t.collection === expType);
      if (!tag) {
        const kt = ctx.schema.knownTags[tagName];
        if (kt?.collection === expType) {
          ctx.schema.tags.push(Object.assign({}, kt, { default: false }));
          tag = kt;
        } else {
          if (kt) {
            onError(tagToken, "BAD_COLLECTION_TYPE", `${kt.tag} used for ${expType} collection, but expects ${kt.collection ?? "scalar"}`, true);
          } else {
            onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, true);
          }
          return resolveCollection(CN, ctx, token, onError, tagName);
        }
      }
      const coll = resolveCollection(CN, ctx, token, onError, tagName, tag);
      const res = tag.resolve?.(coll, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg), ctx.options) ?? coll;
      const node = identity.isNode(res) ? res : new Scalar.Scalar(res);
      node.range = coll.range;
      node.tag = tagName;
      if (tag?.format)
        node.format = tag.format;
      return node;
    }
    exports.composeCollection = composeCollection;
  }
});

// node_modules/yaml/dist/compose/resolve-block-scalar.js
var require_resolve_block_scalar = __commonJS({
  "node_modules/yaml/dist/compose/resolve-block-scalar.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    function resolveBlockScalar(ctx, scalar, onError) {
      const start = scalar.offset;
      const header = parseBlockScalarHeader(scalar, ctx.options.strict, onError);
      if (!header)
        return { value: "", type: null, comment: "", range: [start, start, start] };
      const type = header.mode === ">" ? Scalar.Scalar.BLOCK_FOLDED : Scalar.Scalar.BLOCK_LITERAL;
      const lines = scalar.source ? splitLines(scalar.source) : [];
      let chompStart = lines.length;
      for (let i = lines.length - 1; i >= 0; --i) {
        const content = lines[i][1];
        if (content === "" || content === "\r")
          chompStart = i;
        else
          break;
      }
      if (chompStart === 0) {
        const value2 = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
        let end2 = start + header.length;
        if (scalar.source)
          end2 += scalar.source.length;
        return { value: value2, type, comment: header.comment, range: [start, end2, end2] };
      }
      let trimIndent = scalar.indent + header.indent;
      let offset = scalar.offset + header.length;
      let contentStart = 0;
      for (let i = 0; i < chompStart; ++i) {
        const [indent, content] = lines[i];
        if (content === "" || content === "\r") {
          if (header.indent === 0 && indent.length > trimIndent)
            trimIndent = indent.length;
        } else {
          if (indent.length < trimIndent) {
            const message = "Block scalars with more-indented leading empty lines must use an explicit indentation indicator";
            onError(offset + indent.length, "MISSING_CHAR", message);
          }
          if (header.indent === 0)
            trimIndent = indent.length;
          contentStart = i;
          if (trimIndent === 0 && !ctx.atRoot) {
            const message = "Block scalar values in collections must be indented";
            onError(offset, "BAD_INDENT", message);
          }
          break;
        }
        offset += indent.length + content.length + 1;
      }
      for (let i = lines.length - 1; i >= chompStart; --i) {
        if (lines[i][0].length > trimIndent)
          chompStart = i + 1;
      }
      let value = "";
      let sep = "";
      let prevMoreIndented = false;
      for (let i = 0; i < contentStart; ++i)
        value += lines[i][0].slice(trimIndent) + "\n";
      for (let i = contentStart; i < chompStart; ++i) {
        let [indent, content] = lines[i];
        offset += indent.length + content.length + 1;
        const crlf = content[content.length - 1] === "\r";
        if (crlf)
          content = content.slice(0, -1);
        if (content && indent.length < trimIndent) {
          const src = header.indent ? "explicit indentation indicator" : "first line";
          const message = `Block scalar lines must not be less indented than their ${src}`;
          onError(offset - content.length - (crlf ? 2 : 1), "BAD_INDENT", message);
          indent = "";
        }
        if (type === Scalar.Scalar.BLOCK_LITERAL) {
          value += sep + indent.slice(trimIndent) + content;
          sep = "\n";
        } else if (indent.length > trimIndent || content[0] === "	") {
          if (sep === " ")
            sep = "\n";
          else if (!prevMoreIndented && sep === "\n")
            sep = "\n\n";
          value += sep + indent.slice(trimIndent) + content;
          sep = "\n";
          prevMoreIndented = true;
        } else if (content === "") {
          if (sep === "\n")
            value += "\n";
          else
            sep = "\n";
        } else {
          value += sep + content;
          sep = " ";
          prevMoreIndented = false;
        }
      }
      switch (header.chomp) {
        case "-":
          break;
        case "+":
          for (let i = chompStart; i < lines.length; ++i)
            value += "\n" + lines[i][0].slice(trimIndent);
          if (value[value.length - 1] !== "\n")
            value += "\n";
          break;
        default:
          value += "\n";
      }
      const end = start + header.length + scalar.source.length;
      return { value, type, comment: header.comment, range: [start, end, end] };
    }
    function parseBlockScalarHeader({ offset, props }, strict, onError) {
      if (props[0].type !== "block-scalar-header") {
        onError(props[0], "IMPOSSIBLE", "Block scalar header not found");
        return null;
      }
      const { source } = props[0];
      const mode = source[0];
      let indent = 0;
      let chomp = "";
      let error = -1;
      for (let i = 1; i < source.length; ++i) {
        const ch = source[i];
        if (!chomp && (ch === "-" || ch === "+"))
          chomp = ch;
        else {
          const n = Number(ch);
          if (!indent && n)
            indent = n;
          else if (error === -1)
            error = offset + i;
        }
      }
      if (error !== -1)
        onError(error, "UNEXPECTED_TOKEN", `Block scalar header includes extra characters: ${source}`);
      let hasSpace = false;
      let comment = "";
      let length = source.length;
      for (let i = 1; i < props.length; ++i) {
        const token = props[i];
        switch (token.type) {
          case "space":
            hasSpace = true;
          // fallthrough
          case "newline":
            length += token.source.length;
            break;
          case "comment":
            if (strict && !hasSpace) {
              const message = "Comments must be separated from other tokens by white space characters";
              onError(token, "MISSING_CHAR", message);
            }
            length += token.source.length;
            comment = token.source.substring(1);
            break;
          case "error":
            onError(token, "UNEXPECTED_TOKEN", token.message);
            length += token.source.length;
            break;
          /* istanbul ignore next should not happen */
          default: {
            const message = `Unexpected token in block scalar header: ${token.type}`;
            onError(token, "UNEXPECTED_TOKEN", message);
            const ts = token.source;
            if (ts && typeof ts === "string")
              length += ts.length;
          }
        }
      }
      return { mode, indent, chomp, comment, length };
    }
    function splitLines(source) {
      const split = source.split(/\n( *)/);
      const first = split[0];
      const m = first.match(/^( *)/);
      const line0 = m?.[1] ? [m[1], first.slice(m[1].length)] : ["", first];
      const lines = [line0];
      for (let i = 1; i < split.length; i += 2)
        lines.push([split[i], split[i + 1]]);
      return lines;
    }
    exports.resolveBlockScalar = resolveBlockScalar;
  }
});

// node_modules/yaml/dist/compose/resolve-flow-scalar.js
var require_resolve_flow_scalar = __commonJS({
  "node_modules/yaml/dist/compose/resolve-flow-scalar.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Scalar = require_Scalar();
    var resolveEnd = require_resolve_end();
    function resolveFlowScalar(scalar, strict, onError) {
      const { offset, type, source, end } = scalar;
      let _type;
      let value;
      const _onError = (rel, code, msg) => onError(offset + rel, code, msg);
      switch (type) {
        case "scalar":
          _type = Scalar.Scalar.PLAIN;
          value = plainValue(source, _onError);
          break;
        case "single-quoted-scalar":
          _type = Scalar.Scalar.QUOTE_SINGLE;
          value = singleQuotedValue(source, _onError);
          break;
        case "double-quoted-scalar":
          _type = Scalar.Scalar.QUOTE_DOUBLE;
          value = doubleQuotedValue(source, _onError);
          break;
        /* istanbul ignore next should not happen */
        default:
          onError(scalar, "UNEXPECTED_TOKEN", `Expected a flow scalar value, but found: ${type}`);
          return {
            value: "",
            type: null,
            comment: "",
            range: [offset, offset + source.length, offset + source.length]
          };
      }
      const valueEnd = offset + source.length;
      const re = resolveEnd.resolveEnd(end, valueEnd, strict, onError);
      return {
        value,
        type: _type,
        comment: re.comment,
        range: [offset, valueEnd, re.offset]
      };
    }
    function plainValue(source, onError) {
      let badChar = "";
      switch (source[0]) {
        /* istanbul ignore next should not happen */
        case "	":
          badChar = "a tab character";
          break;
        case ",":
          badChar = "flow indicator character ,";
          break;
        case "%":
          badChar = "directive indicator character %";
          break;
        case "|":
        case ">": {
          badChar = `block scalar indicator ${source[0]}`;
          break;
        }
        case "@":
        case "`": {
          badChar = `reserved character ${source[0]}`;
          break;
        }
      }
      if (badChar)
        onError(0, "BAD_SCALAR_START", `Plain value cannot start with ${badChar}`);
      return unfoldLines(source);
    }
    function singleQuotedValue(source, onError) {
      if (source[source.length - 1] !== "'" || source.length === 1)
        onError(source.length, "MISSING_CHAR", "Missing closing 'quote");
      return unfoldLines(source.slice(1, -1)).replace(/''/g, "'");
    }
    function unfoldLines(source) {
      const line = /(.*?)\r?\n/sy;
      let match = line.exec(source);
      if (!match)
        return source;
      let trimEnd, trimBoth;
      try {
        trimEnd = new RegExp("(?<![ 	])[ 	]+$");
        trimBoth = new RegExp("^[ 	]+|(?<![ 	])[ 	]+$", "g");
      } catch {
        trimEnd = /[ \t]+$/;
        trimBoth = /^[ \t]+|[ \t]+$/g;
      }
      let res = match[1].replace(trimEnd, "");
      let sep = " ";
      let pos = line.lastIndex;
      while (match = line.exec(source)) {
        const lm = match[1].replace(trimBoth, "");
        if (lm === "") {
          if (sep === "\n")
            res += sep;
          else
            sep = "\n";
        } else {
          res += sep + lm;
          sep = " ";
        }
        pos = line.lastIndex;
      }
      const last = /[ \t]*(.*)/sy;
      last.lastIndex = pos;
      match = last.exec(source);
      return res + sep + (match?.[1] ?? "");
    }
    function doubleQuotedValue(source, onError) {
      let res = "";
      for (let i = 1; i < source.length - 1; ++i) {
        const ch = source[i];
        if (ch === "\r" && source[i + 1] === "\n")
          continue;
        if (ch === "\n") {
          const { fold, offset } = foldNewline(source, i);
          res += fold;
          i = offset;
        } else if (ch === "\\") {
          let next = source[++i];
          const cc = escapeCodes[next];
          if (cc)
            res += cc;
          else if (next === "\n") {
            next = source[i + 1];
            while (next === " " || next === "	")
              next = source[++i + 1];
          } else if (next === "\r" && source[i + 1] === "\n") {
            next = source[++i + 1];
            while (next === " " || next === "	")
              next = source[++i + 1];
          } else if (next === "x" || next === "u" || next === "U") {
            const length = next === "x" ? 2 : next === "u" ? 4 : 8;
            res += parseCharCode(source, i + 1, length, onError);
            i += length;
          } else {
            const raw = source.substr(i - 1, 2);
            onError(i - 1, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
            res += raw;
          }
        } else if (ch === " " || ch === "	") {
          const wsStart = i;
          let next = source[i + 1];
          while (next === " " || next === "	")
            next = source[++i + 1];
          if (next !== "\n" && !(next === "\r" && source[i + 2] === "\n"))
            res += i > wsStart ? source.slice(wsStart, i + 1) : ch;
        } else {
          res += ch;
        }
      }
      if (source[source.length - 1] !== '"' || source.length === 1)
        onError(source.length, "MISSING_CHAR", 'Missing closing "quote');
      return res;
    }
    function foldNewline(source, offset) {
      let fold = "";
      let ch = source[offset + 1];
      while (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
        if (ch === "\r" && source[offset + 2] !== "\n")
          break;
        if (ch === "\n")
          fold += "\n";
        offset += 1;
        ch = source[offset + 1];
      }
      if (!fold)
        fold = " ";
      return { fold, offset };
    }
    var escapeCodes = {
      "0": "\0",
      // null character
      a: "\x07",
      // bell character
      b: "\b",
      // backspace
      e: "\x1B",
      // escape character
      f: "\f",
      // form feed
      n: "\n",
      // line feed
      r: "\r",
      // carriage return
      t: "	",
      // horizontal tab
      v: "\v",
      // vertical tab
      N: "\x85",
      // Unicode next line
      _: "\xA0",
      // Unicode non-breaking space
      L: "\u2028",
      // Unicode line separator
      P: "\u2029",
      // Unicode paragraph separator
      " ": " ",
      '"': '"',
      "/": "/",
      "\\": "\\",
      "	": "	"
    };
    function parseCharCode(source, offset, length, onError) {
      const cc = source.substr(offset, length);
      const ok = cc.length === length && /^[0-9a-fA-F]+$/.test(cc);
      const code = ok ? parseInt(cc, 16) : NaN;
      try {
        return String.fromCodePoint(code);
      } catch {
        const raw = source.substr(offset - 2, length + 2);
        onError(offset - 2, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
        return raw;
      }
    }
    exports.resolveFlowScalar = resolveFlowScalar;
  }
});

// node_modules/yaml/dist/compose/compose-scalar.js
var require_compose_scalar = __commonJS({
  "node_modules/yaml/dist/compose/compose-scalar.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var identity = require_identity();
    var Scalar = require_Scalar();
    var resolveBlockScalar = require_resolve_block_scalar();
    var resolveFlowScalar = require_resolve_flow_scalar();
    function composeScalar(ctx, token, tagToken, onError) {
      const { value, type, comment, range } = token.type === "block-scalar" ? resolveBlockScalar.resolveBlockScalar(ctx, token, onError) : resolveFlowScalar.resolveFlowScalar(token, ctx.options.strict, onError);
      const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
      let tag;
      if (ctx.options.stringKeys && ctx.atKey) {
        tag = ctx.schema[identity.SCALAR];
      } else if (tagName)
        tag = findScalarTagByName(ctx.schema, value, tagName, tagToken, onError);
      else if (token.type === "scalar")
        tag = findScalarTagByTest(ctx, value, token, onError);
      else
        tag = ctx.schema[identity.SCALAR];
      let scalar;
      try {
        const res = tag.resolve(value, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
        scalar = identity.isScalar(res) ? res : new Scalar.Scalar(res);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
        scalar = new Scalar.Scalar(value);
      }
      scalar.range = range;
      scalar.source = value;
      if (type)
        scalar.type = type;
      if (tagName)
        scalar.tag = tagName;
      if (tag.format)
        scalar.format = tag.format;
      if (comment)
        scalar.comment = comment;
      return scalar;
    }
    function findScalarTagByName(schema, value, tagName, tagToken, onError) {
      if (tagName === "!")
        return schema[identity.SCALAR];
      const matchWithTest = [];
      for (const tag of schema.tags) {
        if (!tag.collection && tag.tag === tagName) {
          if (tag.default && tag.test)
            matchWithTest.push(tag);
          else
            return tag;
        }
      }
      for (const tag of matchWithTest)
        if (tag.test?.test(value))
          return tag;
      const kt = schema.knownTags[tagName];
      if (kt && !kt.collection) {
        schema.tags.push(Object.assign({}, kt, { default: false, test: void 0 }));
        return kt;
      }
      onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, tagName !== "tag:yaml.org,2002:str");
      return schema[identity.SCALAR];
    }
    function findScalarTagByTest({ atKey, directives, schema }, value, token, onError) {
      const tag = schema.tags.find((tag2) => (tag2.default === true || atKey && tag2.default === "key") && tag2.test?.test(value)) || schema[identity.SCALAR];
      if (schema.compat) {
        const compat = schema.compat.find((tag2) => tag2.default && tag2.test?.test(value)) ?? schema[identity.SCALAR];
        if (tag.tag !== compat.tag) {
          const ts = directives.tagString(tag.tag);
          const cs = directives.tagString(compat.tag);
          const msg = `Value may be parsed as either ${ts} or ${cs}`;
          onError(token, "TAG_RESOLVE_FAILED", msg, true);
        }
      }
      return tag;
    }
    exports.composeScalar = composeScalar;
  }
});

// node_modules/yaml/dist/compose/util-empty-scalar-position.js
var require_util_empty_scalar_position = __commonJS({
  "node_modules/yaml/dist/compose/util-empty-scalar-position.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    function emptyScalarPosition(offset, before, pos) {
      if (before) {
        pos ?? (pos = before.length);
        for (let i = pos - 1; i >= 0; --i) {
          let st = before[i];
          switch (st.type) {
            case "space":
            case "comment":
            case "newline":
              offset -= st.source.length;
              continue;
          }
          st = before[++i];
          while (st?.type === "space") {
            offset += st.source.length;
            st = before[++i];
          }
          break;
        }
      }
      return offset;
    }
    exports.emptyScalarPosition = emptyScalarPosition;
  }
});

// node_modules/yaml/dist/compose/compose-node.js
var require_compose_node = __commonJS({
  "node_modules/yaml/dist/compose/compose-node.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Alias = require_Alias();
    var identity = require_identity();
    var composeCollection = require_compose_collection();
    var composeScalar = require_compose_scalar();
    var resolveEnd = require_resolve_end();
    var utilEmptyScalarPosition = require_util_empty_scalar_position();
    var CN = { composeNode, composeEmptyNode };
    function composeNode(ctx, token, props, onError) {
      const atKey = ctx.atKey;
      const { spaceBefore, comment, anchor, tag } = props;
      let node;
      let isSrcToken = true;
      switch (token.type) {
        case "alias":
          node = composeAlias(ctx, token, onError);
          if (anchor || tag)
            onError(token, "ALIAS_PROPS", "An alias node must not specify any properties");
          break;
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar":
        case "block-scalar":
          node = composeScalar.composeScalar(ctx, token, tag, onError);
          if (anchor)
            node.anchor = anchor.source.substring(1);
          break;
        case "block-map":
        case "block-seq":
        case "flow-collection":
          try {
            node = composeCollection.composeCollection(CN, ctx, token, props, onError);
            if (anchor)
              node.anchor = anchor.source.substring(1);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            onError(token, "RESOURCE_EXHAUSTION", message);
          }
          break;
        default: {
          const message = token.type === "error" ? token.message : `Unsupported token (type: ${token.type})`;
          onError(token, "UNEXPECTED_TOKEN", message);
          isSrcToken = false;
        }
      }
      node ?? (node = composeEmptyNode(ctx, token.offset, void 0, null, props, onError));
      if (anchor && node.anchor === "")
        onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
      if (atKey && ctx.options.stringKeys && (!identity.isScalar(node) || typeof node.value !== "string" || node.tag && node.tag !== "tag:yaml.org,2002:str")) {
        const msg = "With stringKeys, all keys must be strings";
        onError(tag ?? token, "NON_STRING_KEY", msg);
      }
      if (spaceBefore)
        node.spaceBefore = true;
      if (comment) {
        if (token.type === "scalar" && token.source === "")
          node.comment = comment;
        else
          node.commentBefore = comment;
      }
      if (ctx.options.keepSourceTokens && isSrcToken)
        node.srcToken = token;
      return node;
    }
    function composeEmptyNode(ctx, offset, before, pos, { spaceBefore, comment, anchor, tag, end }, onError) {
      const token = {
        type: "scalar",
        offset: utilEmptyScalarPosition.emptyScalarPosition(offset, before, pos),
        indent: -1,
        source: ""
      };
      const node = composeScalar.composeScalar(ctx, token, tag, onError);
      if (anchor) {
        node.anchor = anchor.source.substring(1);
        if (node.anchor === "")
          onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
      }
      if (spaceBefore)
        node.spaceBefore = true;
      if (comment) {
        node.comment = comment;
        node.range[2] = end;
      }
      return node;
    }
    function composeAlias({ options }, { offset, source, end }, onError) {
      const alias = new Alias.Alias(source.substring(1));
      if (alias.source === "")
        onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
      if (alias.source.endsWith(":"))
        onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
      const valueEnd = offset + source.length;
      const re = resolveEnd.resolveEnd(end, valueEnd, options.strict, onError);
      alias.range = [offset, valueEnd, re.offset];
      if (re.comment)
        alias.comment = re.comment;
      return alias;
    }
    exports.composeEmptyNode = composeEmptyNode;
    exports.composeNode = composeNode;
  }
});

// node_modules/yaml/dist/compose/compose-doc.js
var require_compose_doc = __commonJS({
  "node_modules/yaml/dist/compose/compose-doc.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var Document = require_Document();
    var composeNode = require_compose_node();
    var resolveEnd = require_resolve_end();
    var resolveProps = require_resolve_props();
    function composeDoc(options, directives, { offset, start, value, end }, onError) {
      const opts = Object.assign({ _directives: directives }, options);
      const doc = new Document.Document(void 0, opts);
      const ctx = {
        atKey: false,
        atRoot: true,
        directives: doc.directives,
        options: doc.options,
        schema: doc.schema
      };
      const props = resolveProps.resolveProps(start, {
        indicator: "doc-start",
        next: value ?? end?.[0],
        offset,
        onError,
        parentIndent: 0,
        startOnNewline: true
      });
      if (props.found) {
        doc.directives.docStart = true;
        if (value && (value.type === "block-map" || value.type === "block-seq") && !props.hasNewline)
          onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
      }
      doc.contents = value ? composeNode.composeNode(ctx, value, props, onError) : composeNode.composeEmptyNode(ctx, props.end, start, null, props, onError);
      const contentEnd = doc.contents.range[2];
      const re = resolveEnd.resolveEnd(end, contentEnd, false, onError);
      if (re.comment)
        doc.comment = re.comment;
      doc.range = [offset, contentEnd, re.offset];
      return doc;
    }
    exports.composeDoc = composeDoc;
  }
});

// node_modules/yaml/dist/compose/composer.js
var require_composer = __commonJS({
  "node_modules/yaml/dist/compose/composer.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var node_process = __require("process");
    var directives = require_directives();
    var Document = require_Document();
    var errors = require_errors();
    var identity = require_identity();
    var composeDoc = require_compose_doc();
    var resolveEnd = require_resolve_end();
    function getErrorPos(src) {
      if (typeof src === "number")
        return [src, src + 1];
      if (Array.isArray(src))
        return src.length === 2 ? src : [src[0], src[1]];
      const { offset, source } = src;
      return [offset, offset + (typeof source === "string" ? source.length : 1)];
    }
    function parsePrelude(prelude) {
      let comment = "";
      let atComment = false;
      let afterEmptyLine = false;
      for (let i = 0; i < prelude.length; ++i) {
        const source = prelude[i];
        switch (source[0]) {
          case "#":
            comment += (comment === "" ? "" : afterEmptyLine ? "\n\n" : "\n") + (source.substring(1) || " ");
            atComment = true;
            afterEmptyLine = false;
            break;
          case "%":
            if (prelude[i + 1]?.[0] !== "#")
              i += 1;
            atComment = false;
            break;
          default:
            if (!atComment)
              afterEmptyLine = true;
            atComment = false;
        }
      }
      return { comment, afterEmptyLine };
    }
    var Composer = class {
      constructor(options = {}) {
        this.doc = null;
        this.atDirectives = false;
        this.prelude = [];
        this.errors = [];
        this.warnings = [];
        this.onError = (source, code, message, warning) => {
          const pos = getErrorPos(source);
          if (warning)
            this.warnings.push(new errors.YAMLWarning(pos, code, message));
          else
            this.errors.push(new errors.YAMLParseError(pos, code, message));
        };
        this.directives = new directives.Directives({ version: options.version || "1.2" });
        this.options = options;
      }
      decorate(doc, afterDoc) {
        const { comment, afterEmptyLine } = parsePrelude(this.prelude);
        if (comment) {
          const dc = doc.contents;
          if (afterDoc) {
            doc.comment = doc.comment ? `${doc.comment}
${comment}` : comment;
          } else if (afterEmptyLine || doc.directives.docStart || !dc) {
            doc.commentBefore = comment;
          } else if (identity.isCollection(dc) && !dc.flow && dc.items.length > 0) {
            let it = dc.items[0];
            if (identity.isPair(it))
              it = it.key;
            const cb = it.commentBefore;
            it.commentBefore = cb ? `${comment}
${cb}` : comment;
          } else {
            const cb = dc.commentBefore;
            dc.commentBefore = cb ? `${comment}
${cb}` : comment;
          }
        }
        if (afterDoc) {
          for (let i = 0; i < this.errors.length; ++i)
            doc.errors.push(this.errors[i]);
          for (let i = 0; i < this.warnings.length; ++i)
            doc.warnings.push(this.warnings[i]);
        } else {
          doc.errors = this.errors;
          doc.warnings = this.warnings;
        }
        this.prelude = [];
        this.errors = [];
        this.warnings = [];
      }
      /**
       * Current stream status information.
       *
       * Mostly useful at the end of input for an empty stream.
       */
      streamInfo() {
        return {
          comment: parsePrelude(this.prelude).comment,
          directives: this.directives,
          errors: this.errors,
          warnings: this.warnings
        };
      }
      /**
       * Compose tokens into documents.
       *
       * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
       * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
       */
      *compose(tokens, forceDoc = false, endOffset = -1) {
        for (const token of tokens)
          yield* this.next(token);
        yield* this.end(forceDoc, endOffset);
      }
      /** Advance the composer by one CST token. */
      *next(token) {
        if (node_process.env.LOG_STREAM)
          console.dir(token, { depth: null });
        switch (token.type) {
          case "directive":
            this.directives.add(token.source, (offset, message, warning) => {
              const pos = getErrorPos(token);
              pos[0] += offset;
              this.onError(pos, "BAD_DIRECTIVE", message, warning);
            });
            this.prelude.push(token.source);
            this.atDirectives = true;
            break;
          case "document": {
            const doc = composeDoc.composeDoc(this.options, this.directives, token, this.onError);
            if (this.atDirectives && !doc.directives.docStart)
              this.onError(token, "MISSING_CHAR", "Missing directives-end/doc-start indicator line");
            this.decorate(doc, false);
            if (this.doc)
              yield this.doc;
            this.doc = doc;
            this.atDirectives = false;
            break;
          }
          case "byte-order-mark":
          case "space":
            break;
          case "comment":
          case "newline":
            this.prelude.push(token.source);
            break;
          case "error": {
            const msg = token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message;
            const error = new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg);
            if (this.atDirectives || !this.doc)
              this.errors.push(error);
            else
              this.doc.errors.push(error);
            break;
          }
          case "doc-end": {
            if (!this.doc) {
              const msg = "Unexpected doc-end without preceding document";
              this.errors.push(new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg));
              break;
            }
            this.doc.directives.docEnd = true;
            const end = resolveEnd.resolveEnd(token.end, token.offset + token.source.length, this.doc.options.strict, this.onError);
            this.decorate(this.doc, true);
            if (end.comment) {
              const dc = this.doc.comment;
              this.doc.comment = dc ? `${dc}
${end.comment}` : end.comment;
            }
            this.doc.range[2] = end.offset;
            break;
          }
          default:
            this.errors.push(new errors.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", `Unsupported token ${token.type}`));
        }
      }
      /**
       * Call at end of input to yield any remaining document.
       *
       * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
       * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
       */
      *end(forceDoc = false, endOffset = -1) {
        if (this.doc) {
          this.decorate(this.doc, true);
          yield this.doc;
          this.doc = null;
        } else if (forceDoc) {
          const opts = Object.assign({ _directives: this.directives }, this.options);
          const doc = new Document.Document(void 0, opts);
          if (this.atDirectives)
            this.onError(endOffset, "MISSING_CHAR", "Missing directives-end indicator line");
          doc.range = [0, endOffset, endOffset];
          this.decorate(doc, false);
          yield doc;
        }
      }
    };
    exports.Composer = Composer;
  }
});

// node_modules/yaml/dist/parse/cst-scalar.js
var require_cst_scalar = __commonJS({
  "node_modules/yaml/dist/parse/cst-scalar.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var resolveBlockScalar = require_resolve_block_scalar();
    var resolveFlowScalar = require_resolve_flow_scalar();
    var errors = require_errors();
    var stringifyString = require_stringifyString();
    function resolveAsScalar(token, strict = true, onError) {
      if (token) {
        const _onError = (pos, code, message) => {
          const offset = typeof pos === "number" ? pos : Array.isArray(pos) ? pos[0] : pos.offset;
          if (onError)
            onError(offset, code, message);
          else
            throw new errors.YAMLParseError([offset, offset + 1], code, message);
        };
        switch (token.type) {
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar":
            return resolveFlowScalar.resolveFlowScalar(token, strict, _onError);
          case "block-scalar":
            return resolveBlockScalar.resolveBlockScalar({ options: { strict } }, token, _onError);
        }
      }
      return null;
    }
    function createScalarToken(value, context) {
      const { implicitKey = false, indent, inFlow = false, offset = -1, type = "PLAIN" } = context;
      const source = stringifyString.stringifyString({ type, value }, {
        implicitKey,
        indent: indent > 0 ? " ".repeat(indent) : "",
        inFlow,
        options: { blockQuote: true, lineWidth: -1 }
      });
      const end = context.end ?? [
        { type: "newline", offset: -1, indent, source: "\n" }
      ];
      switch (source[0]) {
        case "|":
        case ">": {
          const he = source.indexOf("\n");
          const head = source.substring(0, he);
          const body = source.substring(he + 1) + "\n";
          const props = [
            { type: "block-scalar-header", offset, indent, source: head }
          ];
          if (!addEndtoBlockProps(props, end))
            props.push({ type: "newline", offset: -1, indent, source: "\n" });
          return { type: "block-scalar", offset, indent, props, source: body };
        }
        case '"':
          return { type: "double-quoted-scalar", offset, indent, source, end };
        case "'":
          return { type: "single-quoted-scalar", offset, indent, source, end };
        default:
          return { type: "scalar", offset, indent, source, end };
      }
    }
    function setScalarValue(token, value, context = {}) {
      let { afterKey = false, implicitKey = false, inFlow = false, type } = context;
      let indent = "indent" in token ? token.indent : null;
      if (afterKey && typeof indent === "number")
        indent += 2;
      if (!type)
        switch (token.type) {
          case "single-quoted-scalar":
            type = "QUOTE_SINGLE";
            break;
          case "double-quoted-scalar":
            type = "QUOTE_DOUBLE";
            break;
          case "block-scalar": {
            const header = token.props[0];
            if (header.type !== "block-scalar-header")
              throw new Error("Invalid block scalar header");
            type = header.source[0] === ">" ? "BLOCK_FOLDED" : "BLOCK_LITERAL";
            break;
          }
          default:
            type = "PLAIN";
        }
      const source = stringifyString.stringifyString({ type, value }, {
        implicitKey: implicitKey || indent === null,
        indent: indent !== null && indent > 0 ? " ".repeat(indent) : "",
        inFlow,
        options: { blockQuote: true, lineWidth: -1 }
      });
      switch (source[0]) {
        case "|":
        case ">":
          setBlockScalarValue(token, source);
          break;
        case '"':
          setFlowScalarValue(token, source, "double-quoted-scalar");
          break;
        case "'":
          setFlowScalarValue(token, source, "single-quoted-scalar");
          break;
        default:
          setFlowScalarValue(token, source, "scalar");
      }
    }
    function setBlockScalarValue(token, source) {
      const he = source.indexOf("\n");
      const head = source.substring(0, he);
      const body = source.substring(he + 1) + "\n";
      if (token.type === "block-scalar") {
        const header = token.props[0];
        if (header.type !== "block-scalar-header")
          throw new Error("Invalid block scalar header");
        header.source = head;
        token.source = body;
      } else {
        const { offset } = token;
        const indent = "indent" in token ? token.indent : -1;
        const props = [
          { type: "block-scalar-header", offset, indent, source: head }
        ];
        if (!addEndtoBlockProps(props, "end" in token ? token.end : void 0))
          props.push({ type: "newline", offset: -1, indent, source: "\n" });
        for (const key of Object.keys(token))
          if (key !== "type" && key !== "offset")
            delete token[key];
        Object.assign(token, { type: "block-scalar", indent, props, source: body });
      }
    }
    function addEndtoBlockProps(props, end) {
      if (end)
        for (const st of end)
          switch (st.type) {
            case "space":
            case "comment":
              props.push(st);
              break;
            case "newline":
              props.push(st);
              return true;
          }
      return false;
    }
    function setFlowScalarValue(token, source, type) {
      switch (token.type) {
        case "scalar":
        case "double-quoted-scalar":
        case "single-quoted-scalar":
          token.type = type;
          token.source = source;
          break;
        case "block-scalar": {
          const end = token.props.slice(1);
          let oa = source.length;
          if (token.props[0].type === "block-scalar-header")
            oa -= token.props[0].source.length;
          for (const tok of end)
            tok.offset += oa;
          delete token.props;
          Object.assign(token, { type, source, end });
          break;
        }
        case "block-map":
        case "block-seq": {
          const offset = token.offset + source.length;
          const nl = { type: "newline", offset, indent: token.indent, source: "\n" };
          delete token.items;
          Object.assign(token, { type, source, end: [nl] });
          break;
        }
        default: {
          const indent = "indent" in token ? token.indent : -1;
          const end = "end" in token && Array.isArray(token.end) ? token.end.filter((st) => st.type === "space" || st.type === "comment" || st.type === "newline") : [];
          for (const key of Object.keys(token))
            if (key !== "type" && key !== "offset")
              delete token[key];
          Object.assign(token, { type, indent, source, end });
        }
      }
    }
    exports.createScalarToken = createScalarToken;
    exports.resolveAsScalar = resolveAsScalar;
    exports.setScalarValue = setScalarValue;
  }
});

// node_modules/yaml/dist/parse/cst-stringify.js
var require_cst_stringify = __commonJS({
  "node_modules/yaml/dist/parse/cst-stringify.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var stringify = (cst) => "type" in cst ? stringifyToken(cst) : stringifyItem(cst);
    function stringifyToken(token) {
      switch (token.type) {
        case "block-scalar": {
          let res = "";
          for (const tok of token.props)
            res += stringifyToken(tok);
          return res + token.source;
        }
        case "block-map":
        case "block-seq": {
          let res = "";
          for (const item of token.items)
            res += stringifyItem(item);
          return res;
        }
        case "flow-collection": {
          let res = token.start.source;
          for (const item of token.items)
            res += stringifyItem(item);
          for (const st of token.end)
            res += st.source;
          return res;
        }
        case "document": {
          let res = stringifyItem(token);
          if (token.end)
            for (const st of token.end)
              res += st.source;
          return res;
        }
        default: {
          let res = token.source;
          if ("end" in token && token.end)
            for (const st of token.end)
              res += st.source;
          return res;
        }
      }
    }
    function stringifyItem({ start, key, sep, value }) {
      let res = "";
      for (const st of start)
        res += st.source;
      if (key)
        res += stringifyToken(key);
      if (sep)
        for (const st of sep)
          res += st.source;
      if (value)
        res += stringifyToken(value);
      return res;
    }
    exports.stringify = stringify;
  }
});

// node_modules/yaml/dist/parse/cst-visit.js
var require_cst_visit = __commonJS({
  "node_modules/yaml/dist/parse/cst-visit.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var BREAK = /* @__PURE__ */ Symbol("break visit");
    var SKIP = /* @__PURE__ */ Symbol("skip children");
    var REMOVE = /* @__PURE__ */ Symbol("remove item");
    function visit(cst, visitor) {
      if ("type" in cst && cst.type === "document")
        cst = { start: cst.start, value: cst.value };
      _visit(Object.freeze([]), cst, visitor);
    }
    visit.BREAK = BREAK;
    visit.SKIP = SKIP;
    visit.REMOVE = REMOVE;
    visit.itemAtPath = (cst, path) => {
      let item = cst;
      for (const [field, index] of path) {
        const tok = item?.[field];
        if (tok && "items" in tok) {
          item = tok.items[index];
        } else
          return void 0;
      }
      return item;
    };
    visit.parentCollection = (cst, path) => {
      const parent = visit.itemAtPath(cst, path.slice(0, -1));
      const field = path[path.length - 1][0];
      const coll = parent?.[field];
      if (coll && "items" in coll)
        return coll;
      throw new Error("Parent collection not found");
    };
    function _visit(path, item, visitor) {
      let ctrl = visitor(item, path);
      if (typeof ctrl === "symbol")
        return ctrl;
      for (const field of ["key", "value"]) {
        const token = item[field];
        if (token && "items" in token) {
          for (let i = 0; i < token.items.length; ++i) {
            const ci = _visit(Object.freeze(path.concat([[field, i]])), token.items[i], visitor);
            if (typeof ci === "number")
              i = ci - 1;
            else if (ci === BREAK)
              return BREAK;
            else if (ci === REMOVE) {
              token.items.splice(i, 1);
              i -= 1;
            }
          }
          if (typeof ctrl === "function" && field === "key")
            ctrl = ctrl(item, path);
        }
      }
      return typeof ctrl === "function" ? ctrl(item, path) : ctrl;
    }
    exports.visit = visit;
  }
});

// node_modules/yaml/dist/parse/cst.js
var require_cst = __commonJS({
  "node_modules/yaml/dist/parse/cst.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var cstScalar = require_cst_scalar();
    var cstStringify = require_cst_stringify();
    var cstVisit = require_cst_visit();
    var BOM = "\uFEFF";
    var DOCUMENT = "";
    var FLOW_END = "";
    var SCALAR = "";
    var isCollection = (token) => !!token && "items" in token;
    var isScalar = (token) => !!token && (token.type === "scalar" || token.type === "single-quoted-scalar" || token.type === "double-quoted-scalar" || token.type === "block-scalar");
    function prettyToken(token) {
      switch (token) {
        case BOM:
          return "<BOM>";
        case DOCUMENT:
          return "<DOC>";
        case FLOW_END:
          return "<FLOW_END>";
        case SCALAR:
          return "<SCALAR>";
        default:
          return JSON.stringify(token);
      }
    }
    function tokenType(source) {
      switch (source) {
        case BOM:
          return "byte-order-mark";
        case DOCUMENT:
          return "doc-mode";
        case FLOW_END:
          return "flow-error-end";
        case SCALAR:
          return "scalar";
        case "---":
          return "doc-start";
        case "...":
          return "doc-end";
        case "":
        case "\n":
        case "\r\n":
          return "newline";
        case "-":
          return "seq-item-ind";
        case "?":
          return "explicit-key-ind";
        case ":":
          return "map-value-ind";
        case "{":
          return "flow-map-start";
        case "}":
          return "flow-map-end";
        case "[":
          return "flow-seq-start";
        case "]":
          return "flow-seq-end";
        case ",":
          return "comma";
      }
      switch (source[0]) {
        case " ":
        case "	":
          return "space";
        case "#":
          return "comment";
        case "%":
          return "directive-line";
        case "*":
          return "alias";
        case "&":
          return "anchor";
        case "!":
          return "tag";
        case "'":
          return "single-quoted-scalar";
        case '"':
          return "double-quoted-scalar";
        case "|":
        case ">":
          return "block-scalar-header";
      }
      return null;
    }
    exports.createScalarToken = cstScalar.createScalarToken;
    exports.resolveAsScalar = cstScalar.resolveAsScalar;
    exports.setScalarValue = cstScalar.setScalarValue;
    exports.stringify = cstStringify.stringify;
    exports.visit = cstVisit.visit;
    exports.BOM = BOM;
    exports.DOCUMENT = DOCUMENT;
    exports.FLOW_END = FLOW_END;
    exports.SCALAR = SCALAR;
    exports.isCollection = isCollection;
    exports.isScalar = isScalar;
    exports.prettyToken = prettyToken;
    exports.tokenType = tokenType;
  }
});

// node_modules/yaml/dist/parse/lexer.js
var require_lexer = __commonJS({
  "node_modules/yaml/dist/parse/lexer.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var cst = require_cst();
    function isEmpty(ch) {
      switch (ch) {
        case void 0:
        case " ":
        case "\n":
        case "\r":
        case "	":
          return true;
        default:
          return false;
      }
    }
    var hexDigits = new Set("0123456789ABCDEFabcdef");
    var tagChars = new Set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-#;/?:@&=+$_.!~*'()");
    var flowIndicatorChars = new Set(",[]{}");
    var invalidAnchorChars = new Set(" ,[]{}\n\r	");
    var isNotAnchorChar = (ch) => !ch || invalidAnchorChars.has(ch);
    var Lexer = class {
      constructor() {
        this.atEnd = false;
        this.blockScalarIndent = -1;
        this.blockScalarKeep = false;
        this.buffer = "";
        this.flowKey = false;
        this.flowLevel = 0;
        this.indentNext = 0;
        this.indentValue = 0;
        this.lineEndPos = null;
        this.next = null;
        this.pos = 0;
      }
      /**
       * Generate YAML tokens from the `source` string. If `incomplete`,
       * a part of the last line may be left as a buffer for the next call.
       *
       * @returns A generator of lexical tokens
       */
      *lex(source, incomplete = false) {
        if (source) {
          if (typeof source !== "string")
            throw TypeError("source is not a string");
          this.buffer = this.buffer ? this.buffer + source : source;
          this.lineEndPos = null;
        }
        this.atEnd = !incomplete;
        let next = this.next ?? "stream";
        while (next && (incomplete || this.hasChars(1)))
          next = yield* this.parseNext(next);
      }
      atLineEnd() {
        let i = this.pos;
        let ch = this.buffer[i];
        while (ch === " " || ch === "	")
          ch = this.buffer[++i];
        if (!ch || ch === "#" || ch === "\n")
          return true;
        if (ch === "\r")
          return this.buffer[i + 1] === "\n";
        return false;
      }
      charAt(n) {
        return this.buffer[this.pos + n];
      }
      continueScalar(offset) {
        let ch = this.buffer[offset];
        if (this.indentNext > 0) {
          let indent = 0;
          while (ch === " ")
            ch = this.buffer[++indent + offset];
          if (ch === "\r") {
            const next = this.buffer[indent + offset + 1];
            if (next === "\n" || !next && !this.atEnd)
              return offset + indent + 1;
          }
          return ch === "\n" || indent >= this.indentNext || !ch && !this.atEnd ? offset + indent : -1;
        }
        if (ch === "-" || ch === ".") {
          const dt = this.buffer.substr(offset, 3);
          if ((dt === "---" || dt === "...") && isEmpty(this.buffer[offset + 3]))
            return -1;
        }
        return offset;
      }
      getLine() {
        let end = this.lineEndPos;
        if (typeof end !== "number" || end !== -1 && end < this.pos) {
          end = this.buffer.indexOf("\n", this.pos);
          this.lineEndPos = end;
        }
        if (end === -1)
          return this.atEnd ? this.buffer.substring(this.pos) : null;
        if (this.buffer[end - 1] === "\r")
          end -= 1;
        return this.buffer.substring(this.pos, end);
      }
      hasChars(n) {
        return this.pos + n <= this.buffer.length;
      }
      setNext(state) {
        this.buffer = this.buffer.substring(this.pos);
        this.pos = 0;
        this.lineEndPos = null;
        this.next = state;
        return null;
      }
      peek(n) {
        return this.buffer.substr(this.pos, n);
      }
      *parseNext(next) {
        switch (next) {
          case "stream":
            return yield* this.parseStream();
          case "line-start":
            return yield* this.parseLineStart();
          case "block-start":
            return yield* this.parseBlockStart();
          case "doc":
            return yield* this.parseDocument();
          case "flow":
            return yield* this.parseFlowCollection();
          case "quoted-scalar":
            return yield* this.parseQuotedScalar();
          case "block-scalar":
            return yield* this.parseBlockScalar();
          case "plain-scalar":
            return yield* this.parsePlainScalar();
        }
      }
      *parseStream() {
        let line = this.getLine();
        if (line === null)
          return this.setNext("stream");
        if (line[0] === cst.BOM) {
          yield* this.pushCount(1);
          line = line.substring(1);
        }
        if (line[0] === "%") {
          let dirEnd = line.length;
          let cs = line.indexOf("#");
          while (cs !== -1) {
            const ch = line[cs - 1];
            if (ch === " " || ch === "	") {
              dirEnd = cs - 1;
              break;
            } else {
              cs = line.indexOf("#", cs + 1);
            }
          }
          while (true) {
            const ch = line[dirEnd - 1];
            if (ch === " " || ch === "	")
              dirEnd -= 1;
            else
              break;
          }
          const n = (yield* this.pushCount(dirEnd)) + (yield* this.pushSpaces(true));
          yield* this.pushCount(line.length - n);
          this.pushNewline();
          return "stream";
        }
        if (this.atLineEnd()) {
          const sp = yield* this.pushSpaces(true);
          yield* this.pushCount(line.length - sp);
          yield* this.pushNewline();
          return "stream";
        }
        yield cst.DOCUMENT;
        return yield* this.parseLineStart();
      }
      *parseLineStart() {
        const ch = this.charAt(0);
        if (!ch && !this.atEnd)
          return this.setNext("line-start");
        if (ch === "-" || ch === ".") {
          if (!this.atEnd && !this.hasChars(4))
            return this.setNext("line-start");
          const s = this.peek(3);
          if ((s === "---" || s === "...") && isEmpty(this.charAt(3))) {
            yield* this.pushCount(3);
            this.indentValue = 0;
            this.indentNext = 0;
            return s === "---" ? "doc" : "stream";
          }
        }
        this.indentValue = yield* this.pushSpaces(false);
        if (this.indentNext > this.indentValue && !isEmpty(this.charAt(1)))
          this.indentNext = this.indentValue;
        return yield* this.parseBlockStart();
      }
      *parseBlockStart() {
        const [ch0, ch1] = this.peek(2);
        if (!ch1 && !this.atEnd)
          return this.setNext("block-start");
        if ((ch0 === "-" || ch0 === "?" || ch0 === ":") && isEmpty(ch1)) {
          const n = (yield* this.pushCount(1)) + (yield* this.pushSpaces(true));
          this.indentNext = this.indentValue + 1;
          this.indentValue += n;
          return "block-start";
        }
        return "doc";
      }
      *parseDocument() {
        yield* this.pushSpaces(true);
        const line = this.getLine();
        if (line === null)
          return this.setNext("doc");
        let n = yield* this.pushIndicators();
        switch (line[n]) {
          case "#":
            yield* this.pushCount(line.length - n);
          // fallthrough
          case void 0:
            yield* this.pushNewline();
            return yield* this.parseLineStart();
          case "{":
          case "[":
            yield* this.pushCount(1);
            this.flowKey = false;
            this.flowLevel = 1;
            return "flow";
          case "}":
          case "]":
            yield* this.pushCount(1);
            return "doc";
          case "*":
            yield* this.pushUntil(isNotAnchorChar);
            return "doc";
          case '"':
          case "'":
            return yield* this.parseQuotedScalar();
          case "|":
          case ">":
            n += yield* this.parseBlockScalarHeader();
            n += yield* this.pushSpaces(true);
            yield* this.pushCount(line.length - n);
            yield* this.pushNewline();
            return yield* this.parseBlockScalar();
          default:
            return yield* this.parsePlainScalar();
        }
      }
      *parseFlowCollection() {
        let nl, sp;
        let indent = -1;
        do {
          nl = yield* this.pushNewline();
          if (nl > 0) {
            sp = yield* this.pushSpaces(false);
            this.indentValue = indent = sp;
          } else {
            sp = 0;
          }
          sp += yield* this.pushSpaces(true);
        } while (nl + sp > 0);
        const line = this.getLine();
        if (line === null)
          return this.setNext("flow");
        if (indent !== -1 && indent < this.indentNext && line[0] !== "#" || indent === 0 && (line.startsWith("---") || line.startsWith("...")) && isEmpty(line[3])) {
          const atFlowEndMarker = indent === this.indentNext - 1 && this.flowLevel === 1 && (line[0] === "]" || line[0] === "}");
          if (!atFlowEndMarker) {
            this.flowLevel = 0;
            yield cst.FLOW_END;
            return yield* this.parseLineStart();
          }
        }
        let n = 0;
        while (line[n] === ",") {
          n += yield* this.pushCount(1);
          n += yield* this.pushSpaces(true);
          this.flowKey = false;
        }
        n += yield* this.pushIndicators();
        switch (line[n]) {
          case void 0:
            return "flow";
          case "#":
            yield* this.pushCount(line.length - n);
            return "flow";
          case "{":
          case "[":
            yield* this.pushCount(1);
            this.flowKey = false;
            this.flowLevel += 1;
            return "flow";
          case "}":
          case "]":
            yield* this.pushCount(1);
            this.flowKey = true;
            this.flowLevel -= 1;
            return this.flowLevel ? "flow" : "doc";
          case "*":
            yield* this.pushUntil(isNotAnchorChar);
            return "flow";
          case '"':
          case "'":
            this.flowKey = true;
            return yield* this.parseQuotedScalar();
          case ":": {
            const next = this.charAt(1);
            if (this.flowKey || isEmpty(next) || next === ",") {
              this.flowKey = false;
              yield* this.pushCount(1);
              yield* this.pushSpaces(true);
              return "flow";
            }
          }
          // fallthrough
          default:
            this.flowKey = false;
            return yield* this.parsePlainScalar();
        }
      }
      *parseQuotedScalar() {
        const quote = this.charAt(0);
        let end = this.buffer.indexOf(quote, this.pos + 1);
        if (quote === "'") {
          while (end !== -1 && this.buffer[end + 1] === "'")
            end = this.buffer.indexOf("'", end + 2);
        } else {
          while (end !== -1) {
            let n = 0;
            while (this.buffer[end - 1 - n] === "\\")
              n += 1;
            if (n % 2 === 0)
              break;
            end = this.buffer.indexOf('"', end + 1);
          }
        }
        const qb = this.buffer.substring(0, end);
        let nl = qb.indexOf("\n", this.pos);
        if (nl !== -1) {
          while (nl !== -1) {
            const cs = this.continueScalar(nl + 1);
            if (cs === -1)
              break;
            nl = qb.indexOf("\n", cs);
          }
          if (nl !== -1) {
            end = nl - (qb[nl - 1] === "\r" ? 2 : 1);
          }
        }
        if (end === -1) {
          if (!this.atEnd)
            return this.setNext("quoted-scalar");
          end = this.buffer.length;
        }
        yield* this.pushToIndex(end + 1, false);
        return this.flowLevel ? "flow" : "doc";
      }
      *parseBlockScalarHeader() {
        this.blockScalarIndent = -1;
        this.blockScalarKeep = false;
        let i = this.pos;
        while (true) {
          const ch = this.buffer[++i];
          if (ch === "+")
            this.blockScalarKeep = true;
          else if (ch > "0" && ch <= "9")
            this.blockScalarIndent = Number(ch) - 1;
          else if (ch !== "-")
            break;
        }
        return yield* this.pushUntil((ch) => isEmpty(ch) || ch === "#");
      }
      *parseBlockScalar() {
        let nl = this.pos - 1;
        let indent = 0;
        let ch;
        loop: for (let i2 = this.pos; ch = this.buffer[i2]; ++i2) {
          switch (ch) {
            case " ":
              indent += 1;
              break;
            case "\n":
              nl = i2;
              indent = 0;
              break;
            case "\r": {
              const next = this.buffer[i2 + 1];
              if (!next && !this.atEnd)
                return this.setNext("block-scalar");
              if (next === "\n")
                break;
            }
            // fallthrough
            default:
              break loop;
          }
        }
        if (!ch && !this.atEnd)
          return this.setNext("block-scalar");
        if (indent >= this.indentNext) {
          if (this.blockScalarIndent === -1)
            this.indentNext = indent;
          else {
            this.indentNext = this.blockScalarIndent + (this.indentNext === 0 ? 1 : this.indentNext);
          }
          do {
            const cs = this.continueScalar(nl + 1);
            if (cs === -1)
              break;
            nl = this.buffer.indexOf("\n", cs);
          } while (nl !== -1);
          if (nl === -1) {
            if (!this.atEnd)
              return this.setNext("block-scalar");
            nl = this.buffer.length;
          }
        }
        let i = nl + 1;
        ch = this.buffer[i];
        while (ch === " ")
          ch = this.buffer[++i];
        if (ch === "	") {
          while (ch === "	" || ch === " " || ch === "\r" || ch === "\n")
            ch = this.buffer[++i];
          nl = i - 1;
        } else if (!this.blockScalarKeep) {
          do {
            let i2 = nl - 1;
            let ch2 = this.buffer[i2];
            if (ch2 === "\r")
              ch2 = this.buffer[--i2];
            const lastChar = i2;
            while (ch2 === " ")
              ch2 = this.buffer[--i2];
            if (ch2 === "\n" && i2 >= this.pos && i2 + 1 + indent > lastChar)
              nl = i2;
            else
              break;
          } while (true);
        }
        yield cst.SCALAR;
        yield* this.pushToIndex(nl + 1, true);
        return yield* this.parseLineStart();
      }
      *parsePlainScalar() {
        const inFlow = this.flowLevel > 0;
        let end = this.pos - 1;
        let i = this.pos - 1;
        let ch;
        while (ch = this.buffer[++i]) {
          if (ch === ":") {
            const next = this.buffer[i + 1];
            if (isEmpty(next) || inFlow && flowIndicatorChars.has(next))
              break;
            end = i;
          } else if (isEmpty(ch)) {
            let next = this.buffer[i + 1];
            if (ch === "\r") {
              if (next === "\n") {
                i += 1;
                ch = "\n";
                next = this.buffer[i + 1];
              } else
                end = i;
            }
            if (next === "#" || inFlow && flowIndicatorChars.has(next))
              break;
            if (ch === "\n") {
              const cs = this.continueScalar(i + 1);
              if (cs === -1)
                break;
              i = Math.max(i, cs - 2);
            }
          } else {
            if (inFlow && flowIndicatorChars.has(ch))
              break;
            end = i;
          }
        }
        if (!ch && !this.atEnd)
          return this.setNext("plain-scalar");
        yield cst.SCALAR;
        yield* this.pushToIndex(end + 1, true);
        return inFlow ? "flow" : "doc";
      }
      *pushCount(n) {
        if (n > 0) {
          yield this.buffer.substr(this.pos, n);
          this.pos += n;
          return n;
        }
        return 0;
      }
      *pushToIndex(i, allowEmpty) {
        const s = this.buffer.slice(this.pos, i);
        if (s) {
          yield s;
          this.pos += s.length;
          return s.length;
        } else if (allowEmpty)
          yield "";
        return 0;
      }
      *pushIndicators() {
        let n = 0;
        loop: while (true) {
          switch (this.charAt(0)) {
            case "!":
              n += yield* this.pushTag();
              n += yield* this.pushSpaces(true);
              continue loop;
            case "&":
              n += yield* this.pushUntil(isNotAnchorChar);
              n += yield* this.pushSpaces(true);
              continue loop;
            case "-":
            // this is an error
            case "?":
            // this is an error outside flow collections
            case ":": {
              const inFlow = this.flowLevel > 0;
              const ch1 = this.charAt(1);
              if (isEmpty(ch1) || inFlow && flowIndicatorChars.has(ch1)) {
                if (!inFlow)
                  this.indentNext = this.indentValue + 1;
                else if (this.flowKey)
                  this.flowKey = false;
                n += yield* this.pushCount(1);
                n += yield* this.pushSpaces(true);
                continue loop;
              }
            }
          }
          break loop;
        }
        return n;
      }
      *pushTag() {
        if (this.charAt(1) === "<") {
          let i = this.pos + 2;
          let ch = this.buffer[i];
          while (!isEmpty(ch) && ch !== ">")
            ch = this.buffer[++i];
          return yield* this.pushToIndex(ch === ">" ? i + 1 : i, false);
        } else {
          let i = this.pos + 1;
          let ch = this.buffer[i];
          while (ch) {
            if (tagChars.has(ch))
              ch = this.buffer[++i];
            else if (ch === "%" && hexDigits.has(this.buffer[i + 1]) && hexDigits.has(this.buffer[i + 2])) {
              ch = this.buffer[i += 3];
            } else
              break;
          }
          return yield* this.pushToIndex(i, false);
        }
      }
      *pushNewline() {
        const ch = this.buffer[this.pos];
        if (ch === "\n")
          return yield* this.pushCount(1);
        else if (ch === "\r" && this.charAt(1) === "\n")
          return yield* this.pushCount(2);
        else
          return 0;
      }
      *pushSpaces(allowTabs) {
        let i = this.pos - 1;
        let ch;
        do {
          ch = this.buffer[++i];
        } while (ch === " " || allowTabs && ch === "	");
        const n = i - this.pos;
        if (n > 0) {
          yield this.buffer.substr(this.pos, n);
          this.pos = i;
        }
        return n;
      }
      *pushUntil(test) {
        let i = this.pos;
        let ch = this.buffer[i];
        while (!test(ch))
          ch = this.buffer[++i];
        return yield* this.pushToIndex(i, false);
      }
    };
    exports.Lexer = Lexer;
  }
});

// node_modules/yaml/dist/parse/line-counter.js
var require_line_counter = __commonJS({
  "node_modules/yaml/dist/parse/line-counter.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var LineCounter = class {
      constructor() {
        this.lineStarts = [];
        this.addNewLine = (offset) => this.lineStarts.push(offset);
        this.linePos = (offset) => {
          let low = 0;
          let high = this.lineStarts.length;
          while (low < high) {
            const mid = low + high >> 1;
            if (this.lineStarts[mid] < offset)
              low = mid + 1;
            else
              high = mid;
          }
          if (this.lineStarts[low] === offset)
            return { line: low + 1, col: 1 };
          if (low === 0)
            return { line: 0, col: offset };
          const start = this.lineStarts[low - 1];
          return { line: low, col: offset - start + 1 };
        };
      }
    };
    exports.LineCounter = LineCounter;
  }
});

// node_modules/yaml/dist/parse/parser.js
var require_parser = __commonJS({
  "node_modules/yaml/dist/parse/parser.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var node_process = __require("process");
    var cst = require_cst();
    var lexer = require_lexer();
    function includesToken(list, type) {
      for (let i = 0; i < list.length; ++i)
        if (list[i].type === type)
          return true;
      return false;
    }
    function findNonEmptyIndex(list) {
      for (let i = 0; i < list.length; ++i) {
        switch (list[i].type) {
          case "space":
          case "comment":
          case "newline":
            break;
          default:
            return i;
        }
      }
      return -1;
    }
    function isFlowToken(token) {
      switch (token?.type) {
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar":
        case "flow-collection":
          return true;
        default:
          return false;
      }
    }
    function getPrevProps(parent) {
      switch (parent.type) {
        case "document":
          return parent.start;
        case "block-map": {
          const it = parent.items[parent.items.length - 1];
          return it.sep ?? it.start;
        }
        case "block-seq":
          return parent.items[parent.items.length - 1].start;
        /* istanbul ignore next should not happen */
        default:
          return [];
      }
    }
    function getFirstKeyStartProps(prev) {
      if (prev.length === 0)
        return [];
      let i = prev.length;
      loop: while (--i >= 0) {
        switch (prev[i].type) {
          case "doc-start":
          case "explicit-key-ind":
          case "map-value-ind":
          case "seq-item-ind":
          case "newline":
            break loop;
        }
      }
      while (prev[++i]?.type === "space") {
      }
      return prev.splice(i, prev.length);
    }
    function arrayPushArray(target, source) {
      if (source.length < 1e5)
        Array.prototype.push.apply(target, source);
      else
        for (let i = 0; i < source.length; ++i)
          target.push(source[i]);
    }
    function fixFlowSeqItems(fc) {
      if (fc.start.type === "flow-seq-start") {
        for (const it of fc.items) {
          if (it.sep && !it.value && !includesToken(it.start, "explicit-key-ind") && !includesToken(it.sep, "map-value-ind")) {
            if (it.key)
              it.value = it.key;
            delete it.key;
            if (isFlowToken(it.value)) {
              if (it.value.end)
                arrayPushArray(it.value.end, it.sep);
              else
                it.value.end = it.sep;
            } else
              arrayPushArray(it.start, it.sep);
            delete it.sep;
          }
        }
      }
    }
    var Parser = class {
      /**
       * @param onNewLine - If defined, called separately with the start position of
       *   each new line (in `parse()`, including the start of input).
       */
      constructor(onNewLine) {
        this.atNewLine = true;
        this.atScalar = false;
        this.indent = 0;
        this.offset = 0;
        this.onKeyLine = false;
        this.stack = [];
        this.source = "";
        this.type = "";
        this.lexer = new lexer.Lexer();
        this.onNewLine = onNewLine;
      }
      /**
       * Parse `source` as a YAML stream.
       * If `incomplete`, a part of the last line may be left as a buffer for the next call.
       *
       * Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
       *
       * @returns A generator of tokens representing each directive, document, and other structure.
       */
      *parse(source, incomplete = false) {
        if (this.onNewLine && this.offset === 0)
          this.onNewLine(0);
        for (const lexeme of this.lexer.lex(source, incomplete))
          yield* this.next(lexeme);
        if (!incomplete)
          yield* this.end();
      }
      /**
       * Advance the parser by the `source` of one lexical token.
       */
      *next(source) {
        this.source = source;
        if (node_process.env.LOG_TOKENS)
          console.log("|", cst.prettyToken(source));
        if (this.atScalar) {
          this.atScalar = false;
          yield* this.step();
          this.offset += source.length;
          return;
        }
        const type = cst.tokenType(source);
        if (!type) {
          const message = `Not a YAML token: ${source}`;
          yield* this.pop({ type: "error", offset: this.offset, message, source });
          this.offset += source.length;
        } else if (type === "scalar") {
          this.atNewLine = false;
          this.atScalar = true;
          this.type = "scalar";
        } else {
          this.type = type;
          yield* this.step();
          switch (type) {
            case "newline":
              this.atNewLine = true;
              this.indent = 0;
              if (this.onNewLine)
                this.onNewLine(this.offset + source.length);
              break;
            case "space":
              if (this.atNewLine && source[0] === " ")
                this.indent += source.length;
              break;
            case "explicit-key-ind":
            case "map-value-ind":
            case "seq-item-ind":
              if (this.atNewLine)
                this.indent += source.length;
              break;
            case "doc-mode":
            case "flow-error-end":
              return;
            default:
              this.atNewLine = false;
          }
          this.offset += source.length;
        }
      }
      /** Call at end of input to push out any remaining constructions */
      *end() {
        while (this.stack.length > 0)
          yield* this.pop();
      }
      get sourceToken() {
        const st = {
          type: this.type,
          offset: this.offset,
          indent: this.indent,
          source: this.source
        };
        return st;
      }
      *step() {
        const top = this.peek(1);
        if (this.type === "doc-end" && top?.type !== "doc-end") {
          while (this.stack.length > 0)
            yield* this.pop();
          this.stack.push({
            type: "doc-end",
            offset: this.offset,
            source: this.source
          });
          return;
        }
        if (!top)
          return yield* this.stream();
        switch (top.type) {
          case "document":
            return yield* this.document(top);
          case "alias":
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar":
            return yield* this.scalar(top);
          case "block-scalar":
            return yield* this.blockScalar(top);
          case "block-map":
            return yield* this.blockMap(top);
          case "block-seq":
            return yield* this.blockSequence(top);
          case "flow-collection":
            return yield* this.flowCollection(top);
          case "doc-end":
            return yield* this.documentEnd(top);
        }
        yield* this.pop();
      }
      peek(n) {
        return this.stack[this.stack.length - n];
      }
      *pop(error) {
        const token = error ?? this.stack.pop();
        if (!token) {
          const message = "Tried to pop an empty stack";
          yield { type: "error", offset: this.offset, source: "", message };
        } else if (this.stack.length === 0) {
          yield token;
        } else {
          const top = this.peek(1);
          if (token.type === "block-scalar") {
            token.indent = "indent" in top ? top.indent : 0;
          } else if (token.type === "flow-collection" && top.type === "document") {
            token.indent = 0;
          }
          if (token.type === "flow-collection")
            fixFlowSeqItems(token);
          switch (top.type) {
            case "document":
              top.value = token;
              break;
            case "block-scalar":
              top.props.push(token);
              break;
            case "block-map": {
              const it = top.items[top.items.length - 1];
              if (it.value) {
                top.items.push({ start: [], key: token, sep: [] });
                this.onKeyLine = true;
                return;
              } else if (it.sep) {
                it.value = token;
              } else {
                Object.assign(it, { key: token, sep: [] });
                this.onKeyLine = !it.explicitKey;
                return;
              }
              break;
            }
            case "block-seq": {
              const it = top.items[top.items.length - 1];
              if (it.value)
                top.items.push({ start: [], value: token });
              else
                it.value = token;
              break;
            }
            case "flow-collection": {
              const it = top.items[top.items.length - 1];
              if (!it || it.value)
                top.items.push({ start: [], key: token, sep: [] });
              else if (it.sep)
                it.value = token;
              else
                Object.assign(it, { key: token, sep: [] });
              return;
            }
            /* istanbul ignore next should not happen */
            default:
              yield* this.pop();
              yield* this.pop(token);
          }
          if ((top.type === "document" || top.type === "block-map" || top.type === "block-seq") && (token.type === "block-map" || token.type === "block-seq")) {
            const last = token.items[token.items.length - 1];
            if (last && !last.sep && !last.value && last.start.length > 0 && findNonEmptyIndex(last.start) === -1 && (token.indent === 0 || last.start.every((st) => st.type !== "comment" || st.indent < token.indent))) {
              if (top.type === "document")
                top.end = last.start;
              else
                top.items.push({ start: last.start });
              token.items.splice(-1, 1);
            }
          }
        }
      }
      *stream() {
        switch (this.type) {
          case "directive-line":
            yield { type: "directive", offset: this.offset, source: this.source };
            return;
          case "byte-order-mark":
          case "space":
          case "comment":
          case "newline":
            yield this.sourceToken;
            return;
          case "doc-mode":
          case "doc-start": {
            const doc = {
              type: "document",
              offset: this.offset,
              start: []
            };
            if (this.type === "doc-start")
              doc.start.push(this.sourceToken);
            this.stack.push(doc);
            return;
          }
        }
        yield {
          type: "error",
          offset: this.offset,
          message: `Unexpected ${this.type} token in YAML stream`,
          source: this.source
        };
      }
      *document(doc) {
        if (doc.value)
          return yield* this.lineEnd(doc);
        switch (this.type) {
          case "doc-start": {
            if (findNonEmptyIndex(doc.start) !== -1) {
              yield* this.pop();
              yield* this.step();
            } else
              doc.start.push(this.sourceToken);
            return;
          }
          case "anchor":
          case "tag":
          case "space":
          case "comment":
          case "newline":
            doc.start.push(this.sourceToken);
            return;
        }
        const bv = this.startBlockValue(doc);
        if (bv)
          this.stack.push(bv);
        else {
          yield {
            type: "error",
            offset: this.offset,
            message: `Unexpected ${this.type} token in YAML document`,
            source: this.source
          };
        }
      }
      *scalar(scalar) {
        if (this.type === "map-value-ind") {
          const prev = getPrevProps(this.peek(2));
          const start = getFirstKeyStartProps(prev);
          let sep;
          if (scalar.end) {
            sep = scalar.end;
            sep.push(this.sourceToken);
            delete scalar.end;
          } else
            sep = [this.sourceToken];
          const map = {
            type: "block-map",
            offset: scalar.offset,
            indent: scalar.indent,
            items: [{ start, key: scalar, sep }]
          };
          this.onKeyLine = true;
          this.stack[this.stack.length - 1] = map;
        } else
          yield* this.lineEnd(scalar);
      }
      *blockScalar(scalar) {
        switch (this.type) {
          case "space":
          case "comment":
          case "newline":
            scalar.props.push(this.sourceToken);
            return;
          case "scalar":
            scalar.source = this.source;
            this.atNewLine = true;
            this.indent = 0;
            if (this.onNewLine) {
              let nl = this.source.indexOf("\n") + 1;
              while (nl !== 0) {
                this.onNewLine(this.offset + nl);
                nl = this.source.indexOf("\n", nl) + 1;
              }
            }
            yield* this.pop();
            break;
          /* istanbul ignore next should not happen */
          default:
            yield* this.pop();
            yield* this.step();
        }
      }
      *blockMap(map) {
        const it = map.items[map.items.length - 1];
        switch (this.type) {
          case "newline":
            this.onKeyLine = false;
            if (it.value) {
              const end = "end" in it.value ? it.value.end : void 0;
              const last = Array.isArray(end) ? end[end.length - 1] : void 0;
              if (last?.type === "comment")
                end?.push(this.sourceToken);
              else
                map.items.push({ start: [this.sourceToken] });
            } else if (it.sep) {
              it.sep.push(this.sourceToken);
            } else {
              it.start.push(this.sourceToken);
            }
            return;
          case "space":
          case "comment":
            if (it.value) {
              map.items.push({ start: [this.sourceToken] });
            } else if (it.sep) {
              it.sep.push(this.sourceToken);
            } else {
              if (this.atIndentedComment(it.start, map.indent)) {
                const prev = map.items[map.items.length - 2];
                const end = prev?.value?.end;
                if (Array.isArray(end)) {
                  arrayPushArray(end, it.start);
                  end.push(this.sourceToken);
                  map.items.pop();
                  return;
                }
              }
              it.start.push(this.sourceToken);
            }
            return;
        }
        if (this.indent >= map.indent) {
          const atMapIndent = !this.onKeyLine && this.indent === map.indent;
          const atNextItem = atMapIndent && (it.sep || it.explicitKey) && this.type !== "seq-item-ind";
          let start = [];
          if (atNextItem && it.sep && !it.value) {
            const nl = [];
            for (let i = 0; i < it.sep.length; ++i) {
              const st = it.sep[i];
              switch (st.type) {
                case "newline":
                  nl.push(i);
                  break;
                case "space":
                  break;
                case "comment":
                  if (st.indent > map.indent)
                    nl.length = 0;
                  break;
                default:
                  nl.length = 0;
              }
            }
            if (nl.length >= 2)
              start = it.sep.splice(nl[1]);
          }
          switch (this.type) {
            case "anchor":
            case "tag":
              if (atNextItem || it.value) {
                start.push(this.sourceToken);
                map.items.push({ start });
                this.onKeyLine = true;
              } else if (it.sep) {
                it.sep.push(this.sourceToken);
              } else {
                it.start.push(this.sourceToken);
              }
              return;
            case "explicit-key-ind":
              if (!it.sep && !it.explicitKey) {
                it.start.push(this.sourceToken);
                it.explicitKey = true;
              } else if (atNextItem || it.value) {
                start.push(this.sourceToken);
                map.items.push({ start, explicitKey: true });
              } else {
                this.stack.push({
                  type: "block-map",
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start: [this.sourceToken], explicitKey: true }]
                });
              }
              this.onKeyLine = true;
              return;
            case "map-value-ind":
              if (it.explicitKey) {
                if (!it.sep) {
                  if (includesToken(it.start, "newline")) {
                    Object.assign(it, { key: null, sep: [this.sourceToken] });
                  } else {
                    const start2 = getFirstKeyStartProps(it.start);
                    this.stack.push({
                      type: "block-map",
                      offset: this.offset,
                      indent: this.indent,
                      items: [{ start: start2, key: null, sep: [this.sourceToken] }]
                    });
                  }
                } else if (it.value) {
                  map.items.push({ start: [], key: null, sep: [this.sourceToken] });
                } else if (includesToken(it.sep, "map-value-ind")) {
                  this.stack.push({
                    type: "block-map",
                    offset: this.offset,
                    indent: this.indent,
                    items: [{ start, key: null, sep: [this.sourceToken] }]
                  });
                } else if (isFlowToken(it.key) && !includesToken(it.sep, "newline")) {
                  const start2 = getFirstKeyStartProps(it.start);
                  const key = it.key;
                  const sep = it.sep;
                  sep.push(this.sourceToken);
                  delete it.key;
                  delete it.sep;
                  this.stack.push({
                    type: "block-map",
                    offset: this.offset,
                    indent: this.indent,
                    items: [{ start: start2, key, sep }]
                  });
                } else if (start.length > 0) {
                  it.sep = it.sep.concat(start, this.sourceToken);
                } else {
                  it.sep.push(this.sourceToken);
                }
              } else {
                if (!it.sep) {
                  Object.assign(it, { key: null, sep: [this.sourceToken] });
                } else if (it.value || atNextItem) {
                  map.items.push({ start, key: null, sep: [this.sourceToken] });
                } else if (includesToken(it.sep, "map-value-ind")) {
                  this.stack.push({
                    type: "block-map",
                    offset: this.offset,
                    indent: this.indent,
                    items: [{ start: [], key: null, sep: [this.sourceToken] }]
                  });
                } else {
                  it.sep.push(this.sourceToken);
                }
              }
              this.onKeyLine = true;
              return;
            case "alias":
            case "scalar":
            case "single-quoted-scalar":
            case "double-quoted-scalar": {
              const fs = this.flowScalar(this.type);
              if (atNextItem || it.value) {
                map.items.push({ start, key: fs, sep: [] });
                this.onKeyLine = true;
              } else if (it.sep) {
                this.stack.push(fs);
              } else {
                Object.assign(it, { key: fs, sep: [] });
                this.onKeyLine = true;
              }
              return;
            }
            default: {
              const bv = this.startBlockValue(map);
              if (bv) {
                if (bv.type === "block-seq") {
                  if (!it.explicitKey && it.sep && !includesToken(it.sep, "newline")) {
                    yield* this.pop({
                      type: "error",
                      offset: this.offset,
                      message: "Unexpected block-seq-ind on same line with key",
                      source: this.source
                    });
                    return;
                  }
                } else if (atMapIndent) {
                  map.items.push({ start });
                }
                this.stack.push(bv);
                return;
              }
            }
          }
        }
        yield* this.pop();
        yield* this.step();
      }
      *blockSequence(seq) {
        const it = seq.items[seq.items.length - 1];
        switch (this.type) {
          case "newline":
            if (it.value) {
              const end = "end" in it.value ? it.value.end : void 0;
              const last = Array.isArray(end) ? end[end.length - 1] : void 0;
              if (last?.type === "comment")
                end?.push(this.sourceToken);
              else
                seq.items.push({ start: [this.sourceToken] });
            } else
              it.start.push(this.sourceToken);
            return;
          case "space":
          case "comment":
            if (it.value)
              seq.items.push({ start: [this.sourceToken] });
            else {
              if (this.atIndentedComment(it.start, seq.indent)) {
                const prev = seq.items[seq.items.length - 2];
                const end = prev?.value?.end;
                if (Array.isArray(end)) {
                  arrayPushArray(end, it.start);
                  end.push(this.sourceToken);
                  seq.items.pop();
                  return;
                }
              }
              it.start.push(this.sourceToken);
            }
            return;
          case "anchor":
          case "tag":
            if (it.value || this.indent <= seq.indent)
              break;
            it.start.push(this.sourceToken);
            return;
          case "seq-item-ind":
            if (this.indent !== seq.indent)
              break;
            if (it.value || includesToken(it.start, "seq-item-ind"))
              seq.items.push({ start: [this.sourceToken] });
            else
              it.start.push(this.sourceToken);
            return;
        }
        if (this.indent > seq.indent) {
          const bv = this.startBlockValue(seq);
          if (bv) {
            this.stack.push(bv);
            return;
          }
        }
        yield* this.pop();
        yield* this.step();
      }
      *flowCollection(fc) {
        const it = fc.items[fc.items.length - 1];
        if (this.type === "flow-error-end") {
          let top;
          do {
            yield* this.pop();
            top = this.peek(1);
          } while (top?.type === "flow-collection");
        } else if (fc.end.length === 0) {
          switch (this.type) {
            case "comma":
            case "explicit-key-ind":
              if (!it || it.sep)
                fc.items.push({ start: [this.sourceToken] });
              else
                it.start.push(this.sourceToken);
              return;
            case "map-value-ind":
              if (!it || it.value)
                fc.items.push({ start: [], key: null, sep: [this.sourceToken] });
              else if (it.sep)
                it.sep.push(this.sourceToken);
              else
                Object.assign(it, { key: null, sep: [this.sourceToken] });
              return;
            case "space":
            case "comment":
            case "newline":
            case "anchor":
            case "tag":
              if (!it || it.value)
                fc.items.push({ start: [this.sourceToken] });
              else if (it.sep)
                it.sep.push(this.sourceToken);
              else
                it.start.push(this.sourceToken);
              return;
            case "alias":
            case "scalar":
            case "single-quoted-scalar":
            case "double-quoted-scalar": {
              const fs = this.flowScalar(this.type);
              if (!it || it.value)
                fc.items.push({ start: [], key: fs, sep: [] });
              else if (it.sep)
                this.stack.push(fs);
              else
                Object.assign(it, { key: fs, sep: [] });
              return;
            }
            case "flow-map-end":
            case "flow-seq-end":
              fc.end.push(this.sourceToken);
              return;
          }
          const bv = this.startBlockValue(fc);
          if (bv)
            this.stack.push(bv);
          else {
            yield* this.pop();
            yield* this.step();
          }
        } else {
          const parent = this.peek(2);
          if (parent.type === "block-map" && (this.type === "map-value-ind" && parent.indent === fc.indent || this.type === "newline" && !parent.items[parent.items.length - 1].sep)) {
            yield* this.pop();
            yield* this.step();
          } else if (this.type === "map-value-ind" && parent.type !== "flow-collection") {
            const prev = getPrevProps(parent);
            const start = getFirstKeyStartProps(prev);
            fixFlowSeqItems(fc);
            const sep = fc.end.splice(1, fc.end.length);
            sep.push(this.sourceToken);
            const map = {
              type: "block-map",
              offset: fc.offset,
              indent: fc.indent,
              items: [{ start, key: fc, sep }]
            };
            this.onKeyLine = true;
            this.stack[this.stack.length - 1] = map;
          } else {
            yield* this.lineEnd(fc);
          }
        }
      }
      flowScalar(type) {
        if (this.onNewLine) {
          let nl = this.source.indexOf("\n") + 1;
          while (nl !== 0) {
            this.onNewLine(this.offset + nl);
            nl = this.source.indexOf("\n", nl) + 1;
          }
        }
        return {
          type,
          offset: this.offset,
          indent: this.indent,
          source: this.source
        };
      }
      startBlockValue(parent) {
        switch (this.type) {
          case "alias":
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar":
            return this.flowScalar(this.type);
          case "block-scalar-header":
            return {
              type: "block-scalar",
              offset: this.offset,
              indent: this.indent,
              props: [this.sourceToken],
              source: ""
            };
          case "flow-map-start":
          case "flow-seq-start":
            return {
              type: "flow-collection",
              offset: this.offset,
              indent: this.indent,
              start: this.sourceToken,
              items: [],
              end: []
            };
          case "seq-item-ind":
            return {
              type: "block-seq",
              offset: this.offset,
              indent: this.indent,
              items: [{ start: [this.sourceToken] }]
            };
          case "explicit-key-ind": {
            this.onKeyLine = true;
            const prev = getPrevProps(parent);
            const start = getFirstKeyStartProps(prev);
            start.push(this.sourceToken);
            return {
              type: "block-map",
              offset: this.offset,
              indent: this.indent,
              items: [{ start, explicitKey: true }]
            };
          }
          case "map-value-ind": {
            this.onKeyLine = true;
            const prev = getPrevProps(parent);
            const start = getFirstKeyStartProps(prev);
            return {
              type: "block-map",
              offset: this.offset,
              indent: this.indent,
              items: [{ start, key: null, sep: [this.sourceToken] }]
            };
          }
        }
        return null;
      }
      atIndentedComment(start, indent) {
        if (this.type !== "comment")
          return false;
        if (this.indent <= indent)
          return false;
        return start.every((st) => st.type === "newline" || st.type === "space");
      }
      *documentEnd(docEnd) {
        if (this.type !== "doc-mode") {
          if (docEnd.end)
            docEnd.end.push(this.sourceToken);
          else
            docEnd.end = [this.sourceToken];
          if (this.type === "newline")
            yield* this.pop();
        }
      }
      *lineEnd(token) {
        switch (this.type) {
          case "comma":
          case "doc-start":
          case "doc-end":
          case "flow-seq-end":
          case "flow-map-end":
          case "map-value-ind":
            yield* this.pop();
            yield* this.step();
            break;
          case "newline":
            this.onKeyLine = false;
          // fallthrough
          case "space":
          case "comment":
          default:
            if (token.end)
              token.end.push(this.sourceToken);
            else
              token.end = [this.sourceToken];
            if (this.type === "newline")
              yield* this.pop();
        }
      }
    };
    exports.Parser = Parser;
  }
});

// node_modules/yaml/dist/public-api.js
var require_public_api = __commonJS({
  "node_modules/yaml/dist/public-api.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var composer = require_composer();
    var Document = require_Document();
    var errors = require_errors();
    var log = require_log();
    var identity = require_identity();
    var lineCounter = require_line_counter();
    var parser = require_parser();
    function parseOptions(options) {
      const prettyErrors = options.prettyErrors !== false;
      const lineCounter$1 = options.lineCounter || prettyErrors && new lineCounter.LineCounter() || null;
      return { lineCounter: lineCounter$1, prettyErrors };
    }
    function parseAllDocuments(source, options = {}) {
      const { lineCounter: lineCounter2, prettyErrors } = parseOptions(options);
      const parser$1 = new parser.Parser(lineCounter2?.addNewLine);
      const composer$1 = new composer.Composer(options);
      const docs = Array.from(composer$1.compose(parser$1.parse(source)));
      if (prettyErrors && lineCounter2)
        for (const doc of docs) {
          doc.errors.forEach(errors.prettifyError(source, lineCounter2));
          doc.warnings.forEach(errors.prettifyError(source, lineCounter2));
        }
      if (docs.length > 0)
        return docs;
      return Object.assign([], { empty: true }, composer$1.streamInfo());
    }
    function parseDocument(source, options = {}) {
      const { lineCounter: lineCounter2, prettyErrors } = parseOptions(options);
      const parser$1 = new parser.Parser(lineCounter2?.addNewLine);
      const composer$1 = new composer.Composer(options);
      let doc = null;
      for (const _doc of composer$1.compose(parser$1.parse(source), true, source.length)) {
        if (!doc)
          doc = _doc;
        else if (doc.options.logLevel !== "silent") {
          doc.errors.push(new errors.YAMLParseError(_doc.range.slice(0, 2), "MULTIPLE_DOCS", "Source contains multiple documents; please use YAML.parseAllDocuments()"));
          break;
        }
      }
      if (prettyErrors && lineCounter2) {
        doc.errors.forEach(errors.prettifyError(source, lineCounter2));
        doc.warnings.forEach(errors.prettifyError(source, lineCounter2));
      }
      return doc;
    }
    function parse(src, reviver, options) {
      let _reviver = void 0;
      if (typeof reviver === "function") {
        _reviver = reviver;
      } else if (options === void 0 && reviver && typeof reviver === "object") {
        options = reviver;
      }
      const doc = parseDocument(src, options);
      if (!doc)
        return null;
      doc.warnings.forEach((warning) => log.warn(doc.options.logLevel, warning));
      if (doc.errors.length > 0) {
        if (doc.options.logLevel !== "silent")
          throw doc.errors[0];
        else
          doc.errors = [];
      }
      return doc.toJS(Object.assign({ reviver: _reviver }, options));
    }
    function stringify(value, replacer, options) {
      let _replacer = null;
      if (typeof replacer === "function" || Array.isArray(replacer)) {
        _replacer = replacer;
      } else if (options === void 0 && replacer) {
        options = replacer;
      }
      if (typeof options === "string")
        options = options.length;
      if (typeof options === "number") {
        const indent = Math.round(options);
        options = indent < 1 ? void 0 : indent > 8 ? { indent: 8 } : { indent };
      }
      if (value === void 0) {
        const { keepUndefined } = options ?? replacer ?? {};
        if (!keepUndefined)
          return void 0;
      }
      if (identity.isDocument(value) && !_replacer)
        return value.toString(options);
      return new Document.Document(value, _replacer, options).toString(options);
    }
    exports.parse = parse;
    exports.parseAllDocuments = parseAllDocuments;
    exports.parseDocument = parseDocument;
    exports.stringify = stringify;
  }
});

// node_modules/yaml/dist/index.js
var require_dist = __commonJS({
  "node_modules/yaml/dist/index.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var composer = require_composer();
    var Document = require_Document();
    var Schema = require_Schema();
    var errors = require_errors();
    var Alias = require_Alias();
    var identity = require_identity();
    var Pair = require_Pair();
    var Scalar = require_Scalar();
    var YAMLMap = require_YAMLMap();
    var YAMLSeq = require_YAMLSeq();
    var cst = require_cst();
    var lexer = require_lexer();
    var lineCounter = require_line_counter();
    var parser = require_parser();
    var publicApi = require_public_api();
    var visit = require_visit();
    exports.Composer = composer.Composer;
    exports.Document = Document.Document;
    exports.Schema = Schema.Schema;
    exports.YAMLError = errors.YAMLError;
    exports.YAMLParseError = errors.YAMLParseError;
    exports.YAMLWarning = errors.YAMLWarning;
    exports.Alias = Alias.Alias;
    exports.isAlias = identity.isAlias;
    exports.isCollection = identity.isCollection;
    exports.isDocument = identity.isDocument;
    exports.isMap = identity.isMap;
    exports.isNode = identity.isNode;
    exports.isPair = identity.isPair;
    exports.isScalar = identity.isScalar;
    exports.isSeq = identity.isSeq;
    exports.Pair = Pair.Pair;
    exports.Scalar = Scalar.Scalar;
    exports.YAMLMap = YAMLMap.YAMLMap;
    exports.YAMLSeq = YAMLSeq.YAMLSeq;
    exports.CST = cst;
    exports.Lexer = lexer.Lexer;
    exports.LineCounter = lineCounter.LineCounter;
    exports.Parser = parser.Parser;
    exports.parse = publicApi.parse;
    exports.parseAllDocuments = publicApi.parseAllDocuments;
    exports.parseDocument = publicApi.parseDocument;
    exports.stringify = publicApi.stringify;
    exports.visit = visit.visit;
    exports.visitAsync = visit.visitAsync;
  }
});

// node_modules/picomatch/lib/constants.js
var require_constants = __commonJS({
  "node_modules/picomatch/lib/constants.js"(exports, module) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var WIN_SLASH = "\\\\/";
    var WIN_NO_SLASH = `[^${WIN_SLASH}]`;
    var DEFAULT_MAX_EXTGLOB_RECURSION = 0;
    var DOT_LITERAL = "\\.";
    var PLUS_LITERAL = "\\+";
    var QMARK_LITERAL = "\\?";
    var SLASH_LITERAL = "\\/";
    var ONE_CHAR = "(?=.)";
    var QMARK = "[^/]";
    var END_ANCHOR = `(?:${SLASH_LITERAL}|$)`;
    var START_ANCHOR = `(?:^|${SLASH_LITERAL})`;
    var DOTS_SLASH = `${DOT_LITERAL}{1,2}${END_ANCHOR}`;
    var NO_DOT = `(?!${DOT_LITERAL})`;
    var NO_DOTS = `(?!${START_ANCHOR}${DOTS_SLASH})`;
    var NO_DOT_SLASH = `(?!${DOT_LITERAL}{0,1}${END_ANCHOR})`;
    var NO_DOTS_SLASH = `(?!${DOTS_SLASH})`;
    var QMARK_NO_DOT = `[^.${SLASH_LITERAL}]`;
    var STAR = `${QMARK}*?`;
    var SEP = "/";
    var POSIX_CHARS = {
      DOT_LITERAL,
      PLUS_LITERAL,
      QMARK_LITERAL,
      SLASH_LITERAL,
      ONE_CHAR,
      QMARK,
      END_ANCHOR,
      DOTS_SLASH,
      NO_DOT,
      NO_DOTS,
      NO_DOT_SLASH,
      NO_DOTS_SLASH,
      QMARK_NO_DOT,
      STAR,
      START_ANCHOR,
      SEP
    };
    var WINDOWS_CHARS = {
      ...POSIX_CHARS,
      SLASH_LITERAL: `[${WIN_SLASH}]`,
      QMARK: WIN_NO_SLASH,
      STAR: `${WIN_NO_SLASH}*?`,
      DOTS_SLASH: `${DOT_LITERAL}{1,2}(?:[${WIN_SLASH}]|$)`,
      NO_DOT: `(?!${DOT_LITERAL})`,
      NO_DOTS: `(?!(?:^|[${WIN_SLASH}])${DOT_LITERAL}{1,2}(?:[${WIN_SLASH}]|$))`,
      NO_DOT_SLASH: `(?!${DOT_LITERAL}{0,1}(?:[${WIN_SLASH}]|$))`,
      NO_DOTS_SLASH: `(?!${DOT_LITERAL}{1,2}(?:[${WIN_SLASH}]|$))`,
      QMARK_NO_DOT: `[^.${WIN_SLASH}]`,
      START_ANCHOR: `(?:^|[${WIN_SLASH}])`,
      END_ANCHOR: `(?:[${WIN_SLASH}]|$)`,
      SEP: "\\"
    };
    var POSIX_REGEX_SOURCE = {
      __proto__: null,
      alnum: "a-zA-Z0-9",
      alpha: "a-zA-Z",
      ascii: "\\x00-\\x7F",
      blank: " \\t",
      cntrl: "\\x00-\\x1F\\x7F",
      digit: "0-9",
      graph: "\\x21-\\x7E",
      lower: "a-z",
      print: "\\x20-\\x7E ",
      punct: "\\-!\"#$%&'()\\*+,./:;<=>?@[\\]^_`{|}~",
      space: " \\t\\r\\n\\v\\f",
      upper: "A-Z",
      word: "A-Za-z0-9_",
      xdigit: "A-Fa-f0-9"
    };
    module.exports = {
      DEFAULT_MAX_EXTGLOB_RECURSION,
      MAX_LENGTH: 1024 * 64,
      POSIX_REGEX_SOURCE,
      // regular expressions
      REGEX_BACKSLASH: /\\(?![*+?^${}(|)[\]])/g,
      REGEX_NON_SPECIAL_CHARS: /^[^@![\].,$*+?^{}()|\\/]+/,
      REGEX_SPECIAL_CHARS: /[-*+?.^${}(|)[\]]/,
      REGEX_SPECIAL_CHARS_BACKREF: /(\\?)((\W)(\3*))/g,
      REGEX_SPECIAL_CHARS_GLOBAL: /([-*+?.^${}(|)[\]])/g,
      REGEX_REMOVE_BACKSLASH: /(?:\[.*?[^\\]\]|\\(?=.))/g,
      // Replace globs with equivalent patterns to reduce parsing time.
      REPLACEMENTS: {
        __proto__: null,
        "***": "*",
        "**/**": "**",
        "**/**/**": "**"
      },
      // Digits
      CHAR_0: 48,
      /* 0 */
      CHAR_9: 57,
      /* 9 */
      // Alphabet chars.
      CHAR_UPPERCASE_A: 65,
      /* A */
      CHAR_LOWERCASE_A: 97,
      /* a */
      CHAR_UPPERCASE_Z: 90,
      /* Z */
      CHAR_LOWERCASE_Z: 122,
      /* z */
      CHAR_LEFT_PARENTHESES: 40,
      /* ( */
      CHAR_RIGHT_PARENTHESES: 41,
      /* ) */
      CHAR_ASTERISK: 42,
      /* * */
      // Non-alphabetic chars.
      CHAR_AMPERSAND: 38,
      /* & */
      CHAR_AT: 64,
      /* @ */
      CHAR_BACKWARD_SLASH: 92,
      /* \ */
      CHAR_CARRIAGE_RETURN: 13,
      /* \r */
      CHAR_CIRCUMFLEX_ACCENT: 94,
      /* ^ */
      CHAR_COLON: 58,
      /* : */
      CHAR_COMMA: 44,
      /* , */
      CHAR_DOT: 46,
      /* . */
      CHAR_DOUBLE_QUOTE: 34,
      /* " */
      CHAR_EQUAL: 61,
      /* = */
      CHAR_EXCLAMATION_MARK: 33,
      /* ! */
      CHAR_FORM_FEED: 12,
      /* \f */
      CHAR_FORWARD_SLASH: 47,
      /* / */
      CHAR_GRAVE_ACCENT: 96,
      /* ` */
      CHAR_HASH: 35,
      /* # */
      CHAR_HYPHEN_MINUS: 45,
      /* - */
      CHAR_LEFT_ANGLE_BRACKET: 60,
      /* < */
      CHAR_LEFT_CURLY_BRACE: 123,
      /* { */
      CHAR_LEFT_SQUARE_BRACKET: 91,
      /* [ */
      CHAR_LINE_FEED: 10,
      /* \n */
      CHAR_NO_BREAK_SPACE: 160,
      /* \u00A0 */
      CHAR_PERCENT: 37,
      /* % */
      CHAR_PLUS: 43,
      /* + */
      CHAR_QUESTION_MARK: 63,
      /* ? */
      CHAR_RIGHT_ANGLE_BRACKET: 62,
      /* > */
      CHAR_RIGHT_CURLY_BRACE: 125,
      /* } */
      CHAR_RIGHT_SQUARE_BRACKET: 93,
      /* ] */
      CHAR_SEMICOLON: 59,
      /* ; */
      CHAR_SINGLE_QUOTE: 39,
      /* ' */
      CHAR_SPACE: 32,
      /*   */
      CHAR_TAB: 9,
      /* \t */
      CHAR_UNDERSCORE: 95,
      /* _ */
      CHAR_VERTICAL_LINE: 124,
      /* | */
      CHAR_ZERO_WIDTH_NOBREAK_SPACE: 65279,
      /* \uFEFF */
      /**
       * Create EXTGLOB_CHARS
       */
      extglobChars(chars) {
        return {
          "!": { type: "negate", open: "(?:(?!(?:", close: `))${chars.STAR})` },
          "?": { type: "qmark", open: "(?:", close: ")?" },
          "+": { type: "plus", open: "(?:", close: ")+" },
          "*": { type: "star", open: "(?:", close: ")*" },
          "@": { type: "at", open: "(?:", close: ")" }
        };
      },
      /**
       * Create GLOB_CHARS
       */
      globChars(win322) {
        return win322 === true ? WINDOWS_CHARS : POSIX_CHARS;
      }
    };
  }
});

// node_modules/picomatch/lib/utils.js
var require_utils = __commonJS({
  "node_modules/picomatch/lib/utils.js"(exports) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var {
      REGEX_BACKSLASH,
      REGEX_REMOVE_BACKSLASH,
      REGEX_SPECIAL_CHARS,
      REGEX_SPECIAL_CHARS_GLOBAL
    } = require_constants();
    exports.isObject = (val) => val !== null && typeof val === "object" && !Array.isArray(val);
    exports.hasRegexChars = (str2) => REGEX_SPECIAL_CHARS.test(str2);
    exports.isRegexChar = (str2) => str2.length === 1 && exports.hasRegexChars(str2);
    exports.escapeRegex = (str2) => str2.replace(REGEX_SPECIAL_CHARS_GLOBAL, "\\$1");
    exports.toPosixSlashes = (str2) => str2.replace(REGEX_BACKSLASH, "/");
    exports.isWindows = () => {
      if (typeof navigator !== "undefined" && navigator.platform) {
        const platform = navigator.platform.toLowerCase();
        return platform === "win32" || platform === "windows";
      }
      if (typeof process !== "undefined" && process.platform) {
        return process.platform === "win32";
      }
      return false;
    };
    exports.removeBackslashes = (str2) => {
      return str2.replace(REGEX_REMOVE_BACKSLASH, (match) => {
        return match === "\\" ? "" : match;
      });
    };
    exports.escapeLast = (input, char, lastIdx) => {
      const idx = input.lastIndexOf(char, lastIdx);
      if (idx === -1) return input;
      if (input[idx - 1] === "\\") return exports.escapeLast(input, char, idx - 1);
      return `${input.slice(0, idx)}\\${input.slice(idx)}`;
    };
    exports.removePrefix = (input, state = {}) => {
      let output = input;
      if (output.startsWith("./")) {
        output = output.slice(2);
        state.prefix = "./";
      }
      return output;
    };
    exports.wrapOutput = (input, state = {}, options = {}) => {
      const prepend = options.contains ? "" : "^";
      const append = options.contains ? "" : "$";
      let output = `${prepend}(?:${input})${append}`;
      if (state.negated === true) {
        output = `(?:^(?!${output}).*$)`;
      }
      return output;
    };
    exports.basename = (path, { windows } = {}) => {
      const segs = path.split(windows ? /[\\/]/ : "/");
      const last = segs[segs.length - 1];
      if (last === "") {
        return segs[segs.length - 2];
      }
      return last;
    };
  }
});

// node_modules/picomatch/lib/scan.js
var require_scan = __commonJS({
  "node_modules/picomatch/lib/scan.js"(exports, module) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var utils = require_utils();
    var {
      CHAR_ASTERISK,
      /* * */
      CHAR_AT,
      /* @ */
      CHAR_BACKWARD_SLASH,
      /* \ */
      CHAR_COMMA,
      /* , */
      CHAR_DOT,
      /* . */
      CHAR_EXCLAMATION_MARK,
      /* ! */
      CHAR_FORWARD_SLASH,
      /* / */
      CHAR_LEFT_CURLY_BRACE,
      /* { */
      CHAR_LEFT_PARENTHESES,
      /* ( */
      CHAR_LEFT_SQUARE_BRACKET,
      /* [ */
      CHAR_PLUS,
      /* + */
      CHAR_QUESTION_MARK,
      /* ? */
      CHAR_RIGHT_CURLY_BRACE,
      /* } */
      CHAR_RIGHT_PARENTHESES,
      /* ) */
      CHAR_RIGHT_SQUARE_BRACKET
      /* ] */
    } = require_constants();
    var isPathSeparator = (code) => {
      return code === CHAR_FORWARD_SLASH || code === CHAR_BACKWARD_SLASH;
    };
    var depth = (token) => {
      if (token.isPrefix !== true) {
        token.depth = token.isGlobstar ? Infinity : 1;
      }
    };
    var scan = (input, options) => {
      const opts = options || {};
      const length = input.length - 1;
      const scanToEnd = opts.parts === true || opts.tokens === true || opts.scanToEnd === true;
      const slashes = [];
      const tokens = [];
      const parts = [];
      let str2 = input;
      let index = -1;
      let start = 0;
      let lastIndex = 0;
      let isBrace = false;
      let isBracket = false;
      let isGlob = false;
      let isExtglob = false;
      let isGlobstar = false;
      let braceEscaped = false;
      let backslashes = false;
      let negated = false;
      let negatedExtglob = false;
      let finished = false;
      let braces = 0;
      let prev;
      let code;
      let token = { value: "", depth: 0, isGlob: false };
      const eos = () => index >= length;
      const peek = () => str2.charCodeAt(index + 1);
      const advance = () => {
        prev = code;
        return str2.charCodeAt(++index);
      };
      while (index < length) {
        code = advance();
        let next;
        if (code === CHAR_BACKWARD_SLASH) {
          backslashes = token.backslashes = true;
          code = advance();
          if (code === CHAR_LEFT_CURLY_BRACE) {
            braceEscaped = true;
          }
          continue;
        }
        if (braceEscaped === true || code === CHAR_LEFT_CURLY_BRACE) {
          braces++;
          while (eos() !== true && (code = advance())) {
            if (code === CHAR_BACKWARD_SLASH) {
              backslashes = token.backslashes = true;
              advance();
              continue;
            }
            if (code === CHAR_LEFT_CURLY_BRACE) {
              braces++;
              continue;
            }
            if (braceEscaped !== true && code === CHAR_DOT && (code = advance()) === CHAR_DOT) {
              isBrace = token.isBrace = true;
              isGlob = token.isGlob = true;
              finished = true;
              if (scanToEnd === true) {
                continue;
              }
              break;
            }
            if (braceEscaped !== true && code === CHAR_COMMA) {
              isBrace = token.isBrace = true;
              isGlob = token.isGlob = true;
              finished = true;
              if (scanToEnd === true) {
                continue;
              }
              break;
            }
            if (code === CHAR_RIGHT_CURLY_BRACE) {
              braces--;
              if (braces === 0) {
                braceEscaped = false;
                isBrace = token.isBrace = true;
                finished = true;
                break;
              }
            }
          }
          if (scanToEnd === true) {
            continue;
          }
          break;
        }
        if (code === CHAR_FORWARD_SLASH) {
          slashes.push(index);
          tokens.push(token);
          token = { value: "", depth: 0, isGlob: false };
          if (finished === true) continue;
          if (prev === CHAR_DOT && index === start + 1) {
            start += 2;
            continue;
          }
          lastIndex = index + 1;
          continue;
        }
        if (opts.noext !== true) {
          const isExtglobChar = code === CHAR_PLUS || code === CHAR_AT || code === CHAR_ASTERISK || code === CHAR_QUESTION_MARK || code === CHAR_EXCLAMATION_MARK;
          if (isExtglobChar === true && peek() === CHAR_LEFT_PARENTHESES) {
            isGlob = token.isGlob = true;
            isExtglob = token.isExtglob = true;
            finished = true;
            if (code === CHAR_EXCLAMATION_MARK && index === start) {
              negatedExtglob = true;
            }
            if (scanToEnd === true) {
              let parens = 0;
              while (eos() !== true && (code = advance())) {
                if (code === CHAR_BACKWARD_SLASH) {
                  backslashes = token.backslashes = true;
                  advance();
                  continue;
                }
                if (code === CHAR_LEFT_PARENTHESES) {
                  parens++;
                  continue;
                }
                if (code === CHAR_RIGHT_PARENTHESES && --parens === 0) {
                  finished = true;
                  break;
                }
              }
              continue;
            }
            break;
          }
        }
        if (code === CHAR_ASTERISK) {
          if (prev === CHAR_ASTERISK) isGlobstar = token.isGlobstar = true;
          isGlob = token.isGlob = true;
          finished = true;
          if (scanToEnd === true) {
            continue;
          }
          break;
        }
        if (code === CHAR_QUESTION_MARK) {
          isGlob = token.isGlob = true;
          finished = true;
          if (scanToEnd === true) {
            continue;
          }
          break;
        }
        if (code === CHAR_LEFT_SQUARE_BRACKET) {
          while (eos() !== true && (next = advance())) {
            if (next === CHAR_BACKWARD_SLASH) {
              backslashes = token.backslashes = true;
              advance();
              continue;
            }
            if (next === CHAR_RIGHT_SQUARE_BRACKET) {
              isBracket = token.isBracket = true;
              isGlob = token.isGlob = true;
              finished = true;
              break;
            }
          }
          if (scanToEnd === true) {
            continue;
          }
          break;
        }
        if (opts.nonegate !== true && code === CHAR_EXCLAMATION_MARK && index === start) {
          negated = token.negated = true;
          start++;
          continue;
        }
        if (opts.noparen !== true && code === CHAR_LEFT_PARENTHESES) {
          isGlob = token.isGlob = true;
          if (scanToEnd === true) {
            let parens = 1;
            while (eos() !== true && (code = advance())) {
              if (code === CHAR_BACKWARD_SLASH) {
                backslashes = token.backslashes = true;
                advance();
                continue;
              }
              if (code === CHAR_LEFT_PARENTHESES) {
                parens++;
                continue;
              }
              if (code === CHAR_RIGHT_PARENTHESES && --parens === 0) {
                finished = true;
                break;
              }
            }
            continue;
          }
          break;
        }
        if (isGlob === true) {
          finished = true;
          if (scanToEnd === true) {
            continue;
          }
          break;
        }
      }
      if (opts.noext === true) {
        isExtglob = false;
        isGlob = false;
      }
      let base = str2;
      let prefix = "";
      let glob = "";
      if (start > 0) {
        prefix = str2.slice(0, start);
        str2 = str2.slice(start);
        lastIndex -= start;
      }
      if (base && isGlob === true && lastIndex > 0) {
        base = str2.slice(0, lastIndex);
        glob = str2.slice(lastIndex);
      } else if (isGlob === true) {
        base = "";
        glob = str2;
      } else {
        base = str2;
      }
      if (base && base !== "" && base !== "/" && base !== str2) {
        if (isPathSeparator(base.charCodeAt(base.length - 1))) {
          base = base.slice(0, -1);
        }
      }
      if (opts.unescape === true) {
        if (glob) glob = utils.removeBackslashes(glob);
        if (base && backslashes === true) {
          base = utils.removeBackslashes(base);
        }
      }
      const state = {
        prefix,
        input,
        start,
        base,
        glob,
        isBrace,
        isBracket,
        isGlob,
        isExtglob,
        isGlobstar,
        negated,
        negatedExtglob
      };
      if (opts.tokens === true) {
        state.maxDepth = 0;
        if (!isPathSeparator(code)) {
          tokens.push(token);
        }
        state.tokens = tokens;
      }
      if (opts.parts === true || opts.tokens === true) {
        let prevIndex;
        for (let idx = 0; idx < slashes.length; idx++) {
          const n2 = prevIndex !== void 0 ? prevIndex + 1 : start;
          const i = slashes[idx];
          const value2 = input.slice(n2, i);
          if (opts.tokens) {
            if (idx === 0 && start !== 0) {
              tokens[idx].isPrefix = true;
              tokens[idx].value = prefix;
            } else {
              tokens[idx].value = value2;
            }
            depth(tokens[idx]);
            state.maxDepth += tokens[idx].depth;
          }
          if (i >= start) {
            parts.push(value2);
            prevIndex = i;
          }
        }
        const n = prevIndex !== void 0 ? prevIndex + 1 : start;
        const value = input.slice(n);
        parts.push(value);
        if (opts.tokens && prevIndex && prevIndex + 1 < input.length) {
          tokens[tokens.length - 1].value = value;
          depth(tokens[tokens.length - 1]);
          state.maxDepth += tokens[tokens.length - 1].depth;
        }
        state.slashes = slashes;
        state.parts = parts;
      }
      return state;
    };
    module.exports = scan;
  }
});

// node_modules/picomatch/lib/parse.js
var require_parse = __commonJS({
  "node_modules/picomatch/lib/parse.js"(exports, module) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var constants = require_constants();
    var utils = require_utils();
    var {
      MAX_LENGTH,
      POSIX_REGEX_SOURCE,
      REGEX_NON_SPECIAL_CHARS,
      REGEX_SPECIAL_CHARS_BACKREF,
      REPLACEMENTS
    } = constants;
    var expandRange = (args, options) => {
      if (typeof options.expandRange === "function") {
        return options.expandRange(...args, options);
      }
      args.sort();
      const value = `[${args.join("-")}]`;
      try {
        new RegExp(value);
      } catch (ex) {
        return args.map((v) => utils.escapeRegex(v)).join("..");
      }
      return value;
    };
    var syntaxError = (type, char) => {
      return `Missing ${type}: "${char}" - use "\\\\${char}" to match literal characters`;
    };
    var splitTopLevel = (input) => {
      const parts = [];
      let bracket = 0;
      let paren = 0;
      let quote = 0;
      let value = "";
      let escaped = false;
      for (const ch of input) {
        if (escaped === true) {
          value += ch;
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          value += ch;
          escaped = true;
          continue;
        }
        if (ch === '"') {
          quote = quote === 1 ? 0 : 1;
          value += ch;
          continue;
        }
        if (quote === 0) {
          if (ch === "[") {
            bracket++;
          } else if (ch === "]" && bracket > 0) {
            bracket--;
          } else if (bracket === 0) {
            if (ch === "(") {
              paren++;
            } else if (ch === ")" && paren > 0) {
              paren--;
            } else if (ch === "|" && paren === 0) {
              parts.push(value);
              value = "";
              continue;
            }
          }
        }
        value += ch;
      }
      parts.push(value);
      return parts;
    };
    var isPlainBranch = (branch) => {
      let escaped = false;
      for (const ch of branch) {
        if (escaped === true) {
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          escaped = true;
          continue;
        }
        if (/[?*+@!()[\]{}]/.test(ch)) {
          return false;
        }
      }
      return true;
    };
    var normalizeSimpleBranch = (branch) => {
      let value = branch.trim();
      let changed = true;
      while (changed === true) {
        changed = false;
        if (/^@\([^\\()[\]{}|]+\)$/.test(value)) {
          value = value.slice(2, -1);
          changed = true;
        }
      }
      if (!isPlainBranch(value)) {
        return;
      }
      return value.replace(/\\(.)/g, "$1");
    };
    var hasRepeatedCharPrefixOverlap = (branches) => {
      const values = branches.map(normalizeSimpleBranch).filter(Boolean);
      for (let i = 0; i < values.length; i++) {
        for (let j = i + 1; j < values.length; j++) {
          const a = values[i];
          const b = values[j];
          const char = a[0];
          if (!char || a !== char.repeat(a.length) || b !== char.repeat(b.length)) {
            continue;
          }
          if (a === b || a.startsWith(b) || b.startsWith(a)) {
            return true;
          }
        }
      }
      return false;
    };
    var parseRepeatedExtglob = (pattern, requireEnd = true) => {
      if (pattern[0] !== "+" && pattern[0] !== "*" || pattern[1] !== "(") {
        return;
      }
      let bracket = 0;
      let paren = 0;
      let quote = 0;
      let escaped = false;
      for (let i = 1; i < pattern.length; i++) {
        const ch = pattern[i];
        if (escaped === true) {
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          quote = quote === 1 ? 0 : 1;
          continue;
        }
        if (quote === 1) {
          continue;
        }
        if (ch === "[") {
          bracket++;
          continue;
        }
        if (ch === "]" && bracket > 0) {
          bracket--;
          continue;
        }
        if (bracket > 0) {
          continue;
        }
        if (ch === "(") {
          paren++;
          continue;
        }
        if (ch === ")") {
          paren--;
          if (paren === 0) {
            if (requireEnd === true && i !== pattern.length - 1) {
              return;
            }
            return {
              type: pattern[0],
              body: pattern.slice(2, i),
              end: i
            };
          }
        }
      }
    };
    var buildCharClassStar = (chars) => {
      const source = chars.length === 1 ? utils.escapeRegex(chars[0]) : `[${chars.map((ch) => utils.escapeRegex(ch)).join("")}]`;
      return `${source}*`;
    };
    var getStarExtglobSequenceChars = (pattern) => {
      let index = 0;
      const chars = [];
      while (index < pattern.length) {
        const match = parseRepeatedExtglob(pattern.slice(index), false);
        if (!match || match.type !== "*") {
          return;
        }
        const branches = splitTopLevel(match.body).map((branch2) => branch2.trim());
        if (branches.length !== 1) {
          return;
        }
        const branch = normalizeSimpleBranch(branches[0]);
        if (!branch || branch.length !== 1) {
          return;
        }
        chars.push(branch);
        index += match.end + 1;
      }
      if (chars.length < 1) {
        return;
      }
      return chars;
    };
    var repeatedExtglobRecursion = (pattern) => {
      let depth = 0;
      let value = pattern.trim();
      let match = parseRepeatedExtglob(value);
      while (match) {
        depth++;
        value = match.body.trim();
        match = parseRepeatedExtglob(value);
      }
      return depth;
    };
    var analyzeRepeatedExtglob = (body, options) => {
      if (options.maxExtglobRecursion === false) {
        return { risky: false };
      }
      const max = typeof options.maxExtglobRecursion === "number" ? options.maxExtglobRecursion : constants.DEFAULT_MAX_EXTGLOB_RECURSION;
      const branches = splitTopLevel(body).map((branch) => branch.trim());
      if (branches.length > 1) {
        if (branches.some((branch) => branch === "") || branches.some((branch) => /^[*?]+$/.test(branch)) || hasRepeatedCharPrefixOverlap(branches)) {
          return { risky: true };
        }
      }
      const safeChars = [];
      let sawStarSequence = false;
      let combinable = true;
      for (const branch of branches) {
        const chars = getStarExtglobSequenceChars(branch);
        if (chars) {
          sawStarSequence = true;
          safeChars.push(...chars);
          continue;
        }
        const literal = normalizeSimpleBranch(branch);
        if (literal && literal.length === 1) {
          safeChars.push(literal);
          continue;
        }
        combinable = false;
        if (repeatedExtglobRecursion(branch) > max) {
          return { risky: true };
        }
      }
      if (sawStarSequence) {
        return combinable ? { risky: true, safeOutput: buildCharClassStar([...new Set(safeChars)]) } : { risky: true };
      }
      return { risky: false };
    };
    var parse = (input, options) => {
      if (typeof input !== "string") {
        throw new TypeError("Expected a string");
      }
      input = REPLACEMENTS[input] || input;
      const opts = { ...options };
      const max = typeof opts.maxLength === "number" ? Math.min(MAX_LENGTH, opts.maxLength) : MAX_LENGTH;
      let len = input.length;
      if (len > max) {
        throw new SyntaxError(`Input length: ${len}, exceeds maximum allowed length: ${max}`);
      }
      const bos = { type: "bos", value: "", output: opts.prepend || "" };
      const tokens = [bos];
      const capture = opts.capture ? "" : "?:";
      const PLATFORM_CHARS = constants.globChars(opts.windows);
      const EXTGLOB_CHARS = constants.extglobChars(PLATFORM_CHARS);
      const {
        DOT_LITERAL,
        PLUS_LITERAL,
        SLASH_LITERAL,
        ONE_CHAR,
        DOTS_SLASH,
        NO_DOT,
        NO_DOT_SLASH,
        NO_DOTS_SLASH,
        QMARK,
        QMARK_NO_DOT,
        STAR,
        START_ANCHOR
      } = PLATFORM_CHARS;
      const globstar = (opts2) => {
        return `(${capture}(?:(?!${START_ANCHOR}${opts2.dot ? DOTS_SLASH : DOT_LITERAL}).)*?)`;
      };
      const nodot = opts.dot ? "" : NO_DOT;
      const qmarkNoDot = opts.dot ? QMARK : QMARK_NO_DOT;
      let star = opts.bash === true ? globstar(opts) : STAR;
      if (opts.capture) {
        star = `(${star})`;
      }
      if (typeof opts.noext === "boolean") {
        opts.noextglob = opts.noext;
      }
      const state = {
        input,
        index: -1,
        start: 0,
        dot: opts.dot === true,
        consumed: "",
        output: "",
        prefix: "",
        backtrack: false,
        negated: false,
        brackets: 0,
        braces: 0,
        parens: 0,
        quotes: 0,
        globstar: false,
        tokens
      };
      input = utils.removePrefix(input, state);
      len = input.length;
      const extglobs = [];
      const braces = [];
      const stack = [];
      let prev = bos;
      let value;
      const eos = () => state.index === len - 1;
      const peek = state.peek = (n = 1) => input[state.index + n];
      const advance = state.advance = () => input[++state.index] || "";
      const remaining = () => input.slice(state.index + 1);
      const consume = (value2 = "", num = 0) => {
        state.consumed += value2;
        state.index += num;
      };
      const append = (token) => {
        state.output += token.output != null ? token.output : token.value;
        consume(token.value);
      };
      const negate = () => {
        let count = 1;
        while (peek() === "!" && (peek(2) !== "(" || peek(3) === "?")) {
          advance();
          state.start++;
          count++;
        }
        if (count % 2 === 0) {
          return false;
        }
        state.negated = true;
        state.start++;
        return true;
      };
      const increment = (type) => {
        state[type]++;
        stack.push(type);
      };
      const decrement = (type) => {
        state[type]--;
        stack.pop();
      };
      const push = (tok) => {
        if (prev.type === "globstar") {
          const isBrace = state.braces > 0 && (tok.type === "comma" || tok.type === "brace");
          const isExtglob = tok.extglob === true || extglobs.length && (tok.type === "pipe" || tok.type === "paren");
          if (tok.type !== "slash" && tok.type !== "paren" && !isBrace && !isExtglob) {
            state.output = state.output.slice(0, -prev.output.length);
            prev.type = "star";
            prev.value = "*";
            prev.output = star;
            state.output += prev.output;
          }
        }
        if (extglobs.length && tok.type !== "paren") {
          extglobs[extglobs.length - 1].inner += tok.value;
        }
        if (tok.value || tok.output) append(tok);
        if (prev && prev.type === "text" && tok.type === "text") {
          prev.output = (prev.output || prev.value) + tok.value;
          prev.value += tok.value;
          return;
        }
        tok.prev = prev;
        tokens.push(tok);
        prev = tok;
      };
      const extglobOpen = (type, value2) => {
        const token = { ...EXTGLOB_CHARS[value2], conditions: 1, inner: "" };
        token.prev = prev;
        token.parens = state.parens;
        token.output = state.output;
        token.startIndex = state.index;
        token.tokensIndex = tokens.length;
        const output = (opts.capture ? "(" : "") + token.open;
        increment("parens");
        push({ type, value: value2, output: state.output ? "" : ONE_CHAR });
        push({ type: "paren", extglob: true, value: advance(), output });
        extglobs.push(token);
      };
      const extglobClose = (token) => {
        const literal = input.slice(token.startIndex, state.index + 1);
        const body = input.slice(token.startIndex + 2, state.index);
        const analysis = analyzeRepeatedExtglob(body, opts);
        if ((token.type === "plus" || token.type === "star") && analysis.risky) {
          const safeOutput = analysis.safeOutput ? (token.output ? "" : ONE_CHAR) + (opts.capture ? `(${analysis.safeOutput})` : analysis.safeOutput) : void 0;
          const open = tokens[token.tokensIndex];
          open.type = "text";
          open.value = literal;
          open.output = safeOutput || utils.escapeRegex(literal);
          for (let i = token.tokensIndex + 1; i < tokens.length; i++) {
            tokens[i].value = "";
            tokens[i].output = "";
            delete tokens[i].suffix;
          }
          state.output = token.output + open.output;
          state.backtrack = true;
          push({ type: "paren", extglob: true, value, output: "" });
          decrement("parens");
          return;
        }
        let output = token.close + (opts.capture ? ")" : "");
        let rest;
        if (token.type === "negate") {
          let extglobStar = star;
          if (token.inner && token.inner.length > 1 && token.inner.includes("/")) {
            extglobStar = globstar(opts);
          }
          if (extglobStar !== star || eos() || /^\)+$/.test(remaining())) {
            output = token.close = `)$))${extglobStar}`;
          }
          if (token.inner.includes("*") && (rest = remaining()) && /^\.[^\\/.]+$/.test(rest)) {
            const expression = parse(rest, { ...options, fastpaths: false }).output;
            output = token.close = `)${expression})${extglobStar})`;
          }
          if (token.prev.type === "bos") {
            state.negatedExtglob = true;
          }
        }
        push({ type: "paren", extglob: true, value, output });
        decrement("parens");
      };
      if (opts.fastpaths !== false && !/(^[*!]|[/()[\]{}"])/.test(input)) {
        let backslashes = false;
        let output = input.replace(REGEX_SPECIAL_CHARS_BACKREF, (m, esc, chars, first, rest, index) => {
          if (first === "\\") {
            backslashes = true;
            return m;
          }
          if (first === "?") {
            if (esc) {
              return esc + first + (rest ? QMARK.repeat(rest.length) : "");
            }
            if (index === 0) {
              return qmarkNoDot + (rest ? QMARK.repeat(rest.length) : "");
            }
            return QMARK.repeat(chars.length);
          }
          if (first === ".") {
            return DOT_LITERAL.repeat(chars.length);
          }
          if (first === "*") {
            if (esc) {
              return esc + first + (rest ? star : "");
            }
            return star;
          }
          return esc ? m : `\\${m}`;
        });
        if (backslashes === true) {
          if (opts.unescape === true) {
            output = output.replace(/\\/g, "");
          } else {
            output = output.replace(/\\+/g, (m) => {
              return m.length % 2 === 0 ? "\\\\" : m ? "\\" : "";
            });
          }
        }
        if (output === input && opts.contains === true) {
          state.output = input;
          return state;
        }
        state.output = utils.wrapOutput(output, state, options);
        return state;
      }
      while (!eos()) {
        value = advance();
        if (value === "\0") {
          continue;
        }
        if (value === "\\") {
          const next = peek();
          if (next === "/" && opts.bash !== true) {
            continue;
          }
          if (next === "." || next === ";") {
            continue;
          }
          if (!next) {
            value += "\\";
            push({ type: "text", value });
            continue;
          }
          const match = /^\\+/.exec(remaining());
          let slashes = 0;
          if (match && match[0].length > 2) {
            slashes = match[0].length;
            state.index += slashes;
            if (slashes % 2 !== 0) {
              value += "\\";
            }
          }
          if (opts.unescape === true) {
            value = advance();
          } else {
            value += advance();
          }
          if (state.brackets === 0) {
            push({ type: "text", value });
            continue;
          }
        }
        if (state.brackets > 0 && (value !== "]" || prev.value === "[" || prev.value === "[^")) {
          if (opts.posix !== false && value === ":") {
            const inner = prev.value.slice(1);
            if (inner.includes("[")) {
              prev.posix = true;
              if (inner.includes(":")) {
                const idx = prev.value.lastIndexOf("[");
                const pre = prev.value.slice(0, idx);
                const rest2 = prev.value.slice(idx + 2);
                const posix2 = POSIX_REGEX_SOURCE[rest2];
                if (posix2) {
                  prev.value = pre + posix2;
                  state.backtrack = true;
                  advance();
                  if (!bos.output && tokens.indexOf(prev) === 1) {
                    bos.output = ONE_CHAR;
                  }
                  continue;
                }
              }
            }
          }
          if (value === "[" && peek() !== ":" || value === "-" && peek() === "]") {
            value = `\\${value}`;
          }
          if (value === "]" && (prev.value === "[" || prev.value === "[^")) {
            value = `\\${value}`;
          }
          if (opts.posix === true && value === "!" && prev.value === "[") {
            value = "^";
          }
          prev.value += value;
          append({ value });
          continue;
        }
        if (state.quotes === 1 && value !== '"') {
          value = utils.escapeRegex(value);
          prev.value += value;
          append({ value });
          continue;
        }
        if (value === '"') {
          state.quotes = state.quotes === 1 ? 0 : 1;
          if (opts.keepQuotes === true) {
            push({ type: "text", value });
          }
          continue;
        }
        if (value === "(") {
          increment("parens");
          push({ type: "paren", value });
          continue;
        }
        if (value === ")") {
          if (state.parens === 0 && opts.strictBrackets === true) {
            throw new SyntaxError(syntaxError("opening", "("));
          }
          const extglob = extglobs[extglobs.length - 1];
          if (extglob && state.parens === extglob.parens + 1) {
            extglobClose(extglobs.pop());
            continue;
          }
          push({ type: "paren", value, output: state.parens ? ")" : "\\)" });
          decrement("parens");
          continue;
        }
        if (value === "[") {
          if (opts.nobracket === true || !remaining().includes("]")) {
            if (opts.nobracket !== true && opts.strictBrackets === true) {
              throw new SyntaxError(syntaxError("closing", "]"));
            }
            value = `\\${value}`;
          } else {
            increment("brackets");
          }
          push({ type: "bracket", value });
          continue;
        }
        if (value === "]") {
          if (opts.nobracket === true || prev && prev.type === "bracket" && prev.value.length === 1) {
            push({ type: "text", value, output: `\\${value}` });
            continue;
          }
          if (state.brackets === 0) {
            if (opts.strictBrackets === true) {
              throw new SyntaxError(syntaxError("opening", "["));
            }
            push({ type: "text", value, output: `\\${value}` });
            continue;
          }
          decrement("brackets");
          const prevValue = prev.value.slice(1);
          if (prev.posix !== true && prevValue[0] === "^" && !prevValue.includes("/")) {
            value = `/${value}`;
          }
          prev.value += value;
          append({ value });
          if (opts.literalBrackets === false || utils.hasRegexChars(prevValue)) {
            continue;
          }
          const escaped = utils.escapeRegex(prev.value);
          state.output = state.output.slice(0, -prev.value.length);
          if (opts.literalBrackets === true) {
            state.output += escaped;
            prev.value = escaped;
            continue;
          }
          prev.value = `(${capture}${escaped}|${prev.value})`;
          state.output += prev.value;
          continue;
        }
        if (value === "{" && opts.nobrace !== true) {
          increment("braces");
          const open = {
            type: "brace",
            value,
            output: "(",
            outputIndex: state.output.length,
            tokensIndex: state.tokens.length
          };
          braces.push(open);
          push(open);
          continue;
        }
        if (value === "}") {
          const brace = braces[braces.length - 1];
          if (opts.nobrace === true || !brace) {
            push({ type: "text", value, output: value });
            continue;
          }
          let output = ")";
          if (brace.dots === true) {
            const arr = tokens.slice();
            const range = [];
            for (let i = arr.length - 1; i >= 0; i--) {
              tokens.pop();
              if (arr[i].type === "brace") {
                break;
              }
              if (arr[i].type !== "dots") {
                range.unshift(arr[i].value);
              }
            }
            output = expandRange(range, opts);
            state.backtrack = true;
          }
          if (brace.comma !== true && brace.dots !== true) {
            const out = state.output.slice(0, brace.outputIndex);
            const toks = state.tokens.slice(brace.tokensIndex);
            brace.value = brace.output = "\\{";
            value = output = "\\}";
            state.output = out;
            for (const t of toks) {
              state.output += t.output || t.value;
            }
          }
          push({ type: "brace", value, output });
          decrement("braces");
          braces.pop();
          continue;
        }
        if (value === "|") {
          if (extglobs.length > 0) {
            extglobs[extglobs.length - 1].conditions++;
          }
          push({ type: "text", value });
          continue;
        }
        if (value === ",") {
          let output = value;
          const brace = braces[braces.length - 1];
          if (brace && stack[stack.length - 1] === "braces") {
            brace.comma = true;
            output = "|";
          }
          push({ type: "comma", value, output });
          continue;
        }
        if (value === "/") {
          if (prev.type === "dot" && state.index === state.start + 1) {
            state.start = state.index + 1;
            state.consumed = "";
            state.output = "";
            tokens.pop();
            prev = bos;
            continue;
          }
          push({ type: "slash", value, output: SLASH_LITERAL });
          continue;
        }
        if (value === ".") {
          if (state.braces > 0 && prev.type === "dot") {
            if (prev.value === ".") prev.output = DOT_LITERAL;
            const brace = braces[braces.length - 1];
            prev.type = "dots";
            prev.output += value;
            prev.value += value;
            brace.dots = true;
            continue;
          }
          if (state.braces + state.parens === 0 && prev.type !== "bos" && prev.type !== "slash") {
            push({ type: "text", value, output: DOT_LITERAL });
            continue;
          }
          push({ type: "dot", value, output: DOT_LITERAL });
          continue;
        }
        if (value === "?") {
          const isGroup = prev && prev.value === "(";
          if (!isGroup && opts.noextglob !== true && peek() === "(" && peek(2) !== "?") {
            extglobOpen("qmark", value);
            continue;
          }
          if (prev && prev.type === "paren") {
            const next = peek();
            let output = value;
            if (prev.value === "(" && !/[!=<:]/.test(next) || next === "<" && !/<([!=]|\w+>)/.test(remaining())) {
              output = `\\${value}`;
            }
            push({ type: "text", value, output });
            continue;
          }
          if (opts.dot !== true && (prev.type === "slash" || prev.type === "bos")) {
            push({ type: "qmark", value, output: QMARK_NO_DOT });
            continue;
          }
          push({ type: "qmark", value, output: QMARK });
          continue;
        }
        if (value === "!") {
          if (opts.noextglob !== true && peek() === "(") {
            if (peek(2) !== "?" || !/[!=<:]/.test(peek(3))) {
              extglobOpen("negate", value);
              continue;
            }
          }
          if (opts.nonegate !== true && state.index === 0) {
            negate();
            continue;
          }
        }
        if (value === "+") {
          if (opts.noextglob !== true && peek() === "(" && peek(2) !== "?") {
            extglobOpen("plus", value);
            continue;
          }
          if (prev && prev.value === "(" || opts.regex === false) {
            push({ type: "plus", value, output: PLUS_LITERAL });
            continue;
          }
          if (prev && (prev.type === "bracket" || prev.type === "paren" || prev.type === "brace") || state.parens > 0) {
            push({ type: "plus", value });
            continue;
          }
          push({ type: "plus", value: PLUS_LITERAL });
          continue;
        }
        if (value === "@") {
          if (opts.noextglob !== true && peek() === "(" && peek(2) !== "?") {
            push({ type: "at", extglob: true, value, output: "" });
            continue;
          }
          push({ type: "text", value });
          continue;
        }
        if (value !== "*") {
          if (value === "$" || value === "^") {
            value = `\\${value}`;
          }
          const match = REGEX_NON_SPECIAL_CHARS.exec(remaining());
          if (match) {
            value += match[0];
            state.index += match[0].length;
          }
          push({ type: "text", value });
          continue;
        }
        if (prev && (prev.type === "globstar" || prev.star === true)) {
          prev.type = "star";
          prev.star = true;
          prev.value += value;
          prev.output = star;
          state.backtrack = true;
          state.globstar = true;
          consume(value);
          continue;
        }
        let rest = remaining();
        if (opts.noextglob !== true && /^\([^?]/.test(rest)) {
          extglobOpen("star", value);
          continue;
        }
        if (prev.type === "star") {
          if (opts.noglobstar === true) {
            consume(value);
            continue;
          }
          const prior = prev.prev;
          const before = prior.prev;
          const isStart = prior.type === "slash" || prior.type === "bos";
          const afterStar = before && (before.type === "star" || before.type === "globstar");
          if (opts.bash === true && (!isStart || rest[0] && rest[0] !== "/")) {
            push({ type: "star", value, output: "" });
            continue;
          }
          const isBrace = state.braces > 0 && (prior.type === "comma" || prior.type === "brace");
          const isExtglob = extglobs.length && (prior.type === "pipe" || prior.type === "paren");
          if (!isStart && prior.type !== "paren" && !isBrace && !isExtglob) {
            push({ type: "star", value, output: "" });
            continue;
          }
          while (rest.slice(0, 3) === "/**") {
            const after = input[state.index + 4];
            if (after && after !== "/") {
              break;
            }
            rest = rest.slice(3);
            consume("/**", 3);
          }
          const isEnd = eos() || state.parens > 0 && rest === ")".repeat(state.parens) && !extglobs.some((extglob) => extglob.type === "negate");
          if (prior.type === "bos" && eos()) {
            prev.type = "globstar";
            prev.value += value;
            prev.output = globstar(opts);
            state.output = prev.output;
            state.globstar = true;
            consume(value);
            continue;
          }
          if (prior.type === "slash" && prior.prev.type !== "bos" && !afterStar && isEnd) {
            state.output = state.output.slice(0, -(prior.output + prev.output).length);
            prior.output = `(?:${prior.output}`;
            prev.type = "globstar";
            prev.output = globstar(opts) + (opts.strictSlashes ? ")" : "|$)");
            prev.value += value;
            state.globstar = true;
            state.output += prior.output + prev.output;
            consume(value);
            continue;
          }
          if (prior.type === "slash" && prior.prev.type !== "bos" && rest[0] === "/") {
            const end = rest[1] !== void 0 ? "|$" : "";
            state.output = state.output.slice(0, -(prior.output + prev.output).length);
            prior.output = `(?:${prior.output}`;
            prev.type = "globstar";
            prev.output = `${globstar(opts)}${SLASH_LITERAL}|${SLASH_LITERAL}${end})`;
            prev.value += value;
            state.output += prior.output + prev.output;
            state.globstar = true;
            consume(value + advance());
            push({ type: "slash", value: "/", output: "" });
            continue;
          }
          if (prior.type === "bos" && rest[0] === "/") {
            prev.type = "globstar";
            prev.value += value;
            prev.output = `(?:^|${SLASH_LITERAL}|${globstar(opts)}${SLASH_LITERAL})`;
            state.output = prev.output;
            state.globstar = true;
            consume(value + advance());
            push({ type: "slash", value: "/", output: "" });
            continue;
          }
          state.output = state.output.slice(0, -prev.output.length);
          prev.type = "globstar";
          prev.output = globstar(opts);
          prev.value += value;
          state.output += prev.output;
          state.globstar = true;
          consume(value);
          continue;
        }
        const token = { type: "star", value, output: star };
        if (opts.bash === true) {
          token.output = ".*?";
          if (prev.type === "bos" || prev.type === "slash") {
            token.output = nodot + token.output;
          }
          push(token);
          continue;
        }
        if (prev && (prev.type === "bracket" || prev.type === "paren") && opts.regex === true) {
          token.output = value;
          push(token);
          continue;
        }
        if (state.index === state.start || prev.type === "slash" || prev.type === "dot") {
          if (prev.type === "dot") {
            state.output += NO_DOT_SLASH;
            prev.output += NO_DOT_SLASH;
          } else if (opts.dot === true) {
            state.output += NO_DOTS_SLASH;
            prev.output += NO_DOTS_SLASH;
          } else {
            state.output += nodot;
            prev.output += nodot;
          }
          if (peek() !== "*") {
            state.output += ONE_CHAR;
            prev.output += ONE_CHAR;
          }
        }
        push(token);
      }
      while (state.brackets > 0) {
        if (opts.strictBrackets === true) throw new SyntaxError(syntaxError("closing", "]"));
        state.output = utils.escapeLast(state.output, "[");
        decrement("brackets");
      }
      while (state.parens > 0) {
        if (opts.strictBrackets === true) throw new SyntaxError(syntaxError("closing", ")"));
        state.output = utils.escapeLast(state.output, "(");
        decrement("parens");
      }
      while (state.braces > 0) {
        if (opts.strictBrackets === true) throw new SyntaxError(syntaxError("closing", "}"));
        state.output = utils.escapeLast(state.output, "{");
        decrement("braces");
      }
      if (opts.strictSlashes !== true && (prev.type === "star" || prev.type === "bracket")) {
        push({ type: "maybe_slash", value: "", output: `${SLASH_LITERAL}?` });
      }
      if (state.backtrack === true) {
        state.output = "";
        for (const token of state.tokens) {
          state.output += token.output != null ? token.output : token.value;
          if (token.suffix) {
            state.output += token.suffix;
          }
        }
      }
      return state;
    };
    parse.fastpaths = (input, options) => {
      const opts = { ...options };
      const max = typeof opts.maxLength === "number" ? Math.min(MAX_LENGTH, opts.maxLength) : MAX_LENGTH;
      const len = input.length;
      if (len > max) {
        throw new SyntaxError(`Input length: ${len}, exceeds maximum allowed length: ${max}`);
      }
      input = REPLACEMENTS[input] || input;
      const {
        DOT_LITERAL,
        SLASH_LITERAL,
        ONE_CHAR,
        DOTS_SLASH,
        NO_DOT,
        NO_DOTS,
        NO_DOTS_SLASH,
        STAR,
        START_ANCHOR
      } = constants.globChars(opts.windows);
      const nodot = opts.dot ? NO_DOTS : NO_DOT;
      const slashDot = opts.dot ? NO_DOTS_SLASH : NO_DOT;
      const capture = opts.capture ? "" : "?:";
      const state = { negated: false, prefix: "" };
      let star = opts.bash === true ? ".*?" : STAR;
      if (opts.capture) {
        star = `(${star})`;
      }
      const globstar = (opts2) => {
        if (opts2.noglobstar === true) return star;
        return `(${capture}(?:(?!${START_ANCHOR}${opts2.dot ? DOTS_SLASH : DOT_LITERAL}).)*?)`;
      };
      const create = (str2) => {
        switch (str2) {
          case "*":
            return `${nodot}${ONE_CHAR}${star}`;
          case ".*":
            return `${DOT_LITERAL}${ONE_CHAR}${star}`;
          case "*.*":
            return `${nodot}${star}${DOT_LITERAL}${ONE_CHAR}${star}`;
          case "*/*":
            return `${nodot}${star}${SLASH_LITERAL}${ONE_CHAR}${slashDot}${star}`;
          case "**":
            return nodot + globstar(opts);
          case "**/*":
            return `(?:${nodot}${globstar(opts)}${SLASH_LITERAL})?${slashDot}${ONE_CHAR}${star}`;
          case "**/*.*":
            return `(?:${nodot}${globstar(opts)}${SLASH_LITERAL})?${slashDot}${star}${DOT_LITERAL}${ONE_CHAR}${star}`;
          case "**/.*":
            return `(?:${nodot}${globstar(opts)}${SLASH_LITERAL})?${DOT_LITERAL}${ONE_CHAR}${star}`;
          default: {
            const match = /^(.*?)\.(\w+)$/.exec(str2);
            if (!match) return;
            const source2 = create(match[1]);
            if (!source2) return;
            return source2 + DOT_LITERAL + match[2];
          }
        }
      };
      const output = utils.removePrefix(input, state);
      let source = create(output);
      if (source && opts.strictSlashes !== true) {
        source += `${SLASH_LITERAL}?`;
      }
      return source;
    };
    module.exports = parse;
  }
});

// node_modules/picomatch/lib/picomatch.js
var require_picomatch = __commonJS({
  "node_modules/picomatch/lib/picomatch.js"(exports, module) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var scan = require_scan();
    var parse = require_parse();
    var utils = require_utils();
    var constants = require_constants();
    var isObject = (val) => val && typeof val === "object" && !Array.isArray(val);
    var picomatch2 = (glob, options, returnState = false) => {
      if (Array.isArray(glob)) {
        const fns = glob.map((input) => picomatch2(input, options, returnState));
        const arrayMatcher = (str2) => {
          for (const isMatch of fns) {
            const state2 = isMatch(str2);
            if (state2) return state2;
          }
          return false;
        };
        return arrayMatcher;
      }
      const isState = isObject(glob) && glob.tokens && glob.input;
      if (glob === "" || typeof glob !== "string" && !isState) {
        throw new TypeError("Expected pattern to be a non-empty string");
      }
      const opts = options || {};
      const posix2 = opts.windows;
      const regex = isState ? picomatch2.compileRe(glob, options) : picomatch2.makeRe(glob, options, false, true);
      const state = regex.state;
      delete regex.state;
      let isIgnored = () => false;
      if (opts.ignore) {
        const ignoreOpts = { ...options, ignore: null, onMatch: null, onResult: null };
        isIgnored = picomatch2(opts.ignore, ignoreOpts, returnState);
      }
      const matcher = (input, returnObject = false) => {
        const { isMatch, match, output } = picomatch2.test(input, regex, options, { glob, posix: posix2 });
        const result = { glob, state, regex, posix: posix2, input, output, match, isMatch };
        if (typeof opts.onResult === "function") {
          opts.onResult(result);
        }
        if (isMatch === false) {
          result.isMatch = false;
          return returnObject ? result : false;
        }
        if (isIgnored(input)) {
          if (typeof opts.onIgnore === "function") {
            opts.onIgnore(result);
          }
          result.isMatch = false;
          return returnObject ? result : false;
        }
        if (typeof opts.onMatch === "function") {
          opts.onMatch(result);
        }
        return returnObject ? result : true;
      };
      if (returnState) {
        matcher.state = state;
      }
      return matcher;
    };
    picomatch2.test = (input, regex, options, { glob, posix: posix2 } = {}) => {
      if (typeof input !== "string") {
        throw new TypeError("Expected input to be a string");
      }
      if (input === "") {
        return { isMatch: false, output: "" };
      }
      const opts = options || {};
      const format = opts.format || (posix2 ? utils.toPosixSlashes : null);
      let match = input === glob;
      let output = match && format ? format(input) : input;
      if (match === false) {
        output = format ? format(input) : input;
        match = output === glob;
      }
      if (match === false || opts.capture === true) {
        if (opts.matchBase === true || opts.basename === true) {
          match = picomatch2.matchBase(input, regex, options, posix2);
        } else {
          match = regex.exec(output);
        }
      }
      return { isMatch: Boolean(match), match, output };
    };
    picomatch2.matchBase = (input, glob, options, posix2 = options && options.windows) => {
      const regex = glob instanceof RegExp ? glob : picomatch2.makeRe(glob, options);
      return regex.test(utils.basename(input, { windows: posix2 }));
    };
    picomatch2.isMatch = (str2, patterns, options) => picomatch2(patterns, options)(str2);
    picomatch2.parse = (pattern, options) => {
      if (Array.isArray(pattern)) return pattern.map((p) => picomatch2.parse(p, options));
      return parse(pattern, { ...options, fastpaths: false });
    };
    picomatch2.scan = (input, options) => scan(input, options);
    picomatch2.compileRe = (state, options, returnOutput = false, returnState = false) => {
      if (returnOutput === true) {
        return state.output;
      }
      const opts = options || {};
      const prepend = opts.contains ? "" : "^";
      const append = opts.contains ? "" : "$";
      let source = `${prepend}(?:${state.output})${append}`;
      if (state && state.negated === true) {
        source = `^(?!${source}).*$`;
      }
      const regex = picomatch2.toRegex(source, options);
      if (returnState === true) {
        regex.state = state;
      }
      return regex;
    };
    picomatch2.makeRe = (input, options = {}, returnOutput = false, returnState = false) => {
      if (!input || typeof input !== "string") {
        throw new TypeError("Expected a non-empty string");
      }
      let parsed = { negated: false, fastpaths: true };
      if (options.fastpaths !== false && (input[0] === "." || input[0] === "*")) {
        parsed.output = parse.fastpaths(input, options);
      }
      if (!parsed.output) {
        parsed = parse(input, options);
      }
      return picomatch2.compileRe(parsed, options, returnOutput, returnState);
    };
    picomatch2.toRegex = (source, options) => {
      try {
        const opts = options || {};
        return new RegExp(source, opts.flags || (opts.nocase ? "i" : ""));
      } catch (err) {
        if (options && options.debug === true) throw err;
        return /$^/;
      }
    };
    picomatch2.constants = constants;
    module.exports = picomatch2;
  }
});

// node_modules/picomatch/index.js
var require_picomatch2 = __commonJS({
  "node_modules/picomatch/index.js"(exports, module) {
    "use strict";
    init_define_OWLGATE_EMBEDDED_ASSETS();
    var pico = require_picomatch();
    var utils = require_utils();
    function picomatch2(glob, options, returnState = false) {
      if (options && (options.windows === null || options.windows === void 0)) {
        options = { ...options, windows: utils.isWindows() };
      }
      return pico(glob, options, returnState);
    }
    Object.assign(picomatch2, pico);
    module.exports = picomatch2;
  }
});

// src/apps/plugin/worker.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { existsSync as existsSync16, mkdirSync as mkdirSync7, realpathSync as realpathSync8, writeFileSync as writeFileSync6 } from "node:fs";
import { homedir as homedir7 } from "node:os";
import { join as join14 } from "node:path";

// src/adapters/sqlite/store.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// src/adapters/fs/path.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { realpathSync } from "node:fs";
function normalizePathFormat(input) {
  if (!input) return "";
  let p = input.replace(/\\/g, "/");
  if (/^\/\/\?\/UNC\//i.test(p)) {
    p = `//${p.slice(8)}`;
  } else if (/^\/\/\?\/[A-Za-z]:/.test(p)) {
    p = p.slice(4);
  }
  const isUnc = p.startsWith("//");
  p = isUnc ? `//${p.slice(2).replace(/\/+/g, "/")}` : p.replace(/\/+/g, "/");
  if (/^[a-z]:(\/|$)/.test(p)) {
    p = `${p[0].toUpperCase()}${p.slice(1)}`;
  }
  if (p.length > 1 && p !== "//" && !/^[A-Z]:\/$/.test(p)) {
    p = p.replace(/\/+$/, "");
  }
  return p;
}
function normalizeWorktreePath(input) {
  if (!input) return "";
  let resolved = input;
  try {
    resolved = realpathSync.native(input);
  } catch {
    resolved = input;
  }
  return normalizePathFormat(resolved);
}

// src/adapters/sqlite/store.ts
var defaultV1StateDir = (env = process.env) => env["OWLGATE_STATE_DIR"]?.trim() || join(homedir(), ".local", "state", "owlgate");
var defaultV1DbPath = (env = process.env) => env["OWLGATE_V1_DB_PATH"]?.trim() || join(defaultV1StateDir(env), "owlgate.v1.sqlite");
var SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cases (
  case_id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('reviewer','oracle')), kind TEXT NOT NULL,
  repo TEXT NOT NULL, branch TEXT, worktree_path TEXT NOT NULL, status TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 0,
  base_sha TEXT, last_reviewed_sha TEXT, plan_path TEXT, plan_hash TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rounds (
  case_id TEXT NOT NULL REFERENCES cases(case_id), round INTEGER NOT NULL, head_sha TEXT, trigger TEXT NOT NULL,
  rule_index INTEGER, reason TEXT NOT NULL, agent TEXT, model TEXT, effort TEXT, family TEXT, cli_version TEXT,
  prompt_hash TEXT, orca_run_id TEXT, orca_task_id TEXT, orca_dispatch_id TEXT, terminal_handle TEXT,
  session_id TEXT, result TEXT, started_at TEXT NOT NULL, ended_at TEXT, PRIMARY KEY (case_id, round)
);
CREATE TABLE IF NOT EXISTS findings (
  case_id TEXT NOT NULL, finding_id TEXT NOT NULL, first_round INTEGER NOT NULL, last_round INTEGER NOT NULL,
  severity TEXT NOT NULL, file TEXT, line INTEGER, claim TEXT NOT NULL, acceptance_criteria TEXT,
  status TEXT NOT NULL, dispute TEXT, ruling_reason TEXT, PRIMARY KEY (case_id, finding_id)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_cases_repo_branch ON cases(repo, branch, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_rounds_head_sha ON rounds(head_sha);`;
var optStr = (r, k) => r[k] == null ? null : String(r[k]);
var optNum = (r, k) => r[k] == null ? null : Number(r[k]);
var mapCaseRow = (r) => ({
  caseId: String(r["case_id"]),
  role: r["role"],
  kind: r["kind"],
  repo: String(r["repo"]),
  branch: optStr(r, "branch"),
  worktreePath: String(r["worktree_path"]),
  status: r["status"],
  round: Number(r["round"]),
  baseSha: optStr(r, "base_sha"),
  lastReviewedSha: optStr(r, "last_reviewed_sha"),
  planPath: optStr(r, "plan_path"),
  planHash: optStr(r, "plan_hash"),
  createdAt: String(r["created_at"]),
  updatedAt: String(r["updated_at"])
});
var mapRoundRow = (r) => ({
  caseId: String(r["case_id"]),
  round: Number(r["round"]),
  headSha: optStr(r, "head_sha"),
  trigger: r["trigger"],
  ruleIndex: optNum(r, "rule_index"),
  reason: String(r["reason"]),
  agent: optStr(r, "agent"),
  model: optStr(r, "model"),
  effort: optStr(r, "effort"),
  family: optStr(r, "family"),
  cliVersion: optStr(r, "cli_version"),
  promptHash: optStr(r, "prompt_hash"),
  orcaRunId: optStr(r, "orca_run_id"),
  orcaTaskId: optStr(r, "orca_task_id"),
  orcaDispatchId: optStr(r, "orca_dispatch_id"),
  terminalHandle: optStr(r, "terminal_handle"),
  sessionId: optStr(r, "session_id"),
  result: optStr(r, "result"),
  startedAt: String(r["started_at"]),
  endedAt: optStr(r, "ended_at")
});
var mapFindingRow = (r) => ({
  caseId: String(r["case_id"]),
  findingId: String(r["finding_id"]),
  firstRound: Number(r["first_round"]),
  lastRound: Number(r["last_round"]),
  severity: r["severity"],
  file: optStr(r, "file"),
  line: optNum(r, "line"),
  claim: String(r["claim"]),
  acceptanceCriteria: optStr(r, "acceptance_criteria"),
  status: r["status"],
  dispute: optStr(r, "dispute"),
  rulingReason: optStr(r, "ruling_reason")
});
var SqliteV1Store = class {
  db;
  constructor(dbPath = defaultV1DbPath()) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA_SQL);
    this.ensureColumn("rounds", "cli_version", "TEXT");
    this.ensureColumn("rounds", "prompt_hash", "TEXT");
    this.ensureColumn("findings", "acceptance_criteria", "TEXT");
  }
  ensureColumn(table, column, definition) {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all();
    if (cols.some((c) => String(c["name"]) === column)) return;
    try {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    } catch (err) {
      if (!/duplicate column name/i.test(err instanceof Error ? err.message : String(err))) throw err;
    }
  }
  getRow(sql, ...params) {
    return this.db.prepare(sql).get(...params);
  }
  allRows(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }
  upsertCase(r) {
    this.db.prepare(
      "INSERT INTO cases (case_id, role, kind, repo, branch, worktree_path, status, round, base_sha, last_reviewed_sha, plan_path, plan_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id) DO UPDATE SET role=excluded.role, kind=excluded.kind, repo=excluded.repo, branch=excluded.branch, worktree_path=excluded.worktree_path, status=excluded.status, round=excluded.round, base_sha=excluded.base_sha, last_reviewed_sha=excluded.last_reviewed_sha, plan_path=excluded.plan_path, plan_hash=excluded.plan_hash, updated_at=excluded.updated_at"
    ).run(r.caseId, r.role, r.kind, r.repo, r.branch, normalizeWorktreePath(r.worktreePath), r.status, r.round, r.baseSha, r.lastReviewedSha, r.planPath, r.planHash, r.createdAt, r.updatedAt);
  }
  getCase(caseId) {
    const row = this.getRow("SELECT * FROM cases WHERE case_id = ?", caseId);
    return row ? mapCaseRow(row) : null;
  }
  findLatestCase(filter) {
    return this.listCases({ ...filter, limit: 1 })[0] ?? null;
  }
  listCases(filter = {}) {
    const clauses = [], params = [];
    for (const [clause, val] of [
      ["role = ?", filter.role],
      ["kind = ?", filter.kind],
      ["repo = ?", filter.repo],
      ["branch = ?", filter.branch],
      ["worktree_path = ?", filter.worktreePath ? normalizeWorktreePath(filter.worktreePath) : void 0],
      ["status = ?", filter.status],
      ["updated_at >= ?", filter.sinceIso]
    ]) if (val) {
      clauses.push(clause);
      params.push(val);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filter.limit ? `LIMIT ${Math.max(1, Math.floor(filter.limit))}` : "";
    return this.allRows(`SELECT * FROM cases ${where} ORDER BY updated_at DESC, rowid DESC ${limit}`, ...params).map(mapCaseRow);
  }
  findByShaOrCaseId(ref) {
    const direct = this.getCase(ref);
    if (direct) return { caseRecord: direct, round: this.listRounds(direct.caseId).at(-1) ?? null };
    const roundRow = this.getRow("SELECT * FROM rounds WHERE head_sha = ? OR head_sha LIKE ? ORDER BY started_at DESC, round DESC LIMIT 1", ref, `${ref}%`);
    if (roundRow) {
      const r = mapRoundRow(roundRow), c = this.getCase(r.caseId);
      if (c) return { caseRecord: c, round: r };
    }
    const caseRow = this.getRow("SELECT * FROM cases WHERE last_reviewed_sha = ? OR last_reviewed_sha LIKE ? ORDER BY updated_at DESC LIMIT 1", ref, `${ref}%`);
    if (caseRow) {
      const c = mapCaseRow(caseRow);
      return { caseRecord: c, round: this.listRounds(c.caseId).at(-1) ?? null };
    }
    return null;
  }
  upsertRound(r) {
    this.db.prepare(
      "INSERT INTO rounds (case_id, round, head_sha, trigger, rule_index, reason, agent, model, effort, family, cli_version, prompt_hash, orca_run_id, orca_task_id, orca_dispatch_id, terminal_handle, session_id, result, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id, round) DO UPDATE SET head_sha=excluded.head_sha, trigger=excluded.trigger, rule_index=excluded.rule_index, reason=excluded.reason, agent=excluded.agent, model=excluded.model, effort=excluded.effort, family=excluded.family, cli_version=COALESCE(excluded.cli_version, rounds.cli_version), prompt_hash=COALESCE(excluded.prompt_hash, rounds.prompt_hash), orca_run_id=excluded.orca_run_id, orca_task_id=excluded.orca_task_id, orca_dispatch_id=excluded.orca_dispatch_id, terminal_handle=excluded.terminal_handle, session_id=excluded.session_id, result=excluded.result, started_at=excluded.started_at, ended_at=excluded.ended_at"
    ).run(r.caseId, r.round, r.headSha, r.trigger, r.ruleIndex, r.reason, r.agent, r.model, r.effort, r.family, r.cliVersion ?? null, r.promptHash ?? null, r.orcaRunId, r.orcaTaskId, r.orcaDispatchId, r.terminalHandle, r.sessionId, r.result, r.startedAt, r.endedAt);
  }
  getRound(caseId, round) {
    const row = this.getRow("SELECT * FROM rounds WHERE case_id = ? AND round = ?", caseId, round);
    return row ? mapRoundRow(row) : null;
  }
  listRounds(caseId) {
    return this.allRows("SELECT * FROM rounds WHERE case_id = ? ORDER BY round ASC", caseId).map(mapRoundRow);
  }
  upsertFinding(r) {
    this.db.prepare(
      "INSERT INTO findings (case_id, finding_id, first_round, last_round, severity, file, line, claim, acceptance_criteria, status, dispute, ruling_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(case_id, finding_id) DO UPDATE SET last_round=excluded.last_round, severity=excluded.severity, file=excluded.file, line=excluded.line, claim=excluded.claim, acceptance_criteria=COALESCE(excluded.acceptance_criteria, findings.acceptance_criteria), status=excluded.status, dispute=excluded.dispute, ruling_reason=excluded.ruling_reason"
    ).run(r.caseId, r.findingId, r.firstRound, r.lastRound, r.severity, r.file, r.line, r.claim, r.acceptanceCriteria ?? null, r.status, r.dispute, r.rulingReason);
  }
  getFinding(caseId, findingId) {
    const row = this.getRow("SELECT * FROM findings WHERE case_id = ? AND finding_id = ?", caseId, findingId);
    return row ? mapFindingRow(row) : null;
  }
  listFindings(caseId, status) {
    const rows = status ? this.allRows("SELECT * FROM findings WHERE case_id = ? AND status = ? ORDER BY finding_id ASC", caseId, status) : this.allRows("SELECT * FROM findings WHERE case_id = ? ORDER BY finding_id ASC", caseId);
    return rows.map(mapFindingRow);
  }
  getSetting(key) {
    const row = this.getRow("SELECT value FROM settings WHERE key = ?", key);
    return typeof row?.["value"] === "string" ? row["value"] : null;
  }
  setSetting(key, value) {
    this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }
  close() {
    this.db.close();
  }
};

// src/kernel/guidance.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/kernel/opencode-guidance-plugin.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var OWLGATE_OPENCODE_PLUGIN_FILENAME = "owlgate-guidance.js";
var OWLGATE_OPENCODE_PLUGIN_MARKER = "// owlgate-guidance-plugin";
var BUILT_PLUGIN_SOURCE = `// owlgate-guidance-plugin:v1
// Managed by OwlGate (\`owlgate guidance\`). Do not edit by hand.
import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath } from "node:path";

const PLUGIN_ID = "owlgate-guidance", PRIMER_KEY = "owlgate-guidance:primer", TURN_KEY = "owlgate-guidance:turn";
const REMIND_TIMEOUT_MS = 5000, MAX_SESSIONS = 256, WIN32_UNSAFE_CMD_CHARS_RE = /["&|<>^%!\\r\\n]/;
const boundedAdd = (s, v) => { s.delete(v); s.add(v); if (s.size > MAX_SESSIONS) s.delete(s.values().next().value); };
const boundedSet = (m, k, v) => { m.delete(k); m.set(k, v); if (m.size > MAX_SESSIONS) m.delete(m.keys().next().value); };
const isServe = () => Array.isArray(process.argv) && process.argv.includes("serve");
const normCmp = (p) => resolvePath(p).replace(/[\\\\/]+$/, "").toLowerCase();
const isSameOrInside = (c, b) => { if (!b) return false; const cn = normCmp(c), bn = normCmp(b); return cn === bn || cn.startsWith(bn + "\\\\") || cn.startsWith(bn + "/"); };
const buildChildEnv = (serve) => { if (!serve) return process.env; const n = { ...process.env }; delete n.OWLGATE_ACTIVE; delete n.ORCA_TERMINAL_HANDLE; return n; };

function findGitRoot(startDir) {
  if (!startDir) return null;
  const roots = [resolvePath(startDir)];
  try { const real = realpathSync(startDir); if (real !== roots[0]) roots.push(real); } catch {}
  for (const r of roots) {
    for (let dir = r; ; ) {
      try { if (existsSync(join(dir, ".git"))) return dir; } catch {}
      const parent = dirname(dir); if (parent === dir) break; dir = parent;
    }
  }
  return null;
}

const isUntrustedWinDir = (d, sCwd, wCwd) => Boolean(findGitRoot(d)) || (Boolean(sCwd) && isSameOrInside(d, sCwd)) || (Boolean(wCwd) && normCmp(d) === normCmp(wCwd));

function buildRemindInvocations(eventName, sessionCwd) {
  const baseArgs = ["remind", "--client", "opencode", "--event", eventName];
  const home = process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || homedir();
  if (process.platform === "win32") {
    const comspec = process.env.ComSpec?.trim() || "cmd.exe", seen = new Set(), cands = [];
    let workCwd = ""; try { workCwd = process.cwd(); } catch {}
    const add = (p) => {
      if (!p || !isAbsolute(p)) return;
      const k = p.toLowerCase(); if (seen.has(k)) return;
      try { if (!existsSync(p)) return; } catch { return; }
      seen.add(k); cands.push(p);
    };
    const lad = process.env.LOCALAPPDATA?.trim(); if (lad) add(join(lad, "owlgate", "owlgate.cmd"));
    add(join(home, ".local", "bin", "owlgate.cmd"));
    for (const raw of (process.env.PATH || process.env.Path || "").split(delimiter)) {
      const dir = raw.trim().replace(/^"+|"+$/g, "");
      if (!dir || !isAbsolute(dir) || isUntrustedWinDir(dir, sessionCwd, workCwd)) continue;
      for (const name of ["owlgate.exe", "owlgate.cmd", "owlgate.bat"]) add(join(dir, name));
    }
    const out = [];
    for (const c of cands) {
      const safeCwd = dirname(c);
      if (c.toLowerCase().endsWith(".exe")) { out.push({ file: c, args: baseArgs, cwd: safeCwd, verbatim: false }); continue; }
      if (!WIN32_UNSAFE_CMD_CHARS_RE.test(c)) out.push({ file: comspec, args: ["/d", "/s", "/c", '""' + c + '" ' + baseArgs.join(" ") + '"'], cwd: safeCwd, verbatim: true });
    }
    return out;
  }
  const out = [{ file: "owlgate", args: baseArgs, cwd: undefined, verbatim: false }];
  const localShim = join(home, ".local", "bin", "owlgate");
  try { if (existsSync(localShim)) out.push({ file: localShim, args: baseArgs, cwd: undefined, verbatim: false }); } catch {}
  return out;
}

function parseRemindStdout(stdout) {
  const t = typeof stdout === "string" ? stdout.trim() : "";
  if (!t) return { ok: true, text: null, disabled: false };
  try {
    const p = JSON.parse(t);
    if (!p || typeof p !== "object" || Array.isArray(p)) return { ok: true, text: null, disabled: false };
    return { ok: true, text: typeof p.text === "string" && p.text.trim() ? p.text.trim() : null, disabled: p.disabled === true };
  } catch { return { ok: false, text: null, disabled: false }; }
}

function execRemindOnce(inv, stdinJson, env) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    try {
      const child = execFile(inv.file, inv.args, {
        timeout: REMIND_TIMEOUT_MS, maxBuffer: 256 * 1024, windowsHide: true, env,
        ...(inv.cwd ? { cwd: inv.cwd } : {}), ...(inv.verbatim ? { windowsVerbatimArguments: true } : {}),
      }, (err, stdout) => {
        if (err) {
          const code = err && typeof err.code === "string" ? err.code : "";
          done({ ok: false, retryable: code === "ENOENT" || code === "EINVAL" || code === "EACCES" || process.platform === "win32", stdout: "" });
        } else done({ ok: true, retryable: false, stdout: typeof stdout === "string" ? stdout : "" });
      });
      if (child.stdin) { child.stdin.on("error", () => {}); child.stdin.end(stdinJson); }
    } catch (err) {
      const code = err && typeof err.code === "string" ? err.code : "";
      done({ ok: false, retryable: code === "ENOENT" || code === "EINVAL" || code === "EACCES", stdout: "" });
    }
  });
}

async function runRemind(eventName, payload, serveMode) {
  if (!serveMode && process.env.OWLGATE_ACTIVE === "1") return { ok: true, text: null, disabled: false };
  const stdinJson = JSON.stringify(payload) + "\\n", env = buildChildEnv(serveMode);
  for (const inv of buildRemindInvocations(eventName, typeof payload?.cwd === "string" ? payload.cwd : "")) {
    const res = await execRemindOnce(inv, stdinJson, env);
    if (res.ok) return parseRemindStdout(res.stdout);
    if (!res.retryable) break;
  }
  return { ok: false, text: null, disabled: false };
}

async function runSessionPromptReminds(opts) {
  const { cwd, sessionID, promptText, serveMode, primed, compacted, isDisposed, onDisabled } = opts;
  const wasCompacted = compacted.has(sessionID);
  let primerRes = { ok: true, text: null, disabled: false };
  if (!primed.has(sessionID) || wasCompacted) {
    primerRes = await runRemind("session_start", { cwd, session_id: sessionID, source: wasCompacted ? "compact" : "startup", prompt: promptText }, serveMode);
    if (isDisposed()) return null;
    if (primerRes.disabled) { await onDisabled(sessionID); return null; }
    if (primerRes.ok) { boundedAdd(primed, sessionID); compacted.delete(sessionID); }
  }
  const turnRes = await runRemind("turn_start", { cwd, session_id: sessionID, prompt: promptText }, serveMode);
  if (isDisposed()) return null;
  if (turnRes.disabled) { await onDisabled(sessionID); return null; }
  return { primerRes, turnRes };
}

const extractPromptText = (parts) => Array.isArray(parts) ? parts.filter((p) => p && p.type === "text" && p.synthetic !== true && typeof p.text === "string" && p.text).map((p) => p.text).join("\\n") : "";
const isOpenCode2Tui = (ctx) => typeof ctx?.ui?.router?.current === "function" && typeof ctx?.data?.listen === "function";

async function setupOpenCode2Guidance(ctx) {
  const noop = async () => {};
  try {
    if (!ctx || typeof ctx.session?.hook !== "function" || isOpenCode2Tui(ctx)) return noop;
    let disposed = false;
    const serveMode = isServe(), primed = new Set(), compacted = new Set(), activePrimer = new Set(), activeTurn = new Set(), pending = new Map();
    const hasPut = typeof ctx.session?.instructions?.entry?.put === "function", hasRemove = typeof ctx.session?.instructions?.entry?.remove === "function";
    const removeKey = async (sessionID, key, set) => { set.delete(sessionID); if (hasRemove) try { await ctx.session.instructions.entry.remove({ sessionID, key }); } catch {} };
    const clearAll = async (sid) => { primed.delete(sid); pending.delete(sid); await removeKey(sid, PRIMER_KEY, activePrimer); await removeKey(sid, TURN_KEY, activeTurn); };
    const forget = (sid) => { primed.delete(sid); compacted.delete(sid); activePrimer.delete(sid); activeTurn.delete(sid); pending.delete(sid); };

    const promptReg = await ctx.session.hook("prompt", async (event) => {
      if (disposed || (!serveMode && process.env.OWLGATE_ACTIVE === "1")) return;
      const sessionID = typeof event?.sessionID === "string" ? event.sessionID : "";
      if (!sessionID) return;
      let session = null;
      if (typeof ctx.session?.get === "function") try { const r = await ctx.session.get({ sessionID }); session = r && typeof r.id === "string" ? r : (r?.data ?? null); } catch {}
      if (session?.parentID) return;
      const cwd = session?.location?.directory || session?.directory || session?.worktree || "";
      if (!cwd) return;
      const res = await runSessionPromptReminds({ cwd, sessionID, promptText: typeof event?.prompt?.text === "string" ? event.prompt.text : "", serveMode, primed, compacted, isDisposed: () => disposed, onDisabled: clearAll });
      if (!res) return;
      if (hasPut) {
        if (res.primerRes.text) try { await ctx.session.instructions.entry.put({ sessionID, key: PRIMER_KEY, value: res.primerRes.text }); boundedAdd(activePrimer, sessionID); } catch {}
        if (res.turnRes.text) try { await ctx.session.instructions.entry.put({ sessionID, key: TURN_KEY, value: res.turnRes.text }); boundedAdd(activeTurn, sessionID); } catch {}
        else await removeKey(sessionID, TURN_KEY, activeTurn);
      } else {
        const combined = [res.primerRes.text, res.turnRes.text].filter(Boolean).join("\\n\\n");
        if (combined) boundedSet(pending, sessionID, combined); else pending.delete(sessionID);
      }
    });

    let compReg = null, ctxReg = null;
    try { compReg = await ctx.session.hook("compaction", (e) => { if (!disposed && typeof e?.sessionID === "string" && e.sessionID) boundedAdd(compacted, e.sessionID); }); } catch {}
    if (!hasPut) {
      try {
        ctxReg = await ctx.session.hook("context", (e) => {
          if (disposed || typeof e?.sessionID !== "string" || !e.sessionID) return;
          const p = pending.get(e.sessionID); if (!p) return;
          pending.delete(e.sessionID);
          if (Array.isArray(e.system)) e.system.push({ type: "text", text: p });
        });
      } catch {}
    }

    const controller = new AbortController();
    let consuming = Promise.resolve();
    if (typeof ctx.event?.subscribe === "function") {
      consuming = (async () => {
        try {
          for await (const inp of ctx.event.subscribe({ signal: controller.signal })) {
            if (controller.signal.aborted || disposed) break;
            const type = typeof inp?.type === "string" ? inp.type : "", sid = typeof inp?.data?.sessionID === "string" ? inp.data.sessionID : (typeof inp?.data?.id === "string" ? inp.data.id : "");
            if (!sid) continue;
            if (type === "session.compacted") boundedAdd(compacted, sid);
            else if (type === "session.deleted" || type === "session.archived") forget(sid);
          }
        } catch {}
      })();
    }

    return async () => {
      if (disposed) return; disposed = true;
      try { controller.abort(); } catch {}
      if (hasRemove) await Promise.allSettled([...Array.from(activePrimer, (s) => removeKey(s, PRIMER_KEY, activePrimer)), ...Array.from(activeTurn, (s) => removeKey(s, TURN_KEY, activeTurn))]);
      for (const r of [promptReg, compReg, ctxReg]) try { await r?.dispose?.(); } catch {}
      try { await consuming; } catch {}
      primed.clear(); compacted.clear(); activePrimer.clear(); activeTurn.clear(); pending.clear();
    };
  } catch { return noop; }
}

async function isV1ChildSession(client, sessionID) {
  if (!client?.session) return false;
  if (typeof client.session.get === "function") {
    for (const arg of [{ path: { id: sessionID } }, { sessionID }]) {
      try { const raw = await client.session.get(arg), rec = raw && typeof raw.id === "string" ? raw : (raw?.data ?? null); if (rec?.id === sessionID) return Boolean(rec.parentID); } catch {}
    }
  }
  if (typeof client.session.list === "function") {
    try { const raw = await client.session.list({}), list = Array.isArray(raw) ? raw : (Array.isArray(raw?.data) ? raw.data : []), rec = list.find((s) => s?.id === sessionID); if (rec) return Boolean(rec.parentID); } catch {}
  }
  return false;
}

async function OwlgateGuidanceV1Plugin(input) {
  const cwd = input?.worktree || input?.directory || "", client = input?.client, serveMode = isServe();
  const primed = new Set(), compacted = new Set(), pending = new Map();
  let disposed = false;
  return {
    "chat.message": async (msgInput, output) => {
      if (disposed || !cwd || (!serveMode && process.env.OWLGATE_ACTIVE === "1")) return;
      const sessionID = typeof msgInput?.sessionID === "string" ? msgInput.sessionID : "";
      if (!sessionID || (await isV1ChildSession(client, sessionID)) || disposed) return;
      const res = await runSessionPromptReminds({ cwd, sessionID, promptText: extractPromptText(output?.parts), serveMode, primed, compacted, isDisposed: () => disposed, onDisabled: async (s) => { primed.delete(s); pending.delete(s); } });
      if (!res) return;
      const combined = [res.primerRes.text, res.turnRes.text].filter(Boolean).join("\\n\\n");
      if (combined) boundedSet(pending, sessionID, combined); else pending.delete(sessionID);
    },
    "experimental.chat.system.transform": async (tInput, output) => {
      if (disposed || typeof tInput?.sessionID !== "string" || !tInput.sessionID) return;
      const p = pending.get(tInput.sessionID); if (!p) return;
      pending.delete(tInput.sessionID);
      if (Array.isArray(output?.system)) output.system.push(p);
    },
    "experimental.session.compacting": async (cInput) => { if (!disposed && typeof cInput?.sessionID === "string" && cInput.sessionID) boundedAdd(compacted, cInput.sessionID); },
    dispose: async () => { disposed = true; primed.clear(); compacted.clear(); pending.clear(); },
  };
}

export default process.env.ORCA_OPENCODE_PLUGIN_API === "v1"
  ? OwlgateGuidanceV1Plugin
  : { id: PLUGIN_ID, server: OwlgateGuidanceV1Plugin, setup: setupOpenCode2Guidance };
`;
var buildOpenCodeGuidancePluginSource = () => BUILT_PLUGIN_SOURCE;
function inspectOpenCodePluginSource(raw) {
  const normalized = raw.replace(/\r\n/g, "\n"), owned = normalized.includes(OWLGATE_OPENCODE_PLUGIN_MARKER);
  return { owned, installed: owned && normalized === BUILT_PLUGIN_SOURCE };
}

// src/kernel/guidance.ts
var SUPPORTED_GUIDANCE_AGENTS = ["claude", "antigravity", "codex", "opencode"];
var OWLGATE_GUIDANCE_HOOK_KEY = "owlgate-guidance";
var OWLGATE_GUIDANCE_TIMEOUT_SEC = 5;
var CODEX_INERT_CMD_POSIX = ": # owlgate-guidance-removed";
var CODEX_INERT_CMD_WIN32 = "rem owlgate-guidance-removed";
var OWLGATE_REMIND_MARKER_RE = /owlgate(?:(?:\.bundle)?\.mjs')? remind --client /;
var OWLGATE_REMOVED_MARKER = "owlgate-guidance-removed";
var POSIX_SAFE_QUOTED_PATH_RE = /^\/[^'\\\u0000-\u001f\u007f]*$/;
var HOOK_EVENT_SPECS = [
  { eventKey: "SessionStart", trustEvent: "session_start", event: "session_start" },
  { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", event: "turn_start" }
];
var isSupportedGuidanceAgent = (id) => id === "claude" || id === "antigravity" || id === "codex" || id === "opencode";
var normalizeGuidanceAgentId = (raw) => {
  const l = raw.trim().toLowerCase();
  return l === "agy" || l === "antigravity" ? "antigravity" : l;
};
var isPosixSafeLauncherPath = (p) => POSIX_SAFE_QUOTED_PATH_RE.test(p);
function buildGuidanceHookCommand(client, event, platform, launcher) {
  if (launcher && platform !== "win32") {
    if (!isPosixSafeLauncherPath(launcher.interp) || !isPosixSafeLauncherPath(launcher.entry) || !launcher.path.split(":").every(isPosixSafeLauncherPath)) {
      throw new Error("launcher paths must be absolute and free of quotes, backslashes and control characters");
    }
    const run = `${launcher.electron ? "ELECTRON_RUN_AS_NODE=1 " : ""}PATH='${launcher.path}' '${launcher.interp}' '${launcher.entry}' remind --client ${client} --event ${event}`;
    return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { [ -x '${launcher.interp}' ] && [ -f '${launcher.entry}' ] && ${run} || printf '{}\\n'; }`;
  }
  const baseCmd = `owlgate remind --client ${client} --event ${event}`;
  if (platform === "win32") return client === "agy" ? `if "%OWLGATE_ACTIVE%"=="1" (echo {}) else (where owlgate >nul 2>nul && ${baseCmd} || echo {})` : baseCmd;
  return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { command -v owlgate >/dev/null 2>&1 && ${baseCmd} || printf '{}\\n'; }`;
}
var isActiveOwlgateHookCommand = (cmd) => typeof cmd === "string" && OWLGATE_REMIND_MARKER_RE.test(cmd);
var isRemovedOwlgateHookCommand = (cmd) => typeof cmd === "string" && cmd.includes(OWLGATE_REMOVED_MARKER);
var isAnyOwlgateHookCommand = (cmd) => isActiveOwlgateHookCommand(cmd) || isRemovedOwlgateHookCommand(cmd);
var isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
var cloneJson = (v) => JSON.parse(JSON.stringify(v));
var isOwlgateHandler = (h, pred) => isPlainObject(h) && pred(h["command"]);
var groupHas = (g, pred) => isPlainObject(g) && Array.isArray(g["hooks"]) && g["hooks"].some((h) => isOwlgateHandler(h, pred));
var makeCommandHandler = (client, event, platform, extra) => ({
  type: "command",
  command: buildGuidanceHookCommand(client, event, platform, extra?.launcher),
  timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
  ...extra?.statusMessage ? { statusMessage: extra.statusMessage } : {}
});
function inspectAntigravityHooks(raw) {
  const entry = isPlainObject(raw) ? raw[OWLGATE_GUIDANCE_HOOK_KEY] : null;
  if (!isPlainObject(entry) || entry["enabled"] === false) return { installed: false };
  const has = (v) => Array.isArray(v) && v.some((h) => isOwlgateHandler(h, isActiveOwlgateHookCommand));
  return { installed: has(entry["SessionStart"]) && has(entry["PreInvocation"]) };
}
function mergeAntigravityHooks(raw, platform) {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  next[OWLGATE_GUIDANCE_HOOK_KEY] = { SessionStart: [makeCommandHandler("agy", "session_start", platform)], PreInvocation: [makeCommandHandler("agy", "turn_start", platform)] };
  return next;
}
function removeAntigravityHooks(raw) {
  if (!isPlainObject(raw)) return { next: {}, changed: false };
  const next = cloneJson(raw);
  if (!(OWLGATE_GUIDANCE_HOOK_KEY in next)) return { next, changed: false };
  delete next[OWLGATE_GUIDANCE_HOOK_KEY];
  return { next, changed: true };
}
function inspectClaudeSettingsHooks(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false };
  const hooksObj = raw["hooks"];
  return { installed: HOOK_EVENT_SPECS.every((s) => Array.isArray(hooksObj[s.eventKey]) && hooksObj[s.eventKey].some((g) => groupHas(g, isActiveOwlgateHookCommand))) };
}
function mergeClaudeSettingsHooks(raw, platform) {
  const next = isPlainObject(raw) ? cloneJson(raw) : {}, hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of HOOK_EVENT_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...hooksObj[spec.eventKey]] : [];
    const newHandler = makeCommandHandler("claude", spec.event, platform);
    const idx = existing.findIndex((g) => groupHas(g, isAnyOwlgateHookCommand));
    if (idx >= 0) {
      const group = existing[idx], updated = [];
      let replaced = false;
      for (const h of Array.isArray(group["hooks"]) ? group["hooks"] : []) {
        if (isOwlgateHandler(h, isAnyOwlgateHookCommand)) {
          if (!replaced) {
            updated.push(newHandler);
            replaced = true;
          }
        } else updated.push(h);
      }
      if (!replaced) updated.push(newHandler);
      existing[idx] = { ...group, hooks: updated };
    } else existing.push({ hooks: [newHandler] });
    hooksObj[spec.eventKey] = existing;
  }
  next["hooks"] = hooksObj;
  return next;
}
function removeClaudeSettingsHooks(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { next: isPlainObject(raw) ? cloneJson(raw) : {}, changed: false };
  const next = cloneJson(raw), hooksObj = next["hooks"];
  let changed = false;
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const filtered = [];
    for (const group of groups) {
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) {
        filtered.push(group);
        continue;
      }
      const orig = group["hooks"], kept = orig.filter((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand));
      if (kept.length !== orig.length) {
        changed = true;
        if (kept.length > 0) filtered.push({ ...group, hooks: kept });
      } else filtered.push(group);
    }
    if (filtered.length === 0) delete hooksObj[spec.eventKey];
    else hooksObj[spec.eventKey] = filtered;
  }
  return { next, changed };
}
function sortKeysDeep(v) {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (!isPlainObject(v)) return v;
  const out = {};
  for (const k of Object.keys(v).sort()) out[k] = sortKeysDeep(v[k]);
  return out;
}
function codexHookIdentity(trustEvent, group, handler) {
  return JSON.stringify(sortKeysDeep({
    event_name: trustEvent,
    hooks: [{
      type: typeof handler["type"] === "string" ? handler["type"] : "command",
      command: handler["command"],
      timeout: Math.max(1, typeof handler["timeout"] === "number" ? handler["timeout"] : 600),
      async: handler["async"] === true,
      ...typeof handler["statusMessage"] === "string" ? { statusMessage: handler["statusMessage"] } : {}
    }],
    ...trustEvent === "session_start" && typeof group["matcher"] === "string" ? { matcher: group["matcher"] } : {}
  }));
}
function inspectCodexHooks(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false, slots: [] };
  const hooksObj = raw["hooks"], slots = [];
  let matchedEvents = 0;
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    let found = false;
    groups.forEach((g, groupIdx) => {
      if (!isPlainObject(g) || !Array.isArray(g["hooks"])) return;
      g["hooks"].forEach((h, hookIdx) => {
        if (isOwlgateHandler(h, isActiveOwlgateHookCommand)) {
          slots.push({ eventKey: spec.eventKey, trustEvent: spec.trustEvent, groupIdx, hookIdx, identity: codexHookIdentity(spec.trustEvent, g, h) });
          found = true;
        }
      });
    });
    if (found) matchedEvents += 1;
  }
  return { installed: matchedEvents === HOOK_EVENT_SPECS.length, slots };
}
function mergeCodexHooksWithSlots(raw, platform, launcher) {
  const slots = [], next = isPlainObject(raw) ? cloneJson(raw) : {}, hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of HOOK_EVENT_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...hooksObj[spec.eventKey]] : [];
    const newHandler = makeCommandHandler("codex", spec.event, platform, { launcher, statusMessage: "OwlGate guidance" });
    const idx = existing.findIndex((g) => groupHas(g, isAnyOwlgateHookCommand));
    let groupIdx, hookIdx;
    if (idx >= 0) {
      const group = existing[idx], orig = Array.isArray(group["hooks"]) ? [...group["hooks"]] : [];
      const activeIdx = orig.findIndex((h) => isOwlgateHandler(h, isActiveOwlgateHookCommand));
      const targetIdx = activeIdx >= 0 ? activeIdx : orig.findIndex((h) => isOwlgateHandler(h, isRemovedOwlgateHookCommand));
      if (targetIdx >= 0) {
        orig[targetIdx] = newHandler;
        hookIdx = targetIdx;
      } else {
        orig.push(newHandler);
        hookIdx = orig.length - 1;
      }
      existing[idx] = { ...group, hooks: orig };
      groupIdx = idx;
    } else {
      existing.push({ hooks: [newHandler] });
      groupIdx = existing.length - 1;
      hookIdx = 0;
    }
    hooksObj[spec.eventKey] = existing;
    slots.push({ eventKey: spec.eventKey, trustEvent: spec.trustEvent, groupIdx, hookIdx, identity: codexHookIdentity(spec.trustEvent, existing[groupIdx], newHandler) });
  }
  next["hooks"] = hooksObj;
  return { next, slots };
}
function removeCodexHooks(raw, platform) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { next: isPlainObject(raw) ? cloneJson(raw) : {}, changed: false, preservedInertSlots: 0 };
  const next = cloneJson(raw), hooksObj = next["hooks"];
  let changed = false, preservedInertSlots = 0;
  const inertHandler = { type: "command", command: platform === "win32" ? CODEX_INERT_CMD_WIN32 : CODEX_INERT_CMD_POSIX, timeout: 1, statusMessage: "OwlGate guidance (removed)" };
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const arr = [...groups];
    for (let i = 0; i < arr.length; i++) {
      const group = arr[i];
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) continue;
      let mutated = false;
      const updated = group["hooks"].map((h) => isOwlgateHandler(h, isActiveOwlgateHookCommand) ? (changed = mutated = true, { ...inertHandler }) : h);
      if (updated.some((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand))) {
        while (updated.length > 0 && isOwlgateHandler(updated[updated.length - 1], isRemovedOwlgateHookCommand)) {
          updated.pop();
          changed = mutated = true;
        }
      }
      if (mutated) arr[i] = { ...group, hooks: updated };
    }
    const isInertOnly = (g) => isPlainObject(g) && Array.isArray(g["hooks"]) && g["hooks"].length > 0 && g["hooks"].every((h) => isOwlgateHandler(h, isRemovedOwlgateHookCommand));
    while (arr.length > 0 && isInertOnly(arr[arr.length - 1])) {
      arr.pop();
      changed = true;
    }
    for (const g of arr) if (isPlainObject(g) && Array.isArray(g["hooks"])) {
      for (const h of g["hooks"]) if (isOwlgateHandler(h, isRemovedOwlgateHookCommand)) preservedInertSlots += 1;
    }
    if (arr.length === 0) delete hooksObj[spec.eventKey];
    else hooksObj[spec.eventKey] = arr;
  }
  return { next, changed, preservedInertSlots };
}
var HOOKS_STATE_ENTRY_RE = /^\[\s*(?:hooks|"hooks"|'hooks')\s*\.\s*(?:state|"state"|'state')\s*\.\s*(?:"((?:[^"\\]|\\.)+)"|'([^']+)')\s*\](?:\s*#.*)?$/;
var HOOKS_STATE_TABLE_RE = /^\[\s*(?:hooks|"hooks"|'hooks')\s*\.\s*(?:state|"state"|'state')\s*\](?:\s*#.*)?$/;
var INLINE_TRUST_RE = /^(?:"((?:[^"\\]|\\.)+)"|'([^']+)')\s*=\s*\{(.*)\}(?:\s*#.*)?$/;
var INLINE_ENABLED_RE = /(?:^|,)\s*(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?=\s*(?:,|$))/;
var INLINE_HASH_RE = /(?:^|,)\s*(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')(?=\s*(?:,|$))/;
var pickTomlStr = (m, i = 1) => m[i] !== void 0 ? m[i].replace(/\\([\\"])/g, "$1") : m[i + 1];
function parseCodexHookTrustState(tomlText) {
  const out = /* @__PURE__ */ new Map();
  let currentKey = null, inTable = false, enabled, trustedHash;
  const flush = () => {
    if (currentKey !== null) out.set(currentKey, { ...enabled !== void 0 ? { enabled } : {}, ...trustedHash !== void 0 ? { trustedHash } : {} });
  };
  for (const rawLine of tomlText.split(/\r?\n/)) {
    const t = rawLine.trim();
    if (!t || t.startsWith("#")) continue;
    if (t.startsWith("[")) {
      flush();
      currentKey = null;
      inTable = false;
      enabled = void 0;
      trustedHash = void 0;
      const em = t.match(HOOKS_STATE_ENTRY_RE);
      if (em) currentKey = pickTomlStr(em) ?? null;
      else if (HOOKS_STATE_TABLE_RE.test(t)) inTable = true;
      continue;
    }
    if (inTable) {
      const im = t.match(INLINE_TRUST_RE), key = im ? pickTomlStr(im) : void 0;
      if (im && key) {
        const body = im[3] ?? "", en = body.match(INLINE_ENABLED_RE), th = body.match(INLINE_HASH_RE), h = th ? pickTomlStr(th) : void 0;
        out.set(key, { ...en ? { enabled: en[1] === "true" } : {}, ...h !== void 0 ? { trustedHash: h } : {} });
      }
      continue;
    }
    if (currentKey !== null) {
      const en = t.match(/^(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?:\s*#.*)?$/);
      if (en) enabled = en[1] === "true";
      else {
        const th = t.match(/^(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')(?:\s*#.*)?$/);
        if (th) trustedHash = pickTomlStr(th);
      }
    }
  }
  flush();
  return out;
}
function formatCodexTrustReceipt(r) {
  const lines = [], allDisabled = r.disabled.length > 0 && r.confirmed.length === 0 && r.unresolved.length === 0 && r.persistedOnly.length === 0;
  if (r.state === "granted") lines.push(`Codex \u94A9\u5B50\u5DF2\u81EA\u52A8\u4FE1\u4EFB${r.configPath ? `\uFF1A${r.configPath}` : ""}`);
  else if (r.state === "unchanged" && !allDisabled) lines.push("Codex \u94A9\u5B50\u5DF2\u5904\u4E8E\u4FE1\u4EFB\u72B6\u6001");
  else if (r.state === "skipped") lines.push(`Codex \u81EA\u52A8\u4FE1\u4EFB\u672A\u6267\u884C\uFF08${r.reason ?? "\u672A\u77E5\u539F\u56E0"}\uFF09\uFF0C\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u786E\u8BA4\u4FE1\u4EFB`);
  else if (r.state === "unconfirmed") {
    lines.push(`Codex \u81EA\u52A8\u4FE1\u4EFB\u672A\u80FD\u786E\u8BA4\uFF08${r.reason ?? "\u590D\u67E5\u672A\u901A\u8FC7"}\uFF09\uFF0C\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u68C0\u67E5`, ...r.persistedOnly.map((k) => `  \u5DF2\u5199\u5165\u4F46\u672A\u786E\u8BA4\uFF1A${k}`), ...r.unresolved.map((k) => `  \u672A\u786E\u8BA4\uFF1A${k}`));
  }
  for (const k of r.disabled) lines.push(`Codex \u94A9\u5B50\u88AB\u663E\u5F0F\u7981\u7528\uFF0C\u672A\u81EA\u52A8\u542F\u7528\uFF1A${k}`);
  return lines;
}
var guidanceActionMessage = (label, receipt, warnings) => {
  const detail = receipt ? formatCodexTrustReceipt(receipt).join("\uFF1B") : warnings[0] ?? "";
  return detail ? `${label}\uFF08${detail}\uFF09` : label;
};
function parseCodexTrustReceipt(raw) {
  if (!isPlainObject(raw)) return null;
  const state = raw["state"];
  if (state !== "skipped" && state !== "unchanged" && state !== "granted" && state !== "unconfirmed") return null;
  const strs = (v) => Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
  const confirmed = strs(raw["confirmed"]), disabled = strs(raw["disabled"]), unresolved = strs(raw["unresolved"]), persistedOnly = strs(raw["persistedOnly"]);
  if (!confirmed || !disabled || !unresolved || !persistedOnly) return null;
  return { state, ...typeof raw["reason"] === "string" ? { reason: raw["reason"] } : {}, ...typeof raw["configPath"] === "string" ? { configPath: raw["configPath"] } : {}, confirmed, disabled, unresolved, persistedOnly };
}
function codexSlotsTrust(hooksJsonPath, slots, state, hashOf) {
  if (slots.length === 0) return "untrusted";
  let allTrusted = true;
  for (const s of slots) {
    const entry = state.get(`${hooksJsonPath}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`);
    if (entry?.enabled === false) return "disabled";
    if (entry?.trustedHash !== hashOf(s.identity)) allTrusted = false;
  }
  return allTrusted ? "trusted" : "untrusted";
}
function summarizeAgentGuidanceStatus(input) {
  const id = normalizeGuidanceAgentId(input.id), paths = input.configPaths;
  const mk = (state, reason, actionHint, supported = true) => ({ id, name: input.name, supported, state, reason, actionHint, configPaths: supported ? paths : [] });
  if (!isSupportedGuidanceAgent(id)) return mk("unsupported", "\u8BE5 Agent \u6682\u4E0D\u652F\u6301\u81EA\u52A8\u63D0\u9192\uFF08\u53EF\u914D\u5408\u5168\u5C40 owlgate Skill \u4E0E\u63A8\u9001\u9632\u7EBF\u4F7F\u7528\uFF09", null, false);
  const installed = paths.filter((p) => p.installed).length;
  if (paths.length === 0 || installed === 0) return mk("not_installed", "\u5C1A\u672A\u6302\u8F7D OwlGate \u81EA\u52A8\u63D0\u9192\u94A9\u5B50", `\u8FD0\u884C owlgate guidance install --agent ${id}`);
  if (installed < paths.length) return mk("partial", `\u5DF2\u6709 ${installed}/${paths.length} \u4E2A\u914D\u7F6E\u6587\u4EF6\u6302\u8F7D\u94A9\u5B50\uFF0C\u90E8\u5206\u914D\u7F6E\u526F\u672C\u7F3A\u5931`, `\u70B9\u51FB\u300C\u8865\u9F50\u300D\u6216\u8FD0\u884C owlgate guidance install --agent ${id}`);
  if (id === "codex" && paths.some((p) => p.disabled === true)) return mk("disabled_by_user", "Codex \u4E2D OwlGate \u94A9\u5B50\u88AB\u663E\u5F0F\u7981\u7528\uFF08enabled = false\uFF09\uFF0C\u672A\u81EA\u52A8\u542F\u7528", "\u5982\u9700\u542F\u7528\uFF0C\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u542F\u7528 OwlGate \u94A9\u5B50");
  if (id === "codex" && paths.some((p) => p.trusted === false)) return mk("needs_trust", "\u5DF2\u5199\u5165 Codex \u94A9\u5B50\uFF0C\u7B49\u5F85\u7528\u6237\u9996\u6B21\u786E\u8BA4\u4FE1\u4EFB", "\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u786E\u8BA4\u4FE1\u4EFB OwlGate \u94A9\u5B50");
  if (!input.guidanceEnabled) return mk("paused_by_switch", "\u94A9\u5B50\u5DF2\u5B89\u88C5\uFF0C\u4F46\u5168\u5C40\u63D0\u9192\u5F00\u5173\u5DF2\u5173\u95ED", "\u6253\u5F00\u300C\u542F\u7528\u81EA\u52A8\u63D0\u9192\u300D\u5F00\u5173\u6216\u8FD0\u884C owlgate guidance on");
  return mk("active", "\u5DF2\u751F\u6548\uFF08\u4F1A\u8BDD\u542F\u52A8\u3001\u538B\u7F29\u540E\u4E0E\u6BCF\u8F6E\u5F00\u59CB\u6309\u9700\u63D0\u9192\uFF09", null);
}

// src/apps/cli/args.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/contracts/index.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/contracts/types.generated.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/contracts/validators.generated.mjs
init_define_OWLGATE_EMBEDDED_ASSETS();
var __getOwnPropNames2 = Object.getOwnPropertyNames;
var __commonJS2 = (cb, mod) => function __require2() {
  try {
    return mod || (0, cb[__getOwnPropNames2(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var require_ucs2length = __commonJS2({
  "node_modules/ajv/dist/runtime/ucs2length.js"(exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    function ucs2length(str2) {
      const len = str2.length;
      let length = 0;
      let pos = 0;
      let value;
      while (pos < len) {
        length++;
        value = str2.charCodeAt(pos++);
        if (value >= 55296 && value <= 56319 && pos < len) {
          value = str2.charCodeAt(pos);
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
var validateOwlGatePolicyOverlay = validate12;
var schema15 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/policy-overlay.schema.json", "title": "OwlGatePolicyOverlay", "type": "object", "additionalProperties": false, "properties": { "version": { "const": 1 }, "cross_family": { "type": "object", "additionalProperties": false, "properties": { "reviewer": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "oracle": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] } } }, "roles": { "type": "object", "additionalProperties": false, "properties": { "oracle": { "type": "array", "items": { "$ref": "#/definitions/OverlayRoleCandidate" } }, "reviewer": { "type": "array", "items": { "$ref": "#/definitions/OverlayRoleCandidate" } } } }, "review": { "type": "object", "additionalProperties": false, "properties": { "arbitrate_after": { "type": "integer", "minimum": 1 }, "max_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_tokens": { "type": "integer", "minimum": 1 }, "timeout_minutes": { "type": "integer", "minimum": 1 } } }, "oracle": { "type": "object", "additionalProperties": false, "properties": { "plan_max_rounds": { "type": "integer", "minimum": 1 } } }, "rules": { "type": "array", "minItems": 1, "items": { "$ref": "#/definitions/OverlayPolicyRule" } } }, "definitions": { "OverlayRoleCandidate": { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } }, "OverlayRuleCondition": { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } }, "OverlayRuleAction": { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } }, "OverlayConditionalPolicyRule": { "type": "object", "additionalProperties": false, "required": ["when", "then"], "properties": { "when": { "$ref": "#/definitions/OverlayRuleCondition" }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } }, "OverlayDefaultPolicyRule": { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } }, "OverlayPolicyRule": { "oneOf": [{ "$ref": "#/definitions/OverlayConditionalPolicyRule" }, { "$ref": "#/definitions/OverlayDefaultPolicyRule" }] } } };
var schema16 = { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } };
var schema20 = { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } };
var schema21 = { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } };
var pattern0 = new RegExp("^(>=|<=|==|>|<)\\s*\\d+$", "u");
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
            if (!pattern0.test(data4)) {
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
            const err14 = { instancePath: instancePath + "/when/risk", schemaPath: "#/definitions/OverlayRuleCondition/properties/risk/enum", keyword: "enum", params: { allowedValues: schema20.properties.risk.enum }, message: "must be equal to one of the allowed values" };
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
            const err16 = { instancePath: instancePath + "/when/event", schemaPath: "#/definitions/OverlayRuleCondition/properties/event/enum", keyword: "enum", params: { allowedValues: schema20.properties.event.enum }, message: "must be equal to one of the allowed values" };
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
            const err21 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/OverlayRuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema21.properties.action.enum }, message: "must be equal to one of the allowed values" };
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
            const err23 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/OverlayRuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema21.properties.effort.enum }, message: "must be equal to one of the allowed values" };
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
var schema22 = { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } };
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
        const err3 = { instancePath: instancePath + "/default", schemaPath: "#/properties/default/enum", keyword: "enum", params: { allowedValues: schema22.properties.default.enum }, message: "must be equal to one of the allowed values" };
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
            const err7 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/OverlayRuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema21.properties.action.enum }, message: "must be equal to one of the allowed values" };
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
            const err9 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/OverlayRuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema21.properties.effort.enum }, message: "must be equal to one of the allowed values" };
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
      if (!(key0 === "version" || key0 === "cross_family" || key0 === "roles" || key0 === "review" || key0 === "oracle" || key0 === "rules")) {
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
    if (data.cross_family !== void 0) {
      let data1 = data.cross_family;
      if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
        for (const key1 in data1) {
          if (!(key1 === "reviewer" || key1 === "oracle")) {
            const err2 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err2];
            } else {
              vErrors.push(err2);
            }
            errors++;
          }
        }
        if (data1.reviewer !== void 0) {
          let data2 = data1.reviewer;
          if (typeof data2 !== "string") {
            const err3 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err3];
            } else {
              vErrors.push(err3);
            }
            errors++;
          }
          if (!(data2 === "prefer_cross" || data2 === "require_cross" || data2 === "any")) {
            const err4 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/enum", keyword: "enum", params: { allowedValues: schema15.properties.cross_family.properties.reviewer.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err4];
            } else {
              vErrors.push(err4);
            }
            errors++;
          }
        }
        if (data1.oracle !== void 0) {
          let data3 = data1.oracle;
          if (typeof data3 !== "string") {
            const err5 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err5];
            } else {
              vErrors.push(err5);
            }
            errors++;
          }
          if (!(data3 === "prefer_cross" || data3 === "require_cross" || data3 === "any")) {
            const err6 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/enum", keyword: "enum", params: { allowedValues: schema15.properties.cross_family.properties.oracle.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err6];
            } else {
              vErrors.push(err6);
            }
            errors++;
          }
        }
      } else {
        const err7 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err7];
        } else {
          vErrors.push(err7);
        }
        errors++;
      }
    }
    if (data.roles !== void 0) {
      let data4 = data.roles;
      if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
        for (const key2 in data4) {
          if (!(key2 === "oracle" || key2 === "reviewer")) {
            const err8 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err8];
            } else {
              vErrors.push(err8);
            }
            errors++;
          }
        }
        if (data4.oracle !== void 0) {
          let data5 = data4.oracle;
          if (Array.isArray(data5)) {
            const len0 = data5.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data6 = data5[i0];
              if (data6 && typeof data6 == "object" && !Array.isArray(data6)) {
                if (data6.agent === void 0) {
                  const err9 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err9];
                  } else {
                    vErrors.push(err9);
                  }
                  errors++;
                }
                if (data6.model === void 0) {
                  const err10 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err10];
                  } else {
                    vErrors.push(err10);
                  }
                  errors++;
                }
                for (const key3 in data6) {
                  if (!(key3 === "agent" || key3 === "model" || key3 === "effort" || key3 === "enabled")) {
                    const err11 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key3 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err11];
                    } else {
                      vErrors.push(err11);
                    }
                    errors++;
                  }
                }
                if (data6.agent !== void 0) {
                  let data7 = data6.agent;
                  if (typeof data7 === "string") {
                    if (func2(data7) < 1) {
                      const err12 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err12];
                      } else {
                        vErrors.push(err12);
                      }
                      errors++;
                    }
                  } else {
                    const err13 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err13];
                    } else {
                      vErrors.push(err13);
                    }
                    errors++;
                  }
                }
                if (data6.model !== void 0) {
                  let data8 = data6.model;
                  if (typeof data8 === "string") {
                    if (func2(data8) < 1) {
                      const err14 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err14];
                      } else {
                        vErrors.push(err14);
                      }
                      errors++;
                    }
                  } else {
                    const err15 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err15];
                    } else {
                      vErrors.push(err15);
                    }
                    errors++;
                  }
                }
                if (data6.effort !== void 0) {
                  let data9 = data6.effort;
                  if (typeof data9 !== "string") {
                    const err16 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err16];
                    } else {
                      vErrors.push(err16);
                    }
                    errors++;
                  }
                  if (!(data9 === "low" || data9 === "medium" || data9 === "high" || data9 === "xhigh")) {
                    const err17 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema16.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err17];
                    } else {
                      vErrors.push(err17);
                    }
                    errors++;
                  }
                }
                if (data6.enabled !== void 0) {
                  if (typeof data6.enabled !== "boolean") {
                    const err18 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/enabled", schemaPath: "#/definitions/OverlayRoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err18];
                    } else {
                      vErrors.push(err18);
                    }
                    errors++;
                  }
                }
              } else {
                const err19 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/OverlayRoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err19];
                } else {
                  vErrors.push(err19);
                }
                errors++;
              }
            }
          } else {
            const err20 = { instancePath: instancePath + "/roles/oracle", schemaPath: "#/properties/roles/properties/oracle/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err20];
            } else {
              vErrors.push(err20);
            }
            errors++;
          }
        }
        if (data4.reviewer !== void 0) {
          let data11 = data4.reviewer;
          if (Array.isArray(data11)) {
            const len1 = data11.length;
            for (let i1 = 0; i1 < len1; i1++) {
              let data12 = data11[i1];
              if (data12 && typeof data12 == "object" && !Array.isArray(data12)) {
                if (data12.agent === void 0) {
                  const err21 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err21];
                  } else {
                    vErrors.push(err21);
                  }
                  errors++;
                }
                if (data12.model === void 0) {
                  const err22 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err22];
                  } else {
                    vErrors.push(err22);
                  }
                  errors++;
                }
                for (const key4 in data12) {
                  if (!(key4 === "agent" || key4 === "model" || key4 === "effort" || key4 === "enabled")) {
                    const err23 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key4 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err23];
                    } else {
                      vErrors.push(err23);
                    }
                    errors++;
                  }
                }
                if (data12.agent !== void 0) {
                  let data13 = data12.agent;
                  if (typeof data13 === "string") {
                    if (func2(data13) < 1) {
                      const err24 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err24];
                      } else {
                        vErrors.push(err24);
                      }
                      errors++;
                    }
                  } else {
                    const err25 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/OverlayRoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err25];
                    } else {
                      vErrors.push(err25);
                    }
                    errors++;
                  }
                }
                if (data12.model !== void 0) {
                  let data14 = data12.model;
                  if (typeof data14 === "string") {
                    if (func2(data14) < 1) {
                      const err26 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err26];
                      } else {
                        vErrors.push(err26);
                      }
                      errors++;
                    }
                  } else {
                    const err27 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/OverlayRoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err27];
                    } else {
                      vErrors.push(err27);
                    }
                    errors++;
                  }
                }
                if (data12.effort !== void 0) {
                  let data15 = data12.effort;
                  if (typeof data15 !== "string") {
                    const err28 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err28];
                    } else {
                      vErrors.push(err28);
                    }
                    errors++;
                  }
                  if (!(data15 === "low" || data15 === "medium" || data15 === "high" || data15 === "xhigh")) {
                    const err29 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/OverlayRoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema16.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err29];
                    } else {
                      vErrors.push(err29);
                    }
                    errors++;
                  }
                }
                if (data12.enabled !== void 0) {
                  if (typeof data12.enabled !== "boolean") {
                    const err30 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/enabled", schemaPath: "#/definitions/OverlayRoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err30];
                    } else {
                      vErrors.push(err30);
                    }
                    errors++;
                  }
                }
              } else {
                const err31 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/OverlayRoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err31];
                } else {
                  vErrors.push(err31);
                }
                errors++;
              }
            }
          } else {
            const err32 = { instancePath: instancePath + "/roles/reviewer", schemaPath: "#/properties/roles/properties/reviewer/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err32];
            } else {
              vErrors.push(err32);
            }
            errors++;
          }
        }
      } else {
        const err33 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err33];
        } else {
          vErrors.push(err33);
        }
        errors++;
      }
    }
    if (data.review !== void 0) {
      let data17 = data.review;
      if (data17 && typeof data17 == "object" && !Array.isArray(data17)) {
        for (const key5 in data17) {
          if (!(key5 === "arbitrate_after" || key5 === "max_rounds" || key5 === "rotate_after_rounds" || key5 === "rotate_after_tokens" || key5 === "timeout_minutes")) {
            const err34 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err34];
            } else {
              vErrors.push(err34);
            }
            errors++;
          }
        }
        if (data17.arbitrate_after !== void 0) {
          let data18 = data17.arbitrate_after;
          if (!(typeof data18 == "number" && (!(data18 % 1) && !isNaN(data18)) && isFinite(data18))) {
            const err35 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err35];
            } else {
              vErrors.push(err35);
            }
            errors++;
          }
          if (typeof data18 == "number" && isFinite(data18)) {
            if (data18 < 1 || isNaN(data18)) {
              const err36 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err36];
              } else {
                vErrors.push(err36);
              }
              errors++;
            }
          }
        }
        if (data17.max_rounds !== void 0) {
          let data19 = data17.max_rounds;
          if (!(typeof data19 == "number" && (!(data19 % 1) && !isNaN(data19)) && isFinite(data19))) {
            const err37 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err37];
            } else {
              vErrors.push(err37);
            }
            errors++;
          }
          if (typeof data19 == "number" && isFinite(data19)) {
            if (data19 < 1 || isNaN(data19)) {
              const err38 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err38];
              } else {
                vErrors.push(err38);
              }
              errors++;
            }
          }
        }
        if (data17.rotate_after_rounds !== void 0) {
          let data20 = data17.rotate_after_rounds;
          if (!(typeof data20 == "number" && (!(data20 % 1) && !isNaN(data20)) && isFinite(data20))) {
            const err39 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err39];
            } else {
              vErrors.push(err39);
            }
            errors++;
          }
          if (typeof data20 == "number" && isFinite(data20)) {
            if (data20 < 1 || isNaN(data20)) {
              const err40 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err40];
              } else {
                vErrors.push(err40);
              }
              errors++;
            }
          }
        }
        if (data17.rotate_after_tokens !== void 0) {
          let data21 = data17.rotate_after_tokens;
          if (!(typeof data21 == "number" && (!(data21 % 1) && !isNaN(data21)) && isFinite(data21))) {
            const err41 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err41];
            } else {
              vErrors.push(err41);
            }
            errors++;
          }
          if (typeof data21 == "number" && isFinite(data21)) {
            if (data21 < 1 || isNaN(data21)) {
              const err42 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err42];
              } else {
                vErrors.push(err42);
              }
              errors++;
            }
          }
        }
        if (data17.timeout_minutes !== void 0) {
          let data22 = data17.timeout_minutes;
          if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
            const err43 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err43];
            } else {
              vErrors.push(err43);
            }
            errors++;
          }
          if (typeof data22 == "number" && isFinite(data22)) {
            if (data22 < 1 || isNaN(data22)) {
              const err44 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err44];
              } else {
                vErrors.push(err44);
              }
              errors++;
            }
          }
        }
      } else {
        const err45 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err45];
        } else {
          vErrors.push(err45);
        }
        errors++;
      }
    }
    if (data.oracle !== void 0) {
      let data23 = data.oracle;
      if (data23 && typeof data23 == "object" && !Array.isArray(data23)) {
        for (const key6 in data23) {
          if (!(key6 === "plan_max_rounds")) {
            const err46 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key6 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err46];
            } else {
              vErrors.push(err46);
            }
            errors++;
          }
        }
        if (data23.plan_max_rounds !== void 0) {
          let data24 = data23.plan_max_rounds;
          if (!(typeof data24 == "number" && (!(data24 % 1) && !isNaN(data24)) && isFinite(data24))) {
            const err47 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err47];
            } else {
              vErrors.push(err47);
            }
            errors++;
          }
          if (typeof data24 == "number" && isFinite(data24)) {
            if (data24 < 1 || isNaN(data24)) {
              const err48 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err48];
              } else {
                vErrors.push(err48);
              }
              errors++;
            }
          }
        }
      } else {
        const err49 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err49];
        } else {
          vErrors.push(err49);
        }
        errors++;
      }
    }
    if (data.rules !== void 0) {
      let data25 = data.rules;
      if (Array.isArray(data25)) {
        if (data25.length < 1) {
          const err50 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
          if (vErrors === null) {
            vErrors = [err50];
          } else {
            vErrors.push(err50);
          }
          errors++;
        }
        const len2 = data25.length;
        for (let i2 = 0; i2 < len2; i2++) {
          if (!validate13(data25[i2], { instancePath: instancePath + "/rules/" + i2, parentData: data25, parentDataProperty: i2, rootData })) {
            vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err51 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err51];
        } else {
          vErrors.push(err51);
        }
        errors++;
      }
    }
  } else {
    const err52 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err52];
    } else {
      vErrors.push(err52);
    }
    errors++;
  }
  validate12.errors = vErrors;
  return errors === 0;
}
var validateOwlGatePolicy = validate19;
var schema24 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/policy.schema.json", "title": "OwlGatePolicy", "type": "object", "additionalProperties": false, "required": ["version", "roles", "rules"], "properties": { "version": { "const": 1 }, "cross_family": { "type": "object", "additionalProperties": false, "properties": { "reviewer": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "oracle": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] } } }, "roles": { "type": "object", "additionalProperties": false, "required": ["oracle", "reviewer"], "properties": { "oracle": { "type": "array", "items": { "$ref": "#/definitions/RoleCandidate" } }, "reviewer": { "type": "array", "items": { "$ref": "#/definitions/RoleCandidate" } } } }, "review": { "type": "object", "additionalProperties": false, "properties": { "arbitrate_after": { "type": "integer", "minimum": 1 }, "max_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_tokens": { "type": "integer", "minimum": 1 }, "timeout_minutes": { "type": "integer", "minimum": 1 } } }, "oracle": { "type": "object", "additionalProperties": false, "properties": { "plan_max_rounds": { "type": "integer", "minimum": 1 } } }, "rules": { "type": "array", "minItems": 1, "items": { "$ref": "#/definitions/PolicyRule" } } }, "definitions": { "RoleCandidate": { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } }, "RuleCondition": { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } }, "RuleAction": { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } }, "ConditionalPolicyRule": { "type": "object", "additionalProperties": false, "required": ["when", "then"], "properties": { "when": { "$ref": "#/definitions/RuleCondition" }, "then": { "$ref": "#/definitions/RuleAction" } } }, "DefaultPolicyRule": { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/RuleAction" } } }, "PolicyRule": { "oneOf": [{ "$ref": "#/definitions/ConditionalPolicyRule" }, { "$ref": "#/definitions/DefaultPolicyRule" }] } } };
var schema25 = { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } };
var schema29 = { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } };
var schema30 = { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } };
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
            if (!pattern0.test(data4)) {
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
            const err14 = { instancePath: instancePath + "/when/risk", schemaPath: "#/definitions/RuleCondition/properties/risk/enum", keyword: "enum", params: { allowedValues: schema29.properties.risk.enum }, message: "must be equal to one of the allowed values" };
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
            const err16 = { instancePath: instancePath + "/when/event", schemaPath: "#/definitions/RuleCondition/properties/event/enum", keyword: "enum", params: { allowedValues: schema29.properties.event.enum }, message: "must be equal to one of the allowed values" };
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
            const err21 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/RuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema30.properties.action.enum }, message: "must be equal to one of the allowed values" };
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
            const err23 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/RuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema30.properties.effort.enum }, message: "must be equal to one of the allowed values" };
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
var schema31 = { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/RuleAction" } } };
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
        const err3 = { instancePath: instancePath + "/default", schemaPath: "#/properties/default/enum", keyword: "enum", params: { allowedValues: schema31.properties.default.enum }, message: "must be equal to one of the allowed values" };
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
            const err7 = { instancePath: instancePath + "/then/action", schemaPath: "#/definitions/RuleAction/properties/action/enum", keyword: "enum", params: { allowedValues: schema30.properties.action.enum }, message: "must be equal to one of the allowed values" };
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
            const err9 = { instancePath: instancePath + "/then/effort", schemaPath: "#/definitions/RuleAction/properties/effort/enum", keyword: "enum", params: { allowedValues: schema30.properties.effort.enum }, message: "must be equal to one of the allowed values" };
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
      if (!(key0 === "version" || key0 === "cross_family" || key0 === "roles" || key0 === "review" || key0 === "oracle" || key0 === "rules")) {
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
    if (data.cross_family !== void 0) {
      let data1 = data.cross_family;
      if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
        for (const key1 in data1) {
          if (!(key1 === "reviewer" || key1 === "oracle")) {
            const err5 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err5];
            } else {
              vErrors.push(err5);
            }
            errors++;
          }
        }
        if (data1.reviewer !== void 0) {
          let data2 = data1.reviewer;
          if (typeof data2 !== "string") {
            const err6 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err6];
            } else {
              vErrors.push(err6);
            }
            errors++;
          }
          if (!(data2 === "prefer_cross" || data2 === "require_cross" || data2 === "any")) {
            const err7 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/enum", keyword: "enum", params: { allowedValues: schema24.properties.cross_family.properties.reviewer.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err7];
            } else {
              vErrors.push(err7);
            }
            errors++;
          }
        }
        if (data1.oracle !== void 0) {
          let data3 = data1.oracle;
          if (typeof data3 !== "string") {
            const err8 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err8];
            } else {
              vErrors.push(err8);
            }
            errors++;
          }
          if (!(data3 === "prefer_cross" || data3 === "require_cross" || data3 === "any")) {
            const err9 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/enum", keyword: "enum", params: { allowedValues: schema24.properties.cross_family.properties.oracle.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err9];
            } else {
              vErrors.push(err9);
            }
            errors++;
          }
        }
      } else {
        const err10 = { instancePath: instancePath + "/cross_family", schemaPath: "#/properties/cross_family/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err10];
        } else {
          vErrors.push(err10);
        }
        errors++;
      }
    }
    if (data.roles !== void 0) {
      let data4 = data.roles;
      if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
        if (data4.oracle === void 0) {
          const err11 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/required", keyword: "required", params: { missingProperty: "oracle" }, message: "must have required property 'oracle'" };
          if (vErrors === null) {
            vErrors = [err11];
          } else {
            vErrors.push(err11);
          }
          errors++;
        }
        if (data4.reviewer === void 0) {
          const err12 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/required", keyword: "required", params: { missingProperty: "reviewer" }, message: "must have required property 'reviewer'" };
          if (vErrors === null) {
            vErrors = [err12];
          } else {
            vErrors.push(err12);
          }
          errors++;
        }
        for (const key2 in data4) {
          if (!(key2 === "oracle" || key2 === "reviewer")) {
            const err13 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err13];
            } else {
              vErrors.push(err13);
            }
            errors++;
          }
        }
        if (data4.oracle !== void 0) {
          let data5 = data4.oracle;
          if (Array.isArray(data5)) {
            const len0 = data5.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data6 = data5[i0];
              if (data6 && typeof data6 == "object" && !Array.isArray(data6)) {
                if (data6.agent === void 0) {
                  const err14 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err14];
                  } else {
                    vErrors.push(err14);
                  }
                  errors++;
                }
                if (data6.model === void 0) {
                  const err15 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err15];
                  } else {
                    vErrors.push(err15);
                  }
                  errors++;
                }
                for (const key3 in data6) {
                  if (!(key3 === "agent" || key3 === "model" || key3 === "effort" || key3 === "enabled")) {
                    const err16 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key3 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err16];
                    } else {
                      vErrors.push(err16);
                    }
                    errors++;
                  }
                }
                if (data6.agent !== void 0) {
                  let data7 = data6.agent;
                  if (typeof data7 === "string") {
                    if (func2(data7) < 1) {
                      const err17 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err17];
                      } else {
                        vErrors.push(err17);
                      }
                      errors++;
                    }
                  } else {
                    const err18 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err18];
                    } else {
                      vErrors.push(err18);
                    }
                    errors++;
                  }
                }
                if (data6.model !== void 0) {
                  let data8 = data6.model;
                  if (typeof data8 === "string") {
                    if (func2(data8) < 1) {
                      const err19 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err19];
                      } else {
                        vErrors.push(err19);
                      }
                      errors++;
                    }
                  } else {
                    const err20 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err20];
                    } else {
                      vErrors.push(err20);
                    }
                    errors++;
                  }
                }
                if (data6.effort !== void 0) {
                  let data9 = data6.effort;
                  if (typeof data9 !== "string") {
                    const err21 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err21];
                    } else {
                      vErrors.push(err21);
                    }
                    errors++;
                  }
                  if (!(data9 === "low" || data9 === "medium" || data9 === "high" || data9 === "xhigh")) {
                    const err22 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema25.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err22];
                    } else {
                      vErrors.push(err22);
                    }
                    errors++;
                  }
                }
                if (data6.enabled !== void 0) {
                  if (typeof data6.enabled !== "boolean") {
                    const err23 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/enabled", schemaPath: "#/definitions/RoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err23];
                    } else {
                      vErrors.push(err23);
                    }
                    errors++;
                  }
                }
              } else {
                const err24 = { instancePath: instancePath + "/roles/oracle/" + i0, schemaPath: "#/definitions/RoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err24];
                } else {
                  vErrors.push(err24);
                }
                errors++;
              }
            }
          } else {
            const err25 = { instancePath: instancePath + "/roles/oracle", schemaPath: "#/properties/roles/properties/oracle/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err25];
            } else {
              vErrors.push(err25);
            }
            errors++;
          }
        }
        if (data4.reviewer !== void 0) {
          let data11 = data4.reviewer;
          if (Array.isArray(data11)) {
            const len1 = data11.length;
            for (let i1 = 0; i1 < len1; i1++) {
              let data12 = data11[i1];
              if (data12 && typeof data12 == "object" && !Array.isArray(data12)) {
                if (data12.agent === void 0) {
                  const err26 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "agent" }, message: "must have required property 'agent'" };
                  if (vErrors === null) {
                    vErrors = [err26];
                  } else {
                    vErrors.push(err26);
                  }
                  errors++;
                }
                if (data12.model === void 0) {
                  const err27 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/required", keyword: "required", params: { missingProperty: "model" }, message: "must have required property 'model'" };
                  if (vErrors === null) {
                    vErrors = [err27];
                  } else {
                    vErrors.push(err27);
                  }
                  errors++;
                }
                for (const key4 in data12) {
                  if (!(key4 === "agent" || key4 === "model" || key4 === "effort" || key4 === "enabled")) {
                    const err28 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key4 }, message: "must NOT have additional properties" };
                    if (vErrors === null) {
                      vErrors = [err28];
                    } else {
                      vErrors.push(err28);
                    }
                    errors++;
                  }
                }
                if (data12.agent !== void 0) {
                  let data13 = data12.agent;
                  if (typeof data13 === "string") {
                    if (func2(data13) < 1) {
                      const err29 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err29];
                      } else {
                        vErrors.push(err29);
                      }
                      errors++;
                    }
                  } else {
                    const err30 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/agent", schemaPath: "#/definitions/RoleCandidate/properties/agent/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err30];
                    } else {
                      vErrors.push(err30);
                    }
                    errors++;
                  }
                }
                if (data12.model !== void 0) {
                  let data14 = data12.model;
                  if (typeof data14 === "string") {
                    if (func2(data14) < 1) {
                      const err31 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                      if (vErrors === null) {
                        vErrors = [err31];
                      } else {
                        vErrors.push(err31);
                      }
                      errors++;
                    }
                  } else {
                    const err32 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/model", schemaPath: "#/definitions/RoleCandidate/properties/model/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err32];
                    } else {
                      vErrors.push(err32);
                    }
                    errors++;
                  }
                }
                if (data12.effort !== void 0) {
                  let data15 = data12.effort;
                  if (typeof data15 !== "string") {
                    const err33 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                    if (vErrors === null) {
                      vErrors = [err33];
                    } else {
                      vErrors.push(err33);
                    }
                    errors++;
                  }
                  if (!(data15 === "low" || data15 === "medium" || data15 === "high" || data15 === "xhigh")) {
                    const err34 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema25.properties.effort.enum }, message: "must be equal to one of the allowed values" };
                    if (vErrors === null) {
                      vErrors = [err34];
                    } else {
                      vErrors.push(err34);
                    }
                    errors++;
                  }
                }
                if (data12.enabled !== void 0) {
                  if (typeof data12.enabled !== "boolean") {
                    const err35 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/enabled", schemaPath: "#/definitions/RoleCandidate/properties/enabled/type", keyword: "type", params: { type: "boolean" }, message: "must be boolean" };
                    if (vErrors === null) {
                      vErrors = [err35];
                    } else {
                      vErrors.push(err35);
                    }
                    errors++;
                  }
                }
              } else {
                const err36 = { instancePath: instancePath + "/roles/reviewer/" + i1, schemaPath: "#/definitions/RoleCandidate/type", keyword: "type", params: { type: "object" }, message: "must be object" };
                if (vErrors === null) {
                  vErrors = [err36];
                } else {
                  vErrors.push(err36);
                }
                errors++;
              }
            }
          } else {
            const err37 = { instancePath: instancePath + "/roles/reviewer", schemaPath: "#/properties/roles/properties/reviewer/type", keyword: "type", params: { type: "array" }, message: "must be array" };
            if (vErrors === null) {
              vErrors = [err37];
            } else {
              vErrors.push(err37);
            }
            errors++;
          }
        }
      } else {
        const err38 = { instancePath: instancePath + "/roles", schemaPath: "#/properties/roles/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err38];
        } else {
          vErrors.push(err38);
        }
        errors++;
      }
    }
    if (data.review !== void 0) {
      let data17 = data.review;
      if (data17 && typeof data17 == "object" && !Array.isArray(data17)) {
        for (const key5 in data17) {
          if (!(key5 === "arbitrate_after" || key5 === "max_rounds" || key5 === "rotate_after_rounds" || key5 === "rotate_after_tokens" || key5 === "timeout_minutes")) {
            const err39 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err39];
            } else {
              vErrors.push(err39);
            }
            errors++;
          }
        }
        if (data17.arbitrate_after !== void 0) {
          let data18 = data17.arbitrate_after;
          if (!(typeof data18 == "number" && (!(data18 % 1) && !isNaN(data18)) && isFinite(data18))) {
            const err40 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          }
          if (typeof data18 == "number" && isFinite(data18)) {
            if (data18 < 1 || isNaN(data18)) {
              const err41 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err41];
              } else {
                vErrors.push(err41);
              }
              errors++;
            }
          }
        }
        if (data17.max_rounds !== void 0) {
          let data19 = data17.max_rounds;
          if (!(typeof data19 == "number" && (!(data19 % 1) && !isNaN(data19)) && isFinite(data19))) {
            const err42 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err42];
            } else {
              vErrors.push(err42);
            }
            errors++;
          }
          if (typeof data19 == "number" && isFinite(data19)) {
            if (data19 < 1 || isNaN(data19)) {
              const err43 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err43];
              } else {
                vErrors.push(err43);
              }
              errors++;
            }
          }
        }
        if (data17.rotate_after_rounds !== void 0) {
          let data20 = data17.rotate_after_rounds;
          if (!(typeof data20 == "number" && (!(data20 % 1) && !isNaN(data20)) && isFinite(data20))) {
            const err44 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err44];
            } else {
              vErrors.push(err44);
            }
            errors++;
          }
          if (typeof data20 == "number" && isFinite(data20)) {
            if (data20 < 1 || isNaN(data20)) {
              const err45 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err45];
              } else {
                vErrors.push(err45);
              }
              errors++;
            }
          }
        }
        if (data17.rotate_after_tokens !== void 0) {
          let data21 = data17.rotate_after_tokens;
          if (!(typeof data21 == "number" && (!(data21 % 1) && !isNaN(data21)) && isFinite(data21))) {
            const err46 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err46];
            } else {
              vErrors.push(err46);
            }
            errors++;
          }
          if (typeof data21 == "number" && isFinite(data21)) {
            if (data21 < 1 || isNaN(data21)) {
              const err47 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err47];
              } else {
                vErrors.push(err47);
              }
              errors++;
            }
          }
        }
        if (data17.timeout_minutes !== void 0) {
          let data22 = data17.timeout_minutes;
          if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
            const err48 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err48];
            } else {
              vErrors.push(err48);
            }
            errors++;
          }
          if (typeof data22 == "number" && isFinite(data22)) {
            if (data22 < 1 || isNaN(data22)) {
              const err49 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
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
        const err50 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err50];
        } else {
          vErrors.push(err50);
        }
        errors++;
      }
    }
    if (data.oracle !== void 0) {
      let data23 = data.oracle;
      if (data23 && typeof data23 == "object" && !Array.isArray(data23)) {
        for (const key6 in data23) {
          if (!(key6 === "plan_max_rounds")) {
            const err51 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key6 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err51];
            } else {
              vErrors.push(err51);
            }
            errors++;
          }
        }
        if (data23.plan_max_rounds !== void 0) {
          let data24 = data23.plan_max_rounds;
          if (!(typeof data24 == "number" && (!(data24 % 1) && !isNaN(data24)) && isFinite(data24))) {
            const err52 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err52];
            } else {
              vErrors.push(err52);
            }
            errors++;
          }
          if (typeof data24 == "number" && isFinite(data24)) {
            if (data24 < 1 || isNaN(data24)) {
              const err53 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err53];
              } else {
                vErrors.push(err53);
              }
              errors++;
            }
          }
        }
      } else {
        const err54 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err54];
        } else {
          vErrors.push(err54);
        }
        errors++;
      }
    }
    if (data.rules !== void 0) {
      let data25 = data.rules;
      if (Array.isArray(data25)) {
        if (data25.length < 1) {
          const err55 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
          if (vErrors === null) {
            vErrors = [err55];
          } else {
            vErrors.push(err55);
          }
          errors++;
        }
        const len2 = data25.length;
        for (let i2 = 0; i2 < len2; i2++) {
          if (!validate20(data25[i2], { instancePath: instancePath + "/rules/" + i2, parentData: data25, parentDataProperty: i2, rootData })) {
            vErrors = vErrors === null ? validate20.errors : vErrors.concat(validate20.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err56 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err56];
        } else {
          vErrors.push(err56);
        }
        errors++;
      }
    }
  } else {
    const err57 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err57];
    } else {
      vErrors.push(err57);
    }
    errors++;
  }
  validate19.errors = vErrors;
  return errors === 0;
}
var pattern2 = new RegExp("^[0-9a-fA-F]{7,40}$", "u");

// src/contracts/index.ts
function runValidator(validator, input) {
  if (validator(input)) {
    return { ok: true, value: input };
  }
  const rawErrors = validator.errors ?? [];
  return {
    ok: false,
    issues: rawErrors.map((err) => {
      const extraProp = typeof err.params["additionalProperty"] === "string" ? ` (additionalProperty: "${err.params["additionalProperty"]}")` : typeof err.params["missingProperty"] === "string" ? ` (missingProperty: "${err.params["missingProperty"]}")` : "";
      return {
        path: err.instancePath || "/",
        keyword: err.keyword,
        message: `${err.message ?? "validation failed"}${extraProp}`
      };
    })
  };
}
function validateCliOutput2(input) {
  return runValidator(validateCliOutput, input);
}
function validateOwlGatePolicyOverlay2(input) {
  return runValidator(validateOwlGatePolicyOverlay, input);
}
function validateOwlGatePolicy2(input) {
  return runValidator(validateOwlGatePolicy, input);
}

// src/kernel/index.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/kernel/assert-never.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
function assertNever(value, context = "unexpected value") {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}

// src/kernel/hook-match.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
function scanShell(input, mode) {
  const out = [], keepQuote = mode === "segments";
  let cur = "", inSingle = false, inDouble = false, escaped = false;
  const flush = () => {
    if (keepQuote || cur.length > 0) {
      out.push(cur);
      cur = "";
    }
  };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaped) {
      cur += ch;
      escaped = false;
    } else if (ch === "\\" && !inSingle) {
      escaped = true;
      if (keepQuote) cur += ch;
    } else if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      if (keepQuote) cur += ch;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      if (keepQuote) cur += ch;
    } else if (!inSingle && !inDouble) {
      if (keepQuote && (ch === ";" || ch === "\n" || ch === "|" || ch === "&" && input[i + 1] === "&")) {
        flush();
        if (ch === "|" && input[i + 1] === "|" || ch === "&") i += 1;
      } else if (!keepQuote && /\s/.test(ch)) flush();
      else cur += ch;
    } else cur += ch;
  }
  if (keepQuote ? cur.trim().length > 0 : cur.length > 0) out.push(cur);
  return out;
}
var basenameOf = (token) => {
  const n = token.replace(/\\/g, "/");
  return n.slice(n.lastIndexOf("/") + 1).toLowerCase();
};
var GIT_VALUE_FLAGS = /* @__PURE__ */ new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
var ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
function matchSegment(segment) {
  const trimmed = segment.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const tokens = scanShell(trimmed, "tokens");
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (ENV_ASSIGN_RE.test(tok)) i += 1;
    else if (/^(?:env|command|exec)$/.test(basenameOf(tok))) {
      i += 1;
      while (i < tokens.length && (tokens[i].startsWith("-") || ENV_ASSIGN_RE.test(tokens[i]))) i += 1;
    } else break;
  }
  const cmdToken = tokens[i++];
  if (!cmdToken) return null;
  const cmd = basenameOf(cmdToken);
  if (cmd === "git" || cmd === "git.exe") {
    while (i < tokens.length) {
      const tok = tokens[i];
      if (tok === "--") {
        i += 1;
        break;
      }
      if (GIT_VALUE_FLAGS.has(tok)) i += 2;
      else if (tok.startsWith("-")) i += 1;
      else break;
    }
    return tokens[i]?.toLowerCase() === "push" ? { event: "push", matched: "git push" } : null;
  }
  if (cmd === "gh" || cmd === "gh.exe") {
    while (i < tokens.length && tokens[i].startsWith("-")) i += 1;
    if (tokens[i++]?.toLowerCase() !== "pr") return null;
    while (i < tokens.length && tokens[i].startsWith("-")) i += 1;
    const sub = tokens[i]?.toLowerCase();
    return sub === "create" ? { event: "pr_create", matched: "gh pr create" } : sub === "merge" ? { event: "pr_merge", matched: "gh pr merge" } : null;
  }
  return null;
}
function matchGatedShellCommand(command) {
  if (!command.trim()) return null;
  for (const seg of scanShell(command, "segments")) {
    const hit = matchSegment(seg);
    if (hit) return hit;
  }
  return null;
}

// src/kernel/model-family.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var SUPPORTED_GATE_AGENTS = ["claude", "codex", "antigravity", "opencode"];
var SUPPORTED_GATE_AGENT_SET = new Set(SUPPORTED_GATE_AGENTS);
var isSupportedGateAgent = (agent) => SUPPORTED_GATE_AGENT_SET.has(agent);
var FAMILY_PREFIXES = [
  ["claude-fable-", "claude"],
  ["claude-", "claude"],
  ["anthropic", "claude"],
  ["opus", "claude"],
  ["sonnet", "claude"],
  ["haiku", "claude"],
  ["fable", "claude"],
  ["gpt-", "openai"],
  ["o1-", "openai"],
  ["o3-", "openai"],
  ["o4-", "openai"],
  ["codex", "openai"],
  ["openai", "openai"],
  ["gemini-", "gemini"],
  ["google", "gemini"],
  ["deepseek-", "deepseek"]
].sort((a, b) => b[0].length - a[0].length);
var OPAQUE_ROUTER_SEGMENTS = /* @__PURE__ */ new Set(["group", "auto", "default", "best", "router", "fallback", "free", "nitro", "floor"]);
function inferModelFamily(modelId) {
  const withoutVariant = (modelId.trim().toLowerCase().split("#")[0] ?? "").trim();
  if (!withoutVariant) return "unknown";
  const segments = withoutVariant.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((s) => OPAQUE_ROUTER_SEGMENTS.has(s))) return "unknown";
  const leaf = segments[segments.length - 1];
  const subTokens = leaf.split(".").filter(Boolean);
  for (let j = subTokens.length - 1; j >= 0; j -= 1) {
    for (const [prefix, family] of FAMILY_PREFIXES) if (subTokens[j].startsWith(prefix)) return family;
  }
  for (const [prefix, family] of FAMILY_PREFIXES) if (leaf.startsWith(prefix)) return family;
  if (segments.length > 1) return "unknown";
  const firstToken = leaf.split(/[-:_]/)[0];
  return firstToken && !OPAQUE_ROUTER_SEGMENTS.has(firstToken) ? firstToken : "unknown";
}
var isProvenCrossFamily = (authorFamily, reviewerFamily) => Boolean(authorFamily && authorFamily !== "unknown" && reviewerFamily && reviewerFamily !== "unknown" && reviewerFamily !== authorFamily);

// src/kernel/oracle-roles.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/kernel/policy.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var DEFAULT_CROSS_FAMILY_CONFIG = { reviewer: "prefer_cross", oracle: "prefer_cross" };
var DEFAULT_REVIEW_CONFIG = {
  arbitrate_after: 3,
  max_rounds: 6,
  rotate_after_rounds: 3,
  rotate_after_tokens: 4e5,
  timeout_minutes: 30
};
var resolveCrossFamilyConfig = (policy) => ({
  reviewer: policy.cross_family?.reviewer ?? DEFAULT_CROSS_FAMILY_CONFIG.reviewer,
  oracle: policy.cross_family?.oracle ?? DEFAULT_CROSS_FAMILY_CONFIG.oracle
});
var resolveReviewConfig = (policy) => {
  const r = policy.review;
  return {
    arbitrate_after: r?.arbitrate_after ?? DEFAULT_REVIEW_CONFIG.arbitrate_after,
    max_rounds: r?.max_rounds ?? DEFAULT_REVIEW_CONFIG.max_rounds,
    rotate_after_rounds: r?.rotate_after_rounds ?? DEFAULT_REVIEW_CONFIG.rotate_after_rounds,
    rotate_after_tokens: r?.rotate_after_tokens ?? DEFAULT_REVIEW_CONFIG.rotate_after_tokens,
    timeout_minutes: r?.timeout_minutes ?? DEFAULT_REVIEW_CONFIG.timeout_minutes
  };
};
function inferAuthorFamily(agent, model) {
  if (model?.trim()) {
    const fam = inferModelFamily(model);
    return fam === "unknown" ? null : fam;
  }
  const norm = agent?.trim().toLowerCase();
  return norm === "claude" ? "claude" : norm === "codex" ? "openai" : null;
}
var LINE_CMP = {
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  "==": (a, b) => a === b
};
function evaluateLinesChanged(expr, totalLines) {
  const m = /^(>=|<=|==|>|<)\s*(\d+)$/.exec(expr.trim());
  return Boolean(m && LINE_CMP[m[1]]?.(totalLines, Number.parseInt(m[2], 10)));
}
var GENERATED_BASENAMES = /* @__PURE__ */ new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "cargo.lock", "go.sum", "gemfile.lock", "poetry.lock", "composer.lock"]);
var GENERATED_SUFFIXES = [".bundle.mjs", ".bundle.cjs", ".bundle.js", ".generated.ts", ".generated.js", ".generated.mjs", ".min.js", ".min.css", ".js.map", ".mjs.map", ".css.map"];
var normalizePath = (p) => p.replace(/^\/+/, "").replace(/\\/g, "/");
function isGeneratedArtifactPath(filePath) {
  const norm = normalizePath(filePath).toLowerCase();
  const base = norm.slice(norm.lastIndexOf("/") + 1);
  return GENERATED_BASENAMES.has(base) || GENERATED_SUFFIXES.some((s) => base.endsWith(s));
}
var totalLinesChanged = (files) => files.reduce((sum, f) => sum + f.added + f.deleted, 0);
function sourceLinesChanged(files) {
  const nonGen = files.filter((f) => !isGeneratedArtifactPath(f.path));
  return totalLinesChanged(nonGen.length > 0 ? nonGen : files);
}
function matchesCondition(cond, input, totalLines, glob) {
  if (cond.risk !== void 0 && input.risk !== cond.risk) return false;
  if (cond.event !== void 0 && input.event !== cond.event) return false;
  if (cond.lines_changed !== void 0 && !evaluateLinesChanged(cond.lines_changed, totalLines)) return false;
  if (cond.paths !== void 0) {
    const matchesFile = (fp) => cond.paths.some((pat) => glob.match(pat, normalizePath(fp)));
    return cond.only === true ? input.changedFiles.length > 0 && input.changedFiles.every((f) => matchesFile(f.path)) : input.changedFiles.some((f) => matchesFile(f.path));
  }
  return true;
}
function describeRule(rule, ruleIndex) {
  if ("default" in rule) return `\u547D\u4E2D\u9ED8\u8BA4\u89C4\u5219 #${ruleIndex}`;
  const parts = [
    rule.when.risk ? `risk=${rule.when.risk}` : "",
    rule.when.event ? `event=${rule.when.event}` : "",
    rule.when.paths ? `paths=${JSON.stringify(rule.when.paths)}${rule.when.only ? "(only)" : ""}` : "",
    rule.when.lines_changed ? `lines_changed ${rule.when.lines_changed}` : ""
  ].filter(Boolean);
  return `\u547D\u4E2D\u89C4\u5219 #${ruleIndex}\uFF08${parts.join(", ")}\uFF09`;
}
var normalizeFamily = (v) => {
  const t = v?.trim().toLowerCase();
  return t && t !== "unknown" ? t : null;
};
function pickModel(candidates, available, excludeFamily, defaultEffort = "high", overrideEffort) {
  const excluded = (Array.isArray(excludeFamily) ? excludeFamily : excludeFamily !== null ? [excludeFamily] : []).map(normalizeFamily).filter((f) => f !== null);
  for (const c of candidates) {
    if (c.enabled === false) continue;
    const found = available.find((a) => a.agent === c.agent && a.model === c.model);
    if (!found) continue;
    const family = found.family?.trim() ? found.family.trim().toLowerCase() : inferModelFamily(c.model);
    if (excluded.some((ex) => !isProvenCrossFamily(ex, family))) continue;
    return {
      agent: c.agent,
      model: c.model,
      effort: overrideEffort ?? c.effort ?? defaultEffort,
      family,
      crossFamily: excluded.length === 0 ? null : isProvenCrossFamily(excluded[0], family)
    };
  }
  return null;
}
function shouldReuseSession(policy, reviewState, selected) {
  if (!reviewState?.reviewerAlive || reviewState.round <= 0) return false;
  if (selected && (reviewState.agent && reviewState.agent !== selected.agent || reviewState.model && reviewState.model !== selected.model)) return false;
  const cfg = resolveReviewConfig(policy);
  return reviewState.round < cfg.rotate_after_rounds && (reviewState.totalTokens === null || reviewState.totalTokens < cfg.rotate_after_tokens);
}
function decide(policy, input, glob) {
  if (input.risk === "L2") {
    const l2Idx = policy.rules.findIndex((r) => "when" in r && r.when.risk === "L2" && r.when.paths === void 0 && r.when.lines_changed === void 0 && (r.when.event === void 0 || r.when.event === input.event) && r.then.action === "human");
    return {
      action: "human",
      ruleIndex: l2Idx,
      reason: l2Idx >= 0 ? describeRule(policy.rules[l2Idx], l2Idx) : "\u786E\u5B9A\u6027\u98CE\u9669\u4E3A L2\uFF0C\u5185\u6838\u5F3A\u5236\u8F6C\u4EBA\u5DE5\u5904\u7406\uFF08\u4E0D\u53D7\u89C4\u5219\u987A\u5E8F\u5F71\u54CD\uFF09"
    };
  }
  const rawLines = totalLinesChanged(input.changedFiles), nonGenLines = sourceLinesChanged(input.changedFiles);
  const matchFirst = (lines) => {
    const idx = policy.rules.findIndex((r) => "default" in r || matchesCondition(r.when, input, lines, glob));
    return idx >= 0 ? { rule: policy.rules[idx], index: idx } : null;
  };
  let eff = matchFirst(rawLines);
  if ((eff?.rule.then.action ?? "review") === "review" && nonGenLines !== rawLines) {
    const srcMatch = matchFirst(nonGenLines);
    if (srcMatch === null || srcMatch.rule.then.action === "review") eff = srcMatch;
  }
  const matchedRule = eff?.rule ?? null, ruleIndex = eff?.index ?? -1, thenAction = matchedRule?.then ?? { action: "review" };
  const baseReason = matchedRule ? describeRule(matchedRule, ruleIndex) : "\u672A\u547D\u4E2D\u663E\u5F0F\u89C4\u5219\uFF0C\u9ED8\u8BA4\u6267\u884C\u5BA1\u67E5";
  switch (thenAction.action) {
    case "skip":
      return { action: "skip", reason: baseReason, ruleIndex };
    case "human":
      return { action: "human", reason: baseReason, ruleIndex };
    case "review": {
      const reviewerMode = resolveCrossFamilyConfig(policy).reviewer;
      const cands = thenAction.model !== void 0 ? policy.roles.reviewer.filter((c) => c.model === thenAction.model) : policy.roles.reviewer;
      const noModel = (detail) => ({ action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}\uFF1B${detail}` });
      if (thenAction.model !== void 0 && cands.length > 0 && cands.every((c) => c.enabled === false)) {
        return noModel(`\u89C4\u5219\u6307\u5B9A\u6A21\u578B ${thenAction.model} \u5DF2\u7981\u7528\uFF08enabled: false\uFF09`);
      }
      const reviewPick = (pick2, crossFamily, detail) => ({
        action: "review",
        role: "reviewer",
        pick: { ...pick2, crossFamily },
        reuseSession: shouldReuseSession(policy, input.reviewState, pick2),
        ruleIndex,
        reason: `${baseReason}\uFF1B${detail}${thenAction.effort !== void 0 ? `\uFF08\u89C4\u5219 #${ruleIndex} \u8986\u76D6\u6863\u4F4D\u4E3A ${pick2.effort}\uFF09` : `\uFF08\u6CBF\u7528\u5019\u9009\u6A21\u578B\u6863\u4F4D ${pick2.effort}\uFF09`}`
      });
      const pick = (ex) => pickModel(cands, input.available, ex, "high", thenAction.effort);
      const authorFamily = normalizeFamily(input.authorFamily);
      if (authorFamily === null) {
        const p = pick(null);
        return p ? reviewPick(p, null, `\u4F5C\u8005\u5BB6\u65CF\u672A\u77E5\uFF0C\u6309\u5019\u9009\u987A\u5E8F\u9009\u7528 ${p.agent}/${p.model}`) : noModel("\u4F5C\u8005\u5BB6\u65CF\u672A\u77E5\uFF0C\u4E14\u5019\u9009\u8868\u4E2D\u65E0\u53EF\u7528 Reviewer \u6A21\u578B");
      }
      if (reviewerMode === "any") {
        const p = pick(null);
        return p ? reviewPick(p, isProvenCrossFamily(authorFamily, p.family), `cross_family.reviewer=any\uFF0C\u9009\u7528 ${p.agent}/${p.model}`) : noModel("\u5019\u9009\u8868\u4E2D\u65E0\u53EF\u7528 Reviewer \u6A21\u578B");
      }
      const crossPick = pick(authorFamily);
      if (reviewerMode === "require_cross") {
        return crossPick ? reviewPick(crossPick, true, `\u8DE8\u5BB6\u65CF\u9009\u7528 ${crossPick.agent}/${crossPick.model}`) : noModel(`cross_family.reviewer=require_cross\uFF0C\u65E0\u53EF\u7528\u8DE8\u5BB6\u65CF\u6A21\u578B\uFF08\u4F5C\u8005\u5BB6\u65CF\uFF1A${authorFamily}\uFF09`);
      }
      if (crossPick) return reviewPick(crossPick, true, `\u4F18\u5148\u8DE8\u5BB6\u65CF\u9009\u7528 ${crossPick.agent}/${crossPick.model}`);
      const samePick = pick(null);
      return samePick ? reviewPick(samePick, false, `\u65E0\u53EF\u7528\u8DE8\u5BB6\u65CF\u6A21\u578B\uFF0C\u5DF2\u7528\u540C\u5BB6\u65CF ${samePick.model}`) : noModel("\u5019\u9009\u8868\u4E2D\u65E0\u53EF\u7528 Reviewer \u6A21\u578B");
    }
    default:
      return assertNever(thenAction.action, "unknown policy rule action");
  }
}

// src/kernel/review-loop.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var DEFAULT_WORKER_LIVENESS_MARGIN_MS = 5 * 6e4;

// src/kernel/risk.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var TIER_RANK = { L0: 0, L1: 1, L2: 2 };
var FAMILY_STRICTNESS = { any: 0, prefer_cross: 1, require_cross: 2 };
var INF = Number.POSITIVE_INFINITY;
var hasL2HumanGuardRule = (policy) => policy.rules.some((r) => "when" in r && r.when.risk === "L2" && r.then.action === "human" && r.when.event === void 0 && r.when.paths === void 0 && r.when.lines_changed === void 0 && r.when.only === void 0);
function parseLinesInterval(expr) {
  if (expr === void 0) return [0, INF];
  const m = /^(<=|>=|==|<|>)\s*(\d+)$/.exec(expr.trim());
  if (!m) return null;
  const n = Number.parseInt(m[2], 10);
  return m[1] === "<" ? [0, n - 1] : m[1] === "<=" ? [0, n] : m[1] === ">" ? [n + 1, INF] : m[1] === ">=" ? [n, INF] : [n, n];
}
function isLinesConditionSubset(prevExpr, nextExpr) {
  if (prevExpr === nextExpr) return true;
  const prev = parseLinesInterval(prevExpr), next = parseLinesInterval(nextExpr);
  return Boolean(prev && next && (next[0] > next[1] || prev[0] <= next[0] && next[1] <= prev[1]));
}
function matchesSimpleGlobLiteral(pattern, literal) {
  if (/[[\]{}!]/.test(pattern)) return false;
  let re = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    if (pattern.startsWith("**/", i)) {
      re += "(?:.*/)?";
      i += 2;
    } else if (pattern.startsWith("**", i)) {
      re += ".*";
      i += 1;
    } else if (pattern[i] === "*") re += "[^/]*";
    else if (pattern[i] === "?") re += "[^/]";
    else re += pattern[i].replace(/[.+^$|()\\]/g, "\\$&");
  }
  return new RegExp(`${re}$`).test(literal);
}
function isGlobPatternCovered(prevPattern, nextPattern, glob) {
  if (prevPattern === nextPattern) return true;
  if (nextPattern.includes("..") || /[{}()!|\\]/.test(nextPattern)) return false;
  if (prevPattern === "**") return true;
  if (!/[*?[\]]/.test(nextPattern)) return glob ? glob.match(prevPattern, nextPattern) : matchesSimpleGlobLiteral(prevPattern, nextPattern);
  if (prevPattern.endsWith("/**")) {
    const prefix = prevPattern.slice(0, -2);
    if (!/[*?[\]{}()!|\\]/.test(prefix) && nextPattern.startsWith(prefix)) return true;
  }
  if (prevPattern.startsWith("**/*")) {
    const ext = prevPattern.slice(4);
    if (ext.length > 0 && !/[*?[\]{}()!|\\/]/.test(ext) && nextPattern.endsWith(ext)) return true;
  }
  return false;
}
function isConditionCovered(broader, narrower, glob) {
  if ("default" in broader) return true;
  if (!("when" in broader) || !("when" in narrower)) return false;
  const bw = broader.when, nw = narrower.when;
  return (bw.event === void 0 || bw.event === nw.event) && (bw.risk === void 0 || bw.risk === nw.risk) && isLinesConditionSubset(bw.lines_changed, nw.lines_changed) && (!bw.only || Boolean(nw.only)) && (bw.paths === void 0 || nw.paths !== void 0 && nw.paths.every((np) => bw.paths.some((bp) => isGlobPatternCovered(bp, np, glob))));
}
var isNonSkipGuardPreserved = (prevGuard, nextGuard, glob) => prevGuard.then.action !== "skip" && nextGuard.then.action !== "skip" && !(prevGuard.then.action === "human" && nextGuard.then.action !== "human") && isConditionCovered(nextGuard, prevGuard, glob);
var areRuleConditionsDisjoint = (a, b) => "when" in a && "when" in b && (a.when.event !== void 0 && b.when.event !== void 0 && a.when.event !== b.when.event || a.when.risk !== void 0 && b.when.risk !== void 0 && a.when.risk !== b.when.risk);
function hasAddedOrBroadenedSkipRule(previous, next, glob) {
  return next.rules.some((nr, ni) => {
    if (nr.then.action !== "skip") return false;
    const nextBeforeNonSkip = next.rules.slice(0, ni).filter((r) => r.then.action !== "skip");
    return !previous.rules.some((pr, pi) => pr.then.action === "skip" && isConditionCovered(pr, nr, glob) && previous.rules.slice(0, pi).filter((r) => r.then.action !== "skip" && !areRuleConditionsDisjoint(r, nr)).every((pg) => nextBeforeNonSkip.some((ng) => isNonSkipGuardPreserved(pg, ng, glob))));
  });
}
function detectPolicyRelaxation(diff, glob) {
  const reasons = [];
  if (diff.l2RulesRemovedOrWeakened) reasons.push("gate-relaxation: L2 rules removed or weakened");
  for (const [role, prevFam, nextFam] of [
    ["reviewer", diff.previous.cross_family?.reviewer ?? "prefer_cross", diff.next.cross_family?.reviewer ?? "prefer_cross"],
    ["oracle", diff.previous.cross_family?.oracle ?? "prefer_cross", diff.next.cross_family?.oracle ?? "prefer_cross"]
  ]) {
    if (FAMILY_STRICTNESS[nextFam] < FAMILY_STRICTNESS[prevFam]) reasons.push(`gate-relaxation: cross_family.${role} weakened (${prevFam} -> ${nextFam})`);
  }
  if (hasL2HumanGuardRule(diff.previous) && !hasL2HumanGuardRule(diff.next)) reasons.push("gate-relaxation: L2 human escalation rule removed or weakened");
  if (hasAddedOrBroadenedSkipRule(diff.previous, diff.next, glob)) reasons.push("gate-relaxation: skip rule added or broadened");
  return reasons;
}
function assessRisk(input, rules, glob) {
  const matchedRuleIds = [], reasons = [];
  for (const r of rules.path_globs) {
    const hit = input.changedPaths.find((p) => glob.match(r.pattern, p.replace(/^\/+/, "").replace(/\\/g, "/")));
    if (hit) {
      matchedRuleIds.push(r.id);
      reasons.push(`${r.id}: ${r.reason} (${hit})`);
    }
  }
  const commands = input.commands ?? [];
  for (const r of rules.command_patterns) {
    const re = new RegExp(r.regex, "i");
    if (commands.some((c) => re.test(c))) {
      matchedRuleIds.push(r.id);
      reasons.push(`${r.id}: ${r.reason}`);
    }
  }
  const changeTypes = input.changeTypes ?? [];
  for (const r of rules.change_types) {
    if (changeTypes.includes(r.type)) {
      matchedRuleIds.push(r.id);
      reasons.push(`${r.id}: ${r.reason}`);
    }
  }
  if (input.policyDiff) {
    const relaxations = detectPolicyRelaxation(input.policyDiff, glob);
    if (relaxations.length > 0) {
      matchedRuleIds.push("L2-BUILTIN-GATE-RELAXATION");
      reasons.push(...relaxations);
    }
  }
  const deterministicTier = matchedRuleIds.length > 0 ? "L2" : "L0";
  let tier = deterministicTier;
  if (input.modelProposedTier !== void 0) {
    const p = input.modelProposedTier;
    if (p === "L0" || p === "L1" || p === "L2") {
      if (TIER_RANK[p] > TIER_RANK[deterministicTier]) tier = p;
    } else assertNever(p, "unknown RiskTier");
  }
  return { tier, deterministicTier, autoDecisionAllowed: tier !== "L2", matchedRuleIds, reasons };
}

// src/kernel/roles.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var normPath = (p) => p ? p.replace(/^\/+/, "").replace(/\\/g, "/").trim() : "";
var isBinarySection = (s) => /^(?:Binary files .+ differ|GIT binary patch)\r?$/m.test(s);
var rawBlobKey = (e) => `${e.oldMode}|${e.newMode}|${e.oldBlob}|${e.newBlob}|${e.status}`;
var rawMetaKey = (e) => `${e.oldMode}|${e.newMode}|${e.status}`;
function extractDiffSectionPath(section) {
  const lines = section.split("\n", 8).map((l) => l.replace(/\r$/, ""));
  let minusPath = null;
  for (const line of lines) {
    if (line.startsWith("+++ b/")) return line.slice(6).trim();
    if (line.startsWith('+++ "b/') && line.endsWith('"')) return line.slice(7, -1);
    if (line.startsWith("rename to ")) return line.slice(10).trim();
    if (line.startsWith("--- a/")) minusPath = line.slice(6).trim();
    if (line.startsWith('--- "a/') && line.endsWith('"')) minusPath = line.slice(7, -1);
  }
  if (minusPath) return minusPath;
  const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+))$/.exec(lines[0] ?? "");
  return m?.[3] ?? m?.[4] ?? m?.[1] ?? m?.[2] ?? null;
}
var splitDiffSections = (rawDiff) => rawDiff?.includes("diff --git ") ? rawDiff.split(/(?=^diff --git )/m).filter(Boolean) : [];
function normalizeSourceDiffSections(rawDiff) {
  const out = /* @__PURE__ */ new Map();
  for (const section of splitDiffSections(rawDiff)) {
    const p = normPath(extractDiffSectionPath(section));
    if (!p || isGeneratedArtifactPath(p)) continue;
    const kept = [];
    for (const line of section.split("\n")) {
      const noCr = line.replace(/\r$/, "");
      if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/.test(noCr)) continue;
      kept.push(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(noCr) ? "@@" : line);
    }
    out.set(p, kept.join("\n"));
  }
  return out;
}
function partitionRawEntries(entries) {
  const source = /* @__PURE__ */ new Map(), gen = /* @__PURE__ */ new Map();
  for (const e of entries) {
    const p = normPath(e.path);
    (isGeneratedArtifactPath(p) ? gen : source).set(p, e);
  }
  return { source, gen };
}
function checkUnexpectedGenerated(currGen, prevGen, upstreamPaths, sc) {
  for (const [label, left, right] of [["unexpected_generated_change", currGen, prevGen], ["unexpected_generated_removal", prevGen, currGen]]) {
    for (const [p, entry] of left) {
      const other = right.get(p);
      if ((!other || rawBlobKey(other) !== rawBlobKey(entry)) && !upstreamPaths.has(p)) return { ok: false, reason: `${label}:${p}`, sourceFileCount: sc };
    }
  }
  return null;
}
function canCarryForwardCleanSync(input) {
  if (input.currRaw.length === 0) return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };
  const prev = partitionRawEntries(input.prevRaw), curr = partitionRawEntries(input.currRaw);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normPath(e.path))), binaryNorm = new Set(Array.from(input.binaryPaths, normPath));
  const sc = curr.source.size;
  if (prev.source.size !== sc) return { ok: false, reason: "source_file_set_changed", sourceFileCount: sc };
  if (sc === 0) {
    if (prev.gen.size !== curr.gen.size) return { ok: false, reason: "generated_only_set_changed", sourceFileCount: 0 };
    for (const [p, c] of curr.gen) {
      const pe = prev.gen.get(p);
      if (!pe || rawBlobKey(pe) !== rawBlobKey(c)) return { ok: false, reason: "generated_only_blob_changed", sourceFileCount: 0 };
    }
    return { ok: true, reason: "clean_sync_identical_generated_blobs", sourceFileCount: 0 };
  }
  const prevSecMap = normalizeSourceDiffSections(input.prevUnifiedDiff), currSecMap = normalizeSourceDiffSections(input.currUnifiedDiff);
  for (const [p, currEntry] of curr.source) {
    const prevEntry = prev.source.get(p);
    if (!prevEntry || rawMetaKey(prevEntry) !== rawMetaKey(currEntry)) return { ok: false, reason: `source_mode_or_status_changed:${p}`, sourceFileCount: sc };
    const prevSec = prevSecMap.get(p), currSec = currSecMap.get(p);
    const isBin = binaryNorm.has(p) || prevSec !== void 0 && isBinarySection(prevSec) || currSec !== void 0 && isBinarySection(currSec);
    if (isBin) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) return { ok: false, reason: `binary_blob_changed:${p}`, sourceFileCount: sc };
    } else if (prevSec === void 0 || currSec === void 0) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) return { ok: false, reason: `source_diff_missing:${p}`, sourceFileCount: sc };
    } else if (prevSec !== currSec) return { ok: false, reason: `source_patch_changed:${p}`, sourceFileCount: sc };
  }
  return checkUnexpectedGenerated(curr.gen, prev.gen, upstreamPaths, sc) ?? { ok: true, reason: "clean_sync_identical_source_diff", sourceFileCount: sc };
}
function evaluateMergeTreeCleanSync(input) {
  if (input.currRaw.length === 0) return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };
  const prev = partitionRawEntries(input.prevRaw), curr = partitionRawEntries(input.currRaw), post = partitionRawEntries(input.postMergeDiffRaw);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normPath(e.path))), sc = curr.source.size;
  if (sc === 0 || prev.source.size === 0) return { ok: false, reason: "generated_only_requires_blob_check", sourceFileCount: sc };
  for (const rawPath of input.conflictedPaths) {
    const p = normPath(rawPath);
    if (p && !isGeneratedArtifactPath(p)) return { ok: false, reason: `merge_tree_source_conflict:${p}`, sourceFileCount: sc };
  }
  for (const [p] of post.source) return { ok: false, reason: `post_merge_source_changed:${p}`, sourceFileCount: sc };
  for (const [p] of post.gen) if (!upstreamPaths.has(p)) return { ok: false, reason: `unexpected_generated_change:${p}`, sourceFileCount: sc };
  return checkUnexpectedGenerated(curr.gen, prev.gen, upstreamPaths, sc) ?? { ok: true, reason: "clean_sync_merge_tree_identical", sourceFileCount: sc };
}

// src/kernel/index.ts
var PROTOCOL_VERSION = 1;

// src/apps/cli/args.ts
var BOOLEAN_FLAGS = /* @__PURE__ */ new Set(["stdin", "compact", "all", "include-policy", "check", "force"]);
function parseCliArgs(argv) {
  const positionals = [], flags = /* @__PURE__ */ new Map();
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--json") {
      json = true;
      continue;
    }
    if (!t.startsWith("--")) {
      positionals.push(t);
      continue;
    }
    const eq = t.indexOf("=");
    if (eq !== -1) flags.set(t.slice(2, eq), t.slice(eq + 1));
    else {
      const k = t.slice(2), next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(k) && next !== void 0 && !next.startsWith("--")) {
        flags.set(k, next);
        i += 1;
      } else flags.set(k, true);
    }
  }
  return { positionals, flags, json };
}
var stringFlag = (flags, name) => typeof flags.get(name) === "string" ? flags.get(name) : void 0;
function checkedOutput(payload, exitCode, label) {
  const checked = validateCliOutput2(payload);
  if (!checked.ok) throw new Error(`Invalid CLI ${label}: ${checked.issues.map((i) => i.message).join("; ")}`);
  return { exitCode, output: checked.value };
}
var okOutput = (command, data, warnings) => checkedOutput({ schema_version: 1, ok: true, command, protocol_version: PROTOCOL_VERSION, data, ...warnings?.length ? { warnings: [...warnings] } : {} }, 0, "output");
var errorOutput = (command, code, message, exitCode = 1, nextCommand, details) => checkedOutput({
  schema_version: 1,
  ok: false,
  command,
  protocol_version: PROTOCOL_VERSION,
  error: { code, message, ...nextCommand ? { next_command: nextCommand } : {}, ...details ? { details } : {} }
}, exitCode, "error output");

// src/apps/cli/commands/guidance-cmd.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { existsSync as existsSync11 } from "node:fs";

// src/adapters/fs/client-hooks.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync as existsSync2, mkdirSync as mkdirSync2, readdirSync, readFileSync as readFileSync2, realpathSync as realpathSync3, renameSync, statSync as statSync2, unlinkSync, writeFileSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname3, join as join3, resolve } from "node:path";

// src/adapters/fs/codex-hook-trust.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync as realpathSync2, statSync } from "node:fs";
import { basename, delimiter, dirname as dirname2, isAbsolute, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
var hashCodexHookIdentity = (identity) => `sha256:${createHash("sha256").update(identity).digest("hex")}`;
function canonicalCodexHooksJsonPath(hooksJsonPath) {
  try {
    return join2(realpathSync2(dirname2(hooksJsonPath)), basename(hooksJsonPath));
  } catch {
    return hooksJsonPath;
  }
}
function realFile(p) {
  try {
    const r = realpathSync2(p);
    return statSync(r).isFile() ? r : null;
  } catch {
    return null;
  }
}
function findGitRoot(start) {
  for (let dir = start; ; ) {
    if (existsSync(join2(dir, ".git"))) return dir;
    const parent = dirname2(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
function resolveGuidanceLauncher(input) {
  const no = (reason) => ({ ok: false, reason });
  if (input.platform === "win32") return no("Windows \u6682\u4E0D\u652F\u6301\u81EA\u52A8\u4FE1\u4EFB");
  const interp = realFile(input.execPath);
  if (!interp || !isPosixSafeLauncherPath(interp)) return no("\u65E0\u6CD5\u786E\u8BA4 node \u89E3\u91CA\u5668\u8DEF\u5F84");
  if (findGitRoot(dirname2(interp))) return no("node \u89E3\u91CA\u5668\u4F4D\u4E8E\u4EE3\u7801\u4ED3\u5E93\u5185");
  const moduleFile = realFile(input.moduleFile);
  if (!moduleFile) return no("\u65E0\u6CD5\u786E\u5B9A\u672C\u6B21\u8FD0\u884C\u7684 owlgate \u5165\u53E3");
  const modDir = dirname2(moduleFile), modBase = basename(moduleFile);
  const entryCandidate = modBase === "owlgate-worker.bundle.mjs" ? join2(modDir, "owlgate.bundle.mjs") : modBase === "owlgate.bundle.mjs" || modBase === "owlgate.mjs" ? moduleFile : null;
  if (!entryCandidate) return no("\u65E0\u6CD5\u786E\u5B9A\u672C\u6B21\u8FD0\u884C\u7684 owlgate \u5165\u53E3");
  const entry = realFile(entryCandidate);
  if (!entry || !isPosixSafeLauncherPath(entry)) return no("\u65E0\u6CD5\u786E\u5B9A\u672C\u6B21\u8FD0\u884C\u7684 owlgate \u5165\u53E3");
  const entryDirName = basename(dirname2(entry));
  if (entryDirName !== "bin" && entryDirName !== "dist") return no("\u65E0\u6CD5\u786E\u5B9A\u672C\u6B21\u8FD0\u884C\u7684 owlgate \u5165\u53E3");
  const root = dirname2(dirname2(entry));
  if (findGitRoot(root)) return no("owlgate \u5165\u53E3\u4F4D\u4E8E\u4EE3\u7801\u4ED3\u5E93\u5185\uFF08\u5F00\u53D1\u7248\u672C\uFF09");
  const sameDir = (a, b) => {
    try {
      return realpathSync2(a) === realpathSync2(b);
    } catch {
      return false;
    }
  };
  const pluginsDir = join2(input.orcaUserDataDir, "plugins");
  const isOrcaPlugin = basename(entry) === "owlgate.bundle.mjs" && (sameDir(dirname2(root), pluginsDir) || sameDir(dirname2(dirname2(root)), pluginsDir));
  const isManagedInstall = sameDir(root, join2(input.homeDir, ".local", "share", "owlgate"));
  let isGlobalNpm = false;
  if (basename(root) === "owlgate" && basename(dirname2(root)) === "node_modules" && sameDir(dirname2(root), join2(dirname2(dirname2(interp)), "lib", "node_modules"))) {
    try {
      isGlobalNpm = JSON.parse(readFileSync(join2(root, "package.json"), "utf8")).name === "owlgate";
    } catch {
    }
  }
  if (!isOrcaPlugin && !isManagedInstall && !isGlobalNpm) return no("owlgate \u4E0D\u662F\u7528\u6237\u7EA7\u5B89\u88C5\uFF08\u63D2\u4EF6\u3001\u6258\u7BA1\u5B89\u88C5\u6216 npm \u5168\u5C40\uFF09");
  const git = resolveExecutable(filterTrustedPath(input.pathEnv), "git");
  if (!git) return no("\u672A\u627E\u5230\u4ED3\u5E93\u5916\u7684 git");
  const path = [.../* @__PURE__ */ new Set([dirname2(git), "/usr/bin", "/bin"])].join(":");
  if (!path.split(":").every(isPosixSafeLauncherPath)) return no("git \u8DEF\u5F84\u65E0\u6CD5\u5B89\u5168\u5F15\u7528");
  return { ok: true, launcher: { interp, entry, electron: input.electron, path } };
}
var defaultLauncherInput = (homeDir, orcaUserDataDir, platform) => ({
  platform,
  execPath: process.execPath,
  electron: Boolean(process.versions["electron"]),
  moduleFile: fileURLToPath(import.meta.url),
  homeDir,
  orcaUserDataDir,
  pathEnv: process.env["PATH"]
});
function filterTrustedPath(pathValue) {
  const out = [], seen = /* @__PURE__ */ new Set();
  for (const entry of (pathValue ?? "").split(delimiter)) {
    if (!entry || !isAbsolute(entry)) continue;
    let real;
    try {
      real = realpathSync2(entry);
    } catch {
      continue;
    }
    if (findGitRoot(entry) || findGitRoot(real) || seen.has(real)) continue;
    seen.add(real);
    out.push(entry);
  }
  return out;
}
var resolveCodexExecutable = (trustedPath) => resolveExecutable(trustedPath, "codex");
function resolveExecutable(trustedPath, name) {
  for (const dir of trustedPath) {
    const real = realFile(join2(dir, name));
    if (!real || findGitRoot(dirname2(real))) continue;
    try {
      if ((statSync(real).mode & 73) !== 0) return real;
    } catch {
    }
  }
  return null;
}
async function openCodexAppServerSession(opts) {
  const child = spawn(opts.codexPath, ["app-server"], {
    cwd: opts.codexHome,
    env: { ...opts.env, CODEX_HOME: opts.codexHome },
    stdio: ["pipe", "pipe", "ignore"],
    detached: true
  });
  const pending = /* @__PURE__ */ new Map();
  let nextId = 0, dead = null, buf = "";
  const failAll = (err) => {
    dead ??= err;
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  const kill = () => {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  };
  const timer = setTimeout(() => {
    failAll(new Error(`codex app-server \u8D85\u65F6\uFF08${opts.timeoutMs}ms\uFF09`));
    kill();
  }, opts.timeoutMs);
  timer.unref();
  child.on("error", failAll);
  child.on("close", () => failAll(new Error("codex app-server \u5DF2\u9000\u51FA")));
  child.stdin.on("error", failAll);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    for (let nl; (nl = buf.indexOf("\n")) >= 0; ) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      try {
        const msg = JSON.parse(line);
        const p = typeof msg.id === "number" ? pending.get(msg.id) : void 0;
        if (!p) continue;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(String(msg.error.message ?? "codex app-server \u8FD4\u56DE\u9519\u8BEF")));
        else p.resolve(msg.result);
      } catch {
      }
    }
  });
  const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}
`);
  const session = {
    request(method, params) {
      if (dead) return Promise.reject(dead);
      const id = ++nextId;
      return new Promise((resolve6, reject) => {
        pending.set(id, { resolve: resolve6, reject });
        send({ id, method, params });
      });
    },
    close() {
      clearTimeout(timer);
      kill();
    }
  };
  try {
    await session.request("initialize", { clientInfo: { name: "owlgate", version: "1" } });
    send({ method: "initialized" });
  } catch (err) {
    session.close();
    throw err;
  }
  return session;
}
async function listHooks(session, cwd) {
  const res = await session.request("hooks/list", { cwds: [cwd] });
  const out = [];
  for (const group of res?.data ?? []) {
    for (const h of group.hooks ?? []) {
      const r = h;
      if (typeof r["key"] !== "string" || typeof r["currentHash"] !== "string" || r["isManaged"] === true) continue;
      out.push({ key: r["key"], currentHash: r["currentHash"], trustStatus: typeof r["trustStatus"] === "string" ? r["trustStatus"] : "", enabled: r["enabled"] !== false });
    }
  }
  return out;
}
async function grantCodexHookTrust(input) {
  const canon = canonicalCodexHooksJsonPath(input.hooksJsonPath);
  const expected = input.slots.map((s) => ({ key: `${canon}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`, hash: hashCodexHookIdentity(s.identity) }));
  const skipped = (reason) => ({ state: "skipped", reason, confirmed: [], disabled: [], unresolved: [], persistedOnly: [] });
  const classify = (lookup, isDisabled, isMatched) => {
    const matched = [], disabled = [], unresolved = [];
    for (const e of expected) {
      const v = lookup.get(e.key);
      if (isDisabled(v)) disabled.push(e.key);
      else if (isMatched(v, e.hash)) matched.push(e.key);
      else unresolved.push(e.key);
    }
    return { matched, disabled, unresolved };
  };
  let session;
  try {
    session = await input.openSession();
  } catch (err) {
    return skipped(`\u65E0\u6CD5\u542F\u52A8 codex app-server\uFF1A${err instanceof Error ? err.message : String(err)}`);
  }
  let sent = false;
  const configPath = join2(input.codexHome, "config.toml");
  try {
    const byKey = new Map((await listHooks(session, input.codexHome)).map((h) => [h.key, h]));
    for (const e of expected) {
      const h = byKey.get(e.key);
      if (!h) return skipped(`Codex \u672A\u5217\u51FA OwlGate \u5199\u5165\u7684\u94A9\u5B50 ${e.key}`);
      if (h.currentHash !== e.hash) return skipped(`Codex \u8BA1\u7B97\u7684\u94A9\u5B50\u54C8\u5E0C\u4E0E OwlGate \u5199\u5165\u7684\u5185\u5BB9\u4E0D\u4E00\u81F4\uFF1A${e.key}`);
    }
    const disabled = expected.filter((e) => byKey.get(e.key).enabled === false).map((e) => e.key);
    const toSend = expected.filter((e) => byKey.get(e.key).enabled !== false && byKey.get(e.key).trustStatus !== "trusted");
    if (toSend.length > 0) {
      sent = true;
      const res = await session.request("config/batchWrite", {
        edits: [{ keyPath: "hooks.state", value: Object.fromEntries(toSend.map((e) => [e.key, { trusted_hash: e.hash }])), mergeStrategy: "upsert" }],
        reloadUserConfig: true
      });
      const relisted = new Map((await listHooks(session, input.codexHome)).map((h) => [h.key, h]));
      const { matched: confirmed, disabled: reDisabled, unresolved } = classify(relisted, (h) => h?.enabled === false, (h, hash) => Boolean(h && h.currentHash === hash && h.trustStatus === "trusted"));
      return {
        state: unresolved.length === 0 ? "granted" : "unconfirmed",
        ...unresolved.length > 0 ? { reason: "\u590D\u67E5\u65F6\u90E8\u5206\u94A9\u5B50\u672A\u5904\u4E8E\u4FE1\u4EFB\u72B6\u6001" } : {},
        configPath: typeof res?.filePath === "string" ? res.filePath : configPath,
        confirmed,
        disabled: reDisabled,
        unresolved,
        persistedOnly: []
      };
    }
    return { state: "unchanged", configPath, confirmed: expected.filter((e) => !disabled.includes(e.key)).map((e) => e.key), disabled, unresolved: [], persistedOnly: [] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!sent) return skipped(msg);
    let state = /* @__PURE__ */ new Map();
    try {
      state = parseCodexHookTrustState(readFileSync(configPath, "utf8"));
    } catch {
    }
    const { matched: persistedOnly, disabled, unresolved } = classify(state, (st) => st?.enabled === false, (st, hash) => st?.trustedHash === hash);
    return { state: "unconfirmed", reason: msg, configPath, confirmed: [], disabled, unresolved, persistedOnly };
  } finally {
    session.close();
  }
}

// src/adapters/fs/client-hooks.ts
var resolveEnv = (opts) => opts?.env ?? process.env;
var resolveHome = (opts) => opts?.homeDir || resolveEnv(opts)["HOME"]?.trim() || resolveEnv(opts)["USERPROFILE"]?.trim() || homedir2();
var resolvePlatform = (opts) => opts?.platform ?? process.platform;
var errMsg = (err) => err instanceof Error ? err.message : String(err);
function resolveOrcaUserDataDir(opts) {
  const env = resolveEnv(opts), explicit = env["ORCA_USER_DATA"]?.trim() || env["ORCA_USER_DATA_PATH"]?.trim();
  if (explicit) return explicit;
  const home = resolveHome(opts), platform = resolvePlatform(opts);
  if (platform === "darwin") return join3(home, "Library", "Application Support", "Orca");
  if (platform === "win32") return join3(env["APPDATA"]?.trim() || join3(home, "AppData", "Roaming"), "Orca");
  return join3(env["XDG_CONFIG_HOME"]?.trim() || join3(home, ".config"), "orca");
}
function dedupePaths(paths) {
  const seen = /* @__PURE__ */ new Set(), out = [];
  for (const p of paths) {
    let key = resolve(p);
    try {
      if (existsSync2(p)) key = realpathSync3(p);
    } catch {
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}
function discoverAntigravityHookPaths(opts) {
  const dir = join3(resolveHome(opts), ".gemini", "config"), filePath = join3(dir, "hooks.json");
  return existsSync2(filePath) || existsSync2(dir) || opts?.agentInstalled ? [filePath] : [];
}
function discoverClaudeSettingsPaths(opts) {
  const env = resolveEnv(opts), candidates = [], envConfigDir = env["CLAUDE_CONFIG_DIR"]?.trim();
  if (envConfigDir) candidates.push(join3(envConfigDir, "settings.json"));
  const defaultDir = join3(resolveHome(opts), ".claude");
  if (existsSync2(defaultDir) || opts?.agentInstalled) candidates.push(join3(defaultDir, "settings.json"));
  const profilesRoot = join3(resolveOrcaUserDataDir(opts), "claude-profiles");
  if (existsSync2(profilesRoot)) {
    try {
      for (const e of readdirSync(profilesRoot, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const sf = join3(profilesRoot, e.name, "home", "settings.json");
        if (existsSync2(sf)) candidates.push(sf);
      }
    } catch {
    }
  }
  return dedupePaths(candidates);
}
function discoverCodexHookLocations(opts) {
  const codexHome = resolve(resolveEnv(opts)["CODEX_HOME"]?.trim() || join3(resolveHome(opts), ".codex"));
  return { hooksJsonPath: join3(codexHome, "hooks.json"), configTomlPath: join3(codexHome, "config.toml"), present: existsSync2(codexHome) || Boolean(opts?.agentInstalled) };
}
var resolveOpenCodeGlobalConfigDir = (opts) => {
  const xdg = resolveEnv(opts)["XDG_CONFIG_HOME"]?.trim();
  return xdg ? join3(xdg, "opencode") : join3(resolveHome(opts), ".config", "opencode");
};
function discoverOpenCodePluginPaths(opts) {
  const globalDir = resolveOpenCodeGlobalConfigDir(opts), globalPlugin = join3(globalDir, "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME), candidates = [];
  if (existsSync2(globalPlugin) || existsSync2(globalDir) || opts?.agentInstalled) candidates.push(globalPlugin);
  const extraDir = resolveEnv(opts)["OPENCODE_CONFIG_DIR"]?.trim();
  if (extraDir) {
    const extraPlugin = join3(extraDir, "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
    if (existsSync2(extraPlugin)) try {
      if (inspectOpenCodePluginSource(readFileSync2(extraPlugin, "utf8")).owned) candidates.push(extraPlugin);
    } catch {
    }
  }
  return dedupePaths(candidates);
}
function readJsonObjectStrict(filePath) {
  if (!existsSync2(filePath)) return {};
  const raw = readFileSync2(filePath, "utf8").trim();
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`\u914D\u7F6E\u6587\u4EF6\u4E0D\u662F\u5408\u6CD5 JSON\uFF0C\u5DF2\u653E\u5F03\u4FEE\u6539\u4EE5\u907F\u514D\u635F\u574F\uFF1A${filePath}\uFF08${errMsg(err)}\uFF09`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`\u914D\u7F6E\u6587\u4EF6\u9876\u5C42\u4E0D\u662F JSON \u5BF9\u8C61\uFF0C\u5DF2\u653E\u5F03\u4FEE\u6539\uFF1A${filePath}`);
  return parsed;
}
function writeTextAtomic(filePath, content) {
  const dir = dirname3(filePath);
  mkdirSync2(dir, { recursive: true });
  let prevMode = null;
  if (existsSync2(filePath)) try {
    prevMode = statSync2(filePath).mode & 511;
  } catch {
  }
  const tmpPath = join3(dir, `.owlgate-tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    writeFileSync(tmpPath, content, "utf8");
    if (prevMode !== null) try {
      chmodSync(tmpPath, prevMode);
    } catch {
    }
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync2(tmpPath)) unlinkSync(tmpPath);
    } catch {
    }
    throw err;
  }
}
var writeJsonAtomic = (filePath, data) => writeTextAtomic(filePath, `${JSON.stringify(data, null, 2)}
`);
var JSON_HOOK_AGENTS = {
  antigravity: { discover: discoverAntigravityHookPaths, inspect: inspectAntigravityHooks, merge: mergeAntigravityHooks, remove: removeAntigravityHooks },
  claude: { discover: discoverClaudeSettingsPaths, inspect: inspectClaudeSettingsHooks, merge: mergeClaudeSettingsHooks, remove: removeClaudeSettingsHooks }
};
var PINNED_LAUNCHER_RE = /'(\/[^']+)' '(\/[^']+)' remind --client /;
function pinnedLauncherPresent(hooksDoc) {
  const hooks = hooksDoc["hooks"];
  if (!hooks || typeof hooks !== "object") return true;
  for (const groups of Object.values(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      const hs = g?.hooks;
      if (!Array.isArray(hs)) continue;
      for (const h of hs) {
        const cmd = h?.command, m = typeof cmd === "string" ? cmd.match(PINNED_LAUNCHER_RE) : null;
        if (m && (!existsSync2(m[1]) || !existsSync2(m[2]))) return false;
      }
    }
  }
  return true;
}
var tryReadJson = (filePath, warnings) => {
  try {
    return readJsonObjectStrict(filePath);
  } catch (err) {
    warnings.push(errMsg(err));
    return null;
  }
};
function inspectClientGuidanceHooks(agentId, opts) {
  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    return spec.discover(opts).map((filePath) => {
      if (!existsSync2(filePath)) return { path: filePath, installed: false };
      try {
        return { path: filePath, installed: spec.inspect(readJsonObjectStrict(filePath)).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }
  if (agentId === "opencode") {
    return discoverOpenCodePluginPaths(opts).map((filePath) => {
      if (!existsSync2(filePath)) return { path: filePath, installed: false };
      try {
        return { path: filePath, installed: inspectOpenCodePluginSource(readFileSync2(filePath, "utf8")).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }
  const codex = discoverCodexHookLocations(opts);
  if (!codex.present) return [];
  const notInstalled = [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  if (!existsSync2(codex.hooksJsonPath)) return notInstalled;
  try {
    const parsed = readJsonObjectStrict(codex.hooksJsonPath), inspected = inspectCodexHooks(parsed);
    if (!inspected.installed || !pinnedLauncherPresent(parsed)) return notInstalled;
    let trust = "untrusted";
    if (existsSync2(codex.configTomlPath)) {
      try {
        trust = codexSlotsTrust(canonicalCodexHooksJsonPath(codex.hooksJsonPath), inspected.slots, parseCodexHookTrustState(readFileSync2(codex.configTomlPath, "utf8")), hashCodexHookIdentity);
      } catch {
      }
    }
    return [{ path: codex.hooksJsonPath, installed: true, trusted: trust === "trusted", ...trust === "disabled" ? { disabled: true } : {} }];
  } catch {
    return notInstalled;
  }
}
function installClientGuidanceHooks(agentId, opts) {
  const platform = resolvePlatform(opts), updatedPaths = [], warnings = [];
  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    for (const filePath of spec.discover({ ...opts, agentInstalled: true })) {
      const current2 = tryReadJson(filePath, warnings);
      if (current2) {
        writeJsonAtomic(filePath, spec.merge(current2, platform));
        updatedPaths.push(filePath);
      }
    }
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }
  if (agentId === "opencode") {
    const targetPath = join3(resolveOpenCodeGlobalConfigDir(opts), "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
    if (existsSync2(targetPath)) {
      try {
        if (!inspectOpenCodePluginSource(readFileSync2(targetPath, "utf8")).owned) {
          warnings.push(`\u6587\u4EF6\u4E0D\u662F OwlGate \u6258\u7BA1\u7684 OpenCode \u63D2\u4EF6\uFF0C\u5DF2\u8DF3\u8FC7\u8986\u5199\uFF1A${targetPath}`);
          return { updatedPaths, preservedInertSlots: 0, warnings };
        }
      } catch (err) {
        warnings.push(`\u65E0\u6CD5\u8BFB\u53D6\u5DF2\u6709 OpenCode \u63D2\u4EF6\u6587\u4EF6\uFF0C\u5DF2\u8DF3\u8FC7\u8986\u5199\uFF1A${targetPath}\uFF08${errMsg(err)}\uFF09`);
        return { updatedPaths, preservedInertSlots: 0, warnings };
      }
    }
    writeTextAtomic(targetPath, buildOpenCodeGuidancePluginSource());
    updatedPaths.push(targetPath);
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }
  const codex = discoverCodexHookLocations({ ...opts, agentInstalled: true }), current = tryReadJson(codex.hooksJsonPath, warnings);
  if (!current) return { updatedPaths, preservedInertSlots: 0, warnings };
  const resolved = resolveGuidanceLauncher(opts?.launcherInput ?? defaultLauncherInput(resolveHome(opts), resolveOrcaUserDataDir(opts), platform));
  const merged = mergeCodexHooksWithSlots(current, platform, resolved.ok ? resolved.launcher : void 0);
  writeJsonAtomic(codex.hooksJsonPath, merged.next);
  updatedPaths.push(codex.hooksJsonPath);
  const basePending = { hooksJsonPath: codex.hooksJsonPath, codexHome: dirname3(codex.hooksJsonPath), slots: merged.slots };
  return { updatedPaths, preservedInertSlots: 0, warnings, codexPending: resolved.ok ? { trustable: true, ...basePending } : { trustable: false, ...basePending, skipReason: resolved.reason } };
}
async function trustInstalledCodexHooks(pending, opts) {
  if (!pending.trustable) return { state: "skipped", reason: pending.skipReason, confirmed: [], disabled: [], unresolved: [], persistedOnly: [] };
  const openSession = opts?.openCodexSession ?? (async (codexHome) => {
    const env = resolveEnv(opts), trustedPath = filterTrustedPath(env["PATH"]), codexPath = resolveCodexExecutable(trustedPath);
    if (!codexPath) throw new Error("\u672A\u627E\u5230 codex \u53EF\u6267\u884C\u6587\u4EF6");
    return openCodexAppServerSession({ codexPath, codexHome, env: { ...env, PATH: trustedPath.join(":") }, timeoutMs: 2e4 });
  });
  return grantCodexHookTrust({ hooksJsonPath: pending.hooksJsonPath, codexHome: pending.codexHome, slots: pending.slots, openSession: () => openSession(pending.codexHome) });
}
function uninstallClientGuidanceHooks(agentId, opts) {
  const platform = resolvePlatform(opts), updatedPaths = [], warnings = [];
  let preservedInertSlots = 0;
  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    for (const filePath of spec.discover(opts)) {
      if (!existsSync2(filePath)) continue;
      const current = tryReadJson(filePath, warnings);
      if (!current) continue;
      const res = spec.remove(current);
      if (res.changed) {
        writeJsonAtomic(filePath, res.next);
        updatedPaths.push(filePath);
      }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }
  if (agentId === "opencode") {
    for (const filePath of discoverOpenCodePluginPaths(opts)) {
      if (!existsSync2(filePath)) continue;
      try {
        if (!inspectOpenCodePluginSource(readFileSync2(filePath, "utf8")).owned) {
          warnings.push(`\u6587\u4EF6\u4E0D\u662F OwlGate \u6258\u7BA1\u7684 OpenCode \u63D2\u4EF6\uFF0C\u5DF2\u8DF3\u8FC7\u79FB\u9664\uFF1A${filePath}`);
          continue;
        }
        unlinkSync(filePath);
        updatedPaths.push(filePath);
      } catch (err) {
        warnings.push(`\u79FB\u9664 OpenCode \u63D2\u4EF6\u5931\u8D25\uFF1A${filePath}\uFF08${errMsg(err)}\uFF09`);
      }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }
  const codex = discoverCodexHookLocations(opts);
  if (existsSync2(codex.hooksJsonPath)) {
    const current = tryReadJson(codex.hooksJsonPath, warnings);
    if (current) {
      const res = removeCodexHooks(current, platform);
      if (res.changed) {
        writeJsonAtomic(codex.hooksJsonPath, res.next);
        updatedPaths.push(codex.hooksJsonPath);
      }
      preservedInertSlots += res.preservedInertSlots;
      if (res.preservedInertSlots > 0) warnings.push(`Codex hooks.json \u4E2D\u5B58\u5728\u4F4D\u4E8E OwlGate \u4E4B\u540E\u7684\u5176\u4ED6\u94A9\u5B50\uFF0C\u5DF2\u4FDD\u7559 ${res.preservedInertSlots} \u4E2A\u65E0\u64CD\u4F5C\u5360\u4F4D\u69FD\u4EE5\u907F\u514D\u540E\u7EED\u94A9\u5B50\u5931\u53BB\u4FE1\u4EFB\u3002`);
    }
  }
  return { updatedPaths, preservedInertSlots, warnings };
}

// src/adapters/fs/policy.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var import_yaml2 = __toESM(require_dist(), 1);
import { createHash as createHash2 } from "node:crypto";
import { existsSync as existsSync5, readFileSync as readFileSync6 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { join as join6, posix, win32 } from "node:path";

// src/adapters/git/index.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync as chmodSync2, existsSync as existsSync3, mkdirSync as mkdirSync3, readFileSync as readFileSync3, realpathSync as realpathSync4, statSync as statSync3, writeFileSync as writeFileSync2 } from "node:fs";
import { basename as basename2, dirname as dirname4, join as join4, resolve as resolve2 } from "node:path";
var GIT_MAX_BUFFER = 64 * 1024 * 1024;
var INCLUDE_RE = /^\s*\[(?:include|includeIf)\b/im;
var runGit = (cwd, args, input) => runGitRaw(cwd, args, input).trim();
var runGitRaw = (cwd, args, input) => execFileSync("git", [...args], { cwd, input, encoding: "utf8", maxBuffer: GIT_MAX_BUFFER, stdio: [input !== void 0 ? "pipe" : "ignore", "pipe", "pipe"] });
var tryRunGit = (cwd, args) => {
  try {
    return runGit(cwd, args);
  } catch {
    return null;
  }
};
function normalizeFsPath(p) {
  let resolved = resolve2(p);
  try {
    resolved = realpathSync4.native(resolved);
  } catch {
  }
  return process.platform === "win32" ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
}
var isSameFsPath = (a, b) => normalizeFsPath(a) === normalizeFsPath(b);
function parseNumstatZ(raw) {
  const tokens = raw.split("\0"), out = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const parts = entry.split("	");
    if (parts.length < 3) continue;
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const deleted = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const pathPart = parts.slice(2).join("	"), path = pathPart === "" ? tokens[i + 2] || tokens[i + 1] : pathPart;
    if (pathPart === "") i += 2;
    if (path) out.push({ path, added, deleted });
  }
  return out;
}
var resolveCurrentBranch = (cwd) => runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
var hasGitConfigEnv = (includeWorkTree = false) => Boolean(process.env["GIT_DIR"] || includeWorkTree && process.env["GIT_WORK_TREE"] || process.env["GIT_CONFIG_GLOBAL"] || process.env["GIT_CONFIG_PARAMETERS"]);
function readGitConfigSection(configPath, sectionRe, abortRe, firstWins = false) {
  const raw = readFileSync3(configPath, "utf8");
  if (INCLUDE_RE.test(raw) || abortRe && abortRe.test(raw)) return null;
  let active = false;
  const entries = /* @__PURE__ */ new Map();
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith(";")) continue;
    if (t.startsWith("[")) {
      active = sectionRe.test(t);
      continue;
    }
    if (!active) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const key = t.slice(0, eq).trim().toLowerCase();
    let val = t.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      if (val.includes("\\")) return null;
      val = val.slice(1, -1);
    } else val = val.replace(/\s+[#;].*$/, "").trim();
    if (firstWins && (!val || entries.has(key))) continue;
    entries.set(key, val);
  }
  return entries;
}
function isNonBarePrimaryGitDir(dotGitDir, primaryDir) {
  try {
    if (!existsSync3(dotGitDir) || !statSync3(dotGitDir).isDirectory() || !existsSync3(join4(dotGitDir, "HEAD"))) return false;
    const cfgPath = join4(dotGitDir, "config");
    if (!hasGitConfigEnv(true) && existsSync3(cfgPath)) {
      const core = readGitConfigSection(cfgPath, /^\[core\]$/i);
      if (core) {
        const bareRaw = core.get("bare")?.toLowerCase();
        const bare = /^(?:true|yes|on|1)$/.test(bareRaw ?? "") ? true : /^(?:false|no|off|0)$/.test(bareRaw ?? "") ? false : null;
        if (bare === true) return false;
        const wt = core.get("worktree");
        if (wt !== void 0 && !isSameFsPath(resolve2(dotGitDir, wt), primaryDir)) return false;
        if (bare === false) return true;
      }
    }
    return runGit(primaryDir, ["rev-parse", "--is-bare-repository"]).toLowerCase() === "false" && isSameFsPath(runGit(primaryDir, ["rev-parse", "--show-toplevel"]), primaryDir);
  } catch {
    return false;
  }
}
function resolveRepoRoot(cwd) {
  if (!process.env["GIT_DIR"] && !process.env["GIT_WORK_TREE"]) {
    for (let cur = resolve2(cwd); ; ) {
      if (basename2(cur) === ".git") break;
      const dotGit = join4(cur, ".git");
      if (existsSync3(dotGit)) {
        try {
          if (statSync3(dotGit).isDirectory() && !isNonBarePrimaryGitDir(dotGit, cur)) break;
        } catch {
          break;
        }
        return cur;
      }
      if (existsSync3(join4(cur, "HEAD")) && existsSync3(join4(cur, "objects"))) break;
      const parent = dirname4(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return runGit(cwd, ["rev-parse", "--show-toplevel"]);
}
function resolveDefaultBranch(cwd, fallbackBranch) {
  const raw = tryRunGit(cwd, ["for-each-ref", "--format=%(refname)	%(symref)", "refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"]);
  if (raw !== null) {
    const refs = /* @__PURE__ */ new Map();
    for (const line of raw.split(/\r?\n/)) {
      const [refname, symref = ""] = line.split("	");
      if (refname) refs.set(refname, symref);
    }
    const originHead = refs.get("refs/remotes/origin/HEAD");
    if (originHead?.startsWith("refs/remotes/origin/")) {
      const name = originHead.slice("refs/remotes/origin/".length);
      if (name) return name;
    }
    for (const prefix of ["refs/heads/", "refs/remotes/origin/"]) for (const cand of ["main", "master"]) if (refs.has(`${prefix}${cand}`)) return cand;
  }
  return fallbackBranch || tryRunGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
}
function readLinkedGitDirs(repoRoot) {
  try {
    const dotGit = join4(repoRoot, ".git");
    if (!existsSync3(dotGit) || !statSync3(dotGit).isFile()) return null;
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync3(dotGit, "utf8"));
    if (!m?.[1]) return null;
    const gitDir = resolve2(repoRoot, m[1].trim()), commonFile = join4(gitDir, "commondir");
    return { gitDir, commonDir: existsSync3(commonFile) ? resolve2(gitDir, readFileSync3(commonFile, "utf8").trim()) : gitDir };
  } catch {
    return null;
  }
}
function resolveGitConfigPath(cwd) {
  const dotGit = join4(cwd, ".git");
  if (existsSync3(dotGit)) {
    const st = statSync3(dotGit), dir = st.isDirectory() ? dotGit : st.isFile() ? readLinkedGitDirs(cwd)?.commonDir : null;
    const cfg = dir ? join4(dir, "config") : null;
    return cfg && existsSync3(cfg) ? cfg : null;
  }
  return existsSync3(join4(cwd, "HEAD")) && existsSync3(join4(cwd, "config")) ? join4(cwd, "config") : null;
}
function resolvePrimaryRepoRoot(repoRoot) {
  try {
    const linked = readLinkedGitDirs(repoRoot);
    if (!linked || linked.gitDir === linked.commonDir || basename2(linked.commonDir) !== ".git") return null;
    const primary = dirname4(linked.commonDir), norm = (p) => process.platform === "win32" ? resolve2(p).toLowerCase() : resolve2(p);
    return norm(primary) === norm(repoRoot) ? null : isNonBarePrimaryGitDir(join4(primary, ".git"), primary) ? primary : null;
  } catch {
    return null;
  }
}
function stripGitDirName(dirPath, fallback) {
  const base = basename2(dirPath);
  if (base === ".git") return basename2(dirname4(dirPath)) || fallback;
  return base.toLowerCase().endsWith(".git") && base.length > 4 ? base.slice(0, -4) : base || fallback;
}
function resolvePrimaryRepoName(repoRoot) {
  const fallback = basename2(repoRoot);
  try {
    if (existsSync3(join4(repoRoot, ".git"))) {
      const linked = readLinkedGitDirs(repoRoot);
      if (linked) return stripGitDirName(linked.commonDir, fallback);
    } else return stripGitDirName(repoRoot, fallback);
  } catch {
  }
  return fallback;
}
function resolveOriginUrl(cwd) {
  if (!hasGitConfigEnv()) {
    try {
      const cfg = resolveGitConfigPath(cwd);
      const url = cfg ? readGitConfigSection(cfg, /^\[remote\s+"origin"\]$/i, /\b(?:insteadOf|pushInsteadOf)\b/i, true)?.get("url") : void 0;
      if (url !== void 0) return url;
    } catch {
    }
  }
  return tryRunGit(cwd, ["remote", "get-url", "origin"]);
}
function parseRepoSlugFromUrl(remoteUrl, fallbackName) {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.replace(/\.git$/, "").replace(/\/+$/, ""), ssh = /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try {
    const parts = new URL(cleaned).pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length >= 2) return parts.slice(-2).join("/");
  } catch {
  }
  return `local/${fallbackName}`;
}
var isCommitAncestor = (repoRoot, ancestorRef, descendantRef) => tryRunGit(repoRoot, ["merge-base", "--is-ancestor", ancestorRef, descendantRef]) !== null;
function localBranchExists(repoRoot, branch) {
  if (!branch || branch === "HEAD") return false;
  const res = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: repoRoot, stdio: "ignore" });
  return !res.error && res.status === 0;
}
var tryGetCommitMergeBase = (repoRoot, commitA, commitB) => tryRunGit(repoRoot, ["merge-base", commitA, commitB]);
function runMergeTreeWriteTree(repoRoot, branch1, branch2) {
  const res = spawnSync("git", ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", branch1, branch2], { cwd: repoRoot, encoding: "utf8", maxBuffer: GIT_MAX_BUFFER, stdio: ["ignore", "pipe", "pipe"] });
  if (res.error || res.status !== 0 && res.status !== 1) return { ok: false };
  const tokens = (typeof res.stdout === "string" ? res.stdout : "").split("\0"), treeOid = tokens[0]?.trim() ?? "";
  if (!/^[0-9a-f]{40,64}$/i.test(treeOid)) return { ok: false };
  return { ok: true, treeOid, conflictedPaths: res.status === 1 ? tokens.slice(1).filter(Boolean) : [] };
}
var pickPreferredLocalOrRemote = (repoRoot, localSha, remoteSha, localVal, remoteVal) => localSha === remoteSha ? localVal : isCommitAncestor(repoRoot, localSha, remoteSha) ? remoteVal : isCommitAncestor(repoRoot, remoteSha, localSha) ? localVal : remoteVal;
function resolveDefaultTargetRef(repoRoot, targetRef) {
  if (targetRef.includes("/")) return targetRef;
  const localRef = `refs/heads/${targetRef}`, remoteRef = `refs/remotes/origin/${targetRef}`, shortRemoteRef = `origin/${targetRef}`;
  let localSha = null, remoteSha = null;
  const raw = tryRunGit(repoRoot, ["for-each-ref", "--format=%(refname)	%(objectname)", localRef, remoteRef]);
  if (raw) for (const line of raw.split(/\r?\n/)) {
    const [r, s] = line.split("	");
    if (r === localRef && s) localSha = s;
    if (r === remoteRef && s) remoteSha = s;
  }
  if (!localSha && !remoteSha) localSha = tryRunGit(repoRoot, ["rev-parse", "--verify", `${targetRef}^{commit}`]);
  return localSha && remoteSha ? pickPreferredLocalOrRemote(repoRoot, localSha, remoteSha, targetRef, shortRemoteRef) : remoteSha ? shortRemoteRef : targetRef;
}
function getMergeBase(repoRoot, targetRef, headRef = "HEAD") {
  if (targetRef.includes("/")) {
    const mb = tryRunGit(repoRoot, ["merge-base", targetRef, headRef]);
    if (mb) return mb;
    throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef}; fetch the default branch first.`);
  }
  const remoteRef = `refs/remotes/origin/${targetRef}`, localMb = tryRunGit(repoRoot, ["merge-base", targetRef, headRef]), remoteMb = tryRunGit(repoRoot, ["merge-base", remoteRef, headRef]);
  if (localMb && remoteMb) return pickPreferredLocalOrRemote(repoRoot, localMb, remoteMb, localMb, remoteMb);
  if (remoteMb || localMb) return remoteMb ?? localMb;
  throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`);
}

// src/adapters/fs/l2-rules.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var import_picomatch = __toESM(require_picomatch2(), 1);
var import_yaml = __toESM(require_dist(), 1);
import { readFileSync as readFileSync4 } from "node:fs";
var PicomatchGlobMatcher = class {
  match(pattern, path) {
    return (0, import_picomatch.default)(pattern, { dot: true, posixSlashes: true })(path);
  }
};
var VALID_TYPES = /* @__PURE__ */ new Set(["schema_change", "data_deletion", "external_send", "secret_file", "gate_relaxation", "regular"]);
var nonEmptyStr = (v) => typeof v === "string" && v.trim().length > 0;
function parseL2RulesYaml(raw, sourceLabel) {
  const parsed = (0, import_yaml.parse)(raw);
  if (typeof parsed !== "object" || parsed === null || parsed.version !== 1) {
    throw new Error(`Invalid L2 rules file (expected version: 1): ${sourceLabel}`);
  }
  const rules = parsed;
  if (!Array.isArray(rules.path_globs) || !Array.isArray(rules.command_patterns) || !Array.isArray(rules.change_types)) {
    throw new Error(`L2 rules file missing required sections: ${sourceLabel}`);
  }
  const check = (section, entries, key, extra) => {
    for (const rawEntry of entries) {
      const e = rawEntry;
      if (!e || typeof e !== "object" || !nonEmptyStr(e["id"]) || !nonEmptyStr(e[key]) || typeof e["reason"] !== "string") {
        throw new Error(`Invalid ${section} entry in L2 rules: ${sourceLabel}`);
      }
      extra(e[key]);
    }
  };
  check("path_globs", rules.path_globs, "pattern", (p) => (0, import_picomatch.default)(p, { dot: true, posixSlashes: true }));
  check("command_patterns", rules.command_patterns, "regex", (r) => new RegExp(r, "i"));
  check("change_types", rules.change_types, "type", (t) => {
    if (!VALID_TYPES.has(t)) throw new Error(`Invalid change_types entry in L2 rules: ${sourceLabel}`);
  });
  return rules;
}
var loadL2RulesFromYaml = (filePath) => parseL2RulesYaml(readFileSync4(filePath, "utf8"), filePath);

// src/adapters/fs/package-asset.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { existsSync as existsSync4, readFileSync as readFileSync5 } from "node:fs";
import { dirname as dirname5, join as join5, resolve as resolve3 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var CURRENT_FILE = fileURLToPath2(import.meta.url);
var CURRENT_DIR = dirname5(CURRENT_FILE);
var PACKAGE_ROOT = CURRENT_FILE.endsWith(".ts") ? resolve3(CURRENT_DIR, "..", "..", "..") : resolve3(CURRENT_DIR, "..");
function resolvePackagedAsset(...segments) {
  const candidate = join5(PACKAGE_ROOT, ...segments);
  return existsSync4(candidate) ? candidate : null;
}

// src/adapters/fs/policy.ts
var POLICY_REL_PATH = ".owlgate/policy.yaml";
var EMBEDDED_DEFAULT_POLICY_PATH = "<embedded:policy/default.yaml>";
var REVIEW_SCALAR_KEYS = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens", "timeout_minutes"];
var ORACLE_SCALAR_KEYS = ["plan_max_rounds"];
var isPlainObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
var isValidFamily = (v) => v === "prefer_cross" || v === "require_cross" || v === "any";
var isRetiredReviewerFamilyIssue = (issue) => issue.path === "/review" && issue.keyword === "additionalProperties" && issue.message.includes('"reviewer_family"');
var isRetiredEnforceIssue = (issue) => issue.path === "/" && issue.keyword === "additionalProperties" && issue.message.includes('"enforce"');
function findRetiredPolicyKeyIssue(issues) {
  if (issues.some(isRetiredReviewerFamilyIssue)) return "review.reviewer_family";
  if (issues.some(isRetiredEnforceIssue)) return "enforce";
  return null;
}
function formatRetiredPolicyKeyHint(key, filePath) {
  return key === "enforce" ? `Retired key \`enforce\` was removed; manually delete the \`enforce\` line from ${filePath} (local gating is now always enabled; use \`owlgate review --skip --reason "<reason>"\` for one-off bypasses).` : `Migrate \`review.reviewer_family\` to \`cross_family.reviewer\` in ${filePath}.`;
}
function normalizeHistoricalPolicyFields(parsed) {
  if (!isPlainObj(parsed)) return parsed;
  let out = parsed;
  if ("enforce" in out && typeof out["enforce"] === "boolean") {
    out = { ...out };
    delete out["enforce"];
  }
  if (isPlainObj(out["review"])) {
    const legacy = out["review"]["reviewer_family"];
    if (isValidFamily(legacy)) {
      const rev = { ...out["review"] };
      delete rev["reviewer_family"];
      out = out === parsed ? { ...out } : out;
      if (Object.keys(rev).length > 0) out["review"] = rev;
      else delete out["review"];
      const cf = isPlainObj(out["cross_family"]) ? { ...out["cross_family"] } : {};
      if (cf["reviewer"] === void 0) cf["reviewer"] = legacy;
      out["cross_family"] = cf;
    }
  }
  return out;
}
var formatIssues = (issues) => issues.map((i) => `${i.path}: ${i.message}`).join("; ");
function formatPolicyValidationError(prefix, filePath, issues) {
  const base = `${prefix} ${filePath}: ${formatIssues(issues)}`;
  const retired = findRetiredPolicyKeyIssue(issues);
  return retired ? `${base} (${formatRetiredPolicyKeyHint(retired, filePath)})` : base;
}
var resolveEffectiveRepoPolicyRoot = (repoRoot) => existsSync5(join6(repoRoot, POLICY_REL_PATH)) ? repoRoot : resolvePrimaryRepoRoot(repoRoot) ?? repoRoot;
var resolveEffectiveRepoPolicyPath = (repoRoot) => join6(resolveEffectiveRepoPolicyRoot(repoRoot), POLICY_REL_PATH);
var getEmbeddedDefaultPolicyRaw = () => true ? 'version: 1\n\nroles:\n  oracle:\n    - { agent: claude, model: claude-opus-5-5, effort: xhigh }\n    - { agent: codex, model: gpt-6.2-astra, effort: xhigh }\n  reviewer:\n    - { agent: codex, model: gpt-6.2-astra, effort: high }\n    - { agent: claude, model: claude-opus-5-5, effort: high }\n\ncross_family:\n  reviewer: prefer_cross\n  oracle: prefer_cross\n\nreview:\n  arbitrate_after: 3\n  max_rounds: 6\n  rotate_after_rounds: 3\n  rotate_after_tokens: 400000\n\nrules:\n  - when: { risk: L2 }\n    then: { action: human }\n  - when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true }\n    then: { action: skip }\n  - default:\n    then: { action: review }\n' : null;
function resolveGlobalPolicyPath(env, platform = process.platform) {
  const active = env ?? process.env, override = active["OWLGATE_GLOBAL_POLICY_PATH"]?.trim();
  if (override) return override;
  const isWin = platform === "win32", pathMod = isWin ? win32 : posix, baseEnv = active[isWin ? "APPDATA" : "XDG_CONFIG_HOME"]?.trim();
  if (baseEnv && pathMod.isAbsolute(baseEnv)) return pathMod.join(baseEnv, "owlgate", "policy.yaml");
  const home = active[isWin ? "USERPROFILE" : "HOME"]?.trim() || (env === void 0 ? homedir3() : "");
  if (!home || !pathMod.isAbsolute(home)) return null;
  return isWin ? win32.join(home, "AppData", "Roaming", "owlgate", "policy.yaml") : posix.join(home, ".config", "owlgate", "policy.yaml");
}
function isOwlgateDevCheckout(repoRoot) {
  const pkgPath = join6(repoRoot, "package.json");
  if (!existsSync5(pkgPath)) return false;
  try {
    return JSON.parse(readFileSync6(pkgPath, "utf8")).name === "owlgate";
  } catch {
    return false;
  }
}
function resolveDefaultPolicyPath(repoRoot) {
  if (isOwlgateDevCheckout(repoRoot)) {
    const p = join6(repoRoot, "policy", "default.yaml");
    if (existsSync5(p)) return p;
  }
  return resolvePackagedAsset("policy", "default.yaml");
}
var failLoad = (source, path, error, issues) => ({ ok: false, source, path, error, issues: issues.map((i) => ({ path: i.path, keyword: i.keyword, message: i.message })) });
function parseYamlRaw(raw, filePath, source) {
  try {
    return { ok: true, parsed: (0, import_yaml2.parse)(raw) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, err: failLoad(source, filePath, `Invalid YAML syntax in ${filePath}: ${msg}`, [{ path: "/", keyword: "yaml", message: msg }]) };
  }
}
function readYaml(filePath, source) {
  let buf;
  try {
    buf = readFileSync6(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, err: failLoad(source, filePath, `Failed to read policy file ${filePath}: ${msg}`, [{ path: "/", keyword: "io", message: msg }]) };
  }
  const parsed = parseYamlRaw(buf.toString("utf8"), filePath, source);
  return parsed.ok ? { ok: true, parsed: parsed.parsed, sha256: createHash2("sha256").update(buf).digest("hex") } : parsed;
}
var validateParsedOverlay = (parsed, sha256, filePath, source) => {
  const checked = validateOwlGatePolicyOverlay2(parsed);
  return checked.ok ? { ok: true, overlay: checked.value, sha256 } : { ok: false, err: failLoad(source, filePath, formatPolicyValidationError("Invalid policy config in", filePath, checked.issues), checked.issues) };
};
var parseOverlayRaw = (raw, filePath, source, allowHistoricalPolicyFields = false) => {
  const y = parseYamlRaw(raw, filePath, source);
  return y.ok ? validateParsedOverlay(allowHistoricalPolicyFields ? normalizeHistoricalPolicyFields(y.parsed) : y.parsed, createHash2("sha256").update(raw, "utf8").digest("hex"), filePath, source) : y;
};
function parsePolicyOverlayFile(filePath, source) {
  const y = readYaml(filePath, source);
  return y.ok ? validateParsedOverlay(y.parsed, y.sha256, filePath, source) : y;
}
function applyPolicyOverlayLayer(acc, fieldSources, layer, source) {
  const layerCf = isPlainObj(layer["cross_family"]) ? layer["cross_family"] : void 0;
  const cf = isPlainObj(acc["cross_family"]) ? { ...acc["cross_family"] } : { reviewer: "prefer_cross", oracle: "prefer_cross" };
  for (const k of ["reviewer", "oracle"]) if (isValidFamily(layerCf?.[k])) {
    cf[k] = layerCf[k];
    fieldSources[`cross_family.${k}`] = source;
  }
  acc["cross_family"] = cf;
  for (const [section, keys, keepEmpty] of [["review", REVIEW_SCALAR_KEYS, true], ["oracle", ORACLE_SCALAR_KEYS, false]]) {
    if (!isPlainObj(layer[section])) continue;
    const dst = isPlainObj(acc[section]) ? { ...acc[section] } : {};
    for (const k of keys) if (layer[section][k] !== void 0) {
      dst[k] = layer[section][k];
      fieldSources[`${section}.${k}`] = source;
    }
    if (keepEmpty || Object.keys(dst).length > 0) acc[section] = dst;
  }
  if (isPlainObj(layer["roles"])) {
    const roles = isPlainObj(acc["roles"]) ? { ...acc["roles"] } : {};
    for (const rk of ["oracle", "reviewer"]) if (Array.isArray(layer["roles"][rk])) {
      roles[rk] = structuredClone(layer["roles"][rk]);
      fieldSources[`roles.${rk}`] = source;
    }
    acc["roles"] = roles;
  }
  if (Array.isArray(layer["rules"])) {
    acc["rules"] = structuredClone(layer["rules"]);
    fieldSources["rules"] = source;
  }
}
function loadPolicy(repoRoot, options) {
  let defaultPath, defYaml;
  if (options?.defaultPolicyOverride) {
    defaultPath = options.defaultPolicyOverride.path;
    defYaml = parseYamlRaw(options.defaultPolicyOverride.raw, defaultPath, "default");
  } else {
    const resolvedDefault = resolveDefaultPolicyPath(repoRoot);
    if (resolvedDefault) {
      defaultPath = resolvedDefault;
      defYaml = readYaml(defaultPath, "default");
    } else {
      const embedded = getEmbeddedDefaultPolicyRaw();
      if (embedded === null) return failLoad("default", join6(repoRoot, "policy", "default.yaml"), "Built-in default policy not found (expected policy/default.yaml).", [{ path: "/", keyword: "missing", message: "default policy file not found" }]);
      defaultPath = EMBEDDED_DEFAULT_POLICY_PATH;
      defYaml = parseYamlRaw(embedded, defaultPath, "default");
    }
  }
  if (!defYaml.ok) return defYaml.err;
  const defParsed = options?.allowHistoricalPolicyFields && options?.defaultPolicyOverride ? normalizeHistoricalPolicyFields(defYaml.parsed) : defYaml.parsed;
  const defChecked = validateOwlGatePolicy2(defParsed);
  if (!defChecked.ok) return failLoad("default", defaultPath, formatPolicyValidationError("Invalid policy config in", defaultPath, defChecked.issues), defChecked.issues);
  const base = defChecked.value, baseCf = resolveCrossFamilyConfig(base);
  const pickScalars = (src, keys) => Object.fromEntries(keys.filter((k) => src?.[k] !== void 0).map((k) => [k, src[k]]));
  const rev = pickScalars(base.review, REVIEW_SCALAR_KEYS), ora = pickScalars(base.oracle, ORACLE_SCALAR_KEYS);
  const acc = {
    version: 1,
    cross_family: { reviewer: baseCf.reviewer, oracle: baseCf.oracle },
    roles: { oracle: structuredClone(base.roles.oracle), reviewer: structuredClone(base.roles.reviewer) },
    ...Object.keys(rev).length > 0 ? { review: rev } : {},
    ...Object.keys(ora).length > 0 ? { oracle: ora } : {},
    rules: structuredClone(base.rules)
  };
  const fieldSources = {
    "cross_family.reviewer": "default",
    "cross_family.oracle": "default",
    "roles.oracle": "default",
    "roles.reviewer": "default",
    rules: "default",
    ...Object.fromEntries(REVIEW_SCALAR_KEYS.map((k) => [`review.${k}`, "default"])),
    ...Object.fromEntries(ORACLE_SCALAR_KEYS.map((k) => [`oracle.${k}`, "default"]))
  };
  const warnings = [], globalRelaxations = [];
  let layers = {}, globalHash = null, repoHash = null, topSource = "default", topPath = defaultPath, policyBeforeRepo = base;
  const globalPath = options?.ignoreGlobal ? null : options?.globalPolicyPath !== void 0 ? options.globalPolicyPath : resolveGlobalPolicyPath(options?.env, options?.platform);
  if (globalPath && existsSync5(globalPath)) {
    const gParsed = parsePolicyOverlayFile(globalPath, "global");
    if (!gParsed.ok) return gParsed.err;
    globalHash = gParsed.sha256;
    applyPolicyOverlayLayer(acc, fieldSources, gParsed.overlay, "global");
    const afterGlobal = validateOwlGatePolicy2(acc);
    if (!afterGlobal.ok) return failLoad("global", globalPath, `Invalid merged policy after global layer ${globalPath}: ${formatIssues(afterGlobal.issues)}`, afterGlobal.issues);
    if (gParsed.overlay.rules !== void 0 && !hasL2HumanGuardRule(afterGlobal.value)) {
      return failLoad("global", globalPath, `Global policy ${globalPath} cannot remove the L2 human escalation rule (INV-18).`, [{ path: "/rules", keyword: "gate_relaxation", message: "global rules must keep { when: { risk: L2 }, then: { action: human } }" }]);
    }
    const rel = detectPolicyRelaxation({ previous: base, next: afterGlobal.value }, new PicomatchGlobMatcher());
    if (rel.length > 0) {
      globalRelaxations.push(...rel);
      warnings.push(`\u5168\u5C40\u7B56\u7565 ${globalPath} \u653E\u5BBD\u4E86\u9ED8\u8BA4\u95E8\u7981\uFF1A${rel.join("\uFF1B")}`);
    }
    policyBeforeRepo = structuredClone(afterGlobal.value);
    layers = { ...layers, global: globalPath };
    topSource = "global";
    topPath = globalPath;
  }
  let inheritedFromPrimary = false, repoParsed = null, repoPath = "";
  if (options?.repoPolicyOverride !== void 0) {
    if (options.repoPolicyOverride !== null) {
      repoPath = options.repoPolicyOverride.path;
      repoParsed = parseOverlayRaw(options.repoPolicyOverride.raw, repoPath, "repo", Boolean(options.allowHistoricalPolicyFields));
    }
  } else {
    const effRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
    repoPath = join6(effRoot, POLICY_REL_PATH);
    inheritedFromPrimary = !isSameFsPath(effRoot, repoRoot);
    if (existsSync5(repoPath)) repoParsed = parsePolicyOverlayFile(repoPath, "repo");
  }
  if (repoParsed) {
    if (!repoParsed.ok) return { ...repoParsed.err, ...inheritedFromPrimary ? { inheritedFromPrimary: true } : {} };
    repoHash = repoParsed.sha256;
    applyPolicyOverlayLayer(acc, fieldSources, repoParsed.overlay, "repo");
    layers = { ...layers, repo: repoPath };
    topSource = "repo";
    topPath = repoPath;
    if (inheritedFromPrimary) warnings.push(`\u5F53\u524D\u5DE5\u4F5C\u6811\u7EE7\u627F\u4E86\u4E3B\u4ED3\u7B56\u7565\u6587\u4EF6\uFF1A${repoPath}`);
  }
  const finalChecked = validateOwlGatePolicy2(acc);
  if (!finalChecked.ok) {
    const err = failLoad(topSource, topPath, `Invalid merged policy config in ${topPath}: ${formatIssues(finalChecked.issues)}`, finalChecked.issues);
    return topSource === "repo" && inheritedFromPrimary ? { ...err, inheritedFromPrimary: true } : err;
  }
  let inheritedRepoRelaxations = [];
  if (inheritedFromPrimary && repoParsed) {
    const rel = detectPolicyRelaxation({ previous: policyBeforeRepo, next: finalChecked.value }, new PicomatchGlobMatcher());
    if (rel.length > 0) {
      inheritedRepoRelaxations = rel;
      warnings.push(`\u4E3B\u4ED3\u7B56\u7565 ${topPath} \u653E\u5BBD\u4E86\u9ED8\u8BA4\u95E8\u7981\uFF1A${rel.join("\uFF1B")}`);
    }
  }
  return {
    ok: true,
    source: topSource,
    path: topPath,
    policy: finalChecked.value,
    layers,
    hashes: { global: globalHash, repo: repoHash },
    fieldSources,
    warnings,
    globalRelaxations,
    ...inheritedRepoRelaxations.length > 0 ? { inheritedRepoRelaxations } : {}
  };
}
function resolvePolicyForHook(repoRoot, options) {
  const mkWarn = (err, label) => ({ path: err.path, notifyTitle: `owlgate: ${label}\u7B56\u7565\u6709\u8BEF\uFF08\u5DF2\u5FFD\u7565${label}\u5C42\u5E76\u7EE7\u7EED\u62E6\u622A\uFF09`, notifyBody: `${err.error}\u3002\u8BF7\u4FEE\u590D ${err.path} \u540E\u8FD0\u884C \`owlgate config show\` \u9A8C\u8BC1\u3002`, issues: err.issues });
  const toOk = (r, gw2, irw2) => ({
    passThrough: false,
    source: r.source,
    path: r.path,
    policy: r.policy,
    layers: r.layers,
    fieldSources: r.fieldSources,
    globalRelaxations: r.globalRelaxations,
    ...r.inheritedRepoRelaxations ? { inheritedRepoRelaxations: r.inheritedRepoRelaxations } : {},
    ...gw2 ? { globalWarning: gw2 } : {},
    ...irw2 ? { inheritedRepoWarning: irw2 } : {}
  });
  let cur = loadPolicy(repoRoot, options);
  if (cur.ok) return toOk(cur);
  let gw, irw, opts = { ...options };
  for (let i = 0; i < 2 && !cur.ok; i += 1) {
    if (cur.source === "global" && !gw) {
      gw = mkWarn(cur, "\u5168\u5C40");
      opts = { ...opts, ignoreGlobal: true };
    } else if (cur.inheritedFromPrimary && !irw) {
      irw = mkWarn(cur, "\u4E3B\u4ED3");
      opts = { ...opts, repoPolicyOverride: null };
    } else break;
    cur = loadPolicy(repoRoot, opts);
  }
  return cur.ok ? toOk(cur, gw, irw) : { passThrough: true, path: cur.path, notifyTitle: "owlgate: \u7B56\u7565\u914D\u7F6E\u6709\u8BEF\uFF08\u672C\u6B21\u653E\u884C\uFF09", notifyBody: `${cur.error}\u3002\u8BF7\u4FEE\u590D\u540E\u8FD0\u884C \`owlgate policy test\` \u9A8C\u8BC1\u3002`, issues: cur.issues };
}
function loadBundledL2Rules(repoRoot) {
  const repoRules = join6(repoRoot, "policy", "l2-rules.yaml");
  const path = existsSync5(repoRules) ? repoRules : resolvePackagedAsset("policy", "l2-rules.yaml");
  return path ? loadL2RulesFromYaml(path) : { version: 1, path_globs: [], command_patterns: [], change_types: [] };
}

// src/adapters/orca-cli/index.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { spawnSync as spawnSync2 } from "node:child_process";
import { existsSync as existsSync6 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join7 } from "node:path";

// src/adapters/orca-cli/port.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { execFile, spawn as spawn2 } from "node:child_process";
import { promisify } from "node:util";

// src/adapters/orca-cli/receipt.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { createHash as createHash3 } from "node:crypto";

// src/adapters/orca-cli/port.ts
var execFileAsync = promisify(execFile);
var MAX_BUFFER = 16 * 1024 * 1024;

// src/adapters/orca-cli/index.ts
function resolveOrcaCliBin(platform = process.platform, homeDir = homedir4()) {
  const candidates = [];
  const dataDir = process.env["ORCA_USER_DATA_PATH"];
  if (dataDir) candidates.push(...platform === "win32" ? [join7(dataDir, "cli", "bin", "orca.exe"), join7(dataDir, "cli", "bin", "orca.cmd")] : [join7(dataDir, "cli", "bin", "orca")]);
  if (platform === "darwin") {
    candidates.push(join7(homeDir, "Library", "Application Support", "orca", "cli", "bin", "orca"), "/Applications/Orca.app/Contents/Resources/cli/bin/orca", "/opt/homebrew/bin/orca", "/usr/local/bin/orca", join7(homeDir, ".local", "bin", "orca"));
  } else if (platform === "win32") {
    const appData = process.env["APPDATA"] ?? join7(homeDir, "AppData", "Roaming");
    const localAppData = process.env["LOCALAPPDATA"] ?? join7(homeDir, "AppData", "Local");
    candidates.push(join7(appData, "orca", "cli", "bin", "orca.exe"), join7(appData, "orca", "cli", "bin", "orca.cmd"), join7(localAppData, "Programs", "orca", "resources", "bin", "orca.exe"));
  } else {
    candidates.push(join7(process.env["XDG_CONFIG_HOME"] ?? join7(homeDir, ".config"), "orca", "cli", "bin", "orca"), join7(homeDir, ".local", "bin", "orca"), "/usr/local/bin/orca");
  }
  return candidates.find((p) => existsSync6(p)) ?? "orca";
}
function defaultOrcaExec(args) {
  const res = spawnSync2(resolveOrcaCliBin(), [...args], { encoding: "utf8", timeout: 1e4 });
  return res.status === 0 && res.stdout ? res.stdout.trim() : null;
}
function parseInstalledAgents(jsonRaw) {
  const parsed = JSON.parse(jsonRaw);
  if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
  return parsed.result.agents.filter((a) => typeof a.id === "string" && typeof a.name === "string");
}
function listInstalledOrcaAgents(environment, execFn = defaultOrcaExec) {
  const raw = execFn(["agent", "installed", ...environment ? ["--environment", environment] : [], "--json"]);
  if (!raw) return [];
  try {
    return parseInstalledAgents(raw);
  } catch {
    return [];
  }
}
function parseWorktreeAgents(jsonRaw) {
  try {
    const parsed = JSON.parse(jsonRaw);
    if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
    const out = [];
    for (const a of parsed.result.agents) {
      if (typeof a["agent"] !== "string" || !a["agent"].trim()) continue;
      const item = { agent: a["agent"] };
      for (const k of ["model", "state", "paneKey", "title", "orcaSessionId", "sessionId"]) if (typeof a[k] === "string") item[k] = a[k];
      out.push(item);
    }
    return out;
  } catch {
    return [];
  }
}

// src/adapters/sqlite/readonly.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { existsSync as existsSync7 } from "node:fs";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
function readRemindDbState(dbPath, query) {
  if (!dbPath || dbPath === ":memory:" || !existsSync7(dbPath)) return null;
  let db = null;
  try {
    db = new DatabaseSync2(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 200;");
    } catch {
    }
    const qRow = (sql, ...params) => {
      try {
        return db.prepare(sql).get(...params);
      } catch {
        return void 0;
      }
    };
    const str2 = (row, k) => row && row[k] != null ? String(row[k]) : null;
    const guidanceSetting = str2(qRow("SELECT value FROM settings WHERE key = 'guidance'"), "value");
    const handle = query.terminalHandle?.trim();
    const wRow = handle ? qRow("SELECT c.case_id, c.worktree_path, c.updated_at, r.started_at FROM rounds r JOIN cases c ON c.case_id = r.case_id WHERE r.terminal_handle = ? AND c.status = 'running' ORDER BY c.updated_at DESC LIMIT 1", handle) : void 0;
    const activeWorkerRound = wRow && wRow["case_id"] != null && wRow["updated_at"] != null ? { caseId: String(wRow["case_id"]), worktreePath: str2(wRow, "worktree_path"), updatedAt: String(wRow["updated_at"]), startedAt: str2(wRow, "started_at") } : null;
    const normWt = query.worktreePath ? normalizeWorktreePath(query.worktreePath) : null;
    const latestRunningCaseUpdatedAt = normWt ? str2(qRow("SELECT updated_at FROM cases WHERE worktree_path = ? AND status = 'running' ORDER BY updated_at DESC LIMIT 1", normWt), "updated_at") : null;
    const repo = query.repo?.trim() || null, branch = query.branch?.trim() || null;
    const qScoped = (cols, filter) => {
      const base = `SELECT ${cols} FROM cases WHERE ${filter}`, tail = "ORDER BY updated_at DESC LIMIT 1";
      return (repo && branch ? qRow(`${base} AND repo = ? AND branch = ? ${tail}`, repo, branch) : void 0) ?? (normWt ? qRow(`${base} AND worktree_path = ? ${tail}`, normWt) : void 0);
    };
    const planRow = qScoped("case_id", "role = 'oracle' AND kind = 'plan' AND status = 'approve'");
    const revRow = qScoped("last_reviewed_sha, status", "role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')");
    return {
      guidanceSetting,
      activeWorkerRound,
      latestRunningCaseUpdatedAt,
      approvedPlanCaseId: str2(planRow, "case_id"),
      latestReviewedSha: str2(revRow, "last_reviewed_sha"),
      latestReviewedStatus: str2(revRow, "status")
    };
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
    }
  }
}

// src/apps/cli/commands/review-helpers.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { createHash as createHash5 } from "node:crypto";
import { existsSync as existsSync10, mkdirSync as mkdirSync5, readFileSync as readFileSync9, rmSync as rmSync2, writeFileSync as writeFileSync4 } from "node:fs";
import { join as join10 } from "node:path";

// src/adapters/forge/status-port.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/adapters/forge/detect.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/adapters/forge/http.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { execFileSync as execFileSync2 } from "node:child_process";

// src/adapters/fs/policy-writer.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var import_yaml3 = __toESM(require_dist(), 1);
import { execFileSync as execFileSync3 } from "node:child_process";
import { createHash as createHash4, randomBytes as randomBytes2 } from "node:crypto";
import { chmodSync as chmodSync3, closeSync, copyFileSync, existsSync as existsSync8, mkdirSync as mkdirSync4, openSync, readFileSync as readFileSync7, realpathSync as realpathSync5, renameSync as renameSync2, rmSync, statSync as statSync4, writeFileSync as writeFileSync3, writeSync } from "node:fs";
import { basename as basename3, dirname as dirname6, join as join8, resolve as resolve4 } from "node:path";
var isPlainObject2 = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
var errMsg2 = (err) => err instanceof Error ? err.message : String(err);
var fail = (code, error) => ({ ok: false, code, error });
var tryChmod = (p, mode) => {
  if (mode !== null) try {
    chmodSync3(p, mode);
  } catch {
  }
};
function canonicalizePolicyFilePath(filePath, platform = process.platform) {
  let cur = resolve4(filePath);
  const tail = [];
  while (!existsSync8(cur)) {
    const p = dirname6(cur);
    if (p === cur) break;
    tail.unshift(basename3(cur));
    cur = p;
  }
  try {
    if (existsSync8(cur)) cur = realpathSync5.native(cur);
  } catch {
  }
  const full = tail.length > 0 ? join8(cur, ...tail) : cur;
  return platform === "win32" || /^[A-Za-z]:[\\/]/.test(full) || full.startsWith("\\\\") ? full.replace(/\//g, "\\").toLowerCase() : full;
}
function checkExpectedHashValue(filePath, actual, expectHash) {
  if (expectHash === void 0) return null;
  if (actual === null) return expectHash === "absent" ? null : `Expected hash ${expectHash} for ${filePath}, but file does not exist (use --expect-hash absent).`;
  return actual === expectHash ? null : `Policy file ${filePath} changed concurrently (expected ${expectHash}, actual ${actual}).`;
}
var HELD_POLICY_LOCKS = /* @__PURE__ */ new Set();
var LOCK_STALE_MS = 3e4;
var LOCK_MAX_ATTEMPTS = 25;
var LOCK_RETRY_WAIT_MS = 20;
var SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
var sleepSyncMs = (ms) => {
  try {
    Atomics.wait(SLEEP_BUF, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
    }
  }
};
var isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
};
function readLockOwner(lockPath) {
  try {
    const p = JSON.parse(readFileSync7(lockPath, "utf8"));
    return { ...typeof p.pid === "number" ? { pid: p.pid } : {}, ...typeof p.token === "string" ? { token: p.token } : {} };
  } catch {
    return null;
  }
}
function ensureRepoBackupExcluded(repoRoot) {
  try {
    const excludePath = resolve4(repoRoot, execFileSync3("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: repoRoot, encoding: "utf8" }).trim());
    mkdirSync4(dirname6(excludePath), { recursive: true });
    const existing = existsSync8(excludePath) ? readFileSync7(excludePath, "utf8") : "";
    const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
    const missing = [".owlgate/policy.yaml.bak", ".owlgate/policy.yaml.lock"].filter((p) => !lines.has(p));
    if (missing.length > 0) writeFileSync3(excludePath, `${existing && !existing.endsWith("\n") ? `${existing}
` : existing}${missing.join("\n")}
`, "utf8");
  } catch {
  }
}
function withPolicyFileLocks(targetPaths, repoRootForExclude, fn) {
  const uniqueSorted = [...new Set(targetPaths.map((p) => resolve4(p)))].sort();
  const acquired = [];
  try {
    for (const target of uniqueSorted) {
      const lockPath = `${target}.lock`;
      if (HELD_POLICY_LOCKS.has(lockPath)) return { ok: false, code: "POLICY_CONFLICT", error: `Policy file ${target} is currently locked by another concurrent write.` };
      try {
        mkdirSync4(dirname6(lockPath), { recursive: true });
      } catch (err) {
        return { ok: false, code: "IO_ERROR", error: `Failed to create policy directory for ${target}: ${errMsg2(err)}` };
      }
      if (repoRootForExclude && target === resolve4(join8(repoRootForExclude, POLICY_REL_PATH))) ensureRepoBackupExcluded(repoRootForExclude);
      const token = randomBytes2(8).toString("hex");
      let fd = null;
      for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
        try {
          fd = openSync(lockPath, "wx");
          writeSync(fd, JSON.stringify({ pid: process.pid, token }));
          break;
        } catch (err) {
          if (fd !== null) {
            try {
              closeSync(fd);
            } catch {
            }
            fd = null;
          }
          if (err?.code !== "EEXIST") return { ok: false, code: "IO_ERROR", error: `Failed to acquire lock ${lockPath}: ${errMsg2(err)}` };
          try {
            if (Date.now() - statSync4(lockPath).mtimeMs > LOCK_STALE_MS) {
              const owner = readLockOwner(lockPath);
              if (owner?.pid === void 0 || !isPidAlive(owner.pid)) {
                rmSync(lockPath, { force: true });
                continue;
              }
            }
          } catch {
            continue;
          }
          if (attempt + 1 < LOCK_MAX_ATTEMPTS) sleepSyncMs(LOCK_RETRY_WAIT_MS);
        }
      }
      if (fd === null) return { ok: false, code: "POLICY_CONFLICT", error: `Policy file ${target} is locked by another concurrent write.` };
      HELD_POLICY_LOCKS.add(lockPath);
      acquired.push({ lockPath, fd, token });
    }
    return { ok: true, value: fn() };
  } finally {
    for (let i = acquired.length - 1; i >= 0; i--) {
      const { lockPath, fd, token } = acquired[i];
      try {
        closeSync(fd);
      } catch {
      }
      try {
        if (readLockOwner(lockPath)?.token === token) rmSync(lockPath, { force: true });
      } catch {
      }
      HELD_POLICY_LOCKS.delete(lockPath);
    }
  }
}
function writePolicyFileAtomic(filePath, content, repoRootForExclude) {
  mkdirSync4(dirname6(filePath), { recursive: true });
  let mode = null;
  if (existsSync8(filePath)) {
    if (process.platform !== "win32") try {
      mode = statSync4(filePath).mode & 511;
    } catch {
    }
    copyFileSync(filePath, `${filePath}.bak`);
    tryChmod(`${filePath}.bak`, mode);
    if (repoRootForExclude) ensureRepoBackupExcluded(repoRootForExclude);
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes2(4).toString("hex")}.tmp`;
  writeFileSync3(tmpPath, content, mode !== null ? { encoding: "utf8", mode } : "utf8");
  tryChmod(tmpPath, mode);
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      renameSync2(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = err?.code;
      if (code !== "EPERM" && code !== "EBUSY") break;
    }
  }
  rmSync(tmpPath, { force: true });
  throw lastErr;
}
function normalizeWrittenLayer(obj) {
  const next = structuredClone(obj);
  for (const k of ["cross_family", "roles", "review", "oracle"]) if (isPlainObject2(next[k]) && Object.keys(next[k]).length === 0) delete next[k];
  if (next["version"] === void 0) next["version"] = 1;
  return next;
}
function resolveTargetPath(repoRoot, scope, env, platform) {
  if (scope === "global") {
    const p = resolveGlobalPolicyPath(env, platform);
    return p ? { ok: true, path: p } : fail("POLICY_CONFIG_ERROR", "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).");
  }
  if (!repoRoot) return fail("POLICY_CONFIG_ERROR", "repoRoot is required for repo policy scope.");
  const effectiveRepoRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
  return { ok: true, path: join8(effectiveRepoRoot, POLICY_REL_PATH), effectiveRepoRoot };
}
var reloadEffectiveForScope = (input, targetPath, repoRawOverride) => loadPolicy(input.repoRoot ?? dirname6(targetPath), {
  ...input.env ? { env: input.env } : {},
  ...input.platform ? { platform: input.platform } : {},
  ...input.scope === "global" ? { repoPolicyOverride: null } : repoRawOverride !== void 0 ? { repoPolicyOverride: { raw: repoRawOverride, path: targetPath } } : {}
});
function loadLayerForEdit(input, targetPath) {
  if (input.expectPath?.trim() && canonicalizePolicyFilePath(targetPath, input.platform) !== canonicalizePolicyFilePath(input.expectPath, input.platform)) {
    return fail("POLICY_CONFLICT", `Policy target changed (expected ${input.expectPath}, actual ${targetPath}).`);
  }
  if (!existsSync8(targetPath)) {
    const conflict2 = checkExpectedHashValue(targetPath, null, input.expectHash);
    return conflict2 ? fail("POLICY_CONFLICT", conflict2) : { ok: true, targetPath, hash: null, data: {} };
  }
  const parsed = parsePolicyOverlayFile(targetPath, input.scope);
  if (!parsed.ok) {
    if (input.expectHash !== void 0) {
      const conflict2 = checkExpectedHashValue(targetPath, createHash4("sha256").update(readFileSync7(targetPath)).digest("hex"), input.expectHash);
      if (conflict2) return fail("POLICY_CONFLICT", conflict2);
    }
    return fail("POLICY_CONFIG_ERROR", parsed.err.error);
  }
  const conflict = checkExpectedHashValue(targetPath, parsed.sha256, input.expectHash);
  return conflict ? fail("POLICY_CONFLICT", conflict) : { ok: true, targetPath, hash: parsed.sha256, data: structuredClone(parsed.overlay) };
}
function prepareValidatedLayer(input, targetPath, nextObj) {
  const checked = validateOwlGatePolicyOverlay2(normalizeWrittenLayer(nextObj));
  if (!checked.ok) return fail("INVALID_POLICY_VALUE", `Invalid policy overlay for ${targetPath}: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  if (input.scope === "global" && checked.value.rules !== void 0 && !hasL2HumanGuardRule({ version: 1, roles: { oracle: [], reviewer: [] }, rules: checked.value.rules })) {
    return fail("GATE_RELAXATION_FORBIDDEN", `Global policy ${targetPath} cannot remove { when: { risk: L2 }, then: { action: human } } (INV-18).`);
  }
  const yaml = (0, import_yaml3.stringify)(checked.value);
  return { ok: true, overlay: checked.value, yaml, hash: createHash4("sha256").update(yaml, "utf8").digest("hex") };
}
function commitPreparedLayer(input, targetPath, prepared, effectiveRepoRoot) {
  if (input.scope === "repo") {
    const pre = reloadEffectiveForScope(input, targetPath, prepared.yaml);
    if (!pre.ok) return fail("POLICY_CONFIG_ERROR", pre.error);
  }
  try {
    writePolicyFileAtomic(targetPath, prepared.yaml, input.scope === "repo" ? effectiveRepoRoot ?? input.repoRoot ?? void 0 : void 0);
  } catch (err) {
    return fail("IO_ERROR", `Failed to write ${targetPath}: ${errMsg2(err)}`);
  }
  const reloaded = reloadEffectiveForScope(input, targetPath);
  return reloaded.ok ? { ok: true, path: targetPath, hash: prepared.hash, layer: prepared.overlay, policy: reloaded.policy, warnings: reloaded.warnings } : fail("POLICY_CONFIG_ERROR", reloaded.error);
}
var FORBIDDEN_SEGMENTS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var parseKeyParts = (k) => {
  const p = k.split(".").filter(Boolean);
  return p.length === 0 || p.some((s) => FORBIDDEN_SEGMENTS.has(s)) ? null : p;
};
function getNested(obj, dottedKey) {
  const parts = parseKeyParts(dottedKey);
  if (!parts) return void 0;
  let cur = obj;
  for (const seg of parts) {
    if (!isPlainObject2(cur) || !Object.hasOwn(cur, seg)) return void 0;
    cur = cur[seg];
  }
  return cur;
}
function setNested(obj, dottedKey, value) {
  const parts = parseKeyParts(dottedKey);
  if (!parts) return false;
  let cur = obj;
  for (const seg of parts.slice(0, -1)) {
    if (!Object.hasOwn(cur, seg) || !isPlainObject2(cur[seg])) cur[seg] = {};
    cur = cur[seg];
  }
  cur[parts[parts.length - 1]] = structuredClone(value);
  return true;
}
function deleteNested(obj, dottedKey) {
  const parts = parseKeyParts(dottedKey);
  if (!parts) return false;
  const stack = [];
  let cur = obj;
  for (const seg of parts.slice(0, -1)) {
    if (!isPlainObject2(cur) || !Object.hasOwn(cur, seg)) return false;
    stack.push({ parent: cur, key: seg });
    cur = cur[seg];
  }
  const leaf = parts[parts.length - 1];
  if (!isPlainObject2(cur) || !Object.hasOwn(cur, leaf)) return false;
  delete cur[leaf];
  for (let i = stack.length - 1; i >= 0; i--) {
    const { parent, key } = stack[i];
    if (isPlainObject2(parent[key]) && Object.keys(parent[key]).length === 0) delete parent[key];
  }
  return true;
}
function withSingleLayerEdit(input, mutate) {
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const locked = withPolicyFileLocks([resolved.path], input.scope === "repo" ? resolved.effectiveRepoRoot : void 0, () => {
    const loaded = loadLayerForEdit(input, resolved.path);
    if (!loaded.ok) return loaded;
    const next = structuredClone(loaded.data), early = mutate(next, loaded);
    if (early) return early;
    const prepared = prepareValidatedLayer(input, loaded.targetPath, next);
    return prepared.ok ? commitPreparedLayer(input, loaded.targetPath, prepared, resolved.effectiveRepoRoot) : prepared;
  });
  return locked.ok ? locked.value : locked;
}
function applyPolicyPatch(input) {
  const patchChecked = validateOwlGatePolicyOverlay2(input.patch);
  if (!patchChecked.ok) return fail("INVALID_POLICY_VALUE", `Invalid policy patch: ${patchChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  return withSingleLayerEdit(input, (next) => {
    const { patch } = input;
    if (Array.isArray(patch["rules"])) next["rules"] = structuredClone(patch["rules"]);
    for (const key of ["cross_family", "roles", "review", "oracle"]) {
      if (!isPlainObject2(patch[key])) continue;
      const dst = isPlainObject2(next[key]) ? { ...next[key] } : {};
      for (const [k, v] of Object.entries(patch[key])) if (v !== void 0) dst[k] = structuredClone(v);
      next[key] = dst;
    }
    return null;
  });
}
function unsetPolicyKeys(input) {
  return withSingleLayerEdit(input, (next, loaded) => {
    let deleted = false;
    if (loaded.hash !== null) {
      for (const key of input.keys) if (deleteNested(next, key)) deleted = true;
    }
    if (loaded.hash === null || !deleted) {
      const reloaded = reloadEffectiveForScope(input, loaded.targetPath);
      return reloaded.ok ? { ok: true, path: loaded.targetPath, hash: loaded.hash ?? "", layer: loaded.data, policy: reloaded.policy, warnings: reloaded.warnings } : fail("POLICY_CONFIG_ERROR", reloaded.error);
    }
    return null;
  });
}
var PROMOTABLE_CONTAINER_CHILDREN = { review: [...REVIEW_SCALAR_KEYS], oracle: [...ORACLE_SCALAR_KEYS], cross_family: ["reviewer", "oracle"], roles: ["oracle", "reviewer"] };
function promotePolicyKeys(input) {
  const baseEnv = { ...input.env ? { env: input.env } : {}, ...input.platform ? { platform: input.platform } : {} };
  const repoIn = { repoRoot: input.repoRoot, scope: "repo", ...baseEnv, ...input.expectRepoHash !== void 0 ? { expectHash: input.expectRepoHash } : {}, ...input.expectRepoPath !== void 0 ? { expectPath: input.expectRepoPath } : {} };
  const globalIn = { repoRoot: input.repoRoot, scope: "global", ...baseEnv, ...input.expectGlobalHash !== void 0 ? { expectHash: input.expectGlobalHash } : {} };
  const repoTarget = resolveTargetPath(repoIn.repoRoot, "repo", input.env, input.platform);
  if (!repoTarget.ok) return repoTarget;
  const globalTarget = resolveTargetPath(globalIn.repoRoot, "global", input.env, input.platform);
  if (!globalTarget.ok) return globalTarget;
  const locked = withPolicyFileLocks([repoTarget.path, globalTarget.path], repoTarget.effectiveRepoRoot, () => {
    const repoLoaded = loadLayerForEdit(repoIn, repoTarget.path);
    if (!repoLoaded.ok) return repoLoaded;
    const globalLoaded = loadLayerForEdit(globalIn, globalTarget.path);
    if (!globalLoaded.ok) return globalLoaded;
    const nextGlobal = structuredClone(globalLoaded.data), nextRepo = structuredClone(repoLoaded.data), promoted = [];
    const promoteKey = (key) => {
      if (Object.hasOwn(PROMOTABLE_CONTAINER_CHILDREN, key)) {
        const container = getNested(repoLoaded.data, key);
        if (!isPlainObject2(container)) return null;
        for (const child of PROMOTABLE_CONTAINER_CHILDREN[key]) {
          if (Object.hasOwn(container, child)) {
            const err = promoteKey(`${key}.${child}`);
            if (err) return err;
          }
        }
        return null;
      }
      const val = getNested(repoLoaded.data, key);
      if (val === void 0) return null;
      if (isPlainObject2(val)) return fail("INVALID_POLICY_VALUE", `Cannot promote container key "${key}" directly; specify concrete leaf keys.`);
      if (!promoted.includes(key)) {
        if (!setNested(nextGlobal, key, val)) return fail("INVALID_POLICY_VALUE", `Invalid policy key "${key}".`);
        promoted.push(key);
      }
      deleteNested(nextRepo, key);
      return null;
    };
    for (const key of input.keys) {
      const err = promoteKey(key);
      if (err) return err;
    }
    if (promoted.length === 0) return fail("KEY_NOT_FOUND", `None of the requested keys exist in ${repoLoaded.targetPath}: ${input.keys.join(", ")}`);
    const globalPrep = prepareValidatedLayer(globalIn, globalLoaded.targetPath, nextGlobal);
    if (!globalPrep.ok) return globalPrep;
    const repoPrep = prepareValidatedLayer(repoIn, repoLoaded.targetPath, nextRepo);
    if (!repoPrep.ok) return repoPrep;
    const globalWrite = commitPreparedLayer(globalIn, globalLoaded.targetPath, globalPrep);
    if (!globalWrite.ok) return globalWrite;
    const repoWrite = commitPreparedLayer(repoIn, repoLoaded.targetPath, repoPrep, repoTarget.effectiveRepoRoot);
    if (!repoWrite.ok) return repoWrite;
    return {
      ok: true,
      promotedKeys: promoted,
      globalPath: globalWrite.path,
      repoPath: repoWrite.path,
      globalHash: globalWrite.hash,
      repoHash: repoWrite.hash,
      policy: repoWrite.policy,
      warnings: [...repoWrite.warnings, `\u5DF2\u5C06 ${promoted.join(", ")} \u63D0\u5347\u81F3\u5168\u5C40\u7B56\u7565 ${globalWrite.path}\uFF1A\u672C\u4ED3\u5E93\u5408\u5E76\u7ED3\u679C\u4E0D\u53D8\uFF0C\u4F46\u540C\u4E3B\u673A\u5176\u4ED6\u4ED3\u5E93\u7684\u9ED8\u8BA4\u7B56\u7565\u5C06\u968F\u4E4B\u66F4\u65B0\u3002`]
    };
  });
  return locked.ok ? locked.value : locked;
}

// src/adapters/fs/session-tokens.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { closeSync as closeSync2, existsSync as existsSync9, openSync as openSync2, readdirSync as readdirSync2, readFileSync as readFileSync8, readSync, statSync as statSync5 } from "node:fs";
import { homedir as homedir5 } from "node:os";
import { join as join9 } from "node:path";
var MATCH_WINDOW_MS = 12e4;
var HEAD_BYTES = 16384;
var AGY_META_BYTES = 512;
var AGY_NEEDLE_BYTES = 32768;
var CLAUDE_NEEDLE_BYTES = 65536;
var CODEX_NEEDLE_BYTES = 262144;
var CODEX_TAIL_BYTES = 131072;
var MAX_NEEDLE_CANDIDATES = 6;
var AGY_MAX_DIRS = 40;
var UUID_TAIL_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
function readSliceUtf8(filePath, offset, len) {
  if (len <= 0) return "";
  const fd = openSync2(filePath, "r");
  try {
    const buf = Buffer.alloc(len);
    return buf.toString("utf8", 0, readSync(fd, buf, 0, len, offset));
  } finally {
    closeSync2(fd);
  }
}
function extractClaudeSessionId(fp, head) {
  const m = /"sessionId"\s*:\s*"([^"]+)"/.exec(head);
  if (m?.[1]?.trim()) return m[1].trim();
  const base = fp.split(/[\\/]/).pop() ?? "";
  return base.endsWith(".jsonl") && base.length > 6 ? base.slice(0, -6) : void 0;
}
function extractCodexSessionId(fp, head) {
  const m = /"(?:session_id|id)"\s*:\s*"([^"]+)"/.exec(head);
  if (m?.[1]?.trim()) return m[1].trim();
  return UUID_TAIL_RE.exec(fp)?.[1];
}
function collectRoundNeedles(r) {
  const out = [];
  for (const v of [r.orcaTaskId, r.terminalHandle, r.orcaDispatchId]) {
    const t = typeof v === "string" ? v.trim() : "";
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
function scanJsonlDir(dir, parse) {
  if (!existsSync9(dir)) return [];
  const out = [];
  try {
    for (const name of readdirSync2(dir)) {
      if (!name.endsWith(".jsonl")) continue;
      const fp = join9(dir, name);
      try {
        const item = parse(fp, statSync5(fp), readSliceUtf8(fp, 0, HEAD_BYTES));
        if (item) out.push(item);
      } catch {
      }
    }
  } catch {
  }
  return out;
}
function pickClosest(items, startedMs, accept) {
  let best = null, bestDelta = MATCH_WINDOW_MS;
  for (const f of items) {
    if (!accept(f)) continue;
    const delta = Math.abs(f.startMs - startedMs);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = f;
    }
  }
  return best;
}
function parseClaudeUsageTokens(filePath) {
  try {
    const byMsgId = /* @__PURE__ */ new Map();
    let total = 0;
    for (const line of readFileSync8(filePath, "utf8").split("\n")) {
      if (!line.includes('"usage"')) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const u = parsed.message?.usage;
      if (!u) continue;
      const tot = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].reduce((a, k) => a + (typeof u[k] === "number" ? u[k] : 0), 0);
      if (tot <= 0) continue;
      const msgId = typeof parsed.message?.id === "string" && parsed.message.id ? parsed.message.id : null;
      if (msgId) byMsgId.set(msgId, Math.max(byMsgId.get(msgId) ?? 0, tot));
      else total += tot;
    }
    for (const v of byMsgId.values()) total += v;
    return total > 0 ? total : null;
  } catch {
    return null;
  }
}
function parseCodexUsageTokens(filePath, size) {
  try {
    const len = Math.min(size, CODEX_TAIL_BYTES);
    const lines = readSliceUtf8(filePath, size - len, len).split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (!lines[i].includes("total_token_usage")) continue;
      try {
        const o = JSON.parse(lines[i]);
        const t = o.payload?.info?.total_token_usage?.total_tokens;
        if (typeof t === "number" && Number.isFinite(t) && t > 0) return Math.round(t);
      } catch {
      }
    }
  } catch {
  }
  return null;
}
var LocalTranscriptTokenResolver = class {
  homeDir;
  claudeDirCache = /* @__PURE__ */ new Map();
  codexDateCache = /* @__PURE__ */ new Map();
  tokenCache = /* @__PURE__ */ new Map();
  prefixCache = /* @__PURE__ */ new Map();
  agyDirsCache = null;
  constructor(homeDir = homedir5()) {
    this.homeDir = homeDir;
  }
  readPrefixCached(filePath, maxBytes) {
    const key = `${filePath}\0${maxBytes}`;
    const cached = this.prefixCache.get(key);
    if (cached !== void 0) return cached;
    let text = "";
    try {
      text = readSliceUtf8(filePath, 0, maxBytes);
    } catch {
    }
    this.prefixCache.set(key, text);
    return text;
  }
  hasNeedle(filePath, maxBytes, needles) {
    if (needles.length === 0) return false;
    const text = this.readPrefixCached(filePath, maxBytes);
    return needles.some((n) => text.includes(n));
  }
  listClaudeFiles(worktreePath) {
    const encoded = worktreePath.replace(/[^a-zA-Z0-9-]/g, "-");
    const cached = this.claudeDirCache.get(encoded);
    if (cached) return cached;
    const out = scanJsonlDir(join9(this.homeDir, ".claude", "projects", encoded), (path, st, head) => {
      const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
      const ts = m ? Date.parse(m[1]) : st.birthtimeMs;
      const sessionId = extractClaudeSessionId(path, head);
      return Number.isFinite(ts) ? { path, startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...sessionId ? { sessionId } : {} } : null;
    });
    this.claudeDirCache.set(encoded, out);
    return out;
  }
  listCodexFilesForDate(d) {
    const pad = (n) => String(n).padStart(2, "0");
    const key = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const cached = this.codexDateCache.get(key);
    if (cached) return cached;
    const out = scanJsonlDir(join9(this.homeDir, ".codex", "sessions", key), (path, st, head) => {
      const tsM = /"timestamp"\s*:\s*"([^"]+)"/.exec(head), cwdM = /"cwd"\s*:\s*"([^"]+)"/.exec(head);
      const ts = tsM ? Date.parse(tsM[1]) : Number.NaN;
      const sessionId = extractCodexSessionId(path, head);
      return cwdM && Number.isFinite(ts) ? { path, cwdNorm: normalizeWorktreePath(cwdM[1]), startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...sessionId ? { sessionId } : {} } : null;
    });
    this.codexDateCache.set(key, out);
    return out;
  }
  listAgyBrainDirs() {
    if (this.agyDirsCache !== null) return this.agyDirsCache;
    const brainRoot = join9(this.homeDir, ".gemini", "antigravity-cli", "brain");
    if (!existsSync9(brainRoot)) return this.agyDirsCache = [];
    const out = [];
    try {
      for (const convId of readdirSync2(brainRoot)) {
        if (!convId || convId.startsWith(".")) continue;
        const transcriptPath = join9(brainRoot, convId, ".system_generated", "logs", "transcript.jsonl");
        try {
          const st = statSync5(transcriptPath);
          if (!st.isFile()) continue;
          const metaHead = readSliceUtf8(transcriptPath, 0, AGY_META_BYTES);
          const createdM = /"created_at"\s*:\s*"([^"]+)"/.exec(metaHead);
          const parsedCreated = createdM ? Date.parse(createdM[1]) : Number.NaN;
          const createdMs = Number.isFinite(parsedCreated) ? parsedCreated : Number.isFinite(st.birthtimeMs) && st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
          out.push({ convId, transcriptPath, createdMs, mtimeMs: st.mtimeMs });
        } catch {
        }
      }
    } catch {
    }
    out.sort((a, b) => b.createdMs - a.createdMs);
    return this.agyDirsCache = out;
  }
  matchAgySessionId(r, startMs, endMs, needles) {
    const stored = r.sessionId?.trim() || "";
    if (stored) {
      const directPath = join9(this.homeDir, ".gemini", "antigravity-cli", "brain", stored, ".system_generated", "logs", "transcript.jsonl");
      if (existsSync9(directPath)) return stored;
    }
    if (needles.length === 0) return null;
    const minMs = startMs - 12e4;
    const maxCreatedMs = Number.isFinite(endMs) ? endMs + 12e4 : Number.POSITIVE_INFINITY;
    const candidates = this.listAgyBrainDirs().filter((d) => d.mtimeMs >= minMs && d.createdMs >= minMs && d.createdMs <= maxCreatedMs).sort((a, b) => Math.abs(a.createdMs - startMs) - Math.abs(b.createdMs - startMs)).slice(0, AGY_MAX_DIRS);
    for (const c of candidates) {
      const prefix = this.readPrefixCached(c.transcriptPath, AGY_NEEDLE_BYTES);
      if (needles.some((n) => prefix.includes(n))) return c.convId;
    }
    return null;
  }
  getFileTokens(agent, filePath, size = 0) {
    if (this.tokenCache.has(filePath)) return this.tokenCache.get(filePath) ?? null;
    const val = agent === "claude" ? parseClaudeUsageTokens(filePath) : parseCodexUsageTokens(filePath, size);
    this.tokenCache.set(filePath, val);
    return val;
  }
  matchTranscriptFile(agent, files, r, startMs, endMs, accept) {
    const stored = r.sessionId?.trim() || "";
    if (stored) {
      const exact = files.find((f) => f.sessionId === stored && accept(f));
      if (exact) return { file: exact, verifiedSessionId: stored };
    }
    const needles = collectRoundNeedles(r);
    const maxBytes = agent === "claude" ? CLAUDE_NEEDLE_BYTES : CODEX_NEEDLE_BYTES;
    const inWindow = files.filter((f) => accept(f) && Math.abs(f.startMs - startMs) < MATCH_WINDOW_MS).sort((a, b) => {
      const aAfter = a.startMs >= startMs - 15e3 ? 0 : 1;
      const bAfter = b.startMs >= startMs - 15e3 ? 0 : 1;
      return aAfter - bAfter || Math.abs(a.startMs - startMs) - Math.abs(b.startMs - startMs);
    });
    if (needles.length > 0) {
      const needlePool = inWindow.length > 0 ? inWindow.slice(0, MAX_NEEDLE_CANDIDATES) : files.filter((f) => accept(f) && f.mtimeMs >= startMs - 6e4 && (!Number.isFinite(endMs) || f.startMs <= endMs + 6e4)).sort((a, b) => Math.abs(a.mtimeMs - (Number.isFinite(endMs) ? endMs : startMs)) - Math.abs(b.mtimeMs - (Number.isFinite(endMs) ? endMs : startMs))).slice(0, MAX_NEEDLE_CANDIDATES);
      for (const cand of needlePool) {
        if (this.hasNeedle(cand.path, maxBytes, needles)) {
          return { file: cand, verifiedSessionId: cand.sessionId ?? null };
        }
      }
    }
    const closest = pickClosest(files, startMs, accept);
    if (!closest) return { file: null, verifiedSessionId: null };
    const allowUnverifiedSession = !stored && inWindow.length === 1 && closest.startMs >= startMs - 15e3;
    return { file: closest, verifiedSessionId: allowUnverifiedSession ? closest.sessionId ?? null : null };
  }
  resolveCaseRoundTranscripts(worktreePath, rounds) {
    if (!worktreePath || rounds.length === 0) {
      return { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) };
    }
    const targetNorm = normalizeWorktreePath(worktreePath), seen = /* @__PURE__ */ new Set();
    const sessionByTerminal = /* @__PURE__ */ new Map();
    const roundTokens = [], roundSessionIds = [];
    let total = 0, found = false;
    for (const r of rounds) {
      const ag = r.agent?.trim().toLowerCase(), startMs = Date.parse(r.startedAt);
      const endMs = r.endedAt ? Date.parse(r.endedAt) : Number.NaN;
      const handle = r.terminalHandle?.trim() || "";
      if (!Number.isFinite(startMs)) {
        roundTokens.push(null);
        roundSessionIds.push(handle ? sessionByTerminal.get(handle) ?? null : null);
        continue;
      }
      if (ag === "antigravity") {
        roundTokens.push(null);
        const inherited = handle ? sessionByTerminal.get(handle) ?? null : null;
        const agyId = inherited ?? this.matchAgySessionId(r, startMs, endMs, collectRoundNeedles(r));
        if (agyId && handle) sessionByTerminal.set(handle, agyId);
        roundSessionIds.push(agyId);
        continue;
      }
      if (ag !== "claude" && ag !== "codex") {
        roundTokens.push(null);
        roundSessionIds.push(handle ? sessionByTerminal.get(handle) ?? null : null);
        continue;
      }
      const inheritedSid = handle ? sessionByTerminal.get(handle) ?? null : null;
      if (inheritedSid) {
        roundSessionIds.push(inheritedSid);
        roundTokens.push(null);
        continue;
      }
      const files = ag === "claude" ? this.listClaudeFiles(worktreePath) : [0, -864e5, 864e5].flatMap((dt) => this.listCodexFilesForDate(new Date(startMs + dt)));
      const accept = ag === "claude" ? (f) => f.mtimeMs >= startMs - 6e4 && (!Number.isFinite(endMs) || f.startMs <= endMs + 6e4) : (f) => f.cwdNorm === targetNorm;
      const { file: matched, verifiedSessionId } = this.matchTranscriptFile(ag, files, r, startMs, endMs, accept);
      const resolvedSid = verifiedSessionId;
      if (resolvedSid && handle) sessionByTerminal.set(handle, resolvedSid);
      roundSessionIds.push(resolvedSid);
      if (!matched || seen.has(matched.path)) {
        roundTokens.push(null);
        continue;
      }
      seen.add(matched.path);
      const tok = this.getFileTokens(ag, matched.path, matched.size);
      roundTokens.push(tok);
      if (tok !== null) {
        total += tok;
        found = true;
      }
    }
    return { caseTokens: found ? total : null, roundTokens, roundSessionIds };
  }
  resolveCaseRoundTokens(worktreePath, rounds) {
    const { caseTokens, roundTokens } = this.resolveCaseRoundTranscripts(worktreePath, rounds);
    return { caseTokens, roundTokens };
  }
};

// src/apps/cli/commands/review-helpers.ts
function withV1Store(dbPathOrCtx, fn) {
  const store = new SqliteV1Store(typeof dbPathOrCtx === "string" ? dbPathOrCtx : dbPathOrCtx.v1DbPath ?? defaultV1DbPath());
  try {
    return fn(store);
  } finally {
    store.close();
  }
}
function resolveReviewBaseDetails(repoRoot, headSha, explicitBase, knownBranch) {
  const tryBase = (ref) => {
    try {
      return getMergeBase(repoRoot, ref, headSha);
    } catch {
      return null;
    }
  };
  if (explicitBase) return { baseSha: tryBase(explicitBase), usedRollingParentFallback: false };
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const defaultBranch = resolveDefaultBranch(repoRoot, currentBranch);
  const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
  if (targetRef !== currentBranch) {
    const mb = tryBase(targetRef);
    if (mb && mb !== headSha) return { baseSha: mb, usedRollingParentFallback: false };
  }
  if (targetRef === currentBranch || targetRef === defaultBranch) {
    try {
      return { baseSha: runGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]), usedRollingParentFallback: true };
    } catch {
      return { baseSha: null, usedRollingParentFallback: false };
    }
  }
  return { baseSha: tryBase(targetRef), usedRollingParentFallback: false };
}
var collectRangeChangedFiles = (repoRoot, baseSha, headSha) => parseNumstatZ(runGitRaw(repoRoot, ["diff", "-z", "--numstat", baseSha, headSha]));
function resolveGitTreeBlob(repoRoot, ref, relPath) {
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean).map((seg) => ({ seg, fromSymlink: false }));
  const prefix = [];
  let hops = 0;
  while (parts.length > 0) {
    const { seg, fromSymlink } = parts.shift();
    const fail2 = (reason) => fromSymlink ? { status: "broken", reason } : { status: "absent" };
    if (seg === ".") continue;
    if (seg === "..") {
      if (prefix.length === 0) return { status: "broken", reason: `Symlink escapes repository at ${relPath}` };
      prefix.pop();
      continue;
    }
    const cand = [...prefix, seg].join("/");
    let line = "";
    try {
      line = runGitRaw(repoRoot, ["ls-tree", ref, "--", cand]).trim();
    } catch {
      return fail2(`Broken symlink target ${cand}`);
    }
    if (!line) return fail2(`Broken symlink target ${cand}`);
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return { status: "broken", reason: `Unreadable tree entry at ${cand}` };
    const [, mode, kind, sha] = m;
    if (mode === "120000") {
      if (++hops > 8) return { status: "broken", reason: `Symlink loop at ${relPath}` };
      let linkTarget = "";
      try {
        linkTarget = runGitRaw(repoRoot, ["cat-file", "blob", sha]).trim();
      } catch {
        return { status: "broken", reason: `Unreadable symlink at ${cand}` };
      }
      if (!linkTarget || linkTarget.startsWith("/")) return { status: "broken", reason: `Absolute or empty symlink at ${cand}` };
      parts.unshift(...linkTarget.split("/").filter(Boolean).map((s) => ({ seg: s, fromSymlink: true })));
      continue;
    }
    if (parts.length > 0) {
      if (kind !== "tree") return fail2(`Expected directory at ${cand}`);
      prefix.push(seg);
    } else return kind !== "blob" ? fail2(`Expected blob at ${cand}`) : { status: "found", blobSha: sha };
  }
  return { status: "broken", reason: `Empty path at ${relPath}` };
}
function readGitFileAtRef(repoRoot, ref, relPath) {
  const res = resolveGitTreeBlob(repoRoot, ref, relPath);
  if (res.status !== "found") return res;
  try {
    return { status: "found", raw: runGitRaw(repoRoot, ["cat-file", "blob", res.blobSha]), blobSha: res.blobSha };
  } catch {
    return { status: "broken", reason: `Unable to read blob ${res.blobSha}` };
  }
}
function readPackagedDefaultOverride() {
  const packaged = resolvePackagedAsset("policy", "default.yaml");
  if (packaged && existsSync10(packaged)) return { raw: readFileSync9(packaged, "utf8"), path: packaged };
  const embedded = getEmbeddedDefaultPolicyRaw();
  return embedded !== null ? { raw: embedded, path: EMBEDDED_DEFAULT_POLICY_PATH } : null;
}
function isOwlgateDevCheckoutAtRef(repoRoot, ref) {
  const pkg = readGitFileAtRef(repoRoot, ref, "package.json");
  if (pkg.status !== "found") return false;
  try {
    return JSON.parse(pkg.raw).name === "owlgate";
  } catch {
    return false;
  }
}
function resolveRefPolicyOverrides(repoRoot, ref) {
  let repoPolicyOverride = null, defaultPolicyOverride;
  if (ref) {
    const short = ref.slice(0, 7);
    const repoEntry = readGitFileAtRef(repoRoot, ref, POLICY_REL_PATH);
    if (repoEntry.status === "broken") return { ok: false, path: `${short}:${POLICY_REL_PATH}`, error: `Invalid policy at ${short}: ${repoEntry.reason}` };
    if (repoEntry.status === "found") repoPolicyOverride = { raw: repoEntry.raw, path: `${short}:${POLICY_REL_PATH}` };
    const defEntry = readGitFileAtRef(repoRoot, ref, "policy/default.yaml");
    if (defEntry.status !== "absent" && isOwlgateDevCheckoutAtRef(repoRoot, ref)) {
      if (defEntry.status === "broken") return { ok: false, path: `${short}:policy/default.yaml`, error: `Invalid policy at ${short}: ${defEntry.reason}` };
      defaultPolicyOverride = { raw: defEntry.raw, path: `${short}:policy/default.yaml` };
    } else {
      const packaged = readPackagedDefaultOverride();
      if (!packaged) return { ok: false, path: "policy/default.yaml", error: `Unable to load default policy for commit ${short}` };
      defaultPolicyOverride = packaged;
    }
  } else defaultPolicyOverride = readPackagedDefaultOverride() ?? void 0;
  return { ok: true, loadOverrides: { repoPolicyOverride, ...defaultPolicyOverride ? { defaultPolicyOverride } : {} } };
}
function resolvePolicyForRef(repoRoot, ref, options) {
  const res = resolveRefPolicyOverrides(repoRoot, ref);
  if (!res.ok) return { ok: false, error: res.error, path: res.path };
  const hook = resolvePolicyForHook(repoRoot, { ...options, ...res.loadOverrides });
  return hook.passThrough ? { ok: false, error: hook.notifyBody, path: hook.path, issues: hook.issues } : { ok: true, policy: hook.policy, hook };
}
function readL2RulesRawAtRef(repoRoot, ref) {
  if (ref) {
    const res = readGitFileAtRef(repoRoot, ref, "policy/l2-rules.yaml");
    if (res.status === "found") return res.raw;
    if (res.status === "broken") return `__BROKEN__:${res.reason}`;
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged && existsSync10(packaged) ? readFileSync9(packaged, "utf8") : null;
}
function resolveRefPolicyAndL2Keys(repoRoot, ref) {
  let out = "";
  try {
    out = runGitRaw(repoRoot, ["ls-tree", ref, "--", ".owlgate", "policy", POLICY_REL_PATH, "policy/default.yaml", "policy/l2-rules.yaml"]).trim();
  } catch {
    return null;
  }
  const entries = /* @__PURE__ */ new Map();
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t(.+)$/.exec(line);
    if (m) entries.set(m[4], { mode: m[1], kind: m[2], sha: m[3] });
  }
  const keyFor = (rel) => {
    const dirE = entries.get(rel.split("/")[0]), e = entries.get(rel);
    if (dirE?.mode !== "120000") {
      if (!e) return null;
      if (e.mode !== "120000" && e.kind === "blob") return e.sha;
    }
    const r = resolveGitTreeBlob(repoRoot, ref, rel);
    return r.status === "found" ? r.blobSha : r.status === "broken" ? `broken:${rel}` : null;
  };
  const rawDefaultKey = keyFor("policy/default.yaml");
  const isDev = rawDefaultKey !== null && isOwlgateDevCheckoutAtRef(repoRoot, ref);
  return { policyKey: `${keyFor(POLICY_REL_PATH) ?? "none"}|${isDev ? rawDefaultKey : "packaged:policy"}`, l2Key: keyFor("policy/l2-rules.yaml") ?? "packaged:l2" };
}
function resolvePolicyDiffForRange(repoRoot, baseSha, targetRef, workingCopyPolicy, options) {
  if (baseSha && targetRef !== null) {
    const prevK = resolveRefPolicyAndL2Keys(repoRoot, baseSha), nextK = resolveRefPolicyAndL2Keys(repoRoot, targetRef);
    if (prevK && nextK && prevK.policyKey === nextK.policyKey && prevK.l2Key === nextK.l2Key) return void 0;
  }
  const prevRes = resolvePolicyForRef(repoRoot, baseSha, { ...options, allowHistoricalPolicyFields: true });
  const prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
  if (targetRef !== null) {
    const nextRes = resolvePolicyForRef(repoRoot, targetRef, options);
    if (!nextRes.ok) return void 0;
    if (!prevRes.ok) return { previous: nextRes.policy, next: nextRes.policy, l2RulesRemovedOrWeakened: true };
    return { previous: prevRes.policy, next: nextRes.policy, ...prevL2 !== readL2RulesRawAtRef(repoRoot, targetRef) ? { l2RulesRemovedOrWeakened: true } : {} };
  }
  if (!workingCopyPolicy) return void 0;
  if (!prevRes.ok) return { previous: workingCopyPolicy, next: workingCopyPolicy, l2RulesRemovedOrWeakened: true };
  const workingL2Path = join10(repoRoot, "policy", "l2-rules.yaml");
  const nextL2 = existsSync10(workingL2Path) ? readFileSync9(workingL2Path, "utf8") : readL2RulesRawAtRef(repoRoot, null);
  const norm = (s) => s === null ? null : s.replace(/\r\n/g, "\n");
  return { previous: prevRes.policy, next: workingCopyPolicy, ...norm(prevL2) !== norm(nextL2) ? { l2RulesRemovedOrWeakened: true } : {} };
}

// src/apps/cli/commands/guidance-cmd.ts
var DISPLAY_NAMES = { claude: "Claude", antigravity: "Antigravity", codex: "Codex", opencode: "OpenCode" };
var STATE_LABELS = {
  active: "\u5DF2\u751F\u6548",
  paused_by_switch: "\u5DF2\u5173\u95ED",
  not_installed: "\u672A\u5B89\u88C5",
  partial: "\u90E8\u5206\u751F\u6548",
  needs_trust: "\u5F85\u786E\u8BA4\u4FE1\u4EFB",
  disabled_by_user: "\u5DF2\u88AB\u7981\u7528",
  unsupported: "\u6682\u4E0D\u652F\u6301"
};
function discoverInstalledAgents(opts) {
  const fromOrca = opts?.installedAgents ?? listInstalledOrcaAgents();
  if (fromOrca.length > 0) {
    const seen = /* @__PURE__ */ new Set(), out = [];
    for (const a of fromOrca) {
      const norm = normalizeGuidanceAgentId(a.id);
      if (!seen.has(norm)) {
        seen.add(norm);
        out.push({ id: norm, name: a.name || norm });
      }
    }
    return out;
  }
  return [
    ...discoverClaudeSettingsPaths(opts).length ? [{ id: "claude", name: DISPLAY_NAMES.claude }] : [],
    ...discoverAntigravityHookPaths(opts).length ? [{ id: "antigravity", name: DISPLAY_NAMES.antigravity }] : [],
    ...discoverCodexHookLocations(opts).present ? [{ id: "codex", name: DISPLAY_NAMES.codex }] : [],
    ...discoverOpenCodePluginPaths(opts).length ? [{ id: "opencode", name: DISPLAY_NAMES.opencode }] : []
  ];
}
function buildGuidanceStatus(opts) {
  const guidanceEnabled = readRemindDbState(opts?.v1DbPath ?? defaultV1DbPath(), {})?.guidanceSetting !== "0";
  const agents = discoverInstalledAgents(opts).map((a) => {
    const id = normalizeGuidanceAgentId(a.id);
    return isSupportedGuidanceAgent(id) ? summarizeAgentGuidanceStatus({ id, name: a.name || DISPLAY_NAMES[id], guidanceEnabled, configPaths: inspectClientGuidanceHooks(id, { ...opts, agentInstalled: true }) }) : summarizeAgentGuidanceStatus({ id, name: a.name, guidanceEnabled, configPaths: [] });
  });
  return { enabled: guidanceEnabled, agents };
}
var formatStatusText = (s) => `${[
  `OwlGate \u81EA\u52A8\u63D0\u9192\uFF1A${s.enabled ? "\u5DF2\u5F00\u542F" : "\u5DF2\u5173\u95ED"}`,
  ...s.agents.length === 0 ? ["  (\u672A\u68C0\u6D4B\u5230\u5DF2\u5B89\u88C5 Agent)"] : s.agents.map((a) => `  - ${a.name} (${a.id}): ${STATE_LABELS[a.state]} \xB7 ${a.reason}${a.actionHint ? ` \u2014 ${a.actionHint}` : ""}`)
].join("\n")}
`;
async function handleGuidance(args, ctx, extraOpts) {
  const sub = (args.positionals[1] ?? "status").toLowerCase(), dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const baseOpts = { v1DbPath: dbPath, ...ctx.env ? { env: ctx.env } : {}, ...extraOpts ?? {} };
  let cached = null;
  const getAgents = () => cached ??= discoverInstalledAgents(baseOpts);
  const setGuidance = (val) => withV1Store(dbPath, (s) => s.setSetting("guidance", val));
  const render = (extra = {}, warnings, extraLines = []) => {
    const status = buildGuidanceStatus({ ...baseOpts, installedAgents: getAgents() });
    return { ...okOutput("guidance", { ...extra, ...status }, warnings), plainText: `${formatStatusText(status)}${extraLines.length ? `${extraLines.join("\n")}
` : ""}` };
  };
  if (sub === "status") return render();
  if (sub === "on" || sub === "off") {
    setGuidance(sub === "on" ? "1" : "0");
    return render({ action: sub });
  }
  if (sub === "install" || sub === "uninstall") {
    const explicit = stringFlag(args.flags, "agent");
    let targets;
    if (explicit !== void 0) {
      const norm = normalizeGuidanceAgentId(explicit);
      if (!isSupportedGuidanceAgent(norm)) return errorOutput("guidance", "UNSUPPORTED_AGENT", `\u4E0D\u652F\u6301\u7684 Agent "${explicit}"\u3002\u5F53\u524D\u652F\u6301\uFF1A${SUPPORTED_GUIDANCE_AGENTS.join(", ")}\u3002`, 2);
      targets = [norm];
    } else targets = getAgents().map((a) => normalizeGuidanceAgentId(a.id)).filter((id) => isSupportedGuidanceAgent(id));
    const updatedPaths = [], warnings = [];
    let preservedInertSlots = 0, codexTrust;
    for (const id of targets) {
      const r = sub === "install" ? installClientGuidanceHooks(id, baseOpts) : uninstallClientGuidanceHooks(id, baseOpts);
      updatedPaths.push(...r.updatedPaths);
      preservedInertSlots += r.preservedInertSlots;
      warnings.push(...r.warnings);
      if (r.codexPending) codexTrust = await trustInstalledCodexHooks(r.codexPending, baseOpts);
    }
    if (targets.length === 0) warnings.push(`\u5F53\u524D\u4E3B\u673A\u672A\u68C0\u6D4B\u5230\u652F\u6301\u81EA\u52A8\u63D0\u9192\u7684\u5DF2\u5B89\u88C5 Agent\uFF0C\u672A${sub === "install" ? "\u5199\u5165" : "\u4FEE\u6539"}\u4EFB\u4F55\u5BA2\u6237\u7AEF\u914D\u7F6E\u3002`);
    else if (sub === "install") setGuidance("1");
    return render(
      { action: sub, targets, updatedPaths, preservedInertSlots, ...codexTrust ? { codexTrust } : {} },
      warnings,
      [...updatedPaths.length ? [`\u5DF2\u66F4\u65B0\uFF1A${updatedPaths.join("\u3001")}`] : [], ...codexTrust ? formatCodexTrustReceipt(codexTrust) : [], ...warnings.map((w) => `\u6CE8\u610F\uFF1A${w}`)]
    );
  }
  return errorOutput("guidance", "INVALID_SUBCOMMAND", `\u672A\u77E5\u5B50\u547D\u4EE4 "${sub}"\u3002\u7528\u6CD5\uFF1Aowlgate guidance <install|uninstall|on|off|status> [--agent <claude|antigravity|codex|opencode>]`, 2);
}

// src/apps/plugin/diagnostics.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var MAX_DETAIL_CHARS = 600;
var SENSITIVE_WORDS = "TOKEN|SECRET|PASSWORD|PASSWD|API[-_]?KEY|PRIVATE[-_]?KEY|ACCESS[-_]?KEY|AUTH[-_]?KEY|CREDENTIAL|COOKIE|SESSION[-_]?ID|AUTHORIZATION";
var SENSITIVE_KEY_RE = new RegExp(`(?:${SENSITIVE_WORDS})`, "i");
var KV_PREFIX = `(?:["'])?[A-Za-z0-9_-]*(?:${SENSITIVE_WORDS})[A-Za-z0-9_-]*(?:["'])?\\s*[:=]\\s*`;
var LINE_HEADER_NAME = "(?:Proxy-)?Authorization|(?:Set-)?Cookie|X-API-Key|X-Auth-Token|X-Access-Token";
var SECRET_PATTERNS = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED_GH_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_GH_PAT]"],
  [/\bglpat-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_GL_TOKEN]"],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_API_KEY]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED_SLACK_TOKEN]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  [/([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+(@)/gi, "$1[REDACTED]$2"],
  [new RegExp(`(${KV_PREFIX})(["'])(?:\\\\.|(?!\\2)[^\\\\])*\\2`, "gi"), "$1$2[REDACTED]$2"],
  [/(\b(?:Bearer|Basic|Digest|Negotiate|NTLM|Token|AWS4-HMAC-SHA256)\s+)[^\s"',;}\r\n]+/gi, "$1[REDACTED]"],
  [new RegExp(`(\\b(?:${LINE_HEADER_NAME})\\s*[:=]\\s*)(?:(?:["'])\\[REDACTED\\](?:["'])\\s*;[^\\r\\n]*|(?!["'])[^\\r\\n]+)`, "gi"), "$1[REDACTED]"],
  [new RegExp(`([?&][A-Za-z0-9_-]*(?:${SENSITIVE_WORDS})[A-Za-z0-9_-]*=)[^&\\s"'#]+`, "gi"), "$1[REDACTED]"],
  [new RegExp(`(${KV_PREFIX})[^\\s"',;}\\]]+`, "gi"), "$1[REDACTED]"]
];
var applySecretPatterns = (raw) => SECRET_PATTERNS.reduce((out, [re, rep]) => out.replace(re, rep), raw);
function redactStructuredJsonStrings(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return raw;
  try {
    const scrub = (node, sens = false) => Array.isArray(node) ? node.map((item) => scrub(item, sens)) : node && typeof node === "object" ? Object.fromEntries(Object.entries(node).map(([k, v]) => {
      const s = sens || SENSITIVE_KEY_RE.test(k);
      return [k, s && typeof v === "string" ? "[REDACTED]" : scrub(v, s)];
    })) : typeof node === "string" ? sens ? "[REDACTED]" : applySecretPatterns(node) : node;
    return JSON.stringify(scrub(JSON.parse(trimmed)));
  } catch {
    return raw;
  }
}
var redactSecrets = (raw) => applySecretPatterns(redactStructuredJsonStrings(raw));
var sanitizeLogDetail = (raw, maxChars = MAX_DETAIL_CHARS) => {
  const cleaned = redactSecrets(raw).replace(/\s+/g, " ").trim();
  return cleaned.length <= maxChars ? cleaned : `${cleaned.slice(0, maxChars - 1)}\u2026`;
};
var DiagnosticRingBuffer = class {
  entries = [];
  maxEntries;
  constructor(maxEntries = 150) {
    this.maxEntries = Math.max(10, maxEntries);
  }
  seed(initial) {
    this.entries = initial.filter((e) => e && typeof e.at === "string" && typeof e.event === "string" && typeof e.detail === "string").map((e) => ({ ...e, detail: sanitizeLogDetail(e.detail) })).slice(-this.maxEntries);
  }
  record(input) {
    const entry = {
      at: input.at ?? (/* @__PURE__ */ new Date()).toISOString(),
      level: input.level,
      source: input.source,
      event: input.event,
      ...input.hostId ? { hostId: input.hostId } : {},
      ...input.durationMs !== void 0 ? { durationMs: Math.max(0, Math.round(input.durationMs)) } : {},
      detail: sanitizeLogDetail(input.detail)
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
    return entry;
  }
  list() {
    return [...this.entries];
  }
  clear() {
    this.entries = [];
  }
  clearHost(hostId) {
    this.entries = this.entries.filter((e) => Boolean(e.hostId && e.hostId !== hostId));
  }
};
function formatDiagnosticReport(meta) {
  const lines = meta.entries.map((e) => {
    const ctx = [e.hostId, e.durationMs !== void 0 ? `${e.durationMs}ms` : void 0].filter(Boolean);
    return `${e.at} [${e.level.toUpperCase().padEnd(5, " ")}] [${e.source}] ${e.event}${ctx.length ? ` (${ctx.join(", ")})` : ""}: ${sanitizeLogDetail(e.detail)}`;
  });
  return [
    "=== OwlGate Diagnostics ===",
    `Generated: ${meta.generatedAt}`,
    `Plugin: v${meta.pluginVersion}`,
    `Runtime: ${meta.platform} (Node ${meta.nodeVersion})`,
    `Active Host: ${meta.activeHostId} (CLI=${meta.cliVersion ?? "unknown"})`,
    `Hosts: ${redactSecrets(meta.hostsSummary || "none")}`,
    ...meta.localCliPath ? [`CLI Path: ${redactSecrets(meta.localCliPath)}`] : [],
    ...meta.connection ? [`Connection: ${redactSecrets(meta.connection)}`] : [],
    "",
    `--- Events (${meta.entries.length}) ---`,
    ...lines.length > 0 ? lines : ["(no events recorded)"],
    ""
  ].join("\n");
}
function computeMedianMs(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? Math.round(s[m]) : Math.round((s[m - 1] + s[m]) / 2);
}
var HostTimingTracker = class {
  maxPerHost;
  byHost = /* @__PURE__ */ new Map();
  constructor(maxPerHost = 20) {
    this.maxPerHost = Math.max(1, maxPerHost);
  }
  record(hostId, sample) {
    let e = this.byHost.get(hostId);
    if (!e) this.byHost.set(hostId, e = { samples: [], lastRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null });
    const dur = Math.max(0, Math.round(sample.durationMs));
    if (sample.transport) e.lastTransport = sample.transport;
    if (sample.ok) {
      e.samples.push(dur);
      if (e.samples.length > this.maxPerHost) e.samples.splice(0, e.samples.length - this.maxPerHost);
      e.lastRoundTripMs = dur;
      e.lastOkAt = sample.atMs;
      e.lastError = null;
      if (sample.spawns !== null) e.spawnsPerCall = sample.spawns;
    } else e.lastError = sample.error ? sanitizeLogDetail(sample.error) : "\u8FDE\u63A5\u5931\u8D25";
  }
  snapshot(hostId, meta = {}) {
    const e = this.byHost.get(hostId);
    const transport = e?.lastTransport ?? meta.transport;
    return {
      lastRoundTripMs: e?.lastRoundTripMs ?? null,
      medianRoundTripMs: e ? computeMedianMs(e.samples) : null,
      lastOkAt: e?.lastOkAt ?? null,
      lastError: e?.lastError ?? null,
      spawnsPerCall: e?.spawnsPerCall ?? null,
      platform: meta.platform ?? null,
      ...transport ? { transport } : {}
    };
  }
};

// src/apps/plugin/host-capabilities.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
function hasHostMethod(host, method, opts = {}) {
  if (!host) return false;
  if (typeof host.has !== "function") return opts.defaultIfMissing ?? true;
  return Boolean(host.has(method));
}
function supportsHostApiMinor(api, minMinor) {
  if (!api) return true;
  return api.major > 1 || api.major === 1 && api.minor >= minMinor;
}
function deriveStatusBarUpdate(snap) {
  const base = { id: "owlgate", icon: "gauge" };
  if (!snap) {
    return {
      ...base,
      text: "OwlGate",
      tone: "neutral",
      tooltip: "OwlGate\uFF1A\u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F"
    };
  }
  const currentHost = snap.hosts.find((h) => h.hostId === snap.hostId);
  const hostLabel = currentHost?.label ?? (snap.hostId === "local" ? "\u672C\u5730" : snap.hostId.replace(/^env:/, ""));
  if (snap.cliMissing) {
    return {
      ...base,
      text: "OwlGate \xB7 \u672A\u8FDE\u63A5",
      tone: "danger",
      tooltip: `OwlGate\uFF08${hostLabel}\uFF09\uFF1ACLI \u672A\u5B89\u88C5 \u2014 \u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F`
    };
  }
  const isOffline = Boolean(snap.dataStale || currentHost?.stale);
  if (isOffline) {
    return {
      ...base,
      text: "OwlGate \xB7 \u5DF2\u79BB\u7EBF",
      tone: "warning",
      tooltip: `OwlGate\uFF08${hostLabel}\uFF09\uFF1A\u4E3B\u673A\u5DF2\u79BB\u7EBF \u2014 \u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F`
    };
  }
  let humanCount = 0;
  let runningCount = 0;
  for (const p of snap.pipelines ?? []) {
    if (p.state === "human") humanCount += 1;
    else if (p.state === "running") runningCount += 1;
  }
  if (humanCount > 0) {
    return {
      ...base,
      text: humanCount > 1 ? `OwlGate \xB7 ${humanCount} \u9700\u4EBA\u5DE5` : "OwlGate \xB7 \u9700\u4EBA\u5DE5",
      tone: "danger",
      tooltip: `OwlGate\uFF08${hostLabel}\uFF09\uFF1A${humanCount} \u4E2A\u5DE5\u4F5C\u533A\u9700\u4EBA\u5DE5\u5904\u7406 \u2014 \u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F`
    };
  }
  if (runningCount > 0) {
    return {
      ...base,
      text: runningCount > 1 ? `OwlGate \xB7 ${runningCount} \u8FDB\u884C\u4E2D` : "OwlGate \xB7 \u8FDB\u884C\u4E2D",
      tone: "neutral",
      tooltip: `OwlGate\uFF08${hostLabel}\uFF09\uFF1A${runningCount} \u4E2A\u95E8\u7981\u6B63\u5728\u8FD0\u884C \u2014 \u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F`
    };
  }
  if (snap.paused) {
    return {
      ...base,
      text: "OwlGate \xB7 \u5DF2\u6682\u505C",
      tone: "warning",
      tooltip: `OwlGate\uFF08${hostLabel}\uFF09\uFF1A\u5DF2\u6682\u505C\u65B0\u7684\u6D3E\u53D1 \u2014 \u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F`
    };
  }
  if (snap.presence === "resting") {
    return {
      ...base,
      text: "OwlGate \xB7 \u6258\u7BA1\u4E2D",
      tone: "neutral",
      tooltip: `OwlGate\uFF08${hostLabel}\uFF09\uFF1A\u4F11\u606F\u6258\u7BA1\u4E2D \u2014 \u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F`
    };
  }
  return {
    ...base,
    text: "OwlGate",
    tone: "neutral",
    tooltip: `OwlGate\uFF08${hostLabel}\uFF09\uFF1A\u8FD0\u884C\u4E2D \u2014 \u70B9\u51FB\u5207\u6362\u4FA7\u8FB9\u680F`
  };
}
function parsePosixPath(normalized) {
  let root = "";
  let isWinDrive = false;
  let rest = normalized;
  if (/^[A-Za-z]:\//.test(rest)) {
    root = `${rest[0].toLowerCase()}:/`;
    isWinDrive = true;
    rest = rest.slice(3);
  } else if (/^[A-Za-z]:/.test(rest)) {
    return null;
  } else if (rest.startsWith("//")) {
    root = "//";
    rest = rest.slice(2);
  } else if (rest.startsWith("/")) {
    root = "/";
    rest = rest.slice(1);
  }
  const segments = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return { root, isWinDrive, segments };
}
function normalizeFindingPathForEditor(worktreePath, rawFile) {
  if (typeof rawFile !== "string" || /[\x00-\x1f\x7f]/.test(rawFile)) return null;
  const trimmed = rawFile.trim();
  if (!trimmed) return null;
  const fileParsed = parsePosixPath(trimmed.replace(/\\/g, "/"));
  if (!fileParsed) return null;
  if (fileParsed.root !== "") {
    if (typeof worktreePath !== "string" || /[\x00-\x1f\x7f]/.test(worktreePath)) return null;
    const wtTrimmed = worktreePath.trim();
    if (!wtTrimmed) return null;
    const wtParsed = parsePosixPath(wtTrimmed.replace(/\\/g, "/"));
    if (!wtParsed || wtParsed.root !== fileParsed.root) return null;
    if (fileParsed.segments.length <= wtParsed.segments.length) return null;
    for (let i = 0; i < wtParsed.segments.length; i += 1) {
      const a = fileParsed.segments[i];
      const b = wtParsed.segments[i];
      const eq = fileParsed.isWinDrive ? a.toLowerCase() === b.toLowerCase() : a === b;
      if (!eq) return null;
    }
    const relative = fileParsed.segments.slice(wtParsed.segments.length);
    return relative.length > 0 ? relative.join("/") : null;
  }
  return fileParsed.segments.length > 0 ? fileParsed.segments.join("/") : null;
}

// src/apps/plugin/host-key.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var PAIRED_ENV_PREFIX = "env:";
function toHostKey(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || trimmed === "local") return "local";
  if (trimmed.startsWith(PAIRED_ENV_PREFIX)) {
    const envName = trimmed.slice(PAIRED_ENV_PREFIX.length).trim();
    return envName ? `${PAIRED_ENV_PREFIX}${envName}` : "local";
  }
  return "local";
}
function parseHostKey(raw) {
  const key = toHostKey(raw);
  if (key.startsWith(PAIRED_ENV_PREFIX)) {
    return { kind: "paired", raw: key, envName: key.slice(PAIRED_ENV_PREFIX.length) };
  }
  return { kind: "local", raw: "local" };
}
function hostKeyLabel(raw) {
  const parsed = parseHostKey(raw);
  return parsed.kind === "local" ? "\u672C\u5730" : parsed.envName;
}

// src/apps/plugin/hook.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { existsSync as existsSync13 } from "node:fs";

// src/apps/shared/review-gate.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { existsSync as existsSync12 } from "node:fs";

// src/apps/shared/clean-sync.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var isRenamedWorktreeLineage = (repoRoot, c, headSha) => Boolean(headSha && c.branch && c.branch !== "HEAD" && c.lastReviewedSha && !localBranchExists(repoRoot, c.branch) && isCommitAncestor(repoRoot, c.lastReviewedSha, headSha));
var isEffective = (c) => !(c.status === "error" && !c.lastReviewedSha);
function findEffectiveLatestReviewCase(store, repoRoot, q) {
  const byBr = store.listCases({ role: "reviewer", kind: "review", repo: q.repo, branch: q.branch, limit: 10 }).find(isEffective);
  if (byBr || !q.worktreePath) return byBr ?? null;
  const byWt = store.listCases({ role: "reviewer", kind: "review", repo: q.repo, worktreePath: q.worktreePath, limit: 10 }).find(isEffective);
  return byWt && isRenamedWorktreeLineage(repoRoot, byWt, q.headSha) ? byWt : null;
}
function parseRawDiffZ(raw) {
  if (!raw) return [];
  const t = raw.split("\0"), out = [];
  for (let i = 0; i + 1 < t.length; i += 2) {
    const meta = t[i], path = t[i + 1];
    if (!meta || !path) continue;
    const p = (meta.startsWith(":") ? meta.slice(1) : meta).trim().split(/\s+/);
    if (p.length >= 5) out.push({ path, oldMode: p[0], newMode: p[1], oldBlob: p[2], newBlob: p[3], status: p[4] });
  }
  return out;
}
function parseBinaryPathsFromNumstatZ(raw) {
  const out = /* @__PURE__ */ new Set();
  for (const e of raw ? raw.split("\0") : []) {
    const p = e.split("	");
    if (p.length >= 3 && p[0] === "-" && p[1] === "-") {
      const f = p.slice(2).join("	");
      if (f) out.add(f);
    }
  }
  return out;
}
var rawDiffZ = (repoRoot, a, b) => parseRawDiffZ(runGitRaw(repoRoot, ["diff", "--no-renames", "--no-ext-diff", "--raw", "-z", a, b]));
function findCleanSyncPassedCase(input) {
  try {
    if (input.riskTier === "L2" || input.usedRollingParentFallback || input.hasExplicitBase || !input.branch || input.branch === "HEAD") return null;
    const latest = findEffectiveLatestReviewCase(input.store, input.repoRoot, {
      repo: input.repo,
      branch: input.branch,
      ...input.worktreePath ? { worktreePath: input.worktreePath } : {},
      headSha: input.headSha
    });
    if (!latest || latest.status !== "pass" || !latest.baseSha || !latest.lastReviewedSha || latest.lastReviewedSha === input.headSha) return null;
    if (!isCommitAncestor(input.repoRoot, latest.baseSha, input.baseSha) || !isCommitAncestor(input.repoRoot, input.baseSha, input.headSha)) return null;
    const gitDiff = (flags, a, b) => runGitRaw(input.repoRoot, ["diff", "--no-renames", "--no-ext-diff", ...flags, a, b]);
    const prevRaw = rawDiffZ(input.repoRoot, latest.baseSha, latest.lastReviewedSha);
    const currRaw = rawDiffZ(input.repoRoot, input.baseSha, input.headSha);
    const upstreamRaw = latest.baseSha === input.baseSha ? [] : rawDiffZ(input.repoRoot, latest.baseSha, input.baseSha);
    if (latest.baseSha !== input.baseSha && isCommitAncestor(input.repoRoot, latest.lastReviewedSha, input.headSha) && tryGetCommitMergeBase(input.repoRoot, latest.lastReviewedSha, input.baseSha) === latest.baseSha) {
      const mt = runMergeTreeWriteTree(input.repoRoot, latest.lastReviewedSha, input.baseSha);
      if (mt.ok) {
        const mc = evaluateMergeTreeCleanSync({
          prevRaw,
          currRaw,
          upstreamRaw,
          conflictedPaths: mt.conflictedPaths,
          postMergeDiffRaw: rawDiffZ(input.repoRoot, mt.treeOid, input.headSha)
        });
        if (mc.ok) return { passedCase: latest, sourceFileCount: mc.sourceFileCount, reason: mc.reason };
        if (mc.reason !== "generated_only_requires_blob_check") return null;
      }
    }
    const bin = (a, b) => parseBinaryPathsFromNumstatZ(gitDiff(["-z", "--numstat"], a, b));
    const check = canCarryForwardCleanSync({
      prevRaw,
      currRaw,
      upstreamRaw,
      prevUnifiedDiff: gitDiff(["-U3"], latest.baseSha, latest.lastReviewedSha),
      currUnifiedDiff: gitDiff(["-U3"], input.baseSha, input.headSha),
      binaryPaths: /* @__PURE__ */ new Set([...bin(latest.baseSha, latest.lastReviewedSha), ...bin(input.baseSha, input.headSha)])
    });
    return check.ok ? { passedCase: latest, sourceFileCount: check.sourceFileCount, reason: check.reason } : null;
  } catch {
    return null;
  }
}

// src/apps/shared/review-gate.ts
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var EMPTY_L2 = { version: 1, path_globs: [], command_patterns: [], change_types: [] };
var denyMsg = (headSha) => `owlgate: HEAD ${headSha.slice(0, 7)} \u8FD8\u6CA1\u6709\u901A\u8FC7 Reviewer\u3002\u8FD0\u884C \`owlgate review\` \u5BA1\u67E5\uFF1B\u5982\u9700\u8DF3\u8FC7\uFF0C\u8FD0\u884C \`owlgate review --skip --reason "<\u539F\u56E0>"\`\u3002`;
var retiredKeyDenyMsg = (policyPath, key) => {
  const p = policyPath ?? ".owlgate/policy.yaml";
  return key === "enforce" ? `owlgate: \u7B56\u7565\u6587\u4EF6 ${p} \u4F7F\u7528\u4E86\u5DF2\u79FB\u9664\u7684\u914D\u7F6E\u952E \`enforce\`\uFF0C\u5DF2\u62E6\u622A\u3002\u8BF7\u624B\u52A8\u5220\u9664\u8BE5\u884C\u540E\u91CD\u65B0\u5BA1\u67E5\uFF08\u5355\u6B21\u8DF3\u8FC7\u8BF7\u8FD0\u884C \`owlgate review --skip --reason "<\u539F\u56E0>"\`\uFF09\u3002` : `owlgate: \u7B56\u7565\u6587\u4EF6 ${p} \u4F7F\u7528\u4E86\u5DF2\u79FB\u9664\u7684\u914D\u7F6E\u952E \`review.reviewer_family\`\uFF0C\u5DF2\u62E6\u622A\u3002\u8BF7\u8FC1\u79FB\u4E3A \`cross_family.reviewer\` \u540E\u91CD\u65B0\u5BA1\u67E5\u3002`;
};
function buildGlobalNotice(p) {
  const titles = [], bodies = [];
  const push = (t, b) => {
    titles.push(t);
    bodies.push(b);
  };
  if (p.globalWarning) push(p.globalWarning.notifyTitle, p.globalWarning.notifyBody);
  if (p.inheritedRepoWarning) push(p.inheritedRepoWarning.notifyTitle, p.inheritedRepoWarning.notifyBody);
  if (p.globalRelaxations.length > 0) {
    const gp = p.layers.global ?? "\u5168\u5C40 policy.yaml";
    push("owlgate: \u5168\u5C40\u7B56\u7565\u5DF2\u653E\u5BBD\u9ED8\u8BA4\u95E8\u7981", `\u5168\u5C40\u7B56\u7565 ${gp} \u5305\u542B\u653E\u5BBD\u9879\uFF1A${p.globalRelaxations.join("\uFF1B")}`);
  }
  if (p.inheritedRepoRelaxations?.length) {
    push("owlgate: \u4E3B\u4ED3\u7B56\u7565\u5DF2\u653E\u5BBD\u9ED8\u8BA4\u95E8\u7981", `\u7EE7\u627F\u7684\u4E3B\u4ED3\u7B56\u7565 ${p.layers.repo ?? "\u4E3B\u4ED3 .owlgate/policy.yaml"} \u5305\u542B\u653E\u5BBD\u9879\uFF1A${p.inheritedRepoRelaxations.join("\uFF1B")}`);
  }
  return bodies.length === 0 ? null : { notifyTitle: titles.length === 1 ? titles[0] : "owlgate: \u7B56\u7565\u544A\u8B66\uFF08\u591A\u5C42\u751F\u6548\uFF09", notifyBody: bodies.join("\n") };
}
function loadPackagedOrEmptyL2() {
  const p = resolvePackagedAsset("policy", "l2-rules.yaml");
  if (p && existsSync12(p)) {
    try {
      return loadL2RulesFromYaml(p);
    } catch {
    }
  }
  return EMPTY_L2;
}
function loadL2RulesForGate(repoRoot, headSha, useTarget) {
  if (!useTarget) {
    try {
      return { l2Rules: loadBundledL2Rules(repoRoot), relaxed: false };
    } catch {
      return { l2Rules: loadPackagedOrEmptyL2(), relaxed: true };
    }
  }
  const entry = readGitFileAtRef(repoRoot, headSha, "policy/l2-rules.yaml");
  if (entry.status !== "found") return { l2Rules: loadPackagedOrEmptyL2(), relaxed: entry.status === "broken" };
  try {
    return { l2Rules: parseL2RulesYaml(entry.raw, `${headSha.slice(0, 7)}:policy/l2-rules.yaml`), relaxed: false };
  } catch {
    return { l2Rules: loadPackagedOrEmptyL2(), relaxed: true };
  }
}
function evaluateLocalReviewGate(input) {
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 100) / 100;
  let store = null;
  try {
    const repoRoot = resolveRepoRoot(input.repoRoot);
    const revOut = runGit(repoRoot, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]).split(/\r?\n/);
    const headSha = input.targetHeadSha ?? (revOut[0]?.trim() || runGit(repoRoot, ["rev-parse", "HEAD"]));
    const useTarget = Boolean(input.targetHeadSha);
    const branch = input.targetBranch ?? (revOut[1]?.trim() || resolveCurrentBranch(repoRoot));
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const dbPath = input.v1DbPath ?? defaultV1DbPath();
    const openStore = () => store ?? (dbPath !== ":memory:" && !existsSync12(dbPath) ? null : store = new SqliteV1Store(dbPath));
    const policyOpts = input.env ? { env: input.env } : void 0;
    let hookPol;
    if (useTarget) {
      const refPol = resolvePolicyForRef(repoRoot, headSha, policyOpts);
      if (!refPol.ok) {
        const retiredKey = findRetiredPolicyKeyIssue(refPol.issues ?? []);
        if (retiredKey) {
          const msg = retiredKeyDenyMsg(refPol.path, retiredKey);
          return { decision: "deny", reason: "policy_config_error", headSha, denyMessage: msg, notifyTitle: "owlgate: \u7B56\u7565\u542B\u5DF2\u79FB\u9664\u914D\u7F6E\u952E\uFF08\u5DF2\u62E6\u622A\uFF09", notifyBody: msg, elapsedMs: elapsed() };
        }
        return { decision: "allow", reason: "policy_config_error", notifyTitle: "owlgate: \u7B56\u7565\u914D\u7F6E\u65E0\u6548\uFF08\u653E\u884C\uFF09", notifyBody: refPol.error, elapsedMs: elapsed() };
      }
      hookPol = refPol.hook;
    } else {
      const res = resolvePolicyForHook(repoRoot, policyOpts);
      if (res.passThrough) {
        const retiredKey = findRetiredPolicyKeyIssue(res.issues);
        if (retiredKey) {
          const msg = retiredKeyDenyMsg(res.path, retiredKey);
          return { decision: "deny", reason: "policy_config_error", headSha, denyMessage: msg, notifyTitle: "owlgate: \u7B56\u7565\u542B\u5DF2\u79FB\u9664\u914D\u7F6E\u952E\uFF08\u5DF2\u62E6\u622A\uFF09", notifyBody: msg, elapsedMs: elapsed() };
        }
        return { decision: "allow", reason: "policy_config_error", notifyTitle: res.notifyTitle, notifyBody: res.notifyBody, elapsedMs: elapsed() };
      }
      hookPol = res;
    }
    const effectivePolicy = hookPol.policy;
    const globalNotice = buildGlobalNotice(hookPol);
    const allow = (reason, extra = {}) => ({ decision: "allow", reason, headSha, ...globalNotice ?? {}, ...extra, elapsedMs: elapsed() });
    const st0 = openStore();
    if (st0) {
      const latest = st0.findLatestCase({ role: "reviewer", kind: "review", repo, branch }) ?? st0.findLatestCase({ role: "reviewer", kind: "review", worktreePath: normalizeWorktreePath(repoRoot) });
      if (latest?.lastReviewedSha === headSha) {
        let passed = latest.status === "pass";
        if (!passed && latest.status === "skipped") {
          try {
            const p = JSON.parse(st0.getRound(latest.caseId, latest.round)?.result ?? "");
            passed = p.skipped === true && p.policySkip !== true;
          } catch {
          }
        }
        if (passed) return allow("head_reviewed");
      }
    }
    let baseSha = null, diffBaseTree = null;
    let branchBaseDetails;
    if (input.targetBaseSha) {
      try {
        baseSha = diffBaseTree = runGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]);
      } catch {
      }
    } else if (input.isNewRemoteRef) {
      const remote = input.targetRemote?.trim();
      if (remote) {
        let configured = false;
        try {
          configured = runGit(repoRoot, ["config", "--get", `remote.${remote}.url`]).length > 0;
        } catch {
        }
        if (configured) {
          for (const cand of [`refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/${resolveDefaultBranch(repoRoot, branch)}`]) {
            try {
              const mb = getMergeBase(repoRoot, cand, headSha);
              if (mb) {
                baseSha = mb;
                break;
              }
            } catch {
            }
          }
        }
      }
      diffBaseTree = baseSha ?? EMPTY_TREE_SHA;
    } else {
      branchBaseDetails = resolveReviewBaseDetails(repoRoot, headSha, void 0, branch);
      baseSha = diffBaseTree = branchBaseDetails.baseSha;
    }
    let gateRelaxed = false, policyDiffChecked = false;
    let lazyGlob = null;
    const ensurePolicyDiff = () => {
      if (policyDiffChecked || !diffBaseTree) return;
      policyDiffChecked = true;
      const pd = resolvePolicyDiffForRange(repoRoot, baseSha, headSha, void 0, policyOpts);
      if (pd && detectPolicyRelaxation(pd, lazyGlob ?? new PicomatchGlobMatcher()).length > 0) gateRelaxed = true;
    };
    if (diffBaseTree) {
      const changedFiles = collectRangeChangedFiles(repoRoot, diffBaseTree, headSha);
      const glob = lazyGlob = new PicomatchGlobMatcher();
      const { l2Rules, relaxed } = loadL2RulesForGate(repoRoot, headSha, useTarget);
      if (relaxed) gateRelaxed = true;
      const risk = assessRisk({ changedPaths: changedFiles.map((f) => f.path) }, l2Rules, glob);
      const decision = decide(effectivePolicy, {
        event: input.event,
        changedFiles,
        risk: gateRelaxed ? "L2" : risk.tier,
        authorAgent: null,
        authorFamily: null,
        available: [],
        reviewState: null
      }, glob);
      if (decision.action === "skip") {
        ensurePolicyDiff();
        if (!gateRelaxed) return allow("policy_skip");
      }
      const st1 = openStore();
      if (st1) {
        ensurePolicyDiff();
        const carryBase = branchBaseDetails ?? resolveReviewBaseDetails(repoRoot, headSha, void 0, branch);
        if (carryBase.baseSha) {
          let carryRiskTier = gateRelaxed ? "L2" : risk.tier;
          if (carryRiskTier !== "L2" && carryBase.baseSha !== baseSha) {
            const bChanged = collectRangeChangedFiles(repoRoot, carryBase.baseSha, headSha);
            const bPd = resolvePolicyDiffForRange(repoRoot, carryBase.baseSha, headSha, void 0, policyOpts);
            if (assessRisk({ changedPaths: bChanged.map((f) => f.path), ...bPd ? { policyDiff: bPd } : {} }, l2Rules, glob).tier === "L2") carryRiskTier = "L2";
          }
          const carry = findCleanSyncPassedCase({
            repoRoot,
            store: st1,
            repo,
            branch,
            worktreePath: normalizeWorktreePath(repoRoot),
            baseSha: carryBase.baseSha,
            headSha,
            riskTier: carryRiskTier,
            usedRollingParentFallback: carryBase.usedRollingParentFallback,
            hasExplicitBase: false
          });
          if (carry?.passedCase.lastReviewedSha) {
            const sha7 = carry.passedCase.lastReviewedSha.slice(0, 7);
            const body = `owlgate: \u5F53\u524D\u5206\u652F\u6E90\u7801\u8865\u4E01\u4E0E\u5DF2\u901A\u8FC7\u5BA1\u67E5 ${carry.passedCase.caseId} (${sha7}) \u4E00\u81F4\uFF0C\u5DF2\u653E\u884C\uFF1B\u5982\u8FDC\u7AEF\u5F00\u542F\u5FC5\u9700\u68C0\u67E5\uFF0C\u63A8\u9001\u540E\u8FD0\u884C \`owlgate review\` \u5373\u53EF\u79D2\u7EA7\u540C\u6B65 owlgate/review \u72B6\u6001\u3002`;
            return allow("clean_sync_carry_forward", {
              carriedForwardFrom: carry.passedCase.caseId,
              carriedForwardFromSha: carry.passedCase.lastReviewedSha,
              notifyTitle: `owlgate: \u6CBF\u7528 ${sha7} \u7684\u5BA1\u67E5\u901A\u8FC7\u8BB0\u5F55`,
              notifyBody: globalNotice ? `${body}
${globalNotice.notifyBody}` : body
            });
          }
        }
      }
    }
    return { decision: "deny", reason: "unreviewed_head", headSha, denyMessage: denyMsg(headSha), ...globalNotice ?? {}, elapsedMs: elapsed() };
  } catch {
    return { decision: "allow", reason: "error_pass_through", elapsedMs: elapsed() };
  } finally {
    store?.close();
  }
}

// src/apps/plugin/hook.ts
var BLOCKED_FALLBACK_PATTERNS = [
  {
    re: /\bgit\s+push\b[^\n]*(--force|-f\b|--force-with-lease)[^\n]*\b(main|master)\b/i,
    reason: "owlgate: \u7981\u6B62 Agent \u5F3A\u63A8\u9ED8\u8BA4\u5206\u652F\uFF08main/master\uFF09\uFF0C\u5C5E\u4E8E L2 \u7EA2\u7EBF\u4FDD\u62A4\u3002\u5982\u786E\u9700\u6267\u884C\uFF0C\u8BF7\u7531\u4F60\u672C\u4EBA\u5728\u81EA\u5DF1\u7684\u7EC8\u7AEF\u4E2D\u76F4\u63A5\u8FD0\u884C\u3002"
  }
];
function extractRepoPathFromEvent(event, options) {
  if (options?.repoRoot) return options.repoRoot;
  const cwd = event.input?.["cwd"];
  if (typeof cwd === "string" && existsSync13(cwd)) return cwd;
  if (event.workspaceId) {
    const resolved = options?.resolveWorkspacePath?.(event.workspaceId);
    if (resolved && existsSync13(resolved)) return resolved;
    const sep = event.workspaceId.indexOf("::");
    const maybePath = sep !== -1 ? event.workspaceId.slice(sep + 2) : "";
    if (maybePath && existsSync13(maybePath)) return maybePath;
  }
  return null;
}
function evaluateToolBeforeHook(event, options) {
  try {
    const cmdText = typeof event.command === "string" ? event.command : typeof event.input?.["command"] === "string" ? String(event.input["command"]) : "";
    if (!cmdText) return void 0;
    const repoRoot = extractRepoPathFromEvent(event, options);
    if (repoRoot) {
      const matched = matchGatedShellCommand(cmdText);
      if (!matched) return void 0;
      const gate = evaluateLocalReviewGate({
        repoRoot,
        event: matched.event,
        ...options?.v1DbPath ? { v1DbPath: options.v1DbPath } : {}
      });
      if (gate.notifyTitle && gate.notifyBody) options?.onNotify?.(gate.notifyTitle, gate.notifyBody);
      return gate.decision === "deny" && gate.denyMessage ? { deny: gate.denyMessage } : void 0;
    }
    const hit = BLOCKED_FALLBACK_PATTERNS.find((r) => r.re.test(cmdText));
    return hit ? { deny: hit.reason } : void 0;
  } catch {
    return void 0;
  }
}

// src/apps/plugin/orca-env.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { execFile as execFile2, spawn as spawn3 } from "node:child_process";
import { createHash as createHash6, randomBytes as randomBytes3 } from "node:crypto";
import { chmodSync as chmodSync4, existsSync as existsSync14, lstatSync, mkdirSync as mkdirSync6, readFileSync as readFileSync10, realpathSync as realpathSync6, statSync as statSync6, writeFileSync as writeFileSync5 } from "node:fs";
import { homedir as homedir6 } from "node:os";
import { dirname as dirname7, join as join11, resolve as resolve5 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

// src/apps/plugin/worktree-path.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
function normalizeWorktreePath2(p) {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/+$/.test(s)) return "/";
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0].toLowerCase()}:/`;
  s = s.replace(/\/+$/, "");
  if (/^[A-Za-z]:(\/|$)/.test(s)) {
    s = s.toLowerCase();
  }
  return s;
}
function extractRepoIdFromWorktreeId(wsId) {
  if (typeof wsId !== "string") return null;
  const idx = wsId.indexOf("::");
  if (idx <= 0) return null;
  const repoId = wsId.slice(0, idx).trim();
  return repoId || null;
}
function extractPathFromWorktreeId(wsId) {
  if (typeof wsId !== "string") return null;
  const idx = wsId.indexOf("::");
  if (idx === -1) return null;
  const rawPath = wsId.slice(idx + 2).trim();
  return rawPath || null;
}

// src/apps/plugin/orca-env.ts
var DEFAULT_RELEASE_TAG = "v3.0.0";
var PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");
var DNS_RESULT_ORDER_FLAG = "--dns-result-order=ipv4first";
var HAPPY_EYEBALLS_TIMEOUT_FLAG = "--network-family-autoselection-attempt-timeout=2000";
var RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
var VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;
var ANSI_ESCAPE_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;
var GATE_EFFORTS = /* @__PURE__ */ new Set(["low", "medium", "high", "xhigh"]);
var FALLBACK_GATE_AGENTS = ["claude", "codex"];
var [CLI_HOSTS_CACHE_TTL_MS, HOST_API_WORKSPACES_TTL_MS, HOST_API_SCROLLBACK_ROTATE_LINES, MAX_WIN_ENCODED_CMD_CHARS, MAX_TERMINAL_LINES] = [12e4, 6e4, 1800, 3500, 2e4];
var [CHUNK_INLINE_MAX_B64_CHARS, CHUNK_SLICE_CHARS, CHUNK_MAX_SLICES] = [1e5, 9e4, 40];
var CHUNK_TOKEN_RE = /^[a-f0-9]{16,32}$/;
var LARGE_OUTPUT_COMMANDS = /* @__PURE__ */ new Set(["status", "report"]);
var [UNIX_SHIM_MARKER, WIN_SHIM_MARKER, INSTALL_READY_MARKER, PAYLOAD_BEGIN_MARKER, PAYLOAD_END_MARKER] = ["# owlgate-plugin-shim", "rem owlgate-plugin-shim", "@@OG-INSTALL-READY", "@@OG-PAYLOAD-BEGIN", "@@OG-PAYLOAD-END"];
var [SHA256_HEX_RE, INSTALL_OK_RE, INSTALL_ERR_RE, SAFE_RESUME_SESSION_ID_RE] = [/^[0-9a-f]{64}$/, /^@@OG-INSTALL-OK(?:\s+(.*))?$/, /^@@OG-INSTALL-ERR\b/, /^[A-Za-z0-9_.:-]{1,160}$/];
var ORCA_PLUGINS_DIR_RE = /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*(?:[\\/][^\\/]+)?[\\/]bin[\\/]owlgate\.mjs$/i;
var BUNDLED_CLI_REQUIRED_FILES = ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml"];
var BUNDLED_CLI_OPTIONAL_FILES = ["prompts/reviewer.md", "prompts/oracle-plan.md", "prompts/oracle-decide.md", "prompts/oracle-arbitrate.md"];
var HANDLE_GONE_CODE_RE = /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/i;
var HANDLE_GONE_MSG_RE = /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/i;
var cacheEpoch = 0;
var hostApiWorkspaceCacheEpoch = 0;
var syncTerminalEpoch = 0;
var syncTransportDeactivated = false;
var cliHostsCache = null;
var envWorktreeCache = /* @__PURE__ */ new Map();
var envProjectSetupsCache = /* @__PURE__ */ new Map();
var envReposStale = /* @__PURE__ */ new Set();
var hostApiWorkspaceCache = /* @__PURE__ */ new WeakMap();
var hostApiNoPairedWorkspaces = /* @__PURE__ */ new WeakMap();
var hostApiProjectCache = /* @__PURE__ */ new WeakMap();
var hostApiNoPairedProjects = /* @__PURE__ */ new WeakMap();
var hostApiSendTextUnsupported = /* @__PURE__ */ new WeakSet();
var envSyncTerminals = /* @__PURE__ */ new Map();
var hostApiSyncTerminals = /* @__PURE__ */ new Map();
var inFlightSyncTerminals = /* @__PURE__ */ new Map();
var inFlightHostApiTerminals = /* @__PURE__ */ new Map();
var inFlightCreatePromises = /* @__PURE__ */ new Set();
var inFlightClosePromises = /* @__PURE__ */ new Set();
var envCommandChains = /* @__PURE__ */ new Map();
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var cleanTerminalLine = (line) => line.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
var escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
var pathSegments = (p) => p.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
var normalizeWinPath = (p) => p.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
var trimOpt = (v) => typeof v === "string" && v.trim() ? v.trim() : void 0;
var isSyncAborted = (startEpoch) => syncTransportDeactivated || syncTerminalEpoch !== startEpoch;
var subTermArgs = (op, envName, handle, ...extra) => ["terminal", op, "--environment", envName, "--terminal", handle, ...extra];
var nestedWorktreeParent = (p) => {
  const parts = pathSegments(p);
  const gp = parts.length >= 3 ? parts[parts.length - 3].toLowerCase() : "";
  return gp === "workspaces" || gp === "worktrees" ? parts[parts.length - 2] ?? "" : "";
};
var trackClose = (p) => {
  const s = p.then(() => void 0, () => void 0);
  inFlightClosePromises.add(s);
  void s.finally(() => inFlightClosePromises.delete(s));
  return s;
};
var trackCreate = (p) => {
  const s = p.then(() => void 0, () => void 0);
  inFlightCreatePromises.add(s);
  return p.finally(() => inFlightCreatePromises.delete(s));
};
var localShimDir = (homeDir, platform) => platform === "win32" ? join11(process.env["LOCALAPPDATA"] ?? join11(homeDir, "AppData", "Local"), "owlgate") : join11(homeDir, ".local", "bin");
var localShimPath = (homeDir, platform) => join11(localShimDir(homeDir, platform), platform === "win32" ? "owlgate.cmd" : "owlgate");
function withHappyEyeballsEnv(baseEnv = process.env) {
  const existing = baseEnv["NODE_OPTIONS"]?.trim() ?? "";
  return /(?:^|\s)--network-family-autoselection-attempt-timeout(?:=|\s|$)/.test(existing) ? baseEnv : { ...baseEnv, NODE_OPTIONS: existing ? `${existing} ${HAPPY_EYEBALLS_TIMEOUT_FLAG}` : HAPPY_EYEBALLS_TIMEOUT_FLAG };
}
function normalizeVersion(raw) {
  const t = raw?.trim() ?? "";
  return VERSION_RE.test(t) ? t.startsWith("v") ? t.slice(1) : t : null;
}
function compareSemver(a, b) {
  const [ma, mb] = [VERSION_RE.exec(a.trim()), VERSION_RE.exec(b.trim())];
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number.parseInt(ma[i], 10) - Number.parseInt(mb[i], 10);
    if (diff !== 0) return diff;
  }
  const [pa, pb] = [ma[4], mb[4]];
  if (!pa || !pb) return pa ? -1 : pb ? 1 : 0;
  const [partsA, partsB] = [pa.split("."), pb.split(".")];
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i += 1) {
    const [xa, xb] = [partsA[i], partsB[i]];
    if (xa === void 0) return -1;
    if (xb === void 0) return 1;
    const [na, nb] = [/^\d+$/.test(xa) ? Number.parseInt(xa, 10) : null, /^\d+$/.test(xb) ? Number.parseInt(xb, 10) : null];
    if (na !== null && nb !== null) {
      if (na !== nb) return na - nb;
    } else if (na !== null) return -1;
    else if (nb !== null) return 1;
    else {
      const cmp = xa.localeCompare(xb);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}
var resolvePluginRoot = () => {
  const c = fileURLToPath3(import.meta.url);
  return c.endsWith(".ts") ? resolve5(dirname7(c), "..", "..", "..") : resolve5(dirname7(c), "..");
};
var resolveBundledCliEntry = (pluginRoot = resolvePluginRoot()) => {
  const entry = join11(pluginRoot, "bin", "owlgate.mjs");
  return existsSync14(entry) && (existsSync14(join11(pluginRoot, "dist", "owlgate.mjs")) || existsSync14(join11(pluginRoot, "bin", "owlgate.bundle.mjs"))) ? entry : null;
};
var resolveLocalCliPath = (pluginRoot = resolvePluginRoot(), homeDir = homedir6(), platform = process.platform) => {
  const shimPath = localShimPath(homeDir, platform);
  return existsSync14(shimPath) ? shimPath : resolveBundledCliEntry(pluginRoot);
};
function parseNextLinkHeader(linkHeader) {
  for (const part of (linkHeader ?? "").split(",")) {
    const m = /<([^>]+)>\s*;\s*rel=["']?next["']?/i.exec(part);
    if (m?.[1]?.startsWith("https://api.github.com/")) return m[1];
  }
  return null;
}
async function fetchLatestReleaseTag(fetcher = fetch) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "owlgate" };
  try {
    const validTags = [];
    let nextUrl = "https://api.github.com/repos/matrix7095/owlgate/git/matching-refs/tags/v";
    let fellBack = false;
    const deadline = Date.now() + 8e3;
    for (let page = 0; page < 10 && nextUrl; page += 1) {
      const res = await fetcher(nextUrl, { headers, signal: AbortSignal.timeout(Math.min(5e3, Math.max(1e3, deadline - Date.now()))) });
      if (res.status === 404 && !fellBack) {
        fellBack = true;
        nextUrl = "https://api.github.com/repos/matrix7095/owlgate/tags?per_page=100";
        continue;
      }
      if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
      const rows = await res.json();
      if (!Array.isArray(rows)) return { ok: false, error: "GitHub \u8FD4\u56DE\u683C\u5F0F\u65E0\u6548" };
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const { name, ref } = row;
        const tag = typeof name === "string" ? name.trim() : typeof ref === "string" ? ref.replace(/^refs\/tags\//, "").trim() : "";
        if (RELEASE_TAG_RE.test(tag)) validTags.push(tag);
      }
      nextUrl = parseNextLinkHeader(res.headers?.get?.("link") ?? null);
      if (Date.now() >= deadline) break;
    }
    if (nextUrl) return { ok: false, error: "\u7248\u672C\u6807\u7B7E\u5206\u9875\u672A\u8BFB\u5B8C\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5" };
    if (validTags.length === 0) return { ok: false, error: "\u672A\u627E\u5230\u53EF\u7528\u7248\u672C\u6807\u7B7E" };
    validTags.sort((x, y) => compareSemver(y, x));
    return { ok: true, tag: validTags[0] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
async function copyToSystemClipboard(text, platform = process.platform) {
  const cmds = platform === "win32" ? [["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"]]] : platform === "darwin" ? [["pbcopy", []]] : [["wl-copy", []], ["xclip", ["-selection", "clipboard"]], ["xsel", ["--clipboard", "--input"]]];
  for (const [cmd, args] of cmds) {
    const ok = await new Promise((res) => {
      const child = spawn3(cmd, [...args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      const finish = (v) => {
        clearTimeout(timer);
        res(v);
      };
      const timer = setTimeout(() => {
        child.kill();
        res(false);
      }, 5e3);
      child.on("error", () => finish(false));
      child.on("close", (code) => finish(code === 0));
      child.stdin.on("error", () => {
      });
      child.stdin.end(text, "utf8");
    });
    if (ok) return true;
  }
  return false;
}
var hasExactShimMarkerLine = (content, marker, ci = false) => content.split(/\r?\n/).some((line) => (ci ? line.trim().toLowerCase() : line.trim()) === (ci ? marker.toLowerCase() : marker));
function inspectExistingShim(shimPath, isWin) {
  try {
    const st = lstatSync(shimPath);
    if (st.isSymbolicLink() || !st.isFile()) return { exists: true, managed: false };
    const content = readFileSync10(shimPath, "utf8");
    return { exists: true, managed: hasExactShimMarkerLine(content, isWin ? WIN_SHIM_MARKER : UNIX_SHIM_MARKER, isWin), content };
  } catch (err) {
    return err?.code === "ENOENT" ? { exists: false, managed: true } : { exists: true, managed: false };
  }
}
function ensureLocalCliAutoInstalled(pluginRoot = resolvePluginRoot(), homeDir = homedir6(), platform = process.platform, nodeExec = process.execPath) {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { installedPath: null, created: false, error: "\u672A\u627E\u5230\u63D2\u4EF6\u5185\u7F6E\u7684 CLI \u5165\u53E3\u6587\u4EF6\u3002" };
  try {
    const isWin = platform === "win32";
    mkdirSync6(localShimDir(homeDir, platform), { recursive: true });
    const shimPath = localShimPath(homeDir, platform);
    const existing = inspectExistingShim(shimPath, isWin);
    if (existing.exists && !existing.managed) return { installedPath: shimPath, created: false, preserved: true };
    const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
    const desired = isWin ? `@echo off\r
${WIN_SHIM_MARKER}\r
setlocal\r
set "ELECTRON_RUN_AS_NODE=1"\r
"${nodeExec}" "${entry}" %*\r
` : `#!/bin/sh
${UNIX_SHIM_MARKER}
ELECTRON_RUN_AS_NODE=1 exec ${q(nodeExec)} ${q(entry)} "$@"
`;
    if (existing.exists && existing.content === desired) return { installedPath: shimPath, created: false };
    if (isWin) writeFileSync5(shimPath, desired, "utf8");
    else {
      writeFileSync5(shimPath, desired, { encoding: "utf8", mode: 493 });
      chmodSync4(shimPath, 493);
    }
    return { installedPath: shimPath, created: true };
  } catch (err) {
    return { installedPath: null, created: false, error: err instanceof Error ? err.message : String(err) };
  }
}
var unquotePosixArg = (raw) => raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2 ? raw.slice(1, -1).replace(/'\\''/g, "'") : raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2 ? raw.slice(1, -1).replace(/\\(["\\])/g, "$1") : raw;
function extractManagedShimEntry(content, isWin) {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isWin) {
      const m = /^"([^"]+)"\s+"([^"]+)"\s+%\*$/i.exec(line) ?? /^node\s+"([^"]+)"\s+%\*$/i.exec(line);
      if (m) return m[2] ?? m[1] ?? null;
      continue;
    }
    const u = /(?:^|\s)exec\s+('(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|\S+)\s+('(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|\S+)\s+"\$@"$/.exec(line);
    if (u?.[2]) return unquotePosixArg(u[2]);
  }
  return null;
}
function repairStaleManagedLocalCliShim(pluginRoot = resolvePluginRoot(), homeDir = homedir6(), platform = process.platform, nodeExec = process.execPath) {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { repaired: false, installedPath: null, reason: "no_entry" };
  const isWin = platform === "win32";
  const shimPath = localShimPath(homeDir, platform);
  const existing = inspectExistingShim(shimPath, isWin);
  if (!existing.exists) return { repaired: false, installedPath: null, reason: "absent" };
  if (!existing.managed || !existing.content) return { repaired: false, installedPath: shimPath, reason: "unmanaged" };
  const targetEntry = extractManagedShimEntry(existing.content, isWin);
  const norm = (p) => isWin ? normalizeWinPath(p) : p.replace(/\/+$/, "");
  if (targetEntry && existsSync14(targetEntry) && !(ORCA_PLUGINS_DIR_RE.test(targetEntry) && norm(targetEntry) !== norm(entry))) {
    return { repaired: false, installedPath: shimPath, reason: "up_to_date" };
  }
  const res = ensureLocalCliAutoInstalled(pluginRoot, homeDir, platform, nodeExec);
  if (!res.installedPath || res.error) return { repaired: false, installedPath: res.installedPath, reason: "error", ...res.error ? { error: res.error } : {} };
  return { repaired: res.created, installedPath: res.installedPath, reason: res.created ? "repaired" : "up_to_date" };
}
async function listInstalledOrcaAgentsAsync(orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync) {
  try {
    const raw = await runJson(orcaBin, ["agent", "installed"], 1e4);
    return raw?.ok && Array.isArray(raw.result?.agents) ? raw.result.agents.filter((a) => typeof a?.id === "string" && typeof a?.name === "string" && a.id.trim().length > 0).map((a) => ({ id: a.id.trim(), name: a.name.trim() || a.id.trim() })) : [];
  } catch {
    return [];
  }
}
function resolveOrcaExecSpec(file, args, baseEnv = process.env) {
  if (process.platform !== "win32" && existsSync14(file)) {
    let resolvedFile = file;
    try {
      resolvedFile = realpathSync6(file);
    } catch {
    }
    try {
      const appMatch = /^(.*\/[^/]+\.app\/Contents)\/Resources\/bin\/[^/]+$/.exec(resolvedFile.replace(/\\/g, "/"));
      if (appMatch?.[1]) {
        const cDir = appMatch[1];
        const [cliJs, helperNode, appBin] = [join11(cDir, "Resources", "app.asar.unpacked", "out", "cli", "index.js"), join11(cDir, "Helpers", "Orca Agents.app", "Contents", "MacOS", "Orca Agents"), join11(cDir, "MacOS", "Orca")];
        const useHelper = existsSync14(helperNode);
        if (existsSync14(cliJs) && (useHelper || existsSync14(appBin))) {
          const cleanEnv = { ...baseEnv };
          delete cleanEnv["NODE_OPTIONS"];
          delete cleanEnv["NODE_REPL_EXTERNAL_MODULE"];
          delete cleanEnv["BUN_OPTIONS"];
          if (!useHelper) cleanEnv["ELECTRON_RUN_AS_NODE"] = "1";
          return { file: useHelper ? helperNode : appBin, args: [DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, cliJs, ...args], env: cleanEnv };
        }
      }
      const st = statSync6(resolvedFile);
      if (st.isFile() && st.size > 0 && st.size <= 4096) {
        const script = readFileSync10(resolvedFile, "utf8");
        const [unsetMatch, execMatch] = [/^\s*unset\s+([^\n]+)$/m.exec(script), /^\s*exec\s+'([^']+)'\s+'([^']+)'\s+"\$@"\s*$/m.exec(script)];
        if (script.startsWith("#!") && unsetMatch && /\bNODE_OPTIONS\b/.test(unsetMatch[1]) && execMatch?.[1] && execMatch[2] && existsSync14(execMatch[1]) && existsSync14(execMatch[2])) {
          const cleanEnv = { ...baseEnv };
          for (const token of unsetMatch[1].trim().split(/\s+/)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(token)) delete cleanEnv[token];
          const userDataMatch = /^\s*export\s+ORCA_USER_DATA_PATH='([^']+)'\s*$/m.exec(script);
          if (userDataMatch?.[1] && !cleanEnv["ORCA_USER_DATA_PATH"]) cleanEnv["ORCA_USER_DATA_PATH"] = userDataMatch[1];
          return { file: execMatch[1], args: [HAPPY_EYEBALLS_TIMEOUT_FLAG, execMatch[2], ...args], env: cleanEnv };
        }
      }
    } catch {
    }
  }
  return { file, args, env: withHappyEyeballsEnv(baseEnv) };
}
function execFileAsync2(file, args, opts) {
  const spec = resolveOrcaExecSpec(file, args);
  return new Promise((res, rej) => {
    const child = execFile2(spec.file, [...spec.args], { maxBuffer: 16 * 1024 * 1024, env: spec.env, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const enriched = err;
        if (enriched.stdout === void 0 && stdout) enriched.stdout = String(stdout);
        if (enriched.stderr === void 0 && stderr) enriched.stderr = String(stderr);
        rej(enriched);
      } else res({ stdout: String(stdout), stderr: String(stderr) });
    });
    child.stdin?.end();
  });
}
var isExecTimeoutError = (err) => {
  if (!err || typeof err !== "object") return false;
  const e = err;
  return Boolean(e.killed || e.code === "ETIMEDOUT" || e.signal === "SIGTERM" || e.signal === "SIGKILL");
};
function sanitizeExecMessage(message) {
  const firstLine = message.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return "";
  const redacted = firstLine.replace(firstLine.startsWith("Command failed:") ? /(--(?:text|command)\s+)\S+/g : /(--(?:text|command)\s+)\S{80,}/g, "$1<omitted>");
  return redacted.length > 240 ? `${redacted.slice(0, 237)}...` : redacted;
}
function extractExecErrorDetail(err) {
  if (!err || typeof err !== "object") return String(err);
  const e = err;
  const s = (v) => typeof v === "string" ? v.trim() : Buffer.isBuffer(v) ? v.toString("utf8").trim() : "";
  const out = s(e.stdout);
  if (out.startsWith("{")) {
    try {
      const p = JSON.parse(out);
      if (typeof p.error === "string" && p.error) return p.error;
      if (p.error && typeof p.error === "object" && typeof p.error.message === "string") return p.error.code ? `${p.error.message} (${p.error.code})` : p.error.message;
    } catch {
    }
  }
  const first = s(e.stderr).split(/\r?\n/).find((l) => l.trim().length > 0);
  if (first) return sanitizeExecMessage(first);
  if (isExecTimeoutError(e)) return `\u547D\u4EE4\u6267\u884C\u8D85\u65F6 (${e.signal ?? (typeof e.code === "string" ? e.code : "timeout")})`;
  return sanitizeExecMessage(typeof e.message === "string" ? e.message : "") || String(err);
}
var runOrcaJsonAsync = async (orcaBin, args, timeoutMs) => JSON.parse((await execFileAsync2(orcaBin, [...args, "--json"], { encoding: "utf8", timeout: timeoutMs })).stdout);
function orcaEnvironmentsFile(platform = process.platform, env = process.env, home = homedir6()) {
  const custom = env["ORCA_USER_DATA_PATH"]?.trim();
  if (custom) return join11(custom, "orca-environments.json");
  if (platform === "win32") return join11(env["APPDATA"] ?? join11(home, "AppData", "Roaming"), "orca", "orca-environments.json");
  if (platform === "darwin") return join11(home, "Library", "Application Support", "orca", "orca-environments.json");
  return join11(env["XDG_CONFIG_HOME"] ?? join11(home, ".config"), "orca", "orca-environments.json");
}
function environmentsConfigFingerprint(filePath = orcaEnvironmentsFile()) {
  try {
    if (!existsSync14(filePath)) return null;
    const parsed = JSON.parse(readFileSync10(filePath, "utf8"));
    if (!Array.isArray(parsed?.environments)) return null;
    const str2 = (v) => typeof v === "string" ? v.trim() : "";
    const normalized = parsed.environments.filter((row) => Boolean(row && typeof row === "object")).map((row) => ({
      id: str2(row["id"]),
      name: str2(row["name"]),
      runtimeId: str2(row["runtimeId"]),
      preferredEndpointId: str2(row["preferredEndpointId"]),
      endpoints: Array.isArray(row["endpoints"]) ? row["endpoints"].map((e) => e && typeof e === "object" ? str2(e.endpoint) : "").filter(Boolean).sort() : []
    })).sort((a, b) => a.id.localeCompare(b.id) || a.name.localeCompare(b.name));
    return createHash6("sha256").update(JSON.stringify(normalized)).digest("hex");
  } catch {
    return null;
  }
}
function readOrcaEnvironmentsFile(filePath = orcaEnvironmentsFile()) {
  try {
    if (!existsSync14(filePath)) return [];
    const parsed = JSON.parse(readFileSync10(filePath, "utf8"));
    if (!Array.isArray(parsed?.environments)) return [];
    const out = [];
    for (const row of parsed.environments) {
      if (!row || typeof row !== "object") continue;
      const name = trimOpt(row["name"]);
      if (!name) continue;
      const [id, runtimeId] = [trimOpt(row["id"]), trimOpt(row["runtimeId"])];
      out.push({ name, ...id ? { id } : {}, ...runtimeId ? { runtimeId } : {} });
    }
    return out;
  } catch {
    return [];
  }
}
function parseOrcaHostListJson(rawJson) {
  const parsed = JSON.parse(rawJson);
  const out = [];
  for (const row of parsed?.result?.hosts ?? []) {
    if (row.kind === "local") out.push({ hostId: "local", label: row.machineName ? `\u672C\u5730 (${row.machineName})` : "\u672C\u5730", kind: "local", ...row.platform ? { platform: row.platform } : {} });
    else if (row.kind === "environment" && row.name) out.push({ hostId: `${PAIRED_ENV_PREFIX}${row.name}`, label: row.name, kind: "environment", envName: row.name, ...row.id ? { envId: row.id } : {}, ...row.runtimeId ? { runtimeId: row.runtimeId } : {}, ...row.platform ? { platform: row.platform } : {} });
  }
  return out;
}
function activateSyncTerminals() {
  syncTransportDeactivated = false;
}
async function clearSyncTerminals(opts = {}) {
  syncTerminalEpoch += 1;
  if (opts.deactivate) syncTransportDeactivated = true;
  const closeTimeoutMs = opts.timeoutMs ?? (opts.deactivate ? 1200 : 6e3);
  const deadline = Date.now() + closeTimeoutMs;
  const remaining = () => Math.max(50, deadline - Date.now());
  if (inFlightCreatePromises.size > 0) {
    const budget = opts.deactivate ? Math.min(Math.max(50, Math.floor(closeTimeoutMs / 2)), remaining()) : remaining();
    await withCallTimeout(Promise.all([...inFlightCreatePromises]), budget, "inFlightCreatePromises").catch(() => {
    });
  }
  const targets = new Map(inFlightSyncTerminals);
  for (const [envName, h] of envSyncTerminals) targets.set(h.handle, { envName, handle: h.handle, orcaBin: h.orcaBin, runJson: h.runJson });
  const hostTargets = new Map(inFlightHostApiTerminals);
  for (const h of hostApiSyncTerminals.values()) hostTargets.set(h.terminalId, { terminalId: h.terminalId, hostApi: h.hostApi });
  envSyncTerminals.clear();
  hostApiSyncTerminals.clear();
  inFlightSyncTerminals.clear();
  inFlightHostApiTerminals.clear();
  if (opts.close !== false) {
    const closeBudget = remaining();
    await withCallTimeout(Promise.all([
      ...[...targets.values()].map((t) => t.runJson(t.orcaBin, subTermArgs("close", t.envName, t.handle), closeBudget).catch(() => {
      })),
      ...[...hostTargets.values()].map((t) => withCallTimeout(t.hostApi.call("terminal.close", { terminalId: t.terminalId }), closeBudget, "terminal.close").catch(() => {
      })),
      ...[...inFlightClosePromises]
    ]), closeBudget, "clearSyncTerminals").catch(() => {
    });
  }
}
function closeSyncTerminalForEnv(envName) {
  const h = envSyncTerminals.get(envName);
  if (h) {
    envSyncTerminals.delete(envName);
    trackClose(h.runJson(h.orcaBin, subTermArgs("close", envName, h.handle), 6e3));
  }
  const hh = hostApiSyncTerminals.get(envName);
  if (hh) {
    hostApiSyncTerminals.delete(envName);
    trackClose(withCallTimeout(hh.hostApi.call("terminal.close", { terminalId: hh.terminalId }), 6e3, "terminal.close"));
  }
}
function invalidateHostApiWorkspaceCache() {
  hostApiWorkspaceCacheEpoch += 1;
}
function invalidatePairedEnvRepos(envName) {
  hostApiWorkspaceCacheEpoch += 1;
  if (envName) envReposStale.add(envName);
  else {
    for (const k of envWorktreeCache.keys()) envReposStale.add(k);
    for (const k of envProjectSetupsCache.keys()) envReposStale.add(k);
  }
}
function enqueueEnvCommand(envName, fn) {
  const next = (envCommandChains.get(envName) ?? Promise.resolve()).catch(() => {
  }).then(fn);
  const tail = next.then(() => void 0, () => void 0);
  envCommandChains.set(envName, tail);
  void tail.then(() => {
    if (envCommandChains.get(envName) === tail) envCommandChains.delete(envName);
  });
  return next;
}
function mergeOrcaEnvironmentsIntoHosts(baseHosts, environments) {
  const hosts = [...baseHosts];
  const [indexByHostId, indexByEnvId] = [/* @__PURE__ */ new Map(), /* @__PURE__ */ new Map()];
  hosts.forEach((h, i) => {
    indexByHostId.set(h.hostId.toLowerCase(), i);
    if (h.envId) indexByEnvId.set(h.envId, i);
  });
  for (const env of environments) {
    const name = trimOpt(env?.name);
    if (!name) continue;
    const hostId = `${PAIRED_ENV_PREFIX}${name}`;
    const [envId, runtimeId] = [trimOpt(env.id), trimOpt(env.runtimeId)];
    const existingIdx = indexByHostId.get(hostId.toLowerCase()) ?? (envId ? indexByEnvId.get(envId) : void 0);
    if (existingIdx !== void 0) {
      const prev = hosts[existingIdx];
      hosts[existingIdx] = { ...prev, ...envId && !prev.envId ? { envId } : {}, ...runtimeId && !prev.runtimeId ? { runtimeId } : {} };
      if (hosts[existingIdx].envId) indexByEnvId.set(hosts[existingIdx].envId, existingIdx);
      continue;
    }
    const nextIdx = hosts.length;
    indexByHostId.set(hostId.toLowerCase(), nextIdx);
    if (envId) indexByEnvId.set(envId, nextIdx);
    hosts.push({ hostId, label: name, kind: "environment", envName: name, ...envId ? { envId } : {}, ...runtimeId ? { runtimeId } : {} });
  }
  return hosts;
}
async function discoverOrcaCliHostsAsync(orcaBin = resolveOrcaCliBin(), opts = {}) {
  if (opts.force) cacheEpoch += 1;
  const [stamp, epoch] = [environmentsConfigFingerprint(), cacheEpoch];
  if (!opts.force && cliHostsCache && cliHostsCache.epoch === epoch && cliHostsCache.stamp === stamp && Date.now() - cliHostsCache.atMs < CLI_HOSTS_CACHE_TTL_MS) return cliHostsCache.result;
  try {
    const { stdout } = await execFileAsync2(orcaBin, ["host", "list", "--json"], { encoding: "utf8", timeout: 6e3 });
    let hosts = [...parseOrcaHostListJson(stdout)];
    const fileEnvs = readOrcaEnvironmentsFile();
    if (fileEnvs.length > 0) hosts = mergeOrcaEnvironmentsIntoHosts(hosts, fileEnvs);
    if (fileEnvs.length === 0 || hosts.some((h) => h.kind === "environment" && (!h.runtimeId || !h.envId))) {
      try {
        const envRes = await runOrcaJsonAsync(orcaBin, ["environment", "list"], 6e3);
        hosts = mergeOrcaEnvironmentsIntoHosts(hosts, envRes.result?.environments ?? []);
      } catch {
      }
    }
    const result = { hosts };
    if (cacheEpoch === epoch && environmentsConfigFingerprint() === stamp) cliHostsCache = { atMs: Date.now(), stamp, epoch, result };
    return result;
  } catch (err) {
    return { hosts: [], error: extractExecErrorDetail(err) };
  }
}
function normRepoPathKey(p) {
  const t = p.replace(/[\\/]+$/, "");
  return /^[A-Za-z]:[\\/]/.test(t) || t.startsWith("\\\\") || t.startsWith("//") ? t.replace(/\//g, "\\").toLowerCase() : t;
}
function disambiguateRepoNames(items) {
  const counts = /* @__PURE__ */ new Map();
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return items.map((item) => {
    if ((counts.get(item.name) ?? 0) <= 1) return item;
    const parts = pathSegments(item.path);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    const hint = parent && !/^(home|users|root|var|opt|tmp)$/i.test(parent) ? parent : parts[parts.length - 1] ?? "";
    return hint && hint.toLowerCase() !== item.name.toLowerCase() ? { ...item, name: `${item.name} (${hint})` } : item;
  });
}
function normalizeProjectListToRepos(projects) {
  const [seenPaths, seenIds, raw] = [/* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), []];
  for (const p of projects) {
    if (p.hidden === true || p.kind === "folder" || !p.path?.trim()) continue;
    const [pathKey, idKey] = [normRepoPathKey(p.path), p.id?.trim() ?? ""];
    if (seenPaths.has(pathKey) || idKey && seenIds.has(idKey)) continue;
    seenPaths.add(pathKey);
    if (idKey) seenIds.add(idKey);
    raw.push({ path: p.path, name: p.name?.trim() || pathSegments(p.path).pop() || p.path });
  }
  return disambiguateRepoNames(raw);
}
var inferWorktreeProjectName = (w) => (w.project ?? w.repoName ?? "").trim() || nestedWorktreeParent(w.path) || (w.displayName ?? w.name ?? "").trim() || pathSegments(w.path).pop() || w.path;
var isNestedWorktreePath = (p) => nestedWorktreeParent(p).length > 0;
var worktreeRankForProject = (w, projectName) => (w.isMainWorktree === true ? -1e3 : 0) + (!isNestedWorktreePath(w.path) ? -200 : 0) + ((pathSegments(w.path).pop() ?? "").toLowerCase() === projectName.toLowerCase() ? -50 : 0) + Math.min(w.path.length, 400) / 1e3;
var extractRepoIdFromWorkspaceId = (id) => {
  const sep = id ? id.indexOf("::") : -1;
  return sep > 0 ? id.slice(0, sep).trim() : "";
};
var parentDirOfPath = (p) => {
  const t = p.replace(/[\\/]+$/, "");
  const s = Math.max(t.lastIndexOf("/"), t.lastIndexOf("\\"));
  return s > 0 ? t.slice(0, s) : "";
};
function dedupeAliasPaths(primaryPath, candidates) {
  const [seen, out] = [/* @__PURE__ */ new Set([normRepoPathKey(primaryPath)]), []];
  for (const c of candidates) {
    if (!c?.trim()) continue;
    const k = normRepoPathKey(c);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(c);
    }
  }
  return out.length > 0 ? out : void 0;
}
function collapseWorktreesToProjects(worktrees, opts = {}) {
  const projectIdByRepoId = /* @__PURE__ */ new Map();
  for (const w of worktrees) {
    const [repoId, projectId] = [(w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id), (w.projectId ?? "").trim()];
    if (repoId && projectId && !projectIdByRepoId.has(repoId)) projectIdByRepoId.set(repoId, projectId);
  }
  const groups = /* @__PURE__ */ new Map();
  const order = [];
  for (const w of worktrees) {
    if (!w.path?.trim()) continue;
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const canonicalId = (w.projectId ?? "").trim() || (repoId ? projectIdByRepoId.get(repoId) ?? repoId : "");
    const explicitName = (w.project ?? w.repoName ?? "").trim();
    const parts = pathSegments(w.path);
    const [leaf, parent, nestedProjectName] = [parts[parts.length - 1] || w.path, parts.length >= 2 ? parts[parts.length - 2] : "", nestedWorktreeParent(w.path)];
    const fallbackName = explicitName || nestedProjectName || leaf || (w.displayName ?? w.name ?? "").trim();
    const localPrimary = opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null;
    const parentDir = parentDirOfPath(w.path);
    const parentMatchesExplicit = Boolean(parentDir && explicitName && parent.toLowerCase() === explicitName.toLowerCase() && leaf.toLowerCase() !== explicitName.toLowerCase());
    const key = canonicalId ? `id:${canonicalId}` : localPrimary ? `path:${normRepoPathKey(localPrimary)}` : parentDir && (nestedProjectName || parentMatchesExplicit) ? `parent:${normRepoPathKey(parentDir)}` : `path:${normRepoPathKey(w.path)}`;
    const rank = worktreeRankForProject(w, explicitName || nestedProjectName || leaf);
    const ex = groups.get(key);
    if (!ex) {
      groups.set(key, { explicitName, nestedProjectName, confirmedPrimaryPath: localPrimary ?? null, best: { path: w.path, rank, fallbackName }, memberPaths: [w.path] });
      order.push(key);
    } else {
      ex.memberPaths.push(w.path);
      if (!ex.explicitName && explicitName) ex.explicitName = explicitName;
      if (!ex.nestedProjectName && nestedProjectName) ex.nestedProjectName = nestedProjectName;
      if (!ex.confirmedPrimaryPath && localPrimary) ex.confirmedPrimaryPath = localPrimary;
      if (rank < ex.best.rank) ex.best = { path: w.path, rank, fallbackName };
    }
  }
  const merged = /* @__PURE__ */ new Map();
  const mergedOrder = [];
  for (const k of order) {
    const g = groups.get(k);
    const ck = g.confirmedPrimaryPath ? normRepoPathKey(g.confirmedPrimaryPath) : null;
    const primaryPath = (ck ? g.memberPaths.find((p) => normRepoPathKey(p) === ck) : void 0) ?? g.confirmedPrimaryPath ?? g.best.path;
    const pk = normRepoPathKey(primaryPath);
    const ex = merged.get(pk);
    if (!ex) {
      merged.set(pk, { path: primaryPath, explicitName: g.explicitName, nestedProjectName: g.nestedProjectName, fallbackName: g.best.fallbackName, memberPaths: [...g.memberPaths] });
      mergedOrder.push(pk);
    } else {
      ex.memberPaths.push(...g.memberPaths);
      if (!ex.explicitName && g.explicitName) ex.explicitName = g.explicitName;
      if (!ex.nestedProjectName && g.nestedProjectName) ex.nestedProjectName = g.nestedProjectName;
    }
  }
  return disambiguateRepoNames(mergedOrder.map((pk) => {
    const g = merged.get(pk);
    const aliasPaths = dedupeAliasPaths(g.path, g.memberPaths);
    return { path: g.path, name: g.explicitName || g.nestedProjectName || pathSegments(g.path).pop() || g.path || g.fallbackName, ...aliasPaths ? { aliasPaths } : {} };
  }));
}
function reconcileActiveRepoIntoProjects(repos, effectiveRepo, opts = {}) {
  const visibleRepos = opts.hiddenPaths?.size ? repos.filter((r) => !opts.hiddenPaths.has(normRepoPathKey(r.path))) : [...repos];
  if (!effectiveRepo?.trim()) return visibleRepos;
  const normEff = normRepoPathKey(effectiveRepo);
  if (opts.hiddenPaths?.has(normEff)) return visibleRepos;
  const matchesPolicyPath = (rootPath, policyPath) => {
    if (!policyPath?.trim()) return false;
    const [normPol, normRoot] = [normRepoPathKey(policyPath), normRepoPathKey(rootPath)];
    return normPol === normRoot || normPol.startsWith(`${normRoot}/`) || normPol.startsWith(`${normRoot}\\`);
  };
  let matchIdx = visibleRepos.findIndex((r) => normRepoPathKey(r.path) === normEff || r.aliasPaths?.some((a) => normRepoPathKey(a) === normEff));
  if (matchIdx === -1 && isNestedWorktreePath(effectiveRepo)) {
    const inferred = inferWorktreeProjectName({ path: effectiveRepo }).toLowerCase();
    if (!opts.ambiguousNames?.has(inferred)) {
      const cands = visibleRepos.map((r, i) => r.name.toLowerCase() === inferred || (pathSegments(r.path).pop() ?? "").toLowerCase() === inferred ? i : -1).filter((i) => i >= 0);
      if (cands.length === 1) matchIdx = cands[0];
    }
  }
  if (matchIdx === -1 && opts.activePolicyRepoPath?.trim()) {
    const normActivePol = normRepoPathKey(opts.activePolicyRepoPath);
    const cands = visibleRepos.map((r, i) => normRepoPathKey(`${r.path.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`) === normActivePol ? i : -1).filter((i) => i >= 0);
    if (cands.length === 1) matchIdx = cands[0];
  }
  if (matchIdx >= 0) {
    return visibleRepos.map((r, i) => {
      if (i !== matchIdx) return r;
      const nextPath = normRepoPathKey(r.path) !== normEff && matchesPolicyPath(effectiveRepo, opts.activePolicyRepoPath) ? effectiveRepo : r.path;
      const nextAliases = dedupeAliasPaths(nextPath, [...r.aliasPaths ?? [], r.path, effectiveRepo]);
      const overrideApplies = opts.activeRepoOverride !== void 0 && (normRepoPathKey(nextPath) === normEff || !opts.activePolicyRepoPath || matchesPolicyPath(nextPath, opts.activePolicyRepoPath));
      return { ...r, path: nextPath, ...nextAliases ? { aliasPaths: nextAliases } : {}, ...overrideApplies ? { hasOverride: opts.activeRepoOverride } : {} };
    });
  }
  if (opts.coveredPaths?.has(normEff)) return visibleRepos;
  return [{ path: effectiveRepo, name: pathSegments(effectiveRepo).pop() || effectiveRepo, ...opts.activeRepoOverride !== void 0 ? { hasOverride: opts.activeRepoOverride } : {} }, ...visibleRepos];
}
function toWorktreeEntries(rows, preferRowRepoId = false) {
  const [out, seen] = [[], /* @__PURE__ */ new Set()];
  for (const w of rows) {
    if (!w.id || !w.path || seen.has(w.id)) continue;
    seen.add(w.id);
    const displayName = w.displayName ?? w.name;
    const repoId = preferRowRepoId ? (w.repoId ?? "").trim() || extractRepoIdFromWorktreeId(w.id) : extractRepoIdFromWorktreeId(w.id) ?? ((w.repoId ?? "").trim() || null);
    out.push({ id: w.id, repoId, path: w.path, ...displayName ? { displayName } : {}, ...w.branch !== void 0 ? { branch: w.branch } : {} });
  }
  return out;
}
function parsePairedEnvWorktrees(parsed, stamp) {
  const wts = parsed?.result?.worktrees ?? [];
  const active = wts.filter((w) => w.id && w.path && !w.isArchived);
  const target = active.find((w) => w.kind !== "folder" && w.projectKind !== "folder") ?? active[0] ?? wts.find((w) => w.id);
  if (!target?.id) return null;
  const [seen, hiddenPaths, projectWorktrees, deduped] = [/* @__PURE__ */ new Set(), [], [], []];
  for (const w of active) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    if (w.kind === "folder" || w.projectKind === "folder") {
      hiddenPaths.push(w.path);
      continue;
    }
    projectWorktrees.push({ path: w.path, ...w.project !== void 0 ? { project: w.project } : {}, ...w.projectId !== void 0 ? { projectId: w.projectId } : {}, ...w.repoId !== void 0 ? { repoId: w.repoId } : {} });
    deduped.push({ ...w, path: w.path });
  }
  return {
    selector: `id:${target.id}`,
    isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)),
    repos: collapseWorktreesToProjects(deduped),
    ...hiddenPaths.length > 0 ? { hiddenPaths } : {},
    projectWorktrees,
    worktrees: toWorktreeEntries(wts, false),
    stamp
  };
}
async function resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson = runOrcaJsonAsync, refreshRepos = false, onWorktrees) {
  const [stamp, cached] = [environmentsConfigFingerprint(), envWorktreeCache.get(envName)];
  if (!refreshRepos && cached?.selector && (stamp === null || cached.stamp === stamp)) {
    if (cached.worktrees.length > 0) onWorktrees?.(envName, cached.worktrees);
    return cached;
  }
  try {
    const raw = await runJson(orcaBin, ["worktree", "list", "--environment", envName], 1e4);
    const info = parsePairedEnvWorktrees(raw, stamp);
    if (info) {
      const keepSel = Boolean(cached && refreshRepos && (raw?.result?.worktrees ?? []).some((w) => w?.id && `id:${w.id}` === cached.selector));
      const next = keepSel ? { ...info, selector: cached.selector, isWindows: cached.isWindows } : info;
      envWorktreeCache.set(envName, next);
      if (next.worktrees.length > 0) onWorktrees?.(envName, next.worktrees);
      return next;
    }
    if (raw?.ok !== false && Array.isArray(raw?.result?.worktrees)) {
      envWorktreeCache.delete(envName);
      return null;
    }
    return refreshRepos ? cached ?? null : null;
  } catch {
    return refreshRepos ? cached ?? null : null;
  }
}
var matchesPairedHostIdByExactId = (rawHostId, envId, runtimeId) => {
  const raw = (rawHostId ?? "").trim();
  return Boolean(raw && raw !== "local") && [runtimeId, envId].some((c) => {
    const id = (c ?? "").trim();
    return Boolean(id) && (raw === `runtime:${id}` || raw === `env:${id}` || raw === id);
  });
};
var matchesPairedHostIdByName = (rawHostId, envName, allowSsh = true) => {
  const [raw, envLow] = [(rawHostId ?? "").trim().toLowerCase(), envName.trim().toLowerCase()];
  return Boolean(raw && envLow && raw !== "local") && (raw === `env:${envLow}` || raw === `runtime:${envLow}` || raw === envLow || allowSsh && raw === `ssh:${envLow}`);
};
async function withCallTimeout(promise, timeoutMs, label) {
  const ms = Math.max(50, Math.round(timeoutMs));
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        if (typeof timer === "object" && timer !== null && "unref" in timer) timer.unref?.();
      })
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
var isReadOnlyRemoteArgs = (args) => {
  const [cmd = "", sub = ""] = args;
  return cmd === "status" || cmd === "version" || cmd === "policy" && sub === "test" || cmd === "config" && (sub === "show" || sub === "path");
};
var isPairedHostApiWorkspaceHost = (rawHostId) => {
  const h = (rawHostId ?? "").trim().toLowerCase();
  return Boolean(h && h !== "local" && !h.startsWith("ssh:"));
};
var summarizeRowHostIds = (rows) => {
  const counts = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const k = (r.hostId ?? "").trim() || "local";
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => `${k}:${n}`).join(", ");
};
async function fetchHostApiMatchedRows(opts) {
  const consumeShortCircuit = () => {
    const entry = opts.noPairedCache.get(opts.hostApi);
    if (!entry || entry.epoch !== hostApiWorkspaceCacheEpoch) return null;
    const firstShortCircuit = !entry.logged;
    if (opts.markShortCircuitLogged) entry.logged = true;
    return { matched: [], shortCircuited: true, firstShortCircuit, hostIdsSummary: entry.hostIdsSummary };
  };
  if (!opts.force) {
    const existing = consumeShortCircuit();
    if (existing) return existing;
  }
  const hasExplicitId = Boolean((opts.envId ?? "").trim() || (opts.runtimeId ?? "").trim());
  const match = (rows) => {
    const exact = hasExplicitId ? rows.filter((r) => matchesPairedHostIdByExactId(r.hostId, opts.envId, opts.runtimeId)) : [];
    return exact.length > 0 ? exact : rows.filter((r) => matchesPairedHostIdByName(r.hostId, opts.envName, !hasExplicitId));
  };
  const fetchFresh = async () => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = await withCallTimeout(opts.hostApi.call(opts.method, {}), opts.timeoutMs, opts.method);
    const rows = (listed?.[opts.listKey] ?? []).filter(opts.isValid);
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      opts.cache.set(opts.hostApi, { epoch: epochBefore, atMs: Date.now(), rows });
      if (rows.length > 0 && !rows.some((r) => isPairedHostApiWorkspaceHost(r.hostId))) opts.noPairedCache.set(opts.hostApi, { epoch: epochBefore, hostIdsSummary: summarizeRowHostIds(rows), logged: false });
      else opts.noPairedCache.delete(opts.hostApi);
    }
    return rows;
  };
  const cached = !opts.force ? opts.cache.get(opts.hostApi) : void 0;
  const cacheValid = Boolean(cached && cached.epoch === hostApiWorkspaceCacheEpoch && Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS);
  const initialRows = cacheValid ? cached.rows : await fetchFresh();
  const afterInitial = consumeShortCircuit();
  if (afterInitial) return afterInitial;
  let matched = match(initialRows);
  if (matched.length === 0 && cacheValid) {
    const refreshed = await fetchFresh();
    const afterRefresh = consumeShortCircuit();
    if (afterRefresh) return afterRefresh;
    matched = match(refreshed);
  }
  return { matched };
}
function enrichProjectsWithWorktrees(projects, worktrees, opts = {}) {
  const rawName = (p) => p.name?.trim().toLowerCase() || (p.path ? (pathSegments(p.path).pop() ?? "").toLowerCase() : "");
  const nameCounts = /* @__PURE__ */ new Map();
  for (const p of projects) {
    const rn = rawName(p);
    if (rn) nameCounts.set(rn, (nameCounts.get(rn) ?? 0) + 1);
  }
  const [hiddenIds, hiddenUniqueNames, seenHiddenKeys, coveredPaths, hiddenPathsRaw] = [/* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), []];
  const addHidden = (rawPath) => {
    if (!rawPath?.trim()) return;
    const k = normRepoPathKey(rawPath);
    if (!k) return;
    coveredPaths.add(k);
    if (!seenHiddenKeys.has(k)) {
      seenHiddenKeys.add(k);
      hiddenPathsRaw.push(rawPath);
    }
  };
  const [idByPath, uniqueNameByPath] = [/* @__PURE__ */ new Map(), /* @__PURE__ */ new Map()];
  for (const p of projects) {
    const [rn, pid] = [rawName(p), (p.id ?? "").trim()];
    const isUnique = Boolean(rn && nameCounts.get(rn) === 1);
    if (p.hidden === true || p.kind === "folder") {
      if (pid) hiddenIds.add(pid);
      addHidden(p.path);
      if (isUnique) hiddenUniqueNames.add(rn);
    } else if (p.path) {
      const pk = normRepoPathKey(p.path);
      if (pk) coveredPaths.add(pk);
      if (pid) idByPath.set(pk, pid);
      if (isUnique) uniqueNameByPath.set(pk, rn);
    }
  }
  for (const hp of opts.extraHiddenPaths ?? []) addHidden(hp);
  const [wsByProjectId, wsByPrimaryNorm, wsByUniqueName] = [/* @__PURE__ */ new Map(), /* @__PURE__ */ new Map(), /* @__PURE__ */ new Map()];
  const pushTo = (map, key, val) => {
    const list = map.get(key) ?? [];
    list.push(val);
    map.set(key, list);
  };
  for (const w of worktrees) {
    if (!w.path) continue;
    if (opts.isInvalidWorktree?.(w.path)) {
      addHidden(w.path);
      continue;
    }
    const [normW, pid, primary] = [normRepoPathKey(w.path), (w.projectId ?? "").trim(), opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null];
    const normPrimary = primary ? normRepoPathKey(primary) : "";
    const effectiveName = (w.project ?? "").trim().toLowerCase() || (!pid && !normPrimary && isNestedWorktreePath(w.path) ? inferWorktreeProjectName({ path: w.path }).toLowerCase() : "");
    if (pid && hiddenIds.has(pid) || normPrimary && seenHiddenKeys.has(normPrimary) || seenHiddenKeys.has(normW) || !pid && !normPrimary && effectiveName && hiddenUniqueNames.has(effectiveName)) {
      addHidden(w.path);
      continue;
    }
    if (pid) pushTo(wsByProjectId, pid, w.path);
    if (normPrimary) pushTo(wsByPrimaryNorm, normPrimary, w.path);
    if (!pid && !normPrimary && effectiveName && nameCounts.get(effectiveName) === 1) pushTo(wsByUniqueName, effectiveName, w.path);
  }
  const repos = normalizeProjectListToRepos(projects).map((r) => {
    const rk = normRepoPathKey(r.path);
    const [pid, uniqueName] = [idByPath.get(rk), uniqueNameByPath.get(rk)];
    const aliases = dedupeAliasPaths(r.path, [...r.aliasPaths ?? [], ...pid ? wsByProjectId.get(pid) ?? [] : [], ...rk ? wsByPrimaryNorm.get(rk) ?? [] : [], ...uniqueName ? wsByUniqueName.get(uniqueName) ?? [] : []]);
    for (const a of aliases ?? []) {
      const na = normRepoPathKey(a);
      if (na) coveredPaths.add(na);
    }
    return aliases ? { ...r, aliasPaths: aliases } : r;
  });
  return { repos, hiddenPaths: hiddenPathsRaw, ambiguousNames: Array.from(nameCounts.entries()).filter(([, c]) => c > 1).map(([n]) => n), coveredPaths };
}
var fetchHostApiWorkspaces = (hostApi, envName, envId, timeoutMs, opts) => fetchHostApiMatchedRows({ hostApi, cache: hostApiWorkspaceCache, noPairedCache: hostApiNoPairedWorkspaces, method: "workspace.list", listKey: "workspaces", isValid: (w) => Boolean(w?.id && w.path), envName, envId, runtimeId: opts.runtimeId, timeoutMs, force: opts.force, markShortCircuitLogged: opts.markShortCircuitLogged });
async function resolvePairedEnvViaHostApi(hostApi, envName, envId, timeoutMs = 1e4, opts = {}) {
  if (!hasHostMethod(hostApi, "workspace.list")) return { ok: false, reason: "workspace.list not supported by host" };
  try {
    const fetched = await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, { ...opts, markShortCircuitLogged: true });
    if (fetched.shortCircuited) return { ok: false, reason: `workspace.list has no paired host workspaces (hostIds: ${fetched.hostIdsSummary})`, shortCircuited: true, firstShortCircuit: fetched.firstShortCircuit };
    if (fetched.matched.length === 0) return { ok: false, reason: `workspace.list returned no workspaces for ${envName}` };
    const parsed = parsePairedEnvWorktrees({ result: { worktrees: fetched.matched.map((w) => ({ ...w, id: w.id, path: w.path, ...w.name ? { displayName: w.name } : {}, project: w.project ?? null, branch: w.branch ?? null })) } }, null);
    return parsed ? { ok: true, wt: { ...parsed, workspaceId: parsed.selector.replace(/^id:/, "") } } : { ok: false, reason: `workspace.list workspaces for ${envName} missing id/path` };
  } catch (err) {
    return { ok: false, reason: `workspace.list failed: ${extractExecErrorDetail(err)}` };
  }
}
async function listPairedEnvProjectsViaHostApi(hostApi, envName, envId, timeoutMs = 1e4, opts = {}) {
  if (!hasHostMethod(hostApi, "project.list")) return { ok: false, reason: "project.list not supported by host" };
  try {
    const fetched = await fetchHostApiMatchedRows({ hostApi, cache: hostApiProjectCache, noPairedCache: hostApiNoPairedProjects, method: "project.list", listKey: "projects", isValid: (p) => Boolean(p?.path), envName, envId, runtimeId: opts.runtimeId, timeoutMs, force: opts.force });
    if (fetched.shortCircuited) return { ok: false, reason: "project.list has no paired host projects" };
    if (fetched.matched.length === 0) return { ok: false, reason: `project.list returned no projects for ${envName}` };
    const hostWorkspaces = hasHostMethod(hostApi, "workspace.list") ? (await fetchHostApiWorkspaces(hostApi, envName, envId, timeoutMs, opts).catch(() => ({ matched: [] }))).matched : [];
    const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(fetched.matched, hostWorkspaces);
    return { ok: true, repos, hiddenPaths, ambiguousNames, worktrees: toWorktreeEntries(hostWorkspaces, true), authoritative: true };
  } catch (err) {
    return { ok: false, reason: `project.list failed: ${extractExecErrorDetail(err)}` };
  }
}
async function listPairedEnvWorktreesAsync(envName, orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync, hostCtx = {}, opts = {}) {
  if (hostCtx.hostApi) {
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 1e4, { runtimeId: hostCtx.runtimeId ?? null, ...opts.force ? { force: true } : {} });
    if (viaHost.ok) {
      if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees);
      return viaHost.wt.worktrees;
    }
  }
  const refresh = Boolean(opts.force) || envReposStale.delete(envName);
  return (await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees))?.worktrees ?? [];
}
async function listPairedEnvReposWithMetaAsync(envName, orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync, hostCtx = {}) {
  if (hostCtx.hostApi) {
    const viaProjects = await listPairedEnvProjectsViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 1e4, { runtimeId: hostCtx.runtimeId ?? null });
    if (viaProjects.ok && viaProjects.authoritative) {
      if (viaProjects.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaProjects.worktrees);
      return { repos: viaProjects.repos, hiddenPaths: viaProjects.hiddenPaths, ambiguousNames: viaProjects.ambiguousNames, fromWorkspaceFallback: false };
    }
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 1e4, { runtimeId: hostCtx.runtimeId ?? null });
    if (viaHost.ok) {
      if (viaHost.wt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, viaHost.wt.worktrees);
      return { repos: viaHost.wt.repos, hiddenPaths: viaHost.wt.hiddenPaths ?? [], ambiguousNames: [], fromWorkspaceFallback: true };
    }
  }
  const [refresh, stamp] = [envReposStale.delete(envName), environmentsConfigFingerprint()];
  const cachedMeta = !refresh ? envProjectSetupsCache.get(envName) : void 0;
  if (cachedMeta && (stamp === null || cachedMeta.stamp === stamp)) {
    const cachedWt = envWorktreeCache.get(envName);
    if (cachedWt && cachedWt.worktrees.length > 0) hostCtx.onWorktrees?.(envName, cachedWt.worktrees);
    return { repos: cachedMeta.repos, hiddenPaths: cachedMeta.hiddenPaths, ambiguousNames: cachedMeta.ambiguousNames, fromWorkspaceFallback: cachedMeta.fromWorkspaceFallback };
  }
  try {
    const setupRaw = await runJson(orcaBin, ["project", "setups", "--environment", envName], 1e4);
    const setups = (setupRaw?.result?.setups ?? []).filter((s) => Boolean(s?.path) && (!s.hostId || s.hostId === "local") && s.setupState !== "missing");
    if (setups.length > 0) {
      const wtInfo = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
      const { repos, hiddenPaths, ambiguousNames } = enrichProjectsWithWorktrees(
        setups.map((s) => ({ ...s.projectId || s.id ? { id: s.projectId ?? s.id } : {}, ...s.displayName ? { name: s.displayName } : {}, ...s.kind || s.projectKind ? { kind: s.kind ?? s.projectKind } : {}, ...s.hidden !== void 0 ? { hidden: s.hidden } : {}, ...s.path ? { path: s.path } : {} })),
        wtInfo?.projectWorktrees ?? [],
        { extraHiddenPaths: wtInfo?.hiddenPaths ?? [] }
      );
      const setupsMeta = { repos, hiddenPaths, ambiguousNames, fromWorkspaceFallback: false };
      envProjectSetupsCache.set(envName, { ...setupsMeta, stamp });
      return setupsMeta;
    }
  } catch {
  }
  const wtFallback = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh, hostCtx.onWorktrees);
  const fallbackMeta = { repos: wtFallback?.repos ?? [], hiddenPaths: wtFallback?.hiddenPaths ?? [], ambiguousNames: [], fromWorkspaceFallback: true };
  if (wtFallback) envProjectSetupsCache.set(envName, { ...fallbackMeta, stamp });
  return fallbackMeta;
}
async function listWorktreeAgentsAsync(worktree = "current", orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync) {
  try {
    return parseWorktreeAgents(JSON.stringify(await runJson(orcaBin, ["agent", "list", "--worktree", worktree], 1e4)));
  } catch {
    return [];
  }
}
function parseOrcaModelList(agent, res) {
  if (!res.ok) return [];
  const [out, seen] = [[], /* @__PURE__ */ new Set()];
  for (const m of res.result?.models ?? []) {
    const model = (typeof m["id"] === "string" ? m["id"].trim() : "") || (typeof m["resolvedModel"] === "string" ? m["resolvedModel"].trim() : "");
    if (!model || model === "default" || model.split("/").includes("group") || seen.has(model)) continue;
    seen.add(model);
    const efforts = Array.isArray(m["efforts"]) ? Array.from(new Set(m["efforts"].map((e) => e && typeof e === "object" ? e.value : void 0).filter((v) => typeof v === "string" && GATE_EFFORTS.has(v)))) : void 0;
    out.push({ id: `${agent}/${model}`, agent, model, family: inferModelFamily(model), ...typeof m["label"] === "string" ? { label: m["label"] } : {}, ...efforts !== void 0 ? { efforts } : {} });
  }
  return out;
}
function formatModelCatalogWarning(agent, rawMessage) {
  const prefix = agent.trim();
  let cleaned = rawMessage.trim();
  if (prefix) {
    const dupRe = new RegExp(`^${escapeRegExp(prefix)}\\s*[:\uFF1A]\\s*`, "i");
    while (dupRe.test(cleaned)) cleaned = cleaned.replace(dupRe, "").trim();
  }
  return prefix ? `${prefix}: ${cleaned || "model_catalog_unavailable"}` : cleaned;
}
var rawModelErrorText = (err) => typeof err === "string" ? err : err && typeof err === "object" && typeof err.message === "string" ? err.message : "orca agent models failed";
function buildRemoteModelsProbeCommand(isWindows, nonce) {
  const [beginTag, endTag, errTag] = [`-BEGIN-B64:${nonce}`, `-END:${nonce}`, `-ERR:${nonce}`];
  if (isWindows) {
    return `$ErrorActionPreference="SilentlyContinue";if(!(gcm orca)){Write-Output("@@OG"+"${errTag} 127");exit 0};$r=(& orca agent installed --json|Out-String);$rc=$LASTEXITCODE;$ag=@();$ie=$null;try{$j=$r|ConvertFrom-Json;if($rc -eq 0 -and $j.ok -and $null -ne $j.result.agents){$ag=@($j.result.agents|%{$_.id}|?{$_ -in @('claude','codex','antigravity','opencode')}|select -u)}else{$ie=if($j.error.message){"$($j.error.message)"}elseif($j.error){"$($j.error)"}else{'agent_installed_failed'};$ag=@('claude','codex')}}catch{$ie='agent_installed_failed';$ag=@('claude','codex')};$m=@{};foreach($a in $ag){try{$m[$a]=(& orca agent models --agent $a --json|Out-String|ConvertFrom-Json)}catch{$m[$a]=@{ok=$false;error='parse_failed'}}};$b=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@{ok=$true;agents=$ag;instErr=$ie;modelsByAgent=$m}|ConvertTo-Json -Depth 10 -Compress)));Write-Output("@@OG"+"${beginTag}");for($i=0;$i -lt $b.Length;$i+=100){Write-Output $b.Substring($i,[Math]::Min(100,$b.Length-$i))};Write-Output("@@OG"+"${endTag} 0")`;
  }
  const qJs = 'const {execFileSync}=require("child_process"),S=new Set(["claude","codex","antigravity","opencode"]),run=(a,t)=>{try{return JSON.parse(execFileSync("orca",[...a,"--json"],{encoding:"utf8",timeout:t,maxBuffer:16*1024*1024}))}catch(e){return{ok:false,error:String(e.message||e)}}};const inst=run(["agent","installed"],15000);let agents=[],instErr=null;if(inst&&inst.ok&&inst.result&&Array.isArray(inst.result.agents)){agents=[...new Set(inst.result.agents.map(x=>typeof x.id==="string"?x.id.trim():"").filter(x=>S.has(x)))]}else{instErr=inst&&inst.error?String(inst.error.message||inst.error):"agent_installed_failed";agents=["claude","codex"]}const modelsByAgent={};for(const a of agents){modelsByAgent[a]=run(["agent","models","--agent",a],45000)}process.stdout.write(JSON.stringify({ok:true,agents,instErr,modelsByAgent}));'.replace(/'/g, "'\\''");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac`,
    `if ! command -v orca >/dev/null 2>&1; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else`,
    `if [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_M="$_OG_N"; elif [ -z "\${_OG_M:-}" ] || [ ! -x "$_OG_M" ]; then _OG_M=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && { _OG_M="$c"; break; }; done; fi`,
    `if [ -z "$_OG_M" ]; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-models-$$"); "$_OG_M" -e '${qJs}' >"$_OG_T"; _OG_RC=$?; printf '\\n%s%s\\n' '@@OG' '${beginTag}'; base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T"; printf '\\n%s%s %s\\n' '@@OG' '${endTag}' "$_OG_RC"; fi; fi`
  ].join("\n");
}
function parseRemoteModelsProbeJson(jsonText) {
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object") return null;
    const [warnings, models] = [parsed.instErr ? [formatModelCatalogWarning("orca", parsed.instErr)] : [], []];
    for (const agent of parsed.agents ?? []) {
      const raw = parsed.modelsByAgent?.[agent];
      if (!raw?.ok) warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(raw?.error)));
      else models.push(...parseOrcaModelList(agent, raw));
    }
    return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
  } catch {
    return null;
  }
}
async function listModelsViaOrca(environment, orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync, hostCtx = {}) {
  const startEpoch = syncTerminalEpoch;
  if (environment && hostCtx.hostApi) {
    if (syncTransportDeactivated) return { models: [] };
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, environment, hostCtx.envId, 1e4, { runtimeId: hostCtx.runtimeId ?? null });
    if (isSyncAborted(startEpoch)) return { models: [] };
    if (viaHost.ok) {
      const probed = await runMarkedHostApiCommand({ hostApi: hostCtx.hostApi, envName: environment, wt: viaHost.wt, buildCmd: (nonce) => buildRemoteModelsProbeCommand(viaHost.wt.isWindows, nonce), timeoutMs: 6e4, pollIntervalMs: 200, startEpoch, isReadOnly: true, enqueue: true, abortMsg: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u63A2\u6D4B\u6A21\u578B\u3002" });
      if (probed) {
        if (!probed.hostRun.ok && !probed.hostRun.fallback && isSyncAborted(startEpoch)) return { models: [] };
        if (probed.hostRun.ok && probed.extracted?.ok) {
          const parsedRes = parseRemoteModelsProbeJson(probed.extracted.jsonText);
          if (parsedRes) return parsedRes;
        }
      }
    }
  }
  if (isSyncAborted(startEpoch)) return { models: [] };
  if (environment) {
    const probedSub = await enqueueEnvCommand(environment, async () => {
      if (isSyncAborted(startEpoch)) return null;
      const wt = await resolvePairedEnvWorktreeAsync(orcaBin, environment, runJson);
      if (!wt || isSyncAborted(startEpoch)) return null;
      const nonce = randomBytes3(4).toString("hex");
      const run = await runPairedTerminalOnce(orcaBin, environment, wt, "[owlgate \xB7 sync]", buildRemoteModelsProbeCommand(wt.isWindows, nonce), { timeoutMs: 6e4, pollIntervalMs: 250, reuse: true, runJson, startEpoch, isDone: (lines) => isMarkedCommandDone(lines, nonce) });
      if (!run.ok) return null;
      const extracted = extractMarkedCliJson(run.lines, { nonce });
      if (!extracted.ok) {
        if (!extracted.cliMissing) closeSyncTerminalForEnv(environment);
        return null;
      }
      return parseRemoteModelsProbeJson(extracted.jsonText);
    }).catch(() => null);
    if (isSyncAborted(startEpoch)) return { models: [] };
    if (probedSub) return probedSub;
  }
  if (isSyncAborted(startEpoch)) return { models: [] };
  const envArgs = environment ? ["--environment", environment] : [];
  let targetAgents = FALLBACK_GATE_AGENTS;
  const warnings = [];
  try {
    const installed = await runJson(orcaBin, ["agent", "installed", ...envArgs], environment ? 25e3 : 15e3);
    if (installed?.ok && Array.isArray(installed.result?.agents)) targetAgents = Array.from(new Set(installed.result.agents.map((a) => typeof a?.id === "string" ? a.id.trim() : "").filter(isSupportedGateAgent)));
    else if (installed?.ok === false) warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(installed.error ?? "agent installed failed")));
  } catch (err) {
    warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(err)));
  }
  if (targetAgents.length === 0) return warnings.length === 0 ? { models: [] } : { models: [], warnings, error: warnings.join("; ") };
  const models = (await Promise.all(targetAgents.map(async (agent) => {
    try {
      const res = await runJson(orcaBin, ["agent", "models", "--agent", agent, ...envArgs], environment ? 6e4 : 45e3);
      if (!res.ok) {
        warnings.push(formatModelCatalogWarning(agent, rawModelErrorText(res.error)));
        return [];
      }
      return parseOrcaModelList(agent, res);
    } catch (err) {
      warnings.push(formatModelCatalogWarning(agent, extractExecErrorDetail(err)));
      return [];
    }
  }))).flat();
  return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
}
var wrapWindowsHostApiCommand = (psScript) => {
  const cmd = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(psScript, "utf16le").toString("base64")}`;
  return cmd.length <= MAX_WIN_ENCODED_CMD_CHARS ? cmd : null;
};
function buildPairedEnvCommand(args, isWindows, opts = {}) {
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [beginSuffix, beginGzSuffix, chunkedSuffix, endSuffix, errSuffix] = [
    `-BEGIN-B64${suffix}`,
    `-BEGIN-GZB64${suffix}`,
    `-CHUNKED${suffix}`,
    `-END${suffix}`,
    `-ERR${suffix}`
  ];
  if (isWindows) {
    const psArgs = fullArgs.map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`).join(",");
    const allowChunk = LARGE_OUTPUT_COMMANDS.has(args[0] ?? "");
    const emitBlock = allowChunk ? `if($z.Length -le ${CHUNK_INLINE_MAX_B64_CHARS}){"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} $rc"}else{$k=[Guid]::NewGuid().ToString("N");[IO.File]::WriteAllText("$env:TEMP\\og-c-$k.b64",$z);"@@OG"+"${chunkedSuffix} $($z.Length) $rc gzb64 $k";"@@OG"+"${endSuffix} $rc"}` : `"@@OG"+"${beginGzSuffix}";($z -split "(.{100})") -ne "";"@@OG"+"${endSuffix} $rc"`;
    return [
      `$p="$env:LOCALAPPDATA\\owlgate";$b="$p\\bin\\owlgate.bundle.mjs";$env:ELECTRON_RUN_AS_NODE=1;$env:NODE_USE_ENV_PROXY=1;if(!$script:_ogP){$env:PATH="$p;$env:PATH";$script:_ogP=1};`,
      `$a=@(${psArgs});$x=Test-Path $b;$r=$null;$rc=127;`,
      `if($x -and !$script:_ogN){$n=(gcm node -EA 0).Source;if($n -and ((& $n -v 2>$null) -match "^v(\\d+)" -and [int]$Matches[1] -ge 24)){$script:_ogN=$n}};`,
      `if($x -and $script:_ogN){$r=& $script:_ogN $b @a|Out-String;$rc=$LASTEXITCODE}elseif(gcm owlgate -EA 0){$r=& owlgate @a|Out-String;$rc=$LASTEXITCODE};`,
      `if($null -eq $r){"@@OG"+"${errSuffix} 127";return};`,
      `$m=[IO.MemoryStream]::new();$g=[IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Compress);$u=[Text.Encoding]::UTF8.GetBytes($r);$g.Write($u,0,$u.Length);$g.Close();$z=[Convert]::ToBase64String($m.ToArray());`,
      emitBlock
    ].join("");
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"`,
    `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi`,
    `if [ -f "$_OG_B" ] && [ -n "\${_OG_N:-}" ]; then _OG_H=1; elif command -v owlgate >/dev/null 2>&1; then _OG_H=2; else _OG_H=0; fi`,
    `if [ "$_OG_H" -gt 0 ]; then _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-sync-$$"); _OG_F=$(mktemp 2>/dev/null || echo "/tmp/owlgate-b64-$$"); set -- ${shArgs}`,
    `if [ "$_OG_H" -eq 1 ]; then NODE_USE_ENV_PROXY=1 "$_OG_N" "$_OG_B" "$@" >"$_OG_T"; _OG_RC=$?; else hash -r 2>/dev/null || true; owlgate "$@" >"$_OG_T"; _OG_RC=$?; fi`,
    `if command -v gzip >/dev/null 2>&1; then gzip -c <"$_OG_T" | base64 | tr -d '\\r\\n' >"$_OG_F"; _OG_ENC=gzb64; _OG_BG='${beginGzSuffix}'; else base64 <"$_OG_T" | tr -d '\\r\\n' >"$_OG_F"; _OG_ENC=b64; _OG_BG='${beginSuffix}'; fi; rm -f "$_OG_T"`,
    `_OG_LEN=$(wc -c <"$_OG_F" | tr -d ' \\t\\r\\n')`,
    `if [ "\${_OG_LEN:-0}" -le ${CHUNK_INLINE_MAX_B64_CHARS} ]; then printf '\\n%s%s\\n' '@@OG' "$_OG_BG"; fold -w 100 <"$_OG_F"; rm -f "$_OG_F"; printf '\\n%s%s %s\\n' '@@OG' '${endSuffix}' "$_OG_RC"`,
    `else _OG_D="\${TMPDIR:-/tmp}"; find "$_OG_D" -maxdepth 1 -name 'og-c-*.b64' -mmin +10 -delete 2>/dev/null || true; _OG_K=$(od -An -tx1 -N8 /dev/urandom 2>/dev/null | tr -d ' \\n'); [ -n "$_OG_K" ] || _OG_K=$(printf '%08x%08x' "$$" "$(date +%s 2>/dev/null || echo 1)"); if mv -f "$_OG_F" "$_OG_D/og-c-$_OG_K.b64"; then printf '\\n%s%s %s %s %s %s\\n%s%s %s\\n' '@@OG' '${chunkedSuffix}' "$_OG_LEN" "$_OG_RC" "$_OG_ENC" "$_OG_K" '@@OG' '${endSuffix}' "$_OG_RC"; else rm -f "$_OG_F"; printf '\\n%s%s %s\\n' '@@OG' '${endSuffix}' "$_OG_RC"; fi; fi`,
    `else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`
  ].join("\n");
}
function buildChunkSliceCommand(token, offset, length, isWindows, opts = {}) {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const [safeOff, safeLen] = [Math.max(0, Math.floor(offset)), Math.max(1, Math.floor(length))];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const [sliceSuffix, endSuffix, errSuffix] = [`-SLICE${suffix}`, `-END${suffix}`, `-ERR${suffix}`];
  if (isWindows) {
    const clean2 = opts.cleanup ? `;Remove-Item $f -Force -EA 0;Get-ChildItem "$env:TEMP\\og-c-*.b64" -EA 0|Where-Object{$_.LastWriteTime -lt (Get-Date).AddMinutes(-10)}|Remove-Item -Force -EA 0` : "";
    return `$f="$env:TEMP\\og-c-${token}.b64";if(!(Test-Path $f)){"@@OG"+"${errSuffix} 404";return};$s=[IO.File]::ReadAllText($f);$c=$s.Substring(${safeOff},[Math]::Min(${safeLen},[Math]::Max(0,$s.Length-${safeOff})));"@@OG"+"${sliceSuffix}";($c -split "(.{100})") -ne "";"@@OG"+"${endSuffix} 0"${clean2}`;
  }
  const clean = opts.cleanup ? 'rm -f "$_OG_F"; ' : "";
  return [
    `_OG_F="\${TMPDIR:-/tmp}/og-c-${token}.b64"`,
    `if [ ! -f "$_OG_F" ]; then printf '\\n%s%s 404\\n' '@@OG' '${errSuffix}'; else printf '\\n%s%s\\n' '@@OG' '${sliceSuffix}'; tail -c +${safeOff + 1} "$_OG_F" | head -c ${safeLen} | fold -w 100; ${clean}printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'; fi`
  ].join("\n");
}
function buildChunkCleanupCommand(token, isWindows, opts = {}) {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
  const endSuffix = `-END${opts.nonce ? `:${opts.nonce}` : ""}`;
  return isWindows ? `Remove-Item "$env:TEMP\\og-c-${token}.b64" -Force -EA 0;"@@OG"+"${endSuffix} 0"` : `rm -f "\${TMPDIR:-/tmp}/og-c-${token}.b64"; printf '\\n%s%s 0\\n' '@@OG' '${endSuffix}'`;
}
function tryExtractJsonObject(rawText) {
  const [start, end] = [rawText.indexOf("{"), rawText.lastIndexOf("}")];
  if (start >= 0 && end > start) {
    const s = rawText.slice(start, end + 1);
    try {
      JSON.parse(s);
      return s;
    } catch {
    }
  }
  return null;
}
function isMarkedCommandDone(rawLines, nonce) {
  const suffix = nonce ? `:${escapeRegExp(nonce)}` : "";
  const [endRe, errRe] = [new RegExp(`^@@OG-END${suffix}\\s+-?\\d+\\b`), new RegExp(`^@@OG-ERR${suffix}\\b`)];
  return rawLines.some((raw) => {
    const t = cleanTerminalLine(raw).trim();
    return endRe.test(t) || errRe.test(t);
  });
}
function extractChunkedManifest(rawLines, opts = {}) {
  const lines = rawLines.map(cleanTerminalLine), suffix = opts.nonce ? `:${opts.nonce}` : "";
  const re = new RegExp(`^@@OG-CHUNKED${escapeRegExp(suffix)}\\s+(\\d+)\\s+(-?\\d+)\\s+(gzb64|b64)\\s+([a-f0-9]{16,32})\\b`);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = re.exec(lines[i].trim());
    if (!m) continue;
    const [totalChars, exitCode, encoding, token] = [Number.parseInt(m[1], 10), Number.parseInt(m[2], 10), m[3], m[4]];
    if (Number.isSafeInteger(totalChars) && totalChars > 0 && CHUNK_TOKEN_RE.test(token)) return { totalChars, exitCode, encoding, token };
  }
  return null;
}
function extractChunkSlice(rawLines, opts = {}) {
  const lines = rawLines.map(cleanTerminalLine), suffix = opts.nonce ? `:${opts.nonce}` : "", esc = escapeRegExp(suffix);
  const [errRe, endRe, sliceMarker] = [new RegExp(`^@@OG-ERR${esc}\\s+(\\d+)\\b`), new RegExp(`^@@OG-END${esc}\\s+(-?\\d+)\\b`), `@@OG-SLICE${suffix}`];
  if (lines.some((l) => errRe.test(l.trim()))) return { ok: false, error: "\u8FDC\u7AEF\u5206\u9875\u4E34\u65F6\u6587\u4EF6\u5DF2\u4E22\u5931\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u5206\u7247\u3002" };
  let endIdx = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) if (endRe.test(lines[i].trim())) {
    endIdx = i;
    break;
  }
  if (endIdx < 0) return { ok: false, error: "\u672A\u6536\u5230\u8FDC\u7AEF\u5206\u7247\u7ED3\u675F\u6807\u8BB0\u3002" };
  let startIdx = -1;
  for (let i = endIdx - 1; i >= 0; i -= 1) if (lines[i].trim() === sliceMarker) {
    startIdx = i;
    break;
  }
  if (startIdx < 0) return { ok: false, error: "\u672A\u6536\u5230\u8FDC\u7AEF\u5206\u7247\u8D77\u59CB\u6807\u8BB0\u3002" };
  return { ok: true, data: lines.slice(startIdx + 1, endIdx).join("").replace(/[^A-Za-z0-9+/=]/g, "") };
}
function decodeEncodedCliJson(rawB64, encoding, exitCode, truncated = false) {
  const b64 = rawB64.replace(/[^A-Za-z0-9+/=]/g, "");
  if (b64.length > 0) {
    try {
      const buf = Buffer.from(b64, "base64");
      const jsonText = tryExtractJsonObject((encoding === "gzb64" ? gunzipSync(buf) : buf).toString("utf8").trim());
      if (jsonText) return { ok: true, jsonText, exitCode };
    } catch {
    }
  }
  return {
    ok: false,
    ...truncated ? { truncated: true } : {},
    error: truncated ? `\u8FDC\u7AEF\u8F93\u51FA\u8D85\u8FC7 2000 \u884C\u4E0A\u9650\u88AB\u622A\u65AD\uFF0C\u65E0\u6CD5\u5B8C\u6574\u89E3\u6790 JSON\uFF08exit=${exitCode}\uFF09\u3002` : encoding === "gzb64" ? `\u8FDC\u7AEF CLI \u538B\u7F29\u8F93\u51FA\u89E3\u538B\u6216\u89E3\u6790\u5931\u8D25\uFF08exit=${exitCode}\uFF09\u3002` : `\u8FDC\u7AEF CLI Base64 \u8F93\u51FA\u672A\u5305\u542B\u6709\u6548 JSON\uFF08exit=${exitCode}\uFF09\u3002`
  };
}
function extractMarkedCliJson(rawLines, opts = {}) {
  const lines = rawLines.map(cleanTerminalLine);
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const esc = escapeRegExp(suffix);
  const [errRe, endRe, beginGzB64, beginB64, beginPlain] = [
    new RegExp(`^@@OG-ERR${esc}\\s+127\\b`),
    new RegExp(`^@@OG-END${esc}\\s+(-?\\d+)\\b`),
    `@@OG-BEGIN-GZB64${suffix}`,
    `@@OG-BEGIN-B64${suffix}`,
    `@@OG-BEGIN${suffix}`
  ];
  if (lines.some((l) => errRe.test(l.trim()))) return { ok: false, cliMissing: true, error: "\u8FDC\u7AEF\u4E3B\u673A\u5C1A\u672A\u5B89\u88C5 owlgate CLI\u3002" };
  let [endIdx, exitCode] = [-1, 0];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = endRe.exec(lines[i].trim());
    if (m) {
      endIdx = i;
      exitCode = Number.parseInt(m[1], 10);
      break;
    }
  }
  if (endIdx < 0) {
    const notFound = lines.some((l) => /command not found|not recognized/i.test(l));
    return { ok: false, ...notFound ? { cliMissing: true } : {}, error: notFound ? "\u8FDC\u7AEF\u4E3B\u673A\u5C1A\u672A\u5B89\u88C5 owlgate CLI\u3002" : "\u672A\u6536\u5230\u8FDC\u7AEF CLI \u7ED3\u675F\u6807\u8BB0\u3002" };
  }
  let beginIdx = -1;
  let mode = "plain";
  for (let i = endIdx - 1; i >= 0; i -= 1) {
    const t = lines[i].trim();
    if (t === beginGzB64 || t === beginB64 || t === beginPlain) {
      beginIdx = i;
      mode = t === beginGzB64 ? "gzb64" : t === beginB64 ? "b64" : "plain";
      break;
    }
  }
  if (beginIdx < 0) {
    return { ok: false, ...opts.truncated ? { truncated: true } : {}, error: opts.truncated ? "\u8FDC\u7AEF\u8F93\u51FA\u8D85\u8FC7 2000 \u884C\u4E0A\u9650\u88AB\u622A\u65AD\uFF0C\u8D77\u59CB\u6807\u8BB0\u4E22\u5931\uFF0C\u65E0\u6CD5\u89E3\u6790 JSON\u3002" : "\u672A\u6536\u5230\u8FDC\u7AEF CLI \u8D77\u59CB\u6807\u8BB0\uFF08\u8F93\u51FA\u53EF\u80FD\u5DF2\u88AB\u622A\u65AD\uFF09\u3002" };
  }
  const bodyLines = lines.slice(beginIdx + 1, endIdx);
  if (mode === "gzb64" || mode === "b64") return decodeEncodedCliJson(bodyLines.join(""), mode, exitCode, Boolean(opts.truncated));
  for (const cand of [bodyLines.join("\n").trim(), bodyLines.join("").trim()]) {
    const jsonText = tryExtractJsonObject(cand);
    if (jsonText) return { ok: true, jsonText, exitCode };
  }
  return { ok: false, error: `\u8FDC\u7AEF CLI \u672A\u8FD4\u56DE\u6709\u6548 JSON\uFF08exit=${exitCode}\uFF09\u3002` };
}
var parseTerminalCursor = (v) => {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) {
    const n = Number.parseInt(v.trim(), 10);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
};
function isConfirmedHandleGoneError(err) {
  if (!err || typeof err !== "object" || err instanceof SyntaxError) return false;
  const e = err;
  if (e.killed === true || e.signal != null || e.code === "ETIMEDOUT" || e.code === "ECONNRESET" || e.code === "EPIPE") return false;
  const out = typeof e.stdout === "string" ? e.stdout.trim() : Buffer.isBuffer(e.stdout) ? e.stdout.toString("utf8").trim() : "";
  if (!out.startsWith("{")) return false;
  try {
    const p = JSON.parse(out);
    const d = p.error?.data;
    if (!d || typeof d !== "object" || d.orchestrationRequestId != null && String(d.orchestrationRequestId).trim() !== "") return false;
    if (d.effectsApplied !== void 0 && d.effectsApplied !== false || d.retrySafe !== void 0 && d.retrySafe !== true) return false;
    const outcome = d.deliveryOutcome !== void 0 ? String(d.deliveryOutcome).trim().toLowerCase() : void 0;
    if (outcome !== void 0 && outcome !== "not_delivered" || !(d.effectsApplied === false || d.retrySafe === true || outcome === "not_delivered")) return false;
    const msg = String(p.error?.message ?? "");
    return !/--retry-request\b/i.test(msg) && (HANDLE_GONE_CODE_RE.test(String(p.error?.code ?? "")) || HANDLE_GONE_MSG_RE.test(msg));
  } catch {
    return false;
  }
}
var isHostApiUnsupportedError = (err) => /not_permitted|method_not_found|unsupported|unknown method|invalid_params|capability|permission|not supported|unavailable/.test(extractExecErrorDetail(err).toLowerCase());
var isPermanentHostApiMethodUnsupportedError = (err) => /not_permitted|method_not_found|unsupported|unknown method|capability|permission|not supported/.test(extractExecErrorDetail(err).toLowerCase());
var isConfirmedHostApiHandleGoneError = (err) => {
  if (!err || typeof err !== "object") return false;
  const e = err;
  const [code, detail] = [String(e.code ?? e.data?.code ?? "").trim().toLowerCase(), extractExecErrorDetail(err).toLowerCase()];
  return !/timed out|etimedout|econnreset|epipe/.test(code) && !/timed out|etimedout|econnreset|epipe/.test(detail) && (HANDLE_GONE_CODE_RE.test(code) || HANDLE_GONE_MSG_RE.test(detail));
};
var extractRateLimitRetryAfterMs = (err) => {
  if (!err || typeof err !== "object") return null;
  const e = err;
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  if (code !== "rate_limited" && !/\brate_limited\b/.test(extractExecErrorDetail(err).toLowerCase())) return null;
  const raw = typeof e.retryAfterMs === "number" ? e.retryAfterMs : typeof e.data?.retryAfterMs === "number" ? e.data.retryAfterMs : 500;
  return Number.isFinite(raw) ? Math.min(5e3, Math.max(50, Math.round(raw))) : 500;
};
var createTrackedSubprocessTerminal = (opts) => trackCreate((async () => {
  const res = await opts.runJson(
    opts.orcaBin,
    ["terminal", "create", "--environment", opts.envName, "--worktree", opts.wt.selector, "--title", opts.title, "--keep-open", ...opts.wt.isWindows ? ["--shell", "powershell.exe"] : [], "--command", opts.command],
    opts.timeoutMs
  );
  if (res?.ok === false) throw new Error(extractExecErrorDetail(res.error ?? "terminal create failed"));
  const h = res?.result?.terminal?.handle ?? "";
  if (h) inFlightSyncTerminals.set(h, { envName: opts.envName, handle: h, orcaBin: opts.orcaBin, runJson: opts.runJson });
  return h;
})());
async function pollSubprocessTerminal(opts) {
  let pollAttempt = 0;
  let truncated = false;
  while (true) {
    opts.checkAborted?.();
    const tRead = Date.now();
    let readRes;
    try {
      readRes = await opts.runJson(opts.orcaBin, subTermArgs("read", opts.envName, opts.handle, ...opts.state.cursor !== null ? ["--cursor", String(opts.state.cursor)] : [], "--limit", "2000"), 8e3);
    } finally {
      opts.onRead?.(Date.now() - tRead);
    }
    opts.checkAborted?.();
    if (readRes?.ok === false) throw new Error("terminal read failed");
    const term = readRes?.result?.terminal;
    const tail = term?.tail ?? [];
    const [nextCur, oldestCur, latestCur] = [parseTerminalCursor(term?.nextCursor), parseTerminalCursor(term?.oldestCursor), parseTerminalCursor(term?.latestCursor)];
    const hasCursors = nextCur !== null;
    if (opts.state.cursor === opts.rewindInitialCursor && !opts.state.rewound && term?.limited && oldestCur !== null && (opts.rewindInitialCursor === null || oldestCur > 0) && Date.now() < opts.deadline) {
      if (opts.rewindInitialCursor === 0 && oldestCur > 0) truncated = true;
      opts.state.rewound = true;
      opts.accumulated.length = 0;
      opts.state.cursor = oldestCur;
      continue;
    }
    const prevCursor = opts.state.cursor;
    if (oldestCur !== null && (prevCursor !== null && oldestCur > prevCursor || opts.rewindInitialCursor === 0 && oldestCur > 0 && !opts.state.rewound)) {
      truncated = true;
    }
    if (!hasCursors) opts.accumulated.length = 0;
    const base = prevCursor ?? oldestCur;
    const sliceCount = opts.rewindInitialCursor === 0 && hasCursors && base !== null && nextCur >= base && tail.length > nextCur - base ? nextCur - base : tail.length;
    for (let i = 0; i < sliceCount && opts.accumulated.length < MAX_TERMINAL_LINES; i += 1) opts.accumulated.push(tail[i]);
    if (hasCursors) opts.state.cursor = nextCur;
    if (opts.isDone(opts.accumulated)) return { done: true, hasCursors, truncated };
    if (Date.now() >= opts.deadline) return { done: false, hasCursors, truncated };
    if (hasCursors && term?.limited && latestCur !== null && opts.state.cursor !== latestCur && opts.state.cursor !== prevCursor) continue;
    if (opts.pollIntervalMs <= 0) return { done: false, hasCursors, truncated };
    await sleep(opts.sleepStep(pollAttempt++));
  }
}
async function runOnPairedTerminal(startEpoch, buildDriver) {
  const tStart = Date.now();
  let mode = "create", stageMs = 0, readPolls = 0, readMs = 0, spawns = 0;
  const isAborted = () => isSyncAborted(startEpoch);
  const snapMetrics = () => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns });
  const fail2 = (error, fallback, m = mode) => ({ ok: false, fallback, error, metrics: { ...snapMetrics(), mode: m } });
  const driver = buildDriver({ isAborted, addStageMs: (ms) => {
    stageMs += ms;
  }, setStageMs: (ms) => {
    stageMs = ms;
  }, addRead: (ms) => {
    readPolls += 1;
    readMs += ms;
  }, addSpawn: (n = 1) => {
    spawns += n;
  }, getReadPolls: () => readPolls });
  const availErr = driver.checkAvailable?.();
  if (availErr) return fail2(availErr.error, availErr.fallback);
  if (isAborted()) return fail2(driver.abortBeforeCreateMsg, false);
  let [id, reusing, reusable] = ["", false, false];
  const cached = driver.getCached();
  if (cached && !cached.compatible) driver.evictCached(cached.id);
  else if (cached) {
    const sent = await driver.sendCached(cached.id);
    if (sent.status === "ok") {
      id = cached.id;
      reusing = true;
      reusable = true;
      mode = "send";
    } else if (sent.status === "fail") return fail2(sent.error, sent.fallback, "send");
    else mode = "recreate";
  }
  if (!reusing) {
    if (isAborted()) return fail2(driver.abortBeforeCreateMsg, false);
    const created = await driver.create();
    if (!created.ok) return fail2(created.error, created.fallback);
    [id, reusable] = [created.id, created.reusable];
    if (isAborted()) {
      driver.closeIfInFlight(id);
      return fail2(driver.abortAfterCreateMsg, false);
    }
  }
  let keepReusable = false;
  try {
    const polled = await driver.poll(id, reusable);
    if (!polled.ok) return fail2(polled.error, polled.fallback);
    if (polled.keepReusable) {
      driver.saveReusable(id);
      keepReusable = true;
    }
    return { ok: true, lines: polled.lines, truncated: polled.truncated, metrics: snapMetrics() };
  } finally {
    if (!keepReusable) driver.cleanup(id, reusing, isAborted());
  }
}
function runPairedTerminalOnce(orcaBin, envName, wt, title, command, opts) {
  const runJson = opts.runJson ?? runOrcaJsonAsync;
  const pollState = { cursor: 0, rewound: false };
  return runOnPairedTerminal(opts.startEpoch ?? syncTerminalEpoch, (ctx) => {
    const closeHandle = (h) => {
      inFlightSyncTerminals.delete(h);
      ctx.addSpawn();
      trackClose(runJson(orcaBin, subTermArgs("close", envName, h), 6e3));
    };
    return {
      abortBeforeCreateMsg: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u6253\u5F00\u7EC8\u7AEF\u3002`,
      abortAfterCreateMsg: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u5173\u95ED ${envName} \u7EC8\u7AEF\u3002`,
      getCached: () => {
        const c = opts.reuse ? envSyncTerminals.get(envName) : void 0;
        return c ? { id: c.handle, compatible: c.selector === wt.selector && c.isWindows === wt.isWindows } : null;
      },
      evictCached: (h) => {
        envSyncTerminals.delete(envName);
        closeHandle(h);
      },
      sendCached: async (h) => {
        let sendAttempted = false;
        try {
          pollState.cursor = envSyncTerminals.get(envName).cursor;
          if (pollState.cursor === null) {
            ctx.addSpawn();
            const p = await runJson(orcaBin, subTermArgs("read", envName, h, "--limit", "1"), 8e3);
            if (p?.ok === false) throw new Error("probe");
            pollState.cursor = parseTerminalCursor(p?.result?.terminal?.latestCursor) ?? parseTerminalCursor(p?.result?.terminal?.nextCursor);
          }
          const tSend = Date.now();
          ctx.addSpawn();
          sendAttempted = true;
          let sent;
          try {
            sent = await runJson(orcaBin, subTermArgs("send", envName, h, "--text", `${command}\r`), 12e3);
          } finally {
            ctx.setStageMs(Date.now() - tSend);
          }
          if (sent?.["ok"] === false) throw Object.assign(new Error(extractExecErrorDetail(sent["error"] ?? "terminal send failed")), { stdout: JSON.stringify(sent) });
          return { status: "ok" };
        } catch (err) {
          envSyncTerminals.delete(envName);
          if (sendAttempted && !isConfirmedHandleGoneError(err)) {
            closeHandle(h);
            return { status: "fail", fallback: false, error: `\u5411 ${envName} \u590D\u7528\u7EC8\u7AEF\u53D1\u9001\u547D\u4EE4\u5931\u8D25: ${extractExecErrorDetail(err)}` };
          }
          pollState.cursor = 0;
          return { status: "retry" };
        }
      },
      create: async () => {
        const tCreate = Date.now();
        ctx.addSpawn();
        try {
          const handle = await createTrackedSubprocessTerminal({ orcaBin, envName, wt, title, command, timeoutMs: 12e3, runJson });
          if (!handle) {
            envWorktreeCache.delete(envName);
            envProjectSetupsCache.delete(envName);
            return { ok: false, fallback: false, error: `\u4E3B\u673A ${envName} \u672A\u8FD4\u56DE\u7EC8\u7AEF\u53E5\u67C4\u3002` };
          }
          return { ok: true, id: handle, reusable: Boolean(opts.reuse) };
        } catch (err) {
          envWorktreeCache.delete(envName);
          envProjectSetupsCache.delete(envName);
          return { ok: false, fallback: false, error: `\u65E0\u6CD5\u5728 ${envName} \u6253\u5F00\u7EC8\u7AEF: ${err instanceof Error ? err.message : String(err)}` };
        } finally {
          ctx.setStageMs(Date.now() - tCreate);
        }
      },
      poll: async (handle) => {
        const accumulated = [];
        try {
          const { done, hasCursors, truncated } = await pollSubprocessTerminal({
            orcaBin,
            envName,
            handle,
            runJson,
            accumulated,
            state: pollState,
            rewindInitialCursor: 0,
            isDone: opts.isDone,
            deadline: Date.now() + opts.timeoutMs,
            pollIntervalMs: opts.pollIntervalMs,
            sleepStep: (a) => a === 0 ? Math.min(80, opts.pollIntervalMs) : a === 1 ? Math.min(150, opts.pollIntervalMs) : opts.pollIntervalMs,
            onRead: (ms) => {
              ctx.addSpawn();
              ctx.addRead(ms);
            }
          });
          return { ok: true, lines: accumulated, truncated, keepReusable: Boolean(opts.reuse && done && hasCursors && pollState.cursor !== null && !ctx.isAborted()) };
        } catch (err) {
          return { ok: false, fallback: false, error: err instanceof Error ? err.message : String(err) };
        }
      },
      saveReusable: (handle) => {
        inFlightSyncTerminals.delete(handle);
        envSyncTerminals.set(envName, { handle, selector: wt.selector, isWindows: wt.isWindows, orcaBin, runJson, cursor: pollState.cursor });
      },
      cleanup: (handle, reusing) => {
        if (opts.reuse || reusing) envSyncTerminals.delete(envName);
        if (handle && (inFlightSyncTerminals.has(handle) || reusing)) closeHandle(handle);
      },
      closeIfInFlight: (handle) => {
        if (inFlightSyncTerminals.has(handle)) closeHandle(handle);
      }
    };
  });
}
function runPairedTerminalViaHostApi(hostApi, envName, wt, title, command, opts) {
  return runOnPairedTerminal(opts.startEpoch, (ctx) => {
    const closeTerm = (id) => {
      inFlightHostApiTerminals.delete(id);
      trackClose(withCallTimeout(hostApi.call("terminal.close", { terminalId: id }), 6e3, "terminal.close"));
    };
    const canUseSendText = () => Boolean(opts.reuse && !hostApiSendTextUnsupported.has(hostApi) && hasHostMethod(hostApi, "terminal.sendText"));
    const attemptSendText = async (tid, isCachedReuse) => {
      const [sendDeadline, tSend] = [Date.now() + (opts.createTimeoutMs ?? 12e3), Date.now()];
      try {
        let sent = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            sent = await withCallTimeout(hostApi.call("terminal.sendText", { terminalId: tid, text: command, enter: true }), Math.max(50, sendDeadline - Date.now()), "terminal.sendText");
            break;
          } catch (err) {
            const retryAfterMs = extractRateLimitRetryAfterMs(err);
            if (retryAfterMs !== null && attempt < 2 && Date.now() < sendDeadline && !ctx.isAborted()) {
              await sleep(Math.min(retryAfterMs, Math.max(50, sendDeadline - Date.now())));
              continue;
            }
            throw err;
          }
        }
        ctx.addStageMs(Date.now() - tSend);
        if (sent && typeof sent === "object" && sent.accepted === true) return { status: "ok" };
        invalidateHostApiWorkspaceCache();
        if (isCachedReuse) hostApiSyncTerminals.delete(envName);
        closeTerm(tid);
        if (sent && typeof sent === "object" && sent.accepted === false || opts.isReadOnly) return { status: "retry" };
        return { status: "fail", fallback: false, error: "Host API terminal.sendText \u8FD4\u56DE\u5F02\u5E38\u72B6\u6001\uFF0C\u4E3A\u907F\u514D\u5199\u64CD\u4F5C\u91CD\u590D\u6267\u884C\u5DF2\u4E2D\u6B62\u3002" };
      } catch (err) {
        ctx.addStageMs(Date.now() - tSend);
        invalidateHostApiWorkspaceCache();
        if (isCachedReuse) hostApiSyncTerminals.delete(envName);
        if (isConfirmedHostApiHandleGoneError(err)) {
          if (!isCachedReuse) closeTerm(tid);
          return { status: "retry" };
        }
        closeTerm(tid);
        if (isPermanentHostApiMethodUnsupportedError(err)) {
          hostApiSendTextUnsupported.add(hostApi);
          return { status: "retry" };
        }
        if (isCachedReuse && opts.isReadOnly) return { status: "retry" };
        return { status: "fail", fallback: !isCachedReuse && opts.isReadOnly, error: `Host API terminal.sendText \u5931\u8D25: ${extractExecErrorDetail(err)}` };
      }
    };
    const createHostTerminal = async (params) => {
      let createTimedOut = false;
      const tCreate = Date.now();
      try {
        const rawCreateP = hostApi.call("terminal.create", params);
        void rawCreateP.then((late) => {
          const lateId = trimOpt(late?.terminalId);
          if (createTimedOut && lateId) closeTerm(lateId);
        }, () => {
        });
        const tid = await trackCreate((async () => {
          const id = trimOpt((await withCallTimeout(rawCreateP, opts.createTimeoutMs ?? 12e3, "terminal.create"))?.terminalId) ?? "";
          if (id) inFlightHostApiTerminals.set(id, { terminalId: id, hostApi });
          return id;
        })());
        ctx.addStageMs(Date.now() - tCreate);
        if (!tid) {
          invalidateHostApiWorkspaceCache();
          return { ok: false, fallback: opts.isReadOnly, error: "Host API terminal.create \u672A\u8FD4\u56DE terminalId" };
        }
        return { ok: true, terminalId: tid };
      } catch (err) {
        ctx.addStageMs(Date.now() - tCreate);
        createTimedOut = err instanceof Error && err.message.includes("timed out");
        invalidateHostApiWorkspaceCache();
        return { ok: false, fallback: opts.isReadOnly ? true : isHostApiUnsupportedError(err), error: `Host API terminal.create \u5931\u8D25: ${extractExecErrorDetail(err)}` };
      }
    };
    return {
      abortBeforeCreateMsg: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u6253\u5F00\u8FDC\u7AEF\u7EC8\u7AEF\u3002",
      abortAfterCreateMsg: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u5173\u95ED\u8FDC\u7AEF\u7EC8\u7AEF\u3002",
      checkAvailable: () => !hasHostMethod(hostApi, "terminal.create") || !hasHostMethod(hostApi, "terminal.read") || !hasHostMethod(hostApi, "terminal.close") ? { error: "Host API terminal methods unavailable", fallback: true } : null,
      getCached: () => {
        const c = opts.reuse ? hostApiSyncTerminals.get(envName) : void 0;
        return c ? { id: c.terminalId, compatible: c.hostApi === hostApi && c.workspaceId === wt.workspaceId && c.isWindows === wt.isWindows && canUseSendText() } : null;
      },
      evictCached: (tid) => {
        hostApiSyncTerminals.delete(envName);
        closeTerm(tid);
      },
      sendCached: (tid) => attemptSendText(tid, true),
      create: async () => {
        let needOneShot = !canUseSendText();
        if (!needOneShot) {
          const created = await createHostTerminal({ workspaceId: wt.workspaceId, title });
          if (!created.ok) return created;
          if (ctx.isAborted()) {
            if (inFlightHostApiTerminals.has(created.terminalId)) closeTerm(created.terminalId);
            return { ok: false, fallback: false, error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u5173\u95ED\u8FDC\u7AEF\u7EC8\u7AEF\u3002" };
          }
          const sent = await attemptSendText(created.terminalId, false);
          if (sent.status === "ok") return { ok: true, id: created.terminalId, reusable: true };
          if (sent.status === "fail") return { ok: false, fallback: sent.fallback, error: sent.error };
          needOneShot = true;
        }
        const oneShot = await createHostTerminal({ workspaceId: wt.workspaceId, title, command });
        return oneShot.ok ? { ok: true, id: oneShot.terminalId, reusable: false } : oneShot;
      },
      poll: async (terminalId, reusable) => {
        const deadline = Date.now() + opts.timeoutMs;
        let pollAttempt = 0;
        while (true) {
          const tRead = Date.now();
          let res;
          try {
            res = await withCallTimeout(hostApi.call("terminal.read", { terminalId, maxLines: 2e3 }), Math.min(8e3, Math.max(1e3, deadline - Date.now())), "terminal.read");
          } catch (err) {
            ctx.addRead(Date.now() - tRead);
            const retryAfterMs = extractRateLimitRetryAfterMs(err);
            if (retryAfterMs !== null && Date.now() < deadline && !ctx.isAborted()) {
              await sleep(Math.min(retryAfterMs, Math.max(50, deadline - Date.now())));
              continue;
            }
            return { ok: false, fallback: opts.isReadOnly && ctx.getReadPolls() === 1 && isHostApiUnsupportedError(err), error: `Host API terminal.read \u5931\u8D25: ${extractExecErrorDetail(err)}` };
          }
          ctx.addRead(Date.now() - tRead);
          const [lastLines, lastTruncated] = [Array.isArray(res?.lines) ? res.lines : [], Boolean(res?.truncated)];
          const done = opts.isDone(lastLines);
          if (done || Date.now() >= deadline) return { ok: true, lines: lastLines, truncated: lastTruncated, keepReusable: Boolean(done && reusable && !lastTruncated && lastLines.length < HOST_API_SCROLLBACK_ROTATE_LINES && !ctx.isAborted()) };
          if (ctx.isAborted()) return { ok: false, fallback: false, error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u4E2D\u6B62\u8FDC\u7AEF\u8BFB\u53D6\u3002" };
          if (opts.pollIntervalMs <= 0) return { ok: true, lines: lastLines, truncated: lastTruncated, keepReusable: false };
          await sleep(Math.min(pollAttempt === 0 ? 40 : pollAttempt === 1 ? 80 : pollAttempt === 2 ? 120 : 200, opts.pollIntervalMs));
          pollAttempt += 1;
        }
      },
      saveReusable: (terminalId) => {
        inFlightHostApiTerminals.delete(terminalId);
        hostApiSyncTerminals.set(envName, { terminalId, workspaceId: wt.workspaceId, isWindows: wt.isWindows, hostApi });
      },
      cleanup: (terminalId, reusing, aborted) => {
        if (hostApiSyncTerminals.get(envName)?.terminalId === terminalId) hostApiSyncTerminals.delete(envName);
        if (terminalId && (inFlightHostApiTerminals.has(terminalId) || reusing && !aborted)) closeTerm(terminalId);
      },
      closeIfInFlight: (terminalId) => {
        if (inFlightHostApiTerminals.has(terminalId)) closeTerm(terminalId);
      }
    };
  });
}
async function fetchChunkedRemotePayload(manifest, isWindows, runStep) {
  const totalSlices = Math.ceil(manifest.totalChars / CHUNK_SLICE_CHARS);
  if (totalSlices > CHUNK_MAX_SLICES) {
    const cleanNonce = randomBytes3(4).toString("hex");
    await runStep(buildChunkCleanupCommand(manifest.token, isWindows, { nonce: cleanNonce }), cleanNonce).catch(() => {
    });
    return { ok: false, error: `\u8FDC\u7AEF\u8F93\u51FA\u8FC7\u5927\uFF08${manifest.totalChars} \u5B57\u7B26\uFF0C\u8D85\u51FA ${CHUNK_MAX_SLICES} \u5206\u7247\u4E0A\u9650\uFF09\u3002` };
  }
  const parts = [];
  let cleaned = false;
  try {
    for (let idx = 0; idx < totalSlices; idx += 1) {
      const offset = idx * CHUNK_SLICE_CHARS, len = Math.min(CHUNK_SLICE_CHARS, manifest.totalChars - offset), isLast = idx === totalSlices - 1;
      const sliceNonce = randomBytes3(4).toString("hex");
      const stepRes = await runStep(buildChunkSliceCommand(manifest.token, offset, len, isWindows, { nonce: sliceNonce, cleanup: isLast }), sliceNonce);
      if (!stepRes.ok) return { ok: false, error: stepRes.error };
      if (isLast) cleaned = true;
      const slice = extractChunkSlice(stepRes.lines, { nonce: sliceNonce });
      if (!slice.ok) return { ok: false, error: slice.error };
      parts.push(slice.data);
    }
  } finally {
    if (!cleaned) {
      const cleanNonce = randomBytes3(4).toString("hex");
      await runStep(buildChunkCleanupCommand(manifest.token, isWindows, { nonce: cleanNonce }), cleanNonce).catch(() => {
      });
    }
  }
  const combined = parts.join("");
  if (combined.length !== manifest.totalChars) {
    return { ok: false, error: `\u8FDC\u7AEF\u5206\u9875\u8F93\u51FA\u957F\u5EA6\u4E0D\u4E00\u81F4\uFF08\u9884\u671F ${manifest.totalChars}\uFF0C\u5B9E\u9645 ${combined.length}\uFF09\u3002` };
  }
  return decodeEncodedCliJson(combined, manifest.encoding, manifest.exitCode, false);
}
async function runMarkedHostApiCommand(opts) {
  const runSingleHostStep = async (rawCmd, nonce) => {
    const hostCmd = opts.wt.isWindows ? wrapWindowsHostApiCommand(rawCmd) : rawCmd;
    if (!hostCmd) return null;
    const run = () => opts.enqueue && isSyncAborted(opts.startEpoch) ? Promise.resolve({ ok: false, fallback: false, error: opts.abortMsg ?? "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u8FDC\u7AEF\u547D\u4EE4\u3002", metrics: { mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: 0, spawns: 0 } }) : runPairedTerminalViaHostApi(opts.hostApi, opts.envName, opts.wt, "[owlgate \xB7 sync]", hostCmd, {
      timeoutMs: opts.timeoutMs,
      ...opts.createTimeoutMs !== void 0 ? { createTimeoutMs: opts.createTimeoutMs } : {},
      pollIntervalMs: opts.pollIntervalMs,
      startEpoch: opts.startEpoch,
      isReadOnly: opts.isReadOnly,
      reuse: true,
      isDone: (lines) => isMarkedCommandDone(lines, nonce)
    });
    return opts.enqueue ? enqueueEnvCommand(opts.envName, run) : run();
  };
  const attempt = async () => {
    const nonce = randomBytes3(4).toString("hex");
    const hostRun = await runSingleHostStep(opts.buildCmd(nonce), nonce);
    if (!hostRun) return null;
    if (!hostRun.ok) return { hostRun, extracted: null };
    const manifest = extractChunkedManifest(hostRun.lines, { nonce });
    if (manifest) {
      const extracted = await fetchChunkedRemotePayload(manifest, opts.wt.isWindows, async (sliceRawCmd, sliceNonce) => {
        const sRun = await runSingleHostStep(sliceRawCmd, sliceNonce);
        if (!sRun) return { ok: false, error: "\u8FDC\u7AEF\u5206\u7247\u8BFB\u53D6\u547D\u4EE4\u8D85\u51FA\u957F\u5EA6\u4E0A\u9650\u3002" };
        return sRun.ok ? { ok: true, lines: sRun.lines } : { ok: false, error: sRun.error };
      });
      return { hostRun, extracted };
    }
    return { hostRun, extracted: extractMarkedCliJson(hostRun.lines, { nonce, truncated: hostRun.truncated }) };
  };
  let res = await attempt();
  if (!res) return null;
  if (res.hostRun.ok && res.extracted && !res.extracted.ok && !res.extracted.cliMissing) {
    closeSyncTerminalForEnv(opts.envName);
    if (opts.isReadOnly && (res.extracted.truncated || res.hostRun.metrics.mode === "send")) {
      const retry = await attempt();
      if (retry) res = retry;
    }
  }
  return res;
}
function finalizeRemoteCliOutput(extracted, report) {
  if (!extracted.ok) {
    report(false, extracted.error);
    return { ok: false, output: null, ...extracted.cliMissing ? { cliMissing: true } : {}, error: extracted.error };
  }
  const checked = validateCliOutput2(JSON.parse(extracted.jsonText));
  if (!checked.ok) {
    report(false, "\u8FDC\u7AEF JSON \u672A\u901A\u8FC7 schema \u6821\u9A8C\u3002");
    return { ok: false, output: null, error: "\u8FDC\u7AEF JSON \u672A\u901A\u8FC7 schema \u6821\u9A8C\u3002" };
  }
  const errMsg3 = checked.value.ok ? void 0 : checked.value.error?.message ?? "\u8FDC\u7AEF\u547D\u4EE4\u6267\u884C\u5931\u8D25";
  report(checked.value.ok, errMsg3);
  return { ok: checked.value.ok, output: checked.value, ...errMsg3 ? { error: errMsg3 } : {} };
}
async function runCliOnPairedEnv(envName, args, opts = {}) {
  const [tTotal, startEpoch] = [Date.now(), syncTerminalEpoch];
  if (syncTransportDeactivated) return { ok: false, output: null, error: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u6267\u884C\u8FDC\u7AEF\u547D\u4EE4\u3002` };
  return enqueueEnvCommand(envName, async () => {
    if (isSyncAborted(startEpoch)) return { ok: false, output: null, error: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u6267\u884C\u8FDC\u7AEF\u547D\u4EE4\u3002` };
    const [cmdLabel, isReadOnly] = [args.slice(0, 2).join(" ") || "cli", isReadOnlyRemoteArgs(args)];
    if (opts.hostApi) {
      const viaHost = await resolvePairedEnvViaHostApi(opts.hostApi, envName, opts.envId, 1e4, { runtimeId: opts.runtimeId ?? null });
      if (viaHost.ok) {
        if (viaHost.wt.worktrees.length > 0) opts.onWorktrees?.(envName, viaHost.wt.worktrees);
        const res = await runMarkedHostApiCommand({ hostApi: opts.hostApi, envName, wt: viaHost.wt, buildCmd: (nonce) => buildPairedEnvCommand(args, viaHost.wt.isWindows, { nonce }), timeoutMs: opts.timeoutMs ?? 2e4, createTimeoutMs: opts.createTimeoutMs, pollIntervalMs: opts.pollIntervalMs ?? 200, startEpoch, isReadOnly });
        if (res) {
          const { hostRun, extracted: extracted2 } = res;
          const reportHost = (ok, error) => opts.onExecDiag?.({ envName, command: cmdLabel, transport: "host_api", ...hostRun.metrics, totalMs: Date.now() - tTotal, spawns: 0, ok, ...error ? { error } : {} });
          if (hostRun.ok && extracted2) return finalizeRemoteCliOutput(extracted2, reportHost);
          if (!hostRun.ok) {
            if (!hostRun.fallback) {
              reportHost(false, hostRun.error);
              return { ok: false, output: null, error: hostRun.error };
            }
            opts.onDiag?.("warn", `Host API fallback to CLI for ${envName} (${cmdLabel}): ${hostRun.error}`);
          }
        } else opts.onDiag?.("info", `Host API Windows command too long for ${envName} (${cmdLabel}); falling back to CLI`);
      } else if (viaHost.shortCircuited) {
        if (viaHost.firstShortCircuit) opts.onDiag?.("info", `Host API paired workspace probe skipped (${viaHost.reason}); using CLI transport`);
      } else opts.onDiag?.("warn", `Host API workspace lookup fallback for ${envName} (${cmdLabel}): ${viaHost.reason}`);
    }
    const [orcaBin, runJson, cachedWt, curStamp] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync, envWorktreeCache.get(envName), environmentsConfigFingerprint()];
    const wtSpawns = cachedWt?.selector && (curStamp === null || cachedWt.stamp === curStamp) ? 0 : 1;
    const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, false, opts.onWorktrees);
    if (!wt) {
      const error = `\u4E3B\u673A ${envName} \u4E0A\u672A\u627E\u5230\u53EF\u7528\u5DE5\u4F5C\u533A\u6216\u672A\u8FDE\u901A\u3002`;
      opts.onExecDiag?.({ envName, command: cmdLabel, transport: "orca_subprocess", mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: Date.now() - tTotal, spawns: wtSpawns, ok: false, error });
      return { ok: false, output: null, error };
    }
    const subNonce = randomBytes3(4).toString("hex");
    let extraSpawns = 0;
    const runSubStep = (stepCmd, stepNonce) => runPairedTerminalOnce(orcaBin, envName, wt, "[owlgate \xB7 sync]", stepCmd, {
      timeoutMs: opts.timeoutMs ?? 2e4,
      pollIntervalMs: opts.pollIntervalMs ?? 250,
      reuse: true,
      runJson,
      startEpoch,
      isDone: (lines) => isMarkedCommandDone(lines, stepNonce)
    });
    const run = await runSubStep(buildPairedEnvCommand(args, wt.isWindows, { nonce: subNonce }), subNonce);
    const report = (ok, error) => opts.onExecDiag?.({ envName, command: cmdLabel, transport: "orca_subprocess", ...run.metrics, totalMs: Date.now() - tTotal, spawns: run.metrics.spawns + wtSpawns + extraSpawns, ok, ...error ? { error } : {} });
    if (!run.ok) {
      report(false, run.error);
      return { ok: false, output: null, error: run.error };
    }
    const manifest = extractChunkedManifest(run.lines, { nonce: subNonce });
    const extracted = manifest ? await fetchChunkedRemotePayload(manifest, wt.isWindows, async (sliceCmd, sliceNonce) => {
      const sRun = await runSubStep(sliceCmd, sliceNonce);
      extraSpawns += sRun.metrics.spawns;
      return sRun.ok ? { ok: true, lines: sRun.lines } : { ok: false, error: sRun.error };
    }) : extractMarkedCliJson(run.lines, { nonce: subNonce, truncated: run.truncated });
    return finalizeRemoteCliOutput(extracted, report);
  });
}
var resolveInstallChunkSize = (orcaBin, explicitChunkSize, platform = process.platform) => explicitChunkSize !== void 0 ? Math.max(256, explicitChunkSize) : platform === "win32" ? /\.(?:cmd|bat)$/i.test(orcaBin.trim()) ? 6e3 : 24e3 : 32e3;
var REMOTE_BUNDLED_INSTALLER_JS = String.raw`const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),payloadFile=process.argv[2],nodeBin=process.execPath,isWin=process.platform==="win32";
const installRoot=isWin?path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),"AppData","Local"),"owlgate"):path.join(os.homedir(),".local","share","owlgate");
const suffix=process.pid+"-"+Math.random().toString(36).slice(2,10),staging=path.join(installRoot,".staging-"+suffix),backup=path.join(installRoot,".backup-"+suffix),lockFile=path.join(installRoot,".install.lock");
const allowed=new Set(["bin/owlgate.mjs","bin/owlgate.bundle.mjs","policy/default.yaml","policy/l2-rules.yaml","prompts/reviewer.md","prompts/oracle-plan.md","prompts/oracle-decide.md","prompts/oracle-arbitrate.md"]),required=["bin/owlgate.mjs","bin/owlgate.bundle.mjs","policy/default.yaml","policy/l2-rules.yaml"];
const rm=(p,rec)=>{try{fs.rmSync(p,rec?{recursive:true,force:true}:{force:true})}catch{}},hasMarkerLine=(t,m,ci)=>t.split(/\r?\n/).some(l=>(ci?l.trim().toLowerCase():l.trim())===(ci?m.toLowerCase():m));
const assertNotSymlink=(target,kind,msg)=>{try{const st=fs.lstatSync(target);if(st.isSymbolicLink()||(kind==="dir"?!st.isDirectory():!st.isFile()))throw new Error(msg)}catch(e){if(!e||e.code!=="ENOENT")throw e}};
const swapped=[];let committed=false,restoreFailed=false,lockAcquired=false,shimTmp=null,shimBakPath=null,shimPreserved=false;
const cleanup=k=>{if(shimTmp)rm(shimTmp,false);if(!k){rm(backup,true);if(shimBakPath)rm(shimBakPath,false)}rm(staging,true);if(lockAcquired){lockAcquired=false;rm(lockFile,false)}};
const swapIn=(src,dst,bak,isShim)=>{let hadPrev=false;if(fs.existsSync(dst)){if(!isShim)fs.mkdirSync(path.dirname(bak),{recursive:true});fs.renameSync(dst,bak);hadPrev=true;if(isShim)shimBakPath=bak}try{fs.renameSync(src,dst);if(isShim)shimTmp=null;swapped.push({dst,bak,hadPrev})}catch(err){if(hadPrev){try{fs.renameSync(bak,dst);if(isShim)shimBakPath=null}catch{restoreFailed=true}}throw err}};
try{
const parsed=JSON.parse(fs.readFileSync(payloadFile,"utf8"));if(!parsed||typeof parsed!=="object"||!parsed.files||typeof parsed.files!=="object")throw new Error("Invalid bundle payload");
for(const req of required)if(typeof parsed.files[req]!=="string")throw new Error("Missing "+req);
const entries=Object.entries(parsed.files);for(const[rel,content]of entries)if(!allowed.has(rel)||typeof content!=="string")throw new Error("Unexpected file "+rel);
assertNotSymlink(installRoot,"dir","Install root is not a directory");fs.mkdirSync(installRoot,{recursive:true});
if(fs.existsSync(lockFile)){let stale=false;try{const rawPid=fs.readFileSync(lockFile,"utf8").trim(),lp=Number.parseInt(rawPid,10);if(!rawPid||!Number.isFinite(lp)||lp<=0)stale=true;else{try{process.kill(lp,0)}catch(ke){if(ke&&ke.code==="ESRCH")stale=true}}if(!stale){const lst=fs.lstatSync(lockFile);if(lst&&typeof lst.mtimeMs==="number"&&Date.now()-lst.mtimeMs>600000)stale=true}}catch{stale=true}if(stale)rm(lockFile,false);else throw new Error("Another OwlGate install is already in progress")}
try{fs.writeFileSync(lockFile,String(process.pid),{encoding:"utf8",flag:"wx"});lockAcquired=true}catch(le){if(!le||le.code!=="EEXIST")rm(lockFile,false);throw le}
for(const sub of new Set(entries.map(([rel])=>rel.split("/")[0])))assertNotSymlink(path.join(installRoot,sub),"dir","Target path is not a directory: "+sub);
for(const[rel]of entries)assertNotSymlink(path.join(installRoot,...rel.split("/")),"file","Target file is not a regular file: "+rel);
fs.mkdirSync(staging,{recursive:true});for(const[rel,content]of entries){const stg=path.join(staging,...rel.split("/"));fs.mkdirSync(path.dirname(stg),{recursive:true});fs.writeFileSync(stg,content,"utf8")}
if(!isWin)fs.chmodSync(path.join(staging,"bin","owlgate.mjs"),0o755);
fs.mkdirSync(backup,{recursive:true});for(const[rel]of entries){const parts=rel.split("/"),dst=path.join(installRoot,...parts);fs.mkdirSync(path.dirname(dst),{recursive:true});swapIn(path.join(staging,...parts),dst,path.join(backup,...parts),false)}
const bundle=path.join(installRoot,"bin","owlgate.bundle.mjs"),shimDir=isWin?installRoot:path.join(os.homedir(),".local","bin"),shim=path.join(shimDir,isWin?"owlgate.cmd":"owlgate"),marker=isWin?"rem owlgate-plugin-shim":"# owlgate-plugin-shim";
if(!isWin)fs.mkdirSync(shimDir,{recursive:true});
let exists=false,managed=true;try{const st=fs.lstatSync(shim);exists=true;managed=!st.isSymbolicLink()&&st.isFile()&&hasMarkerLine(fs.readFileSync(shim,"utf8"),marker,isWin)}catch(e){if(!e||e.code!=="ENOENT"){exists=true;managed=false}}
if(exists&&!managed)shimPreserved=true;else{const q=s=>"'"+s.replace(/'/g,"'\\''")+"'",desired=isWin?"@echo off\r\n"+marker+"\r\nsetlocal\r\nset \"NODE_USE_ENV_PROXY=1\"\r\n\""+nodeBin+"\" \""+bundle+"\" %*\r\n":"#!/bin/sh\n"+marker+"\nNODE_USE_ENV_PROXY=1 exec "+q(nodeBin)+" "+q(bundle)+" \"$@\"\n";shimTmp=path.join(shimDir,".owlgate-shim-"+suffix);if(!isWin){fs.writeFileSync(shimTmp,desired,{encoding:"utf8",mode:0o755});fs.chmodSync(shimTmp,0o755)}else fs.writeFileSync(shimTmp,desired,"utf8");swapIn(shimTmp,shim,path.join(shimDir,".owlgate-shim-bak-"+suffix),true)}
committed=true;}catch(err){if(!committed)for(let i=swapped.length-1;i>=0;i-=1){const s=swapped[i];if(s.hadPrev){try{fs.renameSync(s.bak,s.dst)}catch{try{fs.rmSync(s.dst,{force:true});fs.renameSync(s.bak,s.dst)}catch{restoreFailed=true}}}else rm(s.dst,false)}cleanup(restoreFailed);const msg=(err&&err.message?err.message:String(err))+(restoreFailed?" (backup retained at "+backup+")":"");process.stdout.write("\n@@OG"+"-INSTALL-ERR "+msg.replace(/[\r\n]+/g," ")+"\n");process.exit(1)}
cleanup(false);process.stdout.write("\n@@OG"+"-INSTALL-OK"+(shimPreserved?" SHIM-PRESERVED":"")+"\n");process.exit(0);`;
var REMOTE_BOOTSTRAP_LINES = [
  'const R=require,f=R("fs"),H=process.argv.at(-1),B="@@OG"+"-PAYLOAD-BEGIN",E="@@OG"+"-PAYLOAD-END";',
  'let b="",d=0,F=e=>{if(!d){d=1;process.stdout.write("\\n@@OG"+"-INSTALL-ERR "+String(e&&e.message||e).replace(/\\s+/g," ")+"\\n");process.exit(1)}};',
  "try{if(process.stdin.isTTY&&process.stdin.setRawMode)process.stdin.setRawMode(true)}catch{}",
  'process.stdin.setEncoding("utf8").on("data",k=>{if(d)return;b+=k;if(b.length>1e7)return F("limit");const j=b.indexOf(E);if(j<0)return;d=1;let t="",r=1;',
  'try{const i=b.indexOf(B);if(i<0||i>j)throw"delims";const g=Buffer.from(b.slice(i+B.length,j).replace(/\\x1b\\[[0-9;?]*[ -/]*[@-~]/g,"").replace(/[^A-Za-z0-9+/=]/g,""),"base64");',
  'if(R("crypto").createHash("sha256").update(g).digest("hex")!==H)throw"Payload SHA-256 mismatch";',
  'const u=R("zlib").gunzipSync(g);t=f.mkdtempSync(R("os").tmpdir()+"/og-");f.writeFileSync(t+"/i.cjs",JSON.parse(u).installer);f.writeFileSync(t+"/p.json",u);',
  'r=R("child_process").spawnSync(process.execPath,[t+"/i.cjs",t+"/p.json"],{stdio:"inherit"}).status??1}catch(e){d=0;return F(e)}finally{if(t)f.rmSync(t,{recursive:true,force:true})}process.exit(r)}).on("end",()=>F("eof"));',
  'process.stdout.write("\\n@@OG"+"-INSTALL-READY\\n");'
];
function packBundledCliPayload(pluginRoot = resolvePluginRoot()) {
  const [files, fileNames] = [{}, []];
  for (const [list, req] of [[BUNDLED_CLI_REQUIRED_FILES, true], [BUNDLED_CLI_OPTIONAL_FILES, false]]) {
    for (const rel of list) {
      const abs = join11(pluginRoot, ...rel.split("/"));
      if (!existsSync14(abs)) {
        if (req) return { ok: false, error: `\u672A\u627E\u5230\u63D2\u4EF6\u5185\u7F6E\u7684 CLI \u6587\u4EF6\uFF1A${rel}` };
        continue;
      }
      files[rel] = readFileSync10(abs, "utf8");
      fileNames.push(rel);
    }
  }
  const gz = gzipSync(Buffer.from(JSON.stringify({ installer: REMOTE_BUNDLED_INSTALLER_JS, files }), "utf8"), { level: 9 });
  return { ok: true, payload: { version: PLUGIN_VERSION, sha256: createHash6("sha256").update(gz).digest("hex"), base64: gz.toString("base64"), fileNames } };
}
function buildCliInstallCommand(isWindows, expectedSha256) {
  const sha = expectedSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(sha)) throw new Error(`Invalid payload SHA-256 digest: ${expectedSha256}`);
  if (isWindows) {
    return `try { $ErrorActionPreference = "Stop"; $nodeCmd = Get-Command node -ErrorAction Stop; $nodeBin = $nodeCmd.Source; $nodeMaj = [int](& $nodeBin -p "process.versions.node.split('.')[0]"); if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" }; $r = "$env:LOCALAPPDATA\\owlgate"; $boot = "$r\\.boot-$PID-$(Get-Random)"; New-Item -ItemType Directory -Force -Path $boot | Out-Null; try { $code = '${REMOTE_BOOTSTRAP_LINES.join(" ")}'; Set-Content -LiteralPath "$boot\\boot.cjs" -Value $code -Encoding Ascii; & $nodeBin "$boot\\boot.cjs" "${sha}"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } } finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $boot } } catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`;
  }
  return [
    `N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { N="$c"; break; }; done`,
    `if [ -z "$N" ]; then printf '\\n%s%s Node >= 24 required\\n' '@@OG' '-INSTALL-ERR'; else`,
    `stty -echo -icanon 2>/dev/null || true`,
    `"$N" -e '${REMOTE_BOOTSTRAP_LINES.join("\n")}' "${sha}"`,
    `fi`
  ].join("\n");
}
async function installCliOnPairedEnv(envName, opts = {}) {
  const packed = packBundledCliPayload(opts.pluginRoot);
  if (!packed.ok) return { ok: false, message: packed.error };
  const [{ payload }, deadline, startEpoch, abortMsg] = [packed, Date.now() + (opts.timeoutMs ?? 9e4), syncTerminalEpoch, `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002`];
  if (syncTransportDeactivated) return { ok: false, message: abortMsg };
  return enqueueEnvCommand(envName, async () => {
    const assertActive = () => {
      if (isSyncAborted(startEpoch)) throw new Error(abortMsg);
    };
    if (isSyncAborted(startEpoch)) return { ok: false, message: abortMsg };
    const [orcaBin, wt] = [opts.orcaBin ?? resolveOrcaCliBin(), await resolvePairedEnvWorktreeAsync(opts.orcaBin ?? resolveOrcaCliBin(), envName)];
    const chunkSize = resolveInstallChunkSize(orcaBin, opts.chunkSize);
    if (isSyncAborted(startEpoch)) return { ok: false, message: abortMsg };
    if (!wt) return { ok: false, message: `\u4E3B\u673A ${envName} \u4E0A\u672A\u627E\u5230\u53EF\u7528\u5DE5\u4F5C\u533A\u3002` };
    let handle = "";
    try {
      const createBudget = deadline - Date.now();
      if (createBudget <= 0) return { ok: false, message: `${envName} \u5B89\u88C5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u3002` };
      handle = await createTrackedSubprocessTerminal({ orcaBin, envName, wt, title: "[owlgate \xB7 install]", command: buildCliInstallCommand(wt.isWindows, payload.sha256), timeoutMs: Math.min(12e3, createBudget), runJson: runOrcaJsonAsync });
    } catch (err) {
      envWorktreeCache.delete(envName);
      return { ok: false, message: `\u65E0\u6CD5\u5728 ${envName} \u6253\u5F00\u7EC8\u7AEF: ${extractExecErrorDetail(err)}` };
    }
    if (!handle) {
      envWorktreeCache.delete(envName);
      return { ok: false, message: `\u4E3B\u673A ${envName} \u672A\u8FD4\u56DE\u7EC8\u7AEF\u53E5\u67C4\u3002` };
    }
    const accumulated = [];
    const pollState = { cursor: null, rewound: false };
    const pollFor = (pred, pollDeadline) => pollSubprocessTerminal({ orcaBin, envName, handle, runJson: runOrcaJsonAsync, accumulated, state: pollState, rewindInitialCursor: null, isDone: (lines) => lines.some((raw) => pred(cleanTerminalLine(raw).trim())), deadline: pollDeadline, pollIntervalMs: 350, sleepStep: (a) => a === 0 ? 100 : a === 1 ? 200 : 350, checkAborted: assertActive });
    try {
      assertActive();
      const { done: ready } = await pollFor((t) => t === INSTALL_READY_MARKER || INSTALL_ERR_RE.test(t), Math.min(deadline, Date.now() + 2e4));
      const earlyErr = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      if (earlyErr) return { ok: false, message: `${envName} \u5B89\u88C5\u5931\u8D25\uFF1A${earlyErr.trim()}` };
      if (!ready) return { ok: false, message: `${envName} \u5B89\u88C5\u5668\u542F\u52A8\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A Node >= 24\u3002` };
      const framedPayload = `${PAYLOAD_BEGIN_MARKER}${payload.base64}${PAYLOAD_END_MARKER}`;
      const totalChunks = Math.ceil(framedPayload.length / chunkSize);
      for (let i = 0, chunkIdx = 1; i < framedPayload.length; i += chunkSize, chunkIdx += 1) {
        assertActive();
        const [remainingMs, timeoutErr] = [deadline - Date.now(), `${envName} \u5B89\u88C5\u5305\u4F20\u8F93\u8D85\u65F6\uFF08\u7B2C ${chunkIdx}/${totalChunks} \u6BB5\uFF09\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u3002`];
        if (remainingMs <= 0) throw new Error(timeoutErr);
        let sent;
        try {
          sent = await runOrcaJsonAsync(orcaBin, subTermArgs("send", envName, handle, "--text", framedPayload.slice(i, i + chunkSize)), Math.min(25e3, remainingMs));
        } catch (err) {
          if (isExecTimeoutError(err) || Date.now() >= deadline) throw new Error(timeoutErr);
          throw new Error(`\u5411 ${envName} \u4F20\u8F93\u5B89\u88C5\u5305\u5931\u8D25\uFF08\u7B2C ${chunkIdx}/${totalChunks} \u6BB5\uFF09\uFF1A${extractExecErrorDetail(err)}`);
        }
        if (sent?.["ok"] === false) throw new Error(`\u5411 ${envName} \u4F20\u8F93\u5B89\u88C5\u5305\u5931\u8D25\uFF08\u7B2C ${chunkIdx}/${totalChunks} \u6BB5\uFF09\uFF1A${extractExecErrorDetail(sent["error"] ?? "terminal send failed")}`);
        if (Date.now() >= deadline) throw new Error(`${envName} \u5B89\u88C5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u3002`);
      }
      await pollFor((t) => INSTALL_OK_RE.test(t) || INSTALL_ERR_RE.test(t), deadline);
      const okLine = accumulated.map((l) => cleanTerminalLine(l).trim()).find((l) => INSTALL_OK_RE.test(l));
      if (okLine) {
        closeSyncTerminalForEnv(envName);
        return { ok: true, message: okLine.includes("SHIM-PRESERVED") ? `${envName} CLI \u5DF2\u540C\u6B65\u4E3A\u63D2\u4EF6\u5185\u7F6E\u7248\u672C v${payload.version}\uFF08\u5DF2\u4FDD\u7559\u73B0\u6709\u7684\u975E\u63D2\u4EF6\u7BA1\u7406 shim\uFF09` : `${envName} CLI \u5DF2\u540C\u6B65\u4E3A\u63D2\u4EF6\u5185\u7F6E\u7248\u672C v${payload.version}` };
      }
      const errLine = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      return { ok: false, message: errLine ? `${envName} \u5B89\u88C5\u5931\u8D25\uFF1A${errLine.trim()}` : `${envName} \u5B89\u88C5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u4E0E Node >= 24\u3002` };
    } catch (err) {
      return { ok: false, message: extractExecErrorDetail(err) };
    } finally {
      if (inFlightSyncTerminals.delete(handle)) await trackClose(runOrcaJsonAsync(orcaBin, subTermArgs("close", envName, handle), 6e3));
    }
  });
}
var buildRemoteAgentResumeCommand = (agent, sessionId) => {
  const [cleanId, a] = [sessionId.trim(), agent.trim().toLowerCase()];
  if (!SAFE_RESUME_SESSION_ID_RE.test(cleanId)) return null;
  if (a === "claude") return `claude --resume ${cleanId}`;
  if (a === "codex") return `codex resume ${cleanId}`;
  if (a === "antigravity" || a === "agy") return `agy --resume ${cleanId}`;
  if (a === "opencode") return `opencode --session ${cleanId}`;
  return null;
};
function normJumpPath(p) {
  if (typeof p !== "string") return "";
  let s = p.trim().replace(/\\/g, "/");
  if (!s) return "";
  if (/^\/+$/.test(s)) return "/";
  if (/^[A-Za-z]:\/+$/.test(s)) return `${s[0].toLowerCase()}:/`;
  s = s.replace(/\/+$/, "");
  return /^[A-Za-z]:(\/|$)/.test(s) ? s.toLowerCase() : s;
}
async function jumpPairedEnvViaCli(envName, req, opts = {}) {
  const [orcaBin, runJson, wtPath] = [opts.orcaBin ?? resolveOrcaCliBin(), opts.runJson ?? runOrcaJsonAsync, req.worktreePath.trim()];
  const [targetNorm, targetAgent, targetSession, isOpenOnly] = [normJumpPath(wtPath), (req.agent ?? "").trim().toLowerCase(), (req.sessionId ?? "").trim(), req.allowResume === false || req.running === true];
  const isExplicitResume = req.running === false && req.allowResume === true;
  const resumeCmd = !isOpenOnly && wtPath && targetAgent && targetSession ? buildRemoteAgentResumeCommand(targetAgent, targetSession) : null;
  const trySwitchTerminal = async (handle) => {
    try {
      const res = await runJson(orcaBin, subTermArgs("switch", envName, handle), 8e3);
      return res?.["ok"] === true && res["result"]?.focus?.navigated !== false;
    } catch {
      return false;
    }
  };
  const directHandle = req.terminalHandle?.trim() || "";
  if (!(isExplicitResume && resumeCmd)) {
    if (directHandle && await trySwitchTerminal(directHandle)) return { ok: true, mode: "focused" };
    const liveTerms = [];
    if (wtPath) {
      try {
        const listRes = await runJson(orcaBin, ["terminal", "list", "--environment", envName, "--worktree", `path:${wtPath}`], 8e3);
        const rawList = listRes?.["result"]?.terminals;
        for (const item of Array.isArray(rawList) ? rawList : []) {
          if (!item || typeof item !== "object") continue;
          const [handle, title] = [trimOpt(item["handle"]) ?? "", trimOpt(item["title"]) ?? ""];
          if (!handle || /^\[owlgate\b/i.test(title)) continue;
          const itemPath = typeof item["worktreePath"] === "string" ? normJumpPath(item["worktreePath"]) : "";
          if (targetNorm && itemPath && itemPath !== targetNorm) continue;
          liveTerms.push({ handle, sessionId: trimOpt(item["sessionId"]) ?? trimOpt(item["agentSessionId"]) ?? trimOpt(item["externalSessionId"]) ?? "" });
        }
      } catch {
      }
    }
    if (targetSession && liveTerms.length > 0) {
      const bySession = liveTerms.filter((t) => t.sessionId === targetSession);
      if (bySession.length === 1 && await trySwitchTerminal(bySession[0].handle)) return { ok: true, mode: "focused" };
    }
  }
  let resumeError = null;
  if (resumeCmd) {
    try {
      const created = await runJson(orcaBin, ["terminal", "create", "--environment", envName, "--worktree", `path:${wtPath}`, "--title", `OwlGate \xB7 ${targetAgent}`, "--command", resumeCmd, "--focus"], 12e3);
      if (created?.["ok"] === true) {
        const r = created["result"];
        const createdHandle = (r?.terminal?.handle ?? r?.handle ?? "").trim();
        if (createdHandle && r?.focus?.navigated !== true) await trySwitchTerminal(createdHandle);
        return { ok: true, mode: "resumed" };
      }
      resumeError = extractExecErrorDetail(created?.["error"] ?? "terminal create failed");
    } catch (err) {
      resumeError = extractExecErrorDetail(err);
    }
  }
  if (wtPath) {
    try {
      const act = await runJson(orcaBin, ["worktree", "activate", "--environment", envName, "--worktree", `path:${wtPath}`], 8e3);
      const hw = act?.["result"]?.hostWindow;
      if (act?.["ok"] === true && hw && hw !== "none") {
        return { ok: true, mode: "workspace_focused", message: isOpenOnly ? `\u4F1A\u8BDD\u8FD0\u884C\u4E2D\uFF0C\u5DF2\u5207\u6362\u5230 ${envName} \u5BF9\u5E94\u5DE5\u4F5C\u533A` : resumeError ? `\u5DF2\u5207\u6362\u5230 ${envName} \u5BF9\u5E94\u5DE5\u4F5C\u533A\uFF08\u672A\u80FD\u76F4\u63A5\u6062\u590D\u4F1A\u8BDD\uFF1A${resumeError}\uFF09` : `\u5DF2\u5207\u6362\u5230 ${envName} \u5BF9\u5E94\u5DE5\u4F5C\u533A` };
      }
    } catch {
    }
  }
  return {
    ok: false,
    mode: "workspace_fallback",
    message: resumeError ? `\u8FDC\u7AEF\u4E3B\u673A ${envName} \u65E0\u6CD5\u81EA\u52A8\u805A\u7126\u4F1A\u8BDD\uFF08${resumeError}\uFF09\uFF0C\u8BF7\u5728 Orca \u5DE6\u4FA7\u6253\u5F00\u5BF9\u5E94\u8FDC\u7AEF\u9879\u76EE` : `\u8FDC\u7AEF\u4E3B\u673A ${envName} \u672A\u627E\u5230\u5BF9\u5E94\u6D3B\u8DC3\u7EC8\u7AEF\uFF0C\u8BF7\u5728 Orca \u5DE6\u4FA7\u70B9\u51FB\u6253\u5F00\u5BF9\u5E94\u8FDC\u7AEF\u9879\u76EE`
  };
}

// src/apps/plugin/policy-scope-store.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { tmpdir } from "node:os";
import { join as join13 } from "node:path";

// src/apps/plugin/v1-panel-service.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
import { execFile as execFile3 } from "node:child_process";
import { existsSync as existsSync15, realpathSync as realpathSync7 } from "node:fs";
import { readFile } from "node:fs/promises";
import { join as join12 } from "node:path";

// src/apps/plugin/policy-format.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var DOC_ONLY_PATTERN_RE = /^(?:docs\/|\*\*\/\*\.md$|\*\.md$|\.changeset\/|readme|changelog|license)/i;
var EVENT_LABELS = { review: "\u4EE3\u7801\u5BA1\u67E5", plan: "\u65B9\u6848\u8BC4\u5BA1", decide: "\u4EE3\u7406\u51B3\u7B56", arbitrate: "\u4E89\u8BAE\u4EF2\u88C1" };
var OP_LABELS = { ">": "\u8D85\u8FC7", ">=": "\u4E0D\u5C11\u4E8E", "<": "\u5C11\u4E8E", "<=": "\u4E0D\u8D85\u8FC7" };
var RISK_LABELS = { L2: "\u9AD8\u98CE\u9669\u6539\u52A8\uFF08L2 \u7EA2\u7EBF\uFF09", L1: "\u4E2D\u98CE\u9669\u6539\u52A8\uFF08L1\uFF09", L0: "\u4F4E\u98CE\u9669\u6539\u52A8\uFF08L0\uFF09" };
var ACTION_FIXED = { skip: ["\u8DF3\u8FC7\u5BA1\u67E5", "neutral"], human: ["\u4EBA\u5DE5\u786E\u8BA4", "warning"], no_model: ["\u65E0\u53EF\u7528\u6A21\u578B", "warning"] };
var EFFORT_BADGES = {
  xhigh: ["\u6DF1\u5EA6\u5BA1\u67E5 \xB7 xhigh", "accent"],
  high: ["\u6DF1\u5EA6\u5BA1\u67E5 \xB7 high", "accent"],
  low: ["\u5FEB\u901F\u5BA1\u67E5 \xB7 low", "success"],
  medium: ["\u6807\u51C6\u5BA1\u67E5 \xB7 medium", "success"]
};
var str = (v) => typeof v === "string" ? v.trim() : "";
function formatPolicyRuleZh(rule) {
  const thenRaw = rule["then"] ?? {};
  const action = (str(thenRaw["action"]) || "review").toLowerCase();
  const effort = str(thenRaw["effort"]).toLowerCase();
  const modelHint = str(thenRaw["model"]) ? `\u6307\u5B9A\u6A21\u578B\uFF1A${str(thenRaw["model"])}` : void 0;
  const [actionLabel, actionTone] = ACTION_FIXED[action] ?? EFFORT_BADGES[effort] ?? [effort ? `\u6807\u51C6\u5BA1\u67E5 \xB7 ${effort}` : "\u6807\u51C6\u5BA1\u67E5", "success"];
  if ("default" in rule) return { title: "\u5176\u4F59\u4EE3\u7801\u6539\u52A8\uFF08\u515C\u5E95\uFF09", ...modelHint ? { subtitle: modelHint } : {}, actionLabel, actionTone };
  const w = rule["when"] ?? {};
  const titleParts = [];
  const subParts = [];
  const [risk, ev, lines] = [str(w["risk"]).toUpperCase(), str(w["event"]).toLowerCase(), str(w["lines_changed"])];
  if (risk) titleParts.push(RISK_LABELS[risk] ?? `\u98CE\u9669\u7B49\u7EA7 ${risk}`);
  if (ev) titleParts.push(EVENT_LABELS[ev] ?? `\u89E6\u53D1\u4E8B\u4EF6\uFF1A${ev}`);
  if (Array.isArray(w["paths"])) {
    const patterns = w["paths"].map(str).filter(Boolean);
    if (patterns.length > 0) {
      titleParts.push(w["only"] === true ? patterns.every((p) => DOC_ONLY_PATTERN_RE.test(p)) ? "\u4EC5\u6539\u52A8\u6587\u6863\u6216\u53D8\u66F4\u8BB0\u5F55" : "\u4EC5\u6539\u52A8\u6307\u5B9A\u8DEF\u5F84" : "\u6D89\u53CA\u5173\u952E\u8DEF\u5F84");
      subParts.push(patterns.join(" \xB7 "));
    }
  }
  if (lines) {
    const m = /^(>=|<=|>|<|==|=)?\s*(\d+)$/.exec(lines);
    titleParts.push(m ? `\u5355\u6B21\u6539\u52A8${OP_LABELS[m[1] ?? ">"] ?? "\u7B49\u4E8E"} ${m[2]} \u884C` : `\u6539\u52A8\u884C\u6570 ${lines}`);
  }
  if (modelHint) subParts.push(modelHint);
  const subtitle = subParts.join(" \xB7 ");
  return { title: titleParts.join("\u4E14") || "\u81EA\u5B9A\u4E49\u6761\u4EF6", ...subtitle ? { subtitle } : {}, actionLabel, actionTone };
}

// src/apps/shared/pipeline-view.ts
init_define_OWLGATE_EMBEDDED_ASSETS();

// src/kernel/case-summary.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
function parseRoundResultJson(raw) {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
var nonEmptyString = (v) => typeof v === "string" && v.trim() ? v.trim() : null;
var extractReviewerSummary = (lastRound) => {
  const parsed = parseRoundResultJson(lastRound?.result);
  return parsed ? nonEmptyString(parsed["summary"]) : null;
};
function extractOracleSummary(lastRound, findings) {
  const parsed = parseRoundResultJson(lastRound?.result);
  if (parsed && Array.isArray(parsed["points"])) {
    const first = nonEmptyString(parsed["points"][0]);
    if (first) return first;
  }
  for (const f of findings) {
    if (f.status === "open" || f.status === "upheld") {
      const claim = nonEmptyString(f.claim);
      if (claim) return claim;
    }
  }
  for (const [arrKey, field] of [["findings", "claim"], ["rulings", "reason"]]) {
    const first = parsed && Array.isArray(parsed[arrKey]) ? parsed[arrKey][0] : null;
    if (first && typeof first === "object" && !Array.isArray(first)) {
      const val = nonEmptyString(first[field]);
      if (val) return val;
    }
  }
  return null;
}

// src/apps/shared/pipeline-view.ts
function resolveBlockerCounts(totals, findings, steps) {
  if (typeof totals.blockers === "number") {
    return {
      blockers: totals.blockers,
      resolved: totals.blockersResolved ?? 0,
      open: totals.blockersOpen ?? 0,
      advisories: totals.advisories ?? 0
    };
  }
  if (findings && findings.length > 0) {
    const approvedPlanCases = new Set(
      (steps ?? []).filter((s) => s.kind === "plan" && s.verdict === "approve").map((s) => s.caseId)
    );
    let blockers = 0, resolved = 0, open = 0, advisories = 0;
    for (const f of findings) {
      const isSoftLandedPlanNote = f.status === "open" && Boolean(f.caseId && approvedPlanCases.has(f.caseId));
      if (f.severity === "blocker" && !isSoftLandedPlanNote) {
        blockers += 1;
        if (f.status === "resolved" || f.status === "overruled") resolved += 1;
        else if (f.status === "open" || f.status === "upheld") open += 1;
      } else {
        advisories += 1;
      }
    }
    return { blockers, resolved, open, advisories };
  }
  return { blockers: totals.findings, resolved: totals.resolved, open: totals.open, advisories: 0 };
}
var parseMs = (iso) => {
  const ms = iso ? Date.parse(iso) : 0;
  return Number.isFinite(ms) ? ms : 0;
};
var stepLabel = (role, kind, round) => role === "reviewer" ? `\u5BA1\u67E5 R${Math.max(1, round)}` : kind === "decide" ? "\u51B3\u7B56" : kind === "arbitrate" ? "\u4EF2\u88C1" : "\u65B9\u6848";
var VERDICT_MAP = {
  running: "running",
  pass: "pass",
  block: "block",
  approve: "approve",
  revise: "revise",
  ruled: "ruled",
  skip: "skipped",
  skipped: "skipped",
  human: "human",
  escalate_human: "human",
  escalated: "human",
  tampered: "tampered",
  error: "error",
  failed: "error"
};
var mapVerdict = (raw, kind) => {
  const s = raw.trim().toLowerCase();
  return s === "decide" || s === "decided" ? kind === "arbitrate" ? "ruled" : "decided" : VERDICT_MAP[s] ?? null;
};
var statusToVerdict = (status, kind) => mapVerdict(status, kind) ?? (kind === "plan" ? "revise" : "block");
function verdictFromRoundJson(parsed, kind) {
  if (!parsed) return null;
  const raw = typeof parsed["effective_result"] === "string" && parsed["effective_result"].trim() || typeof parsed["verdict"] === "string" && parsed["verdict"] || typeof parsed["result"] === "string" && parsed["result"] || "";
  const s = raw.trim().toLowerCase();
  return s && s !== "running" && s !== "escalated" ? mapVerdict(s, kind) : null;
}
function extractConclusion(parsed, fallbackStatus) {
  if (parsed) {
    if (typeof parsed["effective_result"] === "string" && parsed["effective_result"].trim()) return parsed["effective_result"].trim();
    if (parsed["result"] === "DECIDE" && typeof parsed["option_id"] === "string" && parsed["option_id"].trim()) return parsed["option_id"].trim();
    for (const k of ["result", "verdict"]) if (typeof parsed[k] === "string" && parsed[k].trim()) return parsed[k].trim();
  }
  return fallbackStatus ? fallbackStatus.toUpperCase() : null;
}
function extractArbTarget(c, reason, parsed) {
  if (c.kind !== "arbitrate") return null;
  if (c.planPath?.trim()) return c.planPath.trim();
  const raw = parsed && (typeof parsed["review_case_id"] === "string" ? parsed["review_case_id"] : typeof parsed["reviewCaseId"] === "string" ? parsed["reviewCaseId"] : null);
  return raw?.trim() || /Oracle arbitration for\s+([^\s(（]+)/i.exec(reason)?.[1]?.trim() || null;
}
function extractStepRulings(parsed) {
  if (!parsed || !Array.isArray(parsed["rulings"])) return [];
  const out = [], seen = /* @__PURE__ */ new Set();
  for (const item of parsed["rulings"]) {
    if (!item || typeof item !== "object") continue;
    const o = item;
    const fid = (typeof o["finding_id"] === "string" ? o["finding_id"] : typeof o["findingId"] === "string" ? o["findingId"] : "").trim();
    if (!fid || seen.has(fid)) continue;
    seen.add(fid);
    out.push({ findingId: fid, ruling: typeof o["ruling"] === "string" ? o["ruling"].trim() : "", reason: typeof o["reason"] === "string" ? o["reason"].trim() : "" });
  }
  return out;
}
function deriveStepVerdict(c, round, isLast, parsed, sessionAlive, hasLinkedArb) {
  if (isLast && (c.status === "running" || !round.endedAt && sessionAlive)) return "running";
  const fromJson = verdictFromRoundJson(parsed, c.kind);
  if (isLast) {
    if (c.status === "tampered" || c.status === "error" || c.status === "skipped") return statusToVerdict(c.status, c.kind);
    if (c.kind === "plan" && c.status === "approve" && fromJson === "revise") return "approve";
    if (c.status === "human" && !hasLinkedArb) return "human";
  }
  if (fromJson) return fromJson;
  return isLast ? statusToVerdict(c.status, c.kind) : c.role === "reviewer" ? "block" : c.kind === "plan" ? "revise" : statusToVerdict(c.status, c.kind);
}
var statusToGroupState = (status, kind) => {
  const v = statusToVerdict(status, kind);
  return v === "running" ? "running" : v === "human" || v === "error" || v === "tampered" ? "human" : v === "block" || v === "revise" ? "blocked" : "pass";
};
function deriveGroupState(cases, steps) {
  if (steps.length === 0) return "idle";
  if (cases.some((c) => c.running || c.status === "running") || steps.some((s) => s.verdict === "running")) return "running";
  const latest = (pred) => cases.reduce((b, c) => pred(c) && (!b || c.updatedAtMs > b.updatedAtMs) ? c : b, null);
  const rev = latest((c) => c.role === "reviewer");
  const oracles = ["plan", "decide", "arbitrate"].map((k) => latest((c) => c.kind === k)).filter((c) => c !== null);
  if (rev) {
    const rs = statusToGroupState(rev.status, "review");
    let blockedByPlan = false;
    for (const oc of oracles) {
      if (oc.updatedAtMs < rev.updatedAtMs) continue;
      const os = statusToGroupState(oc.status, oc.kind);
      if (os === "human") return "human";
      if (oc.kind === "plan" && os === "blocked" && rs === "pass" && oc.updatedAtMs > rev.updatedAtMs) blockedByPlan = true;
    }
    return blockedByPlan ? "blocked" : rs;
  }
  if (oracles.length === 0) return "idle";
  const states = oracles.map((c) => statusToGroupState(c.status, c.kind));
  return states.includes("human") ? "human" : states.includes("blocked") ? "blocked" : "pass";
}
function buildStepsForCase(input, nowMs, hasLinkedArb) {
  const { caseRecord: c, rounds, findings } = input;
  const isSkipped = c.status === "skipped";
  if (rounds.length === 0) {
    const round = Math.max(1, c.round), targetCaseId = extractArbTarget(c, "", null);
    return [{
      key: `${c.caseId}#${round}`,
      caseId: c.caseId,
      role: c.role,
      kind: c.kind,
      label: stepLabel(c.role, c.kind, round),
      round,
      agent: null,
      model: null,
      effort: null,
      family: null,
      startedAt: c.createdAt,
      endedAt: c.status === "running" ? null : c.updatedAt,
      durationMs: null,
      tokens: null,
      verdict: statusToVerdict(c.status, c.kind),
      conclusion: c.status.toUpperCase(),
      summary: null,
      trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: c.lastReviewedSha },
      raised: findings.map((f) => f.findingId),
      resolved: findings.filter((f) => f.status === "resolved").map((f) => f.findingId),
      ...targetCaseId ? { targetCaseId } : {},
      sessionId: null,
      terminalHandle: null,
      sessionAlive: false
    }];
  }
  return rounds.map((r, idx) => {
    const isLast = idx === rounds.length - 1, sessionAlive = Boolean(input.sessionAliveByRound?.[idx]);
    const parsed = parseRoundResultJson(r.result), verdict = deriveStepVerdict(c, r, isLast, parsed, sessionAlive, hasLinkedArb);
    const startMs = Date.parse(r.startedAt), endMs = r.endedAt ? Date.parse(r.endedAt) : verdict === "running" ? nowMs : Number.NaN;
    const durationMs = !isSkipped && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? endMs - startMs : null;
    const targetCaseId = extractArbTarget(c, r.reason, parsed);
    const rulings = c.kind === "arbitrate" ? extractStepRulings(parsed) : [];
    const ruledFindingIds = rulings.map((x) => x.findingId);
    return {
      key: `${c.caseId}#${r.round}`,
      caseId: c.caseId,
      role: c.role,
      kind: c.kind,
      label: stepLabel(c.role, c.kind, r.round),
      round: r.round,
      agent: r.agent,
      model: r.model,
      effort: r.effort,
      family: r.family,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      durationMs,
      tokens: isSkipped ? null : input.roundTokens?.[idx] ?? null,
      verdict,
      conclusion: extractConclusion(parsed, c.status),
      summary: c.role === "reviewer" ? extractReviewerSummary(r) ?? (verdict === "skipped" ? r.reason.trim() || null : null) : extractOracleSummary(r, isLast ? findings : []),
      trigger: { kind: r.trigger, ruleIndex: r.ruleIndex, reason: r.reason, headSha: r.headSha },
      raised: findings.filter((f) => f.firstRound === r.round).map((f) => f.findingId),
      resolved: findings.filter((f) => f.status === "resolved" && f.lastRound === r.round).map((f) => f.findingId),
      ...targetCaseId ? { targetCaseId } : {},
      ...ruledFindingIds.length ? { ruledFindingIds } : {},
      ...rulings.length ? { rulings } : {},
      sessionId: input.matchedSessionIdByRound?.[idx] ?? r.sessionId ?? null,
      terminalHandle: r.terminalHandle ?? null,
      sessionAlive
    };
  });
}
function buildWorktreePipelines(inputs, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const byWt = /* @__PURE__ */ new Map();
  for (const item of inputs) {
    const norm = normalizeWorktreePath2(item.caseRecord.worktreePath);
    if (!norm) continue;
    const list = byWt.get(norm);
    if (list) list.push(item);
    else byWt.set(norm, [item]);
  }
  const groups = [];
  for (const groupInputs of byWt.values()) {
    const sorted = [...groupInputs].sort((a, b) => parseMs(b.caseRecord.updatedAt) - parseMs(a.caseRecord.updatedAt) || a.caseRecord.caseId.localeCompare(b.caseRecord.caseId));
    const activeBranch = sorted.find((i) => i.caseRecord.role === "reviewer" && i.caseRecord.branch)?.caseRecord.branch ?? sorted.find((i) => i.caseRecord.branch)?.caseRecord.branch ?? null;
    const filtered = sorted.filter((i) => i.caseRecord.role === "oracle" || !activeBranch || !i.caseRecord.branch || i.caseRecord.branch === activeBranch);
    const arbReviewIds = /* @__PURE__ */ new Set();
    for (const item of filtered) {
      if (item.caseRecord.kind !== "arbitrate") continue;
      if (item.caseRecord.planPath?.trim()) arbReviewIds.add(item.caseRecord.planPath.trim());
      for (const r of item.rounds) {
        const t = extractArbTarget(item.caseRecord, r.reason, parseRoundResultJson(r.result));
        if (t) arbReviewIds.add(t);
      }
    }
    const steps = [], outcomes = [], findingMap = /* @__PURE__ */ new Map();
    let totalDuration = 0, hasDuration = false, totalTokens = 0, hasTokens = false;
    for (const item of filtered) {
      const c = item.caseRecord, caseSteps = buildStepsForCase(item, nowMs, arbReviewIds.has(c.caseId));
      let caseLatestMs = parseMs(c.updatedAt);
      for (const s of caseSteps) {
        steps.push(s);
        caseLatestMs = Math.max(caseLatestMs, parseMs(s.endedAt) || parseMs(s.startedAt));
        if (s.durationMs !== null && Number.isFinite(s.durationMs) && s.durationMs > 0) {
          totalDuration += s.durationMs;
          hasDuration = true;
        }
      }
      outcomes.push({ role: c.role, kind: c.kind, status: c.status, updatedAtMs: caseLatestMs, running: c.status === "running" || caseSteps.some((s) => s.verdict === "running") });
      if (c.status !== "skipped" && item.caseTokens && item.caseTokens > 0) {
        totalTokens += item.caseTokens;
        hasTokens = true;
      }
      for (const f of item.findings) {
        const key = `${c.caseId}:${f.findingId}`;
        if (!findingMap.has(key)) findingMap.set(key, {
          caseId: f.caseId,
          id: f.findingId,
          severity: f.severity,
          claim: f.claim,
          file: f.file ?? null,
          line: f.line ?? null,
          acceptanceCriteria: f.acceptanceCriteria ?? null,
          status: f.status,
          firstRound: f.firstRound,
          lastRound: f.lastRound,
          dispute: f.dispute ?? null,
          rulingReason: f.rulingReason ?? null
        });
      }
    }
    steps.sort((a, b) => (parseMs(b.startedAt) || parseMs(b.endedAt)) - (parseMs(a.startedAt) || parseMs(a.endedAt)) || (a.caseId === b.caseId && b.round !== a.round ? b.round - a.round : a.key.localeCompare(b.key)));
    const findings = [...findingMap.values()], primary = filtered[0] ?? sorted[0];
    const approvedPlanCaseIds = new Set(filtered.filter((i) => i.caseRecord.kind === "plan" && i.caseRecord.status === "approve").map((i) => i.caseRecord.caseId));
    const blockerList = findings.filter((f) => f.severity === "blocker" && !(f.status === "open" && f.caseId && approvedPlanCaseIds.has(f.caseId)));
    const updatedAt = steps[0]?.endedAt || steps[0]?.startedAt || primary.caseRecord.updatedAt;
    const latestMs = Math.max(parseMs(updatedAt), ...filtered.map((f) => parseMs(f.caseRecord.updatedAt)));
    groups.push({
      worktreePath: primary.caseRecord.worktreePath,
      repo: primary.repoRoot || primary.caseRecord.repo,
      branch: activeBranch,
      updatedAt: latestMs > parseMs(updatedAt) ? filtered.find((f) => parseMs(f.caseRecord.updatedAt) === latestMs)?.caseRecord.updatedAt ?? updatedAt : updatedAt,
      state: deriveGroupState(outcomes, steps),
      totals: {
        durationMs: hasDuration ? totalDuration : null,
        tokens: hasTokens ? totalTokens : null,
        findings: findings.length,
        resolved: findings.filter((f) => f.status === "resolved" || f.status === "overruled").length,
        open: findings.filter((f) => f.status === "open" || f.status === "upheld").length,
        blockers: blockerList.length,
        blockersResolved: blockerList.filter((f) => f.status === "resolved" || f.status === "overruled").length,
        blockersOpen: blockerList.filter((f) => f.status === "open" || f.status === "upheld").length,
        advisories: findings.length - blockerList.length
      },
      steps,
      findings
    });
  }
  return groups.sort((a, b) => parseMs(b.updatedAt) - parseMs(a.updatedAt) || a.worktreePath.localeCompare(b.worktreePath));
}

// src/apps/plugin/v1-panel-service.ts
var SESSION_MISSING_MESSAGE = "\u4F1A\u8BDD\u5DF2\u4E0D\u5728 Orca \u5386\u53F2\u4E2D";
var RUNNING_WORKSPACE_FOCUSED_MESSAGE = "\u4F1A\u8BDD\u8FD0\u884C\u4E2D\uFF0C\u5DF2\u5207\u6362\u5230\u5BF9\u5E94\u5DE5\u4F5C\u533A";
var RUNNING_UNREACHABLE_MESSAGE = "\u4F1A\u8BDD\u8FD0\u884C\u4E2D\uFF0C\u4F46\u672A\u627E\u5230\u53EF\u805A\u7126\u7684\u7EC8\u7AEF\u6216\u5DE5\u4F5C\u533A";
var policyHasRepoOverride = (pol) => !pol ? void 0 : pol.layers !== void 0 ? Boolean(pol.layers.repo) : pol.source === "repo" ? true : void 0;
var firstStr = (o, ...keys) => {
  for (const k of keys) if (typeof o[k] === "string" && o[k]) return o[k];
  return "";
};
var extractList = (raw, key) => Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray(raw[key]) ? raw[key] : [];
var canonicalLocalPathKey = (dirPath) => {
  if (!dirPath.trim()) return "";
  try {
    return normRepoPathKey(realpathSync7.native(dirPath));
  } catch {
    return normRepoPathKey(dirPath);
  }
};
var isNonExactLocalGitRoot = (dirPath) => {
  if (!dirPath.trim() || !existsSync15(dirPath)) return false;
  try {
    return canonicalLocalPathKey(resolveRepoRoot(dirPath)) !== canonicalLocalPathKey(dirPath);
  } catch {
    return true;
  }
};
function normalizeSessions(raw) {
  const parseTs = (v) => typeof v === "number" && Number.isFinite(v) || typeof v === "string" && v.trim().length > 0 ? v : void 0;
  const out = [];
  for (const item of extractList(raw, "sessions")) {
    if (!item || typeof item !== "object") continue;
    const s = item;
    const sessionId = firstStr(s, "sessionId", "id");
    if (!sessionId) continue;
    const [createdAt, updatedAt] = [parseTs(s["createdAt"]), parseTs(s["updatedAt"])];
    out.push({
      sessionId,
      agent: typeof s["agent"] === "string" ? s["agent"] : "",
      ...typeof s["workspaceId"] === "string" ? { workspaceId: s["workspaceId"] } : {},
      ...typeof s["branch"] === "string" ? { branch: s["branch"] } : {},
      ...typeof s["messageCount"] === "number" ? { messageCount: s["messageCount"] } : {},
      ...typeof s["totalTokens"] === "number" && Number.isFinite(s["totalTokens"]) ? { totalTokens: s["totalTokens"] } : {},
      ...typeof s["running"] === "boolean" ? { running: s["running"] } : {},
      ...typeof s["terminalId"] === "string" ? { terminalId: s["terminalId"] } : {},
      ...createdAt !== void 0 ? { createdAt } : {},
      ...updatedAt !== void 0 ? { updatedAt } : {}
    });
  }
  return out;
}
var listOrcaSessionsSafe = async (orca) => {
  try {
    return normalizeSessions(await orca.host.call("agent.listSessions", { limit: 200 }));
  } catch {
    return [];
  }
};
async function listLocalWorkspacesSafe(orca, opts = {}) {
  const pathsById = /* @__PURE__ */ new Map();
  const localWorkspaces = [];
  const seenPaths = /* @__PURE__ */ new Set();
  try {
    const listed = await orca.host.call("workspace.list", {});
    for (const w of listed?.workspaces ?? []) {
      if (!w?.path) continue;
      const rawHost = typeof w.hostId === "string" ? w.hostId.trim() : "";
      if (rawHost && rawHost !== "local") continue;
      const norm = normalizeWorktreePath(w.path);
      if (w.id && norm) pathsById.set(w.id, norm);
      if (!seenPaths.has(w.path)) {
        seenPaths.add(w.path);
        localWorkspaces.push({ ...w, path: w.path });
      }
    }
  } catch {
  }
  if (opts.includeProjects !== false && (!orca.host.has || orca.host.has("project.list"))) {
    try {
      const listedProjects = await orca.host.call("project.list", {});
      const allLocal = (listedProjects?.projects ?? []).filter((p) => Boolean(p?.path) && (!p.hostId || p.hostId === "local"));
      if (allLocal.length > 0) {
        const filtered = allLocal.map((p) => p.path && p.kind !== "folder" && isNonExactLocalGitRoot(p.path) ? { ...p, kind: "folder" } : p);
        const enriched = enrichProjectsWithWorktrees(filtered, localWorkspaces, { isInvalidWorktree: isNonExactLocalGitRoot, resolvePrimaryRoot: resolvePrimaryRepoRoot });
        return { pathsById, repos: enriched.repos, coveredPaths: enriched.coveredPaths, hiddenPaths: new Set(enriched.hiddenPaths.map(normRepoPathKey).filter(Boolean)), hiddenRawPaths: enriched.hiddenPaths, ambiguousNames: new Set(enriched.ambiguousNames) };
      }
    } catch {
    }
  }
  const [coveredPaths, hiddenPaths, hiddenRawPaths] = [/* @__PURE__ */ new Set(), /* @__PURE__ */ new Set(), []];
  const gitWorkspaces = localWorkspaces.filter((w) => {
    if (!isNonExactLocalGitRoot(w.path)) return true;
    const k = normRepoPathKey(w.path);
    if (k) {
      coveredPaths.add(k);
      if (!hiddenPaths.has(k)) {
        hiddenPaths.add(k);
        hiddenRawPaths.push(w.path);
      }
    }
    return false;
  });
  const repos = collapseWorktreesToProjects(gitWorkspaces, { resolvePrimaryRoot: resolvePrimaryRepoRoot });
  for (const r of repos) for (const p of [r.path, ...r.aliasPaths ?? []]) {
    const nk = normRepoPathKey(p);
    if (nk) coveredPaths.add(nk);
  }
  return { pathsById, repos, coveredPaths, hiddenPaths, hiddenRawPaths, ambiguousNames: /* @__PURE__ */ new Set() };
}
function matchOrcaSession(sessions, query, workspacePathsById) {
  if (query.sessionId) {
    const exact = sessions.find((s) => s.sessionId === query.sessionId);
    if (exact) return exact;
  }
  if (!query.agent || !query.worktreePath) return null;
  const [targetAgent, targetPath, startedMs] = [query.agent.toLowerCase(), normalizeWorktreePath(query.worktreePath), query.startedAt ? Date.parse(query.startedAt) : Number.NaN];
  let best = null;
  let bestDelta = 5 * 6e4;
  for (const s of sessions) {
    if (s.agent.toLowerCase() !== targetAgent) continue;
    if (s.workspaceId && !workspaceIdMatchesPath(s.workspaceId, targetPath, workspacePathsById)) continue;
    const ts = s.createdAt ?? s.updatedAt;
    if (Number.isNaN(startedMs) || ts === void 0) {
      if (!best) best = s;
      continue;
    }
    const createdMs = typeof ts === "number" ? Number.isFinite(ts) ? ts : Number.NaN : Date.parse(ts);
    const delta = Math.abs(createdMs - startedMs);
    if (!Number.isNaN(createdMs) && delta <= bestDelta) {
      bestDelta = delta;
      best = s;
    }
  }
  return best;
}
var formatRuleWhen = (rule) => {
  if ("default" in rule) return "default";
  const w = rule["when"] ?? {};
  return [
    w["risk"] ? `risk=${String(w["risk"])}` : "",
    w["event"] ? `event=${String(w["event"])}` : "",
    Array.isArray(w["paths"]) ? `paths=${JSON.stringify(w["paths"])}${w["only"] ? " (only)" : ""}` : "",
    w["lines_changed"] ? `lines ${String(w["lines_changed"])}` : ""
  ].filter(Boolean).join(" & ") || "when";
};
var formatRuleThen = (rule) => {
  const t = rule["then"] ?? {};
  return [String(t["action"] ?? "review"), ...t["effort"] ? [`effort=${String(t["effort"])}`] : [], ...t["model"] ? [`model=${String(t["model"])}`] : []].join(" ");
};
function policyObjectToSummaryView(policy, source, path) {
  const mapCands = (list, def) => list.map((c) => ({ agent: c.agent, model: c.model, effort: c.effort ?? def, ...c.enabled !== void 0 ? { enabled: c.enabled } : {} }));
  return {
    source,
    path,
    crossFamily: resolveCrossFamilyConfig(policy),
    review: { ...resolveReviewConfig(policy) },
    oracleCandidates: mapCands(policy.roles.oracle, "xhigh"),
    reviewerCandidates: mapCands(policy.roles.reviewer, "high"),
    rules: policy.rules.map((r, index) => {
      const raw = r;
      const zh = formatPolicyRuleZh(raw);
      return { index, when: formatRuleWhen(raw), then: formatRuleThen(raw), title: zh.title, ...zh.subtitle ? { subtitle: zh.subtitle } : {}, actionLabel: zh.actionLabel, actionTone: zh.actionTone };
    })
  };
}
var emptyPolicySummary = (source, path, error) => ({
  source,
  path,
  ...error ? { error } : {},
  crossFamily: { ...DEFAULT_CROSS_FAMILY_CONFIG },
  review: { ...DEFAULT_REVIEW_CONFIG },
  oracleCandidates: [],
  reviewerCandidates: [],
  rules: []
});
var buildPolicySummary = (repoRoot) => {
  if (!repoRoot) return emptyPolicySummary("default", "policy/default.yaml");
  const loaded = loadPolicy(repoRoot);
  return loaded.ok ? policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path) : emptyPolicySummary("error", loaded.path, loaded.error);
};
async function buildV1PanelSnapshot(orca, options = {}) {
  const sessions = await listOrcaSessionsSafe(orca);
  const store = new SqliteV1Store(options.v1DbPath ?? defaultV1DbPath());
  try {
    const allCases = store.listCases({ limit: 100 });
    const [presence, paused] = [store.getSetting("presence") === "resting" ? "resting" : "online", store.getSetting("paused") === "1"];
    const casesWithLast = allCases.map((c) => {
      const rounds = store.listRounds(c.caseId);
      return { c, rounds, lastRound: rounds[rounds.length - 1] ?? null };
    });
    const tokenResolver = new LocalTranscriptTokenResolver();
    const needsWs = options.repos === void 0 || casesWithLast.some(({ lastRound }) => !lastRound?.sessionId || !sessions.some((s) => s.sessionId === lastRound.sessionId));
    const wsScan = needsWs ? await listLocalWorkspacesSafe(orca) : { pathsById: /* @__PURE__ */ new Map(), repos: [], coveredPaths: /* @__PURE__ */ new Set(), hiddenPaths: /* @__PURE__ */ new Set(), hiddenRawPaths: [], ambiguousNames: /* @__PURE__ */ new Set() };
    const pipelineInputs = casesWithLast.map(({ c, rounds, lastRound }) => {
      const matched = matchOrcaSession(sessions, { sessionId: lastRound?.sessionId ?? null, worktreePath: c.worktreePath, agent: lastRound?.agent ?? null, startedAt: lastRound?.startedAt ?? c.createdAt }, wsScan.pathsById);
      const running = matched?.running ?? c.status === "running";
      const tokInfo = c.status === "skipped" ? { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) } : tokenResolver.resolveCaseRoundTranscripts(c.worktreePath, rounds);
      const roundMatches = rounds.map((r, idx) => matchOrcaSession(sessions, { sessionId: tokInfo.roundSessionIds[idx] ?? r.sessionId ?? null, worktreePath: c.worktreePath, agent: r.agent ?? null, startedAt: r.startedAt }, wsScan.pathsById));
      return {
        caseRecord: c,
        rounds,
        findings: store.listFindings(c.caseId),
        caseTokens: c.status === "skipped" ? null : matched?.totalTokens ?? tokInfo.caseTokens,
        roundTokens: tokInfo.roundTokens,
        sessionAliveByRound: rounds.map((r, idx) => Boolean(roundMatches[idx]?.running || idx === rounds.length - 1 && running && !r.endedAt)),
        matchedSessionIdByRound: roundMatches.map((m, idx) => m?.sessionId ?? tokInfo.roundSessionIds[idx] ?? rounds[idx]?.sessionId ?? null),
        repoRoot: resolvePrimaryRepoRoot(c.worktreePath)
      };
    });
    const rawBaseRepos = options.repos ?? wsScan.repos;
    const repoRoot = options.repoRoot ?? options.activeWorkspaceRepo ?? rawBaseRepos[0]?.path ?? allCases[0]?.worktreePath ?? null;
    const activeWorkspace = options.activeWorkspaceRepo !== void 0 ? options.activeWorkspaceRepo : repoRoot;
    const primaryOfActive = activeWorkspace ? resolvePrimaryRepoRoot(activeWorkspace) : null;
    const normPrimary = primaryOfActive ? canonicalLocalPathKey(primaryOfActive) : "";
    const [effectiveHidden, effectiveHiddenRaw] = [new Set(wsScan.hiddenPaths), [...wsScan.hiddenRawPaths]];
    const hidePath = (p) => {
      if (!p) return;
      const k = normRepoPathKey(p);
      if (!effectiveHidden.has(k)) {
        effectiveHidden.add(k);
        effectiveHiddenRaw.push(p);
      }
    };
    if (activeWorkspace && isNonExactLocalGitRoot(activeWorkspace)) hidePath(activeWorkspace);
    if (repoRoot && repoRoot !== activeWorkspace && isNonExactLocalGitRoot(repoRoot)) hidePath(repoRoot);
    if (activeWorkspace && normPrimary && (effectiveHidden.has(normPrimary) || effectiveHiddenRaw.some((hp) => canonicalLocalPathKey(hp) === normPrimary))) hidePath(activeWorkspace);
    const linkedBase = activeWorkspace && normPrimary ? rawBaseRepos.map((r) => canonicalLocalPathKey(r.path) === normPrimary ? { ...r, aliasPaths: Array.from(/* @__PURE__ */ new Set([...r.aliasPaths ?? [], activeWorkspace])) } : r) : rawBaseRepos;
    const activePolicyPath = activeWorkspace ? resolveEffectiveRepoPolicyPath(activeWorkspace) : null;
    const activeHasPolicy = Boolean(activePolicyPath && existsSync15(activePolicyPath));
    const repos = reconcileActiveRepoIntoProjects(linkedBase, activeWorkspace, {
      activePolicyRepoPath: activeHasPolicy ? activePolicyPath : null,
      activeRepoOverride: activeWorkspace ? activeHasPolicy : void 0,
      coveredPaths: wsScan.coveredPaths,
      hiddenPaths: effectiveHidden,
      ambiguousNames: wsScan.ambiguousNames
    }).map((r) => ({ ...r, hasOverride: r.hasOverride ?? existsSync15(resolveEffectiveRepoPolicyPath(r.path)) }));
    const hosts = options.hosts && options.hosts.length > 0 ? options.hosts : [{ hostId: "local", label: "\u672C\u5730", kind: "local", reachable: true, stale: false }];
    const worktreeDiff = activeWorkspace ?? repoRoot ? await collectWorktreeDiffSummaryAsync(activeWorkspace ?? repoRoot) : null;
    return {
      hostId: "local",
      hosts,
      repos,
      ...effectiveHiddenRaw.length > 0 ? { hiddenRepoPaths: effectiveHiddenRaw } : {},
      repoRoot,
      pluginVersion: PLUGIN_VERSION,
      cliVersion: PLUGIN_VERSION,
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: resolveLocalCliPath(),
      connection: "\u672C\u673A CLI",
      presence,
      paused,
      pipelines: buildWorktreePipelines(pipelineInputs),
      ...worktreeDiff ? { worktreeDiff } : {},
      policy: buildPolicySummary(repoRoot),
      refreshedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  } finally {
    store.close();
  }
}
function workspaceIdMatchesPath(workspaceId, normalizedTarget, workspacePathsById) {
  const mapped = workspacePathsById?.get(workspaceId);
  if (mapped) return mapped === normalizedTarget;
  const sep = workspaceId.indexOf("::");
  return normalizeWorktreePath(sep !== -1 ? workspaceId.slice(sep + 2) : workspaceId) === normalizedTarget || normalizeWorktreePath(workspaceId).endsWith(normalizedTarget);
}
function findWorkspaceIdInMap(workspacePathsById, worktreePath) {
  const target = normalizeWorktreePath(worktreePath);
  if (!target) return null;
  for (const [id, path] of workspacePathsById) if (path === target || workspaceIdMatchesPath(id, target)) return id;
  return null;
}
async function findRunningTerminalIdSafe(orca, opts) {
  try {
    const raw = await orca.host.call("terminal.list", opts.workspaceId ? { workspaceId: opts.workspaceId } : {});
    const [targetPath, targetAgent, targetSessionId] = [normalizeWorktreePath(opts.worktreePath), opts.agent?.trim().toLowerCase() ?? "", opts.sessionId?.trim().toLowerCase() ?? ""];
    const matching = [];
    for (const item of extractList(raw, "terminals")) {
      if (!item || typeof item !== "object") continue;
      const t = item;
      const id = firstStr(t, "id", "terminalId", "handle");
      if (!id) continue;
      const tWsId = firstStr(t, "workspaceId", "worktreeId");
      const tPath = typeof t["worktreePath"] === "string" ? normalizeWorktreePath(t["worktreePath"]) : "";
      if (opts.workspaceId !== null && (tWsId === opts.workspaceId || tWsId === "" && tPath === "") || tPath !== "" && targetPath !== "" && tPath === targetPath || tWsId !== "" && targetPath !== "" && workspaceIdMatchesPath(tWsId, targetPath, opts.workspacePathsById)) {
        matching.push({ id, agent: firstStr(t, "agent", "agentIdentity").toLowerCase(), title: typeof t["title"] === "string" ? t["title"].toLowerCase() : "", sessionId: firstStr(t, "sessionId", "session").toLowerCase() });
      }
    }
    if (matching.length === 0) return null;
    if (targetSessionId) {
      const bySession = matching.filter((t) => t.sessionId === targetSessionId || t.title.includes(targetSessionId));
      if (bySession.length === 1) return bySession[0].id;
    }
    if (matching.length === 1) {
      const only = matching[0];
      return !targetAgent || only.agent === targetAgent || only.title.includes(targetAgent) ? only.id : !opts.requireAgentMatch && only.agent === "" ? only.id : null;
    }
    if (targetAgent && matching.every((t) => t.agent !== "")) {
      const byAgent = matching.filter((t) => t.agent === targetAgent);
      if (byAgent.length === 1) return byAgent[0].id;
    }
    return null;
  } catch {
    return null;
  }
}
var tryFocusTerminalSafe = async (orca, terminalId) => {
  try {
    return (await orca.host.call("terminal.focus", { terminalId }))?.focused !== false;
  } catch {
    return false;
  }
};
async function resumeOrcaSession(orca, workspaceId, agent, sessionId) {
  const resumed = await orca.host.call("agent.resume", { workspaceId, agent, sessionId });
  const terminalId = resumed?.terminalId ?? resumed?.terminal ?? resumed?.handle;
  if (terminalId) await orca.host.call("terminal.focus", { terminalId }).catch(() => {
  });
  return resumed;
}
async function jumpToV1Session(orca, req, opts = {}) {
  const tryNotify = (body) => orca.host.call("notifications.show", { title: "OwlGate", body }).catch(() => {
  });
  const errStr = (err) => err instanceof Error ? err.message : String(err);
  if (opts.hostId && opts.hostId !== "local") {
    const workspaceId2 = opts.workspaceIdHint?.trim() || null;
    const workspacePathsById = workspaceId2 && req.worktreePath ? /* @__PURE__ */ new Map([[workspaceId2, normalizeWorktreePath(req.worktreePath)]]) : /* @__PURE__ */ new Map();
    const [agent, sessionId] = [(req.agent ?? "").trim(), (req.sessionId ?? "").trim()];
    if (req.running === true) {
      const directTid = req.terminalHandle?.trim() || null;
      if (directTid && await tryFocusTerminalSafe(orca, directTid)) return { ok: true, mode: "focused" };
      if (workspaceId2 || req.worktreePath) {
        const activeTid = await findRunningTerminalIdSafe(orca, { workspaceId: workspaceId2, worktreePath: req.worktreePath, agent: agent || null, sessionId: sessionId || null, workspacePathsById, requireAgentMatch: Boolean(agent) });
        if (activeTid && await tryFocusTerminalSafe(orca, activeTid)) return { ok: true, mode: "focused" };
      }
    }
    let resumeError = null;
    if (workspaceId2 && agent && sessionId) {
      try {
        return { ok: true, mode: (await resumeOrcaSession(orca, workspaceId2, agent, sessionId))?.started === false ? "focused" : "resumed" };
      } catch (err) {
        resumeError = errStr(err);
      }
    }
    if (workspaceId2) {
      try {
        await orca.host.call("workspace.open", { workspaceId: workspaceId2 });
        const message = resumeError ? `\u5DF2\u5207\u6362\u5230\u8FDC\u7AEF\u5DE5\u4F5C\u533A\uFF08\u672A\u80FD\u76F4\u63A5\u6062\u590D\u4F1A\u8BDD\uFF1A${resumeError}\uFF09` : req.running === true ? RUNNING_WORKSPACE_FOCUSED_MESSAGE : "\u5DF2\u5207\u6362\u5230\u8FDC\u7AEF\u5DE5\u4F5C\u533A";
        return { ok: true, mode: req.running === true ? "workspace_focused" : "workspace_fallback", message };
      } catch (err) {
        const message = `\u65E0\u6CD5\u6253\u5F00\u8FDC\u7AEF\u5DE5\u4F5C\u533A\uFF1A${errStr(err)}`;
        await tryNotify(message);
        return { ok: false, mode: "error", message };
      }
    }
    const missingMsg = "\u672A\u627E\u5230\u5BF9\u5E94\u7684\u8FDC\u7AEF\u5DE5\u4F5C\u533A\uFF0C\u8BF7\u5148\u5728 Orca \u5DE6\u4FA7\u6253\u5F00\u5BF9\u5E94\u8FDC\u7AEF\u9879\u76EE";
    await tryNotify(missingMsg);
    return { ok: false, mode: "workspace_fallback", message: missingMsg };
  }
  const sessions = await listOrcaSessionsSafe(orca);
  let cachedWsPaths = null;
  const getWsPaths = async () => cachedWsPaths ??= (await listLocalWorkspacesSafe(orca, { includeProjects: false })).pathsById;
  const resolveWsId = async (p) => findWorkspaceIdInMap(await getWsPaths(), p) ?? opts.workspaceIdHint ?? null;
  let matched = req.sessionId ? sessions.find((s) => s.sessionId === req.sessionId) ?? null : null;
  if (!matched && req.agent && req.worktreePath) {
    matched = matchOrcaSession(sessions, { sessionId: null, worktreePath: req.worktreePath, agent: req.agent, startedAt: req.startedAt ?? null }, await getWsPaths());
  }
  if (matched) {
    const workspaceId2 = matched.workspaceId ?? await resolveWsId(req.worktreePath);
    if (matched.running === true) {
      const directTid = matched.terminalId || req.terminalHandle || null;
      if (directTid) {
        try {
          await orca.host.call("terminal.focus", { terminalId: directTid });
          return { ok: true, mode: "focused" };
        } catch (err) {
          return { ok: false, mode: "error", message: `\u65E0\u6CD5\u805A\u7126\u8FD0\u884C\u4E2D\u7684\u7EC8\u7AEF\uFF1A${errStr(err)}` };
        }
      }
      const activeTid = await findRunningTerminalIdSafe(orca, { workspaceId: workspaceId2, worktreePath: req.worktreePath, agent: matched.agent || req.agent || null, sessionId: matched.sessionId || req.sessionId || null, workspacePathsById: cachedWsPaths ?? /* @__PURE__ */ new Map() });
      if (activeTid) {
        try {
          await orca.host.call("terminal.focus", { terminalId: activeTid });
          return { ok: true, mode: "focused" };
        } catch {
        }
      }
      if (workspaceId2) {
        try {
          await orca.host.call("workspace.open", { workspaceId: workspaceId2 });
          return { ok: true, mode: "workspace_focused", message: RUNNING_WORKSPACE_FOCUSED_MESSAGE };
        } catch (err) {
          return { ok: false, mode: "error", message: `\u65E0\u6CD5\u6253\u5F00\u8FD0\u884C\u4E2D\u7684\u5DE5\u4F5C\u533A\uFF1A${errStr(err)}` };
        }
      }
      return { ok: false, mode: "error", message: RUNNING_UNREACHABLE_MESSAGE };
    }
    const agent = (matched.agent || req.agent || "").trim();
    if (workspaceId2 && agent) {
      try {
        await resumeOrcaSession(orca, workspaceId2, agent, matched.sessionId);
        return { ok: true, mode: "resumed" };
      } catch (err) {
        const message = `\u65E0\u6CD5\u6062\u590D\u4F1A\u8BDD\uFF1A${errStr(err)}`;
        await tryNotify(message);
        return { ok: false, mode: "error", message };
      }
    }
  }
  const workspaceId = await resolveWsId(req.worktreePath).catch(() => null);
  if (workspaceId) await orca.host.call("workspace.open", { workspaceId }).catch(() => {
  });
  await tryNotify(SESSION_MISSING_MESSAGE);
  return { ok: false, mode: "workspace_fallback", message: SESSION_MISSING_MESSAGE };
}
var execGitAsync = (cwd, args) => new Promise((res, rej) => {
  execFile3("git", [...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => err ? rej(err) : res(String(stdout)));
});
function countBufferLines(buf) {
  if (buf.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) return 0;
    if (buf[i] === 10) count += 1;
  }
  return buf[buf.length - 1] === 10 ? count - 1 : count;
}
async function collectChangedFileStatsAsync(repoRoot) {
  if ((await execGitAsync(repoRoot, ["status", "--porcelain"])).trim().length > 0) {
    const byPath = /* @__PURE__ */ new Map();
    const hasHead = await execGitAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD"]).then(() => true, () => false);
    for (const s of parseNumstatZ(await execGitAsync(repoRoot, ["diff", "-z", "--numstat", hasHead ? "HEAD" : "--cached"]))) {
      const prev = byPath.get(s.path);
      byPath.set(s.path, { added: (prev?.added ?? 0) + s.added, deleted: (prev?.deleted ?? 0) + s.deleted });
    }
    for (const rel of (await execGitAsync(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"])).split("\0").filter(Boolean)) {
      if (!byPath.has(rel)) byPath.set(rel, { added: countBufferLines(await readFile(join12(repoRoot, rel)).catch(() => Buffer.alloc(0))), deleted: 0 });
    }
    return { changedFiles: Array.from(byPath.entries(), ([path, s]) => ({ path, added: s.added, deleted: s.deleted })), baseRef: hasHead ? "HEAD" : null, targetRef: "WORKING" };
  }
  const allRefsRaw = await execGitAsync(repoRoot, ["for-each-ref", "--format=%(refname)	%(symref)	%(objectname)", "refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"]).catch(() => "");
  const refMap = /* @__PURE__ */ new Map();
  for (const line of allRefsRaw.split(/\r?\n/)) {
    const [ref, sym = "", sha = ""] = line.split("	");
    if (ref) refMap.set(ref, { sym, sha });
  }
  const ohSym = refMap.get("refs/remotes/origin/HEAD")?.sym ?? "";
  const branch = (ohSym.startsWith("refs/remotes/origin/") ? ohSym.slice("refs/remotes/origin/".length) : "") || ["main", "master"].find((c) => refMap.has(`refs/heads/${c}`)) || ["main", "master"].find((c) => refMap.has(`refs/remotes/origin/${c}`)) || (await execGitAsync(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "main")).trim() || "main";
  let targetRef = branch;
  if (!branch.includes("/")) {
    let [localSha, remoteSha] = [refMap.get(`refs/heads/${branch}`)?.sha ?? "", refMap.get(`refs/remotes/origin/${branch}`)?.sha ?? ""];
    if (!localSha && !remoteSha) {
      const extra = await execGitAsync(repoRoot, ["for-each-ref", "--format=%(refname)	%(objectname)", `refs/heads/${branch}`, `refs/remotes/origin/${branch}`]).catch(() => "");
      for (const line of extra.split(/\r?\n/)) {
        const [ref, sha = ""] = line.split("	");
        if (ref === `refs/heads/${branch}`) localSha = sha;
        if (ref === `refs/remotes/origin/${branch}`) remoteSha = sha;
      }
    }
    targetRef = remoteSha ? `refs/remotes/origin/${branch}` : branch;
    if (localSha && remoteSha && localSha !== remoteSha) {
      const isAnc = (a, b) => execGitAsync(repoRoot, ["merge-base", "--is-ancestor", a, b]).then(() => true, () => false);
      targetRef = !await isAnc(localSha, remoteSha) && await isAnc(remoteSha, localSha) ? branch : `refs/remotes/origin/${branch}`;
    }
  }
  const baseSha = (await execGitAsync(repoRoot, ["merge-base", targetRef, "HEAD"]).catch(() => "")).trim();
  const changedFiles = baseSha ? parseNumstatZ(await execGitAsync(repoRoot, ["diff", "-z", "--numstat", baseSha, "HEAD"])) : [];
  return { changedFiles, baseRef: baseSha || null, targetRef: baseSha ? "HEAD" : null };
}
async function collectWorktreeDiffSummaryAsync(worktreePath) {
  if (!worktreePath || !existsSync15(join12(worktreePath, ".git"))) return null;
  try {
    const stats = await collectChangedFileStatsAsync(worktreePath);
    if (stats.changedFiles.length === 0) return { worktreePath, scope: "clean", files: 0, added: 0, deleted: 0 };
    return { worktreePath, scope: stats.targetRef === "WORKING" ? "working" : "branch", files: stats.changedFiles.length, added: stats.changedFiles.reduce((s, f) => s + f.added, 0), deleted: stats.changedFiles.reduce((s, f) => s + f.deleted, 0) };
  } catch {
    return null;
  }
}
async function runV1PolicyTest(repoPath, deps = {}) {
  try {
    const repoRoot = (await execGitAsync(repoPath, ["rev-parse", "--show-toplevel"])).trim();
    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) return { ok: false, error: loaded.error };
    const [glob, l2Rules] = [new PicomatchGlobMatcher(), loadBundledL2Rules(repoRoot)];
    const [diffStats, modelsList, wtAgents] = await Promise.all([
      collectChangedFileStatsAsync(repoRoot),
      deps.availableModels ? Promise.resolve(deps.availableModels) : deps.listModels ? deps.listModels().catch(() => []) : listModelsViaOrca(null).then((r) => r.models).catch(() => []),
      deps.listWorktreeAgents ? deps.listWorktreeAgents().catch(() => []) : listWorktreeAgentsAsync("current")
    ]);
    const policyDiff = diffStats.targetRef === null ? void 0 : resolvePolicyDiffForRange(repoRoot, diffStats.baseRef, diffStats.targetRef === "HEAD" ? "HEAD" : null, diffStats.targetRef === "WORKING" ? loaded.policy : void 0);
    const risk = assessRisk({ changedPaths: diffStats.changedFiles.map((f) => f.path), ...policyDiff ? { policyDiff } : {} }, l2Rules, glob);
    const author = wtAgents.find((a) => a.state === "working") ?? wtAgents[0];
    const decision = decide(loaded.policy, {
      event: "manual",
      changedFiles: diffStats.changedFiles,
      risk: risk.tier,
      authorAgent: author?.agent ?? null,
      authorFamily: inferAuthorFamily(author?.agent ?? null, author?.model ?? null),
      available: modelsList.map((m) => ({ agent: m.agent, model: m.model, family: m.family })),
      reviewState: null
    }, glob);
    return decision.action === "review" ? { ok: true, action: decision.action, ruleIndex: decision.ruleIndex, reason: decision.reason, agent: decision.pick.agent, model: decision.pick.model, effort: decision.pick.effort, family: decision.pick.family, crossFamily: decision.pick.crossFamily } : { ok: true, action: decision.action, ruleIndex: "ruleIndex" in decision ? decision.ruleIndex ?? null : null, reason: decision.reason };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// src/apps/plugin/policy-scope-store.ts
function sanitizePolicyFieldSources(fieldSources) {
  if (!fieldSources) return void 0;
  const entries = Object.entries(fieldSources).filter(
    ([k, v]) => k !== "enforce" && (v === "default" || v === "global" || v === "repo")
  );
  return entries.length > 0 ? Object.fromEntries(entries) : void 0;
}
function sanitizePolicySummaryView(pol) {
  const rawObj = pol;
  const hasLegacyEnforce = "enforce" in rawObj;
  const hasLegacyFieldSource = Boolean(pol.fieldSources && "enforce" in pol.fieldSources);
  if (!hasLegacyEnforce && !hasLegacyFieldSource) return pol;
  const cleanFieldSources = sanitizePolicyFieldSources(pol.fieldSources);
  const next = { ...rawObj };
  delete next["enforce"];
  if (cleanFieldSources) next["fieldSources"] = cleanFieldSources;
  else delete next["fieldSources"];
  return next;
}
function stripLegacyRemoteEnforce(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const rec = raw;
  if (typeof rec["enforce"] !== "boolean") return raw;
  const clone = { ...rec };
  delete clone["enforce"];
  return clone;
}
function parsePolicyObject(raw, source, path, meta = {}) {
  const checked = validateOwlGatePolicy2(stripLegacyRemoteEnforce(raw));
  if (!checked.ok) return null;
  const pol = checked.value;
  const cleanFieldSources = sanitizePolicyFieldSources(meta.fieldSources);
  return {
    ...policyObjectToSummaryView(pol, source, path),
    crossFamily: resolveCrossFamilyConfig(pol),
    ...meta.layers ? { layers: meta.layers } : {},
    ...cleanFieldSources ? { fieldSources: cleanFieldSources } : {},
    ...meta.hashes ? { hashes: meta.hashes } : {}
  };
}
function mergeScopedPolicyOverlays(globalOverlay, repoOverlay, meta) {
  const def = loadPolicy(join13(tmpdir(), "owlgate-default-only-nonexistent"), { ignoreGlobal: true, repoPolicyOverride: null });
  const merged = def.ok ? structuredClone(def.policy) : { version: 1, review: { ...DEFAULT_REVIEW_CONFIG }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] };
  const fieldSources = {
    "cross_family.reviewer": "default",
    "cross_family.oracle": "default",
    "roles.reviewer": "default",
    "roles.oracle": "default",
    rules: "default",
    ...Object.fromEntries(REVIEW_SCALAR_KEYS.map((k) => [`review.${k}`, "default"]))
  };
  if (meta.globalExists) applyPolicyOverlayLayer(merged, fieldSources, globalOverlay, "global");
  if (meta.repoExists) applyPolicyOverlayLayer(merged, fieldSources, repoOverlay, "repo");
  const source = meta.repoExists ? "repo" : meta.globalExists ? "global" : "default";
  const path = meta.repoExists && meta.repoPath ? meta.repoPath : meta.globalExists ? meta.globalPath : def.ok ? def.path : "policy/default.yaml";
  const layers = { global: meta.globalExists ? meta.globalPath : null, repo: meta.repoExists && meta.repoPath ? meta.repoPath : null };
  return parsePolicyObject(merged, source, path, { layers, fieldSources, hashes: meta.hashes }) ?? emptyPolicySummary("error", path, "\u5408\u5E76\u7B56\u7565\u914D\u7F6E\u5931\u8D25");
}
function loadLocalScopedPolicy(scope, repoPath, opts = {}) {
  let resolvedRepo = join13(tmpdir(), "owlgate-global-only-nonexistent");
  if (scope === "repo" && repoPath) {
    try {
      resolvedRepo = resolveRepoRoot(repoPath);
    } catch {
      resolvedRepo = repoPath;
    }
  }
  const loaded = loadPolicy(resolvedRepo, { ...scope === "global" ? { repoPolicyOverride: null } : {}, ...opts.env ? { env: opts.env } : {}, ...opts.platform ? { platform: opts.platform } : {} });
  if (!loaded.ok) return emptyPolicySummary("error", loaded.path, loaded.error);
  return {
    ...policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path),
    layers: { global: loaded.layers.global ?? null, repo: loaded.layers.repo ?? null },
    fieldSources: loaded.fieldSources,
    hashes: loaded.hashes
  };
}
function mapWriteError(res) {
  if (res.code !== "POLICY_CONFLICT") return { ok: false, error: res.error };
  const target = res.error.startsWith("Policy target changed");
  return {
    ok: false,
    conflict: true,
    conflictKind: target ? "target_path" : "content_hash",
    error: target ? "\u7B56\u7565\u76EE\u6807\u6587\u4EF6\u5DF2\u53D8\u66F4\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6\u5F53\u524D\u6709\u6548\u7B56\u7565" : "\u6587\u4EF6\u5DF2\u88AB\u5176\u4ED6\u5730\u65B9\u4FEE\u6539\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6"
  };
}
function resolveExactGitRepoRoot(dirPath) {
  try {
    const root = resolveRepoRoot(dirPath);
    return isSameFsPath(dirPath, root) ? { ok: true, root } : { ok: false, error: `\u6240\u9009\u76EE\u5F55 ${dirPath} \u4F4D\u4E8E Git \u4ED3\u5E93 ${root} \u5185\u90E8\uFF0C\u4E0D\u662F\u72EC\u7ACB\u7684\u4ED3\u5E93\u6839\u76EE\u5F55\u3002` };
  } catch {
    return { ok: false, error: `\u6240\u9009\u76EE\u5F55 ${dirPath} \u4E0D\u662F Git \u4ED3\u5E93\u6839\u76EE\u5F55\uFF0C\u65E0\u6CD5\u5199\u5165\u4ED3\u5E93\u7EA7\u7B56\u7565\u3002` };
  }
}
function runScopedLocalWrite(opts, write) {
  let repoRoot = null;
  if (opts.scope === "repo" && opts.repoRoot) {
    const rr = resolveExactGitRepoRoot(opts.repoRoot);
    if (!rr.ok) return rr;
    repoRoot = rr.root;
  }
  const res = write({
    scope: opts.scope,
    repoRoot,
    ...opts.expectHash !== void 0 ? { expectHash: opts.expectHash } : {},
    ...opts.scope === "repo" && opts.expectPath !== void 0 ? { expectPath: opts.expectPath } : {},
    ...opts.env ? { env: opts.env } : {},
    ...opts.platform ? { platform: opts.platform } : {}
  });
  return res.ok ? { ok: true, path: res.path, hash: res.hash } : mapWriteError(res);
}
var saveLocalScopedPolicyPatch = (opts) => runScopedLocalWrite(opts, (base) => applyPolicyPatch({ ...base, patch: opts.patch }));
var unsetLocalPolicyKeys = (opts) => runScopedLocalWrite(opts, (base) => unsetPolicyKeys({ ...base, keys: opts.keys }));
function promoteLocalPolicyKeys(opts) {
  const rr = resolveExactGitRepoRoot(opts.repoRoot);
  if (!rr.ok) return rr;
  const res = promotePolicyKeys({ ...opts, repoRoot: rr.root });
  return res.ok ? { ok: true, globalPath: res.globalPath, repoPath: res.repoPath } : mapWriteError(res);
}

// src/apps/plugin/remote-host-service.ts
init_define_OWLGATE_EMBEDDED_ASSETS();
var REMOTE_ROOT_PROBE_TTL_MS = 5 * 60 * 1e3;
var REMOTE_TARGET_CONFLICT_MESSAGE = "\u7B56\u7565\u76EE\u6807\u6587\u4EF6\u5DF2\u53D8\u66F4\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6\u5F53\u524D\u6709\u6548\u7B56\u7565";
var VALID_GUIDANCE_STATES = /* @__PURE__ */ new Set(["active", "paused_by_switch", "not_installed", "partial", "needs_trust", "disabled_by_user", "unsupported"]);
var VALID_STEP_VERDICTS = /* @__PURE__ */ new Set(["running", "block", "pass", "approve", "revise", "decided", "ruled", "skipped", "human", "error", "tampered"]);
var VALID_PIPELINE_STATES = /* @__PURE__ */ new Set(["running", "pass", "blocked", "human", "idle"]);
var remoteRootProbeCache = /* @__PURE__ */ new Map();
function defaultRunRemote(ops) {
  return ops?.runRemote ?? ((e, a) => runCliOnPairedEnv(e, a, {
    ...ops?.hostApi ? { hostApi: ops.hostApi } : {},
    ...ops?.resolveEnvId ? { envId: ops.resolveEnvId(e) } : {},
    ...ops?.resolveRuntimeId ? { runtimeId: ops.resolveRuntimeId(e) } : {},
    ...ops?.onExecDiag ? { onExecDiag: ops.onExecDiag } : {},
    ...ops?.onDiag ? { onDiag: (level, detail) => ops.onDiag(level, "remote.transport", `env:${e}`, detail) } : {},
    ...ops?.onWorktrees ? { onWorktrees: ops.onWorktrees } : {}
  }));
}
var asStr = (v) => typeof v === "string" && v.trim().length > 0 ? v : null;
var asNumOrNull = (v) => typeof v === "number" && Number.isFinite(v) ? v : null;
var asCount = (v) => typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
var isPlainObj2 = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
var mapObjList = (raw, fn) => (Array.isArray(raw) ? raw : []).filter(isPlainObj2).map(fn).filter((x) => x !== null);
var strArr = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.length > 0) : [];
var isPolicyConflict = (res) => res.output?.error?.code === "POLICY_CONFLICT" || Boolean(res.error?.includes("POLICY_CONFLICT"));
var isStrictSubdirOf = (child, parent) => {
  const [nc, np] = [normRepoPathKey(child), normRepoPathKey(parent)];
  return Boolean(nc && np) && nc !== np && (nc.startsWith(`${np}/`) || nc.startsWith(`${np}\\`));
};
var policyRepoPathOf = (p) => p?.layers?.repo ?? (p?.source === "repo" ? p.path : null);
var matchesHiddenPolicyPath = (policyPath, hiddenSet) => {
  const normPol = policyPath ? normRepoPathKey(policyPath) : "";
  return Boolean(normPol) && Array.from(hiddenSet).some((h) => normPol === normRepoPathKey(`${h}/.owlgate/policy.yaml`));
};
function mapRemoteFinding(raw) {
  const [id, claim] = [asStr(raw["id"]), asStr(raw["claim"])];
  if (!id || !claim) return null;
  const caseId = asStr(raw["caseId"]);
  return {
    ...caseId ? { caseId } : {},
    id,
    claim,
    severity: raw["severity"] === "blocker" || raw["severity"] === "minor" ? raw["severity"] : "major",
    file: asStr(raw["file"]),
    line: asNumOrNull(raw["line"]),
    acceptanceCriteria: asStr(raw["acceptanceCriteria"]),
    status: raw["status"] === "resolved" || raw["status"] === "overruled" || raw["status"] === "upheld" ? raw["status"] : "open",
    firstRound: asNumOrNull(raw["firstRound"]) ?? 1,
    lastRound: asNumOrNull(raw["lastRound"]) ?? 1,
    dispute: asStr(raw["dispute"]),
    rulingReason: asStr(raw["rulingReason"])
  };
}
function mapRemotePipelineStep(raw) {
  const [key, caseId] = [asStr(raw["key"]), asStr(raw["caseId"])];
  if (!key || !caseId) return null;
  const role = raw["role"] === "oracle" ? "oracle" : "reviewer";
  const vRaw = asStr(raw["verdict"]);
  const trig = isPlainObj2(raw["trigger"]) ? raw["trigger"] : {};
  const rulings = mapObjList(raw["rulings"], (r) => {
    const findingId = asStr(r["findingId"]) ?? asStr(r["finding_id"]);
    return findingId ? { findingId, ruling: asStr(r["ruling"]) ?? "", reason: asStr(r["reason"]) ?? "" } : null;
  });
  const [ruledIds, targetCaseId, round] = [strArr(raw["ruledFindingIds"]), asStr(raw["targetCaseId"]), asNumOrNull(raw["round"]) ?? 1];
  return {
    key,
    caseId,
    role,
    round,
    kind: asStr(raw["kind"]) ?? (role === "reviewer" ? "review" : "plan"),
    label: asStr(raw["label"]) ?? (role === "reviewer" ? `\u5BA1\u67E5 R${round}` : "\u65B9\u6848"),
    agent: asStr(raw["agent"]),
    model: asStr(raw["model"]),
    effort: asStr(raw["effort"]),
    family: asStr(raw["family"]),
    startedAt: asStr(raw["startedAt"]) ?? "",
    endedAt: asStr(raw["endedAt"]),
    durationMs: asNumOrNull(raw["durationMs"]),
    tokens: asNumOrNull(raw["tokens"]),
    verdict: vRaw && VALID_STEP_VERDICTS.has(vRaw) ? vRaw : "block",
    conclusion: asStr(raw["conclusion"]),
    summary: asStr(raw["summary"]),
    trigger: { kind: asStr(trig["kind"]) ?? "manual", ruleIndex: asNumOrNull(trig["ruleIndex"]), reason: asStr(trig["reason"]) ?? "", headSha: asStr(trig["headSha"]) },
    raised: strArr(raw["raised"]),
    resolved: strArr(raw["resolved"]),
    ...targetCaseId ? { targetCaseId } : {},
    ...ruledIds.length > 0 ? { ruledFindingIds: ruledIds } : {},
    ...rulings.length > 0 ? { rulings } : {},
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    sessionAlive: raw["sessionAlive"] === true
  };
}
function mapRemotePipeline(raw) {
  const worktreePath = asStr(raw["worktreePath"]);
  if (!worktreePath) return null;
  const sRaw = asStr(raw["state"]);
  const tot = isPlainObj2(raw["totals"]) ? raw["totals"] : {};
  const steps = mapObjList(raw["steps"], mapRemotePipelineStep);
  const findings = mapObjList(raw["findings"], mapRemoteFinding);
  const baseTotals = {
    durationMs: asNumOrNull(tot["durationMs"]),
    tokens: asNumOrNull(tot["tokens"]),
    findings: asNumOrNull(tot["findings"]) ?? findings.length,
    resolved: asNumOrNull(tot["resolved"]) ?? 0,
    open: asNumOrNull(tot["open"]) ?? 0,
    ...typeof tot["blockers"] === "number" && Number.isFinite(tot["blockers"]) ? {
      blockers: asCount(tot["blockers"]),
      blockersResolved: asCount(tot["blockersResolved"]),
      blockersOpen: asCount(tot["blockersOpen"]),
      advisories: asCount(tot["advisories"])
    } : {}
  };
  const bc = resolveBlockerCounts(baseTotals, findings, steps);
  return {
    worktreePath,
    repo: asStr(raw["repo"]) ?? "",
    branch: asStr(raw["branch"]),
    updatedAt: asStr(raw["updatedAt"]) ?? "",
    state: sRaw && VALID_PIPELINE_STATES.has(sRaw) ? sRaw : "idle",
    totals: { ...baseTotals, blockers: bc.blockers, blockersResolved: bc.resolved, blockersOpen: bc.open, advisories: bc.advisories },
    steps,
    findings
  };
}
var parsePolicyLayers = (raw) => {
  if (!isPlainObj2(raw)) return void 0;
  const global = typeof raw["global"] === "string" || raw["global"] === null ? raw["global"] : void 0;
  const repo = typeof raw["repo"] === "string" || raw["repo"] === null ? raw["repo"] : void 0;
  return global === void 0 && repo === void 0 ? void 0 : { ...global !== void 0 ? { global } : {}, ...repo !== void 0 ? { repo } : {} };
};
var parseFieldSources = (raw) => {
  if (!isPlainObj2(raw)) return void 0;
  const entries = Object.entries(raw).filter(([k, v]) => k !== "enforce" && (v === "default" || v === "global" || v === "repo"));
  return entries.length > 0 ? Object.fromEntries(entries) : void 0;
};
var parseLayerHashes = (raw) => isPlainObj2(raw) ? { global: typeof raw["global"] === "string" ? raw["global"] : null, repo: typeof raw["repo"] === "string" ? raw["repo"] : null } : void 0;
function parsePolicyPayload(raw) {
  if (!isPlainObj2(raw)) return null;
  const [path, layers, fieldSources, hashes] = [asStr(raw["path"]) ?? ".owlgate/policy.yaml", parsePolicyLayers(raw["layers"]), parseFieldSources(raw["fieldSources"]), parseLayerHashes(raw["hashes"])];
  if (raw["ok"] === false) {
    const errRepoLayer = layers?.repo ?? (raw["source"] === "repo" ? asStr(raw["path"]) ?? void 0 : void 0);
    const errLayers = errRepoLayer ? { ...layers ?? {}, repo: errRepoLayer } : layers;
    return { ...emptyPolicySummary("error", path, asStr(raw["error"]) ?? "\u7B56\u7565\u914D\u7F6E\u9519\u8BEF"), ...errLayers ? { layers: errLayers } : {}, ...hashes ? { hashes } : {} };
  }
  const source = raw["source"] === "repo" ? "repo" : raw["source"] === "global" ? "global" : "default";
  return parsePolicyObject(raw["policy"], source, path, { ...layers ? { layers } : {}, ...fieldSources ? { fieldSources } : {}, ...hashes ? { hashes } : {} });
}
function parseGlobalPolicyPayload(raw) {
  if (!isPlainObj2(raw) || raw["scope"] !== "global") return null;
  const globalPath = asStr(raw["path"]) ?? "~/.config/owlgate/policy.yaml";
  const hashes = parseLayerHashes(raw["hashes"]) ?? { global: asStr(raw["hash"]), repo: null };
  if (raw["ok"] === false) return { ...emptyPolicySummary("error", globalPath, asStr(raw["error"]) ?? "\u5168\u5C40\u7B56\u7565\u914D\u7F6E\u9519\u8BEF"), hashes };
  return mergeScopedPolicyOverlays(isPlainObj2(raw["layer"]) ? raw["layer"] : {}, {}, { globalPath, repoPath: null, globalExists: raw["exists"] === true, repoExists: false, hashes });
}
async function probeRemoteVersion(runRemote, envName, hostId, ops) {
  const verRes = await runRemote(envName, ["version"]).catch((err) => {
    ops?.onDiag?.("warn", "remote.version", hostId, `version probe failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  });
  return verRes?.ok && verRes.output?.data ? normalizeVersion(asStr(verRes.output.data["version"])) : null;
}
function mapRemoteWorktreeDiff(raw) {
  if (!isPlainObj2(raw)) return null;
  const [worktreePath, scope] = [asStr(raw["worktreePath"]), asStr(raw["scope"])];
  return worktreePath && (scope === "working" || scope === "branch" || scope === "clean") ? { worktreePath, scope, files: asCount(raw["files"]), added: asCount(raw["added"]), deleted: asCount(raw["deleted"]) } : null;
}
async function buildPairedEnvSnapshot(envName, options) {
  const runRemote = defaultRunRemote(options.ops);
  const emptyDiscovery = { repos: [], hiddenPaths: [], ambiguousNames: [], fromWorkspaceFallback: false };
  const repoDiscovery = await (options.ops?.listRepos ? options.ops.listRepos(envName).then((repos2) => ({ ...emptyDiscovery, repos: repos2 })) : listPairedEnvReposWithMetaAsync(envName, void 0, void 0, {
    ...options.ops?.hostApi ? { hostApi: options.ops.hostApi } : {},
    ...options.ops?.resolveEnvId ? { envId: options.ops.resolveEnvId(envName) } : {},
    ...options.ops?.resolveRuntimeId ? { runtimeId: options.ops.resolveRuntimeId(envName) } : {},
    ...options.ops?.onWorktrees ? { onWorktrees: options.ops.onWorktrees } : {}
  })).catch((err) => {
    options.ops?.onDiag?.("warn", "remote.repos", options.hostId, `listRepos failed: ${err instanceof Error ? err.message : String(err)}`);
    return emptyDiscovery;
  });
  const { repos, hiddenPaths: hiddenPathsRaw } = repoDiscovery;
  const hiddenPathsSet = new Set(hiddenPathsRaw.map(normRepoPathKey).filter(Boolean));
  const ambiguousNamesSet = new Set(repoDiscovery.ambiguousNames.map((n) => n.toLowerCase()));
  const targetRepo = options.repoRoot ?? options.activeWorkspaceRepo ?? repos[0]?.path ?? null;
  const statusRes = await runRemote(envName, ["status", "--all", "--include-policy", "--compact", ...targetRepo ? ["--repo-root", targetRepo] : []]);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const baseSnap = (hostPatch) => ({
    hostId: options.hostId,
    hosts: options.hosts.map((h) => h.hostId === options.hostId ? { ...h, ...hostPatch } : h),
    pluginVersion: PLUGIN_VERSION,
    localCliPath: null,
    connection: `\u914D\u5BF9\u73AF\u5883 ${envName}`,
    refreshedAt: nowIso
  });
  if (!statusRes.ok || !statusRes.output?.data) {
    const cliMissing = Boolean(statusRes.cliMissing);
    let cliVersion2 = normalizeVersion(asStr(statusRes.output?.data?.["cliVersion"]));
    if (!cliMissing && !cliVersion2 && statusRes.output !== null) cliVersion2 = await probeRemoteVersion(runRemote, envName, options.hostId, options.ops);
    const cliUpdateAvailable2 = Boolean(cliVersion2 && compareSemver(PLUGIN_VERSION, cliVersion2) > 0);
    const errText2 = cliUpdateAvailable2 ? `\u8FDC\u7AEF\u4E3B\u673A ${envName} CLI \u7248\u672C\u8FC7\u65E7\uFF08v${cliVersion2}\uFF09\uFF0C\u8BF7\u5347\u7EA7\u81F3 v${PLUGIN_VERSION}\u3002` : statusRes.error ?? `\u65E0\u6CD5\u8FDE\u63A5\u4E3B\u673A ${envName}`;
    return {
      ...baseSnap({ reachable: Boolean(cliVersion2) || cliMissing, stale: !cliVersion2 && !cliMissing, errorMessage: errText2 }),
      repos,
      ...hiddenPathsRaw.length > 0 ? { hiddenRepoPaths: hiddenPathsRaw } : {},
      repoRoot: targetRepo,
      cliVersion: cliVersion2,
      cliMissing,
      cliUpdateAvailable: cliUpdateAvailable2,
      presence: "online",
      paused: false,
      hostError: errText2,
      pipelines: [],
      policy: emptyPolicySummary("default", "policy/default.yaml"),
      dataStale: !cliMissing,
      lastSuccessAt: null
    };
  }
  const data = statusRes.output.data;
  const hasRemotePipelines = Array.isArray(data["pipelines"]);
  const pipelines = hasRemotePipelines ? mapObjList(data["pipelines"], mapRemotePipeline) : [];
  let cliVersion = normalizeVersion(asStr(data["cliVersion"])) ?? normalizeVersion(options.knownCliVersion);
  const [policy, globalPolicy] = [parsePolicyPayload(data["policy"]), parseGlobalPolicyPayload(data["globalPolicy"])];
  if (!cliVersion) cliVersion = await probeRemoteVersion(runRemote, envName, options.hostId, options.ops);
  const cliUpdateAvailable = Boolean(cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
  const effectiveRepo = targetRepo ?? asStr(data["repoRoot"]) ?? pipelines[0]?.worktreePath ?? null;
  const [activeRepoOverride, activePolicyRepoPath] = [policyHasRepoOverride(policy), policyRepoPathOf(policy)];
  const effectiveHiddenPaths = new Set(hiddenPathsSet);
  const effectiveHiddenRawPaths = [...hiddenPathsRaw];
  const markHiddenPath = (rawPath) => {
    const n = normRepoPathKey(rawPath);
    if (n && !effectiveHiddenPaths.has(n)) {
      effectiveHiddenPaths.add(n);
      effectiveHiddenRawPaths.push(rawPath);
    }
  };
  const remoteReportedRepoRoot = "repoRoot" in data ? asStr(data["repoRoot"]) : void 0;
  const activeIsNonGitOrNestedSubdir = Boolean(effectiveRepo && "repoRoot" in data && (data["repoRoot"] === null || remoteReportedRepoRoot && isStrictSubdirOf(effectiveRepo, remoteReportedRepoRoot)));
  if (effectiveRepo && (activeIsNonGitOrNestedSubdir || matchesHiddenPolicyPath(activePolicyRepoPath, hiddenPathsSet))) markHiddenPath(effectiveRepo);
  if (repoDiscovery.fromWorkspaceFallback && repos.length > 0) {
    const [normTarget, nowMs] = [targetRepo ? normRepoPathKey(targetRepo) : "", Date.now()];
    for (const r of repos) {
      const normR = normRepoPathKey(r.path);
      if (effectiveHiddenPaths.has(normR)) continue;
      const cacheKey = `${options.hostId}\0${normR}`;
      if (normTarget && normR === normTarget) {
        if (activeIsNonGitOrNestedSubdir) {
          markHiddenPath(r.path);
          remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs });
        } else if ("repoRoot" in data) remoteRootProbeCache.set(cacheKey, { valid: true, atMs: nowMs });
        continue;
      }
      const cached = remoteRootProbeCache.get(cacheKey);
      if (cached && nowMs - cached.atMs < REMOTE_ROOT_PROBE_TTL_MS) {
        if (!cached.valid) markHiddenPath(r.path);
        continue;
      }
      const probe = await runRemote(envName, ["config", "path", "--scope", "repo", "--repo-root", r.path]).catch(() => null);
      if (!probe || probe.output === null) continue;
      const reported = probe.ok && probe.output.ok !== false ? asStr(probe.output.data?.["repoRoot"]) : null;
      const valid = probe.ok && probe.output.ok !== false && (!reported || !isStrictSubdirOf(r.path, reported));
      if (!valid) markHiddenPath(r.path);
      remoteRootProbeCache.set(cacheKey, { valid, atMs: nowMs });
    }
  }
  const reconcileRepo = options.activeWorkspaceRepo ?? effectiveRepo;
  let [reconcilePolicyRepoPath, reconcileRepoOverride] = [activePolicyRepoPath, activeRepoOverride];
  if (reconcileRepo && (!effectiveRepo || normRepoPathKey(reconcileRepo) !== normRepoPathKey(effectiveRepo))) {
    reconcilePolicyRepoPath = null;
    reconcileRepoOverride = void 0;
    if (!repos.some((r) => normRepoPathKey(r.path) === normRepoPathKey(reconcileRepo))) {
      const activePolRes = await loadRemoteScopedPolicy(envName, "repo", reconcileRepo, options.ops).catch(() => null);
      if (activePolRes?.ok && activePolRes.policy.source !== "error") {
        reconcilePolicyRepoPath = policyRepoPathOf(activePolRes.policy);
        reconcileRepoOverride = policyHasRepoOverride(activePolRes.policy);
        if (matchesHiddenPolicyPath(reconcilePolicyRepoPath, effectiveHiddenPaths)) markHiddenPath(reconcileRepo);
      }
    }
  }
  let effectiveRepos = reconcileActiveRepoIntoProjects(repos, reconcileRepo, {
    activePolicyRepoPath: reconcilePolicyRepoPath,
    activeRepoOverride: reconcileRepoOverride,
    hiddenPaths: effectiveHiddenPaths,
    ambiguousNames: ambiguousNamesSet
  });
  if (effectiveRepo && activeRepoOverride !== void 0 && reconcileRepo && normRepoPathKey(effectiveRepo) !== normRepoPathKey(reconcileRepo)) {
    const normEff = normRepoPathKey(effectiveRepo);
    effectiveRepos = effectiveRepos.map((r) => normRepoPathKey(r.path) === normEff && r.hasOverride === void 0 ? { ...r, hasOverride: activeRepoOverride } : r);
  }
  const worktreeDiff = mapRemoteWorktreeDiff(data["worktreeDiff"]);
  const hostError = !hasRemotePipelines ? `\u8FDC\u7AEF\u4E3B\u673A ${envName} CLI \u7248\u672C\u8FC7\u65E7${cliVersion ? `\uFF08v${cliVersion}\uFF09` : ""}\uFF0C\u7F3A\u5C11\u6D41\u6C34\u7EBF\u6570\u636E\uFF0C\u8BF7\u5347\u7EA7\u81F3 v${PLUGIN_VERSION}\u3002` : null;
  return {
    ...baseSnap({ reachable: true, stale: false, errorMessage: null }),
    repos: effectiveRepos,
    ...effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {},
    repoRoot: effectiveRepo,
    cliVersion,
    cliMissing: false,
    cliUpdateAvailable,
    presence: data["presence"] === "resting" ? "resting" : "online",
    paused: data["paused"] === true,
    hostError,
    pipelines,
    ...worktreeDiff ? { worktreeDiff } : {},
    policy: policy ?? emptyPolicySummary("default", "policy/default.yaml"),
    ...globalPolicy ? { globalPolicy } : {},
    dataStale: false,
    lastSuccessAt: nowIso
  };
}
async function loadRemoteScopedPolicy(envName, scope, repoRoot, ops = {}) {
  const args = scope === "global" ? ["config", "show", "--scope", "global"] : ["config", "show", "--scope", "effective", ...repoRoot ? ["--repo-root", repoRoot] : []];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok || !res.output?.data) {
    const err = res.error ?? `\u8FDC\u7AEF ${envName} \u8BFB\u53D6\u7B56\u7565\u5931\u8D25`;
    return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
  }
  if (scope === "global") {
    const parsedGlobal = parseGlobalPolicyPayload(res.output.data);
    if (!parsedGlobal) {
      const err = `\u8FDC\u7AEF ${envName} CLI \u7248\u672C\u8FC7\u65E7\uFF0C\u4E0D\u652F\u6301\u5168\u5C40\u9ED8\u8BA4\u7B56\u7565\uFF0C\u8BF7\u5728\u300C\u7CFB\u7EDF\u300D\u9875\u5347\u7EA7 CLI \u81F3 v${PLUGIN_VERSION}\u3002`;
      return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
    }
    return { ok: parsedGlobal.source !== "error", policy: parsedGlobal, ...parsedGlobal.error ? { error: parsedGlobal.error } : {} };
  }
  const parsed = parsePolicyPayload({ ok: true, ...res.output.data });
  const parseErr = `\u8FDC\u7AEF ${envName} \u8FD4\u56DE\u7684\u7B56\u7565\u683C\u5F0F\u65E0\u6CD5\u89E3\u6790`;
  return parsed ? { ok: true, policy: parsed } : { ok: false, policy: emptyPolicySummary("error", "", parseErr), error: parseErr };
}
async function runRemoteConfigMutation(envName, args, failMsg, ops, expectTarget) {
  if (expectTarget?.repoRoot && expectTarget.expectPath?.trim()) {
    const probe = await defaultRunRemote(ops)(envName, ["config", "path", "--scope", "repo", "--repo-root", expectTarget.repoRoot]).catch(() => null);
    const actualPath = probe?.ok && probe.output?.data ? asStr(probe.output.data["path"]) : null;
    if (actualPath && normRepoPathKey(actualPath) !== normRepoPathKey(expectTarget.expectPath)) return { ok: false, conflict: true, conflictKind: "target_path", error: REMOTE_TARGET_CONFLICT_MESSAGE };
  }
  const res = await defaultRunRemote(ops)(envName, args);
  if (res.ok) {
    const d = res.output?.data;
    return {
      ok: true,
      ...typeof d?.["hash"] === "string" ? { hash: d["hash"] } : {},
      ...typeof d?.["globalHash"] === "string" ? { globalHash: d["globalHash"] } : {},
      ...typeof d?.["repoHash"] === "string" || d?.["repoHash"] === null ? { repoHash: d["repoHash"] } : {},
      ...typeof d?.["path"] === "string" ? { path: d["path"] } : {},
      ...typeof d?.["globalPath"] === "string" ? { globalPath: d["globalPath"] } : {},
      ...typeof d?.["repoPath"] === "string" ? { repoPath: d["repoPath"] } : {},
      ...d?.["policy"] && typeof d["policy"] === "object" ? { policy: d["policy"] } : {}
    };
  }
  if (!isPolicyConflict(res)) return { ok: false, error: res.error ?? failMsg };
  const isTarget = Boolean(res.error?.includes("Policy target changed"));
  return { ok: false, conflict: true, conflictKind: isTarget ? "target_path" : "content_hash", error: isTarget ? REMOTE_TARGET_CONFLICT_MESSAGE : "\u6587\u4EF6\u5DF2\u88AB\u5176\u4ED6\u5730\u65B9\u4FEE\u6539\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6" };
}
var scopedTargetArgs = (scope, repoRoot, expectHash, expectPath) => [
  ...scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : [],
  ...expectHash ? ["--expect-hash", expectHash] : [],
  ...scope === "repo" && expectPath ? ["--expect-path", expectPath] : []
];
var saveRemotePolicyPatch = (envName, repoRoot, patch, ops = {}, scopeOpts = {}) => {
  const scope = scopeOpts.scope ?? "repo";
  return runRemoteConfigMutation(
    envName,
    ["config", "set", ...scopeOpts.scope ? ["--scope", scope] : [], ...scopedTargetArgs(scope, repoRoot, scopeOpts.expectHash, scopeOpts.expectPath), "--patch", JSON.stringify(patch)],
    `\u8FDC\u7AEF ${envName} \u4FDD\u5B58\u7B56\u7565\u5931\u8D25`,
    ops,
    scope === "repo" ? { repoRoot, expectPath: scopeOpts.expectPath } : void 0
  );
};
var unsetRemotePolicyKeys = (envName, scope, repoRoot, keys, expectHash, ops = {}, expectPath) => runRemoteConfigMutation(envName, ["config", "unset", "--scope", scope, ...scopedTargetArgs(scope, repoRoot, expectHash, expectPath), ...keys], `\u8FDC\u7AEF ${envName} \u6062\u590D\u7EE7\u627F\u5931\u8D25`, ops, scope === "repo" ? { repoRoot, expectPath } : void 0);
var promoteRemotePolicyKeys = (envName, repoRoot, keys, expectHashes, ops = {}) => runRemoteConfigMutation(
  envName,
  ["config", "promote", "--repo-root", repoRoot, ...expectHashes.repo ? ["--expect-repo-hash", expectHashes.repo] : [], ...expectHashes.global ? ["--expect-global-hash", expectHashes.global] : [], ...expectHashes.repoPath ? ["--expect-repo-path", expectHashes.repoPath] : [], ...keys],
  `\u8FDC\u7AEF ${envName} \u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u5931\u8D25`,
  ops,
  { repoRoot, expectPath: expectHashes.repoPath }
);
async function runRemotePolicyTest(envName, repoRoot, ops = {}) {
  const res = await defaultRunRemote(ops)(envName, ["policy", "test", "--repo-root", repoRoot]);
  if (!res.ok || !res.output?.data) return { ok: false, error: res.error ?? `\u8FDC\u7AEF ${envName} \u7B56\u7565\u8BD5\u8DD1\u5931\u8D25` };
  const d = res.output.data;
  const out = { ok: true };
  for (const k of ["action", "reason", "agent", "model", "effort", "family"]) if (typeof d[k] === "string") out[k] = d[k];
  if (typeof d["ruleIndex"] === "number" || d["ruleIndex"] === null) out["ruleIndex"] = d["ruleIndex"];
  if (typeof d["crossFamily"] === "boolean" || d["crossFamily"] === null) out["crossFamily"] = d["crossFamily"];
  return out;
}
var runRemoteSimpleCmd = async (envName, args, failMsg, ops = {}) => {
  const res = await defaultRunRemote(ops)(envName, args);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? failMsg };
};
var setRemotePresence = (envName, mode, ops = {}) => runRemoteSimpleCmd(envName, ["presence", mode], "\u5207\u6362\u6258\u7BA1\u72B6\u6001\u5931\u8D25", ops);
var setRemotePaused = (envName, paused, ops = {}) => runRemoteSimpleCmd(envName, [paused ? "pause" : "resume"], "\u5207\u6362\u6682\u505C\u72B6\u6001\u5931\u8D25", ops);
var isAllowedSelfUpgradeFallback = (res) => {
  if (res.cliMissing) return true;
  const code = res.output?.error?.code ?? "";
  return code === "UNKNOWN_COMMAND" || code === "UPGRADE_DOWNLOAD_FAILED";
};
var isUncertainSelfUpgradeOutcome = (res) => {
  if (res.cliMissing) return false;
  const code = res.output?.error?.code ?? "";
  if (code === "INSTALL_LOCKED" || res.output === null) return true;
  const msg = `${res.error ?? ""} ${res.output?.error?.message ?? ""}`;
  return /Another OwlGate install is already in progress|timed out|ETIMEDOUT|未收到远端 CLI 结束标记/i.test(msg);
};
async function installRemoteCli(envName, ops = {}, installOpts = {}) {
  const hostId = `env:${envName}`;
  const runFallback = () => (ops.installCli ?? ((e) => installCliOnPairedEnv(e)))(envName);
  if (!installOpts.skipSelfUpgrade && !installOpts.cliMissing) {
    const runUpgrade = (args, timeoutMs) => ops.runRemote ? ops.runRemote(envName, args) : runCliOnPairedEnv(envName, args, {
      timeoutMs,
      ...ops.hostApi ? { hostApi: ops.hostApi } : {},
      ...ops.resolveEnvId ? { envId: ops.resolveEnvId(envName) } : {},
      ...ops.resolveRuntimeId ? { runtimeId: ops.resolveRuntimeId(envName) } : {},
      ...ops.onExecDiag ? { onExecDiag: ops.onExecDiag } : {},
      ...ops.onDiag ? { onDiag: (level, detail) => ops.onDiag(level, "remote.upgrade", hostId, detail) } : {},
      ...ops.onWorktrees ? { onWorktrees: ops.onWorktrees } : {}
    });
    const upgradeArgs = ["upgrade", "--version", PLUGIN_VERSION, ...installOpts.reinstall ? ["--force"] : []];
    const selfRes = await runUpgrade(upgradeArgs, 6e4).catch(
      (err) => ({ ok: false, output: null, error: err instanceof Error ? err.message : String(err) })
    );
    if (selfRes.ok) {
      closeSyncTerminalForEnv(envName);
      const shimPreserved = selfRes.output?.data?.["shimPreserved"] === true;
      return {
        ok: true,
        message: shimPreserved ? `${envName} CLI \u5DF2\u81EA\u5347\u7EA7\u81F3 v${PLUGIN_VERSION}\uFF08\u5DF2\u4FDD\u7559\u73B0\u6709\u7684\u975E\u63D2\u4EF6\u7BA1\u7406 shim\uFF09` : `${envName} CLI \u5DF2\u81EA\u5347\u7EA7\u81F3 v${PLUGIN_VERSION}`
      };
    }
    if (isAllowedSelfUpgradeFallback(selfRes)) {
      ops.onDiag?.("info", "remote.upgrade", hostId, `self-upgrade fallback to bundled push: ${selfRes.cliMissing ? "CLI_MISSING" : selfRes.output?.error?.code ?? "ERR"} ${selfRes.error ?? ""}`.trim());
      return runFallback();
    }
    if (isUncertainSelfUpgradeOutcome(selfRes)) {
      const probe = await runUpgrade(["version"], 12e3).catch(() => null);
      const probedVer = normalizeVersion(asStr(probe?.output?.data?.["version"]));
      if (probedVer === PLUGIN_VERSION) {
        closeSyncTerminalForEnv(envName);
        return { ok: true, message: `${envName} CLI \u5DF2\u5B8C\u6210\u5347\u7EA7\u81F3 v${PLUGIN_VERSION}` };
      }
      const errMsg4 = selfRes.error ?? `${envName} \u81EA\u5347\u7EA7\u7ED3\u679C\u672A\u786E\u8BA4\uFF08\u8D85\u65F6\u3001\u901A\u4FE1\u4E2D\u65AD\u6216\u6B63\u5728\u8FDB\u884C\u4E2D\uFF09\uFF0C\u8BF7\u7A0D\u540E\u5237\u65B0\u72B6\u6001\u3002`;
      ops.onDiag?.("warn", "remote.upgrade", hostId, `self-upgrade uncertain outcome without fallback: ${errMsg4}`);
      return { ok: false, message: errMsg4 };
    }
    const errMsg3 = selfRes.output?.error?.message ?? selfRes.error ?? `${envName} CLI \u81EA\u5347\u7EA7\u5931\u8D25`;
    ops.onDiag?.("warn", "remote.upgrade", hostId, `self-upgrade failed without fallback (${selfRes.output?.error?.code ?? "ERR"}): ${errMsg3}`);
    return { ok: false, message: errMsg3 };
  }
  return runFallback();
}
function parseGuidanceStatusData(data) {
  if (typeof data["enabled"] !== "boolean" || !Array.isArray(data["agents"])) return null;
  const agents = mapObjList(data["agents"], (item) => {
    const id = typeof item["id"] === "string" ? item["id"] : null;
    const name = typeof item["name"] === "string" ? item["name"] : id;
    const rawState = typeof item["state"] === "string" ? item["state"] : "";
    if (!id || !name || !VALID_GUIDANCE_STATES.has(rawState)) return null;
    const configPaths = mapObjList(item["configPaths"], (p) => {
      const path = typeof p["path"] === "string" ? p["path"] : "";
      return path ? { path, installed: p["installed"] === true, ...typeof p["trusted"] === "boolean" ? { trusted: p["trusted"] } : {}, ...p["disabled"] === true ? { disabled: true } : {} } : null;
    });
    return { id, name, supported: item["supported"] === true, state: rawState, reason: typeof item["reason"] === "string" ? item["reason"] : "", actionHint: typeof item["actionHint"] === "string" ? item["actionHint"] : null, configPaths };
  });
  return { enabled: data["enabled"], agents };
}
var formatRemoteGuidanceError = (envName, res, fallback) => {
  const msg = res.output?.error?.message ?? res.error ?? "";
  return res.output?.error?.code === "UNKNOWN_COMMAND" || msg.includes('\u672A\u77E5\u547D\u4EE4 "guidance"') ? `\u8FDC\u7AEF ${envName} CLI \u7248\u672C\u8FC7\u65E7\uFF0C\u8BF7\u5148\u5728\u4E0B\u65B9\u5347\u7EA7 CLI \u540E\u4F7F\u7528 Agent \u81EA\u52A8\u63D0\u9192\u3002` : msg || fallback;
};
async function loadRemoteGuidanceStatus(envName, ops = {}) {
  const res = await defaultRunRemote(ops)(envName, ["guidance", "status"]);
  if (!res.ok || !res.output?.data) return { ok: false, error: formatRemoteGuidanceError(envName, res, `\u8BFB\u53D6\u8FDC\u7AEF ${envName} \u81EA\u52A8\u63D0\u9192\u72B6\u6001\u5931\u8D25`) };
  const parsed = parseGuidanceStatusData(res.output.data);
  return parsed ? { ok: true, status: parsed } : { ok: false, error: `\u8FDC\u7AEF ${envName} \u8FD4\u56DE\u7684\u81EA\u52A8\u63D0\u9192\u72B6\u6001\u683C\u5F0F\u65E0\u6CD5\u89E3\u6790` };
}
async function runRemoteGuidanceAction(envName, action, agent, ops = {}) {
  const res = await defaultRunRemote(ops)(envName, ["guidance", action, ...agent ? ["--agent", agent] : []]);
  if (!res.ok || !res.output?.data) return { ok: false, error: formatRemoteGuidanceError(envName, res, `\u8FDC\u7AEF ${envName} \u6267\u884C guidance ${action} \u5931\u8D25`) };
  const [parsed, warnings, codexTrust] = [parseGuidanceStatusData(res.output.data), Array.isArray(res.output.warnings) ? res.output.warnings.filter((w) => typeof w === "string") : [], parseCodexTrustReceipt(res.output.data["codexTrust"])];
  return { ok: true, ...parsed ? { status: parsed } : {}, ...warnings.length > 0 ? { warnings } : {}, ...codexTrust ? { codexTrust } : {} };
}

// src/apps/plugin/worker.ts
var STORAGE = {
  activeHost: "activeHost",
  diagLogs: "diagnosticLogs",
  snapshot: "snapshotCache:v1",
  model: "modelCache:v1",
  scopedPolicy: "scopedPolicyCache:v1",
  guidance: "guidanceCache:v1",
  wtIndex: "worktreeHostIndex:v1"
};
var GLOBAL_SCOPE_KEY = "__global__";
var MAX_PERSISTED_HOSTS = 12;
var MAX_SCOPED_REPOS = 10;
var MAX_PERSISTED_PIPELINES = 50;
var DIAG_COPY_MAX_CHARS = 256e3;
var MODEL_TTL_MS = 6e5;
var GUIDANCE_TTL_MS = 6e5;
var AGENT_DEBOUNCE_MS = 500;
var WORKSPACE_INDEX_REFRESH_DEBOUNCE_MS = 200;
var DIAG_FLUSH_MS = 1e3;
var MAX_LIVE_TERMINAL_ENTRIES = 200;
var FAIL_COOLDOWN_MS = 6e4;
var MAX_FAIL_BACKOFF_MS = 3e5;
var REVIEW_FIELDS = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens", "timeout_minutes"];
var LOCAL_AGENT_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode" };
var activeWorkerCleanups = /* @__PURE__ */ new Set();
var isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
var isValidPolicySummary = (v) => isObj(v) && typeof v["source"] === "string" && isObj(v["crossFamily"]) && typeof v["crossFamily"]["reviewer"] === "string" && typeof v["crossFamily"]["oracle"] === "string" && Array.isArray(v["oracleCandidates"]) && Array.isArray(v["reviewerCandidates"]);
var isValidCachedSnap = (s) => typeof s.hostId === "string" && typeof s.refreshedAt === "string" && isValidPolicySummary(s.policy) && (s.globalPolicy === void 0 || isValidPolicySummary(s.globalPolicy)) && [s.pipelines, s.hosts, s.repos].every(Array.isArray);
var eachObj = (v, fn) => {
  if (isObj(v)) {
    for (const [k, x] of Object.entries(v)) if (isObj(x)) fn(k, x);
  }
};
var errText = (err, fallback) => err instanceof Error ? err.message : fallback ?? String(err);
var nonEmptyStr2 = (v) => typeof v === "string" && v.trim() ? v : null;
var canonicalLocalPath = (p) => {
  try {
    return p ? realpathSync8.native(p) : null;
  } catch {
    return p ?? null;
  }
};
var unrefTimer = (t) => {
  if (typeof t === "object" && t !== null && "unref" in t) t.unref?.();
};
var withLocalStore = (v1DbPath, fn) => {
  const store = new SqliteV1Store(v1DbPath ?? defaultV1DbPath());
  try {
    return fn(store);
  } finally {
    store.close();
  }
};
function flipGuidanceStatusEnabled(prev, enabled) {
  return {
    enabled,
    agents: prev.agents.map(
      (a) => a.state === "active" && !enabled ? { ...a, state: "paused_by_switch", reason: "\u94A9\u5B50\u5DF2\u5B89\u88C5\uFF0C\u4F46\u5168\u5C40\u63D0\u9192\u5F00\u5173\u5DF2\u5173\u95ED", actionHint: "\u6253\u5F00\u300C\u542F\u7528\u81EA\u52A8\u63D0\u9192\u300D\u5F00\u5173\u6216\u8FD0\u884C owlgate guidance on" } : a.state === "paused_by_switch" && enabled ? { ...a, state: "active", reason: "\u5DF2\u751F\u6548\uFF08\u4F1A\u8BDD\u542F\u52A8\u3001\u538B\u7F29\u540E\u4E0E\u6BCF\u8F6E\u5F00\u59CB\u6309\u9700\u63D0\u9192\uFF09", actionHint: null } : a
    )
  };
}
function mergePolicySavePatch(base, next) {
  return {
    ...base,
    ...next.review ? { review: { ...base.review ?? {}, ...next.review } } : {},
    ...next.cross_family ? { cross_family: { ...base.cross_family ?? {}, ...next.cross_family } } : {},
    ...next.roles ? { roles: { ...base.roles ?? {}, ...next.roles } } : {}
  };
}
function patchedPolicyKeys(patch) {
  const keys = [];
  if (patch.cross_family?.reviewer !== void 0) keys.push("cross_family.reviewer");
  if (patch.cross_family?.oracle !== void 0) keys.push("cross_family.oracle");
  if (patch.roles?.reviewer !== void 0) keys.push("roles.reviewer");
  if (patch.roles?.oracle !== void 0) keys.push("roles.oracle");
  if (patch.review) for (const k of Object.keys(patch.review)) keys.push(`review.${k}`);
  return keys;
}
function buildHostOptions(entries, activeHostId) {
  const out = [], seen = /* @__PURE__ */ new Set();
  const add = (hostId, label, kind, platform) => {
    if (!seen.has(hostId)) {
      seen.add(hostId);
      out.push({ hostId, label, kind, reachable: true, stale: false, ...platform ? { platform } : {} });
    }
  };
  const local = entries.find((e) => e.hostId === "local");
  add("local", local?.label ?? "\u672C\u5730", "local", local?.platform ?? process.platform);
  for (const e of entries) if (e.hostId !== "local") add(e.hostId, e.label, "environment", e.platform);
  if (activeHostId !== "local") add(activeHostId, hostKeyLabel(activeHostId), "environment");
  return out;
}
function canonicalizeWorkspaceHost(rawHostId, entries) {
  const raw = (rawHostId ?? "").trim();
  if (!raw || raw === "local") return "local";
  if (raw.startsWith("env:")) {
    const name = raw.slice(4).toLowerCase();
    return entries.find((e) => e.hostId === raw)?.hostId ?? entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === name)?.hostId ?? raw;
  }
  if (raw.startsWith("ssh:")) {
    const sshName = raw.slice(4).toLowerCase();
    return entries.find((e) => e.kind === "environment" && !e.runtimeId && !e.envId && e.envName?.toLowerCase() === sshName)?.hostId ?? null;
  }
  const idToken = raw.startsWith("runtime:") ? raw.slice(8) : raw;
  return entries.find((e) => e.kind === "environment" && (e.runtimeId === idToken || e.envId === idToken))?.hostId ?? entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === idToken.toLowerCase())?.hostId ?? null;
}
function mergeGlobalIntoRepoPolicy(repoPol, globalPol) {
  const prev = repoPol.fieldSources;
  if (!prev || !isValidPolicySummary(repoPol) || !isValidPolicySummary(globalPol)) return null;
  const pick = (k, rv, gv) => prev[k] === "repo" ? rv : gv;
  const hasGlobal = Boolean(globalPol.hashes?.global);
  const fieldSources = {};
  for (const [k, v] of Object.entries(globalPol.fieldSources ?? {})) if (k !== "enforce") fieldSources[k] = v;
  for (const [k, src] of Object.entries(prev)) {
    if (k === "enforce") continue;
    fieldSources[k] = src === "repo" ? "repo" : globalPol.fieldSources?.[k] ?? (hasGlobal ? "global" : "default");
  }
  return {
    ...repoPol,
    layers: { global: globalPol.layers?.global ?? null, repo: repoPol.layers?.repo ?? repoPol.path },
    fieldSources,
    hashes: { global: globalPol.hashes?.global ?? null, repo: repoPol.hashes?.repo ?? null },
    crossFamily: {
      reviewer: pick("cross_family.reviewer", repoPol.crossFamily.reviewer, globalPol.crossFamily.reviewer),
      oracle: pick("cross_family.oracle", repoPol.crossFamily.oracle, globalPol.crossFamily.oracle)
    },
    review: Object.fromEntries(REVIEW_FIELDS.map((k) => [k, pick(`review.${k}`, repoPol.review[k], globalPol.review[k])])),
    oracleCandidates: pick("roles.oracle", repoPol.oracleCandidates, globalPol.oracleCandidates),
    reviewerCandidates: pick("roles.reviewer", repoPol.reviewerCandidates, globalPol.reviewerCandidates),
    rules: pick("rules", repoPol.rules, globalPol.rules)
  };
}
function createWorktreeIndex(onPersist) {
  const workspacePathById = /* @__PURE__ */ new Map(), workspaceHostById = /* @__PURE__ */ new Map();
  const localRepoIdSet = /* @__PURE__ */ new Set(), byWorktreeId = /* @__PURE__ */ new Map(), pathByWorktreeId = /* @__PURE__ */ new Map();
  const byRepoId = /* @__PURE__ */ new Map(), byPath = /* @__PURE__ */ new Map();
  const pathOwnersByNorm = /* @__PURE__ */ new Map(), hostPathsTracked = /* @__PURE__ */ new Map();
  const indexedPairedHosts = /* @__PURE__ */ new Set(), warmingPairedHosts = /* @__PURE__ */ new Set(), unresolvedRefreshInFlight = /* @__PURE__ */ new Map();
  const replaceHostPaths = (hostId, normPaths) => {
    const prev = hostPathsTracked.get(hostId), nextSet = new Set(normPaths.filter(Boolean));
    if (prev && prev.size === nextSet.size && [...nextSet].every((p) => prev.has(p))) return false;
    if (prev) for (const p of prev) {
      const owners = pathOwnersByNorm.get(p);
      if (owners) {
        owners.delete(hostId);
        if (owners.size === 0) pathOwnersByNorm.delete(p);
      }
    }
    for (const norm of nextSet) (pathOwnersByNorm.get(norm) ?? pathOwnersByNorm.set(norm, /* @__PURE__ */ new Set()).get(norm)).add(hostId);
    hostPathsTracked.set(hostId, nextSet);
    byPath.clear();
    for (const [norm, owners] of pathOwnersByNorm) if (owners.size === 1) {
      const [only] = owners;
      if (only) byPath.set(norm, only);
    }
    return true;
  };
  const recordPairedWorktrees = (hostId, worktrees) => {
    if (!hostId || hostId === "local" || worktrees.length === 0) return;
    indexedPairedHosts.add(hostId);
    let changed = false;
    const normPaths = [];
    for (const wt of worktrees) {
      if (wt.id) {
        if (byWorktreeId.get(wt.id) !== hostId) {
          byWorktreeId.set(wt.id, hostId);
          changed = true;
        }
        if (wt.path) pathByWorktreeId.set(wt.id, wt.path);
      }
      for (const repoId of [extractRepoIdFromWorktreeId(wt.id), wt.repoId]) {
        if (repoId && byRepoId.get(repoId) !== hostId) {
          byRepoId.set(repoId, hostId);
          changed = true;
        }
      }
      const norm = normalizeWorktreePath2(wt.path);
      if (norm) normPaths.push(norm);
    }
    if (replaceHostPaths(hostId, normPaths) || changed) onPersist();
  };
  const hydrate = (raw) => {
    if (!isObj(raw)) return;
    const idx = raw;
    const seed = (src, dest) => {
      if (!isObj(src)) return;
      for (const [k, v] of Object.entries(src)) {
        if (typeof v !== "string" || !v.trim() || dest.has(k)) continue;
        const hk = toHostKey(v);
        dest.set(k, hk);
        if (hk !== "local") indexedPairedHosts.add(hk);
      }
    };
    seed(idx.byWorktreeId, byWorktreeId);
    seed(idx.byRepoId, byRepoId);
    if (isObj(idx.byPath)) {
      const byHost = /* @__PURE__ */ new Map();
      for (const [rawP, v] of Object.entries(idx.byPath)) {
        if (typeof v !== "string" || !v.trim()) continue;
        const hk = toHostKey(v), norm = hk === "local" ? null : normalizeWorktreePath2(rawP);
        if (!norm) continue;
        indexedPairedHosts.add(hk);
        (byHost.get(hk) ?? byHost.set(hk, []).get(hk)).push(norm);
      }
      for (const [hk, paths] of byHost) if (!hostPathsTracked.has(hk)) replaceHostPaths(hk, paths);
    }
  };
  return {
    workspacePathById,
    workspaceHostById,
    localRepoIdSet,
    byWorktreeId,
    pathByWorktreeId,
    byRepoId,
    byPath,
    pathOwnersByNorm,
    indexedPairedHosts,
    warmingPairedHosts,
    unresolvedRefreshInFlight,
    workspaceLoaded: false,
    replaceHostPaths,
    recordPairedWorktrees,
    hydrate,
    toPayload: () => ({
      byWorktreeId: Object.fromEntries(byWorktreeId),
      byRepoId: Object.fromEntries(byRepoId),
      byPath: Object.fromEntries([...byPath].filter(([, v]) => v !== "local"))
    })
  };
}
function createPluginWorker(deps = {}) {
  return (orca) => {
    activateSyncTerminals();
    const envIdByName = /* @__PURE__ */ new Map(), runtimeIdByName = /* @__PURE__ */ new Map(), discoveredEnvNames = /* @__PURE__ */ new Set();
    const knownHostEntryByKey = /* @__PURE__ */ new Map();
    const repoOverrideByHost = /* @__PURE__ */ new Map();
    const selectedRepoByHost = /* @__PURE__ */ new Map(), activeWorkspaceByHost = /* @__PURE__ */ new Map();
    const configWriteLanes = /* @__PURE__ */ new Map();
    const presenceWriteLanes = /* @__PURE__ */ new Map(), pauseWriteLanes = /* @__PURE__ */ new Map();
    const modelCacheByHost = /* @__PURE__ */ new Map(), guidanceCacheByHost = /* @__PURE__ */ new Map();
    const lastSnapshotByHost = /* @__PURE__ */ new Map();
    const goodHostSnap = /* @__PURE__ */ new Map(), goodRepoSnap = /* @__PURE__ */ new Map();
    const lastScopedPolicyByHostRepo = /* @__PURE__ */ new Map();
    const inFlightSnapshot = /* @__PURE__ */ new Map(), inFlightModels = /* @__PURE__ */ new Map(), inFlightGuidance = /* @__PURE__ */ new Map();
    const hostFetchSeq = /* @__PURE__ */ new Map(), hostPlatformById = /* @__PURE__ */ new Map(), execDiagSeqByHost = /* @__PURE__ */ new Map();
    const hostBackoff = /* @__PURE__ */ new Map();
    const persistChains = /* @__PURE__ */ new Map();
    const liveTerminalBySessionId = /* @__PURE__ */ new Map();
    const diagBuffer = new DiagnosticRingBuffer(150), timingTracker = new HostTimingTracker(20);
    let diagHydrated = false, diagDirty = false, cacheHydrated = false, activeHostExplicitlySet = false;
    let diagFlushTimer = null, agentStatusTimer = null;
    let wsIndexRefreshTimer = null;
    let localAgentsCache = null;
    let cacheHydratePromise = null, latestRemoteVersion = null, activeHostId = "local";
    let lastStatusBarKey = "", lastFocusedWorkspaceId = null;
    let cachedHostEntries = [];
    const nowFn = deps.now ?? Date.now, existsSyncFn = deps.existsSync ?? existsSync16;
    const discoverHostsFn = deps.discoverHosts ?? ((opts) => discoverOrcaCliHostsAsync(void 0, opts));
    const listModelsFn = deps.listModels ?? ((env) => listModelsViaOrca(env, void 0, void 0, {
      hostApi: orca.host,
      envId: env ? envIdByName.get(env.toLowerCase()) ?? null : null,
      runtimeId: env ? runtimeIdByName.get(env.toLowerCase()) ?? null : null
    }));
    const installLocalCliFn = deps.installLocalCli ?? (() => ensureLocalCliAutoInstalled());
    const repairLocalCliShimFn = deps.repairLocalCliShim ?? (deps.autoRepairLocalCliShim ? () => repairStaleManagedLocalCliShim() : null);
    const listInstalledAgentsFn = deps.listInstalledAgents ?? (() => listInstalledOrcaAgentsAsync());
    const fetchLatestTagFn = deps.fetchLatestReleaseTag ?? (() => fetchLatestReleaseTag());
    const copyClipboardFn = deps.copyToClipboard ?? ((text) => copyToSystemClipboard(text));
    const localDbOpts = deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {};
    const resolveTargetHost = (hostId) => toHostKey(hostId ?? activeHostId);
    const isFresh = (atMs, ttlMs) => atMs !== void 0 && nowFn() - atMs >= 0 && nowFn() - atMs < ttlMs;
    const freshMeta = (nowIso) => ({ refreshedAt: nowIso, lastSuccessAt: nowIso, dataStale: false, hostError: null });
    const latestCliVer = () => latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0 ? latestRemoteVersion : PLUGIN_VERSION;
    const syncStatusBar = (snap) => {
      if (!orca.host.has?.("statusBar.update")) return;
      const payload = deriveStatusBarUpdate(snap);
      const key = `${payload.text ?? ""}\0${payload.tone ?? ""}\0${payload.tooltip ?? ""}\0${payload.icon ?? ""}\0${payload.visible ?? ""}`;
      if (key === lastStatusBarKey) return;
      lastStatusBarKey = key;
      void orca.host.call("statusBar.update", payload).catch(() => {
      });
    };
    const setActiveHost = (hostId, repoRoot) => {
      const targetHost = resolveTargetHost(hostId);
      if (hostId !== void 0) activeHostExplicitlySet = true;
      if (targetHost !== activeHostId) {
        activeHostId = targetHost;
        void orca.storage.set(STORAGE.activeHost, targetHost).catch(() => {
        });
      }
      if (repoRoot) selectedRepoByHost.set(targetHost, repoRoot);
      syncStatusBar(lastSnapshotByHost.get(targetHost) ?? goodHostSnap.get(targetHost)?.snap ?? null);
      return targetHost;
    };
    const enqueuePersist = (key, buildPayload) => {
      persistChains.set(
        key,
        (persistChains.get(key) ?? Promise.resolve()).then(() => ensureCacheHydrated()).then(() => orca.storage.set(key, buildPayload())).catch(() => {
        })
      );
    };
    const boundedRecord = (map, mapVal) => {
      const out = {};
      let n = 0;
      for (const [k, v] of map) {
        if (n >= MAX_PERSISTED_HOSTS) break;
        const mapped = mapVal(v);
        if (mapped !== null) {
          out[k] = mapped;
          n += 1;
        }
      }
      return out;
    };
    const persistSnapshotCache = () => enqueuePersist(STORAGE.snapshot, () => boundedRecord(goodHostSnap, ({ snap }) => ({ ...snap, pipelines: snap.pipelines.slice(0, MAX_PERSISTED_PIPELINES) })));
    const persistModelCache = () => enqueuePersist(STORAGE.model, () => boundedRecord(modelCacheByHost, (e) => e.models.length === 0 && (e.error || e.warnings?.length) ? null : e));
    const persistGuidanceCache = () => enqueuePersist(STORAGE.guidance, () => boundedRecord(guidanceCacheByHost, (e) => e));
    const scopedPolicyKey = (hostId, scope, repoRoot) => scope === "global" ? `${hostId}\0${GLOBAL_SCOPE_KEY}` : repoRoot ? `${hostId}\0${repoRoot}` : null;
    const persistScopedPolicyCache = () => enqueuePersist(STORAGE.scopedPolicy, () => {
      const byHost = /* @__PURE__ */ new Map();
      for (const [k, entry] of lastScopedPolicyByHostRepo) {
        const sep = k.indexOf("\0");
        if (sep <= 0) continue;
        const hostId = k.slice(0, sep), scopePart = k.slice(sep + 1);
        let bucket = byHost.get(hostId);
        if (!bucket) {
          if (byHost.size >= MAX_PERSISTED_HOSTS) continue;
          byHost.set(hostId, bucket = { repos: [] });
        }
        if (scopePart === GLOBAL_SCOPE_KEY) bucket.global = entry;
        else if (scopePart) bucket.repos.push([scopePart, entry]);
      }
      const out = {};
      for (const [hostId, b] of byHost) {
        const repos = Object.fromEntries(b.repos.sort((a, c) => c[1].fetchedAtMs - a[1].fetchedAtMs).slice(0, MAX_SCOPED_REPOS));
        out[hostId] = { ...b.global ? { global: b.global } : {}, ...Object.keys(repos).length ? { repos } : {} };
      }
      return out;
    });
    const storeScopedPolicyCache = (hostId, scope, repoRoot, policy, persist = true) => {
      if (!policy || policy.source === "error") return;
      const key = scopedPolicyKey(hostId, scope, repoRoot);
      if (!key) return;
      lastScopedPolicyByHostRepo.set(key, { policy, fetchedAtMs: nowFn() });
      if (persist) persistScopedPolicyCache();
    };
    const wtIdx = createWorktreeIndex(() => enqueuePersist(STORAGE.wtIndex, () => wtIdx.toPayload()));
    const ensureCacheHydrated = () => cacheHydratePromise ??= (async () => {
      try {
        const [storedSnaps, storedModels, storedWtIndex, storedScoped, storedGuidance] = await Promise.all(
          [STORAGE.snapshot, STORAGE.model, STORAGE.wtIndex, STORAGE.scopedPolicy, STORAGE.guidance].map((k) => orca.storage.get(k).catch(() => null))
        );
        wtIdx.hydrate(storedWtIndex);
        eachObj(storedSnaps, (hostId, raw) => {
          const s = raw;
          if (!isValidCachedSnap(s)) return;
          const typed = {
            ...s,
            policy: sanitizePolicySummaryView(s.policy),
            ...s.globalPolicy ? { globalPolicy: sanitizePolicySummaryView(s.globalPolicy) } : {},
            pluginVersion: PLUGIN_VERSION,
            cliUpdateAvailable: Boolean(!s.cliMissing && s.cliVersion && compareSemver(PLUGIN_VERSION, s.cliVersion) > 0)
          };
          if (!lastSnapshotByHost.has(hostId)) lastSnapshotByHost.set(hostId, typed);
          if (!goodHostSnap.has(hostId)) goodHostSnap.set(hostId, { snap: typed });
          if (typed.repoRoot && !goodRepoSnap.has(`${hostId}\0${typed.repoRoot}`)) goodRepoSnap.set(`${hostId}\0${typed.repoRoot}`, { snap: typed });
        });
        eachObj(storedModels, (hostId, raw) => {
          if (modelCacheByHost.has(hostId) || typeof raw["atMs"] !== "number" || !Array.isArray(raw["models"])) return;
          const warnings = Array.isArray(raw["warnings"]) ? raw["warnings"].filter((w) => typeof w === "string") : void 0;
          const error = typeof raw["error"] === "string" ? raw["error"] : void 0;
          modelCacheByHost.set(hostId, {
            atMs: raw["atMs"],
            ttlMs: typeof raw["ttlMs"] === "number" ? raw["ttlMs"] : MODEL_TTL_MS,
            models: raw["models"],
            ...warnings?.length ? { warnings } : {},
            ...error ? { error } : {}
          });
        });
        const isValidScoped = (v) => isObj(v) && typeof v["fetchedAtMs"] === "number" && isValidPolicySummary(v["policy"]);
        eachObj(storedScoped, (hostId, rawHost) => {
          const h = rawHost, gKey = `${hostId}\0${GLOBAL_SCOPE_KEY}`;
          if (isValidScoped(h.global) && !lastScopedPolicyByHostRepo.has(gKey)) {
            lastScopedPolicyByHostRepo.set(gKey, { ...h.global, policy: sanitizePolicySummaryView(h.global.policy) });
          }
          if (isObj(h.repos)) for (const [rr, e] of Object.entries(h.repos)) {
            const rKey = `${hostId}\0${rr}`;
            if (rr && isValidScoped(e) && !lastScopedPolicyByHostRepo.has(rKey)) {
              lastScopedPolicyByHostRepo.set(rKey, { ...e, policy: sanitizePolicySummaryView(e.policy) });
            }
          }
        });
        eachObj(storedGuidance, (hostId, raw) => {
          if (!guidanceCacheByHost.has(hostId) && typeof raw["atMs"] === "number" && isObj(raw["status"])) {
            guidanceCacheByHost.set(hostId, { atMs: raw["atMs"], status: raw["status"] });
          }
        });
      } catch {
      } finally {
        cacheHydrated = true;
      }
    })();
    const storeModelCache = (targetHost, res) => {
      const hasWarn = Boolean(res.error || res.warnings?.length);
      const ttlMs = res.models.length === 0 ? hasWarn ? 0 : 15e3 : hasWarn ? 6e4 : MODEL_TTL_MS;
      modelCacheByHost.set(targetHost, { atMs: nowFn(), ttlMs, models: res.models, ...res.warnings?.length ? { warnings: res.warnings } : {}, ...res.error ? { error: res.error } : {} });
      if (res.models.length > 0 || !hasWarn) persistModelCache();
    };
    const formatModelsRes = (hostId, res, cached) => ({
      ok: res.models.length > 0 || !res.error,
      hostId,
      models: res.models,
      ...cached !== void 0 ? { cached } : {},
      ...res.warnings?.length ? { warnings: res.warnings } : {},
      ...res.error ? { error: res.error } : {}
    });
    const ensureDiagHydrated = async () => {
      if (diagHydrated) return;
      diagHydrated = true;
      try {
        const stored = await orca.storage.get(STORAGE.diagLogs);
        if (Array.isArray(stored)) diagBuffer.seed(stored);
      } catch {
      }
    };
    const flushDiagToStorage = async () => {
      if (diagFlushTimer !== null) {
        clearTimeout(diagFlushTimer);
        diagFlushTimer = null;
      }
      if (!diagDirty) return;
      diagDirty = false;
      await orca.storage.set(STORAGE.diagLogs, diagBuffer.list()).catch(() => {
      });
    };
    const logDiag = (entry) => {
      diagBuffer.record({ source: entry.source ?? "worker", ...entry });
      diagDirty = true;
      if (diagFlushTimer !== null) clearTimeout(diagFlushTimer);
      diagFlushTimer = setTimeout(() => {
        diagFlushTimer = null;
        void flushDiagToStorage();
      }, DIAG_FLUSH_MS);
      unrefTimer(diagFlushTimer);
    };
    const resolveLocalInstalledAgentsAsync = async (force = false) => {
      if (!force && localAgentsCache && isFresh(localAgentsCache.atMs, MODEL_TTL_MS)) return localAgentsCache.agents;
      if (!force && !deps.listInstalledAgents) {
        const mc = modelCacheByHost.get("local");
        if (mc && mc.ttlMs > 0 && isFresh(mc.atMs, mc.ttlMs) && mc.models.length > 0 && !mc.error && !mc.warnings?.length) {
          const seen = /* @__PURE__ */ new Set(), derived = [];
          for (const m of mc.models) {
            const id = m.agent.trim().toLowerCase();
            if (id && !seen.has(id)) {
              seen.add(id);
              derived.push({ id, name: LOCAL_AGENT_NAMES[id] ?? m.agent });
            }
          }
          if (derived.length > 0) return (localAgentsCache = { atMs: nowFn(), agents: derived }).agents;
        }
      }
      const agents = await listInstalledAgentsFn().catch(() => []);
      return (localAgentsCache = { atMs: nowFn(), agents }).agents;
    };
    activeWorkerCleanups.add(async () => {
      if (agentStatusTimer !== null) {
        clearTimeout(agentStatusTimer);
        agentStatusTimer = null;
      }
      if (wsIndexRefreshTimer !== null) {
        clearTimeout(wsIndexRefreshTimer);
        wsIndexRefreshTimer = null;
      }
      await flushDiagToStorage();
    });
    const describeHostConnection = (hostId) => {
      const p = parseHostKey(hostId);
      return p.kind === "paired" ? `\u914D\u5BF9\u73AF\u5883 ${p.envName}` : "\u672C\u673A CLI";
    };
    const buildHostDiagReport = (targetHost) => {
      const snap = lastSnapshotByHost.get(targetHost) ?? null;
      const entries = diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
      return {
        entries,
        reportText: formatDiagnosticReport({
          generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
          pluginVersion: PLUGIN_VERSION,
          platform: process.platform,
          nodeVersion: process.version,
          activeHostId: targetHost,
          cliVersion: snap?.cliVersion ?? null,
          localCliPath: snap?.localCliPath ?? (targetHost === "local" ? resolveLocalCliPath() : null),
          connection: snap?.connection ?? describeHostConnection(targetHost),
          hostsSummary: (snap?.hosts ?? []).map((h) => `${h.label}(${h.stale ? "stale" : "ok"})`).join(", "),
          entries
        })
      };
    };
    const buildConnectionStats = (hostId, hosts, snap) => {
      const hostEntry = hosts.find((h) => h.hostId === hostId);
      const platform = hostEntry?.platform ?? hostPlatformById.get(hostId) ?? (hostId === "local" ? process.platform : null);
      if (hostEntry?.platform) hostPlatformById.set(hostId, hostEntry.platform);
      if (hostId === "local") {
        const okMs = snap ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : nowFn();
        return { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: Number.isFinite(okMs) ? okMs : null, lastError: snap?.hostError ?? null, spawnsPerCall: null, platform };
      }
      const stats = timingTracker.snapshot(hostId, { platform, transport: "orca_subprocess" });
      const snapHealthy = Boolean(snap && !snap.dataStale && !snap.hostError);
      const fallbackOk = stats.lastOkAt === null && snapHealthy ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : Number.NaN;
      return { ...stats, lastOkAt: stats.lastOkAt ?? (Number.isFinite(fallbackOk) ? fallbackOk : null), lastError: snapHealthy ? null : stats.lastError ?? snap?.hostError ?? null };
    };
    const recordRepoOverride = (hostId, repoRoot, pol) => {
      const hasOv = repoRoot ? policyHasRepoOverride(pol) : void 0;
      if (repoRoot && hasOv !== void 0) (repoOverrideByHost.get(hostId) ?? repoOverrideByHost.set(hostId, /* @__PURE__ */ new Map()).get(hostId)).set(repoRoot, hasOv);
    };
    const isCliOutdated = (cliVersion, cliMissing) => Boolean(!cliMissing && cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
    const decorateSnapshot = (snap, persist = true) => {
      recordRepoOverride(snap.hostId, snap.repoRoot, snap.policy);
      const ovMap = repoOverrideByHost.get(snap.hostId), cm = modelCacheByHost.get(snap.hostId);
      const decorated = {
        ...snap,
        pluginVersion: PLUGIN_VERSION,
        repos: ovMap ? snap.repos.map((r) => r.hasOverride === void 0 && ovMap.has(r.path) ? { ...r, hasOverride: ovMap.get(r.path) } : r) : snap.repos,
        cliUpdateAvailable: isCliOutdated(snap.cliVersion, snap.cliMissing),
        localCliPath: snap.localCliPath ?? (snap.hostId === "local" ? resolveLocalCliPath() : null),
        connection: snap.connection ?? describeHostConnection(snap.hostId),
        connectionStats: buildConnectionStats(snap.hostId, snap.hosts, snap),
        modelCatalog: cm ? { count: cm.models.length, fetchedAt: cm.atMs, warningCount: cm.warnings?.length ?? (cm.error ? 1 : 0) } : { count: 0, fetchedAt: null, warningCount: 0 }
      };
      if (persist) {
        lastSnapshotByHost.set(decorated.hostId, decorated);
        const hostEntry = decorated.hosts.find((h) => h.hostId === decorated.hostId);
        if (!decorated.dataStale && !hostEntry?.stale && !decorated.cliMissing) {
          const okAt = nowFn();
          goodHostSnap.set(decorated.hostId, { snap: decorated, liveAt: okAt });
          if (decorated.repoRoot) goodRepoSnap.set(`${decorated.hostId}\0${decorated.repoRoot}`, { snap: decorated, liveAt: okAt });
          let scopedUpdated = false;
          if (decorated.globalPolicy && decorated.globalPolicy.source !== "error") {
            storeScopedPolicyCache(decorated.hostId, "global", null, decorated.globalPolicy, false);
            scopedUpdated = true;
          }
          if (decorated.repoRoot && decorated.policy && decorated.policy.source !== "error" && !configWriteLanes.get(`${decorated.hostId}\0global\0`)?.inFlight) {
            storeScopedPolicyCache(decorated.hostId, "repo", decorated.repoRoot, decorated.policy, false);
            scopedUpdated = true;
          }
          if (scopedUpdated) persistScopedPolicyCache();
          persistSnapshotCache();
        }
      }
      if (decorated.hostId === activeHostId) syncStatusBar(decorated);
      return decorated;
    };
    const effectiveRemoteOps = {
      ...deps.remoteOps,
      hostApi: deps.remoteOps?.hostApi ?? orca.host,
      resolveEnvId: deps.remoteOps?.resolveEnvId ?? ((e) => envIdByName.get(e.toLowerCase()) ?? null),
      resolveRuntimeId: deps.remoteOps?.resolveRuntimeId ?? ((e) => runtimeIdByName.get(e.toLowerCase()) ?? null),
      onDiag: (level, event, hostId, detail) => {
        deps.remoteOps?.onDiag?.(level, event, hostId, detail);
        logDiag({ level, event, hostId, detail });
      },
      onWorktrees: (envName, worktrees) => {
        deps.remoteOps?.onWorktrees?.(envName, worktrees);
        wtIdx.recordPairedWorktrees(toHostKey(`env:${envName}`), worktrees);
      },
      onExecDiag: (diag) => {
        deps.remoteOps?.onExecDiag?.(diag);
        const diagHostId = toHostKey(`env:${diag.envName}`);
        execDiagSeqByHost.set(diagHostId, (execDiagSeqByHost.get(diagHostId) ?? 0) + 1);
        timingTracker.record(diagHostId, { durationMs: diag.totalMs, spawns: diag.spawns, ok: diag.ok, atMs: nowFn(), transport: diag.transport, ...diag.error ? { error: diag.error } : {} });
        logDiag({
          level: diag.ok ? "info" : "warn",
          event: "remote.exec",
          hostId: diagHostId,
          durationMs: diag.totalMs,
          detail: `cmd=${diag.command} transport=${diag.transport} mode=${diag.mode} stageMs=${diag.stageMs} readPolls=${diag.readPolls} readMs=${diag.readMs} spawns=${diag.spawns} ok=${diag.ok}${diag.error ? ` err=${diag.error}` : ""}`
        });
      }
    };
    const discoverHostEntries = async (force = false, logErr = false) => {
      try {
        const { hosts } = await discoverHostsFn({ force });
        cachedHostEntries = hosts;
        if (hosts.length > 0) knownHostEntryByKey.clear();
        for (const h of hosts) {
          knownHostEntryByKey.set(h.hostId.toLowerCase(), h);
          if (h.kind !== "environment" || !h.envName) continue;
          const key = h.envName.toLowerCase();
          discoveredEnvNames.add(key);
          if (h.envId) envIdByName.set(key, h.envId);
          if (h.runtimeId) runtimeIdByName.set(key, h.runtimeId);
        }
        return hosts;
      } catch (err) {
        if (logErr) logDiag({ level: "warn", event: "hosts.discover", hostId: "local", detail: errText(err) });
        return [];
      }
    };
    const loadHostsWithEntries = async (force = false) => {
      const entries = await discoverHostEntries(force, true);
      return { hosts: buildHostOptions(entries, activeHostId), entries };
    };
    const ensurePairedHostIdentity = async (parsed) => {
      if (parsed.kind !== "paired") return;
      const key = parsed.envName.toLowerCase();
      if (!runtimeIdByName.has(key) && !discoveredEnvNames.has(key)) await loadHostsWithEntries(false);
    };
    const refreshWorkspaceIndex = async () => {
      try {
        const listed = await orca.host.call("workspace.list", {});
        if (!Array.isArray(listed?.workspaces)) return;
        wtIdx.workspaceLoaded = true;
        wtIdx.workspacePathById.clear();
        wtIdx.workspaceHostById.clear();
        wtIdx.localRepoIdSet.clear();
        const localNormPaths = [];
        for (const ws of listed.workspaces) {
          const host = ws?.hostId?.trim() || "local";
          if (ws?.id && ws.path) wtIdx.workspacePathById.set(ws.id, ws.path);
          if (ws?.id) wtIdx.workspaceHostById.set(ws.id, host);
          if (host !== "local") continue;
          const norm = normalizeWorktreePath2(ws?.path);
          if (norm) localNormPaths.push(norm);
          const projId = typeof ws?.projectId === "string" && ws.projectId.trim() ? ws.projectId.trim() : null;
          if (projId) wtIdx.localRepoIdSet.add(projId);
          const idRepo = extractRepoIdFromWorktreeId(ws?.id);
          if (idRepo) wtIdx.localRepoIdSet.add(idRepo);
        }
        wtIdx.replaceHostPaths("local", localNormPaths);
      } catch (err) {
        logDiag({ level: "warn", event: "workspace.list", hostId: "local", detail: errText(err) });
      }
    };
    const listWorktreesForEnv = async (envName, force = false) => {
      const list = deps.remoteOps?.listWorktrees ? await deps.remoteOps.listWorktrees(envName, { force }) : deps.remoteOps?.listRepos || deps.remoteOps?.runRemote ? [] : await listPairedEnvWorktreesAsync(envName, void 0, void 0, {
        hostApi: orca.host,
        envId: envIdByName.get(envName.toLowerCase()) ?? null,
        runtimeId: runtimeIdByName.get(envName.toLowerCase()) ?? null,
        ...effectiveRemoteOps.onWorktrees ? { onWorktrees: effectiveRemoteOps.onWorktrees } : {}
      }, { force });
      if (list.length > 0) wtIdx.recordPairedWorktrees(toHostKey(`env:${envName}`), list);
      return list;
    };
    const warmUnindexedPairedHosts = async (entries) => {
      await ensureCacheHydrated();
      for (const h of entries) {
        if (h.kind !== "environment" || !h.envName || wtIdx.indexedPairedHosts.has(h.hostId) || wtIdx.warmingPairedHosts.has(h.hostId)) continue;
        wtIdx.warmingPairedHosts.add(h.hostId);
        void listWorktreesForEnv(h.envName, false).catch(() => {
        }).finally(() => {
          wtIdx.warmingPairedHosts.delete(h.hostId);
        });
      }
    };
    const scheduleUnresolvedIndexRefresh = (unresolvedWsId, displayName) => {
      if (wtIdx.unresolvedRefreshInFlight.has(unresolvedWsId)) return;
      wtIdx.unresolvedRefreshInFlight.set(unresolvedWsId, (async () => {
        try {
          const entries = await discoverHostEntries(false);
          await Promise.all(entries.filter((h) => h.kind === "environment" && h.envName).map((h) => listWorktreesForEnv(h.envName, true).catch(() => [])));
          const cur = await orca.host.call("workspace.readContext", {}).catch(() => null);
          if (cur?.workspaceId?.trim() !== unresolvedWsId) return;
          const resolved = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true, preloadedHosts: entries });
          if (resolved.hostId && !resolved.unresolved && resolved.workspaceId === unresolvedWsId) {
            orca.panels.post("v1.workspaceHost.changed", { ...resolved, ...displayName && !resolved.displayName ? { displayName } : {} });
          }
        } catch {
        } finally {
          wtIdx.unresolvedRefreshInFlight.delete(unresolvedWsId);
        }
      })());
    };
    const resolveActiveWorkspaceHost = async (opts = {}) => {
      try {
        const ctx = await orca.host.call("workspace.readContext", {});
        const wsId = ctx?.workspaceId?.trim() || null;
        lastFocusedWorkspaceId = wsId;
        const displayName = typeof ctx?.displayName === "string" && ctx.displayName.trim() ? ctx.displayName.trim() : null;
        const branch = typeof ctx?.branch === "string" && ctx.branch.trim() ? ctx.branch.trim() : null;
        if (!wsId) return { hostId: activeHostId, workspaceId: null, repoRoot: null, ...branch ? { branch } : {} };
        const parsedRepoId = extractRepoIdFromWorktreeId(wsId), parsedRawPath = extractPathFromWorktreeId(wsId), normRawPath = normalizeWorktreePath2(parsedRawPath);
        if (!wtIdx.workspaceHostById.has(wsId)) {
          if (!cacheHydrated) await ensureCacheHydrated();
          const knownInPaired = wtIdx.byWorktreeId.has(wsId) || Boolean(parsedRepoId && wtIdx.byRepoId.has(parsedRepoId));
          if (!opts.skipWorkspaceListRefresh && (!wtIdx.workspaceLoaded || !wtIdx.workspaceHostById.has(wsId) && !knownInPaired)) await refreshWorkspaceIndex();
        }
        const makeRes = (hostId, repoRoot, worktreePath, unresolved) => {
          if (hostId && repoRoot) activeWorkspaceByHost.set(hostId, repoRoot);
          return { hostId, workspaceId: wsId, repoRoot, ...worktreePath ? { worktreePath } : {}, ...displayName ? { displayName } : {}, ...branch ? { branch } : {}, ...unresolved ? { unresolved: true } : {} };
        };
        let hostEntriesCache = opts.preloadedHosts;
        const rawWsHost = wtIdx.workspaceHostById.get(wsId);
        if (rawWsHost) {
          const wsPath = wtIdx.workspacePathById.get(wsId) ?? parsedRawPath;
          if (rawWsHost === "local") return makeRes("local", wsPath, canonicalLocalPath(wsPath));
          const resolvedHost = canonicalizeWorkspaceHost(rawWsHost, hostEntriesCache ??= await discoverHostEntries(false));
          if (resolvedHost) return makeRes(resolvedHost, wsPath, wsPath);
          if (rawWsHost.startsWith("ssh:")) return makeRes(null, wsPath, wsPath, true);
        }
        if (parsedRepoId && wtIdx.localRepoIdSet.has(parsedRepoId)) return makeRes("local", parsedRawPath, canonicalLocalPath(parsedRawPath));
        const indexedById = wtIdx.byWorktreeId.get(wsId);
        if (indexedById) {
          const wtPath = parsedRawPath ?? wtIdx.pathByWorktreeId.get(wsId) ?? null;
          return makeRes(indexedById, wtPath, wtPath);
        }
        const indexedByRepo = parsedRepoId ? wtIdx.byRepoId.get(parsedRepoId) : void 0;
        if (indexedByRepo) return makeRes(indexedByRepo, parsedRawPath, parsedRawPath);
        const explicitHost = (wsId.includes("|") ? wsId.slice(0, wsId.indexOf("|")).trim() : null) || parsedRepoId;
        if (explicitHost) {
          const resolvedHost = canonicalizeWorkspaceHost(explicitHost, hostEntriesCache ??= await discoverHostEntries(false));
          if (resolvedHost && resolvedHost !== "local") return makeRes(resolvedHost, parsedRawPath, parsedRawPath);
        }
        const uniqueOwner = normRawPath ? wtIdx.byPath.get(normRawPath) : void 0;
        if (uniqueOwner) return makeRes(uniqueOwner, parsedRawPath, parsedRawPath);
        if (parsedRawPath && existsSyncFn(parsedRawPath)) {
          const owners = normRawPath ? wtIdx.pathOwnersByNorm.get(normRawPath) : void 0;
          if (!owners || owners.size === 0 || owners.has("local")) return makeRes("local", parsedRawPath, canonicalLocalPath(parsedRawPath) ?? parsedRawPath);
        }
        if (!opts.skipUnresolvedRefresh) scheduleUnresolvedIndexRefresh(wsId, displayName);
        return makeRes(null, parsedRawPath, parsedRawPath, true);
      } catch {
        return { hostId: activeHostId, workspaceId: null, repoRoot: null };
      }
    };
    const knownCliVersionFor = (hostId) => lastSnapshotByHost.get(hostId)?.cliVersion ?? goodHostSnap.get(hostId)?.snap.cliVersion ?? null;
    const dedupeInFlight = async (map, key, force, run) => {
      const existing = !force ? map.get(key) : void 0;
      if (existing) return existing;
      const task = run();
      map.set(key, task);
      try {
        return await task;
      } finally {
        if (map.get(key) === task) map.delete(key);
      }
    };
    const matchCachedRepoSnap = (targetHost, base, repo) => repo && base.repoRoot !== repo ? goodRepoSnap.get(`${targetHost}\0${repo}`)?.snap : base;
    const applyCachedRepoOverlay = (targetHost, base, requestedRepo, opts = {}) => {
      if (!requestedRepo || base.repoRoot === requestedRepo) return { exact: true, snapshot: base };
      const scopedEntry = lastScopedPolicyByHostRepo.get(`${targetHost}\0${requestedRepo}`);
      if (scopedEntry && scopedEntry.policy.source !== "error" && (opts.maxPolicyAgeMs === void 0 || isFresh(scopedEntry.fetchedAtMs, opts.maxPolicyAgeMs))) {
        return { exact: true, snapshot: { ...base, repoRoot: requestedRepo, policy: scopedEntry.policy, overlay: true } };
      }
      return { exact: false, snapshot: { ...base, repoRoot: requestedRepo, policy: emptyPolicySummary("default", ""), overlay: true, policyPlaceholder: true } };
    };
    const loadScopedPolicyForHost = async (parsed, scope, repoRoot) => {
      if (parsed.kind === "local") return { ok: true, policy: loadLocalScopedPolicy(scope, repoRoot) };
      await ensurePairedHostIdentity(parsed);
      return loadRemoteScopedPolicy(parsed.envName, scope, repoRoot, effectiveRemoteOps);
    };
    const resolveOverlayPolicyForRepo = async (targetHost, parsed, hostSnap, effectiveRepo) => {
      const res = await loadScopedPolicyForHost(parsed, "repo", effectiveRepo).catch(() => null);
      if (!res?.ok || !res.policy || res.policy.source === "error") return null;
      storeScopedPolicyCache(targetHost, "repo", effectiveRepo, res.policy);
      return { ...hostSnap, repoRoot: effectiveRepo, policy: res.policy, overlay: true };
    };
    const retainLastGoodOnFailure = (targetHost, requestedRepo, rawSnap, errMsg3) => {
      const prevGood = goodHostSnap.get(targetHost)?.snap;
      if (!prevGood || rawSnap.cliMissing) return rawSnap;
      const repoMatch = matchCachedRepoSnap(targetHost, prevGood, requestedRepo);
      const resolvedCliVersion = rawSnap.cliVersion ?? prevGood.cliVersion;
      return {
        ...prevGood,
        pluginVersion: PLUGIN_VERSION,
        repoRoot: requestedRepo ?? prevGood.repoRoot,
        policy: repoMatch ? repoMatch.policy : rawSnap.policy,
        hosts: rawSnap.hosts,
        cliVersion: resolvedCliVersion,
        cliMissing: rawSnap.cliMissing,
        cliUpdateAvailable: isCliOutdated(resolvedCliVersion, rawSnap.cliMissing),
        hostError: errMsg3,
        dataStale: true,
        lastSuccessAt: prevGood.lastSuccessAt ?? prevGood.refreshedAt
      };
    };
    const fetchSnapshotForHost = async (targetHost, parsed, req, fetchSeq) => {
      const { hosts, entries: hostEntries } = await loadHostsWithEntries(false);
      const startedAt = nowFn();
      const wsHost = await resolveActiveWorkspaceHost({ preloadedHosts: hostEntries });
      const isLatest = () => hostFetchSeq.get(targetHost) === fetchSeq;
      const liveWsRepo = wsHost.hostId === targetHost ? wsHost.repoRoot : null;
      if (liveWsRepo) activeWorkspaceByHost.set(targetHost, liveWsRepo);
      else if (parsed.kind === "paired" && !activeWorkspaceByHost.has(targetHost) && req.repoRoot) activeWorkspaceByHost.set(targetHost, req.repoRoot);
      const activeWorkspaceRepo = liveWsRepo ?? activeWorkspaceByHost.get(targetHost) ?? req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const repoRoot = req.repoRoot ?? activeWorkspaceRepo ?? selectedRepoByHost.get(targetHost) ?? null;
      if (parsed.kind === "local") {
        const rawLocal = await buildV1PanelSnapshot(orca, { repoRoot, activeWorkspaceRepo, hosts, ...localDbOpts });
        const snap2 = decorateSnapshot({
          ...rawLocal,
          policy: loadLocalScopedPolicy(rawLocal.repoRoot ? "repo" : "global", rawLocal.repoRoot),
          globalPolicy: loadLocalScopedPolicy("global", null)
        }, isLatest());
        logDiag({ level: snap2.policy.error ? "warn" : "info", event: "v1.snapshot", hostId: targetHost, durationMs: nowFn() - startedAt, detail: `pipelines=${snap2.pipelines.length} repo=${snap2.repoRoot ?? "none"}${snap2.policy.error ? ` policyErr=${snap2.policy.error}` : ""}` });
        return snap2;
      }
      const rawSnap = await buildPairedEnvSnapshot(parsed.envName, {
        hostId: targetHost,
        hosts,
        repoRoot,
        activeWorkspaceRepo,
        knownCliVersion: knownCliVersionFor(targetHost),
        ops: effectiveRemoteOps
      });
      const latestNow = isLatest(), hostEntry = rawSnap.hosts.find((h) => h.hostId === targetHost);
      const failed = Boolean(rawSnap.dataStale || hostEntry?.stale && rawSnap.hostError);
      let snap;
      if (failed) {
        const msg = rawSnap.hostError ?? `\u65E0\u6CD5\u8FDE\u63A5\u4E3B\u673A ${parsed.envName}`;
        if (latestNow) {
          const fails = (hostBackoff.get(targetHost)?.consecutiveFailures ?? 0) + 1;
          hostBackoff.set(targetHost, { consecutiveFailures: fails, nextRetryAtMs: nowFn() + Math.min(MAX_FAIL_BACKOFF_MS, FAIL_COOLDOWN_MS * 2 ** (fails - 1)), lastError: msg, reachableOutdatedCli: Boolean(rawSnap.cliUpdateAvailable && hostEntry?.reachable && !hostEntry.stale) });
        }
        snap = decorateSnapshot(retainLastGoodOnFailure(targetHost, repoRoot, rawSnap, msg), latestNow);
      } else {
        if (latestNow) hostBackoff.delete(targetHost);
        snap = decorateSnapshot(rawSnap, latestNow);
      }
      logDiag({ level: snap.hostError || snap.cliMissing ? "warn" : "info", event: "v1.snapshot", hostId: targetHost, durationMs: nowFn() - startedAt, detail: snap.hostError ?? `pipelines=${snap.pipelines.length} cli=${snap.cliVersion ?? "missing"}` });
      return snap;
    };
    const buildSnapshotForHost = async (req) => {
      const targetHost = setActiveHost(req.hostId, req.repoRoot);
      if (!cacheHydrated) await ensureCacheHydrated();
      const parsed = parseHostKey(targetHost), effectiveRepo = req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const dedupeKey = `${targetHost}\0${effectiveRepo ?? ""}`;
      const isUsable = (e, maxAgeMs) => Boolean(e && !e.snap.dataStale && !e.snap.cliMissing && !e.snap.hostError && isFresh(e.liveAt, maxAgeMs));
      if (!req.force && typeof req.maxAgeMs === "number" && req.maxAgeMs > 0) {
        const exact = effectiveRepo ? goodRepoSnap.get(dedupeKey) : goodHostSnap.get(targetHost);
        if (isUsable(exact, req.maxAgeMs)) return exact.snap;
        if (effectiveRepo) {
          const hostCached = goodHostSnap.get(targetHost);
          if (isUsable(hostCached, req.maxAgeMs)) {
            const overlaid = applyCachedRepoOverlay(targetHost, hostCached.snap, effectiveRepo, { maxPolicyAgeMs: req.maxAgeMs });
            if (overlaid.exact) return overlaid.snapshot;
            const resolved = await resolveOverlayPolicyForRepo(targetHost, parsed, hostCached.snap, effectiveRepo);
            if (resolved) return resolved;
          }
        }
      }
      if (parsed.kind === "paired" && !req.force) {
        const bo = hostBackoff.get(targetHost), prevGood = goodHostSnap.get(targetHost)?.snap, latestSnap = lastSnapshotByHost.get(targetHost);
        const cached = prevGood ?? latestSnap;
        if (bo && nowFn() < bo.nextRetryAtMs && cached) {
          const repoMatch = matchCachedRepoSnap(targetHost, cached, effectiveRepo);
          const liveOutdated = Boolean(bo.reachableOutdatedCli && latestSnap?.cliUpdateAvailable);
          const resolvedCliVersion = liveOutdated && latestSnap?.cliVersion ? latestSnap.cliVersion : cached.cliVersion;
          return decorateSnapshot({
            ...cached,
            pluginVersion: PLUGIN_VERSION,
            repoRoot: effectiveRepo ?? cached.repoRoot,
            policy: repoMatch ? repoMatch.policy : emptyPolicySummary("error", "", bo.lastError),
            cliVersion: resolvedCliVersion,
            cliUpdateAvailable: isCliOutdated(resolvedCliVersion, cached.cliMissing),
            hosts: cached.hosts.map((h) => h.hostId === targetHost ? { ...h, reachable: liveOutdated, stale: !liveOutdated, errorMessage: bo.lastError } : h),
            hostError: bo.lastError,
            dataStale: true,
            lastSuccessAt: prevGood ? prevGood.lastSuccessAt ?? prevGood.refreshedAt : cached.lastSuccessAt ?? null
          }, false);
        }
      }
      const runFetch = (key, force) => dedupeInFlight(inFlightSnapshot, key, force, () => {
        const fetchSeq = (hostFetchSeq.get(targetHost) ?? 0) + 1;
        hostFetchSeq.set(targetHost, fetchSeq);
        return fetchSnapshotForHost(targetHost, parsed, req, fetchSeq);
      });
      if (parsed.kind === "paired") {
        if (req.force) invalidatePairedEnvRepos(parsed.envName);
        else {
          const existingHostTask = inFlightSnapshot.get(targetHost);
          if (existingHostTask) {
            const baseSnap = await existingHostTask;
            const overlaid = applyCachedRepoOverlay(targetHost, baseSnap, effectiveRepo);
            if (overlaid.exact || !effectiveRepo) return overlaid.snapshot;
            return await resolveOverlayPolicyForRepo(targetHost, parsed, baseSnap, effectiveRepo) ?? runFetch(dedupeKey, false);
          }
        }
        return runFetch(targetHost, Boolean(req.force));
      }
      return runFetch(dedupeKey, Boolean(req.force));
    };
    const refreshAndPost = async (hostId, repoRoot) => {
      const snapshot = await buildSnapshotForHost({ hostId, ...repoRoot !== void 0 ? { repoRoot } : {}, force: true });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return snapshot;
    };
    const pushSnapshotUpdate = async () => {
      if (activeHostId !== "local") return;
      try {
        const snap = await buildSnapshotForHost({ hostId: "local" });
        if (activeHostId === "local") orca.panels.post("v1.snapshot.updated", snap);
      } catch {
      }
    };
    void refreshWorkspaceIndex();
    void ensureCacheHydrated().then(async () => warmUnindexedPairedHosts(await discoverHostEntries(false)));
    if (repairLocalCliShimFn) {
      void Promise.resolve().then(() => {
        const res = repairLocalCliShimFn();
        if (res.repaired) logDiag({ level: "info", event: "localCli.repair", hostId: "local", detail: `repaired stale managed shim at ${res.installedPath ?? "default"}` });
        else if (res.reason === "error" && res.error) logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: res.error });
      }).catch((err) => logDiag({ level: "warn", event: "localCli.repair", hostId: "local", detail: errText(err) }));
    }
    const activeHostReady = orca.storage.get(STORAGE.activeHost).then((saved) => {
      if (!activeHostExplicitlySet && typeof saved === "string" && saved.trim()) activeHostId = toHostKey(saved);
    }).catch(() => {
    });
    if (orca.host.has?.("statusBar.update")) {
      void Promise.all([activeHostReady, ensureCacheHydrated()]).then(async () => {
        syncStatusBar(lastSnapshotByHost.get(activeHostId) ?? goodHostSnap.get(activeHostId)?.snap ?? null);
        if (activeHostId === "local") await buildSnapshotForHost({}).catch(() => {
        });
      });
    }
    orca.hooks.on("agent.tool.before", (event) => {
      const res = evaluateToolBeforeHook(event, {
        ...localDbOpts,
        resolveWorkspacePath: (wsId) => wtIdx.workspacePathById.get(wsId),
        onNotify: (title, body) => {
          void orca.host.call("notifications.show", { title, body }).catch(() => {
          });
        }
      });
      if (res?.deny) logDiag({ level: "warn", event: "agent.tool.before", hostId: "local", detail: `denied ${event.tool ?? event.toolName ?? "tool"}: ${res.deny}` });
      return res;
    });
    const on = orca.panels.handle.bind(orca.panels);
    on("v1.workspaceHost", () => resolveActiveWorkspaceHost());
    on(
      "v1.activeHost.set",
      async (req) => ({ ok: true, hostId: setActiveHost(req?.hostId, req?.repoRoot) })
    );
    on(
      "v1.snapshot",
      async (req) => {
        if (!req?.cachedOnly) return buildSnapshotForHost(req ?? {});
        await ensureCacheHydrated();
        const targetHost = resolveTargetHost(req.hostId);
        if (req.repoRoot) {
          const exact = goodRepoSnap.get(`${targetHost}\0${req.repoRoot}`)?.snap;
          if (exact) return exact;
          const base = goodHostSnap.get(targetHost)?.snap ?? lastSnapshotByHost.get(targetHost);
          return base ? applyCachedRepoOverlay(targetHost, base, req.repoRoot).snapshot : null;
        }
        return goodHostSnap.get(targetHost)?.snap ?? lastSnapshotByHost.get(targetHost) ?? null;
      }
    );
    on("v1.ping", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost), prevSnap = lastSnapshotByHost.get(targetHost);
      if (parsed.kind === "local") {
        return { ok: true, durationMs: 0, cliVersion: prevSnap?.cliVersion ?? null, connectionStats: buildConnectionStats("local", prevSnap?.hosts ?? []) };
      }
      await ensurePairedHostIdentity(parsed);
      const startedAt = nowFn(), beforeSeq = execDiagSeqByHost.get(targetHost) ?? 0;
      const res = await defaultRunRemote(effectiveRemoteOps)(parsed.envName, ["version"]).catch((err) => ({ ok: false, output: null, error: errText(err) }));
      const durationMs = Math.max(0, Math.round(nowFn() - startedAt));
      const rawVer = res.ok && res.output?.data ? res.output.data["version"] : null;
      const cliVersion = typeof rawVer === "string" ? normalizeVersion(rawVer) : null;
      if ((execDiagSeqByHost.get(targetHost) ?? 0) === beforeSeq) {
        timingTracker.record(targetHost, { durationMs, spawns: null, ok: res.ok, atMs: nowFn(), ...res.error ? { error: res.error } : {} });
      }
      logDiag({ level: res.ok ? "info" : "warn", event: "v1.ping", hostId: targetHost, durationMs, detail: res.ok ? `version=${cliVersion ?? "ok"}` : res.error ?? "ping failed" });
      if (res.ok) hostBackoff.delete(targetHost);
      const latestSnap = lastSnapshotByHost.get(targetHost), connectionStats = buildConnectionStats(targetHost, latestSnap?.hosts ?? prevSnap?.hosts ?? []);
      if (latestSnap) lastSnapshotByHost.set(targetHost, { ...latestSnap, connectionStats });
      const lastGood = goodHostSnap.get(targetHost);
      if (lastGood) goodHostSnap.set(targetHost, { ...lastGood, snap: { ...lastGood.snap, connectionStats } });
      return { ok: res.ok, durationMs, cliVersion, ...res.error ? { error: res.error } : {}, connectionStats };
    });
    on("v1.models.list", async (req) => {
      await ensureCacheHydrated();
      const targetHost = resolveTargetHost(req?.hostId), force = Boolean(req?.force), cached = modelCacheByHost.get(targetHost);
      if (req?.cachedOnly) return cached ? formatModelsRes(targetHost, cached, true) : { ok: true, hostId: targetHost, models: [], cached: false };
      if (!force && cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs) return formatModelsRes(targetHost, cached, true);
      return dedupeInFlight(inFlightModels, targetHost, force, async () => {
        const parsed = parseHostKey(targetHost);
        await ensurePairedHostIdentity(parsed);
        const startedAt = nowFn(), res = await listModelsFn(parsed.kind === "paired" ? parsed.envName : null);
        storeModelCache(targetHost, res);
        logDiag({ level: res.warnings?.length ? "warn" : "info", event: "v1.models.list", hostId: targetHost, durationMs: nowFn() - startedAt, detail: `models=${res.models.length}${res.error ? ` warnings=${res.error}` : ""}` });
        return formatModelsRes(targetHost, res);
      });
    });
    const resolveCurrentRepoRoot = async () => {
      const ws = await resolveActiveWorkspaceHost({ skipUnresolvedRefresh: true });
      return ws.hostId === "local" ? ws.repoRoot : null;
    };
    const resolveConfigContext = async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      await ensurePairedHostIdentity(parsed);
      const scope = req?.scope === "global" ? "global" : "repo";
      const repoRoot = scope === "global" ? null : req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
      return { targetHost, parsed, scope, repoRoot };
    };
    const configLaneKey = (h, s, rr) => `${h}\0${s}\0${s === "repo" ? rr ?? "" : ""}`;
    const getConfigWriteLane = (key) => configWriteLanes.get(key) ?? (configWriteLanes.set(key, { inFlight: false, latestKnownHash: null, pendingSaves: [] }), configWriteLanes.get(key));
    const waitConfigLaneIdle = async (key) => {
      while (configWriteLanes.get(key)?.inFlight && configWriteLanes.get(key)?.idlePromise) await configWriteLanes.get(key).idlePromise;
    };
    const invalidateHostRepoPolicyCaches = (hostId, exceptRepoRoot) => {
      const prefix = `${hostId}\0`, keepKey = exceptRepoRoot ? `${prefix}${exceptRepoRoot}` : null, globalKey = `${prefix}${GLOBAL_SCOPE_KEY}`;
      for (const k of [...goodRepoSnap.keys()]) if (k.startsWith(prefix) && k !== keepKey) goodRepoSnap.delete(k);
      let deleted = false;
      for (const k of [...lastScopedPolicyByHostRepo.keys()]) if (k.startsWith(prefix) && k !== globalKey && k !== keepKey) {
        lastScopedPolicyByHostRepo.delete(k);
        deleted = true;
      }
      if (deleted) persistScopedPolicyCache();
    };
    const commitGlobalMutationSnap = (targetHost, baseSnap, nextRepoPolicy, nextGlobalPolicy, repoRootToCache, nowIso) => {
      const nextSnap = decorateSnapshot({ ...baseSnap, policy: nextRepoPolicy, globalPolicy: nextGlobalPolicy, ...freshMeta(nowIso) }, true);
      invalidateHostRepoPolicyCaches(targetHost, baseSnap.repoRoot);
      storeScopedPolicyCache(targetHost, "global", null, nextGlobalPolicy, false);
      if (repoRootToCache) storeScopedPolicyCache(targetHost, "repo", repoRootToCache, nextRepoPolicy, false);
      persistScopedPolicyCache();
      return nextSnap;
    };
    const commitRepoMutationSnap = (targetHost, baseSnap, targetRepoRoot, nextRepoPolicy, isPromote, invalidateKeepRepo, nowIso) => {
      recordRepoOverride(targetHost, targetRepoRoot, nextRepoPolicy);
      if (targetRepoRoot) storeScopedPolicyCache(targetHost, "repo", targetRepoRoot, nextRepoPolicy, false);
      if (isPromote) {
        lastScopedPolicyByHostRepo.delete(`${targetHost}\0${GLOBAL_SCOPE_KEY}`);
        invalidateHostRepoPolicyCaches(targetHost, invalidateKeepRepo);
      }
      persistScopedPolicyCache();
      const { globalPolicy: prevGlobalPol, ...baseWithoutGlobal } = baseSnap;
      const promoteCrossRepo = Boolean(isPromote && targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot);
      const nextSnap = decorateSnapshot({
        ...baseWithoutGlobal,
        ...promoteCrossRepo ? { repoRoot: targetRepoRoot, policy: nextRepoPolicy } : targetRepoRoot && baseSnap.repoRoot === targetRepoRoot ? { policy: nextRepoPolicy } : {},
        ...!isPromote && prevGlobalPol ? { globalPolicy: prevGlobalPol } : {},
        ...freshMeta(nowIso)
      }, true);
      if (targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot && !promoteCrossRepo) {
        goodRepoSnap.set(`${targetHost}\0${targetRepoRoot}`, { snap: { ...nextSnap, repoRoot: targetRepoRoot, policy: nextRepoPolicy }, liveAt: nowFn() });
      }
      return nextSnap;
    };
    const buildInPlaceUpdatedPolicy = (ctx, res, mutation, baseSnap) => {
      if (!res.policy) return null;
      const nowIso = new Date(nowFn()).toISOString();
      if (ctx.scope === "global") {
        const prevGlobal = baseSnap.globalPolicy ?? baseSnap.policy;
        const nextHash = res.hash !== void 0 ? nonEmptyStr2(res.hash) : nonEmptyStr2(prevGlobal?.hashes?.global);
        const nextPath = res.path ?? prevGlobal?.layers?.global ?? prevGlobal?.path ?? "~/.config/owlgate/policy.yaml";
        const fieldSources2 = { ...prevGlobal?.fieldSources ?? {} };
        if (mutation.kind === "save") for (const k of patchedPolicyKeys(mutation.patch)) fieldSources2[k] = "global";
        else if (mutation.kind === "unset") for (const k of mutation.keys) fieldSources2[k] = "default";
        const parsedGlobal = parsePolicyObject(res.policy, nextHash ? "global" : "default", nextPath, {
          layers: { global: nextHash ? nextPath : null, repo: null },
          ...Object.keys(fieldSources2).length ? { fieldSources: fieldSources2 } : {},
          hashes: { global: nextHash, repo: null }
        });
        if (!parsedGlobal) return null;
        const nextRepoPolicy = baseSnap.policy.source === "repo" ? mergeGlobalIntoRepoPolicy(baseSnap.policy, parsedGlobal) : parsedGlobal;
        if (!nextRepoPolicy) return null;
        return { policy: parsedGlobal, snapshot: commitGlobalMutationSnap(ctx.targetHost, baseSnap, nextRepoPolicy, parsedGlobal, baseSnap.repoRoot, nowIso) };
      }
      const repoKey = ctx.repoRoot ? `${ctx.targetHost}\0${ctx.repoRoot}` : null;
      const prevRepoSnap = ctx.repoRoot && baseSnap.repoRoot === ctx.repoRoot ? baseSnap : repoKey ? goodRepoSnap.get(repoKey)?.snap : void 0;
      const prevPol = prevRepoSnap?.policy ?? (repoKey ? lastScopedPolicyByHostRepo.get(repoKey)?.policy : void 0) ?? (!ctx.repoRoot ? baseSnap.policy : void 0);
      if (!prevPol) return null;
      const nextGlobalHash = res.globalHash !== void 0 ? nonEmptyStr2(res.globalHash) : nonEmptyStr2(prevPol.hashes?.global ?? baseSnap.globalPolicy?.hashes?.global);
      const nextRepoHash = res.repoHash !== void 0 ? nonEmptyStr2(res.repoHash) : res.hash !== void 0 ? nonEmptyStr2(res.hash) : nonEmptyStr2(prevPol.hashes?.repo);
      const nextGlobalPath = res.globalPath ?? prevPol.layers?.global ?? baseSnap.globalPolicy?.layers?.global ?? null;
      const nextRepoPath = res.repoPath ?? res.path ?? prevPol.layers?.repo ?? (ctx.repoRoot ? `${ctx.repoRoot}/.owlgate/policy.yaml` : prevPol.path ?? ".owlgate/policy.yaml");
      const fieldSources = { ...prevPol.fieldSources ?? {} };
      if (mutation.kind === "save") for (const k of patchedPolicyKeys(mutation.patch)) fieldSources[k] = "repo";
      else if (mutation.kind === "unset") for (const k of mutation.keys) fieldSources[k] = baseSnap.globalPolicy?.fieldSources?.[k] ?? (nextGlobalPath ? "global" : "default");
      else if (mutation.kind === "promote") for (const k of mutation.keys) fieldSources[k] = "global";
      const source = nextRepoHash ? "repo" : nextGlobalPath ? "global" : "default";
      const parsedRepo = parsePolicyObject(res.policy, source, source === "repo" ? nextRepoPath : nextGlobalPath ?? nextRepoPath, {
        layers: { global: nextGlobalPath, repo: nextRepoHash ? nextRepoPath : null },
        ...Object.keys(fieldSources).length ? { fieldSources } : {},
        hashes: { global: nextGlobalHash, repo: nextRepoHash }
      });
      if (!parsedRepo) return null;
      return { policy: parsedRepo, snapshot: commitRepoMutationSnap(ctx.targetHost, baseSnap, ctx.repoRoot, parsedRepo, mutation.kind === "promote", ctx.repoRoot, nowIso) };
    };
    const conflictResult = (res, snapshot, policy) => ({
      ok: false,
      conflict: true,
      ...res.conflictKind ? { conflictKind: res.conflictKind } : {},
      error: res.error ?? "\u6587\u4EF6\u5DF2\u88AB\u5176\u4ED6\u5730\u65B9\u4FEE\u6539\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6",
      ...policy ? { policy } : {},
      snapshot
    });
    const finishConfigMutation = async (ctx, res, okMsg, failMsg, mutation) => {
      if (!res.ok && !res.conflict) return { ok: false, error: res.error ?? failMsg };
      const emitOk = (policy, snapshot2) => {
        orca.panels.post("v1.snapshot.updated", snapshot2);
        return { ok: true, message: okMsg, policy, snapshot: snapshot2 };
      };
      const cachedBase = lastSnapshotByHost.get(ctx.targetHost) ?? goodHostSnap.get(ctx.targetHost)?.snap;
      const hasLiveBase = Boolean(cachedBase && !cachedBase.cliMissing);
      if (ctx.parsed.kind === "paired" && res.ok && mutation && hasLiveBase) {
        const baseSnap = cachedBase, inPlace = buildInPlaceUpdatedPolicy(ctx, res, mutation, baseSnap);
        if (inPlace) return emitOk(inPlace.policy, inPlace.snapshot);
        const reloadTargetRepo = res.policy ? ctx.scope === "repo" ? ctx.repoRoot : baseSnap.repoRoot : null;
        if (reloadTargetRepo) {
          const reloadedRepo = await loadScopedPolicyForHost(ctx.parsed, "repo", reloadTargetRepo);
          if (reloadedRepo.ok && reloadedRepo.policy.source !== "error") {
            const nowIso = new Date(nowFn()).toISOString();
            if (ctx.scope === "repo") {
              return emitOk(reloadedRepo.policy, commitRepoMutationSnap(ctx.targetHost, baseSnap, reloadTargetRepo, reloadedRepo.policy, mutation.kind === "promote", ctx.repoRoot, nowIso));
            }
            const reloadedGlobal = await loadScopedPolicyForHost(ctx.parsed, "global", null);
            if (reloadedGlobal.ok && reloadedGlobal.policy.source !== "error") {
              return emitOk(reloadedGlobal.policy, commitGlobalMutationSnap(ctx.targetHost, baseSnap, reloadedRepo.policy, reloadedGlobal.policy, reloadTargetRepo, nowIso));
            }
          }
        }
      }
      if (ctx.parsed.kind === "paired" && res.conflict && res.conflictKind !== "target_path" && hasLiveBase) {
        const baseSnap = cachedBase, reloaded = await loadScopedPolicyForHost(ctx.parsed, ctx.scope, ctx.repoRoot);
        if (reloaded.ok && reloaded.policy.source !== "error") {
          const nextSnap = decorateSnapshot(
            ctx.scope === "global" ? { ...baseSnap, globalPolicy: reloaded.policy } : ctx.repoRoot && baseSnap.repoRoot === ctx.repoRoot ? { ...baseSnap, policy: reloaded.policy } : baseSnap,
            true
          );
          return conflictResult(res, nextSnap, reloaded.policy);
        }
      }
      const snapshot = await buildSnapshotForHost({ hostId: ctx.targetHost, force: true });
      const snapshotFresh = !snapshot.dataStale && !snapshot.cliMissing;
      let resolvedPolicy, effectiveSnapshot = snapshot;
      if (snapshotFresh && ctx.scope === "global" && snapshot.globalPolicy) resolvedPolicy = snapshot.globalPolicy;
      else if (snapshotFresh && ctx.scope === "repo" && ctx.repoRoot && snapshot.repoRoot === ctx.repoRoot) resolvedPolicy = snapshot.policy;
      else {
        const reloaded = await loadScopedPolicyForHost(ctx.parsed, ctx.scope, ctx.repoRoot);
        if (reloaded.ok && reloaded.policy.source !== "error") {
          resolvedPolicy = reloaded.policy;
          if (ctx.scope === "repo" && ctx.repoRoot) {
            recordRepoOverride(ctx.targetHost, ctx.repoRoot, reloaded.policy);
            const hasOv = policyHasRepoOverride(reloaded.policy);
            if (hasOv !== void 0) effectiveSnapshot = { ...effectiveSnapshot, repos: effectiveSnapshot.repos.map((r) => r.path === ctx.repoRoot ? { ...r, hasOverride: hasOv } : r) };
          }
          if (ctx.scope === "global") effectiveSnapshot = { ...effectiveSnapshot, globalPolicy: reloaded.policy };
          else if (!snapshotFresh && ctx.repoRoot && effectiveSnapshot.repoRoot === ctx.repoRoot) effectiveSnapshot = { ...effectiveSnapshot, policy: reloaded.policy };
        } else if (!snapshotFresh && snapshot.globalPolicy) {
          const { globalPolicy: _staleGlobal, ...rest } = snapshot;
          effectiveSnapshot = rest;
        }
      }
      if (!res.ok) return conflictResult(res, effectiveSnapshot, resolvedPolicy);
      if (ctx.scope === "global" || mutation?.kind === "promote") invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.scope === "repo" ? ctx.repoRoot : effectiveSnapshot.repoRoot);
      if (effectiveSnapshot.globalPolicy && effectiveSnapshot.globalPolicy.source !== "error") storeScopedPolicyCache(ctx.targetHost, "global", null, effectiveSnapshot.globalPolicy, false);
      if (resolvedPolicy && resolvedPolicy.source !== "error") storeScopedPolicyCache(ctx.targetHost, ctx.scope, ctx.repoRoot, resolvedPolicy, false);
      persistScopedPolicyCache();
      if (snapshotFresh || resolvedPolicy) orca.panels.post("v1.snapshot.updated", effectiveSnapshot);
      return { ok: true, message: okMsg, ...resolvedPolicy ? { policy: resolvedPolicy } : {}, snapshot: effectiveSnapshot };
    };
    const executeConfigSaveOnce = async (ctx, reqScope, patch, expectHash, expectPath) => {
      const startedAt = nowFn();
      const expectOpts = { ...expectHash !== void 0 ? { expectHash } : {}, ...ctx.scope === "repo" && expectPath !== void 0 ? { expectPath } : {} };
      const saved = ctx.parsed.kind === "local" ? saveLocalScopedPolicyPatch({ scope: ctx.scope, repoRoot: ctx.repoRoot, patch, ...expectOpts }) : await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, patch, effectiveRemoteOps, { ...reqScope ? { scope: ctx.scope } : {}, ...expectOpts });
      logDiag({ level: saved.ok ? "info" : "error", event: "v1.config.save", hostId: ctx.targetHost, durationMs: nowFn() - startedAt, detail: saved.ok ? `saved ${ctx.scope} policy` : saved.error ?? "failed" });
      const okMsg = ctx.scope === "global" ? "\u5168\u5C40\u9ED8\u8BA4\u7B56\u7565\u5DF2\u4FDD\u5B58" : ctx.parsed.kind === "local" ? "\u7B56\u7565\u914D\u7F6E\u5DF2\u4FDD\u5B58\u5230 .owlgate/policy.yaml" : `${ctx.parsed.envName} \u7B56\u7565\u914D\u7F6E\u5DF2\u4FDD\u5B58`;
      const result = await finishConfigMutation(ctx, saved, okMsg, "\u4FDD\u5B58\u7B56\u7565\u5931\u8D25", { kind: "save", patch });
      const writtenPath = saved.ok && ctx.scope === "repo" ? saved.repoPath ?? saved.path ?? void 0 : void 0;
      return { result, writtenHash: saved.ok ? nonEmptyStr2(saved.hash) : null, ...writtenPath !== void 0 ? { writtenPath } : {}, ...saved.conflict ? { conflict: true } : {} };
    };
    on("v1.config.show", async (req) => {
      await ensureCacheHydrated();
      const ctx = await resolveConfigContext(req), globalLaneKey = configLaneKey(ctx.targetHost, "global", null);
      const globalLaneInFlight = Boolean(configWriteLanes.get(globalLaneKey)?.inFlight);
      const cacheKey = scopedPolicyKey(ctx.targetHost, ctx.scope, ctx.repoRoot);
      let cachedEntry = cacheKey ? lastScopedPolicyByHostRepo.get(cacheKey) : void 0;
      if (!cachedEntry && ctx.scope === "global") {
        const good = goodHostSnap.get(ctx.targetHost);
        if (good?.snap.globalPolicy && good.snap.globalPolicy.source !== "error") {
          const parsedAt = Date.parse(good.snap.lastSuccessAt ?? good.snap.refreshedAt ?? "");
          cachedEntry = { policy: good.snap.globalPolicy, fetchedAtMs: good.liveAt ?? (Number.isFinite(parsedAt) ? parsedAt : 0) };
        }
      }
      if (ctx.scope === "repo" && globalLaneInFlight) cachedEntry = void 0;
      if (req?.cachedOnly) {
        return cachedEntry ? { ok: true, scope: ctx.scope, policy: cachedEntry.policy, cached: true } : { ok: false, scope: ctx.scope, policy: emptyPolicySummary("default", ""), cached: false };
      }
      if (!globalLaneInFlight && typeof req?.maxAgeMs === "number" && req.maxAgeMs > 0 && cachedEntry && isFresh(cachedEntry.fetchedAtMs, req.maxAgeMs)) {
        return { ok: true, scope: ctx.scope, policy: cachedEntry.policy, cached: true };
      }
      if (ctx.scope === "repo" && globalLaneInFlight) await waitConfigLaneIdle(globalLaneKey);
      const res = await loadScopedPolicyForHost(ctx.parsed, ctx.scope, ctx.repoRoot);
      if (ctx.scope === "repo") recordRepoOverride(ctx.targetHost, ctx.repoRoot, res.policy);
      if (res.ok && res.policy.source !== "error") storeScopedPolicyCache(ctx.targetHost, ctx.scope, ctx.repoRoot, res.policy);
      const h = ctx.scope === "global" ? res.policy.hashes?.global : res.policy.hashes?.repo;
      if (res.ok && h) getConfigWriteLane(configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot)).latestKnownHash = h;
      return { ok: res.ok && res.policy.source !== "error", scope: ctx.scope, policy: res.policy, ...res.policy.error ? { error: res.policy.error } : {} };
    });
    on("v1.config.save", async (req) => {
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: "\u8BF7\u5148\u9009\u62E9\u4E00\u4E2A\u4ED3\u5E93\u5DE5\u4F5C\u533A\u518D\u4FDD\u5B58\u914D\u7F6E\u3002" };
      if (!req?.patch || typeof req.patch !== "object") return { ok: false, error: "\u914D\u7F6E\u66F4\u65B0\u5185\u5BB9\u4E3A\u7A7A\u3002" };
      const lane = getConfigWriteLane(configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot));
      const reqExpectPath = ctx.scope === "repo" && typeof req.expectPath === "string" && req.expectPath.trim() ? req.expectPath.trim() : void 0;
      const sameExpectPath = (a, b) => ctx.scope !== "repo" || a === b || a !== void 0 && b !== void 0 && normalizeWorktreePath2(a) === normalizeWorktreePath2(b);
      if (ctx.scope === "global") invalidateHostRepoPolicyCaches(ctx.targetHost);
      if (lane.inFlight) {
        return new Promise((resolve6) => {
          const tail = lane.pendingSaves[lane.pendingSaves.length - 1];
          if (tail && tail.reqScope === req.scope && tail.expectHash === req.expectHash && sameExpectPath(tail.expectPath, reqExpectPath)) {
            tail.patch = mergePolicySavePatch(tail.patch, req.patch);
            tail.resolveList.push(resolve6);
          } else {
            lane.pendingSaves.push({ patch: req.patch, reqScope: req.scope, expectHash: req.expectHash, expectPath: reqExpectPath, resolveList: [resolve6] });
          }
        });
      }
      lane.inFlight = true;
      lane.inFlightBaseHash = req.expectHash;
      lane.idlePromise = new Promise((resolve6) => {
        lane.resolveIdle = resolve6;
      });
      let firstResult;
      try {
        let activeChainHash = null, brokenChainResult = null, brokenChainPath;
        const chainBaseHashes = /* @__PURE__ */ new Set(), chainPaths = /* @__PURE__ */ new Set(), brokenChainHashes = /* @__PURE__ */ new Set();
        const clearChain = () => {
          activeChainHash = null;
          chainBaseHashes.clear();
          chainPaths.clear();
        };
        const recordChain = (writtenHash, reset, hashes, paths) => {
          lane.latestKnownHash = writtenHash;
          if (reset) clearChain();
          activeChainHash = writtenHash;
          for (const h of hashes) if (h !== void 0) chainBaseHashes.add(h);
          chainBaseHashes.add(writtenHash);
          if (ctx.scope === "repo") for (const p of paths) {
            const norm = p ? normalizeWorktreePath2(p) : null;
            if (norm) chainPaths.add(norm);
          }
        };
        const first = await executeConfigSaveOnce(ctx, req.scope, req.patch, req.expectHash, reqExpectPath);
        firstResult = first.result;
        if (first.result.ok) {
          if (first.writtenHash) recordChain(first.writtenHash, false, [req.expectHash], [reqExpectPath, first.writtenPath]);
        } else if (first.conflict && req.expectHash !== void 0) {
          brokenChainResult = firstResult;
          brokenChainHashes.add(req.expectHash);
          brokenChainPath = reqExpectPath;
        }
        while (lane.pendingSaves.length > 0) {
          const pending = lane.pendingSaves.shift();
          if (brokenChainResult && pending.expectHash !== void 0 && brokenChainHashes.has(pending.expectHash) && sameExpectPath(pending.expectPath, brokenChainPath)) {
            for (const r of pending.resolveList) r(brokenChainResult);
            continue;
          }
          const normReqPath = pending.expectPath ? normalizeWorktreePath2(pending.expectPath) : null;
          const canChain = Boolean(activeChainHash && pending.expectHash !== void 0 && (chainBaseHashes.has(pending.expectHash) || pending.expectHash === activeChainHash) && (ctx.scope !== "repo" || pending.expectPath === void 0 || normReqPath && chainPaths.has(normReqPath)));
          const effectiveExpectHash = canChain ? activeChainHash : pending.expectHash;
          lane.inFlightBaseHash = effectiveExpectHash;
          const next = await executeConfigSaveOnce(ctx, pending.reqScope, pending.patch, effectiveExpectHash, pending.expectPath);
          if (next.result.ok) {
            if (next.writtenHash) {
              const ext = canChain || activeChainHash === null;
              recordChain(next.writtenHash, !ext, ext ? [pending.expectHash, effectiveExpectHash] : [pending.expectHash], [pending.expectPath, next.writtenPath]);
            } else clearChain();
            brokenChainResult = null;
            brokenChainHashes.clear();
            brokenChainPath = void 0;
          } else if (next.conflict && canChain) {
            brokenChainResult = next.result;
            brokenChainHashes.clear();
            for (const h of chainBaseHashes) brokenChainHashes.add(h);
            if (pending.expectHash !== void 0) brokenChainHashes.add(pending.expectHash);
            brokenChainPath = pending.expectPath;
            clearChain();
          }
          for (const r of pending.resolveList) r(next.result);
        }
      } finally {
        const done = lane.resolveIdle;
        lane.inFlight = false;
        lane.inFlightBaseHash = void 0;
        lane.idlePromise = void 0;
        lane.resolveIdle = void 0;
        done?.();
      }
      return firstResult;
    });
    const runLayeredKeyMutation = async (req, emptyKeysErr, okMsg, failMsg, kind, exec) => {
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: "\u8BF7\u5148\u9009\u62E9\u4E00\u4E2A\u4ED3\u5E93\u5DE5\u4F5C\u533A\u3002" };
      if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: emptyKeysErr };
      const laneKey = configLaneKey(ctx.targetHost, ctx.scope, ctx.repoRoot), globalLaneKey = configLaneKey(ctx.targetHost, "global", null);
      if (kind === "promote") {
        invalidateHostRepoPolicyCaches(ctx.targetHost, ctx.repoRoot);
        await Promise.all([waitConfigLaneIdle(laneKey), waitConfigLaneIdle(globalLaneKey)]);
      } else await waitConfigLaneIdle(laneKey);
      const res = await exec(ctx, req.keys);
      const result = await finishConfigMutation(ctx, res, okMsg, failMsg, { kind, keys: req.keys });
      if (res.ok) {
        if (kind === "promote") {
          getConfigWriteLane(laneKey).latestKnownHash = res.repoHash !== void 0 ? res.repoHash || null : result.policy?.hashes?.repo ?? null;
          getConfigWriteLane(globalLaneKey).latestKnownHash = res.globalHash !== void 0 ? res.globalHash || null : result.policy?.hashes?.global ?? null;
        } else {
          getConfigWriteLane(laneKey).latestKnownHash = res.hash ?? (ctx.scope === "global" ? result.policy?.hashes?.global : result.policy?.hashes?.repo) ?? null;
        }
      }
      return result;
    };
    on(
      "v1.config.unset",
      (req) => runLayeredKeyMutation(
        req,
        "\u672A\u6307\u5B9A\u8981\u6062\u590D\u7EE7\u627F\u7684\u5B57\u6BB5\u3002",
        "\u5DF2\u6062\u590D\u7EE7\u627F\u5168\u5C40\u8BBE\u7F6E",
        "\u6062\u590D\u7EE7\u627F\u5931\u8D25",
        "unset",
        async (ctx, keys) => ctx.parsed.kind === "local" ? unsetLocalPolicyKeys({ scope: ctx.scope, repoRoot: ctx.repoRoot, keys, ...req.expectHash !== void 0 ? { expectHash: req.expectHash } : {}, ...ctx.scope === "repo" && req.expectPath !== void 0 ? { expectPath: req.expectPath } : {} }) : unsetRemotePolicyKeys(ctx.parsed.envName, ctx.scope, ctx.repoRoot, keys, req.expectHash, effectiveRemoteOps, ctx.scope === "repo" ? req.expectPath : void 0)
      )
    );
    on(
      "v1.config.promote",
      (req) => runLayeredKeyMutation(
        { ...req, scope: "repo" },
        "\u672A\u6307\u5B9A\u8981\u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u7684\u5B57\u6BB5\u3002",
        "\u5DF2\u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u5E76\u6E05\u7406\u4ED3\u5E93\u8986\u76D6",
        "\u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u5931\u8D25",
        "promote",
        async (ctx, keys) => ctx.parsed.kind === "local" ? promoteLocalPolicyKeys({ repoRoot: ctx.repoRoot, keys, ...req.expectRepoHash !== void 0 ? { expectRepoHash: req.expectRepoHash } : {}, ...req.expectGlobalHash !== void 0 ? { expectGlobalHash: req.expectGlobalHash } : {}, ...req.expectRepoPath !== void 0 ? { expectRepoPath: req.expectRepoPath } : {} }) : promoteRemotePolicyKeys(ctx.parsed.envName, ctx.repoRoot, keys, { ...req.expectRepoHash !== void 0 ? { repo: req.expectRepoHash } : {}, ...req.expectGlobalHash !== void 0 ? { global: req.expectGlobalHash } : {}, ...req.expectRepoPath !== void 0 ? { repoPath: req.expectRepoPath } : {} }, effectiveRemoteOps)
      )
    );
    const syncHostSwitchInRepoCaches = (targetHost, patch, atIso) => {
      const prefix = `${targetHost}\0`;
      for (const [k, e] of goodRepoSnap) if (k.startsWith(prefix)) goodRepoSnap.set(k, { ...e, snap: { ...e.snap, ...patch, refreshedAt: atIso, lastSuccessAt: atIso } });
    };
    const handleSwitchLane = async (req, value, lanes, settingKey, toLocalValue, toPatch, runRemoteToggle, failMsg, okMsg) => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        withLocalStore(deps.v1DbPath, (store) => store.setSetting(settingKey, toLocalValue(value)));
        const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {}, force: true });
        syncHostSwitchInRepoCaches(targetHost, toPatch(value), snapshot.refreshedAt);
        orca.panels.post("v1.snapshot.updated", snapshot);
        return { ok: true, message: okMsg(value), snapshot };
      }
      const lane = lanes.get(targetHost) ?? (lanes.set(targetHost, { inFlight: false }), lanes.get(targetHost));
      if (lane.inFlight) {
        return new Promise((resolve6) => {
          if (lane.pending) {
            lane.pending.value = value;
            if (req?.repoRoot !== void 0) lane.pending.repoRoot = req.repoRoot;
            lane.pending.resolves.push(resolve6);
          } else lane.pending = { value, ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {}, resolves: [resolve6] };
        });
      }
      const executeRemote = async (targetValue) => {
        if (!cacheHydrated) await ensureCacheHydrated();
        await ensurePairedHostIdentity(parsed);
        const res = await runRemoteToggle(parsed.envName, targetValue);
        if (!res.ok) return { ok: false, error: res.error ?? failMsg };
        const baseSnap = lastSnapshotByHost.get(targetHost) ?? goodHostSnap.get(targetHost)?.snap;
        let updatedSnap = null;
        if (baseSnap && !baseSnap.cliMissing) {
          const nowIso = new Date(nowFn()).toISOString(), patch = toPatch(targetValue);
          updatedSnap = decorateSnapshot({ ...baseSnap, ...patch, ...freshMeta(nowIso) }, true);
          syncHostSwitchInRepoCaches(targetHost, patch, nowIso);
          orca.panels.post("v1.snapshot.updated", updatedSnap);
        }
        return { ok: true, message: okMsg(targetValue), ...updatedSnap ? { snapshot: updatedSnap } : {} };
      };
      lane.inFlight = true;
      let firstResult;
      try {
        firstResult = await executeRemote(value);
        let lastApplied = firstResult.ok ? value : null, lastResult = firstResult;
        while (lane.pending) {
          const pending = lane.pending;
          lane.pending = void 0;
          if (lastApplied === pending.value) {
            for (const r of pending.resolves) r(lastResult);
            continue;
          }
          const nextRes = await executeRemote(pending.value);
          if (nextRes.ok) lastApplied = pending.value;
          lastResult = nextRes;
          for (const r of pending.resolves) r(nextRes);
        }
      } finally {
        lane.inFlight = false;
      }
      return firstResult;
    };
    on(
      "v1.presence.set",
      (req) => handleSwitchLane(req, req?.mode === "resting" ? "resting" : "online", presenceWriteLanes, "presence", (m) => m, (m) => ({ presence: m }), (env, m) => setRemotePresence(env, m, effectiveRemoteOps), "\u5207\u6362\u6258\u7BA1\u72B6\u6001\u5931\u8D25", (m) => m === "resting" ? "\u5DF2\u5207\u4E3A\u4F11\u606F\u6258\u7BA1" : "\u5DF2\u5207\u56DE\u5728\u7EBF\u6A21\u5F0F")
    );
    on(
      "v1.pause.set",
      (req) => handleSwitchLane(req, Boolean(req?.paused), pauseWriteLanes, "paused", (p) => p ? "1" : "0", (p) => ({ paused: p }), (env, p) => setRemotePaused(env, p, effectiveRemoteOps), "\u5207\u6362\u6682\u505C\u72B6\u6001\u5931\u8D25", (p) => p ? "\u5DF2\u6682\u505C\u65B0\u7684\u5BA1\u67E5\u4E0E Oracle \u6D3E\u53D1" : "\u5DF2\u6062\u590D\u5BA1\u67E5\u4E0E Oracle \u6D3E\u53D1")
    );
    const setGuidanceCache = (hostId, status) => {
      if (status) guidanceCacheByHost.set(hostId, { atMs: nowFn(), status });
      else guidanceCacheByHost.delete(hostId);
      persistGuidanceCache();
    };
    on("v1.guidance.status", async (req) => {
      await ensureCacheHydrated();
      const targetHost = resolveTargetHost(req?.hostId), cached = guidanceCacheByHost.get(targetHost), force = Boolean(req?.force);
      if (req?.cachedOnly) return cached ? { ok: true, hostId: targetHost, status: cached.status, cached: true } : { ok: false, hostId: targetHost, cached: false };
      if (!force && cached && isFresh(cached.atMs, GUIDANCE_TTL_MS)) return { ok: true, hostId: targetHost, status: cached.status, cached: true };
      const parsed = parseHostKey(targetHost);
      return dedupeInFlight(inFlightGuidance, targetHost, force, async () => {
        if (parsed.kind === "local") {
          try {
            const status = buildGuidanceStatus({ ...localDbOpts, installedAgents: await resolveLocalInstalledAgentsAsync(force) });
            setGuidanceCache(targetHost, status);
            return { ok: true, hostId: targetHost, status };
          } catch (err) {
            return { ok: false, hostId: targetHost, error: errText(err, "\u8BFB\u53D6\u672C\u673A\u81EA\u52A8\u63D0\u9192\u72B6\u6001\u5931\u8D25") };
          }
        }
        await ensurePairedHostIdentity(parsed);
        const r = await loadRemoteGuidanceStatus(parsed.envName, effectiveRemoteOps);
        if (r.ok && r.status) setGuidanceCache(targetHost, r.status);
        return { ok: r.ok, hostId: targetHost, ...r.status ? { status: r.status } : {}, ...r.error ? { error: r.error } : {} };
      });
    });
    on("v1.guidance.action", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), action = req?.action;
      const agent = typeof req?.agent === "string" && req.agent.trim() ? req.agent.trim() : void 0;
      if (action !== "install" && action !== "uninstall" && action !== "on" && action !== "off") return { ok: false, hostId: targetHost, error: "\u65E0\u6548\u7684\u81EA\u52A8\u63D0\u9192\u64CD\u4F5C" };
      const okLabel = { install: agent ? `\u5DF2\u4E3A ${agent} \u5B89\u88C5\u81EA\u52A8\u63D0\u9192\u94A9\u5B50` : "\u5DF2\u5B89\u88C5\u81EA\u52A8\u63D0\u9192\u94A9\u5B50", uninstall: agent ? `\u5DF2\u79FB\u9664 ${agent} \u81EA\u52A8\u63D0\u9192\u94A9\u5B50` : "\u5DF2\u79FB\u9664\u81EA\u52A8\u63D0\u9192\u94A9\u5B50", on: "\u5DF2\u5F00\u542F\u81EA\u52A8\u63D0\u9192", off: "\u5DF2\u5173\u95ED\u81EA\u52A8\u63D0\u9192" }[action];
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        try {
          await ensureCacheHydrated();
          if (action === "on" || action === "off") {
            withLocalStore(deps.v1DbPath, (store) => store.setSetting("guidance", action === "on" ? "1" : "0"));
            const existing = guidanceCacheByHost.get(targetHost);
            const status2 = existing ? flipGuidanceStatusEnabled(existing.status, action === "on") : buildGuidanceStatus({ ...localDbOpts, installedAgents: await resolveLocalInstalledAgentsAsync(false) });
            setGuidanceCache(targetHost, status2);
            return { ok: true, hostId: targetHost, status: status2, message: okLabel };
          }
          const installedAgents = await resolveLocalInstalledAgentsAsync(false);
          const res = await handleGuidance(parseCliArgs(["guidance", action, ...agent ? ["--agent", agent] : []]), { cwd: process.cwd(), ...localDbOpts }, { installedAgents });
          if (res.exitCode !== 0 || !res.output.ok) return { ok: false, hostId: targetHost, error: res.output.error?.message ?? "\u66F4\u65B0\u81EA\u52A8\u63D0\u9192\u914D\u7F6E\u5931\u8D25" };
          const warnings2 = res.output.warnings ?? [], data = res.output.data;
          const status = data && typeof data["enabled"] === "boolean" && Array.isArray(data["agents"]) ? { enabled: data["enabled"], agents: data["agents"] } : buildGuidanceStatus({ ...localDbOpts, installedAgents });
          setGuidanceCache(targetHost, status);
          return { ok: true, hostId: targetHost, status, message: guidanceActionMessage(okLabel, parseCodexTrustReceipt(data?.["codexTrust"]), warnings2), ...warnings2.length ? { warnings: warnings2 } : {} };
        } catch (err) {
          return { ok: false, hostId: targetHost, error: errText(err, "\u66F4\u65B0\u81EA\u52A8\u63D0\u9192\u914D\u7F6E\u5931\u8D25") };
        }
      }
      await ensurePairedHostIdentity(parsed);
      const r = await runRemoteGuidanceAction(parsed.envName, action, agent, effectiveRemoteOps);
      if (!r.ok) return { ok: false, hostId: targetHost, error: r.error ?? "\u8FDC\u7AEF\u66F4\u65B0\u81EA\u52A8\u63D0\u9192\u5931\u8D25" };
      setGuidanceCache(targetHost, r.status ?? null);
      const warnings = r.warnings ?? [];
      return { ok: true, hostId: targetHost, ...r.status ? { status: r.status } : {}, message: guidanceActionMessage(okLabel, r.codexTrust ?? null, warnings), ...warnings.length ? { warnings } : {} };
    });
    on("v1.installCli", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost), startedAt = Date.now();
      if (parsed.kind === "local") {
        const inst = installLocalCliFn();
        logDiag({ level: inst.installedPath ? "info" : "error", event: "v1.installCli", hostId: "local", durationMs: Date.now() - startedAt, detail: inst.installedPath ? `local cli ready at ${inst.installedPath}` : inst.error ?? "install failed" });
        if (!inst.installedPath) return { ok: false, error: inst.error ?? "\u672C\u673A CLI \u5B89\u88C5\u5931\u8D25" };
        const snapshot = await buildSnapshotForHost({ hostId: "local", ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {}, force: true });
        return { ok: true, message: inst.preserved ? `\u5DF2\u4FDD\u7559\u73B0\u6709\u7684\u975E\u63D2\u4EF6\u7BA1\u7406 CLI\uFF08${inst.installedPath}\uFF09\uFF0C\u672A\u8986\u76D6` : `\u672C\u673A CLI \u5DF2\u5C31\u7EEA\uFF08${inst.installedPath}\uFF09`, snapshot };
      }
      const currentCachedSnap = lastSnapshotByHost.get(targetHost);
      const res = await installRemoteCli(parsed.envName, effectiveRemoteOps, {
        reinstall: req?.reinstall === true,
        cliMissing: currentCachedSnap?.cliMissing === true
      });
      logDiag({ level: res.ok ? "info" : "error", event: "v1.installCli", hostId: targetHost, durationMs: Date.now() - startedAt, detail: `v${PLUGIN_VERSION}: ${res.message}` });
      if (!res.ok) return { ok: false, error: res.message };
      if (Date.now() - startedAt >= 85e3) {
        void refreshAndPost(targetHost, req?.repoRoot).catch(() => {
        });
        return { ok: true, message: res.message };
      }
      return { ok: true, message: res.message, snapshot: await refreshAndPost(targetHost, req?.repoRoot) };
    });
    on("v1.checkUpdate", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), startedAt = nowFn(), latestRes = await fetchLatestTagFn();
      const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
      if (parsedLatest) latestRemoteVersion = parsedLatest;
      const snapshot = await buildSnapshotForHost({ hostId: targetHost, ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {}, force: true });
      const latestVersion = latestCliVer(), currentVersion = snapshot.cliVersion;
      const updateAvailable = Boolean(currentVersion && compareSemver(latestVersion, currentVersion) > 0);
      const message = !latestRes.ok ? `\u68C0\u67E5\u66F4\u65B0\u5931\u8D25\uFF1A${latestRes.error ?? "\u7F51\u7EDC\u5F02\u5E38"}` : snapshot.cliMissing ? `\u63D2\u4EF6\u5185\u7F6E CLI v${PLUGIN_VERSION}\uFF0C\u5F53\u524D\u4E3B\u673A\u5C1A\u672A\u5B89\u88C5 CLI` : compareSemver(latestVersion, PLUGIN_VERSION) > 0 ? `\u53D1\u73B0\u65B0\u7248\u672C v${latestVersion}\uFF08\u5F53\u524D\u63D2\u4EF6 v${PLUGIN_VERSION}\uFF09\uFF0C\u8BF7\u5728 Orca \u63D2\u4EF6\u7BA1\u7406\u4E2D\u66F4\u65B0\u63D2\u4EF6\u540E\u540C\u6B65 CLI` : updateAvailable ? `\u53D1\u73B0\u53EF\u540C\u6B65\u7684\u5185\u7F6E CLI v${PLUGIN_VERSION}\uFF08\u5F53\u524D v${currentVersion}\uFF09` : `\u5F53\u524D\u5DF2\u662F\u6700\u65B0\u7248\u672C\uFF08v${currentVersion ?? PLUGIN_VERSION}\uFF09`;
      logDiag({ level: latestRes.ok ? "info" : "warn", event: "v1.checkUpdate", hostId: targetHost, durationMs: nowFn() - startedAt, detail: `latest=${latestVersion} current=${currentVersion ?? "missing"} updateAvailable=${String(updateAvailable)}${latestRes.error ? ` err=${latestRes.error}` : ""}` });
      return { ok: latestRes.ok, latestVersion, currentVersion, updateAvailable, message, snapshot };
    });
    on("diagnostics.list", async (req) => {
      await ensureDiagHydrated();
      return buildHostDiagReport(resolveTargetHost(req?.hostId));
    });
    on("diagnostics.copy", async (req) => {
      const text = typeof req?.text === "string" ? req.text : "";
      return { ok: text.length > 0 && text.length <= DIAG_COPY_MAX_CHARS ? await copyClipboardFn(redactSecrets(text)) : false };
    });
    on("diagnostics.export", async (req) => {
      await ensureDiagHydrated();
      try {
        const targetHost = resolveTargetHost(req?.hostId);
        const content = typeof req?.text === "string" && req.text.trim() ? redactSecrets(req.text) : buildHostDiagReport(targetHost).reportText;
        const logsDir = deps.exportLogsDir ?? join14(homedir7(), ".local", "state", "owlgate", "logs");
        mkdirSync7(logsDir, { recursive: true });
        const filePath = join14(logsDir, `owlgate-diag-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`);
        writeFileSync6(filePath, content, "utf8");
        logDiag({ level: "info", event: "diagnostics.export", hostId: targetHost, detail: `exported to ${filePath}` });
        return { ok: true, path: filePath };
      } catch (err) {
        return { ok: false, error: errText(err) };
      }
    });
    on("diagnostics.clear", async (req) => {
      await ensureDiagHydrated();
      if (req?.hostId) diagBuffer.clearHost(req.hostId);
      else diagBuffer.clear();
      if (diagFlushTimer !== null) {
        clearTimeout(diagFlushTimer);
        diagFlushTimer = null;
      }
      diagDirty = false;
      void orca.storage.set(STORAGE.diagLogs, diagBuffer.list()).catch(() => {
      });
      return { ok: true };
    });
    const resolveWorkspaceIdForHost = async (targetHost, worktreePath, workspaceIdHint) => {
      const targetNorm = normalizeWorktreePath2(worktreePath);
      if (!targetNorm) return null;
      await ensureCacheHydrated();
      const matchesHost = (id, entries2) => {
        const rawWsHost = wtIdx.workspaceHostById.get(id);
        if (targetHost === "local") return rawWsHost === "local";
        return Boolean(rawWsHost) && canonicalizeWorkspaceHost(rawWsHost, entries2) === targetHost;
      };
      const matchesRow = (id, entries2) => {
        const rawPath = wtIdx.workspacePathById.get(id);
        return Boolean(rawPath && normalizeWorktreePath2(rawPath) === targetNorm && matchesHost(id, entries2));
      };
      const scan = (entries2) => {
        const hint = workspaceIdHint?.trim() || "";
        if (hint && matchesRow(hint, entries2)) return hint;
        for (const [id, rawPath] of wtIdx.workspacePathById) {
          if (normalizeWorktreePath2(rawPath) === targetNorm && matchesHost(id, entries2)) return id;
        }
        return null;
      };
      const hasKnownTarget = targetHost === "local" || knownHostEntryByKey.has(targetHost.toLowerCase());
      let entries = targetHost === "local" ? [] : hasKnownTarget ? [...knownHostEntryByKey.values()] : [];
      if (hasKnownTarget) {
        const fastHit = scan(entries);
        if (fastHit) return fastHit;
        await refreshWorkspaceIndex();
        const afterRefresh = scan(entries);
        if (afterRefresh) return afterRefresh;
      }
      if (targetHost !== "local") {
        entries = await discoverHostEntries(false);
        const afterDiscover = scan(entries);
        if (afterDiscover) return afterDiscover;
        if (!hasKnownTarget) {
          await refreshWorkspaceIndex();
          return scan(entries);
        }
      }
      return null;
    };
    on("v1.jump", async (req) => {
      const startedAt = nowFn(), targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      const fallbackTid = !req?.terminalHandle && req?.running !== false && req?.sessionId ? liveTerminalBySessionId.get(`${targetHost}\0${req.sessionId}`)?.terminalId ?? null : null;
      const effectiveReq = fallbackTid ? { ...req, terminalHandle: fallbackTid } : req;
      const workspaceIdHint = await resolveWorkspaceIdForHost(targetHost, effectiveReq?.worktreePath ?? "", effectiveReq?.workspaceId);
      const resolveWsMs = Math.max(0, Math.round(nowFn() - startedAt));
      const via = parsed.kind === "paired" && !workspaceIdHint ? "cli_fallback" : "host_api";
      const res = via === "cli_fallback" && parsed.kind === "paired" ? await (deps.jumpPairedEnv ?? ((e, r) => jumpPairedEnvViaCli(e, r)))(parsed.envName, effectiveReq) : await jumpToV1Session(orca, effectiveReq, { hostId: targetHost, workspaceIdHint });
      logDiag({
        level: res.ok ? "info" : "warn",
        event: "v1.jump",
        hostId: targetHost,
        durationMs: Math.max(0, Math.round(nowFn() - startedAt)),
        detail: `via=${via} mode=${res.mode} resolveWsMs=${resolveWsMs} running=${Boolean(effectiveReq?.running)} allowResume=${effectiveReq?.allowResume !== false}${res.message ? ` msg=${res.message}` : ""}`
      });
      return res;
    });
    on("v1.openFile", async (req) => {
      if (orca.host.has && !orca.host.has("editor.open")) {
        return { ok: false, message: "\u5F53\u524D Orca \u73AF\u5883\u4E0D\u652F\u6301\u5728\u7F16\u8F91\u5668\u4E2D\u6253\u5F00\u6587\u4EF6" };
      }
      const targetHost = resolveTargetHost(req?.hostId);
      const worktreePath = typeof req?.worktreePath === "string" ? req.worktreePath : "";
      const rawFile = typeof req?.file === "string" ? req.file : "";
      const relPath = normalizeFindingPathForEditor(worktreePath, rawFile);
      if (!relPath) return { ok: false, message: "\u6587\u4EF6\u8DEF\u5F84\u65E0\u6548\u6216\u8D85\u51FA\u5DE5\u4F5C\u533A\u8303\u56F4" };
      const workspaceId = await resolveWorkspaceIdForHost(targetHost, worktreePath);
      if (!workspaceId) return { ok: false, message: "\u672A\u627E\u5230\u5BF9\u5E94\u7684 Orca \u5DE5\u4F5C\u533A\uFF0C\u8BF7\u5148\u5728\u5DE6\u4FA7\u6253\u5F00\u8BE5\u5DE5\u4F5C\u533A" };
      try {
        await orca.host.call("editor.open", { workspaceId, path: relPath });
        if (lastFocusedWorkspaceId !== workspaceId && (!orca.host.has || orca.host.has("workspace.open"))) {
          await orca.host.call("workspace.open", { workspaceId }).catch(() => {
          });
        }
        return { ok: true };
      } catch (err) {
        const detail = errText(err);
        logDiag({ level: "warn", event: "v1.openFile", hostId: targetHost, detail: `${relPath}: ${detail}` });
        return { ok: false, message: `\u65E0\u6CD5\u6253\u5F00\u6587\u4EF6\uFF1A${detail}` };
      }
    });
    on("v1.policyTest", async (req) => {
      const targetHost = resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
      const repoRoot = req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
      if (!repoRoot) return { ok: false, error: "\u5F53\u524D\u6CA1\u6709\u6253\u5F00\u7684\u4ED3\u5E93\u5DE5\u4F5C\u533A\u3002" };
      if (parsed.kind === "paired") {
        await ensurePairedHostIdentity(parsed);
        return runRemotePolicyTest(parsed.envName, repoRoot, effectiveRemoteOps);
      }
      const cached = modelCacheByHost.get("local");
      const freshModels = cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs ? cached.models : void 0;
      return runV1PolicyTest(repoRoot, {
        ...freshModels ? { availableModels: freshModels } : {},
        listModels: async () => {
          const res = await listModelsFn(null);
          storeModelCache("local", res);
          return res.models;
        },
        listWorktreeAgents: async () => {
          const targetWsId = [...wtIdx.workspacePathById].find(([id, p]) => p === repoRoot && (wtIdx.workspaceHostById.get(id) ?? "local") === "local")?.[0];
          if (targetWsId && (!orca.host.has || orca.host.has("agents.list"))) {
            try {
              const raw = await orca.host.call("agents.list", supportsHostApiMinor(orca.api, 10) ? { workspaceId: targetWsId } : {});
              const mapped = (raw?.agents ?? []).filter((a) => typeof a?.agent === "string" && a.agent.trim().length > 0 && (!a.workspaceId || a.workspaceId === targetWsId) && (!a.worktreePath || a.worktreePath === repoRoot)).map((a) => ({ agent: a.agent.trim(), ...a.state ? { state: a.state } : {} }));
              if (mapped.length > 0) return mapped;
            } catch {
            }
          }
          return listWorktreeAgentsAsync(`path:${repoRoot}`);
        }
      });
    });
    const setLiveTerminal = (hostId, sessionId, terminalId, workspaceId) => {
      const key = `${hostId}\0${sessionId}`;
      if (liveTerminalBySessionId.has(key)) liveTerminalBySessionId.delete(key);
      liveTerminalBySessionId.set(key, { terminalId, ...workspaceId ? { workspaceId } : {} });
      while (liveTerminalBySessionId.size > MAX_LIVE_TERMINAL_ENTRIES) {
        const oldest = liveTerminalBySessionId.keys().next().value;
        if (oldest !== void 0) liveTerminalBySessionId.delete(oldest);
        else break;
      }
    };
    const resolveKnownHostToken = (rawHostId) => {
      const raw = rawHostId.trim();
      if (!raw || raw === "local") return "local";
      if (raw.startsWith("env:")) return canonicalizeWorkspaceHost(raw, cachedHostEntries);
      if (raw.startsWith("ssh:")) {
        const sshName = raw.slice(4).toLowerCase();
        return cachedHostEntries.find((e) => e.kind === "environment" && !e.runtimeId && !e.envId && e.envName?.toLowerCase() === sshName)?.hostId ?? null;
      }
      const idToken = raw.startsWith("runtime:") ? raw.slice(8) : raw;
      return cachedHostEntries.find((e) => e.kind === "environment" && (e.runtimeId === idToken || e.envId === idToken || e.envName?.toLowerCase() === idToken.toLowerCase()))?.hostId ?? null;
    };
    const resolveKnownEventHost = (wsListId, wsId) => {
      for (const id of [wsListId, wsId]) {
        if (!id) continue;
        const rawWsHost = wtIdx.workspaceHostById.get(id);
        if (rawWsHost) {
          const resolved = resolveKnownHostToken(rawWsHost);
          if (resolved) return resolved;
        }
        const byId = wtIdx.byWorktreeId.get(id);
        if (byId) return byId;
        const repoId = extractRepoIdFromWorktreeId(id);
        if (repoId) {
          if (wtIdx.localRepoIdSet.has(repoId)) return "local";
          const byRepo = wtIdx.byRepoId.get(repoId);
          if (byRepo) return byRepo;
        }
        if (id.includes("|")) {
          const resolved = resolveKnownHostToken(id.slice(0, id.indexOf("|")));
          if (resolved && resolved !== "local") return resolved;
        }
      }
      return null;
    };
    const scheduleWorkspaceIndexRefresh = () => {
      if (wsIndexRefreshTimer !== null) clearTimeout(wsIndexRefreshTimer);
      wsIndexRefreshTimer = setTimeout(() => {
        wsIndexRefreshTimer = null;
        void refreshWorkspaceIndex();
      }, WORKSPACE_INDEX_REFRESH_DEBOUNCE_MS);
      unrefTimer(wsIndexRefreshTimer);
    };
    let workspaceChangedSeq = 0;
    orca.events?.on("agent.status.changed", (raw) => {
      const ev = isObj(raw) ? raw : null;
      const evWsId = nonEmptyStr2(ev?.workspaceId);
      const evWsListId = nonEmptyStr2(ev?.workspaceListId);
      const evState = nonEmptyStr2(ev?.state);
      const evSessionId = nonEmptyStr2(ev?.sessionId);
      const evTerminalId = nonEmptyStr2(ev?.terminalId);
      const sourceHost = resolveKnownEventHost(evWsListId, evWsId);
      if (sourceHost !== null && evSessionId) {
        if (evState === "done") liveTerminalBySessionId.delete(`${sourceHost}\0${evSessionId}`);
        else if ((evState === "working" || evState === "blocked" || evState === "waiting") && evTerminalId) {
          setLiveTerminal(sourceHost, evSessionId, evTerminalId, evWsListId ?? evWsId ?? void 0);
        }
      }
      if (sourceHost !== null && sourceHost !== activeHostId) return;
      if (agentStatusTimer !== null) clearTimeout(agentStatusTimer);
      agentStatusTimer = setTimeout(() => {
        agentStatusTimer = null;
        if (activeHostId === "local") {
          void pushSnapshotUpdate();
        } else {
          orca.panels.post("v1.agentStatus.changed", {
            hostId: activeHostId,
            ...evWsId ? { workspaceId: evWsId } : {},
            ...evWsListId ? { workspaceListId: evWsListId } : {},
            ...evState ? { state: evState } : {},
            ...evTerminalId ? { terminalId: evTerminalId } : {},
            ...evSessionId ? { sessionId: evSessionId } : {}
          });
        }
      }, AGENT_DEBOUNCE_MS);
      unrefTimer(agentStatusTimer);
    });
    orca.events?.on("workspace.created", (raw) => {
      invalidateHostApiWorkspaceCache();
      const ev = isObj(raw) ? raw : null;
      const wsPath = nonEmptyStr2(ev?.path);
      const hasHostField = Boolean(ev && "hostId" in ev);
      const wsHost = hasHostField ? nonEmptyStr2(ev?.hostId) ?? "local" : null;
      for (const id of [nonEmptyStr2(ev?.workspaceListId), nonEmptyStr2(ev?.workspaceId)]) {
        if (!id) continue;
        if (wsPath) wtIdx.workspacePathById.set(id, wsPath);
        if (wsHost) wtIdx.workspaceHostById.set(id, wsHost);
      }
      scheduleWorkspaceIndexRefresh();
    });
    orca.events?.on("workspace.removed", (raw) => {
      invalidateHostApiWorkspaceCache();
      const ev = isObj(raw) ? raw : null;
      const removedIds = new Set([nonEmptyStr2(ev?.workspaceListId), nonEmptyStr2(ev?.workspaceId)].filter((x) => Boolean(x)));
      for (const id of removedIds) {
        wtIdx.workspacePathById.delete(id);
        wtIdx.workspaceHostById.delete(id);
      }
      if (removedIds.size > 0) {
        for (const [key, entry] of liveTerminalBySessionId) {
          if (entry.workspaceId && removedIds.has(entry.workspaceId)) liveTerminalBySessionId.delete(key);
        }
        if (lastFocusedWorkspaceId && removedIds.has(lastFocusedWorkspaceId)) lastFocusedWorkspaceId = null;
      }
      scheduleWorkspaceIndexRefresh();
    });
    orca.events?.on("workspace.changed", async (raw) => {
      const ev = isObj(raw) ? raw : null;
      if (ev && "context" in ev) lastFocusedWorkspaceId = nonEmptyStr2(ev.context?.workspaceId);
      const seq = ++workspaceChangedSeq;
      await refreshWorkspaceIndex();
      if (seq !== workspaceChangedSeq) return;
      const wsHost = await resolveActiveWorkspaceHost({ skipWorkspaceListRefresh: true });
      if (seq !== workspaceChangedSeq) return;
      if (wsHost.workspaceId) lastFocusedWorkspaceId = wsHost.workspaceId;
      if (wsHost.hostId && wsHost.repoRoot) {
        activeWorkspaceByHost.set(wsHost.hostId, wsHost.repoRoot);
        selectedRepoByHost.set(wsHost.hostId, wsHost.repoRoot);
      }
      if (wsHost.workspaceId) orca.panels.post("v1.workspaceHost.changed", wsHost);
      if (wsHost.hostId === "local" && activeHostId === "local") await pushSnapshotUpdate();
    });
  };
}
async function deactivate() {
  const cleanups = [...activeWorkerCleanups];
  activeWorkerCleanups.clear();
  await Promise.allSettled(cleanups.map((fn) => Promise.resolve(fn())));
  await clearSyncTerminals({ deactivate: true });
}
var worker_default = createPluginWorker({ autoRepairLocalCliShim: true });
export {
  createPluginWorker,
  deactivate,
  worker_default as default
};
