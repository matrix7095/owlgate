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

// node_modules/yaml/dist/nodes/identity.js
var require_identity = __commonJS({
  "node_modules/yaml/dist/nodes/identity.js"(exports) {
    "use strict";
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
    var stringifyComment = (str) => str.replace(/^(?!$)(?: $)?/gm, "#");
    function indentComment(comment, indent) {
      if (/^\n+$/.test(comment))
        return comment.substring(1);
      return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
    }
    var lineComment = (str, indent, comment) => str.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str.endsWith(" ") ? "" : " ") + comment;
    exports.indentComment = indentComment;
    exports.lineComment = lineComment;
    exports.stringifyComment = stringifyComment;
  }
});

// node_modules/yaml/dist/stringify/foldFlowLines.js
var require_foldFlowLines = __commonJS({
  "node_modules/yaml/dist/stringify/foldFlowLines.js"(exports) {
    "use strict";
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
    var Scalar = require_Scalar();
    var foldFlowLines = require_foldFlowLines();
    var getFoldOptions = (ctx, isBlock) => ({
      indentAtStart: isBlock ? ctx.indent.length : ctx.indentAtStart,
      lineWidth: ctx.options.lineWidth,
      minContentWidth: ctx.options.minContentWidth
    });
    var containsDocumentMarker = (str) => /^(%|---|\.\.\.)/m.test(str);
    function lineLengthOverLimit(str, lineWidth, indentLength) {
      if (!lineWidth || lineWidth < 0)
        return false;
      const limit = lineWidth - indentLength;
      const strLen = str.length;
      if (strLen <= limit)
        return false;
      for (let i = 0, start = 0; i < strLen; ++i) {
        if (str[i] === "\n") {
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
      let str = "";
      let start = 0;
      for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
        if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
          str += json.slice(start, i) + "\\ ";
          i += 1;
          start = i;
          ch = "\\";
        }
        if (ch === "\\")
          switch (json[i + 1]) {
            case "u":
              {
                str += json.slice(start, i);
                const code = json.substr(i + 2, 4);
                switch (code) {
                  case "0000":
                    str += "\\0";
                    break;
                  case "0007":
                    str += "\\a";
                    break;
                  case "000b":
                    str += "\\v";
                    break;
                  case "001b":
                    str += "\\e";
                    break;
                  case "0085":
                    str += "\\N";
                    break;
                  case "00a0":
                    str += "\\_";
                    break;
                  case "2028":
                    str += "\\L";
                    break;
                  case "2029":
                    str += "\\P";
                    break;
                  default:
                    if (code.substr(0, 2) === "00")
                      str += "\\x" + code.substr(2);
                    else
                      str += json.substr(i, 6);
                }
                i += 5;
                start = i + 1;
              }
              break;
            case "n":
              if (implicitKey || json[i + 2] === '"' || json.length < minMultiLineLength) {
                i += 1;
              } else {
                str += json.slice(start, i) + "\n\n";
                while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== '"') {
                  str += "\n";
                  i += 2;
                }
                str += indent;
                if (json[i + 2] === " ")
                  str += "\\";
                i += 1;
                start = i + 1;
              }
              break;
            default:
              i += 1;
          }
      }
      str = start ? str + json.slice(start) : json;
      return implicitKey ? str : foldFlowLines.foldFlowLines(str, indent, foldFlowLines.FOLD_QUOTED, getFoldOptions(ctx, false));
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
      const str = value.replace(/\n+/g, `$&
${indent}`);
      if (actualString) {
        const test = (tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str);
        const { compat, tags } = ctx.doc.schema;
        if (tags.some(test) || compat?.some(test))
          return quotedString(value, ctx);
      }
      return implicitKey ? str : foldFlowLines.foldFlowLines(str, indent, foldFlowLines.FOLD_FLOW, getFoldOptions(ctx, false));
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
      const str = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : identity.isScalar(node) ? stringifyString.stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
      if (!props)
        return str;
      return identity.isScalar(node) || str[0] === "{" || str[0] === "[" ? `${props} ${str}` : `${props}
${ctx.indent}${str}`;
    }
    exports.createStringifyContext = createStringifyContext;
    exports.stringify = stringify;
  }
});

// node_modules/yaml/dist/stringify/stringifyPair.js
var require_stringifyPair = __commonJS({
  "node_modules/yaml/dist/stringify/stringifyPair.js"(exports) {
    "use strict";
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
      let str = stringify.stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
      if (!explicitKey && !ctx.inFlow && str.length > 1024) {
        if (simpleKeys)
          throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
        explicitKey = true;
      }
      if (ctx.inFlow) {
        if (allNullValues || value == null) {
          if (keyCommentDone && onComment)
            onComment();
          return str === "" ? "?" : explicitKey ? `? ${str}` : str;
        }
      } else if (allNullValues && !simpleKeys || value == null && explicitKey) {
        str = `? ${str}`;
        if (keyComment && !keyCommentDone) {
          str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
        } else if (chompKeep && onChompKeep)
          onChompKeep();
        return str;
      }
      if (keyCommentDone)
        keyComment = null;
      if (explicitKey) {
        if (keyComment)
          str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
        str = `? ${str}
${indent}:`;
      } else {
        str = `${str}:`;
        if (keyComment)
          str += stringifyComment.lineComment(str, ctx.indent, commentString(keyComment));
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
        ctx.indentAtStart = str.length + 1;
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
      str += ws + valueStr;
      if (ctx.inFlow) {
        if (valueCommentDone && onComment)
          onComment();
      } else if (valueComment && !valueCommentDone) {
        str += stringifyComment.lineComment(str, ctx.indent, commentString(valueComment));
      } else if (chompKeep && onChompKeep) {
        onChompKeep();
      }
      return str;
    }
    exports.stringifyPair = stringifyPair;
  }
});

// node_modules/yaml/dist/log.js
var require_log = __commonJS({
  "node_modules/yaml/dist/log.js"(exports) {
    "use strict";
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
        let str2 = stringify.stringify(item, itemCtx, () => comment2 = null, () => chompKeep = true);
        if (comment2)
          str2 += stringifyComment.lineComment(str2, itemIndent, commentString(comment2));
        if (chompKeep && comment2)
          chompKeep = false;
        lines.push(blockItemPrefix + str2);
      }
      let str;
      if (lines.length === 0) {
        str = flowChars.start + flowChars.end;
      } else {
        str = lines[0];
        for (let i = 1; i < lines.length; ++i) {
          const line = lines[i];
          str += line ? `
${indent}${line}` : "\n";
        }
      }
      if (comment) {
        str += "\n" + stringifyComment.indentComment(commentString(comment), indent);
        if (onComment)
          onComment();
      } else if (chompKeep && onChompKeep)
        onChompKeep();
      return str;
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
        let str = stringify.stringify(item, itemCtx, () => comment = null);
        reqNewline || (reqNewline = lines.length > linesAtValue || str.includes("\n"));
        if (i < items.length - 1) {
          str += ",";
        } else if (ctx.options.trailingComma) {
          if (ctx.options.lineWidth > 0) {
            reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str.length + 2) > ctx.options.lineWidth);
          }
          if (reqNewline) {
            str += ",";
          }
        }
        if (comment)
          str += stringifyComment.lineComment(str, itemIndent, commentString(comment));
        lines.push(str);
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
          let str = start;
          for (const line of lines)
            str += line ? `
${indentStep}${indent}${line}` : "\n";
          return `${str}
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
    var stringifyString = require_stringifyString();
    var string = {
      identify: (value) => typeof value === "string",
      default: true,
      tag: "tag:yaml.org,2002:str",
      resolve: (str) => str,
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
    var Scalar = require_Scalar();
    var boolTag = {
      identify: (value) => typeof value === "boolean",
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
      resolve: (str) => new Scalar.Scalar(str[0] === "t" || str[0] === "T"),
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
    var Scalar = require_Scalar();
    var stringifyNumber = require_stringifyNumber();
    var floatNaN = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "EXP",
      test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
      resolve: (str) => parseFloat(str),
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
      resolve(str) {
        const node = new Scalar.Scalar(parseFloat(str));
        const dot = str.indexOf(".");
        if (dot !== -1 && str[str.length - 1] === "0")
          node.minFractionDigits = str.length - dot - 1;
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
    var stringifyNumber = require_stringifyNumber();
    var intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
    var intResolve = (str, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str.substring(offset), radix);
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
      resolve: (str, _onError, opt) => intResolve(str, 2, 8, opt),
      stringify: (node) => intStringify(node, 8, "0o")
    };
    var int = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      test: /^[-+]?[0-9]+$/,
      resolve: (str, _onError, opt) => intResolve(str, 0, 10, opt),
      stringify: stringifyNumber.stringifyNumber
    };
    var intHex = {
      identify: (value) => intIdentify(value) && value >= 0,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "HEX",
      test: /^0x[0-9a-fA-F]+$/,
      resolve: (str, _onError, opt) => intResolve(str, 2, 16, opt),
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
        resolve: (str) => str,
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
        resolve: (str) => str === "true",
        stringify: stringifyJSON
      },
      {
        identify: intIdentify,
        default: true,
        tag: "tag:yaml.org,2002:int",
        test: /^-?(?:0|[1-9][0-9]*)$/,
        resolve: (str, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str, 10),
        stringify: ({ value }) => intIdentify(value) ? value.toString() : JSON.stringify(value)
      },
      {
        identify: (value) => typeof value === "number",
        default: true,
        tag: "tag:yaml.org,2002:float",
        test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
        resolve: (str) => parseFloat(str),
        stringify: stringifyJSON
      }
    ];
    var jsonError = {
      default: true,
      tag: "",
      test: /^/,
      resolve(str, onError) {
        onError(`Unresolved plain scalar ${JSON.stringify(str)}`);
        return str;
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
          const str = atob(src.replace(/[\n\r]/g, ""));
          const buffer = new Uint8Array(str.length);
          for (let i = 0; i < str.length; ++i)
            buffer[i] = str.charCodeAt(i);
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
        let str;
        if (typeof node_buffer.Buffer === "function") {
          str = buf instanceof node_buffer.Buffer ? buf.toString("base64") : node_buffer.Buffer.from(buf.buffer).toString("base64");
        } else if (typeof btoa === "function") {
          let s = "";
          for (let i = 0; i < buf.length; ++i)
            s += String.fromCharCode(buf[i]);
          str = btoa(s);
        } else {
          throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
        }
        type ?? (type = Scalar.Scalar.BLOCK_LITERAL);
        if (type !== Scalar.Scalar.QUOTE_DOUBLE) {
          const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
          const n = Math.ceil(str.length / lineWidth);
          const lines = new Array(n);
          for (let i = 0, o = 0; i < n; ++i, o += lineWidth) {
            lines[i] = str.substr(o, lineWidth);
          }
          str = lines.join(type === Scalar.Scalar.BLOCK_LITERAL ? "\n" : " ");
        }
        return stringifyString.stringifyString({ comment, type, value: str }, ctx, onComment, onChompKeep);
      }
    };
    exports.binary = binary;
  }
});

// node_modules/yaml/dist/schema/yaml-1.1/pairs.js
var require_pairs = __commonJS({
  "node_modules/yaml/dist/schema/yaml-1.1/pairs.js"(exports) {
    "use strict";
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
    var Scalar = require_Scalar();
    var stringifyNumber = require_stringifyNumber();
    var floatNaN = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
      resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
      stringify: stringifyNumber.stringifyNumber
    };
    var floatExp = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "EXP",
      test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
      resolve: (str) => parseFloat(str.replace(/_/g, "")),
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
      resolve(str) {
        const node = new Scalar.Scalar(parseFloat(str.replace(/_/g, "")));
        const dot = str.indexOf(".");
        if (dot !== -1) {
          const f = str.substring(dot + 1).replace(/_/g, "");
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
    var stringifyNumber = require_stringifyNumber();
    var intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
    function intResolve(str, offset, radix, { intAsBigInt }) {
      const sign = str[0];
      if (sign === "-" || sign === "+")
        offset += 1;
      str = str.substring(offset).replace(/_/g, "");
      if (intAsBigInt) {
        switch (radix) {
          case 2:
            str = `0b${str}`;
            break;
          case 8:
            str = `0o${str}`;
            break;
          case 16:
            str = `0x${str}`;
            break;
        }
        const n2 = BigInt(str);
        return sign === "-" ? BigInt(-1) * n2 : n2;
      }
      const n = parseInt(str, radix);
      return sign === "-" ? -1 * n : n;
    }
    function intStringify(node, radix, prefix) {
      const { value } = node;
      if (intIdentify(value)) {
        const str = value.toString(radix);
        return value < 0 ? "-" + prefix + str.substr(1) : prefix + str;
      }
      return stringifyNumber.stringifyNumber(node);
    }
    var intBin = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "BIN",
      test: /^[-+]?0b[0-1_]+$/,
      resolve: (str, _onError, opt) => intResolve(str, 2, 2, opt),
      stringify: (node) => intStringify(node, 2, "0b")
    };
    var intOct = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "OCT",
      test: /^[-+]?0[0-7_]+$/,
      resolve: (str, _onError, opt) => intResolve(str, 1, 8, opt),
      stringify: (node) => intStringify(node, 8, "0")
    };
    var int = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      test: /^[-+]?[0-9][0-9_]*$/,
      resolve: (str, _onError, opt) => intResolve(str, 0, 10, opt),
      stringify: stringifyNumber.stringifyNumber
    };
    var intHex = {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      format: "HEX",
      test: /^[-+]?0x[0-9a-fA-F_]+$/,
      resolve: (str, _onError, opt) => intResolve(str, 2, 16, opt),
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
    var stringifyNumber = require_stringifyNumber();
    function parseSexagesimal(str, asBigInt) {
      const sign = str[0];
      const parts = sign === "-" || sign === "+" ? str.substring(1) : str;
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
      resolve: (str, _onError, { intAsBigInt }) => parseSexagesimal(str, intAsBigInt),
      stringify: stringifySexagesimal
    };
    var floatTime = {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      format: "TIME",
      test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
      resolve: (str) => parseSexagesimal(str, false),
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
      resolve(str) {
        const match = str.match(timestamp.test);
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
    var {
      REGEX_BACKSLASH,
      REGEX_REMOVE_BACKSLASH,
      REGEX_SPECIAL_CHARS,
      REGEX_SPECIAL_CHARS_GLOBAL
    } = require_constants();
    exports.isObject = (val) => val !== null && typeof val === "object" && !Array.isArray(val);
    exports.hasRegexChars = (str) => REGEX_SPECIAL_CHARS.test(str);
    exports.isRegexChar = (str) => str.length === 1 && exports.hasRegexChars(str);
    exports.escapeRegex = (str) => str.replace(REGEX_SPECIAL_CHARS_GLOBAL, "\\$1");
    exports.toPosixSlashes = (str) => str.replace(REGEX_BACKSLASH, "/");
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
    exports.removeBackslashes = (str) => {
      return str.replace(REGEX_REMOVE_BACKSLASH, (match) => {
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
      let str = input;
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
      const peek = () => str.charCodeAt(index + 1);
      const advance = () => {
        prev = code;
        return str.charCodeAt(++index);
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
      let base = str;
      let prefix = "";
      let glob = "";
      if (start > 0) {
        prefix = str.slice(0, start);
        str = str.slice(start);
        lastIndex -= start;
      }
      if (base && isGlob === true && lastIndex > 0) {
        base = str.slice(0, lastIndex);
        glob = str.slice(lastIndex);
      } else if (isGlob === true) {
        base = "";
        glob = str;
      } else {
        base = str;
      }
      if (base && base !== "" && base !== "/" && base !== str) {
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
      const create = (str) => {
        switch (str) {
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
            const match = /^(.*?)\.(\w+)$/.exec(str);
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
    var scan = require_scan();
    var parse = require_parse();
    var utils = require_utils();
    var constants = require_constants();
    var isObject = (val) => val && typeof val === "object" && !Array.isArray(val);
    var picomatch2 = (glob, options, returnState = false) => {
      if (Array.isArray(glob)) {
        const fns = glob.map((input) => picomatch2(input, options, returnState));
        const arrayMatcher = (str) => {
          for (const isMatch of fns) {
            const state2 = isMatch(str);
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
    picomatch2.isMatch = (str, patterns, options) => picomatch2(patterns, options)(str);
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
import { mkdirSync as mkdirSync6, writeFileSync as writeFileSync5 } from "node:fs";
import { homedir as homedir7 } from "node:os";
import { join as join14 } from "node:path";

// src/adapters/sqlite/store.ts
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// src/adapters/fs/path.ts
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
function defaultV1StateDir() {
  const override = process.env["OWLGATE_STATE_DIR"]?.trim();
  return override || join(homedir(), ".local", "state", "owlgate");
}
function defaultV1DbPath() {
  const override = process.env["OWLGATE_V1_DB_PATH"]?.trim();
  return override || join(defaultV1StateDir(), "owlgate.v1.sqlite");
}
var SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cases (
  case_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('reviewer','oracle')),
  kind TEXT NOT NULL,
  repo TEXT NOT NULL,
  branch TEXT,
  worktree_path TEXT NOT NULL,
  status TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 0,
  base_sha TEXT,
  last_reviewed_sha TEXT,
  plan_path TEXT,
  plan_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rounds (
  case_id TEXT NOT NULL REFERENCES cases(case_id),
  round INTEGER NOT NULL,
  head_sha TEXT,
  trigger TEXT NOT NULL,
  rule_index INTEGER,
  reason TEXT NOT NULL,
  agent TEXT,
  model TEXT,
  effort TEXT,
  family TEXT,
  cli_version TEXT,
  prompt_hash TEXT,
  orca_run_id TEXT,
  orca_task_id TEXT,
  orca_dispatch_id TEXT,
  terminal_handle TEXT,
  session_id TEXT,
  result TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  PRIMARY KEY (case_id, round)
);

CREATE TABLE IF NOT EXISTS findings (
  case_id TEXT NOT NULL,
  finding_id TEXT NOT NULL,
  first_round INTEGER NOT NULL,
  last_round INTEGER NOT NULL,
  severity TEXT NOT NULL,
  file TEXT,
  line INTEGER,
  claim TEXT NOT NULL,
  acceptance_criteria TEXT,
  status TEXT NOT NULL,
  dispute TEXT,
  ruling_reason TEXT,
  PRIMARY KEY (case_id, finding_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cases_repo_branch ON cases(repo, branch, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_rounds_head_sha ON rounds(head_sha);
`;
function mapCaseRow(row) {
  return {
    caseId: String(row["case_id"]),
    role: row["role"],
    kind: row["kind"],
    repo: String(row["repo"]),
    branch: row["branch"] == null ? null : String(row["branch"]),
    worktreePath: String(row["worktree_path"]),
    status: row["status"],
    round: Number(row["round"]),
    baseSha: row["base_sha"] == null ? null : String(row["base_sha"]),
    lastReviewedSha: row["last_reviewed_sha"] == null ? null : String(row["last_reviewed_sha"]),
    planPath: row["plan_path"] == null ? null : String(row["plan_path"]),
    planHash: row["plan_hash"] == null ? null : String(row["plan_hash"]),
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"])
  };
}
function mapRoundRow(row) {
  return {
    caseId: String(row["case_id"]),
    round: Number(row["round"]),
    headSha: row["head_sha"] == null ? null : String(row["head_sha"]),
    trigger: row["trigger"],
    ruleIndex: row["rule_index"] == null ? null : Number(row["rule_index"]),
    reason: String(row["reason"]),
    agent: row["agent"] == null ? null : String(row["agent"]),
    model: row["model"] == null ? null : String(row["model"]),
    effort: row["effort"] == null ? null : String(row["effort"]),
    family: row["family"] == null ? null : String(row["family"]),
    cliVersion: row["cli_version"] == null ? null : String(row["cli_version"]),
    promptHash: row["prompt_hash"] == null ? null : String(row["prompt_hash"]),
    orcaRunId: row["orca_run_id"] == null ? null : String(row["orca_run_id"]),
    orcaTaskId: row["orca_task_id"] == null ? null : String(row["orca_task_id"]),
    orcaDispatchId: row["orca_dispatch_id"] == null ? null : String(row["orca_dispatch_id"]),
    terminalHandle: row["terminal_handle"] == null ? null : String(row["terminal_handle"]),
    sessionId: row["session_id"] == null ? null : String(row["session_id"]),
    result: row["result"] == null ? null : String(row["result"]),
    startedAt: String(row["started_at"]),
    endedAt: row["ended_at"] == null ? null : String(row["ended_at"])
  };
}
function mapFindingRow(row) {
  return {
    caseId: String(row["case_id"]),
    findingId: String(row["finding_id"]),
    firstRound: Number(row["first_round"]),
    lastRound: Number(row["last_round"]),
    severity: row["severity"],
    file: row["file"] == null ? null : String(row["file"]),
    line: row["line"] == null ? null : Number(row["line"]),
    claim: String(row["claim"]),
    acceptanceCriteria: row["acceptance_criteria"] == null ? null : String(row["acceptance_criteria"]),
    status: row["status"],
    dispute: row["dispute"] == null ? null : String(row["dispute"]),
    rulingReason: row["ruling_reason"] == null ? null : String(row["ruling_reason"])
  };
}
var SqliteV1Store = class {
  db;
  constructor(dbPath = defaultV1DbPath()) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA foreign_keys = ON;");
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
      const msg = err instanceof Error ? err.message : String(err);
      if (!/duplicate column name/i.test(msg)) throw err;
    }
  }
  upsertCase(record) {
    this.db.prepare(
      `INSERT INTO cases (
          case_id, role, kind, repo, branch, worktree_path, status, round,
          base_sha, last_reviewed_sha, plan_path, plan_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(case_id) DO UPDATE SET
          role = excluded.role,
          kind = excluded.kind,
          repo = excluded.repo,
          branch = excluded.branch,
          worktree_path = excluded.worktree_path,
          status = excluded.status,
          round = excluded.round,
          base_sha = excluded.base_sha,
          last_reviewed_sha = excluded.last_reviewed_sha,
          plan_path = excluded.plan_path,
          plan_hash = excluded.plan_hash,
          updated_at = excluded.updated_at`
    ).run(
      record.caseId,
      record.role,
      record.kind,
      record.repo,
      record.branch,
      normalizeWorktreePath(record.worktreePath),
      record.status,
      record.round,
      record.baseSha,
      record.lastReviewedSha,
      record.planPath,
      record.planHash,
      record.createdAt,
      record.updatedAt
    );
  }
  getCase(caseId) {
    const row = this.db.prepare("SELECT * FROM cases WHERE case_id = ?").get(caseId);
    return row ? mapCaseRow(row) : null;
  }
  findLatestCase(filter) {
    const list = this.listCases({ ...filter, limit: 1 });
    return list[0] ?? null;
  }
  listCases(filter = {}) {
    const clauses = [];
    const params = [];
    if (filter.role) {
      clauses.push("role = ?");
      params.push(filter.role);
    }
    if (filter.kind) {
      clauses.push("kind = ?");
      params.push(filter.kind);
    }
    if (filter.repo) {
      clauses.push("repo = ?");
      params.push(filter.repo);
    }
    if (filter.branch) {
      clauses.push("branch = ?");
      params.push(filter.branch);
    }
    if (filter.worktreePath) {
      clauses.push("worktree_path = ?");
      params.push(normalizeWorktreePath(filter.worktreePath));
    }
    if (filter.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter.sinceIso) {
      clauses.push("updated_at >= ?");
      params.push(filter.sinceIso);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filter.limit ? `LIMIT ${Math.max(1, Math.floor(filter.limit))}` : "";
    const rows = this.db.prepare(`SELECT * FROM cases ${where} ORDER BY updated_at DESC, rowid DESC ${limit}`).all(...params);
    return rows.map(mapCaseRow);
  }
  findByShaOrCaseId(ref) {
    const direct = this.getCase(ref);
    if (direct) {
      const rounds = this.listRounds(direct.caseId);
      return { caseRecord: direct, round: rounds[rounds.length - 1] ?? null };
    }
    const roundRow = this.db.prepare(
      `SELECT * FROM rounds WHERE head_sha = ? OR head_sha LIKE ? ORDER BY started_at DESC, round DESC LIMIT 1`
    ).get(ref, `${ref}%`);
    if (roundRow) {
      const r = mapRoundRow(roundRow);
      const c = this.getCase(r.caseId);
      if (c) return { caseRecord: c, round: r };
    }
    const caseRow = this.db.prepare(
      `SELECT * FROM cases WHERE last_reviewed_sha = ? OR last_reviewed_sha LIKE ? ORDER BY updated_at DESC LIMIT 1`
    ).get(ref, `${ref}%`);
    if (caseRow) {
      const c = mapCaseRow(caseRow);
      const rounds = this.listRounds(c.caseId);
      return { caseRecord: c, round: rounds[rounds.length - 1] ?? null };
    }
    return null;
  }
  upsertRound(record) {
    this.db.prepare(
      `INSERT INTO rounds (
          case_id, round, head_sha, trigger, rule_index, reason,
          agent, model, effort, family, cli_version, prompt_hash,
          orca_run_id, orca_task_id, orca_dispatch_id,
          terminal_handle, session_id, result, started_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(case_id, round) DO UPDATE SET
          head_sha = excluded.head_sha,
          trigger = excluded.trigger,
          rule_index = excluded.rule_index,
          reason = excluded.reason,
          agent = excluded.agent,
          model = excluded.model,
          effort = excluded.effort,
          family = excluded.family,
          cli_version = COALESCE(excluded.cli_version, rounds.cli_version),
          prompt_hash = COALESCE(excluded.prompt_hash, rounds.prompt_hash),
          orca_run_id = excluded.orca_run_id,
          orca_task_id = excluded.orca_task_id,
          orca_dispatch_id = excluded.orca_dispatch_id,
          terminal_handle = excluded.terminal_handle,
          session_id = excluded.session_id,
          result = excluded.result,
          started_at = excluded.started_at,
          ended_at = excluded.ended_at`
    ).run(
      record.caseId,
      record.round,
      record.headSha,
      record.trigger,
      record.ruleIndex,
      record.reason,
      record.agent,
      record.model,
      record.effort,
      record.family,
      record.cliVersion ?? null,
      record.promptHash ?? null,
      record.orcaRunId,
      record.orcaTaskId,
      record.orcaDispatchId,
      record.terminalHandle,
      record.sessionId,
      record.result,
      record.startedAt,
      record.endedAt
    );
  }
  getRound(caseId, round) {
    const row = this.db.prepare("SELECT * FROM rounds WHERE case_id = ? AND round = ?").get(caseId, round);
    return row ? mapRoundRow(row) : null;
  }
  listRounds(caseId) {
    const rows = this.db.prepare("SELECT * FROM rounds WHERE case_id = ? ORDER BY round ASC").all(caseId);
    return rows.map(mapRoundRow);
  }
  upsertFinding(record) {
    this.db.prepare(
      `INSERT INTO findings (
          case_id, finding_id, first_round, last_round, severity,
          file, line, claim, acceptance_criteria, status, dispute, ruling_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(case_id, finding_id) DO UPDATE SET
          last_round = excluded.last_round,
          severity = excluded.severity,
          file = excluded.file,
          line = excluded.line,
          claim = excluded.claim,
          acceptance_criteria = COALESCE(excluded.acceptance_criteria, findings.acceptance_criteria),
          status = excluded.status,
          dispute = excluded.dispute,
          ruling_reason = excluded.ruling_reason`
    ).run(
      record.caseId,
      record.findingId,
      record.firstRound,
      record.lastRound,
      record.severity,
      record.file,
      record.line,
      record.claim,
      record.acceptanceCriteria ?? null,
      record.status,
      record.dispute,
      record.rulingReason
    );
  }
  getFinding(caseId, findingId) {
    const row = this.db.prepare("SELECT * FROM findings WHERE case_id = ? AND finding_id = ?").get(caseId, findingId);
    return row ? mapFindingRow(row) : null;
  }
  listFindings(caseId, status) {
    const rows = status ? this.db.prepare("SELECT * FROM findings WHERE case_id = ? AND status = ? ORDER BY finding_id ASC").all(caseId, status) : this.db.prepare("SELECT * FROM findings WHERE case_id = ? ORDER BY finding_id ASC").all(caseId);
    return rows.map(mapFindingRow);
  }
  getSetting(key) {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    return row && typeof row.value === "string" ? row.value : null;
  }
  setSetting(key, value) {
    this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(key, value);
  }
  deleteSetting(key) {
    this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  }
  close() {
    this.db.close();
  }
};

// src/contracts/validators.generated.mjs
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
var schema15 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/policy-overlay.schema.json", "title": "OwlGatePolicyOverlay", "type": "object", "additionalProperties": false, "properties": { "version": { "const": 1 }, "enforce": { "type": "boolean" }, "cross_family": { "type": "object", "additionalProperties": false, "properties": { "reviewer": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "oracle": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] } } }, "roles": { "type": "object", "additionalProperties": false, "properties": { "oracle": { "type": "array", "items": { "$ref": "#/definitions/OverlayRoleCandidate" } }, "reviewer": { "type": "array", "items": { "$ref": "#/definitions/OverlayRoleCandidate" } } } }, "review": { "type": "object", "additionalProperties": false, "properties": { "reviewer_family": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "arbitrate_after": { "type": "integer", "minimum": 1 }, "max_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_tokens": { "type": "integer", "minimum": 1 }, "timeout_minutes": { "type": "integer", "minimum": 1 } } }, "oracle": { "type": "object", "additionalProperties": false, "properties": { "plan_max_rounds": { "type": "integer", "minimum": 1 } } }, "rules": { "type": "array", "minItems": 1, "items": { "$ref": "#/definitions/OverlayPolicyRule" } } }, "definitions": { "OverlayRoleCandidate": { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } }, "OverlayRuleCondition": { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } }, "OverlayRuleAction": { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } }, "OverlayConditionalPolicyRule": { "type": "object", "additionalProperties": false, "required": ["when", "then"], "properties": { "when": { "$ref": "#/definitions/OverlayRuleCondition" }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } }, "OverlayDefaultPolicyRule": { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/OverlayRuleAction" } } }, "OverlayPolicyRule": { "oneOf": [{ "$ref": "#/definitions/OverlayConditionalPolicyRule" }, { "$ref": "#/definitions/OverlayDefaultPolicyRule" }] } } };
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
      if (!(key0 === "version" || key0 === "enforce" || key0 === "cross_family" || key0 === "roles" || key0 === "review" || key0 === "oracle" || key0 === "rules")) {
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
          if (!(key5 === "reviewer_family" || key5 === "arbitrate_after" || key5 === "max_rounds" || key5 === "rotate_after_rounds" || key5 === "rotate_after_tokens" || key5 === "timeout_minutes")) {
            const err35 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err35];
            } else {
              vErrors.push(err35);
            }
            errors++;
          }
        }
        if (data18.reviewer_family !== void 0) {
          let data19 = data18.reviewer_family;
          if (typeof data19 !== "string") {
            const err36 = { instancePath: instancePath + "/review/reviewer_family", schemaPath: "#/properties/review/properties/reviewer_family/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err36];
            } else {
              vErrors.push(err36);
            }
            errors++;
          }
          if (!(data19 === "prefer_cross" || data19 === "require_cross" || data19 === "any")) {
            const err37 = { instancePath: instancePath + "/review/reviewer_family", schemaPath: "#/properties/review/properties/reviewer_family/enum", keyword: "enum", params: { allowedValues: schema15.properties.review.properties.reviewer_family.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err37];
            } else {
              vErrors.push(err37);
            }
            errors++;
          }
        }
        if (data18.arbitrate_after !== void 0) {
          let data20 = data18.arbitrate_after;
          if (!(typeof data20 == "number" && (!(data20 % 1) && !isNaN(data20)) && isFinite(data20))) {
            const err38 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err38];
            } else {
              vErrors.push(err38);
            }
            errors++;
          }
          if (typeof data20 == "number" && isFinite(data20)) {
            if (data20 < 1 || isNaN(data20)) {
              const err39 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err39];
              } else {
                vErrors.push(err39);
              }
              errors++;
            }
          }
        }
        if (data18.max_rounds !== void 0) {
          let data21 = data18.max_rounds;
          if (!(typeof data21 == "number" && (!(data21 % 1) && !isNaN(data21)) && isFinite(data21))) {
            const err40 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          }
          if (typeof data21 == "number" && isFinite(data21)) {
            if (data21 < 1 || isNaN(data21)) {
              const err41 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err41];
              } else {
                vErrors.push(err41);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_rounds !== void 0) {
          let data22 = data18.rotate_after_rounds;
          if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
            const err42 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err42];
            } else {
              vErrors.push(err42);
            }
            errors++;
          }
          if (typeof data22 == "number" && isFinite(data22)) {
            if (data22 < 1 || isNaN(data22)) {
              const err43 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err43];
              } else {
                vErrors.push(err43);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_tokens !== void 0) {
          let data23 = data18.rotate_after_tokens;
          if (!(typeof data23 == "number" && (!(data23 % 1) && !isNaN(data23)) && isFinite(data23))) {
            const err44 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err44];
            } else {
              vErrors.push(err44);
            }
            errors++;
          }
          if (typeof data23 == "number" && isFinite(data23)) {
            if (data23 < 1 || isNaN(data23)) {
              const err45 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err45];
              } else {
                vErrors.push(err45);
              }
              errors++;
            }
          }
        }
        if (data18.timeout_minutes !== void 0) {
          let data24 = data18.timeout_minutes;
          if (!(typeof data24 == "number" && (!(data24 % 1) && !isNaN(data24)) && isFinite(data24))) {
            const err46 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err46];
            } else {
              vErrors.push(err46);
            }
            errors++;
          }
          if (typeof data24 == "number" && isFinite(data24)) {
            if (data24 < 1 || isNaN(data24)) {
              const err47 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err47];
              } else {
                vErrors.push(err47);
              }
              errors++;
            }
          }
        }
      } else {
        const err48 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err48];
        } else {
          vErrors.push(err48);
        }
        errors++;
      }
    }
    if (data.oracle !== void 0) {
      let data25 = data.oracle;
      if (data25 && typeof data25 == "object" && !Array.isArray(data25)) {
        for (const key6 in data25) {
          if (!(key6 === "plan_max_rounds")) {
            const err49 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key6 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err49];
            } else {
              vErrors.push(err49);
            }
            errors++;
          }
        }
        if (data25.plan_max_rounds !== void 0) {
          let data26 = data25.plan_max_rounds;
          if (!(typeof data26 == "number" && (!(data26 % 1) && !isNaN(data26)) && isFinite(data26))) {
            const err50 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err50];
            } else {
              vErrors.push(err50);
            }
            errors++;
          }
          if (typeof data26 == "number" && isFinite(data26)) {
            if (data26 < 1 || isNaN(data26)) {
              const err51 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err51];
              } else {
                vErrors.push(err51);
              }
              errors++;
            }
          }
        }
      } else {
        const err52 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err52];
        } else {
          vErrors.push(err52);
        }
        errors++;
      }
    }
    if (data.rules !== void 0) {
      let data27 = data.rules;
      if (Array.isArray(data27)) {
        if (data27.length < 1) {
          const err53 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
          if (vErrors === null) {
            vErrors = [err53];
          } else {
            vErrors.push(err53);
          }
          errors++;
        }
        const len2 = data27.length;
        for (let i2 = 0; i2 < len2; i2++) {
          if (!validate13(data27[i2], { instancePath: instancePath + "/rules/" + i2, parentData: data27, parentDataProperty: i2, rootData })) {
            vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err54 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err54];
        } else {
          vErrors.push(err54);
        }
        errors++;
      }
    }
  } else {
    const err55 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err55];
    } else {
      vErrors.push(err55);
    }
    errors++;
  }
  validate12.errors = vErrors;
  return errors === 0;
}
var validateOwlGatePolicy = validate19;
var schema24 = { "$schema": "http://json-schema.org/draft-07/schema#", "$id": "https://owlgate.dev/schemas/policy.schema.json", "title": "OwlGatePolicy", "type": "object", "additionalProperties": false, "required": ["version", "roles", "rules"], "properties": { "version": { "const": 1 }, "enforce": { "type": "boolean" }, "cross_family": { "type": "object", "additionalProperties": false, "properties": { "reviewer": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "oracle": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] } } }, "roles": { "type": "object", "additionalProperties": false, "required": ["oracle", "reviewer"], "properties": { "oracle": { "type": "array", "items": { "$ref": "#/definitions/RoleCandidate" } }, "reviewer": { "type": "array", "items": { "$ref": "#/definitions/RoleCandidate" } } } }, "review": { "type": "object", "additionalProperties": false, "properties": { "reviewer_family": { "type": "string", "enum": ["prefer_cross", "require_cross", "any"] }, "arbitrate_after": { "type": "integer", "minimum": 1 }, "max_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_rounds": { "type": "integer", "minimum": 1 }, "rotate_after_tokens": { "type": "integer", "minimum": 1 }, "timeout_minutes": { "type": "integer", "minimum": 1 } } }, "oracle": { "type": "object", "additionalProperties": false, "properties": { "plan_max_rounds": { "type": "integer", "minimum": 1 } } }, "rules": { "type": "array", "minItems": 1, "items": { "$ref": "#/definitions/PolicyRule" } } }, "definitions": { "RoleCandidate": { "type": "object", "additionalProperties": false, "required": ["agent", "model"], "properties": { "agent": { "type": "string", "minLength": 1 }, "model": { "type": "string", "minLength": 1 }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "enabled": { "type": "boolean" } } }, "RuleCondition": { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }, "only": { "type": "boolean" }, "lines_changed": { "type": "string", "pattern": "^(>=|<=|==|>|<)\\s*\\d+$" }, "risk": { "type": "string", "enum": ["L0", "L1", "L2"] }, "event": { "type": "string", "enum": ["push", "pr_create", "pr_merge", "manual"] } }, "dependencies": { "only": ["paths"] } }, "RuleAction": { "type": "object", "additionalProperties": false, "required": ["action"], "properties": { "action": { "type": "string", "enum": ["review", "skip", "human"] }, "effort": { "type": "string", "enum": ["low", "medium", "high", "xhigh"] }, "model": { "type": "string", "minLength": 1 } } }, "ConditionalPolicyRule": { "type": "object", "additionalProperties": false, "required": ["when", "then"], "properties": { "when": { "$ref": "#/definitions/RuleCondition" }, "then": { "$ref": "#/definitions/RuleAction" } } }, "DefaultPolicyRule": { "type": "object", "additionalProperties": false, "required": ["default", "then"], "properties": { "default": { "enum": [null, true] }, "then": { "$ref": "#/definitions/RuleAction" } } }, "PolicyRule": { "oneOf": [{ "$ref": "#/definitions/ConditionalPolicyRule" }, { "$ref": "#/definitions/DefaultPolicyRule" }] } } };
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
      if (!(key0 === "version" || key0 === "enforce" || key0 === "cross_family" || key0 === "roles" || key0 === "review" || key0 === "oracle" || key0 === "rules")) {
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
            const err8 = { instancePath: instancePath + "/cross_family/reviewer", schemaPath: "#/properties/cross_family/properties/reviewer/enum", keyword: "enum", params: { allowedValues: schema24.properties.cross_family.properties.reviewer.enum }, message: "must be equal to one of the allowed values" };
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
            const err10 = { instancePath: instancePath + "/cross_family/oracle", schemaPath: "#/properties/cross_family/properties/oracle/enum", keyword: "enum", params: { allowedValues: schema24.properties.cross_family.properties.oracle.enum }, message: "must be equal to one of the allowed values" };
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
                    const err23 = { instancePath: instancePath + "/roles/oracle/" + i0 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema25.properties.effort.enum }, message: "must be equal to one of the allowed values" };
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
                    const err35 = { instancePath: instancePath + "/roles/reviewer/" + i1 + "/effort", schemaPath: "#/definitions/RoleCandidate/properties/effort/enum", keyword: "enum", params: { allowedValues: schema25.properties.effort.enum }, message: "must be equal to one of the allowed values" };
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
          if (!(key5 === "reviewer_family" || key5 === "arbitrate_after" || key5 === "max_rounds" || key5 === "rotate_after_rounds" || key5 === "rotate_after_tokens" || key5 === "timeout_minutes")) {
            const err40 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err40];
            } else {
              vErrors.push(err40);
            }
            errors++;
          }
        }
        if (data18.reviewer_family !== void 0) {
          let data19 = data18.reviewer_family;
          if (typeof data19 !== "string") {
            const err41 = { instancePath: instancePath + "/review/reviewer_family", schemaPath: "#/properties/review/properties/reviewer_family/type", keyword: "type", params: { type: "string" }, message: "must be string" };
            if (vErrors === null) {
              vErrors = [err41];
            } else {
              vErrors.push(err41);
            }
            errors++;
          }
          if (!(data19 === "prefer_cross" || data19 === "require_cross" || data19 === "any")) {
            const err42 = { instancePath: instancePath + "/review/reviewer_family", schemaPath: "#/properties/review/properties/reviewer_family/enum", keyword: "enum", params: { allowedValues: schema24.properties.review.properties.reviewer_family.enum }, message: "must be equal to one of the allowed values" };
            if (vErrors === null) {
              vErrors = [err42];
            } else {
              vErrors.push(err42);
            }
            errors++;
          }
        }
        if (data18.arbitrate_after !== void 0) {
          let data20 = data18.arbitrate_after;
          if (!(typeof data20 == "number" && (!(data20 % 1) && !isNaN(data20)) && isFinite(data20))) {
            const err43 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err43];
            } else {
              vErrors.push(err43);
            }
            errors++;
          }
          if (typeof data20 == "number" && isFinite(data20)) {
            if (data20 < 1 || isNaN(data20)) {
              const err44 = { instancePath: instancePath + "/review/arbitrate_after", schemaPath: "#/properties/review/properties/arbitrate_after/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err44];
              } else {
                vErrors.push(err44);
              }
              errors++;
            }
          }
        }
        if (data18.max_rounds !== void 0) {
          let data21 = data18.max_rounds;
          if (!(typeof data21 == "number" && (!(data21 % 1) && !isNaN(data21)) && isFinite(data21))) {
            const err45 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err45];
            } else {
              vErrors.push(err45);
            }
            errors++;
          }
          if (typeof data21 == "number" && isFinite(data21)) {
            if (data21 < 1 || isNaN(data21)) {
              const err46 = { instancePath: instancePath + "/review/max_rounds", schemaPath: "#/properties/review/properties/max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err46];
              } else {
                vErrors.push(err46);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_rounds !== void 0) {
          let data22 = data18.rotate_after_rounds;
          if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
            const err47 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err47];
            } else {
              vErrors.push(err47);
            }
            errors++;
          }
          if (typeof data22 == "number" && isFinite(data22)) {
            if (data22 < 1 || isNaN(data22)) {
              const err48 = { instancePath: instancePath + "/review/rotate_after_rounds", schemaPath: "#/properties/review/properties/rotate_after_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err48];
              } else {
                vErrors.push(err48);
              }
              errors++;
            }
          }
        }
        if (data18.rotate_after_tokens !== void 0) {
          let data23 = data18.rotate_after_tokens;
          if (!(typeof data23 == "number" && (!(data23 % 1) && !isNaN(data23)) && isFinite(data23))) {
            const err49 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err49];
            } else {
              vErrors.push(err49);
            }
            errors++;
          }
          if (typeof data23 == "number" && isFinite(data23)) {
            if (data23 < 1 || isNaN(data23)) {
              const err50 = { instancePath: instancePath + "/review/rotate_after_tokens", schemaPath: "#/properties/review/properties/rotate_after_tokens/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err50];
              } else {
                vErrors.push(err50);
              }
              errors++;
            }
          }
        }
        if (data18.timeout_minutes !== void 0) {
          let data24 = data18.timeout_minutes;
          if (!(typeof data24 == "number" && (!(data24 % 1) && !isNaN(data24)) && isFinite(data24))) {
            const err51 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err51];
            } else {
              vErrors.push(err51);
            }
            errors++;
          }
          if (typeof data24 == "number" && isFinite(data24)) {
            if (data24 < 1 || isNaN(data24)) {
              const err52 = { instancePath: instancePath + "/review/timeout_minutes", schemaPath: "#/properties/review/properties/timeout_minutes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err52];
              } else {
                vErrors.push(err52);
              }
              errors++;
            }
          }
        }
      } else {
        const err53 = { instancePath: instancePath + "/review", schemaPath: "#/properties/review/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err53];
        } else {
          vErrors.push(err53);
        }
        errors++;
      }
    }
    if (data.oracle !== void 0) {
      let data25 = data.oracle;
      if (data25 && typeof data25 == "object" && !Array.isArray(data25)) {
        for (const key6 in data25) {
          if (!(key6 === "plan_max_rounds")) {
            const err54 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key6 }, message: "must NOT have additional properties" };
            if (vErrors === null) {
              vErrors = [err54];
            } else {
              vErrors.push(err54);
            }
            errors++;
          }
        }
        if (data25.plan_max_rounds !== void 0) {
          let data26 = data25.plan_max_rounds;
          if (!(typeof data26 == "number" && (!(data26 % 1) && !isNaN(data26)) && isFinite(data26))) {
            const err55 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/type", keyword: "type", params: { type: "integer" }, message: "must be integer" };
            if (vErrors === null) {
              vErrors = [err55];
            } else {
              vErrors.push(err55);
            }
            errors++;
          }
          if (typeof data26 == "number" && isFinite(data26)) {
            if (data26 < 1 || isNaN(data26)) {
              const err56 = { instancePath: instancePath + "/oracle/plan_max_rounds", schemaPath: "#/properties/oracle/properties/plan_max_rounds/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 }, message: "must be >= 1" };
              if (vErrors === null) {
                vErrors = [err56];
              } else {
                vErrors.push(err56);
              }
              errors++;
            }
          }
        }
      } else {
        const err57 = { instancePath: instancePath + "/oracle", schemaPath: "#/properties/oracle/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
          vErrors = [err57];
        } else {
          vErrors.push(err57);
        }
        errors++;
      }
    }
    if (data.rules !== void 0) {
      let data27 = data.rules;
      if (Array.isArray(data27)) {
        if (data27.length < 1) {
          const err58 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
          if (vErrors === null) {
            vErrors = [err58];
          } else {
            vErrors.push(err58);
          }
          errors++;
        }
        const len2 = data27.length;
        for (let i2 = 0; i2 < len2; i2++) {
          if (!validate20(data27[i2], { instancePath: instancePath + "/rules/" + i2, parentData: data27, parentDataProperty: i2, rootData })) {
            vErrors = vErrors === null ? validate20.errors : vErrors.concat(validate20.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err59 = { instancePath: instancePath + "/rules", schemaPath: "#/properties/rules/type", keyword: "type", params: { type: "array" }, message: "must be array" };
        if (vErrors === null) {
          vErrors = [err59];
        } else {
          vErrors.push(err59);
        }
        errors++;
      }
    }
  } else {
    const err60 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
    if (vErrors === null) {
      vErrors = [err60];
    } else {
      vErrors.push(err60);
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

// src/kernel/assert-never.ts
function assertNever(value, context = "unexpected value") {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}

// src/kernel/guidance.ts
var SUPPORTED_GUIDANCE_AGENTS = [
  "claude",
  "antigravity",
  "codex"
];
var OWLGATE_GUIDANCE_HOOK_KEY = "owlgate-guidance";
var OWLGATE_GUIDANCE_TIMEOUT_SEC = 5;
var CODEX_INERT_CMD_POSIX = ": # owlgate-guidance-removed";
var CODEX_INERT_CMD_WIN32 = "rem owlgate-guidance-removed";
var OWLGATE_REMIND_MARKER_RE = /owlgate(?:(?:\.bundle)?\.mjs')? remind --client /;
var OWLGATE_REMOVED_MARKER = "owlgate-guidance-removed";
function isSupportedGuidanceAgent(id) {
  return id === "claude" || id === "antigravity" || id === "codex";
}
function normalizeGuidanceAgentId(raw) {
  const lower = raw.trim().toLowerCase();
  if (lower === "agy" || lower === "antigravity") return "antigravity";
  return lower;
}
var POSIX_SAFE_QUOTED_PATH_RE = /^\/[^'\\\u0000-\u001f\u007f]*$/;
function isPosixSafeLauncherPath(p) {
  return POSIX_SAFE_QUOTED_PATH_RE.test(p);
}
function buildGuidanceHookCommand(client, event, platform, launcher) {
  if (launcher && platform !== "win32") {
    if (!isPosixSafeLauncherPath(launcher.interp) || !isPosixSafeLauncherPath(launcher.entry) || !launcher.path.split(":").every((d) => isPosixSafeLauncherPath(d))) {
      throw new Error("launcher paths must be absolute and free of quotes, backslashes and control characters");
    }
    const env = `${launcher.electron ? "ELECTRON_RUN_AS_NODE=1 " : ""}PATH='${launcher.path}' `;
    const run = `${env}'${launcher.interp}' '${launcher.entry}' remind --client ${client} --event ${event}`;
    return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { [ -x '${launcher.interp}' ] && [ -f '${launcher.entry}' ] && ${run} || printf '{}\\n'; }`;
  }
  const baseCmd = `owlgate remind --client ${client} --event ${event}`;
  if (platform === "win32") {
    if (client === "agy") {
      return `if "%OWLGATE_ACTIVE%"=="1" (echo {}) else (where owlgate >nul 2>nul && ${baseCmd} || echo {})`;
    }
    return baseCmd;
  }
  return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { command -v owlgate >/dev/null 2>&1 && ${baseCmd} || printf '{}\\n'; }`;
}
function isActiveOwlgateHookCommand(cmd) {
  return typeof cmd === "string" && OWLGATE_REMIND_MARKER_RE.test(cmd);
}
function isRemovedOwlgateHookCommand(cmd) {
  return typeof cmd === "string" && cmd.includes(OWLGATE_REMOVED_MARKER);
}
function isAnyOwlgateHookCommand(cmd) {
  return isActiveOwlgateHookCommand(cmd) || isRemovedOwlgateHookCommand(cmd);
}
function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}
function cloneJson(v) {
  return JSON.parse(JSON.stringify(v));
}
function groupContainsPredicate(group, pred) {
  if (!isPlainObject(group)) return false;
  const hooks = group["hooks"];
  if (!Array.isArray(hooks)) return false;
  return hooks.some((h) => isPlainObject(h) && pred(h["command"]));
}
function inspectAntigravityHooks(raw) {
  if (!isPlainObject(raw)) return { installed: false };
  const entry = raw[OWLGATE_GUIDANCE_HOOK_KEY];
  if (!isPlainObject(entry) || entry["enabled"] === false) return { installed: false };
  const ss = entry["SessionStart"];
  const pi = entry["PreInvocation"];
  const hasSs = Array.isArray(ss) && ss.some((h) => isPlainObject(h) && isActiveOwlgateHookCommand(h["command"]));
  const hasPi = Array.isArray(pi) && pi.some((h) => isPlainObject(h) && isActiveOwlgateHookCommand(h["command"]));
  return { installed: hasSs && hasPi };
}
function mergeAntigravityHooks(raw, platform) {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  next[OWLGATE_GUIDANCE_HOOK_KEY] = {
    SessionStart: [
      {
        type: "command",
        command: buildGuidanceHookCommand("agy", "session_start", platform),
        timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC
      }
    ],
    PreInvocation: [
      {
        type: "command",
        command: buildGuidanceHookCommand("agy", "turn_start", platform),
        timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC
      }
    ]
  };
  return next;
}
function removeAntigravityHooks(raw) {
  if (!isPlainObject(raw)) return { next: {}, changed: false };
  if (!(OWLGATE_GUIDANCE_HOOK_KEY in raw)) return { next: cloneJson(raw), changed: false };
  const next = cloneJson(raw);
  delete next[OWLGATE_GUIDANCE_HOOK_KEY];
  return { next, changed: true };
}
var CLAUDE_HOOK_SPECS = [
  { eventKey: "SessionStart", event: "session_start" },
  { eventKey: "UserPromptSubmit", event: "turn_start" }
];
function inspectClaudeSettingsHooks(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false };
  const hooksObj = raw["hooks"];
  for (const spec of CLAUDE_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups) || !groups.some((g) => groupContainsPredicate(g, isActiveOwlgateHookCommand))) {
      return { installed: false };
    }
  }
  return { installed: true };
}
function mergeClaudeSettingsHooks(raw, platform) {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  const hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of CLAUDE_HOOK_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...hooksObj[spec.eventKey]] : [];
    const newHandler = {
      type: "command",
      command: buildGuidanceHookCommand("claude", spec.event, platform),
      timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC
    };
    const idx = existing.findIndex((g) => groupContainsPredicate(g, isAnyOwlgateHookCommand));
    if (idx >= 0) {
      const group = existing[idx];
      const origHooks = Array.isArray(group["hooks"]) ? group["hooks"] : [];
      let replaced = false;
      const updatedHooks = [];
      for (const h of origHooks) {
        if (isPlainObject(h) && isAnyOwlgateHookCommand(h["command"])) {
          if (!replaced) {
            updatedHooks.push(newHandler);
            replaced = true;
          }
        } else {
          updatedHooks.push(h);
        }
      }
      if (!replaced) updatedHooks.push(newHandler);
      existing[idx] = { ...group, hooks: updatedHooks };
    } else {
      existing.push({ hooks: [newHandler] });
    }
    hooksObj[spec.eventKey] = existing;
  }
  next["hooks"] = hooksObj;
  return next;
}
function removeClaudeSettingsHooks(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) {
    return { next: isPlainObject(raw) ? cloneJson(raw) : {}, changed: false };
  }
  const next = cloneJson(raw);
  const hooksObj = next["hooks"];
  let changed = false;
  for (const spec of CLAUDE_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const filtered = [];
    for (const group of groups) {
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) {
        filtered.push(group);
        continue;
      }
      const origHooks = group["hooks"];
      const keptHooks = origHooks.filter((h) => !(isPlainObject(h) && isAnyOwlgateHookCommand(h["command"])));
      if (keptHooks.length !== origHooks.length) {
        changed = true;
        if (keptHooks.length > 0) {
          filtered.push({ ...group, hooks: keptHooks });
        }
      } else {
        filtered.push(group);
      }
    }
    if (filtered.length === 0) {
      delete hooksObj[spec.eventKey];
    } else {
      hooksObj[spec.eventKey] = filtered;
    }
  }
  return { next, changed };
}
function sortKeysDeep(v) {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (isPlainObject(v)) {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeysDeep(v[k]);
    return out;
  }
  return v;
}
function codexHookIdentity(trustEvent, group, handler) {
  const rawTimeout = typeof handler["timeout"] === "number" ? handler["timeout"] : 600;
  const h = {
    type: typeof handler["type"] === "string" ? handler["type"] : "command",
    command: handler["command"],
    timeout: Math.max(1, rawTimeout),
    async: handler["async"] === true
  };
  if (typeof handler["statusMessage"] === "string") h["statusMessage"] = handler["statusMessage"];
  const identity = { event_name: trustEvent, hooks: [h] };
  if (trustEvent === "session_start" && typeof group["matcher"] === "string") {
    identity["matcher"] = group["matcher"];
  }
  return JSON.stringify(sortKeysDeep(identity));
}
var CODEX_HOOK_SPECS = [
  { eventKey: "SessionStart", trustEvent: "session_start", event: "session_start" },
  { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", event: "turn_start" }
];
function inspectCodexHooks(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) {
    return { installed: false, slots: [] };
  }
  const hooksObj = raw["hooks"];
  const slots = [];
  let matchedEvents = 0;
  for (const spec of CODEX_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    let foundEvent = false;
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const group = groups[gIdx];
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) continue;
      const handlers = group["hooks"];
      for (let hIdx = 0; hIdx < handlers.length; hIdx++) {
        const h = handlers[hIdx];
        if (isPlainObject(h) && isActiveOwlgateHookCommand(h["command"])) {
          slots.push({
            eventKey: spec.eventKey,
            trustEvent: spec.trustEvent,
            groupIdx: gIdx,
            hookIdx: hIdx,
            identity: codexHookIdentity(spec.trustEvent, group, h)
          });
          foundEvent = true;
        }
      }
    }
    if (foundEvent) matchedEvents += 1;
  }
  return { installed: matchedEvents === CODEX_HOOK_SPECS.length, slots };
}
function mergeCodexHooksWithSlots(raw, platform, launcher) {
  const slots = [];
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  const hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of CODEX_HOOK_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...hooksObj[spec.eventKey]] : [];
    const newHandler = {
      type: "command",
      command: buildGuidanceHookCommand("codex", spec.event, platform, launcher),
      timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
      statusMessage: "OwlGate guidance"
    };
    let groupIdx;
    let hookIdx;
    const idx = existing.findIndex((g) => groupContainsPredicate(g, isAnyOwlgateHookCommand));
    if (idx >= 0) {
      const group = existing[idx];
      const origHooks = Array.isArray(group["hooks"]) ? [...group["hooks"]] : [];
      const activeIdx = origHooks.findIndex((h) => isPlainObject(h) && isActiveOwlgateHookCommand(h["command"]));
      const targetIdx = activeIdx >= 0 ? activeIdx : origHooks.findIndex((h) => isPlainObject(h) && isRemovedOwlgateHookCommand(h["command"]));
      if (targetIdx >= 0) {
        origHooks[targetIdx] = newHandler;
        hookIdx = targetIdx;
      } else {
        origHooks.push(newHandler);
        hookIdx = origHooks.length - 1;
      }
      existing[idx] = { ...group, hooks: origHooks };
      groupIdx = idx;
    } else {
      existing.push({ hooks: [newHandler] });
      groupIdx = existing.length - 1;
      hookIdx = 0;
    }
    hooksObj[spec.eventKey] = existing;
    slots.push({
      eventKey: spec.eventKey,
      trustEvent: spec.trustEvent,
      groupIdx,
      hookIdx,
      identity: codexHookIdentity(spec.trustEvent, existing[groupIdx], newHandler)
    });
  }
  next["hooks"] = hooksObj;
  return { next, slots };
}
function removeCodexHooks(raw, platform) {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) {
    return { next: isPlainObject(raw) ? cloneJson(raw) : {}, changed: false, preservedInertSlots: 0 };
  }
  const next = cloneJson(raw);
  const hooksObj = next["hooks"];
  let changed = false;
  let preservedInertSlots = 0;
  const inertCmd = platform === "win32" ? CODEX_INERT_CMD_WIN32 : CODEX_INERT_CMD_POSIX;
  const inertHandler = {
    type: "command",
    command: inertCmd,
    timeout: 1,
    statusMessage: "OwlGate guidance (removed)"
  };
  for (const spec of CODEX_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const arr = [...groups];
    for (let i = 0; i < arr.length; i++) {
      const group = arr[i];
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) continue;
      const origHooks = group["hooks"];
      let groupMutated = false;
      const updatedHooks = origHooks.map((h) => {
        if (isPlainObject(h) && isActiveOwlgateHookCommand(h["command"])) {
          changed = true;
          groupMutated = true;
          return { ...inertHandler };
        }
        return h;
      });
      const hasSibling = updatedHooks.some((h) => !(isPlainObject(h) && isAnyOwlgateHookCommand(h["command"])));
      if (hasSibling) {
        while (updatedHooks.length > 0 && isPlainObject(updatedHooks[updatedHooks.length - 1]) && isRemovedOwlgateHookCommand(updatedHooks[updatedHooks.length - 1]["command"])) {
          updatedHooks.pop();
          changed = true;
          groupMutated = true;
        }
      }
      if (groupMutated) {
        arr[i] = { ...group, hooks: updatedHooks };
      }
    }
    const isInertOnlyGroup = (g) => {
      if (!isPlainObject(g) || !Array.isArray(g["hooks"])) return false;
      const hs = g["hooks"];
      return hs.length > 0 && hs.every((h) => isPlainObject(h) && isRemovedOwlgateHookCommand(h["command"]));
    };
    while (arr.length > 0 && isInertOnlyGroup(arr[arr.length - 1])) {
      arr.pop();
      changed = true;
    }
    for (const g of arr) {
      if (!isPlainObject(g) || !Array.isArray(g["hooks"])) continue;
      for (const h of g["hooks"]) {
        if (isPlainObject(h) && isRemovedOwlgateHookCommand(h["command"])) {
          preservedInertSlots += 1;
        }
      }
    }
    if (arr.length === 0) {
      delete hooksObj[spec.eventKey];
    } else {
      hooksObj[spec.eventKey] = arr;
    }
  }
  return { next, changed, preservedInertSlots };
}
function unescapeTomlBasicString(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const nxt = raw[i + 1];
      if (nxt === "\\" || nxt === '"') {
        out += nxt;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}
function parseCodexHookTrustState(tomlText) {
  const out = /* @__PURE__ */ new Map();
  let currentKey = null;
  let enabled;
  let trustedHash;
  const flush = () => {
    if (currentKey !== null) {
      out.set(currentKey, {
        ...enabled !== void 0 ? { enabled } : {},
        ...trustedHash !== void 0 ? { trustedHash } : {}
      });
    }
  };
  for (const rawLine of tomlText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("[")) {
      flush();
      currentKey = null;
      enabled = void 0;
      trustedHash = void 0;
      const basicMatch = trimmed.match(/^\[\s*hooks\.state\."((?:[^"\\]|\\.)+)"\s*\](?:\s*#.*)?$/);
      if (basicMatch?.[1]) {
        currentKey = unescapeTomlBasicString(basicMatch[1]);
        continue;
      }
      const literalMatch = trimmed.match(/^\[\s*hooks\.state\.'([^']+)'\s*\](?:\s*#.*)?$/);
      if (literalMatch?.[1]) currentKey = literalMatch[1];
      continue;
    }
    if (currentKey !== null) {
      const en = trimmed.match(/^(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?:\s*#.*)?$/);
      if (en) {
        enabled = en[1] === "true";
        continue;
      }
      const th = trimmed.match(/^(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"([^"\\]*)"|'([^']*)')(?:\s*#.*)?$/);
      if (th) trustedHash = th[1] ?? th[2];
    }
  }
  flush();
  return out;
}
function formatCodexTrustReceipt(r) {
  const lines = [];
  const allDisabled = r.disabled.length > 0 && r.confirmed.length === 0 && r.unresolved.length === 0 && r.persistedOnly.length === 0;
  if (r.state === "granted") lines.push(`Codex \u94A9\u5B50\u5DF2\u81EA\u52A8\u4FE1\u4EFB${r.configPath ? `\uFF1A${r.configPath}` : ""}`);
  else if (r.state === "unchanged" && !allDisabled) lines.push("Codex \u94A9\u5B50\u5DF2\u5904\u4E8E\u4FE1\u4EFB\u72B6\u6001");
  else if (r.state === "skipped") lines.push(`Codex \u81EA\u52A8\u4FE1\u4EFB\u672A\u6267\u884C\uFF08${r.reason ?? "\u672A\u77E5\u539F\u56E0"}\uFF09\uFF0C\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u786E\u8BA4\u4FE1\u4EFB`);
  else if (r.state === "unconfirmed") {
    lines.push(`Codex \u81EA\u52A8\u4FE1\u4EFB\u672A\u80FD\u786E\u8BA4\uFF08${r.reason ?? "\u590D\u67E5\u672A\u901A\u8FC7"}\uFF09\uFF0C\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u68C0\u67E5`);
    for (const k of r.persistedOnly) lines.push(`  \u5DF2\u5199\u5165\u4F46\u672A\u786E\u8BA4\uFF1A${k}`);
    for (const k of r.unresolved) lines.push(`  \u672A\u786E\u8BA4\uFF1A${k}`);
  }
  for (const k of r.disabled) lines.push(`Codex \u94A9\u5B50\u88AB\u663E\u5F0F\u7981\u7528\uFF0C\u672A\u81EA\u52A8\u542F\u7528\uFF1A${k}`);
  return lines;
}
function guidanceActionMessage(label, receipt, warnings) {
  const detail = receipt ? formatCodexTrustReceipt(receipt).join("\uFF1B") : warnings[0] ?? "";
  return detail ? `${label}\uFF08${detail}\uFF09` : label;
}
function parseCodexTrustReceipt(raw) {
  if (!isPlainObject(raw)) return null;
  const state = raw["state"];
  if (state !== "skipped" && state !== "unchanged" && state !== "granted" && state !== "unconfirmed") return null;
  const strs = (v) => Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
  const confirmed = strs(raw["confirmed"]);
  const disabled = strs(raw["disabled"]);
  const unresolved = strs(raw["unresolved"]);
  const persistedOnly = strs(raw["persistedOnly"]);
  if (!confirmed || !disabled || !unresolved || !persistedOnly) return null;
  return {
    state,
    ...typeof raw["reason"] === "string" ? { reason: raw["reason"] } : {},
    ...typeof raw["configPath"] === "string" ? { configPath: raw["configPath"] } : {},
    confirmed,
    disabled,
    unresolved,
    persistedOnly
  };
}
function codexSlotsTrust(hooksJsonPath, slots, state, hashOf) {
  if (slots.length === 0) return "untrusted";
  let allTrusted = true;
  for (const slot of slots) {
    const entry = state.get(`${hooksJsonPath}:${slot.trustEvent}:${slot.groupIdx}:${slot.hookIdx}`);
    if (entry?.enabled === false) return "disabled";
    if (entry?.trustedHash !== hashOf(slot.identity)) allTrusted = false;
  }
  return allTrusted ? "trusted" : "untrusted";
}
function summarizeAgentGuidanceStatus(input) {
  const id = normalizeGuidanceAgentId(input.id);
  const supported = isSupportedGuidanceAgent(id);
  if (!supported) {
    return {
      id,
      name: input.name,
      supported: false,
      state: "unsupported",
      reason: "\u8BE5 Agent \u6682\u4E0D\u652F\u6301\u81EA\u52A8\u63D0\u9192\uFF08\u53EF\u914D\u5408\u5168\u5C40 owlgate Skill \u4E0E\u63A8\u9001\u9632\u7EBF\u4F7F\u7528\uFF09",
      actionHint: null,
      configPaths: []
    };
  }
  const paths = input.configPaths;
  const installedCount = paths.filter((p) => p.installed).length;
  if (paths.length === 0 || installedCount === 0) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "not_installed",
      reason: "\u5C1A\u672A\u6302\u8F7D OwlGate \u81EA\u52A8\u63D0\u9192\u94A9\u5B50",
      actionHint: `\u8FD0\u884C owlgate guidance install --agent ${id}`,
      configPaths: paths
    };
  }
  if (installedCount < paths.length) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "partial",
      reason: `\u5DF2\u6709 ${installedCount}/${paths.length} \u4E2A\u914D\u7F6E\u6587\u4EF6\u6302\u8F7D\u94A9\u5B50\uFF0C\u90E8\u5206\u914D\u7F6E\u526F\u672C\u7F3A\u5931`,
      actionHint: `\u70B9\u51FB\u300C\u8865\u9F50\u300D\u6216\u8FD0\u884C owlgate guidance install --agent ${id}`,
      configPaths: paths
    };
  }
  if (id === "codex" && paths.some((p) => p.disabled === true)) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "disabled_by_user",
      reason: "Codex \u4E2D OwlGate \u94A9\u5B50\u88AB\u663E\u5F0F\u7981\u7528\uFF08enabled = false\uFF09\uFF0C\u672A\u81EA\u52A8\u542F\u7528",
      actionHint: "\u5982\u9700\u542F\u7528\uFF0C\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u542F\u7528 OwlGate \u94A9\u5B50",
      configPaths: paths
    };
  }
  if (id === "codex" && paths.some((p) => p.trusted === false)) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "needs_trust",
      reason: "\u5DF2\u5199\u5165 Codex \u94A9\u5B50\uFF0C\u7B49\u5F85\u7528\u6237\u9996\u6B21\u786E\u8BA4\u4FE1\u4EFB",
      actionHint: "\u8BF7\u5728 Codex \u4E2D\u8FD0\u884C /hooks \u786E\u8BA4\u4FE1\u4EFB OwlGate \u94A9\u5B50",
      configPaths: paths
    };
  }
  if (!input.guidanceEnabled) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "paused_by_switch",
      reason: "\u94A9\u5B50\u5DF2\u5B89\u88C5\uFF0C\u4F46\u5168\u5C40\u63D0\u9192\u5F00\u5173\u5DF2\u5173\u95ED",
      actionHint: "\u6253\u5F00\u300C\u542F\u7528\u81EA\u52A8\u63D0\u9192\u300D\u5F00\u5173\u6216\u8FD0\u884C owlgate guidance on",
      configPaths: paths
    };
  }
  return {
    id,
    name: input.name,
    supported: true,
    state: "active",
    reason: "\u5DF2\u751F\u6548\uFF08\u4F1A\u8BDD\u542F\u52A8\u3001\u538B\u7F29\u540E\u4E0E\u6BCF\u8F6E\u5F00\u59CB\u6309\u9700\u63D0\u9192\uFF09",
    actionHint: null,
    configPaths: paths
  };
}

// src/kernel/hook-match.ts
function splitShellSegments(command) {
  const segments = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escaped = true;
      cur += ch;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      cur += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === ";" || ch === "\n" || ch === "|") {
        segments.push(cur);
        cur = "";
        if (ch === "|" && command[i + 1] === "|") i += 1;
        continue;
      }
      if (ch === "&" && command[i + 1] === "&") {
        segments.push(cur);
        cur = "";
        i += 1;
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0) {
    segments.push(cur);
  }
  return segments;
}
function tokenizeSegment(segment) {
  const tokens = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && /\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}
function basenameOf(token) {
  const normalized = token.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return (idx === -1 ? normalized : normalized.slice(idx + 1)).toLowerCase();
}
var GIT_VALUE_FLAGS = /* @__PURE__ */ new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
var ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
function matchSegment(segment) {
  const trimmed = segment.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const tokens = tokenizeSegment(trimmed);
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (ENV_ASSIGN_RE.test(tok)) {
      i += 1;
      continue;
    }
    const base = basenameOf(tok);
    if (base === "env" || base === "command" || base === "exec") {
      i += 1;
      while (i < tokens.length && (tokens[i].startsWith("-") || ENV_ASSIGN_RE.test(tokens[i]))) {
        i += 1;
      }
      continue;
    }
    break;
  }
  const cmdToken = tokens[i];
  if (!cmdToken) return null;
  const cmd = basenameOf(cmdToken);
  i += 1;
  if (cmd === "git" || cmd === "git.exe") {
    while (i < tokens.length) {
      const tok = tokens[i];
      if (tok === "--") {
        i += 1;
        break;
      }
      if (GIT_VALUE_FLAGS.has(tok)) {
        i += 2;
        continue;
      }
      if (tok.startsWith("-")) {
        i += 1;
        continue;
      }
      break;
    }
    const sub = tokens[i]?.toLowerCase();
    if (sub === "push") {
      return { event: "push", matched: "git push" };
    }
    return null;
  }
  if (cmd === "gh" || cmd === "gh.exe") {
    while (i < tokens.length && tokens[i].startsWith("-")) {
      i += 1;
    }
    const sub1 = tokens[i]?.toLowerCase();
    if (sub1 !== "pr") return null;
    i += 1;
    while (i < tokens.length && tokens[i].startsWith("-")) {
      i += 1;
    }
    const sub2 = tokens[i]?.toLowerCase();
    if (sub2 === "create") return { event: "pr_create", matched: "gh pr create" };
    if (sub2 === "merge") return { event: "pr_merge", matched: "gh pr merge" };
    return null;
  }
  return null;
}
function matchGatedShellCommand(command) {
  if (!command.trim()) return null;
  for (const segment of splitShellSegments(command)) {
    const hit = matchSegment(segment);
    if (hit) return hit;
  }
  return null;
}

// src/kernel/model-family.ts
var SUPPORTED_GATE_AGENTS = ["claude", "codex", "antigravity", "opencode"];
var SUPPORTED_GATE_AGENT_SET = new Set(SUPPORTED_GATE_AGENTS);
function isSupportedGateAgent(agent) {
  return SUPPORTED_GATE_AGENT_SET.has(agent);
}
var FAMILY_PREFIXES = [
  { prefix: "claude-fable-", family: "claude" },
  { prefix: "claude-", family: "claude" },
  { prefix: "anthropic", family: "claude" },
  { prefix: "opus", family: "claude" },
  { prefix: "sonnet", family: "claude" },
  { prefix: "haiku", family: "claude" },
  { prefix: "fable", family: "claude" },
  { prefix: "gpt-", family: "openai" },
  { prefix: "o1-", family: "openai" },
  { prefix: "o3-", family: "openai" },
  { prefix: "o4-", family: "openai" },
  { prefix: "codex", family: "openai" },
  { prefix: "openai", family: "openai" },
  { prefix: "gemini-", family: "gemini" },
  { prefix: "google", family: "gemini" },
  { prefix: "deepseek-", family: "deepseek" }
].sort((a, b) => b.prefix.length - a.prefix.length);
var OPAQUE_ROUTER_SEGMENTS = /* @__PURE__ */ new Set([
  "group",
  "auto",
  "default",
  "best",
  "router",
  "fallback",
  "free",
  "nitro",
  "floor"
]);
function inferModelFamily(modelId) {
  const withoutVariant = (modelId.trim().toLowerCase().split("#")[0] ?? "").trim();
  if (!withoutVariant) return "unknown";
  const segments = withoutVariant.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((s) => OPAQUE_ROUTER_SEGMENTS.has(s))) {
    return "unknown";
  }
  const leaf = segments[segments.length - 1];
  const subTokens = leaf.split(".").filter(Boolean);
  for (let j = subTokens.length - 1; j >= 0; j -= 1) {
    const tok = subTokens[j];
    for (const entry of FAMILY_PREFIXES) {
      if (tok.startsWith(entry.prefix)) {
        return entry.family;
      }
    }
  }
  for (const entry of FAMILY_PREFIXES) {
    if (leaf.startsWith(entry.prefix)) {
      return entry.family;
    }
  }
  if (segments.length > 1) return "unknown";
  const firstToken = leaf.split(/[-:_]/)[0];
  return firstToken && firstToken.length > 0 && !OPAQUE_ROUTER_SEGMENTS.has(firstToken) ? firstToken : "unknown";
}
function isProvenCrossFamily(authorFamily, reviewerFamily) {
  if (!authorFamily || authorFamily === "unknown") return false;
  if (!reviewerFamily || reviewerFamily === "unknown") return false;
  return reviewerFamily !== authorFamily;
}

// src/kernel/policy.ts
var DEFAULT_CROSS_FAMILY_CONFIG = {
  reviewer: "prefer_cross",
  oracle: "prefer_cross"
};
var DEFAULT_REVIEW_CONFIG = {
  reviewer_family: "prefer_cross",
  arbitrate_after: 3,
  max_rounds: 6,
  rotate_after_rounds: 3,
  rotate_after_tokens: 4e5,
  timeout_minutes: 30
};
function resolveCrossFamilyConfig(policy) {
  return {
    reviewer: policy.cross_family?.reviewer ?? policy.review?.reviewer_family ?? DEFAULT_CROSS_FAMILY_CONFIG.reviewer,
    oracle: policy.cross_family?.oracle ?? DEFAULT_CROSS_FAMILY_CONFIG.oracle
  };
}
function resolveReviewConfig(policy) {
  const r = policy.review;
  return {
    reviewer_family: resolveCrossFamilyConfig(policy).reviewer,
    arbitrate_after: r?.arbitrate_after ?? DEFAULT_REVIEW_CONFIG.arbitrate_after,
    max_rounds: r?.max_rounds ?? DEFAULT_REVIEW_CONFIG.max_rounds,
    rotate_after_rounds: r?.rotate_after_rounds ?? DEFAULT_REVIEW_CONFIG.rotate_after_rounds,
    rotate_after_tokens: r?.rotate_after_tokens ?? DEFAULT_REVIEW_CONFIG.rotate_after_tokens,
    timeout_minutes: r?.timeout_minutes ?? DEFAULT_REVIEW_CONFIG.timeout_minutes
  };
}
function inferAuthorFamily(agent, model) {
  if (model && model.trim().length > 0) {
    const fam = inferModelFamily(model);
    return fam === "unknown" ? null : fam;
  }
  const norm = agent?.trim().toLowerCase();
  if (norm === "claude") return "claude";
  if (norm === "codex") return "openai";
  return null;
}
function evaluateLinesChanged(expr, totalLines) {
  const m = /^(>=|<=|==|>|<)\s*(\d+)$/.exec(expr.trim());
  if (!m) return false;
  const threshold = Number.parseInt(m[2], 10);
  if (m[1] === ">") return totalLines > threshold;
  if (m[1] === ">=") return totalLines >= threshold;
  if (m[1] === "<") return totalLines < threshold;
  if (m[1] === "<=") return totalLines <= threshold;
  return m[1] === "==" ? totalLines === threshold : false;
}
var GENERATED_BASENAMES = /* @__PURE__ */ new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "cargo.lock",
  "go.sum",
  "gemfile.lock",
  "poetry.lock",
  "composer.lock"
]);
var GENERATED_SUFFIXES = [
  ".bundle.mjs",
  ".bundle.cjs",
  ".bundle.js",
  ".generated.ts",
  ".generated.js",
  ".generated.mjs",
  ".min.js",
  ".min.css",
  ".js.map",
  ".mjs.map",
  ".css.map"
];
function isGeneratedArtifactPath(filePath) {
  const normalized = normalizePath(filePath).toLowerCase();
  const slashIdx = normalized.lastIndexOf("/");
  const base = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
  if (GENERATED_BASENAMES.has(base)) return true;
  return GENERATED_SUFFIXES.some((suffix) => base.endsWith(suffix));
}
function totalLinesChanged(files) {
  return files.reduce((sum, f) => sum + f.added + f.deleted, 0);
}
function sourceLinesChanged(files) {
  const nonGenerated = files.filter((f) => !isGeneratedArtifactPath(f.path));
  const counted = nonGenerated.length > 0 ? nonGenerated : files;
  return totalLinesChanged(counted);
}
function normalizePath(p) {
  return p.replace(/^\/+/, "").replace(/\\/g, "/");
}
function matchesCondition(cond, input, totalLines, glob) {
  if (cond.risk !== void 0 && input.risk !== cond.risk) {
    return false;
  }
  if (cond.event !== void 0 && input.event !== cond.event) {
    return false;
  }
  if (cond.lines_changed !== void 0 && !evaluateLinesChanged(cond.lines_changed, totalLines)) {
    return false;
  }
  if (cond.paths !== void 0) {
    const patterns = cond.paths;
    const matchesFile = (filePath) => {
      const normalized = normalizePath(filePath);
      return patterns.some((pattern) => glob.match(pattern, normalized));
    };
    if (cond.only === true) {
      if (input.changedFiles.length === 0) return false;
      if (!input.changedFiles.every((f) => matchesFile(f.path))) return false;
    } else {
      if (!input.changedFiles.some((f) => matchesFile(f.path))) return false;
    }
  }
  return true;
}
function describeRule(rule, ruleIndex) {
  if ("default" in rule) {
    return `\u547D\u4E2D\u9ED8\u8BA4\u89C4\u5219 #${ruleIndex}`;
  }
  const parts = [];
  if (rule.when.risk) parts.push(`risk=${rule.when.risk}`);
  if (rule.when.event) parts.push(`event=${rule.when.event}`);
  if (rule.when.paths) {
    parts.push(`paths=${JSON.stringify(rule.when.paths)}${rule.when.only ? "(only)" : ""}`);
  }
  if (rule.when.lines_changed) parts.push(`lines_changed ${rule.when.lines_changed}`);
  return `\u547D\u4E2D\u89C4\u5219 #${ruleIndex}\uFF08${parts.join(", ")}\uFF09`;
}
function normalizeFamily(value) {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 && trimmed !== "unknown" ? trimmed : null;
}
function pickModel(candidates, available, excludeFamily, defaultEffort = "high", overrideEffort) {
  const excluded = (Array.isArray(excludeFamily) ? excludeFamily : excludeFamily !== null ? [excludeFamily] : []).map((f) => normalizeFamily(f)).filter((f) => f !== null);
  for (const candidate of candidates) {
    if (candidate.enabled === false) continue;
    const found = available.find(
      (a) => a.agent === candidate.agent && a.model === candidate.model
    );
    if (!found) continue;
    const family = found.family && found.family.trim().length > 0 ? found.family.trim().toLowerCase() : inferModelFamily(candidate.model);
    if (excluded.length > 0 && excluded.some((ex) => !isProvenCrossFamily(ex, family))) {
      continue;
    }
    const effort = overrideEffort ?? candidate.effort ?? defaultEffort;
    const crossFamily = excluded.length === 0 ? null : isProvenCrossFamily(excluded[0], family);
    return {
      agent: candidate.agent,
      model: candidate.model,
      effort,
      family,
      crossFamily
    };
  }
  return null;
}
function shouldReuseSession(policy, reviewState, selected) {
  if (!reviewState || !reviewState.reviewerAlive || reviewState.round <= 0) {
    return false;
  }
  if (selected && (reviewState.agent && reviewState.agent !== selected.agent || reviewState.model && reviewState.model !== selected.model)) {
    return false;
  }
  const cfg = resolveReviewConfig(policy);
  if (reviewState.round >= cfg.rotate_after_rounds) {
    return false;
  }
  if (reviewState.totalTokens !== null && reviewState.totalTokens >= cfg.rotate_after_tokens) {
    return false;
  }
  return true;
}
function decide(policy, input, glob) {
  if (input.risk === "L2") {
    const l2Idx = policy.rules.findIndex(
      (r) => "when" in r && r.when.risk === "L2" && r.when.paths === void 0 && r.when.lines_changed === void 0 && (r.when.event === void 0 || r.when.event === input.event) && r.then.action === "human"
    );
    return {
      action: "human",
      ruleIndex: l2Idx,
      reason: l2Idx >= 0 ? describeRule(policy.rules[l2Idx], l2Idx) : "\u786E\u5B9A\u6027\u98CE\u9669\u4E3A L2\uFF0C\u5185\u6838\u5F3A\u5236\u8F6C\u4EBA\u5DE5\u5904\u7406\uFF08\u4E0D\u53D7\u89C4\u5219\u987A\u5E8F\u5F71\u54CD\uFF09"
    };
  }
  const rawLines = totalLinesChanged(input.changedFiles);
  const nonGeneratedLines = sourceLinesChanged(input.changedFiles);
  const matchFirstRule = (lines) => {
    for (let i = 0; i < policy.rules.length; i++) {
      const rule = policy.rules[i];
      if ("default" in rule) {
        return { rule, index: i };
      }
      if (matchesCondition(rule.when, input, lines, glob)) {
        return { rule, index: i };
      }
    }
    return null;
  };
  const rawMatch = matchFirstRule(rawLines);
  let effectiveMatch = rawMatch;
  const rawAction = rawMatch?.rule.then.action ?? "review";
  if (rawAction === "review" && nonGeneratedLines !== rawLines) {
    const sourceMatch = matchFirstRule(nonGeneratedLines);
    if (sourceMatch === null || sourceMatch.rule.then.action === "review") {
      effectiveMatch = sourceMatch;
    }
  }
  const matchedRule = effectiveMatch?.rule ?? null;
  const ruleIndex = effectiveMatch?.index ?? -1;
  const thenAction = matchedRule?.then ?? { action: "review" };
  const baseReason = matchedRule ? describeRule(matchedRule, ruleIndex) : "\u672A\u547D\u4E2D\u663E\u5F0F\u89C4\u5219\uFF0C\u9ED8\u8BA4\u6267\u884C\u5BA1\u67E5";
  switch (thenAction.action) {
    case "skip":
      return { action: "skip", reason: baseReason, ruleIndex };
    case "human":
      return { action: "human", reason: baseReason, ruleIndex };
    case "review": {
      const cfg = resolveReviewConfig(policy);
      const candidates = thenAction.model !== void 0 ? policy.roles.reviewer.filter((c) => c.model === thenAction.model) : policy.roles.reviewer;
      if (thenAction.model !== void 0 && candidates.length > 0 && candidates.every((c) => c.enabled === false)) {
        return {
          action: "no_model",
          role: "reviewer",
          ruleIndex,
          reason: `${baseReason}\uFF1B\u89C4\u5219\u6307\u5B9A\u6A21\u578B ${thenAction.model} \u5DF2\u7981\u7528\uFF08enabled: false\uFF09`
        };
      }
      const authorFamily = normalizeFamily(input.authorFamily);
      const effortSuffix = (effort) => thenAction.effort !== void 0 ? `\uFF08\u89C4\u5219 #${ruleIndex} \u8986\u76D6\u6863\u4F4D\u4E3A ${effort}\uFF09` : `\uFF08\u6CBF\u7528\u5019\u9009\u6A21\u578B\u6863\u4F4D ${effort}\uFF09`;
      if (authorFamily === null) {
        const pick = pickModel(candidates, input.available, null, "high", thenAction.effort);
        if (!pick) {
          return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}\uFF1B\u4F5C\u8005\u5BB6\u65CF\u672A\u77E5\uFF0C\u4E14\u5019\u9009\u8868\u4E2D\u65E0\u53EF\u7528 Reviewer \u6A21\u578B` };
        }
        const reuseSession2 = shouldReuseSession(policy, input.reviewState, pick);
        return {
          action: "review",
          role: "reviewer",
          pick: { ...pick, crossFamily: null },
          reuseSession: reuseSession2,
          ruleIndex,
          reason: `${baseReason}\uFF1B\u4F5C\u8005\u5BB6\u65CF\u672A\u77E5\uFF0C\u6309\u5019\u9009\u987A\u5E8F\u9009\u7528 ${pick.agent}/${pick.model}${effortSuffix(pick.effort)}`
        };
      }
      if (cfg.reviewer_family === "any") {
        const pick = pickModel(candidates, input.available, null, "high", thenAction.effort);
        if (!pick) {
          return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}\uFF1B\u5019\u9009\u8868\u4E2D\u65E0\u53EF\u7528 Reviewer \u6A21\u578B` };
        }
        const reuseSession2 = shouldReuseSession(policy, input.reviewState, pick);
        return {
          action: "review",
          role: "reviewer",
          pick: { ...pick, crossFamily: isProvenCrossFamily(authorFamily, pick.family) },
          reuseSession: reuseSession2,
          ruleIndex,
          reason: `${baseReason}\uFF1Breviewer_family=any\uFF0C\u9009\u7528 ${pick.agent}/${pick.model}${effortSuffix(pick.effort)}`
        };
      }
      if (cfg.reviewer_family === "require_cross") {
        const pick = pickModel(candidates, input.available, authorFamily, "high", thenAction.effort);
        if (!pick) {
          return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}\uFF1Breviewer_family=require_cross\uFF0C\u65E0\u53EF\u7528\u8DE8\u5BB6\u65CF\u6A21\u578B\uFF08\u4F5C\u8005\u5BB6\u65CF\uFF1A${authorFamily}\uFF09` };
        }
        const reuseSession2 = shouldReuseSession(policy, input.reviewState, pick);
        return {
          action: "review",
          role: "reviewer",
          pick: { ...pick, crossFamily: true },
          reuseSession: reuseSession2,
          ruleIndex,
          reason: `${baseReason}\uFF1B\u8DE8\u5BB6\u65CF\u9009\u7528 ${pick.agent}/${pick.model}${effortSuffix(pick.effort)}`
        };
      }
      const crossPick = pickModel(candidates, input.available, authorFamily, "high", thenAction.effort);
      if (crossPick) {
        const reuseSession2 = shouldReuseSession(policy, input.reviewState, crossPick);
        return {
          action: "review",
          role: "reviewer",
          pick: { ...crossPick, crossFamily: true },
          reuseSession: reuseSession2,
          ruleIndex,
          reason: `${baseReason}\uFF1B\u4F18\u5148\u8DE8\u5BB6\u65CF\u9009\u7528 ${crossPick.agent}/${crossPick.model}${effortSuffix(crossPick.effort)}`
        };
      }
      const samePick = pickModel(candidates, input.available, null, "high", thenAction.effort);
      if (!samePick) {
        return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}\uFF1B\u5019\u9009\u8868\u4E2D\u65E0\u53EF\u7528 Reviewer \u6A21\u578B` };
      }
      const reuseSession = shouldReuseSession(policy, input.reviewState, samePick);
      return {
        action: "review",
        role: "reviewer",
        pick: { ...samePick, crossFamily: false },
        reuseSession,
        ruleIndex,
        reason: `${baseReason}\uFF1B\u65E0\u53EF\u7528\u8DE8\u5BB6\u65CF\u6A21\u578B\uFF0C\u5DF2\u7528\u540C\u5BB6\u65CF ${samePick.model}${effortSuffix(samePick.effort)}`
      };
    }
    default:
      return assertNever(thenAction.action, "unknown policy rule action");
  }
}

// src/kernel/review-loop.ts
var DEFAULT_WORKER_LIVENESS_MARGIN_MS = 5 * 6e4;

// src/kernel/risk.ts
var TIER_RANK = {
  L0: 0,
  L1: 1,
  L2: 2
};
var FAMILY_STRICTNESS = {
  any: 0,
  prefer_cross: 1,
  require_cross: 2
};
function hasL2HumanGuardRule(policy) {
  return policy.rules.some(
    (rule) => "when" in rule && rule.when.risk === "L2" && rule.then.action === "human" && rule.when.event === void 0 && rule.when.paths === void 0 && rule.when.lines_changed === void 0 && rule.when.only === void 0
  );
}
function parseLinesInterval(expr) {
  if (expr === void 0) return [0, Number.POSITIVE_INFINITY];
  const m = /^(<=|>=|==|<|>)\s*(\d+)$/.exec(expr.trim());
  if (!m) return null;
  const n = Number.parseInt(m[2], 10);
  switch (m[1]) {
    case "<":
      return [0, n - 1];
    case "<=":
      return [0, n];
    case ">":
      return [n + 1, Number.POSITIVE_INFINITY];
    case ">=":
      return [n, Number.POSITIVE_INFINITY];
    case "==":
      return [n, n];
    default:
      return null;
  }
}
function isLinesConditionSubset(prevExpr, nextExpr) {
  if (prevExpr === nextExpr) return true;
  const prev = parseLinesInterval(prevExpr);
  const next = parseLinesInterval(nextExpr);
  if (!prev || !next) return false;
  if (next[0] > next[1]) return true;
  return prev[0] <= next[0] && next[1] <= prev[1];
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
    } else if (pattern[i] === "*") {
      re += "[^/]*";
    } else if (pattern[i] === "?") {
      re += "[^/]";
    } else {
      re += pattern[i].replace(/[.+^$|()\\]/g, "\\$&");
    }
  }
  re += "$";
  return new RegExp(re).test(literal);
}
function isGlobPatternCovered(prevPattern, nextPattern, glob) {
  if (prevPattern === nextPattern) return true;
  if (nextPattern.includes("..") || /[{}()!|\\]/.test(nextPattern)) return false;
  if (prevPattern === "**") return true;
  if (!/[*?[\]]/.test(nextPattern)) {
    return glob ? glob.match(prevPattern, nextPattern) : matchesSimpleGlobLiteral(prevPattern, nextPattern);
  }
  if (prevPattern.endsWith("/**")) {
    const prefix = prevPattern.slice(0, -2);
    if (!/[*?[\]{}()!|\\]/.test(prefix) && nextPattern.startsWith(prefix)) {
      return true;
    }
  }
  if (prevPattern.startsWith("**/*")) {
    const ext = prevPattern.slice(4);
    if (ext.length > 0 && !/[*?[\]{}()!|\\/]/.test(ext) && nextPattern.endsWith(ext)) {
      return true;
    }
  }
  return false;
}
function isSkipRuleCovered(prev, next, glob) {
  if (prev.then.action !== "skip" || next.then.action !== "skip") return false;
  if ("default" in prev) return true;
  if (!("when" in prev) || !("when" in next)) return false;
  if (prev.when.event !== void 0 && prev.when.event !== next.when.event) return false;
  if (prev.when.risk !== void 0 && prev.when.risk !== next.when.risk) return false;
  if (!isLinesConditionSubset(prev.when.lines_changed, next.when.lines_changed)) return false;
  if (prev.when.only && !next.when.only) return false;
  if (prev.when.paths !== void 0 && (next.when.paths === void 0 || !next.when.paths.every((np) => prev.when.paths.some((pp) => isGlobPatternCovered(pp, np, glob))))) {
    return false;
  }
  return true;
}
function isNonSkipGuardPreserved(prevGuard, nextGuard, glob) {
  if (prevGuard.then.action === "skip" || nextGuard.then.action === "skip") return false;
  if (prevGuard.then.action === "human" && nextGuard.then.action !== "human") return false;
  if ("default" in nextGuard) return true;
  if (!("when" in prevGuard) || !("when" in nextGuard)) return false;
  if (nextGuard.when.event !== void 0 && nextGuard.when.event !== prevGuard.when.event) return false;
  if (nextGuard.when.risk !== void 0 && nextGuard.when.risk !== prevGuard.when.risk) return false;
  if (!isLinesConditionSubset(nextGuard.when.lines_changed, prevGuard.when.lines_changed)) return false;
  if (nextGuard.when.only && !prevGuard.when.only) return false;
  if (nextGuard.when.paths !== void 0 && (prevGuard.when.paths === void 0 || !prevGuard.when.paths.every((pp) => nextGuard.when.paths.some((np) => isGlobPatternCovered(np, pp, glob))))) {
    return false;
  }
  return true;
}
function areRuleConditionsDisjoint(a, b) {
  if (!("when" in a) || !("when" in b)) return false;
  if (a.when.event !== void 0 && b.when.event !== void 0 && a.when.event !== b.when.event) {
    return true;
  }
  if (a.when.risk !== void 0 && b.when.risk !== void 0 && a.when.risk !== b.when.risk) {
    return true;
  }
  return false;
}
function hasAddedOrBroadenedSkipRule(previous, next, glob) {
  for (let ni = 0; ni < next.rules.length; ni += 1) {
    const nr = next.rules[ni];
    if (nr.then.action !== "skip") continue;
    const nextBeforeNonSkip = next.rules.slice(0, ni).filter((r) => r.then.action !== "skip");
    const covered = previous.rules.some(
      (pr, pi) => isSkipRuleCovered(pr, nr, glob) && previous.rules.slice(0, pi).filter((r) => r.then.action !== "skip" && !areRuleConditionsDisjoint(r, nr)).every((pg) => nextBeforeNonSkip.some((ng) => isNonSkipGuardPreserved(pg, ng, glob)))
    );
    if (!covered) return true;
  }
  return false;
}
function detectPolicyRelaxation(diff, glob) {
  const reasons = [];
  if (diff.l2RulesRemovedOrWeakened) {
    reasons.push("gate-relaxation: L2 rules removed or weakened");
  }
  const prevEnforce = diff.previous.enforce ?? true;
  const nextEnforce = diff.next.enforce ?? true;
  if (prevEnforce && !nextEnforce) {
    reasons.push("gate-relaxation: enforce disabled (true -> false)");
  }
  const prevReviewerFamily = diff.previous.cross_family?.reviewer ?? diff.previous.review?.reviewer_family ?? "prefer_cross";
  const nextReviewerFamily = diff.next.cross_family?.reviewer ?? diff.next.review?.reviewer_family ?? "prefer_cross";
  if (FAMILY_STRICTNESS[nextReviewerFamily] < FAMILY_STRICTNESS[prevReviewerFamily]) {
    reasons.push(
      `gate-relaxation: cross_family.reviewer weakened (${prevReviewerFamily} -> ${nextReviewerFamily})`
    );
  }
  const prevOracleFamily = diff.previous.cross_family?.oracle ?? "prefer_cross";
  const nextOracleFamily = diff.next.cross_family?.oracle ?? "prefer_cross";
  if (FAMILY_STRICTNESS[nextOracleFamily] < FAMILY_STRICTNESS[prevOracleFamily]) {
    reasons.push(
      `gate-relaxation: cross_family.oracle weakened (${prevOracleFamily} -> ${nextOracleFamily})`
    );
  }
  if (hasL2HumanGuardRule(diff.previous) && !hasL2HumanGuardRule(diff.next)) {
    reasons.push("gate-relaxation: L2 human escalation rule removed or weakened");
  }
  if (hasAddedOrBroadenedSkipRule(diff.previous, diff.next, glob)) {
    reasons.push("gate-relaxation: skip rule added or broadened");
  }
  return reasons;
}
function assessRisk(input, rules, glob) {
  const matchedRuleIds = [];
  const reasons = [];
  for (const rule of rules.path_globs) {
    for (const changedPath of input.changedPaths) {
      const normalized = changedPath.replace(/^\/+/, "").replace(/\\/g, "/");
      if (glob.match(rule.pattern, normalized)) {
        matchedRuleIds.push(rule.id);
        reasons.push(`${rule.id}: ${rule.reason} (${changedPath})`);
        break;
      }
    }
  }
  const commands = input.commands ?? [];
  for (const rule of rules.command_patterns) {
    const re = new RegExp(rule.regex, "i");
    for (const command of commands) {
      if (re.test(command)) {
        matchedRuleIds.push(rule.id);
        reasons.push(`${rule.id}: ${rule.reason}`);
        break;
      }
    }
  }
  const changeTypes = input.changeTypes ?? [];
  for (const rule of rules.change_types) {
    if (changeTypes.includes(rule.type)) {
      matchedRuleIds.push(rule.id);
      reasons.push(`${rule.id}: ${rule.reason}`);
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
  let finalTier = deterministicTier;
  if (input.modelProposedTier !== void 0) {
    const proposed = input.modelProposedTier;
    switch (proposed) {
      case "L0":
      case "L1":
      case "L2":
        if (TIER_RANK[proposed] > TIER_RANK[deterministicTier]) {
          finalTier = proposed;
        }
        break;
      default:
        assertNever(proposed, "unknown RiskTier");
    }
  }
  return {
    tier: finalTier,
    deterministicTier,
    autoDecisionAllowed: finalTier !== "L2",
    matchedRuleIds,
    reasons
  };
}

// src/kernel/roles.ts
function normalizeComparePath(p) {
  return p ? p.replace(/^\/+/, "").replace(/\\/g, "/").trim() : "";
}
function isBinaryDiffSection(section) {
  return /^(?:Binary files .+ differ|GIT binary patch)\r?$/m.test(section);
}
function normalizeSourceDiffSections(rawDiff) {
  const out = /* @__PURE__ */ new Map();
  if (!rawDiff || !rawDiff.includes("diff --git ")) return out;
  const sections = rawDiff.split(/(?=^diff --git )/m).filter((s) => s.length > 0);
  for (const section of sections) {
    const path = extractDiffSectionPath(section);
    if (!path) continue;
    const normPath = normalizeComparePath(path);
    if (!normPath || isGeneratedArtifactPath(normPath)) continue;
    const lines = section.split("\n");
    const keptLines = [];
    for (const line of lines) {
      const noCr = line.replace(/\r$/, "");
      if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/.test(noCr)) continue;
      if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(noCr)) {
        keptLines.push("@@");
        continue;
      }
      keptLines.push(line);
    }
    out.set(normPath, keptLines.join("\n"));
  }
  return out;
}
function rawBlobKey(e) {
  return `${e.oldMode}|${e.newMode}|${e.oldBlob}|${e.newBlob}|${e.status}`;
}
function rawMetaKey(e) {
  return `${e.oldMode}|${e.newMode}|${e.status}`;
}
function canCarryForwardCleanSync(input) {
  if (input.currRaw.length === 0) {
    return { ok: false, reason: "empty_current_diff", sourceFileCount: 0 };
  }
  const prevMap = /* @__PURE__ */ new Map();
  for (const e of input.prevRaw) prevMap.set(normalizeComparePath(e.path), e);
  const currMap = /* @__PURE__ */ new Map();
  for (const e of input.currRaw) currMap.set(normalizeComparePath(e.path), e);
  const upstreamPaths = new Set(input.upstreamRaw.map((e) => normalizeComparePath(e.path)));
  const binaryNorm = new Set(Array.from(input.binaryPaths, (p) => normalizeComparePath(p)));
  const prevSource = /* @__PURE__ */ new Map();
  const currSource = /* @__PURE__ */ new Map();
  const prevGen = /* @__PURE__ */ new Map();
  const currGen = /* @__PURE__ */ new Map();
  for (const [p, e] of prevMap) {
    if (isGeneratedArtifactPath(p)) prevGen.set(p, e);
    else prevSource.set(p, e);
  }
  for (const [p, e] of currMap) {
    if (isGeneratedArtifactPath(p)) currGen.set(p, e);
    else currSource.set(p, e);
  }
  if (prevSource.size !== currSource.size) {
    return { ok: false, reason: "source_file_set_changed", sourceFileCount: currSource.size };
  }
  if (currSource.size === 0) {
    if (prevGen.size !== currGen.size) {
      return { ok: false, reason: "generated_only_set_changed", sourceFileCount: 0 };
    }
    for (const [p, currEntry] of currGen) {
      const prevEntry = prevGen.get(p);
      if (!prevEntry || rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: "generated_only_blob_changed", sourceFileCount: 0 };
      }
    }
    return { ok: true, reason: "clean_sync_identical_generated_blobs", sourceFileCount: 0 };
  }
  const prevSections = normalizeSourceDiffSections(input.prevUnifiedDiff);
  const currSections = normalizeSourceDiffSections(input.currUnifiedDiff);
  for (const [p, currEntry] of currSource) {
    const prevEntry = prevSource.get(p);
    if (!prevEntry || rawMetaKey(prevEntry) !== rawMetaKey(currEntry)) {
      return { ok: false, reason: `source_mode_or_status_changed:${p}`, sourceFileCount: currSource.size };
    }
    const prevSec = prevSections.get(p);
    const currSec = currSections.get(p);
    const isBinary = binaryNorm.has(p) || prevSec !== void 0 && isBinaryDiffSection(prevSec) || currSec !== void 0 && isBinaryDiffSection(currSec);
    if (isBinary) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: `binary_blob_changed:${p}`, sourceFileCount: currSource.size };
      }
      continue;
    }
    if (prevSec === void 0 || currSec === void 0) {
      if (rawBlobKey(prevEntry) !== rawBlobKey(currEntry)) {
        return { ok: false, reason: `source_diff_missing:${p}`, sourceFileCount: currSource.size };
      }
      continue;
    }
    if (prevSec !== currSec) {
      return { ok: false, reason: `source_patch_changed:${p}`, sourceFileCount: currSource.size };
    }
  }
  for (const [p, currEntry] of currGen) {
    const prevEntry = prevGen.get(p);
    if (prevEntry && rawBlobKey(prevEntry) === rawBlobKey(currEntry)) continue;
    if (!upstreamPaths.has(p)) {
      return { ok: false, reason: `unexpected_generated_change:${p}`, sourceFileCount: currSource.size };
    }
  }
  for (const [p, prevEntry] of prevGen) {
    const currEntry = currGen.get(p);
    if (currEntry && rawBlobKey(prevEntry) === rawBlobKey(currEntry)) continue;
    if (!upstreamPaths.has(p)) {
      return { ok: false, reason: `unexpected_generated_removal:${p}`, sourceFileCount: currSource.size };
    }
  }
  return { ok: true, reason: "clean_sync_identical_source_diff", sourceFileCount: currSource.size };
}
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
  const header = lines[0] ?? "";
  const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+))$/.exec(header);
  return m?.[3] ?? m?.[4] ?? m?.[1] ?? m?.[2] ?? null;
}

// src/kernel/index.ts
var PROTOCOL_VERSION = 1;

// src/apps/cli/args.ts
var BOOLEAN_FLAGS = /* @__PURE__ */ new Set(["stdin"]);
function parseCliArgs(argv) {
  const positionals = [];
  const flags = /* @__PURE__ */ new Map();
  let framed = false;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--frame") {
      framed = true;
      continue;
    }
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags.set(token.slice(2, eq), token.slice(eq + 1));
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (!BOOLEAN_FLAGS.has(key) && next !== void 0 && !next.startsWith("--")) {
          flags.set(key, next);
          i += 1;
        } else {
          flags.set(key, true);
        }
      }
      continue;
    }
    positionals.push(token);
  }
  return { positionals, flags, framed, json };
}
function stringFlag(flags, name) {
  const val = flags.get(name);
  return typeof val === "string" ? val : void 0;
}
function okOutput(command, data, warnings, nextCursor) {
  const payload = {
    schema_version: 1,
    ok: true,
    command,
    protocol_version: PROTOCOL_VERSION,
    data,
    ...warnings && warnings.length > 0 ? { warnings: [...warnings] } : {},
    ...nextCursor ? { next_cursor: nextCursor } : {}
  };
  const checked = validateCliOutput2(payload);
  if (!checked.ok) {
    throw new Error(`Invalid CLI output: ${checked.issues.map((i) => i.message).join("; ")}`);
  }
  return { exitCode: 0, output: checked.value };
}
function errorOutput(command, code, message, exitCode = 1, nextCommand, details) {
  const payload = {
    schema_version: 1,
    ok: false,
    command,
    protocol_version: PROTOCOL_VERSION,
    error: {
      code,
      message,
      ...nextCommand ? { next_command: nextCommand } : {},
      ...details ? { details } : {}
    }
  };
  const checked = validateCliOutput2(payload);
  if (!checked.ok) {
    throw new Error(`Invalid CLI error output: ${checked.issues.map((i) => i.message).join("; ")}`);
  }
  return { exitCode, output: checked.value };
}

// src/apps/cli/commands/guidance-cmd.ts
import { existsSync as existsSync8 } from "node:fs";

// src/adapters/fs/client-hooks.ts
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync as existsSync2,
  mkdirSync as mkdirSync2,
  readdirSync,
  readFileSync as readFileSync2,
  realpathSync as realpathSync3,
  renameSync,
  statSync as statSync2,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname3, join as join3, resolve } from "node:path";

// src/adapters/fs/codex-hook-trust.ts
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync as realpathSync2, statSync } from "node:fs";
import { basename, delimiter, dirname as dirname2, isAbsolute, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
function hashCodexHookIdentity(identity) {
  return `sha256:${createHash("sha256").update(identity).digest("hex")}`;
}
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
  let dir = start;
  for (; ; ) {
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
  const modDir = dirname2(moduleFile);
  const modBase = basename(moduleFile);
  let entryCandidate;
  if (modBase === "owlgate-worker.bundle.mjs") entryCandidate = join2(modDir, "owlgate.bundle.mjs");
  else if (modBase === "owlgate.bundle.mjs" || modBase === "owlgate.mjs") entryCandidate = moduleFile;
  else return no("\u65E0\u6CD5\u786E\u5B9A\u672C\u6B21\u8FD0\u884C\u7684 owlgate \u5165\u53E3");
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
  const isOrcaPlugin = basename(entry) === "owlgate.bundle.mjs" && sameDir(dirname2(root), join2(input.orcaUserDataDir, "plugins"));
  const isManagedInstall = sameDir(root, join2(input.homeDir, ".local", "share", "owlgate"));
  const isGlobalNpm = (() => {
    if (basename(root) !== "owlgate" || basename(dirname2(root)) !== "node_modules") return false;
    if (!sameDir(dirname2(root), join2(dirname2(dirname2(interp)), "lib", "node_modules"))) return false;
    try {
      const pkg = JSON.parse(readFileSync(join2(root, "package.json"), "utf8"));
      return pkg.name === "owlgate";
    } catch {
      return false;
    }
  })();
  if (!isOrcaPlugin && !isManagedInstall && !isGlobalNpm) return no("owlgate \u4E0D\u662F\u7528\u6237\u7EA7\u5B89\u88C5\uFF08\u63D2\u4EF6\u3001\u6258\u7BA1\u5B89\u88C5\u6216 npm \u5168\u5C40\uFF09");
  const git = resolveExecutable(filterTrustedPath(input.pathEnv), "git");
  if (!git) return no("\u672A\u627E\u5230\u4ED3\u5E93\u5916\u7684 git");
  const path = [.../* @__PURE__ */ new Set([dirname2(git), "/usr/bin", "/bin"])].join(":");
  if (!path.split(":").every((d) => isPosixSafeLauncherPath(d))) return no("git \u8DEF\u5F84\u65E0\u6CD5\u5B89\u5168\u5F15\u7528");
  return { ok: true, launcher: { interp, entry, electron: input.electron, path } };
}
function defaultLauncherInput(homeDir, orcaUserDataDir, platform) {
  return {
    platform,
    execPath: process.execPath,
    electron: Boolean(process.versions["electron"]),
    moduleFile: fileURLToPath(import.meta.url),
    homeDir,
    orcaUserDataDir,
    pathEnv: process.env["PATH"]
  };
}
function filterTrustedPath(pathValue) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of (pathValue ?? "").split(delimiter)) {
    if (!entry || !isAbsolute(entry)) continue;
    let real;
    try {
      real = realpathSync2(entry);
    } catch {
      continue;
    }
    if (findGitRoot(entry) || findGitRoot(real)) continue;
    if (seen.has(real)) continue;
    seen.add(real);
    out.push(entry);
  }
  return out;
}
function resolveCodexExecutable(trustedPath) {
  return resolveExecutable(trustedPath, "codex");
}
function resolveExecutable(trustedPath, name) {
  for (const dir of trustedPath) {
    const real = realFile(join2(dir, name));
    if (!real || findGitRoot(dirname2(real))) continue;
    try {
      if ((statSync(real).mode & 73) === 0) continue;
    } catch {
      continue;
    }
    return real;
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
  let nextId = 0;
  let dead = null;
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
  child.on("error", (e) => failAll(e));
  child.on("close", () => failAll(new Error("codex app-server \u5DF2\u9000\u51FA")));
  child.stdin.on("error", (e) => failAll(e));
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof msg.id !== "number") continue;
      const p = pending.get(msg.id);
      if (!p) continue;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String(msg.error.message ?? "codex app-server \u8FD4\u56DE\u9519\u8BEF")));
      else p.resolve(msg.result);
    }
  });
  const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}
`);
  const session = {
    request(method, params) {
      if (dead) return Promise.reject(dead);
      const id = ++nextId;
      return new Promise((resolve7, reject) => {
        pending.set(id, { resolve: resolve7, reject });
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
      if (typeof r["key"] !== "string" || typeof r["currentHash"] !== "string") continue;
      if (r["isManaged"] === true) continue;
      out.push({
        key: r["key"],
        currentHash: r["currentHash"],
        trustStatus: typeof r["trustStatus"] === "string" ? r["trustStatus"] : "",
        enabled: r["enabled"] !== false
      });
    }
  }
  return out;
}
async function grantCodexHookTrust(input) {
  const canon = canonicalCodexHooksJsonPath(input.hooksJsonPath);
  const expected = input.slots.map((s) => ({
    key: `${canon}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`,
    hash: hashCodexHookIdentity(s.identity)
  }));
  const empty = { confirmed: [], disabled: [], unresolved: [], persistedOnly: [] };
  const skipped = (reason) => ({ state: "skipped", reason, ...empty });
  let session;
  try {
    session = await input.openSession();
  } catch (err) {
    return skipped(`\u65E0\u6CD5\u542F\u52A8 codex app-server\uFF1A${err instanceof Error ? err.message : String(err)}`);
  }
  let sent = false;
  const configPath = join2(input.codexHome, "config.toml");
  try {
    const listed = await listHooks(session, input.codexHome);
    const byKey = new Map(listed.map((h) => [h.key, h]));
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
        edits: [
          {
            keyPath: "hooks.state",
            value: Object.fromEntries(toSend.map((e) => [e.key, { trusted_hash: e.hash }])),
            mergeStrategy: "upsert"
          }
        ],
        reloadUserConfig: true
      });
      const fp = res?.filePath;
      const relisted = new Map((await listHooks(session, input.codexHome)).map((h) => [h.key, h]));
      const confirmed = [];
      const reDisabled = [];
      const unresolved = [];
      for (const e of expected) {
        const h = relisted.get(e.key);
        if (h?.enabled === false) reDisabled.push(e.key);
        else if (h && h.currentHash === e.hash && h.trustStatus === "trusted") confirmed.push(e.key);
        else unresolved.push(e.key);
      }
      return {
        state: unresolved.length === 0 ? "granted" : "unconfirmed",
        ...unresolved.length > 0 ? { reason: "\u590D\u67E5\u65F6\u90E8\u5206\u94A9\u5B50\u672A\u5904\u4E8E\u4FE1\u4EFB\u72B6\u6001" } : {},
        configPath: typeof fp === "string" ? fp : configPath,
        confirmed,
        disabled: reDisabled,
        unresolved,
        persistedOnly: []
      };
    }
    return {
      state: "unchanged",
      configPath,
      confirmed: expected.filter((e) => !disabled.includes(e.key)).map((e) => e.key),
      disabled,
      unresolved: [],
      persistedOnly: []
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!sent) return skipped(msg);
    let state = /* @__PURE__ */ new Map();
    try {
      state = parseCodexHookTrustState(readFileSync(configPath, "utf8"));
    } catch {
    }
    const persistedOnly = [];
    const disabled = [];
    const unresolved = [];
    for (const e of expected) {
      const st = state.get(e.key);
      if (st?.enabled === false) disabled.push(e.key);
      else if (st?.trustedHash === e.hash) persistedOnly.push(e.key);
      else unresolved.push(e.key);
    }
    return { state: "unconfirmed", reason: msg, configPath, confirmed: [], disabled, unresolved, persistedOnly };
  } finally {
    session.close();
  }
}

// src/adapters/fs/client-hooks.ts
function resolveEnv(opts) {
  return opts?.env ?? process.env;
}
function resolveHome(opts) {
  if (opts?.homeDir) return opts.homeDir;
  const env = resolveEnv(opts);
  const envHome = env["HOME"]?.trim() || env["USERPROFILE"]?.trim();
  return envHome || homedir2();
}
function resolvePlatform(opts) {
  return opts?.platform ?? process.platform;
}
function resolveOrcaUserDataDir(opts) {
  const env = resolveEnv(opts);
  const explicit = env["ORCA_USER_DATA"]?.trim() || env["ORCA_USER_DATA_PATH"]?.trim();
  if (explicit) return explicit;
  const home = resolveHome(opts);
  const platform = resolvePlatform(opts);
  if (platform === "darwin") return join3(home, "Library", "Application Support", "Orca");
  if (platform === "win32") {
    const appData = env["APPDATA"]?.trim();
    return appData ? join3(appData, "Orca") : join3(home, "AppData", "Roaming", "Orca");
  }
  const xdg = env["XDG_CONFIG_HOME"]?.trim();
  return xdg ? join3(xdg, "orca") : join3(home, ".config", "orca");
}
function dedupePaths(paths) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const p of paths) {
    let key;
    try {
      key = existsSync2(p) ? realpathSync3(p) : resolve(p);
    } catch {
      key = resolve(p);
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}
function discoverAntigravityHookPaths(opts) {
  const home = resolveHome(opts);
  const dir = join3(home, ".gemini", "config");
  const filePath = join3(dir, "hooks.json");
  if (existsSync2(filePath) || existsSync2(dir) || opts?.agentInstalled) {
    return [filePath];
  }
  return [];
}
function discoverClaudeSettingsPaths(opts) {
  const env = resolveEnv(opts);
  const home = resolveHome(opts);
  const candidates = [];
  const envConfigDir = env["CLAUDE_CONFIG_DIR"]?.trim();
  if (envConfigDir) {
    candidates.push(join3(envConfigDir, "settings.json"));
  }
  const defaultDir = join3(home, ".claude");
  if (existsSync2(defaultDir) || opts?.agentInstalled) {
    candidates.push(join3(defaultDir, "settings.json"));
  }
  const profilesRoot = join3(resolveOrcaUserDataDir(opts), "claude-profiles");
  if (existsSync2(profilesRoot)) {
    try {
      for (const entry of readdirSync(profilesRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const settingsFile = join3(profilesRoot, entry.name, "home", "settings.json");
        if (existsSync2(settingsFile)) {
          candidates.push(settingsFile);
        }
      }
    } catch {
    }
  }
  return dedupePaths(candidates);
}
function discoverCodexHookLocations(opts) {
  const env = resolveEnv(opts);
  const home = resolveHome(opts);
  const codexHome = resolve(env["CODEX_HOME"]?.trim() || join3(home, ".codex"));
  const hooksJsonPath = join3(codexHome, "hooks.json");
  const configTomlPath = join3(codexHome, "config.toml");
  const present = existsSync2(codexHome) || Boolean(opts?.agentInstalled);
  return { hooksJsonPath, configTomlPath, present };
}
function readJsonObjectStrict(filePath) {
  if (!existsSync2(filePath)) return {};
  const raw = readFileSync2(filePath, "utf8").trim();
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `\u914D\u7F6E\u6587\u4EF6\u4E0D\u662F\u5408\u6CD5 JSON\uFF0C\u5DF2\u653E\u5F03\u4FEE\u6539\u4EE5\u907F\u514D\u635F\u574F\uFF1A${filePath}\uFF08${err instanceof Error ? err.message : String(err)}\uFF09`
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`\u914D\u7F6E\u6587\u4EF6\u9876\u5C42\u4E0D\u662F JSON \u5BF9\u8C61\uFF0C\u5DF2\u653E\u5F03\u4FEE\u6539\uFF1A${filePath}`);
  }
  return parsed;
}
function writeJsonAtomic(filePath, data) {
  const dir = dirname3(filePath);
  mkdirSync2(dir, { recursive: true });
  let prevMode = null;
  if (existsSync2(filePath)) {
    try {
      prevMode = statSync2(filePath).mode & 511;
    } catch {
      prevMode = null;
    }
  }
  const tmpPath = join3(dir, `.owlgate-tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  const serialized = `${JSON.stringify(data, null, 2)}
`;
  try {
    writeFileSync(tmpPath, serialized, "utf8");
    if (prevMode !== null) {
      try {
        chmodSync(tmpPath, prevMode);
      } catch {
      }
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
function inspectClientGuidanceHooks(agentId, opts) {
  if (agentId === "antigravity") {
    return discoverAntigravityHookPaths(opts).map((filePath) => {
      if (!existsSync2(filePath)) return { path: filePath, installed: false };
      try {
        const parsed = readJsonObjectStrict(filePath);
        return { path: filePath, installed: inspectAntigravityHooks(parsed).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }
  if (agentId === "claude") {
    return discoverClaudeSettingsPaths(opts).map((filePath) => {
      if (!existsSync2(filePath)) return { path: filePath, installed: false };
      try {
        const parsed = readJsonObjectStrict(filePath);
        return { path: filePath, installed: inspectClaudeSettingsHooks(parsed).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }
  const codex = discoverCodexHookLocations(opts);
  if (!codex.present) return [];
  if (!existsSync2(codex.hooksJsonPath)) {
    return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  }
  try {
    const parsed = readJsonObjectStrict(codex.hooksJsonPath);
    const inspected = inspectCodexHooks(parsed);
    if (!inspected.installed) {
      return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
    }
    if (!pinnedLauncherPresent(parsed)) {
      return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
    }
    let trust = "untrusted";
    if (existsSync2(codex.configTomlPath)) {
      try {
        const state = parseCodexHookTrustState(readFileSync2(codex.configTomlPath, "utf8"));
        trust = codexSlotsTrust(
          canonicalCodexHooksJsonPath(codex.hooksJsonPath),
          inspected.slots,
          state,
          hashCodexHookIdentity
        );
      } catch {
        trust = "untrusted";
      }
    }
    return [
      {
        path: codex.hooksJsonPath,
        installed: true,
        trusted: trust === "trusted",
        ...trust === "disabled" ? { disabled: true } : {}
      }
    ];
  } catch {
    return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  }
}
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
        const cmd = h?.command;
        if (typeof cmd !== "string") continue;
        const m = cmd.match(PINNED_LAUNCHER_RE);
        if (m && (!existsSync2(m[1]) || !existsSync2(m[2]))) return false;
      }
    }
  }
  return true;
}
function tryReadJsonObjectStrict(filePath, warnings) {
  try {
    return readJsonObjectStrict(filePath);
  } catch (err) {
    warnings.push(err instanceof Error ? err.message : String(err));
    return null;
  }
}
function installClientGuidanceHooks(agentId, opts) {
  const platform = resolvePlatform(opts);
  const updatedPaths = [];
  const warnings = [];
  if (agentId === "antigravity") {
    const paths = discoverAntigravityHookPaths({ ...opts, agentInstalled: true });
    for (const filePath of paths) {
      const current2 = tryReadJsonObjectStrict(filePath, warnings);
      if (!current2) continue;
      const next = mergeAntigravityHooks(current2, platform);
      writeJsonAtomic(filePath, next);
      updatedPaths.push(filePath);
    }
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }
  if (agentId === "claude") {
    const paths = discoverClaudeSettingsPaths({ ...opts, agentInstalled: true });
    for (const filePath of paths) {
      const current2 = tryReadJsonObjectStrict(filePath, warnings);
      if (!current2) continue;
      const next = mergeClaudeSettingsHooks(current2, platform);
      writeJsonAtomic(filePath, next);
      updatedPaths.push(filePath);
    }
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }
  const codex = discoverCodexHookLocations({ ...opts, agentInstalled: true });
  const current = tryReadJsonObjectStrict(codex.hooksJsonPath, warnings);
  if (!current) return { updatedPaths, preservedInertSlots: 0, warnings };
  const resolved = resolveGuidanceLauncher(
    opts?.launcherInput ?? defaultLauncherInput(resolveHome(opts), resolveOrcaUserDataDir(opts), platform)
  );
  const merged = mergeCodexHooksWithSlots(current, platform, resolved.ok ? resolved.launcher : void 0);
  writeJsonAtomic(codex.hooksJsonPath, merged.next);
  updatedPaths.push(codex.hooksJsonPath);
  return {
    updatedPaths,
    preservedInertSlots: 0,
    warnings,
    codexPending: {
      hooksJsonPath: codex.hooksJsonPath,
      codexHome: dirname3(codex.hooksJsonPath),
      slots: merged.slots,
      ...resolved.ok ? {} : { launcherReason: resolved.reason }
    }
  };
}
async function trustInstalledCodexHooks(pending, opts) {
  const none = { confirmed: [], disabled: [], unresolved: [], persistedOnly: [] };
  if (pending.launcherReason) return { state: "skipped", reason: pending.launcherReason, ...none };
  const openSession = opts?.openCodexSession ?? (async (codexHome) => {
    const env = resolveEnv(opts);
    const trustedPath = filterTrustedPath(env["PATH"]);
    const codexPath = resolveCodexExecutable(trustedPath);
    if (!codexPath) throw new Error("\u672A\u627E\u5230 codex \u53EF\u6267\u884C\u6587\u4EF6");
    return openCodexAppServerSession({
      codexPath,
      codexHome,
      env: { ...env, PATH: trustedPath.join(":") },
      timeoutMs: 2e4
    });
  });
  return grantCodexHookTrust({
    hooksJsonPath: pending.hooksJsonPath,
    codexHome: pending.codexHome,
    slots: pending.slots,
    openSession: () => openSession(pending.codexHome)
  });
}
function uninstallClientGuidanceHooks(agentId, opts) {
  const platform = resolvePlatform(opts);
  const updatedPaths = [];
  const warnings = [];
  let preservedInertSlots = 0;
  if (agentId === "antigravity") {
    for (const filePath of discoverAntigravityHookPaths(opts)) {
      if (!existsSync2(filePath)) continue;
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      const res = removeAntigravityHooks(current);
      if (res.changed) {
        writeJsonAtomic(filePath, res.next);
        updatedPaths.push(filePath);
      }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }
  if (agentId === "claude") {
    for (const filePath of discoverClaudeSettingsPaths(opts)) {
      if (!existsSync2(filePath)) continue;
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      const res = removeClaudeSettingsHooks(current);
      if (res.changed) {
        writeJsonAtomic(filePath, res.next);
        updatedPaths.push(filePath);
      }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }
  const codex = discoverCodexHookLocations(opts);
  if (existsSync2(codex.hooksJsonPath)) {
    const current = tryReadJsonObjectStrict(codex.hooksJsonPath, warnings);
    if (current) {
      const res = removeCodexHooks(current, platform);
      if (res.changed) {
        writeJsonAtomic(codex.hooksJsonPath, res.next);
        updatedPaths.push(codex.hooksJsonPath);
      }
      preservedInertSlots += res.preservedInertSlots;
      if (res.preservedInertSlots > 0) {
        warnings.push(
          `Codex hooks.json \u4E2D\u5B58\u5728\u4F4D\u4E8E OwlGate \u4E4B\u540E\u7684\u5176\u4ED6\u94A9\u5B50\uFF0C\u5DF2\u4FDD\u7559 ${res.preservedInertSlots} \u4E2A\u65E0\u64CD\u4F5C\u5360\u4F4D\u69FD\u4EE5\u907F\u514D\u540E\u7EED\u94A9\u5B50\u5931\u53BB\u4FE1\u4EFB\u3002`
        );
      }
    }
  }
  return { updatedPaths, preservedInertSlots, warnings };
}

// src/adapters/fs/policy.ts
var import_yaml2 = __toESM(require_dist(), 1);
import { createHash as createHash2 } from "node:crypto";
import { existsSync as existsSync5, readFileSync as readFileSync5, realpathSync as realpathSync5 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { join as join6, posix, resolve as resolve4, win32 } from "node:path";

// src/adapters/git/index.ts
import { execFileSync } from "node:child_process";
import { chmodSync as chmodSync2, existsSync as existsSync3, mkdirSync as mkdirSync3, readFileSync as readFileSync3, realpathSync as realpathSync4, statSync as statSync3, writeFileSync as writeFileSync2 } from "node:fs";
import { basename as basename2, dirname as dirname4, join as join4, resolve as resolve2 } from "node:path";
var GIT_MAX_BUFFER = 64 * 1024 * 1024;
function runGit(cwd, args, input) {
  return execFileSync("git", [...args], {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: [input !== void 0 ? "pipe" : "ignore", "pipe", "pipe"]
  }).trim();
}
function runGitRaw(cwd, args, input) {
  return execFileSync("git", [...args], {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: [input !== void 0 ? "pipe" : "ignore", "pipe", "pipe"]
  });
}
function isBareGitDir(dir) {
  return existsSync3(join4(dir, "HEAD")) && existsSync3(join4(dir, "objects"));
}
function normGitPath(p) {
  let resolved = resolve2(p);
  try {
    resolved = realpathSync4.native(resolved);
  } catch {
  }
  return process.platform === "win32" ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
}
function parseCoreBareAndWorktree(configPath) {
  const raw = readFileSync3(configPath, "utf8");
  if (/^\s*\[(?:include|includeIf)\b/im.test(raw)) {
    return { hasIncludes: true, bare: null, worktree: null };
  }
  let inCore = false;
  let bare = null;
  let worktree = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[")) {
      inCore = /^\[core\]$/i.test(trimmed);
      continue;
    }
    if (!inCore) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      if (val.includes("\\")) return { hasIncludes: true, bare: null, worktree: null };
      val = val.slice(1, -1);
    } else {
      val = val.replace(/\s+[#;].*$/, "").trim();
    }
    if (key === "bare") {
      const lower = val.toLowerCase();
      if (lower === "true" || lower === "yes" || lower === "on" || lower === "1") bare = true;
      else if (lower === "false" || lower === "no" || lower === "off" || lower === "0") bare = false;
    } else if (key === "worktree") {
      worktree = val;
    }
  }
  return { hasIncludes: false, bare, worktree };
}
function isNonBarePrimaryGitDir(dotGitDir, primaryDir) {
  try {
    if (!existsSync3(dotGitDir) || !statSync3(dotGitDir).isDirectory()) return false;
    if (!existsSync3(join4(dotGitDir, "HEAD"))) return false;
    const cfgPath = join4(dotGitDir, "config");
    if (!process.env["GIT_DIR"] && !process.env["GIT_WORK_TREE"] && !process.env["GIT_CONFIG_GLOBAL"] && !process.env["GIT_CONFIG_PARAMETERS"] && existsSync3(cfgPath)) {
      const parsed = parseCoreBareAndWorktree(cfgPath);
      if (!parsed.hasIncludes) {
        if (parsed.bare === true) return false;
        if (parsed.worktree !== null) {
          const wtPath = resolve2(dotGitDir, parsed.worktree);
          if (normGitPath(wtPath) !== normGitPath(primaryDir)) return false;
        }
        if (parsed.bare === false) return true;
      }
    }
    if (runGit(primaryDir, ["rev-parse", "--is-bare-repository"]).toLowerCase() !== "false") {
      return false;
    }
    const top = runGit(primaryDir, ["rev-parse", "--show-toplevel"]);
    return normGitPath(top) === normGitPath(primaryDir);
  } catch {
    return false;
  }
}
function resolveRepoRoot(cwd) {
  if (!process.env["GIT_DIR"] && !process.env["GIT_WORK_TREE"]) {
    let cur = resolve2(cwd);
    while (true) {
      if (basename2(cur) === ".git") break;
      const dotGit = join4(cur, ".git");
      if (existsSync3(dotGit)) {
        try {
          if (statSync3(dotGit).isDirectory() && !isNonBarePrimaryGitDir(dotGit, cur)) {
            break;
          }
        } catch {
          break;
        }
        return cur;
      }
      if (isBareGitDir(cur)) {
        break;
      }
      const parent = dirname4(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return runGit(cwd, ["rev-parse", "--show-toplevel"]);
}
function resolveDefaultBranch(cwd, fallbackBranch) {
  try {
    const raw = runGit(cwd, [
      "for-each-ref",
      "--format=%(refname)	%(symref)",
      "refs/remotes/origin/HEAD",
      "refs/heads/main",
      "refs/heads/master",
      "refs/remotes/origin/main",
      "refs/remotes/origin/master"
    ]);
    const refs = /* @__PURE__ */ new Map();
    for (const line of raw.split(/\r?\n/)) {
      if (!line) continue;
      const [refname, symref = ""] = line.split("	");
      if (refname) refs.set(refname, symref);
    }
    const originHead = refs.get("refs/remotes/origin/HEAD");
    if (originHead?.startsWith("refs/remotes/origin/")) {
      const name = originHead.slice("refs/remotes/origin/".length);
      if (name) return name;
    }
    for (const candidate of ["main", "master"]) {
      if (refs.has(`refs/heads/${candidate}`)) return candidate;
    }
    for (const candidate of ["main", "master"]) {
      if (refs.has(`refs/remotes/origin/${candidate}`)) return candidate;
    }
  } catch {
  }
  if (fallbackBranch) return fallbackBranch;
  try {
    return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
  } catch {
    return "main";
  }
}
function resolveCurrentBranch(cwd) {
  return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
}
function readLinkedGitDirs(repoRoot) {
  const dotGit = join4(repoRoot, ".git");
  try {
    if (!existsSync3(dotGit)) return null;
    const st = statSync3(dotGit);
    if (!st.isFile()) return null;
    const content = readFileSync3(dotGit, "utf8");
    const m = /^gitdir:\s*(.+)$/m.exec(content);
    if (!m?.[1]) return null;
    const gitDir = resolve2(repoRoot, m[1].trim());
    const commonDirFile = join4(gitDir, "commondir");
    const commonDir = existsSync3(commonDirFile) ? resolve2(gitDir, readFileSync3(commonDirFile, "utf8").trim()) : gitDir;
    return { gitDir, commonDir };
  } catch {
    return null;
  }
}
function resolveGitConfigPath(cwd) {
  const dotGit = join4(cwd, ".git");
  if (existsSync3(dotGit)) {
    const st = statSync3(dotGit);
    if (st.isDirectory()) {
      const cfg = join4(dotGit, "config");
      return existsSync3(cfg) ? cfg : null;
    }
    if (st.isFile()) {
      const linked = readLinkedGitDirs(cwd);
      if (!linked) return null;
      const cfg = join4(linked.commonDir, "config");
      return existsSync3(cfg) ? cfg : null;
    }
  }
  if (existsSync3(join4(cwd, "HEAD")) && existsSync3(join4(cwd, "config"))) {
    return join4(cwd, "config");
  }
  return null;
}
function readOriginUrlFromConfigFile(configPath) {
  const raw = readFileSync3(configPath, "utf8");
  if (/^\s*\[(?:include|includeIf)\b/im.test(raw) || /\b(?:insteadOf|pushInsteadOf)\b/i.test(raw)) {
    return { found: false, url: null };
  }
  let inOrigin = false;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[")) {
      inOrigin = /^\[remote\s+"origin"\]$/i.test(trimmed);
      continue;
    }
    if (inOrigin) {
      const m = /^url\s*=\s*(.+)$/i.exec(trimmed);
      if (m?.[1]) {
        const val = m[1].trim();
        if (val.startsWith('"') && val.endsWith('"')) {
          if (val.includes("\\")) return { found: false, url: null };
          return { found: true, url: val.slice(1, -1) };
        }
        return { found: true, url: val };
      }
    }
  }
  return { found: false, url: null };
}
function resolvePrimaryRepoRoot(repoRoot) {
  try {
    const linked = readLinkedGitDirs(repoRoot);
    if (!linked || linked.gitDir === linked.commonDir) return null;
    if (basename2(linked.commonDir) !== ".git") return null;
    const primary = dirname4(linked.commonDir);
    const norm = (p) => {
      const r = resolve2(p);
      return process.platform === "win32" ? r.toLowerCase() : r;
    };
    if (norm(primary) === norm(repoRoot)) return null;
    const primaryDotGit = join4(primary, ".git");
    if (!isNonBarePrimaryGitDir(primaryDotGit, primary)) return null;
    return primary;
  } catch {
    return null;
  }
}
function resolvePrimaryRepoName(repoRoot) {
  const dotGit = join4(repoRoot, ".git");
  try {
    if (existsSync3(dotGit)) {
      const linked = readLinkedGitDirs(repoRoot);
      if (linked) {
        const base = basename2(linked.commonDir);
        if (base === ".git") return basename2(dirname4(linked.commonDir)) || basename2(repoRoot);
        if (base.toLowerCase().endsWith(".git") && base.length > 4) return base.slice(0, -4);
        return base || basename2(repoRoot);
      }
    } else {
      const base = basename2(repoRoot);
      if (base === ".git") return basename2(dirname4(repoRoot)) || base;
      if (base.toLowerCase().endsWith(".git") && base.length > 4) return base.slice(0, -4);
    }
  } catch {
  }
  return basename2(repoRoot);
}
function resolveOriginUrl(cwd) {
  if (!process.env["GIT_DIR"] && !process.env["GIT_CONFIG_GLOBAL"] && !process.env["GIT_CONFIG_PARAMETERS"]) {
    try {
      const cfg = resolveGitConfigPath(cwd);
      if (cfg) {
        const parsed = readOriginUrlFromConfigFile(cfg);
        if (parsed.found) return parsed.url;
      }
    } catch {
    }
  }
  try {
    return runGit(cwd, ["remote", "get-url", "origin"]);
  } catch {
    return null;
  }
}
function parseRepoSlugFromUrl(remoteUrl, fallbackName) {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.replace(/\.git$/, "").replace(/\/+$/, "");
  const ssh = /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try {
    const u = new URL(cleaned);
    const parts = u.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length >= 2) {
      return parts.slice(-2).join("/");
    }
  } catch {
  }
  return `local/${fallbackName}`;
}
function isCommitAncestor(repoRoot, ancestorRef, descendantRef) {
  try {
    runGit(repoRoot, ["merge-base", "--is-ancestor", ancestorRef, descendantRef]);
    return true;
  } catch {
    return false;
  }
}
function resolveDefaultTargetRef(repoRoot, targetRef) {
  if (targetRef.includes("/")) return targetRef;
  const localRef = `refs/heads/${targetRef}`;
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  const shortRemoteRef = `origin/${targetRef}`;
  let localSha = null;
  let remoteSha = null;
  try {
    const raw = runGit(repoRoot, [
      "for-each-ref",
      "--format=%(refname)	%(objectname)",
      localRef,
      remoteRef
    ]);
    for (const line of raw.split(/\r?\n/)) {
      if (!line) continue;
      const [refname, sha] = line.split("	");
      if (refname === localRef && sha) localSha = sha;
      if (refname === remoteRef && sha) remoteSha = sha;
    }
  } catch {
  }
  if (!localSha && !remoteSha) {
    try {
      localSha = runGit(repoRoot, ["rev-parse", "--verify", `${targetRef}^{commit}`]);
    } catch {
    }
  }
  if (localSha && remoteSha) {
    if (localSha === remoteSha) return targetRef;
    if (isCommitAncestor(repoRoot, localSha, remoteSha)) return shortRemoteRef;
    if (isCommitAncestor(repoRoot, remoteSha, localSha)) return targetRef;
    return shortRemoteRef;
  }
  if (remoteSha) return shortRemoteRef;
  return targetRef;
}
function getMergeBase(repoRoot, targetRef, headRef = "HEAD") {
  if (targetRef.includes("/")) {
    try {
      return runGit(repoRoot, ["merge-base", targetRef, headRef]);
    } catch {
      throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef}; fetch the default branch first.`);
    }
  }
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  let localMb = null;
  let remoteMb = null;
  try {
    localMb = runGit(repoRoot, ["merge-base", targetRef, headRef]);
  } catch {
  }
  try {
    remoteMb = runGit(repoRoot, ["merge-base", remoteRef, headRef]);
  } catch {
  }
  if (localMb && remoteMb) {
    if (localMb === remoteMb) return localMb;
    if (isCommitAncestor(repoRoot, localMb, remoteMb)) return remoteMb;
    if (isCommitAncestor(repoRoot, remoteMb, localMb)) return localMb;
    return remoteMb;
  }
  if (remoteMb) return remoteMb;
  if (localMb) return localMb;
  throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`);
}

// src/adapters/fs/l2-rules.ts
var import_picomatch = __toESM(require_picomatch2(), 1);
var import_yaml = __toESM(require_dist(), 1);
import { readFileSync as readFileSync4 } from "node:fs";
var PicomatchGlobMatcher = class {
  match(pattern, path) {
    const isMatch = (0, import_picomatch.default)(pattern, { dot: true, posixSlashes: true });
    return isMatch(path);
  }
};
var VALID_RISK_CHANGE_TYPES = /* @__PURE__ */ new Set([
  "schema_change",
  "data_deletion",
  "external_send",
  "secret_file",
  "gate_relaxation",
  "regular"
]);
function parseL2RulesYaml(raw, sourceLabel) {
  const parsed = (0, import_yaml.parse)(raw);
  if (typeof parsed !== "object" || parsed === null || parsed.version !== 1) {
    throw new Error(`Invalid L2 rules file (expected version: 1): ${sourceLabel}`);
  }
  const rules = parsed;
  if (!Array.isArray(rules.path_globs) || !Array.isArray(rules.command_patterns) || !Array.isArray(rules.change_types)) {
    throw new Error(`L2 rules file missing required sections: ${sourceLabel}`);
  }
  for (const entry of rules.path_globs) {
    if (typeof entry !== "object" || entry === null || typeof entry.id !== "string" || entry.id.trim().length === 0 || typeof entry.pattern !== "string" || entry.pattern.trim().length === 0 || typeof entry.reason !== "string") {
      throw new Error(`Invalid path_globs entry in L2 rules: ${sourceLabel}`);
    }
    (0, import_picomatch.default)(entry.pattern, { dot: true, posixSlashes: true });
  }
  for (const entry of rules.command_patterns) {
    if (typeof entry !== "object" || entry === null || typeof entry.id !== "string" || entry.id.trim().length === 0 || typeof entry.regex !== "string" || entry.regex.trim().length === 0 || typeof entry.reason !== "string") {
      throw new Error(`Invalid command_patterns entry in L2 rules: ${sourceLabel}`);
    }
    new RegExp(entry.regex, "i");
  }
  for (const entry of rules.change_types) {
    if (typeof entry !== "object" || entry === null || typeof entry.id !== "string" || entry.id.trim().length === 0 || typeof entry.type !== "string" || !VALID_RISK_CHANGE_TYPES.has(entry.type) || typeof entry.reason !== "string") {
      throw new Error(`Invalid change_types entry in L2 rules: ${sourceLabel}`);
    }
  }
  return rules;
}
function loadL2RulesFromYaml(filePath) {
  return parseL2RulesYaml(readFileSync4(filePath, "utf8"), filePath);
}

// src/adapters/fs/package-asset.ts
import { existsSync as existsSync4 } from "node:fs";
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
function sameFsPath(a, b) {
  const canon = (p) => {
    try {
      return realpathSync5.native(p);
    } catch {
      return resolve4(p);
    }
  };
  const ra = canon(a);
  const rb = canon(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}
function resolveEffectiveRepoPolicyRoot(repoRoot) {
  if (existsSync5(join6(repoRoot, POLICY_REL_PATH))) return repoRoot;
  const primary = resolvePrimaryRepoRoot(repoRoot);
  if (primary) return primary;
  return repoRoot;
}
function resolveEffectiveRepoPolicyPath(repoRoot) {
  return join6(resolveEffectiveRepoPolicyRoot(repoRoot), POLICY_REL_PATH);
}
function getEmbeddedDefaultPolicyRaw() {
  return true ? 'version: 1\nenforce: true\n\nroles:\n  oracle:\n    - { agent: claude, model: claude-opus-5-5, effort: xhigh }\n    - { agent: codex, model: gpt-6.2-astra, effort: xhigh }\n  reviewer:\n    - { agent: codex, model: gpt-6.2-astra, effort: high }\n    - { agent: claude, model: claude-opus-5-5, effort: high }\n\nreview:\n  reviewer_family: prefer_cross\n  arbitrate_after: 3\n  max_rounds: 6\n  rotate_after_rounds: 3\n  rotate_after_tokens: 400000\n\nrules:\n  - when: { risk: L2 }\n    then: { action: human }\n  - when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true }\n    then: { action: skip }\n  - default:\n    then: { action: review }\n' : null;
}
var REVIEW_SCALAR_KEYS = [
  "arbitrate_after",
  "max_rounds",
  "rotate_after_rounds",
  "rotate_after_tokens",
  "timeout_minutes"
];
var ORACLE_SCALAR_KEYS = ["plan_max_rounds"];
function resolveGlobalPolicyPath(env, platform = process.platform) {
  const active = env ?? process.env;
  const override = active["OWLGATE_GLOBAL_POLICY_PATH"]?.trim();
  if (override) return override;
  if (platform === "win32") {
    const appData = active["APPDATA"]?.trim();
    if (appData && win32.isAbsolute(appData)) return win32.join(appData, "owlgate", "policy.yaml");
    const home2 = active["USERPROFILE"]?.trim() || (env === void 0 ? homedir3() : "");
    if (!home2 || !win32.isAbsolute(home2)) return null;
    return win32.join(home2, "AppData", "Roaming", "owlgate", "policy.yaml");
  }
  const xdg = active["XDG_CONFIG_HOME"]?.trim();
  if (xdg && posix.isAbsolute(xdg)) return posix.join(xdg, "owlgate", "policy.yaml");
  const home = active["HOME"]?.trim() || (env === void 0 ? homedir3() : "");
  if (!home || !posix.isAbsolute(home)) return null;
  return posix.join(home, ".config", "owlgate", "policy.yaml");
}
function isOwlgateDevCheckout(repoRoot) {
  const pkgPath = join6(repoRoot, "package.json");
  if (!existsSync5(pkgPath)) return false;
  try {
    return JSON.parse(readFileSync5(pkgPath, "utf8")).name === "owlgate";
  } catch {
    return false;
  }
}
function resolveDefaultPolicyPath(repoRoot) {
  if (isOwlgateDevCheckout(repoRoot)) {
    const repoDefault = join6(repoRoot, "policy", "default.yaml");
    if (existsSync5(repoDefault)) return repoDefault;
  }
  return resolvePackagedAsset("policy", "default.yaml");
}
function failLoad(source, path, error, issues) {
  return {
    ok: false,
    source,
    path,
    error,
    issues: issues.map((i) => ({ path: i.path, keyword: i.keyword, message: i.message }))
  };
}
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
    buf = readFileSync5(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, err: failLoad(source, filePath, `Failed to read policy file ${filePath}: ${msg}`, [{ path: "/", keyword: "io", message: msg }]) };
  }
  const sha256 = createHash2("sha256").update(buf).digest("hex");
  const parsed = parseYamlRaw(buf.toString("utf8"), filePath, source);
  if (!parsed.ok) return parsed;
  return { ok: true, parsed: parsed.parsed, sha256 };
}
function parsePolicyOverlayRaw(raw, filePath, source) {
  const sha256 = createHash2("sha256").update(raw, "utf8").digest("hex");
  const y = parseYamlRaw(raw, filePath, source);
  if (!y.ok) return y;
  const checked = validateOwlGatePolicyOverlay2(y.parsed);
  if (!checked.ok) {
    const summary = checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return { ok: false, err: failLoad(source, filePath, `Invalid policy config in ${filePath}: ${summary}`, checked.issues) };
  }
  return { ok: true, overlay: checked.value, sha256 };
}
function parsePolicyOverlayFile(filePath, source) {
  const y = readYaml(filePath, source);
  if (!y.ok) return y;
  const checked = validateOwlGatePolicyOverlay2(y.parsed);
  if (!checked.ok) {
    const summary = checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return { ok: false, err: failLoad(source, filePath, `Invalid policy config in ${filePath}: ${summary}`, checked.issues) };
  }
  return { ok: true, overlay: checked.value, sha256: y.sha256 };
}
function applyLayer(acc, fieldSources, warnings, layer, source, layerPath) {
  if (layer.enforce !== void 0) {
    acc["enforce"] = layer.enforce;
    fieldSources["enforce"] = source;
  }
  const cf = { ...acc["cross_family"] };
  const hasNew = layer.cross_family?.reviewer !== void 0;
  const hasOld = layer.review?.reviewer_family !== void 0;
  if (hasNew && hasOld) {
    warnings.push(`\u7B56\u7565\u5C42 ${source}\uFF08${layerPath}\uFF09\u540C\u65F6\u8BBE\u7F6E\u4E86 cross_family.reviewer \u4E0E\u65E7\u5B57\u6BB5 review.reviewer_family\uFF0C\u4EE5 cross_family.reviewer \u4E3A\u51C6\u3002`);
  }
  if (hasNew) {
    cf["reviewer"] = layer.cross_family.reviewer;
    fieldSources["cross_family.reviewer"] = source;
  } else if (hasOld) {
    cf["reviewer"] = layer.review.reviewer_family;
    fieldSources["cross_family.reviewer"] = source;
  }
  if (layer.cross_family?.oracle !== void 0) {
    cf["oracle"] = layer.cross_family.oracle;
    fieldSources["cross_family.oracle"] = source;
  }
  acc["cross_family"] = cf;
  if (layer.review) {
    const rev = { ...acc["review"] };
    for (const k of REVIEW_SCALAR_KEYS) {
      if (layer.review[k] !== void 0) {
        rev[k] = layer.review[k];
        fieldSources[`review.${k}`] = source;
      }
    }
    delete rev["reviewer_family"];
    acc["review"] = rev;
  }
  if (layer.oracle) {
    const ora = { ...acc["oracle"] };
    for (const k of ORACLE_SCALAR_KEYS) {
      if (layer.oracle[k] !== void 0) {
        ora[k] = layer.oracle[k];
        fieldSources[`oracle.${k}`] = source;
      }
    }
    if (Object.keys(ora).length > 0) acc["oracle"] = ora;
  }
  if (layer.roles) {
    const roles = { ...acc["roles"] };
    if (layer.roles.oracle !== void 0) {
      roles["oracle"] = structuredClone(layer.roles.oracle);
      fieldSources["roles.oracle"] = source;
    }
    if (layer.roles.reviewer !== void 0) {
      roles["reviewer"] = structuredClone(layer.roles.reviewer);
      fieldSources["roles.reviewer"] = source;
    }
    acc["roles"] = roles;
  }
  if (layer.rules !== void 0) {
    acc["rules"] = structuredClone(layer.rules);
    fieldSources["rules"] = source;
  }
}
function loadPolicy(repoRoot, options) {
  let defaultPath;
  let defYaml;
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
      if (embedded === null) {
        return failLoad("default", join6(repoRoot, "policy", "default.yaml"), "Built-in default policy not found (expected policy/default.yaml).", [{ path: "/", keyword: "missing", message: "default policy file not found" }]);
      }
      defaultPath = EMBEDDED_DEFAULT_POLICY_PATH;
      defYaml = parseYamlRaw(embedded, defaultPath, "default");
    }
  }
  if (!defYaml.ok) return defYaml.err;
  const defChecked = validateOwlGatePolicy2(defYaml.parsed);
  if (!defChecked.ok) {
    const summary = defChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return failLoad("default", defaultPath, `Invalid policy config in ${defaultPath}: ${summary}`, defChecked.issues);
  }
  const base = defChecked.value;
  const baseCf = resolveCrossFamilyConfig(base);
  const rev = {};
  for (const k of REVIEW_SCALAR_KEYS) {
    if (base.review?.[k] !== void 0) rev[k] = base.review[k];
  }
  const ora = {};
  for (const k of ORACLE_SCALAR_KEYS) {
    if (base.oracle?.[k] !== void 0) ora[k] = base.oracle[k];
  }
  const acc = {
    version: 1,
    enforce: base.enforce ?? true,
    cross_family: { reviewer: baseCf.reviewer, oracle: baseCf.oracle },
    roles: { oracle: structuredClone(base.roles.oracle), reviewer: structuredClone(base.roles.reviewer) },
    ...Object.keys(rev).length > 0 ? { review: rev } : {},
    ...Object.keys(ora).length > 0 ? { oracle: ora } : {},
    rules: structuredClone(base.rules)
  };
  const fieldSources = {
    enforce: "default",
    "cross_family.reviewer": "default",
    "cross_family.oracle": "default",
    "roles.oracle": "default",
    "roles.reviewer": "default",
    rules: "default",
    ...Object.fromEntries(REVIEW_SCALAR_KEYS.map((k) => [`review.${k}`, "default"])),
    ...Object.fromEntries(ORACLE_SCALAR_KEYS.map((k) => [`oracle.${k}`, "default"]))
  };
  const warnings = [];
  const globalRelaxations = [];
  let layers = {};
  let globalHash = null;
  let repoHash = null;
  let topSource = "default";
  let topPath = defaultPath;
  const globalPath = options?.ignoreGlobal ? null : options?.globalPolicyPath !== void 0 ? options.globalPolicyPath : resolveGlobalPolicyPath(options?.env, options?.platform);
  if (globalPath && existsSync5(globalPath)) {
    const gParsed = parsePolicyOverlayFile(globalPath, "global");
    if (!gParsed.ok) return gParsed.err;
    globalHash = gParsed.sha256;
    applyLayer(acc, fieldSources, warnings, gParsed.overlay, "global", globalPath);
    const afterGlobal = validateOwlGatePolicy2(acc);
    if (!afterGlobal.ok) {
      const summary = afterGlobal.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
      return failLoad("global", globalPath, `Invalid merged policy after global layer ${globalPath}: ${summary}`, afterGlobal.issues);
    }
    if (gParsed.overlay.rules !== void 0 && !hasL2HumanGuardRule(afterGlobal.value)) {
      return failLoad("global", globalPath, `Global policy ${globalPath} cannot remove the L2 human escalation rule (INV-18).`, [{ path: "/rules", keyword: "gate_relaxation", message: "global rules must keep { when: { risk: L2 }, then: { action: human } }" }]);
    }
    const rel = detectPolicyRelaxation(
      { previous: base, next: afterGlobal.value },
      new PicomatchGlobMatcher()
    );
    if (rel.length > 0) {
      globalRelaxations.push(...rel);
      warnings.push(`\u5168\u5C40\u7B56\u7565 ${globalPath} \u653E\u5BBD\u4E86\u9ED8\u8BA4\u95E8\u7981\uFF1A${rel.join("\uFF1B")}`);
    }
    layers = { ...layers, global: globalPath };
    topSource = "global";
    topPath = globalPath;
  }
  let inheritedRepoRelaxations = [];
  let policyBeforeRepo = base;
  if (topSource === "global") {
    const checkedBeforeRepo = validateOwlGatePolicy2(acc);
    if (checkedBeforeRepo.ok) policyBeforeRepo = structuredClone(checkedBeforeRepo.value);
  }
  let inheritedFromPrimary = false;
  if (options?.repoPolicyOverride !== void 0) {
    if (options.repoPolicyOverride !== null) {
      const rParsed = parsePolicyOverlayRaw(
        options.repoPolicyOverride.raw,
        options.repoPolicyOverride.path,
        "repo"
      );
      if (!rParsed.ok) return rParsed.err;
      repoHash = rParsed.sha256;
      applyLayer(acc, fieldSources, warnings, rParsed.overlay, "repo", options.repoPolicyOverride.path);
      layers = { ...layers, repo: options.repoPolicyOverride.path };
      topSource = "repo";
      topPath = options.repoPolicyOverride.path;
    }
  } else {
    const effectiveRepoRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
    const repoPolicyPath = join6(effectiveRepoRoot, POLICY_REL_PATH);
    const isInheritedPrimary = !sameFsPath(effectiveRepoRoot, repoRoot);
    if (existsSync5(repoPolicyPath)) {
      const rParsed = parsePolicyOverlayFile(repoPolicyPath, "repo");
      if (!rParsed.ok) {
        return { ...rParsed.err, ...isInheritedPrimary ? { inheritedFromPrimary: true } : {} };
      }
      repoHash = rParsed.sha256;
      applyLayer(acc, fieldSources, warnings, rParsed.overlay, "repo", repoPolicyPath);
      layers = { ...layers, repo: repoPolicyPath };
      topSource = "repo";
      topPath = repoPolicyPath;
      if (isInheritedPrimary) {
        inheritedFromPrimary = true;
        warnings.push(`\u5F53\u524D\u5DE5\u4F5C\u6811\u7EE7\u627F\u4E86\u4E3B\u4ED3\u7B56\u7565\u6587\u4EF6\uFF1A${repoPolicyPath}`);
      }
    }
  }
  const finalChecked = validateOwlGatePolicy2(acc);
  if (!finalChecked.ok) {
    const summary = finalChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    const err = failLoad(topSource, topPath, `Invalid merged policy config in ${topPath}: ${summary}`, finalChecked.issues);
    return topSource === "repo" && inheritedFromPrimary ? { ...err, inheritedFromPrimary: true } : err;
  }
  if (inheritedFromPrimary) {
    const rel = detectPolicyRelaxation(
      { previous: policyBeforeRepo, next: finalChecked.value },
      new PicomatchGlobMatcher()
    );
    if (rel.length > 0) {
      inheritedRepoRelaxations = [...rel];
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
  const mkGlobalWarning = (err) => ({
    path: err.path,
    notifyTitle: "owlgate: \u5168\u5C40\u7B56\u7565\u6709\u8BEF\uFF08\u5DF2\u5FFD\u7565\u5168\u5C40\u5C42\u5E76\u7EE7\u7EED\u62E6\u622A\uFF09",
    notifyBody: `${err.error}\u3002\u8BF7\u4FEE\u590D ${err.path} \u540E\u8FD0\u884C \`owlgate config show\` \u9A8C\u8BC1\u3002`,
    issues: err.issues
  });
  const mkInheritedRepoWarning = (err) => ({
    path: err.path,
    notifyTitle: "owlgate: \u4E3B\u4ED3\u7B56\u7565\u6709\u8BEF\uFF08\u5DF2\u5FFD\u7565\u4E3B\u4ED3\u5C42\u5E76\u7EE7\u7EED\u62E6\u622A\uFF09",
    notifyBody: `${err.error}\u3002\u8BF7\u4FEE\u590D ${err.path} \u540E\u8FD0\u884C \`owlgate config show\` \u9A8C\u8BC1\u3002`,
    issues: err.issues
  });
  const toHookOk = (okRes, extra = {}) => ({
    passThrough: false,
    source: okRes.source,
    path: okRes.path,
    policy: okRes.policy,
    layers: okRes.layers,
    fieldSources: okRes.fieldSources,
    globalRelaxations: okRes.globalRelaxations,
    ...okRes.inheritedRepoRelaxations ? { inheritedRepoRelaxations: okRes.inheritedRepoRelaxations } : {},
    ...extra.globalWarning ? { globalWarning: extra.globalWarning } : {},
    ...extra.inheritedRepoWarning ? { inheritedRepoWarning: extra.inheritedRepoWarning } : {}
  });
  const res = loadPolicy(repoRoot, options);
  if (res.ok) return toHookOk(res);
  if (res.source === "global") {
    const globalWarning = mkGlobalWarning(res);
    const fb = loadPolicy(repoRoot, { ...options, ignoreGlobal: true });
    if (fb.ok) return toHookOk(fb, { globalWarning });
    if (fb.inheritedFromPrimary) {
      const inheritedRepoWarning = mkInheritedRepoWarning(fb);
      const defOnly = loadPolicy(repoRoot, { ...options, ignoreGlobal: true, repoPolicyOverride: null });
      if (defOnly.ok) return toHookOk(defOnly, { globalWarning, inheritedRepoWarning });
    }
    return {
      passThrough: true,
      path: fb.path,
      notifyTitle: "owlgate: \u7B56\u7565\u914D\u7F6E\u6709\u8BEF\uFF08\u672C\u6B21\u653E\u884C\uFF09",
      notifyBody: `${fb.error}\u3002\u8BF7\u4FEE\u590D\u540E\u8FD0\u884C \`owlgate policy test\` \u9A8C\u8BC1\u3002`,
      issues: fb.issues
    };
  }
  if (res.inheritedFromPrimary) {
    const inheritedRepoWarning = mkInheritedRepoWarning(res);
    const fb = loadPolicy(repoRoot, { ...options, repoPolicyOverride: null });
    if (fb.ok) return toHookOk(fb, { inheritedRepoWarning });
    if (fb.source === "global") {
      const globalWarning = mkGlobalWarning(fb);
      const defOnly = loadPolicy(repoRoot, { ...options, ignoreGlobal: true, repoPolicyOverride: null });
      if (defOnly.ok) return toHookOk(defOnly, { globalWarning, inheritedRepoWarning });
    }
  }
  return {
    passThrough: true,
    path: res.path,
    notifyTitle: "owlgate: \u7B56\u7565\u914D\u7F6E\u6709\u8BEF\uFF08\u672C\u6B21\u653E\u884C\uFF09",
    notifyBody: `${res.error}\u3002\u8BF7\u4FEE\u590D\u540E\u8FD0\u884C \`owlgate policy test\` \u9A8C\u8BC1\u3002`,
    issues: res.issues
  };
}
function loadBundledL2Rules(repoRoot) {
  const repoRules = join6(repoRoot, "policy", "l2-rules.yaml");
  if (existsSync5(repoRules)) return loadL2RulesFromYaml(repoRules);
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged ? loadL2RulesFromYaml(packaged) : { version: 1, path_globs: [], command_patterns: [], change_types: [] };
}

// src/adapters/orca-cli/index.ts
import { spawnSync } from "node:child_process";
import { existsSync as existsSync6 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join7 } from "node:path";

// src/adapters/orca-cli/port.ts
import { execFile, spawn as spawn2 } from "node:child_process";
import { promisify } from "node:util";

// src/adapters/orca-cli/receipt.ts
import { createHash as createHash3 } from "node:crypto";

// src/adapters/orca-cli/port.ts
var execFileAsync = promisify(execFile);
var MAX_BUFFER = 16 * 1024 * 1024;

// src/adapters/orca-cli/index.ts
function resolveOrcaCliBin(platform = process.platform, homeDir = homedir4()) {
  const candidates = [];
  const dataDir = process.env["ORCA_USER_DATA_PATH"];
  if (dataDir) {
    candidates.push(
      ...platform === "win32" ? [join7(dataDir, "cli", "bin", "orca.exe"), join7(dataDir, "cli", "bin", "orca.cmd")] : [join7(dataDir, "cli", "bin", "orca")]
    );
  }
  if (platform === "darwin") {
    candidates.push(
      join7(homeDir, "Library", "Application Support", "orca", "cli", "bin", "orca"),
      "/Applications/Orca.app/Contents/Resources/cli/bin/orca",
      "/opt/homebrew/bin/orca",
      "/usr/local/bin/orca",
      join7(homeDir, ".local", "bin", "orca")
    );
  } else if (platform === "win32") {
    const appData = process.env["APPDATA"] ?? join7(homeDir, "AppData", "Roaming");
    const localAppData = process.env["LOCALAPPDATA"] ?? join7(homeDir, "AppData", "Local");
    candidates.push(
      join7(appData, "orca", "cli", "bin", "orca.exe"),
      join7(appData, "orca", "cli", "bin", "orca.cmd"),
      // Where the Windows installer puts the CLI; it is not on a worker's PATH.
      join7(localAppData, "Programs", "orca", "resources", "bin", "orca.exe")
    );
  } else {
    const xdg = process.env["XDG_CONFIG_HOME"] ?? join7(homeDir, ".config");
    candidates.push(join7(xdg, "orca", "cli", "bin", "orca"), join7(homeDir, ".local", "bin", "orca"), "/usr/local/bin/orca");
  }
  return candidates.find((p) => existsSync6(p)) ?? "orca";
}
function defaultOrcaExec(args) {
  const res = spawnSync(resolveOrcaCliBin(), [...args], { encoding: "utf8", timeout: 1e4 });
  if (res.status !== 0 || !res.stdout) return null;
  return res.stdout.trim();
}
function parseInstalledAgents(jsonRaw) {
  const parsed = JSON.parse(jsonRaw);
  if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
  return parsed.result.agents.filter((a) => typeof a.id === "string" && typeof a.name === "string");
}
function listInstalledOrcaAgents(environment, execFn = defaultOrcaExec) {
  const envArgs = environment ? ["--environment", environment] : [];
  const installedRaw = execFn(["agent", "installed", ...envArgs, "--json"]);
  if (!installedRaw) return [];
  try {
    return parseInstalledAgents(installedRaw);
  } catch {
    return [];
  }
}
function parseWorktreeAgents(jsonRaw) {
  let parsed;
  try {
    parsed = JSON.parse(jsonRaw);
  } catch {
    return [];
  }
  if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
  const out = [];
  for (const a of parsed.result.agents) {
    if (typeof a.agent !== "string" || !a.agent.trim()) continue;
    out.push({
      agent: a.agent,
      ...typeof a.model === "string" ? { model: a.model } : {},
      ...typeof a.state === "string" ? { state: a.state } : {},
      ...typeof a.paneKey === "string" ? { paneKey: a.paneKey } : {},
      ...typeof a.title === "string" ? { title: a.title } : {},
      ...typeof a.orcaSessionId === "string" ? { orcaSessionId: a.orcaSessionId } : {},
      ...typeof a.sessionId === "string" ? { sessionId: a.sessionId } : {}
    });
  }
  return out;
}

// src/adapters/sqlite/readonly.ts
import { existsSync as existsSync7 } from "node:fs";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
function readRemindDbState(dbPath, query) {
  if (!dbPath || dbPath === ":memory:" || !existsSync7(dbPath)) {
    return null;
  }
  let db = null;
  try {
    db = new DatabaseSync2(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 200;");
    } catch {
    }
    let guidanceSetting = null;
    try {
      const row = db.prepare("SELECT value FROM settings WHERE key = 'guidance'").get();
      if (row && row["value"] != null) guidanceSetting = String(row["value"]);
    } catch {
      guidanceSetting = null;
    }
    let activeWorkerRound = null;
    const handle = query.terminalHandle?.trim();
    if (handle) {
      try {
        const row = db.prepare(
          `SELECT c.case_id, c.worktree_path, c.updated_at, r.started_at
             FROM rounds r
             JOIN cases c ON c.case_id = r.case_id
             WHERE r.terminal_handle = ? AND c.status = 'running'
             ORDER BY c.updated_at DESC
             LIMIT 1`
        ).get(handle);
        if (row && row["case_id"] != null && row["updated_at"] != null) {
          activeWorkerRound = {
            caseId: String(row["case_id"]),
            worktreePath: row["worktree_path"] == null ? null : String(row["worktree_path"]),
            updatedAt: String(row["updated_at"]),
            startedAt: row["started_at"] == null ? null : String(row["started_at"])
          };
        }
      } catch {
        activeWorkerRound = null;
      }
    }
    const normWt = query.worktreePath ? normalizeWorktreePath(query.worktreePath) : null;
    let latestRunningCaseUpdatedAt = null;
    if (normWt) {
      try {
        const row = db.prepare(
          `SELECT updated_at FROM cases
             WHERE worktree_path = ? AND status = 'running'
             ORDER BY updated_at DESC
             LIMIT 1`
        ).get(normWt);
        if (row && row["updated_at"] != null) {
          latestRunningCaseUpdatedAt = String(row["updated_at"]);
        }
      } catch {
        latestRunningCaseUpdatedAt = null;
      }
    }
    const repo = query.repo?.trim() || null;
    const branch = query.branch?.trim() || null;
    let approvedPlanCaseId = null;
    try {
      let row;
      if (repo && branch) {
        row = db.prepare(
          `SELECT case_id FROM cases
             WHERE role = 'oracle' AND kind = 'plan' AND status = 'approve'
               AND repo = ? AND branch = ?
             ORDER BY updated_at DESC
             LIMIT 1`
        ).get(repo, branch);
      }
      if (!row && normWt) {
        row = db.prepare(
          `SELECT case_id FROM cases
             WHERE role = 'oracle' AND kind = 'plan' AND status = 'approve'
               AND worktree_path = ?
             ORDER BY updated_at DESC
             LIMIT 1`
        ).get(normWt);
      }
      if (row && row["case_id"] != null) {
        approvedPlanCaseId = String(row["case_id"]);
      }
    } catch {
      approvedPlanCaseId = null;
    }
    let latestReviewedSha = null;
    let latestReviewedStatus = null;
    try {
      let row;
      if (repo && branch) {
        row = db.prepare(
          `SELECT last_reviewed_sha, status FROM cases
             WHERE role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')
               AND repo = ? AND branch = ?
             ORDER BY updated_at DESC
             LIMIT 1`
        ).get(repo, branch);
      }
      if (!row && normWt) {
        row = db.prepare(
          `SELECT last_reviewed_sha, status FROM cases
             WHERE role = 'reviewer' AND kind = 'review' AND status IN ('pass', 'skipped')
               AND worktree_path = ?
             ORDER BY updated_at DESC
             LIMIT 1`
        ).get(normWt);
      }
      if (row) {
        latestReviewedSha = row["last_reviewed_sha"] == null ? null : String(row["last_reviewed_sha"]);
        latestReviewedStatus = row["status"] == null ? null : String(row["status"]);
      }
    } catch {
      latestReviewedSha = null;
      latestReviewedStatus = null;
    }
    return {
      guidanceSetting,
      activeWorkerRound,
      latestRunningCaseUpdatedAt,
      approvedPlanCaseId,
      latestReviewedSha,
      latestReviewedStatus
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

// src/apps/cli/commands/guidance-cmd.ts
var DISPLAY_NAMES = {
  claude: "Claude",
  antigravity: "Antigravity",
  codex: "Codex"
};
function discoverInstalledAgentsForGuidance(opts) {
  const fromOrca = opts?.installedAgents ?? listInstalledOrcaAgents();
  if (fromOrca.length > 0) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const a of fromOrca) {
      const norm = normalizeGuidanceAgentId(a.id);
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push({ id: norm, name: a.name || norm });
    }
    return out;
  }
  const fallback = [];
  if (discoverClaudeSettingsPaths(opts).length > 0) {
    fallback.push({ id: "claude", name: DISPLAY_NAMES.claude });
  }
  if (discoverAntigravityHookPaths(opts).length > 0) {
    fallback.push({ id: "antigravity", name: DISPLAY_NAMES.antigravity });
  }
  if (discoverCodexHookLocations(opts).present) {
    fallback.push({ id: "codex", name: DISPLAY_NAMES.codex });
  }
  return fallback;
}
function buildGuidanceStatus(opts) {
  const dbPath = opts?.v1DbPath ?? defaultV1DbPath();
  const dbState = readRemindDbState(dbPath, {});
  const guidanceEnabled = dbState?.guidanceSetting !== "0";
  const installed = discoverInstalledAgentsForGuidance(opts);
  const agents = installed.map((agent) => {
    const normId = normalizeGuidanceAgentId(agent.id);
    if (!isSupportedGuidanceAgent(normId)) {
      return summarizeAgentGuidanceStatus({
        id: normId,
        name: agent.name,
        guidanceEnabled,
        configPaths: []
      });
    }
    const configPaths = inspectClientGuidanceHooks(normId, {
      ...opts,
      agentInstalled: true
    });
    return summarizeAgentGuidanceStatus({
      id: normId,
      name: agent.name || DISPLAY_NAMES[normId],
      guidanceEnabled,
      configPaths
    });
  });
  return { enabled: guidanceEnabled, agents };
}
function formatGuidanceStatusText(status) {
  const stateLabels = {
    active: "\u5DF2\u751F\u6548",
    paused_by_switch: "\u5DF2\u5173\u95ED",
    not_installed: "\u672A\u5B89\u88C5",
    partial: "\u90E8\u5206\u751F\u6548",
    needs_trust: "\u5F85\u786E\u8BA4\u4FE1\u4EFB",
    disabled_by_user: "\u5DF2\u88AB\u7981\u7528",
    unsupported: "\u6682\u4E0D\u652F\u6301"
  };
  const lines = [
    `OwlGate \u81EA\u52A8\u63D0\u9192\uFF1A${status.enabled ? "\u5DF2\u5F00\u542F" : "\u5DF2\u5173\u95ED"}`,
    ...status.agents.length === 0 ? ["  (\u672A\u68C0\u6D4B\u5230\u5DF2\u5B89\u88C5 Agent)"] : status.agents.map((a) => {
      const hint = a.actionHint ? ` \u2014 ${a.actionHint}` : "";
      return `  - ${a.name} (${a.id}): ${stateLabels[a.state]} \xB7 ${a.reason}${hint}`;
    })
  ];
  return `${lines.join("\n")}
`;
}
function resolveTargetAgents(explicitAgentRaw, installed) {
  if (explicitAgentRaw !== void 0) {
    const norm = normalizeGuidanceAgentId(explicitAgentRaw);
    if (!isSupportedGuidanceAgent(norm)) {
      return {
        ok: false,
        error: `\u4E0D\u652F\u6301\u7684 Agent "${explicitAgentRaw}"\u3002\u5F53\u524D\u652F\u6301\uFF1A${SUPPORTED_GUIDANCE_AGENTS.join(", ")}\u3002`
      };
    }
    return { ok: true, targets: [norm] };
  }
  const detectedSupported = installed.map((a) => normalizeGuidanceAgentId(a.id)).filter((id) => isSupportedGuidanceAgent(id));
  return {
    ok: true,
    targets: detectedSupported
  };
}
async function handleGuidance(args, ctx, extraOpts) {
  const sub = (args.positionals[1] ?? "status").toLowerCase();
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const baseOpts = {
    v1DbPath: dbPath,
    ...ctx.env ? { env: ctx.env } : {},
    ...extraOpts?.installedAgents ? { installedAgents: extraOpts.installedAgents } : {},
    ...extraOpts?.homeDir ? { homeDir: extraOpts.homeDir } : {},
    ...extraOpts?.platform ? { platform: extraOpts.platform } : {},
    ...extraOpts?.launcherInput ? { launcherInput: extraOpts.launcherInput } : {},
    ...extraOpts?.openCodexSession ? { openCodexSession: extraOpts.openCodexSession } : {}
  };
  if (sub === "status") {
    const status = buildGuidanceStatus(baseOpts);
    const res = okOutput("guidance", { ...status });
    return { ...res, plainText: formatGuidanceStatusText(status) };
  }
  if (sub === "on" || sub === "off") {
    const store = new SqliteV1Store(dbPath);
    try {
      store.setSetting("guidance", sub === "on" ? "1" : "0");
    } finally {
      store.close();
    }
    const status = buildGuidanceStatus(baseOpts);
    const res = okOutput("guidance", { action: sub, ...status });
    return { ...res, plainText: formatGuidanceStatusText(status) };
  }
  if (sub === "install" || sub === "uninstall") {
    const explicitAgent = stringFlag(args.flags, "agent");
    const installed = discoverInstalledAgentsForGuidance(baseOpts);
    const targetRes = resolveTargetAgents(explicitAgent, installed);
    if (!targetRes.ok) {
      return errorOutput("guidance", "UNSUPPORTED_AGENT", targetRes.error, 2);
    }
    const updatedPaths = [];
    const warnings = [];
    let preservedInertSlots = 0;
    let codexTrust;
    for (const agentId of targetRes.targets) {
      const res2 = sub === "install" ? installClientGuidanceHooks(agentId, baseOpts) : uninstallClientGuidanceHooks(agentId, baseOpts);
      updatedPaths.push(...res2.updatedPaths);
      preservedInertSlots += res2.preservedInertSlots;
      warnings.push(...res2.warnings);
      if (res2.codexPending) {
        codexTrust = await trustInstalledCodexHooks(res2.codexPending, baseOpts);
      }
    }
    if (targetRes.targets.length === 0) {
      warnings.push(
        sub === "install" ? "\u5F53\u524D\u4E3B\u673A\u672A\u68C0\u6D4B\u5230\u652F\u6301\u81EA\u52A8\u63D0\u9192\u7684\u5DF2\u5B89\u88C5 Agent\uFF0C\u672A\u5199\u5165\u4EFB\u4F55\u5BA2\u6237\u7AEF\u914D\u7F6E\u3002" : "\u5F53\u524D\u4E3B\u673A\u672A\u68C0\u6D4B\u5230\u652F\u6301\u81EA\u52A8\u63D0\u9192\u7684\u5DF2\u5B89\u88C5 Agent\uFF0C\u672A\u4FEE\u6539\u4EFB\u4F55\u5BA2\u6237\u7AEF\u914D\u7F6E\u3002"
      );
    }
    if (sub === "install" && targetRes.targets.length > 0) {
      const store = new SqliteV1Store(dbPath);
      try {
        store.setSetting("guidance", "1");
      } finally {
        store.close();
      }
    }
    const status = buildGuidanceStatus(baseOpts);
    const res = okOutput(
      "guidance",
      {
        action: sub,
        targets: targetRes.targets,
        updatedPaths,
        preservedInertSlots,
        ...codexTrust ? { codexTrust } : {},
        ...status
      },
      warnings
    );
    const extraLines = [
      ...updatedPaths.length > 0 ? [`\u5DF2\u66F4\u65B0\uFF1A${updatedPaths.join("\u3001")}`] : [],
      ...codexTrust ? formatCodexTrustReceipt(codexTrust) : [],
      ...warnings.map((w) => `\u6CE8\u610F\uFF1A${w}`)
    ];
    return {
      ...res,
      plainText: `${formatGuidanceStatusText(status)}${extraLines.length > 0 ? `${extraLines.join("\n")}
` : ""}`
    };
  }
  return errorOutput(
    "guidance",
    "INVALID_SUBCOMMAND",
    `\u672A\u77E5\u5B50\u547D\u4EE4 "${sub}"\u3002\u7528\u6CD5\uFF1Aowlgate guidance <install|uninstall|on|off|status> [--agent <claude|antigravity|codex>]`,
    2
  );
}

// src/apps/plugin/diagnostics.ts
var MAX_DETAIL_CHARS = 600;
var DEFAULT_MAX_ENTRIES = 150;
var SENSITIVE_KEY_NAME = `(?:["'])?[A-Za-z0-9_-]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API[-_]?KEY|PRIVATE[-_]?KEY|ACCESS[-_]?KEY|AUTH[-_]?KEY|CREDENTIAL|COOKIE|SESSION[-_]?ID|AUTHORIZATION)[A-Za-z0-9_-]*(?:["'])?`;
var KV_PREFIX = `${SENSITIVE_KEY_NAME}\\s*[:=]\\s*`;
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
  [/([?&][A-Za-z0-9_-]*(?:token|secret|password|passwd|api[-_]?key|access[-_]?key|auth[-_]?key|credential|cookie|session[-_]?id)[A-Za-z0-9_-]*=)[^&\s"'#]+/gi, "$1[REDACTED]"],
  [new RegExp(`(${KV_PREFIX})[^\\s"',;}\\]]+`, "gi"), "$1[REDACTED]"]
];
function applySecretPatterns(raw) {
  let out = raw;
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}
function redactStructuredJsonStrings(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return raw;
  try {
    const parsed = JSON.parse(trimmed);
    const keyRe = /(?:token|secret|password|passwd|api[-_]?key|private[-_]?key|access[-_]?key|auth[-_]?key|credential|cookie|session[-_]?id|authorization)/i;
    const scrub = (node, sensitive = false) => {
      if (Array.isArray(node)) return node.map((item) => scrub(item, sensitive));
      if (node && typeof node === "object") {
        const out = {};
        for (const [k, v] of Object.entries(node)) {
          const childSensitive = sensitive || keyRe.test(k);
          out[k] = childSensitive && typeof v === "string" ? "[REDACTED]" : scrub(v, childSensitive);
        }
        return out;
      }
      if (typeof node === "string") return sensitive ? "[REDACTED]" : applySecretPatterns(node);
      return node;
    };
    return JSON.stringify(scrub(parsed));
  } catch {
    return raw;
  }
}
function redactSecrets(raw) {
  return applySecretPatterns(redactStructuredJsonStrings(raw));
}
function sanitizeLogDetail(raw, maxChars = MAX_DETAIL_CHARS) {
  const cleaned = redactSecrets(raw).replace(/\s+/g, " ").trim();
  return cleaned.length <= maxChars ? cleaned : `${cleaned.slice(0, maxChars - 1)}\u2026`;
}
var DiagnosticRingBuffer = class {
  entries = [];
  maxEntries;
  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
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
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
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
  const header = [
    "=== OwlGate Diagnostics ===",
    `Generated: ${meta.generatedAt}`,
    `Plugin: v${meta.pluginVersion}`,
    `Runtime: ${meta.platform} (Node ${meta.nodeVersion})`,
    `Active Host: ${meta.activeHostId} (CLI=${meta.cliVersion ?? "unknown"})`,
    `Hosts: ${redactSecrets(meta.hostsSummary || "none")}`,
    ...meta.localCliPath ? [`CLI Path: ${redactSecrets(meta.localCliPath)}`] : [],
    ...meta.connection ? [`Connection: ${redactSecrets(meta.connection)}`] : [],
    "",
    `--- Events (${meta.entries.length}) ---`
  ];
  const lines = meta.entries.map((e) => {
    const ctx = [e.hostId, e.durationMs !== void 0 ? `${e.durationMs}ms` : void 0].filter(Boolean);
    return `${e.at} [${e.level.toUpperCase().padEnd(5, " ")}] [${e.source}] ${e.event}${ctx.length ? ` (${ctx.join(", ")})` : ""}: ${sanitizeLogDetail(e.detail)}`;
  });
  return [...header, ...lines.length > 0 ? lines : ["(no events recorded)"], ""].join("\n");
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
    if (!e) {
      e = { samples: [], lastRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null };
      this.byHost.set(hostId, e);
    }
    const dur = Math.max(0, Math.round(sample.durationMs));
    if (sample.transport) e.lastTransport = sample.transport;
    if (sample.ok) {
      e.samples.push(dur);
      if (e.samples.length > this.maxPerHost) e.samples.splice(0, e.samples.length - this.maxPerHost);
      e.lastRoundTripMs = dur;
      e.lastOkAt = sample.atMs;
      e.lastError = null;
      if (sample.spawns !== null) e.spawnsPerCall = sample.spawns;
    } else {
      e.lastError = sample.error ? sanitizeLogDetail(sample.error) : "\u8FDE\u63A5\u5931\u8D25";
    }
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

// src/apps/plugin/host-key.ts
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
import { existsSync as existsSync11 } from "node:fs";

// src/apps/shared/review-gate.ts
import { existsSync as existsSync10 } from "node:fs";

// src/apps/cli/commands/review-helpers.ts
import { existsSync as existsSync9, readFileSync as readFileSync6 } from "node:fs";
import { join as join8 } from "node:path";
function resolveReviewBaseDetails(repoRoot, headSha, explicitBase, knownBranch) {
  if (explicitBase) {
    try {
      return { baseSha: getMergeBase(repoRoot, explicitBase, headSha), usedRollingParentFallback: false };
    } catch {
      return { baseSha: null, usedRollingParentFallback: false };
    }
  }
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const defaultBranch = resolveDefaultBranch(repoRoot, currentBranch);
  const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
  if (targetRef !== currentBranch) {
    try {
      const mb = getMergeBase(repoRoot, targetRef, headSha);
      if (mb && mb !== headSha) {
        return { baseSha: mb, usedRollingParentFallback: false };
      }
    } catch {
    }
  }
  if (targetRef === currentBranch || targetRef === defaultBranch) {
    try {
      return {
        baseSha: runGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]),
        usedRollingParentFallback: true
      };
    } catch {
      return { baseSha: null, usedRollingParentFallback: false };
    }
  }
  try {
    return { baseSha: getMergeBase(repoRoot, targetRef, headSha), usedRollingParentFallback: false };
  } catch {
    return { baseSha: null, usedRollingParentFallback: false };
  }
}
function collectRangeChangedFiles(repoRoot, baseSha, headSha) {
  const raw = runGitRaw(repoRoot, ["diff", "-z", "--numstat", baseSha, headSha]);
  const tokens = raw.split("\0");
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const parts = entry.split("	");
    if (parts.length < 3) continue;
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const deleted = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const pathPart = parts.slice(2).join("	");
    if (pathPart === "") {
      const oldPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      i += 2;
      const target = newPath || oldPath;
      if (target) out.push({ path: target, added, deleted });
    } else {
      out.push({ path: pathPart, added, deleted });
    }
  }
  return out;
}
function resolveGitTreeBlob(repoRoot, ref, relPath) {
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean).map((seg) => ({ seg, fromSymlink: false }));
  const prefix = [];
  let hops = 0;
  while (parts.length > 0) {
    const item = parts.shift();
    const { seg, fromSymlink } = item;
    if (seg === ".") continue;
    if (seg === "..") {
      if (prefix.length === 0) {
        return { status: "broken", reason: `Symlink escapes repository at ${relPath}` };
      }
      prefix.pop();
      continue;
    }
    const candidate = [...prefix, seg].join("/");
    let line = "";
    try {
      line = runGitRaw(repoRoot, ["ls-tree", ref, "--", candidate]).trim();
    } catch {
      return fromSymlink ? { status: "broken", reason: `Broken symlink target ${candidate}` } : { status: "absent" };
    }
    if (!line) {
      return fromSymlink ? { status: "broken", reason: `Broken symlink target ${candidate}` } : { status: "absent" };
    }
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return { status: "broken", reason: `Unreadable tree entry at ${candidate}` };
    const mode = m[1];
    const kind = m[2];
    const sha = m[3];
    if (mode === "120000") {
      hops += 1;
      if (hops > 8) return { status: "broken", reason: `Symlink loop at ${relPath}` };
      let linkTarget = "";
      try {
        linkTarget = runGitRaw(repoRoot, ["cat-file", "blob", sha]).trim();
      } catch {
        return { status: "broken", reason: `Unreadable symlink at ${candidate}` };
      }
      if (!linkTarget || linkTarget.startsWith("/")) {
        return { status: "broken", reason: `Absolute or empty symlink at ${candidate}` };
      }
      const linkParts = linkTarget.split("/").filter(Boolean).map((s) => ({ seg: s, fromSymlink: true }));
      parts.unshift(...linkParts);
      continue;
    }
    if (parts.length > 0) {
      if (kind !== "tree") {
        return fromSymlink ? { status: "broken", reason: `Expected directory at ${candidate}` } : { status: "absent" };
      }
      prefix.push(seg);
    } else {
      if (kind !== "blob") {
        return fromSymlink ? { status: "broken", reason: `Expected blob at ${candidate}` } : { status: "absent" };
      }
      return { status: "found", blobSha: sha };
    }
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
  if (packaged && existsSync9(packaged)) {
    return { raw: readFileSync6(packaged, "utf8"), path: packaged };
  }
  const embedded = getEmbeddedDefaultPolicyRaw();
  return embedded !== null ? { raw: embedded, path: EMBEDDED_DEFAULT_POLICY_PATH } : null;
}
function isOwlgateDevCheckoutAtRef(repoRoot, ref) {
  const pkgEntry = readGitFileAtRef(repoRoot, ref, "package.json");
  if (pkgEntry.status !== "found") return false;
  try {
    return JSON.parse(pkgEntry.raw).name === "owlgate";
  } catch {
    return false;
  }
}
function resolveRefPolicyOverrides(repoRoot, ref) {
  let repoPolicyOverride = null;
  let defaultPolicyOverride;
  if (ref) {
    const repoEntry = readGitFileAtRef(repoRoot, ref, POLICY_REL_PATH);
    if (repoEntry.status === "broken") {
      return {
        ok: false,
        path: `${ref.slice(0, 7)}:${POLICY_REL_PATH}`,
        error: `Invalid policy at ${ref.slice(0, 7)}: ${repoEntry.reason}`
      };
    }
    if (repoEntry.status === "found") {
      repoPolicyOverride = {
        raw: repoEntry.raw,
        path: `${ref.slice(0, 7)}:${POLICY_REL_PATH}`
      };
    }
    const defEntry = readGitFileAtRef(repoRoot, ref, "policy/default.yaml");
    if (defEntry.status !== "absent" && isOwlgateDevCheckoutAtRef(repoRoot, ref)) {
      if (defEntry.status === "broken") {
        return {
          ok: false,
          path: `${ref.slice(0, 7)}:policy/default.yaml`,
          error: `Invalid policy at ${ref.slice(0, 7)}: ${defEntry.reason}`
        };
      }
      defaultPolicyOverride = {
        raw: defEntry.raw,
        path: `${ref.slice(0, 7)}:policy/default.yaml`
      };
    } else {
      const packaged = readPackagedDefaultOverride();
      if (!packaged) {
        return {
          ok: false,
          path: "policy/default.yaml",
          error: `Unable to load default policy for commit ${ref.slice(0, 7)}`
        };
      }
      defaultPolicyOverride = packaged;
    }
  } else {
    const packaged = readPackagedDefaultOverride();
    if (packaged) defaultPolicyOverride = packaged;
  }
  return {
    ok: true,
    repoPolicyOverride,
    ...defaultPolicyOverride ? { defaultPolicyOverride } : {}
  };
}
function resolvePolicyForRef(repoRoot, ref, options) {
  const resolved = resolveRefPolicyOverrides(repoRoot, ref);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  const hookRes = resolvePolicyForHook(repoRoot, {
    ...options,
    ...resolved.defaultPolicyOverride ? { defaultPolicyOverride: resolved.defaultPolicyOverride } : {},
    repoPolicyOverride: resolved.repoPolicyOverride
  });
  if (hookRes.passThrough) {
    return { ok: false, error: hookRes.notifyBody };
  }
  return { ok: true, policy: hookRes.policy, hook: hookRes };
}
function readL2RulesRawAtRef(repoRoot, ref) {
  if (ref) {
    const res = readGitFileAtRef(repoRoot, ref, "policy/l2-rules.yaml");
    if (res.status === "found") return res.raw;
    if (res.status === "broken") return `__BROKEN__:${res.reason}`;
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged && existsSync9(packaged) ? readFileSync6(packaged, "utf8") : null;
}
function resolveRefPolicyAndL2Keys(repoRoot, ref) {
  let out = "";
  try {
    out = runGitRaw(repoRoot, [
      "ls-tree",
      ref,
      "--",
      ".owlgate",
      "policy",
      POLICY_REL_PATH,
      "policy/default.yaml",
      "policy/l2-rules.yaml"
    ]).trim();
  } catch {
    return null;
  }
  const entries = /* @__PURE__ */ new Map();
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t(.+)$/.exec(line);
    if (m) entries.set(m[4], { mode: m[1], kind: m[2], sha: m[3] });
  }
  const keyFor = (rel) => {
    const topDir = rel.split("/")[0];
    const dirEntry = entries.get(topDir);
    if (dirEntry && dirEntry.mode === "120000") {
      const resolved2 = resolveGitTreeBlob(repoRoot, ref, rel);
      return resolved2.status === "found" ? resolved2.blobSha : resolved2.status === "broken" ? `broken:${rel}` : null;
    }
    const e = entries.get(rel);
    if (!e) return null;
    if (e.mode !== "120000" && e.kind === "blob") return e.sha;
    const resolved = resolveGitTreeBlob(repoRoot, ref, rel);
    return resolved.status === "found" ? resolved.blobSha : `broken:${rel}`;
  };
  const repoKey = keyFor(POLICY_REL_PATH) ?? "none";
  const rawDefaultKey = keyFor("policy/default.yaml");
  const defaultKey = rawDefaultKey !== null && isOwlgateDevCheckoutAtRef(repoRoot, ref) ? rawDefaultKey : "packaged:policy";
  const policyKey = `${repoKey}|${defaultKey}`;
  const l2Key = keyFor("policy/l2-rules.yaml") ?? "packaged:l2";
  return { policyKey, l2Key };
}
function resolvePolicyDiffForRange(repoRoot, baseSha, targetRef, workingCopyPolicy, options) {
  if (baseSha && targetRef !== null) {
    const prevKeys = resolveRefPolicyAndL2Keys(repoRoot, baseSha);
    const nextKeys = resolveRefPolicyAndL2Keys(repoRoot, targetRef);
    if (prevKeys && nextKeys && prevKeys.policyKey === nextKeys.policyKey && prevKeys.l2Key === nextKeys.l2Key) {
      return void 0;
    }
  }
  const prevRes = resolvePolicyForRef(repoRoot, baseSha, options);
  if (!prevRes.ok) return void 0;
  const prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
  if (targetRef !== null) {
    const nextRes = resolvePolicyForRef(repoRoot, targetRef, options);
    const nextL22 = readL2RulesRawAtRef(repoRoot, targetRef);
    const l2Changed2 = prevL2 !== nextL22;
    if (!nextRes.ok) return void 0;
    return {
      previous: prevRes.policy,
      next: nextRes.policy,
      ...l2Changed2 ? { l2RulesRemovedOrWeakened: true } : {}
    };
  }
  if (!workingCopyPolicy) return void 0;
  const workingL2Path = join8(repoRoot, "policy", "l2-rules.yaml");
  const nextL2 = existsSync9(workingL2Path) ? readFileSync6(workingL2Path, "utf8") : readL2RulesRawAtRef(repoRoot, null);
  const normEol = (s) => s === null ? null : s.replace(/\r\n/g, "\n");
  const l2Changed = normEol(prevL2) !== normEol(nextL2);
  return {
    previous: prevRes.policy,
    next: workingCopyPolicy,
    ...l2Changed ? { l2RulesRemovedOrWeakened: true } : {}
  };
}

// src/apps/shared/clean-sync.ts
function parseRawDiffZ(raw) {
  if (!raw) return [];
  const tokens = raw.split("\0");
  const out = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const meta = tokens[i];
    const path = tokens[i + 1];
    if (!meta || !path) continue;
    const trimmed = meta.startsWith(":") ? meta.slice(1) : meta;
    const parts = trimmed.trim().split(/\s+/);
    if (parts.length < 5) continue;
    out.push({
      path,
      oldMode: parts[0],
      newMode: parts[1],
      oldBlob: parts[2],
      newBlob: parts[3],
      status: parts[4]
    });
  }
  return out;
}
function parseBinaryPathsFromNumstatZ(raw) {
  const out = /* @__PURE__ */ new Set();
  if (!raw) return out;
  for (const entry of raw.split("\0")) {
    if (!entry) continue;
    const parts = entry.split("	");
    if (parts.length >= 3 && parts[0] === "-" && parts[1] === "-") {
      const pathPart = parts.slice(2).join("	");
      if (pathPart) out.add(pathPart);
    }
  }
  return out;
}
function collectRawDiffEntries(repoRoot, baseSha, headSha) {
  const raw = runGitRaw(repoRoot, ["diff", "--raw", "-z", "--no-renames", "--no-ext-diff", baseSha, headSha]);
  return parseRawDiffZ(raw);
}
function collectBinaryPaths(repoRoot, baseSha, headSha) {
  const raw = runGitRaw(repoRoot, ["diff", "-z", "--numstat", "--no-renames", "--no-ext-diff", baseSha, headSha]);
  return parseBinaryPathsFromNumstatZ(raw);
}
function findCleanSyncPassedCase(input) {
  try {
    if (input.riskTier === "L2") return null;
    if (input.usedRollingParentFallback || input.hasExplicitBase) return null;
    if (!input.branch || input.branch === "HEAD") return null;
    const latest = input.store.findLatestCase({
      role: "reviewer",
      kind: "review",
      repo: input.repo,
      branch: input.branch
    });
    if (!latest || latest.status !== "pass") return null;
    if (!latest.baseSha || !latest.lastReviewedSha) return null;
    if (latest.lastReviewedSha === input.headSha) return null;
    if (!isCommitAncestor(input.repoRoot, latest.baseSha, input.baseSha)) return null;
    if (!isCommitAncestor(input.repoRoot, input.baseSha, input.headSha)) return null;
    const prevRaw = collectRawDiffEntries(input.repoRoot, latest.baseSha, latest.lastReviewedSha);
    const currRaw = collectRawDiffEntries(input.repoRoot, input.baseSha, input.headSha);
    const upstreamRaw = latest.baseSha === input.baseSha ? [] : collectRawDiffEntries(input.repoRoot, latest.baseSha, input.baseSha);
    const prevBinaries = collectBinaryPaths(input.repoRoot, latest.baseSha, latest.lastReviewedSha);
    const currBinaries = collectBinaryPaths(input.repoRoot, input.baseSha, input.headSha);
    const binaryPaths = /* @__PURE__ */ new Set([...prevBinaries, ...currBinaries]);
    const prevUnifiedDiff = runGitRaw(input.repoRoot, [
      "diff",
      "--no-ext-diff",
      "--no-renames",
      "-U3",
      latest.baseSha,
      latest.lastReviewedSha
    ]);
    const currUnifiedDiff = runGitRaw(input.repoRoot, [
      "diff",
      "--no-ext-diff",
      "--no-renames",
      "-U3",
      input.baseSha,
      input.headSha
    ]);
    const check = canCarryForwardCleanSync({
      prevRaw,
      currRaw,
      upstreamRaw,
      prevUnifiedDiff,
      currUnifiedDiff,
      binaryPaths
    });
    if (!check.ok) return null;
    return {
      passedCase: latest,
      sourceFileCount: check.sourceFileCount,
      reason: check.reason
    };
  } catch {
    return null;
  }
}

// src/apps/shared/review-gate.ts
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
function formatReviewDenyMessage(headSha) {
  const sha7 = headSha.slice(0, 7);
  return `owlgate: HEAD ${sha7} \u8FD8\u6CA1\u6709\u901A\u8FC7 Reviewer\u3002\u8FD0\u884C \`owlgate review\` \u5BA1\u67E5\uFF1B\u5982\u9700\u8DF3\u8FC7\uFF0C\u8FD0\u884C \`owlgate review --skip --reason "<\u539F\u56E0>"\`\u3002`;
}
function buildGlobalNotice(policyRes, opts = {}) {
  const titles = [];
  const bodies = [];
  if (policyRes.globalWarning) {
    titles.push(policyRes.globalWarning.notifyTitle);
    bodies.push(policyRes.globalWarning.notifyBody);
  }
  if (policyRes.inheritedRepoWarning) {
    titles.push(policyRes.inheritedRepoWarning.notifyTitle);
    bodies.push(policyRes.inheritedRepoWarning.notifyBody);
  }
  if (policyRes.globalRelaxations.length > 0) {
    const globalPath = policyRes.layers.global ?? "\u5168\u5C40 policy.yaml";
    const suppressedOnlyEnforce = Boolean(opts.suppressGlobalEnforcePath && globalPath === opts.suppressGlobalEnforcePath) && policyRes.globalRelaxations.every((r) => r.includes("enforce"));
    if (!suppressedOnlyEnforce) {
      titles.push("owlgate: \u5168\u5C40\u7B56\u7565\u5DF2\u653E\u5BBD\u9ED8\u8BA4\u95E8\u7981");
      bodies.push(`\u5168\u5C40\u7B56\u7565 ${globalPath} \u5305\u542B\u653E\u5BBD\u9879\uFF1A${policyRes.globalRelaxations.join("\uFF1B")}`);
    }
  }
  if (policyRes.inheritedRepoRelaxations && policyRes.inheritedRepoRelaxations.length > 0) {
    const repoPath = policyRes.layers.repo ?? "\u4E3B\u4ED3 .owlgate/policy.yaml";
    titles.push("owlgate: \u4E3B\u4ED3\u7B56\u7565\u5DF2\u653E\u5BBD\u9ED8\u8BA4\u95E8\u7981");
    bodies.push(`\u7EE7\u627F\u7684\u4E3B\u4ED3\u7B56\u7565 ${repoPath} \u5305\u542B\u653E\u5BBD\u9879\uFF1A${policyRes.inheritedRepoRelaxations.join("\uFF1B")}`);
  }
  if (bodies.length === 0) return null;
  return {
    notifyTitle: titles.length === 1 ? titles[0] : "owlgate: \u7B56\u7565\u544A\u8B66\uFF08\u591A\u5C42\u751F\u6548\uFF09",
    notifyBody: bodies.join("\n")
  };
}
function evaluateLocalReviewGate(input) {
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 100) / 100;
  try {
    const repoRoot = resolveRepoRoot(input.repoRoot);
    const revOut = runGit(repoRoot, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]).split(/\r?\n/);
    const checkedOutHead = revOut[0]?.trim() || runGit(repoRoot, ["rev-parse", "HEAD"]);
    const headSha = input.targetHeadSha ?? checkedOutHead;
    const useTargetCommitPolicy = Boolean(input.targetHeadSha);
    const branch = input.targetBranch ?? (revOut[1]?.trim() || resolveCurrentBranch(repoRoot));
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const dbPath = input.v1DbPath ?? defaultV1DbPath();
    let effectivePolicy;
    let hookPolicyForNotice;
    let globalNotice = null;
    let enforceFromGlobalPath = null;
    const policyOpts = input.env ? { env: input.env } : void 0;
    if (useTargetCommitPolicy) {
      const refPol = resolvePolicyForRef(repoRoot, headSha, policyOpts);
      if (!refPol.ok) {
        return {
          decision: "allow",
          reason: "policy_config_error",
          notifyTitle: "owlgate: \u7B56\u7565\u914D\u7F6E\u65E0\u6548\uFF08\u653E\u884C\uFF09",
          notifyBody: refPol.error,
          elapsedMs: elapsed()
        };
      }
      effectivePolicy = refPol.policy;
      hookPolicyForNotice = refPol.hook;
      globalNotice = buildGlobalNotice(refPol.hook);
      if (refPol.hook.fieldSources["enforce"] === "global" && refPol.hook.layers.global) {
        enforceFromGlobalPath = refPol.hook.layers.global;
      }
    } else {
      const policyRes = resolvePolicyForHook(repoRoot, policyOpts);
      if (policyRes.passThrough) {
        return {
          decision: "allow",
          reason: "policy_config_error",
          notifyTitle: policyRes.notifyTitle,
          notifyBody: policyRes.notifyBody,
          elapsedMs: elapsed()
        };
      }
      effectivePolicy = policyRes.policy;
      hookPolicyForNotice = policyRes;
      globalNotice = buildGlobalNotice(policyRes);
      if (policyRes.fieldSources["enforce"] === "global" && policyRes.layers.global) {
        enforceFromGlobalPath = policyRes.layers.global;
      }
    }
    if (dbPath === ":memory:" || existsSync10(dbPath)) {
      const store = new SqliteV1Store(dbPath);
      try {
        const latest = store.findLatestCase({ role: "reviewer", kind: "review", repo, branch }) ?? store.findLatestCase({
          role: "reviewer",
          kind: "review",
          worktreePath: normalizeWorktreePath(repoRoot)
        });
        if (latest && latest.lastReviewedSha === headSha) {
          let reviewedCoversPush = latest.status === "pass";
          if (!reviewedCoversPush && latest.status === "skipped") {
            const round = store.getRound(latest.caseId, latest.round);
            if (round?.result) {
              try {
                const parsed = JSON.parse(round.result);
                reviewedCoversPush = parsed.skipped === true && parsed.policySkip !== true;
              } catch {
                reviewedCoversPush = false;
              }
            }
          }
          if (reviewedCoversPush) {
            return {
              decision: "allow",
              reason: "head_reviewed",
              headSha,
              ...globalNotice ? globalNotice : {},
              elapsedMs: elapsed()
            };
          }
        }
      } finally {
        store.close();
      }
    }
    let baseSha = null;
    let diffBaseTree = null;
    let baseUnverified = false;
    let branchBaseDetails;
    if (input.targetBaseSha) {
      try {
        baseSha = runGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]);
        diffBaseTree = baseSha;
      } catch {
        baseSha = null;
        baseUnverified = true;
      }
    } else if (input.isNewRemoteRef) {
      const remote = input.targetRemote?.trim();
      let publishedBase = null;
      let isConfiguredRemote = false;
      if (remote) {
        try {
          isConfiguredRemote = runGit(repoRoot, ["config", "--get", `remote.${remote}.url`]).length > 0;
        } catch {
          isConfiguredRemote = false;
        }
      }
      if (remote && isConfiguredRemote) {
        const defaultBranch = resolveDefaultBranch(repoRoot, branch);
        for (const candidate of [`refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/${defaultBranch}`]) {
          try {
            const mb = getMergeBase(repoRoot, candidate, headSha);
            if (mb) {
              publishedBase = mb;
              break;
            }
          } catch {
          }
        }
      }
      baseSha = publishedBase;
      diffBaseTree = publishedBase ?? EMPTY_TREE_SHA;
    } else {
      branchBaseDetails = resolveReviewBaseDetails(repoRoot, headSha, void 0, branch);
      baseSha = branchBaseDetails.baseSha;
      diffBaseTree = baseSha;
    }
    let gateRelaxed = false;
    let policyDiffChecked = false;
    let lazyGlob = null;
    const ensurePolicyDiffChecked = () => {
      if (policyDiffChecked || !diffBaseTree) return;
      policyDiffChecked = true;
      const policyDiff = resolvePolicyDiffForRange(
        repoRoot,
        baseSha,
        headSha,
        void 0,
        policyOpts
      );
      if (policyDiff && detectPolicyRelaxation(policyDiff, lazyGlob ?? new PicomatchGlobMatcher()).length > 0) {
        gateRelaxed = true;
      }
    };
    if (diffBaseTree) {
      const changedFiles = collectRangeChangedFiles(repoRoot, diffBaseTree, headSha);
      const glob = new PicomatchGlobMatcher();
      lazyGlob = glob;
      const loadPackagedOrEmptyL2 = () => {
        const packagedL2 = resolvePackagedAsset("policy", "l2-rules.yaml");
        if (packagedL2 && existsSync10(packagedL2)) {
          try {
            return loadL2RulesFromYaml(packagedL2);
          } catch {
          }
        }
        return { version: 1, path_globs: [], command_patterns: [], change_types: [] };
      };
      let l2Rules;
      if (useTargetCommitPolicy) {
        const l2Entry = readGitFileAtRef(repoRoot, headSha, "policy/l2-rules.yaml");
        if (l2Entry.status === "found") {
          try {
            l2Rules = parseL2RulesYaml(l2Entry.raw, `${headSha.slice(0, 7)}:policy/l2-rules.yaml`);
          } catch {
            gateRelaxed = true;
            l2Rules = loadPackagedOrEmptyL2();
          }
        } else if (l2Entry.status === "broken") {
          gateRelaxed = true;
          l2Rules = loadPackagedOrEmptyL2();
        } else {
          l2Rules = loadPackagedOrEmptyL2();
        }
      } else {
        try {
          l2Rules = loadBundledL2Rules(repoRoot);
        } catch {
          gateRelaxed = true;
          l2Rules = loadPackagedOrEmptyL2();
        }
      }
      const changedPaths = changedFiles.map((f) => f.path);
      const risk = assessRisk({ changedPaths }, l2Rules, glob);
      const preliminaryTier = gateRelaxed ? "L2" : risk.tier;
      const decision = decide(
        effectivePolicy,
        {
          event: input.event,
          changedFiles,
          risk: preliminaryTier,
          authorAgent: null,
          authorFamily: null,
          available: [],
          reviewState: null
        },
        glob
      );
      if (decision.action === "skip") {
        ensurePolicyDiffChecked();
        if (!gateRelaxed) {
          return {
            decision: "allow",
            reason: "policy_skip",
            headSha,
            ...globalNotice ? globalNotice : {},
            elapsedMs: elapsed()
          };
        }
      }
      if (dbPath === ":memory:" || existsSync10(dbPath)) {
        ensurePolicyDiffChecked();
        const effectiveTier = gateRelaxed ? "L2" : risk.tier;
        const carryBaseDetails = branchBaseDetails ?? resolveReviewBaseDetails(repoRoot, headSha, void 0, branch);
        if (carryBaseDetails.baseSha) {
          let carryRiskTier = effectiveTier;
          if (carryRiskTier !== "L2" && carryBaseDetails.baseSha !== baseSha) {
            const branchChanged = collectRangeChangedFiles(repoRoot, carryBaseDetails.baseSha, headSha);
            const branchPolicyDiff = resolvePolicyDiffForRange(
              repoRoot,
              carryBaseDetails.baseSha,
              headSha,
              void 0,
              policyOpts
            );
            const branchRisk = assessRisk(
              {
                changedPaths: branchChanged.map((f) => f.path),
                ...branchPolicyDiff ? { policyDiff: branchPolicyDiff } : {}
              },
              l2Rules,
              glob
            );
            if (branchRisk.tier === "L2") carryRiskTier = "L2";
          }
          const store = new SqliteV1Store(dbPath);
          try {
            const carry = findCleanSyncPassedCase({
              repoRoot,
              store,
              repo,
              branch,
              baseSha: carryBaseDetails.baseSha,
              headSha,
              riskTier: carryRiskTier,
              usedRollingParentFallback: carryBaseDetails.usedRollingParentFallback,
              hasExplicitBase: false
            });
            if (carry && carry.passedCase.lastReviewedSha) {
              const fromSha7 = carry.passedCase.lastReviewedSha.slice(0, 7);
              const baseBody = `owlgate: \u5F53\u524D\u5206\u652F\u6E90\u7801\u8865\u4E01\u4E0E\u5DF2\u901A\u8FC7\u5BA1\u67E5 ${carry.passedCase.caseId} (${fromSha7}) \u4E00\u81F4\uFF0C\u5DF2\u653E\u884C\uFF1B\u5982\u8FDC\u7AEF\u5F00\u542F\u5FC5\u9700\u68C0\u67E5\uFF0C\u63A8\u9001\u540E\u8FD0\u884C \`owlgate review\` \u5373\u53EF\u79D2\u7EA7\u540C\u6B65 owlgate/review \u72B6\u6001\u3002`;
              return {
                decision: "allow",
                reason: "clean_sync_carry_forward",
                headSha,
                carriedForwardFrom: carry.passedCase.caseId,
                carriedForwardFromSha: carry.passedCase.lastReviewedSha,
                notifyTitle: `owlgate: \u6CBF\u7528 ${fromSha7} \u7684\u5BA1\u67E5\u901A\u8FC7\u8BB0\u5F55`,
                notifyBody: globalNotice ? `${baseBody}
${globalNotice.notifyBody}` : baseBody,
                elapsedMs: elapsed()
              };
            }
          } finally {
            store.close();
          }
        }
      }
    }
    if (effectivePolicy.enforce === false && !baseUnverified) {
      ensurePolicyDiffChecked();
      if (!gateRelaxed) {
        const baseBody = enforceFromGlobalPath ? `${formatReviewDenyMessage(headSha)}\uFF08\u6765\u6E90\uFF1A\u5168\u5C40\u7B56\u7565 ${enforceFromGlobalPath}\uFF09` : formatReviewDenyMessage(headSha);
        const extraNotice = buildGlobalNotice(hookPolicyForNotice, {
          suppressGlobalEnforcePath: enforceFromGlobalPath
        });
        return {
          decision: "allow",
          reason: "enforce_disabled",
          headSha,
          notifyTitle: enforceFromGlobalPath ? "owlgate: \u63D0\u9192\uFF08\u5168\u5C40 enforce=false \u672A\u62E6\u622A\uFF09" : "owlgate: \u63D0\u9192\uFF08enforce=false \u672A\u62E6\u622A\uFF09",
          notifyBody: extraNotice ? `${baseBody}
${extraNotice.notifyBody}` : baseBody,
          elapsedMs: elapsed()
        };
      }
    }
    return {
      decision: "deny",
      reason: "unreviewed_head",
      headSha,
      denyMessage: formatReviewDenyMessage(headSha),
      ...globalNotice ? globalNotice : {},
      elapsedMs: elapsed()
    };
  } catch {
    return {
      decision: "allow",
      reason: "error_pass_through",
      elapsedMs: elapsed()
    };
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
  if (typeof event.input?.["cwd"] === "string" && existsSync11(event.input["cwd"])) {
    return event.input["cwd"];
  }
  if (event.workspaceId) {
    const resolved = options?.resolveWorkspacePath?.(event.workspaceId);
    if (resolved && existsSync11(resolved)) return resolved;
    const sep = event.workspaceId.indexOf("::");
    if (sep !== -1) {
      const maybePath = event.workspaceId.slice(sep + 2);
      if (maybePath && existsSync11(maybePath)) return maybePath;
    }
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
      if (gate.notifyTitle && gate.notifyBody && options?.onNotify) {
        options.onNotify(gate.notifyTitle, gate.notifyBody);
      }
      if (gate.decision === "deny" && gate.denyMessage) {
        return { deny: gate.denyMessage };
      }
      return void 0;
    }
    for (const rule of BLOCKED_FALLBACK_PATTERNS) {
      if (rule.re.test(cmdText)) {
        return { deny: rule.reason };
      }
    }
    return void 0;
  } catch {
    return void 0;
  }
}

// src/apps/plugin/orca-env.ts
import { execFile as execFile2, spawn as spawn3 } from "node:child_process";
import { createHash as createHash4, randomBytes as randomBytes2 } from "node:crypto";
import { chmodSync as chmodSync3, existsSync as existsSync12, lstatSync, mkdirSync as mkdirSync4, readFileSync as readFileSync7, realpathSync as realpathSync6, statSync as statSync4, writeFileSync as writeFileSync3 } from "node:fs";
import { homedir as homedir5 } from "node:os";
import { dirname as dirname6, join as join9, resolve as resolve5 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
import { gzipSync } from "node:zlib";
var DEFAULT_RELEASE_TAG = "v1.9.0";
var PLUGIN_VERSION = DEFAULT_RELEASE_TAG.replace(/^v/, "");
var RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
var VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;
var ANSI_ESCAPE_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;
var GATE_EFFORTS = /* @__PURE__ */ new Set(["low", "medium", "high", "xhigh"]);
var FALLBACK_GATE_AGENTS = ["claude", "codex"];
var CLI_HOSTS_CACHE_TTL_MS = 2 * 6e4;
var HOST_API_WORKSPACES_TTL_MS = 6e4;
var HOST_API_SCROLLBACK_ROTATE_LINES = 1800;
var DNS_RESULT_ORDER_FLAG = "--dns-result-order=ipv4first";
var HAPPY_EYEBALLS_TIMEOUT_FLAG = "--network-family-autoselection-attempt-timeout=2000";
function withHappyEyeballsEnv(baseEnv = process.env) {
  const existing = baseEnv["NODE_OPTIONS"]?.trim() ?? "";
  if (/(?:^|\s)--network-family-autoselection-attempt-timeout(?:=|\s|$)/.test(existing)) {
    return baseEnv;
  }
  return {
    ...baseEnv,
    NODE_OPTIONS: existing ? `${existing} ${HAPPY_EYEBALLS_TIMEOUT_FLAG}` : HAPPY_EYEBALLS_TIMEOUT_FLAG
  };
}
function isValidReleaseTag(tag) {
  return RELEASE_TAG_RE.test(tag.trim());
}
function normalizeVersion(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!VERSION_RE.test(trimmed)) return null;
  return trimmed.startsWith("v") ? trimmed.slice(1) : trimmed;
}
function compareSemver(a, b) {
  const ma = VERSION_RE.exec(a.trim());
  const mb = VERSION_RE.exec(b.trim());
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number.parseInt(ma[i], 10) - Number.parseInt(mb[i], 10);
    if (diff !== 0) return diff;
  }
  const pa = ma[4];
  const pb = mb[4];
  if (!pa && !pb) return 0;
  if (!pa) return 1;
  if (!pb) return -1;
  const partsA = pa.split(".");
  const partsB = pb.split(".");
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i += 1) {
    const xa = partsA[i];
    const xb = partsB[i];
    if (xa === void 0) return -1;
    if (xb === void 0) return 1;
    const na = /^\d+$/.test(xa) ? Number.parseInt(xa, 10) : null;
    const nb = /^\d+$/.test(xb) ? Number.parseInt(xb, 10) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na - nb;
    } else if (na !== null) {
      return -1;
    } else if (nb !== null) {
      return 1;
    } else {
      const cmp = xa.localeCompare(xb);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}
function resolvePluginRoot() {
  const current = fileURLToPath3(import.meta.url);
  return current.endsWith(".ts") ? resolve5(dirname6(current), "..", "..", "..") : resolve5(dirname6(current), "..");
}
function resolveBundledCliEntry(pluginRoot = resolvePluginRoot()) {
  const entry = join9(pluginRoot, "bin", "owlgate.mjs");
  if (existsSync12(entry) && (existsSync12(join9(pluginRoot, "dist", "owlgate.mjs")) || existsSync12(join9(pluginRoot, "bin", "owlgate.bundle.mjs")))) {
    return entry;
  }
  return null;
}
function resolveLocalCliPath(pluginRoot = resolvePluginRoot(), homeDir = homedir5(), platform = process.platform) {
  const shimPath = platform === "win32" ? join9(process.env["LOCALAPPDATA"] ?? join9(homeDir, "AppData", "Local"), "owlgate", "owlgate.cmd") : join9(homeDir, ".local", "bin", "owlgate");
  if (existsSync12(shimPath)) return shimPath;
  return resolveBundledCliEntry(pluginRoot);
}
function parseNextLinkHeader(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel=["']?next["']?/i.exec(part);
    if (m?.[1]?.startsWith("https://api.github.com/")) return m[1];
  }
  return null;
}
function extractGitHubTagName(row) {
  if (!row || typeof row !== "object") return "";
  const { name, ref } = row;
  if (typeof name === "string") return name.trim();
  return typeof ref === "string" ? ref.replace(/^refs\/tags\//, "").trim() : "";
}
async function fetchLatestReleaseTag(fetcher = fetch) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "owlgate" };
  try {
    const validTags = [];
    let nextUrl = "https://api.github.com/repos/matrix7095/owlgate/git/matching-refs/tags/v";
    let fellBackToTags = false;
    const deadline = Date.now() + 8e3;
    for (let page = 0; page < 10 && nextUrl; page += 1) {
      const res = await fetcher(nextUrl, {
        headers,
        signal: AbortSignal.timeout(Math.min(5e3, Math.max(1e3, deadline - Date.now())))
      });
      if (res.status === 404 && !fellBackToTags) {
        fellBackToTags = true;
        nextUrl = "https://api.github.com/repos/matrix7095/owlgate/tags?per_page=100";
        continue;
      }
      if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
      const rows = await res.json();
      if (!Array.isArray(rows)) return { ok: false, error: "GitHub \u8FD4\u56DE\u683C\u5F0F\u65E0\u6548" };
      for (const row of rows) {
        const name = extractGitHubTagName(row);
        if (isValidReleaseTag(name)) validTags.push(name);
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
function clipboardCommands(platform = process.platform) {
  if (platform === "win32") {
    return [
      [
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"
        ]
      ]
    ];
  }
  if (platform === "darwin") return [["pbcopy", []]];
  return [
    ["wl-copy", []],
    ["xclip", ["-selection", "clipboard"]],
    ["xsel", ["--clipboard", "--input"]]
  ];
}
async function copyToSystemClipboard(text, platform = process.platform) {
  for (const [cmd, args] of clipboardCommands(platform)) {
    const ok = await new Promise((resolvePromise) => {
      const child = spawn3(cmd, [...args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      const timer = setTimeout(() => {
        child.kill();
        resolvePromise(false);
      }, 5e3);
      child.on("error", () => {
        clearTimeout(timer);
        resolvePromise(false);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolvePromise(code === 0);
      });
      child.stdin.on("error", () => {
      });
      child.stdin.end(text, "utf8");
    });
    if (ok) return true;
  }
  return false;
}
var UNIX_SHIM_MARKER = "# owlgate-plugin-shim";
var WIN_SHIM_MARKER = "rem owlgate-plugin-shim";
var SHA256_HEX_RE = /^[0-9a-f]{64}$/;
var LEGACY_WIN_LOCAL_SHIM_CMD_RE = /^"([A-Za-z]:[\\/][^"%*?]+)"\s+"([A-Za-z]:[\\/][^"%*?]+[\\/]bin[\\/]owlgate\.mjs)"\s+%\*$/i;
var LEGACY_WIN_REMOTE_SHIM_CMD_RE = /^node\s+"([^"]+)"\s+%\*$/i;
var ORCA_PLUGINS_DIR_RE = /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*[\\/]bin[\\/]owlgate\.mjs$/i;
var BUNDLED_CLI_REQUIRED_FILES = [
  "bin/owlgate.mjs",
  "bin/owlgate.bundle.mjs",
  "policy/default.yaml",
  "policy/l2-rules.yaml"
];
var BUNDLED_CLI_OPTIONAL_FILES = [
  "prompts/reviewer.md",
  "prompts/oracle-plan.md",
  "prompts/oracle-decide.md",
  "prompts/oracle-arbitrate.md"
];
function hasExactShimMarkerLine(content, marker, caseInsensitive = false) {
  const expected = caseInsensitive ? marker.toLowerCase() : marker;
  return content.split(/\r?\n/).some((line) => (caseInsensitive ? line.trim().toLowerCase() : line.trim()) === expected);
}
function normalizeWinPath(p) {
  return p.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
}
function isLegacyManagedWindowsShim(content, opts = {}) {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 4 && lines[0].toLowerCase() === "@echo off" && lines[1].toLowerCase() === "setlocal" && lines[2] === 'set "ELECTRON_RUN_AS_NODE=1"') {
    const m = LEGACY_WIN_LOCAL_SHIM_CMD_RE.exec(lines[3]);
    if (m?.[2]) {
      const target = m[2];
      if (ORCA_PLUGINS_DIR_RE.test(target) || opts.expectedLocalEntry && normalizeWinPath(target) === normalizeWinPath(opts.expectedLocalEntry)) {
        return true;
      }
    }
  }
  if (lines.length === 2 && lines[0].toLowerCase() === "@echo off" && opts.expectedRemoteEntry) {
    const m = LEGACY_WIN_REMOTE_SHIM_CMD_RE.exec(lines[1]);
    if (m?.[1] && !m[1].includes("%") && normalizeWinPath(m[1]) === normalizeWinPath(opts.expectedRemoteEntry)) {
      return true;
    }
  }
  return false;
}
function inspectExistingShim(shimPath, platform, winOpts = {}) {
  try {
    const st = lstatSync(shimPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      return { exists: true, managed: false };
    }
    const content = readFileSync7(shimPath, "utf8");
    const managed = platform === "win32" ? hasExactShimMarkerLine(content, WIN_SHIM_MARKER, true) || isLegacyManagedWindowsShim(content, winOpts) : hasExactShimMarkerLine(content, UNIX_SHIM_MARKER, false);
    return { exists: true, managed, content };
  } catch (err) {
    if (err?.code === "ENOENT") {
      return { exists: false, managed: true };
    }
    return { exists: true, managed: false };
  }
}
function ensureLocalCliAutoInstalled(pluginRoot = resolvePluginRoot(), homeDir = homedir5(), platform = process.platform, nodeExec = process.execPath) {
  const entry = resolveBundledCliEntry(pluginRoot);
  if (!entry) return { installedPath: null, created: false, error: "\u672A\u627E\u5230\u63D2\u4EF6\u5185\u7F6E\u7684 CLI \u5165\u53E3\u6587\u4EF6\u3002" };
  try {
    if (platform === "win32") {
      const binDir2 = join9(process.env["LOCALAPPDATA"] ?? join9(homeDir, "AppData", "Local"), "owlgate");
      mkdirSync4(binDir2, { recursive: true });
      const shimPath2 = join9(binDir2, "owlgate.cmd");
      const existing2 = inspectExistingShim(shimPath2, "win32", {
        expectedLocalEntry: entry,
        expectedRemoteEntry: join9(binDir2, "bin", "owlgate.mjs")
      });
      if (existing2.exists && !existing2.managed) {
        return { installedPath: shimPath2, created: false, preserved: true };
      }
      const desired2 = `@echo off\r
${WIN_SHIM_MARKER}\r
setlocal\r
set "ELECTRON_RUN_AS_NODE=1"\r
"${nodeExec}" "${entry}" %*\r
`;
      if (existing2.exists && existing2.content === desired2) {
        return { installedPath: shimPath2, created: false };
      }
      writeFileSync3(shimPath2, desired2, "utf8");
      return { installedPath: shimPath2, created: true };
    }
    const binDir = join9(homeDir, ".local", "bin");
    mkdirSync4(binDir, { recursive: true });
    const shimPath = join9(binDir, "owlgate");
    const existing = inspectExistingShim(shimPath, "unix");
    if (existing.exists && !existing.managed) {
      return { installedPath: shimPath, created: false, preserved: true };
    }
    const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
    const desired = `#!/bin/sh
${UNIX_SHIM_MARKER}
ELECTRON_RUN_AS_NODE=1 exec ${q(nodeExec)} ${q(entry)} "$@"
`;
    if (existing.exists && existing.content === desired) {
      return { installedPath: shimPath, created: false };
    }
    writeFileSync3(shimPath, desired, { encoding: "utf8", mode: 493 });
    chmodSync3(shimPath, 493);
    return { installedPath: shimPath, created: true };
  } catch (err) {
    return { installedPath: null, created: false, error: err instanceof Error ? err.message : String(err) };
  }
}
function resolveOrcaExecSpec(file, args, baseEnv = process.env) {
  if (process.platform !== "win32" && existsSync12(file)) {
    let resolvedFile = file;
    try {
      resolvedFile = realpathSync6(file);
    } catch {
    }
    try {
      const normalized = resolvedFile.replace(/\\/g, "/");
      const appContentsMatch = /^(.*\/[^/]+\.app\/Contents)\/Resources\/bin\/[^/]+$/.exec(normalized);
      if (appContentsMatch?.[1]) {
        const contentsDir = appContentsMatch[1];
        const cliJs = join9(contentsDir, "Resources", "app.asar.unpacked", "out", "cli", "index.js");
        const helperNode = join9(contentsDir, "Helpers", "Orca Agents.app", "Contents", "MacOS", "Orca Agents");
        const appBin = join9(contentsDir, "MacOS", "Orca");
        const useHelper = existsSync12(helperNode);
        if (existsSync12(cliJs) && (useHelper || existsSync12(appBin))) {
          const cleanEnv = { ...baseEnv };
          delete cleanEnv["NODE_OPTIONS"];
          delete cleanEnv["NODE_REPL_EXTERNAL_MODULE"];
          delete cleanEnv["BUN_OPTIONS"];
          if (!useHelper) {
            cleanEnv["ELECTRON_RUN_AS_NODE"] = "1";
          }
          return {
            file: useHelper ? helperNode : appBin,
            args: [DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, cliJs, ...args],
            env: cleanEnv
          };
        }
      }
      const st = statSync4(resolvedFile);
      if (st.isFile() && st.size > 0 && st.size <= 4096) {
        const script = readFileSync7(resolvedFile, "utf8");
        const unsetMatch = /^\s*unset\s+([^\n]+)$/m.exec(script);
        if (script.startsWith("#!") && unsetMatch && /\bNODE_OPTIONS\b/.test(unsetMatch[1])) {
          const execMatch = /^\s*exec\s+'([^']+)'\s+'([^']+)'\s+"\$@"\s*$/m.exec(script);
          if (execMatch?.[1] && execMatch[2] && existsSync12(execMatch[1]) && existsSync12(execMatch[2])) {
            const cleanEnv = { ...baseEnv };
            for (const token of unsetMatch[1].trim().split(/\s+/)) {
              if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(token)) delete cleanEnv[token];
            }
            const userDataMatch = /^\s*export\s+ORCA_USER_DATA_PATH='([^']+)'\s*$/m.exec(script);
            if (userDataMatch?.[1] && !cleanEnv["ORCA_USER_DATA_PATH"]) {
              cleanEnv["ORCA_USER_DATA_PATH"] = userDataMatch[1];
            }
            return {
              file: execMatch[1],
              args: [HAPPY_EYEBALLS_TIMEOUT_FLAG, execMatch[2], ...args],
              env: cleanEnv
            };
          }
        }
      }
    } catch {
    }
  }
  return { file, args, env: withHappyEyeballsEnv(baseEnv) };
}
function execFileAsync2(file, args, opts) {
  const spec = resolveOrcaExecSpec(file, args);
  return new Promise((resolvePromise, reject) => {
    const child = execFile2(spec.file, [...spec.args], { maxBuffer: 16 * 1024 * 1024, env: spec.env, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const enriched = err;
        if (enriched.stdout === void 0 && stdout) enriched.stdout = String(stdout);
        if (enriched.stderr === void 0 && stderr) enriched.stderr = String(stderr);
        reject(enriched);
      } else {
        resolvePromise({ stdout: String(stdout), stderr: String(stderr) });
      }
    });
    child.stdin?.end();
  });
}
function isExecTimeoutError(err) {
  if (!err || typeof err !== "object") return false;
  const e = err;
  return Boolean(e.killed || e.code === "ETIMEDOUT" || e.signal === "SIGTERM" || e.signal === "SIGKILL");
}
function sanitizeExecMessage(message) {
  const firstLine = message.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return "";
  const redacted = firstLine.startsWith("Command failed:") ? firstLine.replace(/(--(?:text|command)\s+)\S+/g, "$1<omitted>") : firstLine.replace(/(--(?:text|command)\s+)\S{80,}/g, "$1<omitted>");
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
      if (p.error && typeof p.error === "object" && typeof p.error.message === "string") {
        return p.error.code ? `${p.error.message} (${p.error.code})` : p.error.message;
      }
    } catch {
    }
  }
  const first = s(e.stderr).split(/\r?\n/).find((l) => l.trim().length > 0);
  if (first) return sanitizeExecMessage(first);
  if (isExecTimeoutError(e)) {
    const tag = e.signal ?? (typeof e.code === "string" ? e.code : "timeout");
    return `\u547D\u4EE4\u6267\u884C\u8D85\u65F6 (${tag})`;
  }
  return sanitizeExecMessage(typeof e.message === "string" ? e.message : "") || String(err);
}
async function runOrcaJsonAsync(orcaBin, args, timeoutMs) {
  const { stdout } = await execFileAsync2(orcaBin, [...args, "--json"], {
    encoding: "utf8",
    timeout: timeoutMs
  });
  return JSON.parse(stdout);
}
function orcaEnvironmentsFile(platform = process.platform, env = process.env, home = homedir5()) {
  const customUserData = env["ORCA_USER_DATA_PATH"]?.trim();
  if (customUserData) return join9(customUserData, "orca-environments.json");
  if (platform === "win32") {
    return join9(env["APPDATA"] ?? join9(home, "AppData", "Roaming"), "orca", "orca-environments.json");
  }
  if (platform === "darwin") {
    return join9(home, "Library", "Application Support", "orca", "orca-environments.json");
  }
  return join9(env["XDG_CONFIG_HOME"] ?? join9(home, ".config"), "orca", "orca-environments.json");
}
function environmentsFileStamp() {
  try {
    const st = statSync4(orcaEnvironmentsFile());
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}
function readOrcaEnvironmentsFile(filePath = orcaEnvironmentsFile()) {
  try {
    if (!existsSync12(filePath)) return [];
    const parsed = JSON.parse(readFileSync7(filePath, "utf8"));
    if (!Array.isArray(parsed?.environments)) return [];
    const out = [];
    for (const row of parsed.environments) {
      if (!row || typeof row !== "object") continue;
      const name = typeof row.name === "string" ? row.name.trim() : "";
      if (!name) continue;
      const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : void 0;
      const runtimeId = typeof row.runtimeId === "string" && row.runtimeId.trim() ? row.runtimeId.trim() : void 0;
      out.push({
        name,
        ...id ? { id } : {},
        ...runtimeId ? { runtimeId } : {}
      });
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
    if (row.kind === "local") {
      out.push({
        hostId: "local",
        label: row.machineName ? `\u672C\u5730 (${row.machineName})` : "\u672C\u5730",
        kind: "local",
        ...row.platform ? { platform: row.platform } : {}
      });
    } else if (row.kind === "environment" && row.name) {
      out.push({
        hostId: `${PAIRED_ENV_PREFIX}${row.name}`,
        label: row.name,
        kind: "environment",
        envName: row.name,
        ...row.id ? { envId: row.id } : {},
        ...row.runtimeId ? { runtimeId: row.runtimeId } : {},
        ...row.platform ? { platform: row.platform } : {}
      });
    }
  }
  return out;
}
var cacheEpoch = 0;
var hostApiWorkspaceCacheEpoch = 0;
var cliHostsCache = null;
var envWorktreeCache = /* @__PURE__ */ new Map();
var envReposStale = /* @__PURE__ */ new Set();
var hostApiWorkspaceCache = /* @__PURE__ */ new WeakMap();
var hostApiProjectCache = /* @__PURE__ */ new WeakMap();
var hostApiSendTextUnsupported = /* @__PURE__ */ new WeakSet();
var envSyncTerminals = /* @__PURE__ */ new Map();
var hostApiSyncTerminals = /* @__PURE__ */ new Map();
var inFlightSyncTerminals = /* @__PURE__ */ new Map();
var inFlightHostApiTerminals = /* @__PURE__ */ new Map();
var inFlightCreatePromises = /* @__PURE__ */ new Set();
var inFlightClosePromises = /* @__PURE__ */ new Set();
var envCommandChains = /* @__PURE__ */ new Map();
var syncTerminalEpoch = 0;
var syncTransportDeactivated = false;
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
    const createWaitBudget = opts.deactivate ? Math.min(Math.max(50, Math.floor(closeTimeoutMs / 2)), remaining()) : remaining();
    await withCallTimeout(Promise.all([...inFlightCreatePromises]), createWaitBudget, "inFlightCreatePromises").catch(() => {
    });
  }
  const targets = /* @__PURE__ */ new Map();
  for (const [envName, h] of envSyncTerminals.entries()) targets.set(h.handle, { envName, handle: h.handle, orcaBin: h.orcaBin, runJson: h.runJson });
  for (const [h, info] of inFlightSyncTerminals.entries()) targets.set(h, info);
  const hostTargetMap = /* @__PURE__ */ new Map();
  for (const h of hostApiSyncTerminals.values()) hostTargetMap.set(h.terminalId, { terminalId: h.terminalId, hostApi: h.hostApi });
  for (const [tid, info] of inFlightHostApiTerminals.entries()) hostTargetMap.set(tid, info);
  envSyncTerminals.clear();
  hostApiSyncTerminals.clear();
  inFlightSyncTerminals.clear();
  inFlightHostApiTerminals.clear();
  if (opts.close !== false) {
    const closeBudget = remaining();
    await withCallTimeout(
      Promise.all([
        ...[...targets.values()].map(
          (t) => t.runJson(t.orcaBin, ["terminal", "close", "--environment", t.envName, "--terminal", t.handle], closeBudget).catch(() => {
          })
        ),
        ...[...hostTargetMap.values()].map(
          (t) => withCallTimeout(t.hostApi.call("terminal.close", { terminalId: t.terminalId }), closeBudget, "terminal.close").catch(() => {
          })
        ),
        ...[...inFlightClosePromises]
      ]),
      closeBudget,
      "clearSyncTerminals"
    ).catch(() => {
    });
  }
}
function closeSyncTerminalForEnv(envName) {
  const h = envSyncTerminals.get(envName);
  if (h) {
    envSyncTerminals.delete(envName);
    const p = h.runJson(h.orcaBin, ["terminal", "close", "--environment", envName, "--terminal", h.handle], 6e3).then(() => void 0, () => void 0);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
  }
  const hh = hostApiSyncTerminals.get(envName);
  if (hh) {
    hostApiSyncTerminals.delete(envName);
    const p = withCallTimeout(hh.hostApi.call("terminal.close", { terminalId: hh.terminalId }), 6e3, "terminal.close").then(() => void 0, () => void 0);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
  }
}
function invalidateHostApiWorkspaceCache() {
  hostApiWorkspaceCacheEpoch += 1;
}
function invalidatePairedEnvRepos(envName) {
  hostApiWorkspaceCacheEpoch += 1;
  if (envName) envReposStale.add(envName);
  else for (const k of envWorktreeCache.keys()) envReposStale.add(k);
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
  const indexByHostId = /* @__PURE__ */ new Map();
  const indexByEnvId = /* @__PURE__ */ new Map();
  for (let i = 0; i < hosts.length; i += 1) {
    const h = hosts[i];
    indexByHostId.set(h.hostId.toLowerCase(), i);
    if (h.envId) indexByEnvId.set(h.envId, i);
  }
  for (const env of environments) {
    const name = typeof env?.name === "string" ? env.name.trim() : "";
    if (!name) continue;
    const hostId = `${PAIRED_ENV_PREFIX}${name}`;
    const envId = typeof env.id === "string" && env.id.trim() ? env.id.trim() : void 0;
    const runtimeId = typeof env.runtimeId === "string" && env.runtimeId.trim() ? env.runtimeId.trim() : void 0;
    const existingIdx = indexByHostId.get(hostId.toLowerCase()) ?? (envId ? indexByEnvId.get(envId) : void 0);
    if (existingIdx !== void 0) {
      const prev = hosts[existingIdx];
      const merged = {
        ...prev,
        ...envId && !prev.envId ? { envId } : {},
        ...runtimeId && !prev.runtimeId ? { runtimeId } : {}
      };
      hosts[existingIdx] = merged;
      if (merged.envId) indexByEnvId.set(merged.envId, existingIdx);
      continue;
    }
    const nextIdx = hosts.length;
    indexByHostId.set(hostId.toLowerCase(), nextIdx);
    if (envId) indexByEnvId.set(envId, nextIdx);
    hosts.push({
      hostId,
      label: name,
      kind: "environment",
      envName: name,
      ...envId ? { envId } : {},
      ...runtimeId ? { runtimeId } : {}
    });
  }
  return hosts;
}
async function discoverOrcaCliHostsAsync(orcaBin = resolveOrcaCliBin(), opts = {}) {
  if (opts.force) cacheEpoch += 1;
  const stamp = environmentsFileStamp();
  const epoch = cacheEpoch;
  const stampMatches = cliHostsCache !== null && cliHostsCache.epoch === epoch && (stamp === null ? cliHostsCache.stamp === null : cliHostsCache.stamp === stamp);
  if (!opts.force && cliHostsCache && stampMatches && Date.now() - cliHostsCache.atMs < CLI_HOSTS_CACHE_TTL_MS) {
    return cliHostsCache.result;
  }
  try {
    const { stdout } = await execFileAsync2(orcaBin, ["host", "list", "--json"], {
      encoding: "utf8",
      timeout: 6e3
    });
    let hosts = [...parseOrcaHostListJson(stdout)];
    const fileEnvs = readOrcaEnvironmentsFile();
    if (fileEnvs.length > 0) {
      hosts = mergeOrcaEnvironmentsIntoHosts(hosts, fileEnvs);
    }
    const needsCliEnvFallback = fileEnvs.length === 0 || hosts.some((h) => h.kind === "environment" && (!h.runtimeId || !h.envId));
    if (needsCliEnvFallback) {
      try {
        const envRes = await runOrcaJsonAsync(orcaBin, ["environment", "list"], 6e3);
        hosts = mergeOrcaEnvironmentsIntoHosts(hosts, envRes.result?.environments ?? []);
      } catch {
      }
    }
    const result = { hosts };
    if (cacheEpoch === epoch && environmentsFileStamp() === stamp) {
      cliHostsCache = { atMs: Date.now(), stamp, epoch, result };
    }
    return result;
  } catch (err) {
    return { hosts: [], error: extractExecErrorDetail(err) };
  }
}
function pathSegments(p) {
  return p.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
}
function normRepoPathKey(p) {
  const trimmed = p.replace(/[\\/]+$/, "");
  const isWin = /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("//");
  return isWin ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed;
}
function disambiguateRepoNames(items) {
  const counts = /* @__PURE__ */ new Map();
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return items.map((item) => {
    if ((counts.get(item.name) ?? 0) <= 1) return item;
    const parts = pathSegments(item.path);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    const leaf = parts[parts.length - 1] ?? "";
    const hint = parent && !/^(home|users|root|var|opt|tmp)$/i.test(parent) ? parent : leaf;
    return hint && hint.toLowerCase() !== item.name.toLowerCase() ? { ...item, name: `${item.name} (${hint})` } : item;
  });
}
function normalizeProjectListToRepos(projects) {
  const seenPaths = /* @__PURE__ */ new Set();
  const seenIds = /* @__PURE__ */ new Set();
  const raw = [];
  for (const p of projects) {
    if (p.hidden === true || p.kind === "folder" || !p.path?.trim()) continue;
    const pathKey = normRepoPathKey(p.path);
    const idKey = p.id?.trim() ?? "";
    if (seenPaths.has(pathKey) || idKey && seenIds.has(idKey)) continue;
    seenPaths.add(pathKey);
    if (idKey) seenIds.add(idKey);
    const parts = pathSegments(p.path);
    const name = p.name?.trim() || parts[parts.length - 1] || p.path;
    raw.push({ path: p.path, name });
  }
  return disambiguateRepoNames(raw);
}
function inferWorktreeProjectName(w) {
  const explicit = (w.project ?? w.repoName ?? "").trim();
  if (explicit) return explicit;
  const parts = pathSegments(w.path);
  const leaf = parts[parts.length - 1] || w.path;
  const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
  const grandParent = parts.length >= 3 ? parts[parts.length - 3].toLowerCase() : "";
  if (parent && (grandParent === "workspaces" || grandParent === "worktrees")) {
    return parent;
  }
  return (w.displayName ?? w.name ?? "").trim() || leaf;
}
function isNestedWorktreePath(p) {
  const parts = pathSegments(p);
  const grandParent = parts.length >= 3 ? parts[parts.length - 3].toLowerCase() : "";
  return grandParent === "workspaces" || grandParent === "worktrees";
}
function worktreeRankForProject(w, projectName) {
  let score = 0;
  if (w.isMainWorktree === true) score -= 1e3;
  if (!isNestedWorktreePath(w.path)) score -= 200;
  const leaf = pathSegments(w.path).pop() ?? "";
  if (leaf.toLowerCase() === projectName.toLowerCase()) score -= 50;
  return score + Math.min(w.path.length, 400) / 1e3;
}
function extractRepoIdFromWorkspaceId(id) {
  if (!id) return "";
  const sep = id.indexOf("::");
  return sep > 0 ? id.slice(0, sep).trim() : "";
}
function parentDirOfPath(p) {
  const trimmed = p.replace(/[\\/]+$/, "");
  const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return lastSep > 0 ? trimmed.slice(0, lastSep) : "";
}
function dedupeAliasPaths(primaryPath, candidates) {
  const primaryKey = normRepoPathKey(primaryPath);
  const seen = /* @__PURE__ */ new Set([primaryKey]);
  const out = [];
  for (const c of candidates) {
    if (!c?.trim()) continue;
    const k = normRepoPathKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out.length > 0 ? out : void 0;
}
function collapseWorktreesToProjects(worktrees, opts = {}) {
  const projectIdByRepoId = /* @__PURE__ */ new Map();
  for (const w of worktrees) {
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const projectId = (w.projectId ?? "").trim();
    if (repoId && projectId && !projectIdByRepoId.has(repoId)) {
      projectIdByRepoId.set(repoId, projectId);
    }
  }
  const groups = /* @__PURE__ */ new Map();
  const order = [];
  for (const w of worktrees) {
    if (!w.path?.trim()) continue;
    const repoId = (w.repoId ?? "").trim() || extractRepoIdFromWorkspaceId(w.id);
    const projectId = (w.projectId ?? "").trim();
    const canonicalId = projectId || (repoId ? projectIdByRepoId.get(repoId) ?? repoId : "");
    const explicitName = (w.project ?? w.repoName ?? "").trim();
    const parts = pathSegments(w.path);
    const leaf = parts[parts.length - 1] || w.path;
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    const grandParent = parts.length >= 3 ? parts[parts.length - 3].toLowerCase() : "";
    const nestedProjectName = parent && (grandParent === "workspaces" || grandParent === "worktrees") ? parent : "";
    const fallbackName = explicitName || nestedProjectName || leaf || (w.displayName ?? w.name ?? "").trim();
    const localPrimary = opts.resolvePrimaryRoot ? opts.resolvePrimaryRoot(w.path) : null;
    let key;
    if (canonicalId) {
      key = `id:${canonicalId}`;
    } else if (localPrimary) {
      key = `path:${normRepoPathKey(localPrimary)}`;
    } else {
      const parentDir = parentDirOfPath(w.path);
      const parentMatchesExplicit = Boolean(parentDir && explicitName && parent.toLowerCase() === explicitName.toLowerCase() && leaf.toLowerCase() !== explicitName.toLowerCase());
      const isNestedBucket = Boolean(parentDir && (nestedProjectName || parentMatchesExplicit));
      key = isNestedBucket ? `parent:${normRepoPathKey(parentDir)}` : `path:${normRepoPathKey(w.path)}`;
    }
    const rank = worktreeRankForProject(w, explicitName || nestedProjectName || leaf);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        explicitName,
        nestedProjectName,
        confirmedPrimaryPath: localPrimary ?? null,
        best: { path: w.path, rank, fallbackName },
        memberPaths: [w.path]
      });
      order.push(key);
    } else {
      existing.memberPaths.push(w.path);
      if (!existing.explicitName && explicitName) existing.explicitName = explicitName;
      if (!existing.nestedProjectName && nestedProjectName) existing.nestedProjectName = nestedProjectName;
      if (!existing.confirmedPrimaryPath && localPrimary) existing.confirmedPrimaryPath = localPrimary;
      if (rank < existing.best.rank) {
        existing.best = { path: w.path, rank, fallbackName };
      }
    }
  }
  const mergedByPrimaryKey = /* @__PURE__ */ new Map();
  const mergedOrder = [];
  for (const k of order) {
    const g = groups.get(k);
    const confirmedKey = g.confirmedPrimaryPath ? normRepoPathKey(g.confirmedPrimaryPath) : null;
    const matchedPrimaryMember = confirmedKey ? g.memberPaths.find((p) => normRepoPathKey(p) === confirmedKey) : void 0;
    const primaryPath = matchedPrimaryMember ?? g.confirmedPrimaryPath ?? g.best.path;
    const primaryKey = normRepoPathKey(primaryPath);
    const existing = mergedByPrimaryKey.get(primaryKey);
    if (!existing) {
      mergedByPrimaryKey.set(primaryKey, {
        path: primaryPath,
        explicitName: g.explicitName,
        nestedProjectName: g.nestedProjectName,
        fallbackName: g.best.fallbackName,
        memberPaths: [...g.memberPaths]
      });
      mergedOrder.push(primaryKey);
    } else {
      existing.memberPaths.push(...g.memberPaths);
      if (!existing.explicitName && g.explicitName) existing.explicitName = g.explicitName;
      if (!existing.nestedProjectName && g.nestedProjectName) existing.nestedProjectName = g.nestedProjectName;
    }
  }
  return disambiguateRepoNames(
    mergedOrder.map((pk) => {
      const g = mergedByPrimaryKey.get(pk);
      const bestLeaf = pathSegments(g.path).pop() || g.path;
      const name = g.explicitName || g.nestedProjectName || bestLeaf || g.fallbackName;
      const aliasPaths = dedupeAliasPaths(g.path, g.memberPaths);
      return {
        path: g.path,
        name,
        ...aliasPaths ? { aliasPaths } : {}
      };
    })
  );
}
function reconcileActiveRepoIntoProjects(repos, effectiveRepo, opts = {}) {
  const visibleRepos = opts.hiddenPaths?.size ? repos.filter((r) => !opts.hiddenPaths.has(normRepoPathKey(r.path))) : [...repos];
  if (!effectiveRepo?.trim()) return visibleRepos;
  const normEff = normRepoPathKey(effectiveRepo);
  if (opts.hiddenPaths?.has(normEff)) {
    return visibleRepos;
  }
  const matchesPolicyPath = (rootPath, policyPath) => {
    if (!policyPath?.trim()) return false;
    const normPol = normRepoPathKey(policyPath);
    const normRoot = normRepoPathKey(rootPath);
    return normPol === normRoot || normPol.startsWith(`${normRoot}/`) || normPol.startsWith(`${normRoot}\\`);
  };
  let matchIdx = visibleRepos.findIndex((r) => normRepoPathKey(r.path) === normEff);
  if (matchIdx === -1) {
    matchIdx = visibleRepos.findIndex((r) => r.aliasPaths?.some((a) => normRepoPathKey(a) === normEff));
  }
  if (matchIdx === -1 && isNestedWorktreePath(effectiveRepo)) {
    const inferred = inferWorktreeProjectName({ path: effectiveRepo }).toLowerCase();
    if (!opts.ambiguousNames?.has(inferred)) {
      const candidates = [];
      for (let i = 0; i < visibleRepos.length; i += 1) {
        const r = visibleRepos[i];
        const leaf2 = (pathSegments(r.path).pop() ?? "").toLowerCase();
        if (r.name.toLowerCase() === inferred || leaf2 === inferred) candidates.push(i);
      }
      if (candidates.length === 1) matchIdx = candidates[0];
    }
  }
  if (matchIdx === -1 && opts.activePolicyRepoPath?.trim()) {
    const normActivePol = normRepoPathKey(opts.activePolicyRepoPath);
    const candidates = [];
    for (let i = 0; i < visibleRepos.length; i += 1) {
      const r = visibleRepos[i];
      const rBase = r.path.replace(/[\\/]+$/, "");
      if (normRepoPathKey(`${rBase}/.owlgate/policy.yaml`) === normActivePol) {
        candidates.push(i);
      }
    }
    if (candidates.length === 1) matchIdx = candidates[0];
  }
  if (matchIdx >= 0) {
    return visibleRepos.map((r, i) => {
      if (i !== matchIdx) return r;
      const childOwnsOwnPolicy = normRepoPathKey(r.path) !== normEff && matchesPolicyPath(effectiveRepo, opts.activePolicyRepoPath);
      const nextPath = childOwnsOwnPolicy ? effectiveRepo : r.path;
      const nextAliases = dedupeAliasPaths(nextPath, [
        ...r.aliasPaths ?? [],
        r.path,
        effectiveRepo
      ]);
      const overrideApplies = opts.activeRepoOverride !== void 0 && (normRepoPathKey(nextPath) === normEff || !opts.activePolicyRepoPath || matchesPolicyPath(nextPath, opts.activePolicyRepoPath));
      return {
        ...r,
        path: nextPath,
        ...nextAliases ? { aliasPaths: nextAliases } : {},
        ...overrideApplies ? { hasOverride: opts.activeRepoOverride } : {}
      };
    });
  }
  if (opts.coveredPaths?.has(normEff)) {
    return visibleRepos;
  }
  const leaf = pathSegments(effectiveRepo).pop() || effectiveRepo;
  return [
    {
      path: effectiveRepo,
      name: leaf,
      ...opts.activeRepoOverride !== void 0 ? { hasOverride: opts.activeRepoOverride } : {}
    },
    ...visibleRepos
  ];
}
function parsePairedEnvWorktrees(parsed, stamp) {
  const wts = parsed?.result?.worktrees ?? [];
  const active = wts.filter((w) => w.id && w.path && !w.isArchived);
  const target = active.find((w) => w.kind !== "folder" && w.projectKind !== "folder") ?? active[0] ?? wts.find((w) => w.id);
  if (!target?.id) return null;
  const seen = /* @__PURE__ */ new Set();
  const hiddenPaths = [];
  const worktrees = [];
  const deduped = [];
  for (const w of active) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    if (w.kind === "folder" || w.projectKind === "folder") {
      hiddenPaths.push(w.path);
      continue;
    }
    worktrees.push({
      path: w.path,
      ...w.project !== void 0 ? { project: w.project } : {},
      ...w.projectId !== void 0 ? { projectId: w.projectId } : {},
      ...w.repoId !== void 0 ? { repoId: w.repoId } : {}
    });
    deduped.push({
      ...w.id ? { id: w.id } : {},
      path: w.path,
      ...w.displayName ? { displayName: w.displayName } : {},
      ...w.project !== void 0 ? { project: w.project } : {},
      ...w.projectId !== void 0 ? { projectId: w.projectId } : {},
      ...w.repoId !== void 0 ? { repoId: w.repoId } : {},
      ...w.repoName !== void 0 ? { repoName: w.repoName } : {},
      ...w.isMainWorktree !== void 0 ? { isMainWorktree: w.isMainWorktree } : {}
    });
  }
  const repos = collapseWorktreesToProjects(deduped);
  return {
    selector: `id:${target.id}`,
    isWindows: Boolean(target.path && /^[A-Za-z]:[\\/]/.test(target.path)),
    repos,
    ...hiddenPaths.length > 0 ? { hiddenPaths } : {},
    worktrees,
    stamp
  };
}
async function resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson = runOrcaJsonAsync, refreshRepos = false) {
  const stamp = environmentsFileStamp();
  const cached = envWorktreeCache.get(envName);
  if (!refreshRepos && cached && cached.selector && (stamp === null || cached.stamp === stamp)) return cached;
  try {
    const raw = await runJson(
      orcaBin,
      ["worktree", "list", "--environment", envName],
      1e4
    );
    const info = parsePairedEnvWorktrees(raw, stamp);
    if (info) {
      const worktrees = raw?.result?.worktrees ?? [];
      const keepSelector = Boolean(cached && refreshRepos && worktrees.some((w) => w?.id && `id:${w.id}` === cached.selector));
      const next = keepSelector ? { ...info, selector: cached.selector, isWindows: cached.isWindows } : info;
      envWorktreeCache.set(envName, next);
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
function matchesPairedHostIdByExactId(rawHostId, envId, runtimeId) {
  const raw = (rawHostId ?? "").trim();
  if (!raw || raw === "local") return false;
  for (const candidate of [runtimeId, envId]) {
    const id = (candidate ?? "").trim();
    if (!id) continue;
    if (raw === `runtime:${id}` || raw === `env:${id}` || raw === id) return true;
  }
  return false;
}
function matchesPairedHostIdByName(rawHostId, envName, allowSsh = true) {
  const raw = (rawHostId ?? "").trim();
  const envLow = envName.trim().toLowerCase();
  if (!raw || !envLow || raw === "local") return false;
  const low = raw.toLowerCase();
  if (low === `env:${envLow}` || low === `runtime:${envLow}` || low === envLow) return true;
  if (allowSsh && low === `ssh:${envLow}`) return true;
  return false;
}
async function withCallTimeout(promise, timeoutMs, label) {
  const ms = Math.max(50, Math.round(timeoutMs));
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        if (typeof timer === "object" && timer !== null && "unref" in timer) {
          timer.unref?.();
        }
      })
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
function isReadOnlyRemoteArgs(args) {
  const cmd = args[0] ?? "";
  const sub = args[1] ?? "";
  if (cmd === "status" || cmd === "version") return true;
  if (cmd === "policy" && sub === "test") return true;
  if (cmd === "config" && (sub === "show" || sub === "path")) return true;
  return false;
}
async function resolvePairedEnvViaHostApi(hostApi, envName, envId, timeoutMs = 1e4, opts = {}) {
  if (hostApi.has && !hostApi.has("workspace.list")) {
    return { ok: false, reason: "workspace.list not supported by host" };
  }
  const runtimeId = opts.runtimeId ?? null;
  const hasExplicitId = Boolean((envId ?? "").trim() || (runtimeId ?? "").trim());
  const matchWorkspaces = (allWorkspaces) => {
    const exactMatches = hasExplicitId ? allWorkspaces.filter((w) => matchesPairedHostIdByExactId(w.hostId, envId, runtimeId)) : [];
    return exactMatches.length > 0 ? exactMatches : allWorkspaces.filter((w) => matchesPairedHostIdByName(w.hostId, envName, !hasExplicitId));
  };
  const fetchFreshWorkspaces = async () => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = await withCallTimeout(hostApi.call("workspace.list", {}), timeoutMs, "workspace.list");
    const allWorkspaces = (listed?.workspaces ?? []).filter((w) => Boolean(w?.id && w.path));
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      hostApiWorkspaceCache.set(hostApi, { epoch: epochBefore, atMs: Date.now(), workspaces: allWorkspaces });
    }
    return allWorkspaces;
  };
  try {
    const cached = !opts.force ? hostApiWorkspaceCache.get(hostApi) : void 0;
    const cacheValid = Boolean(
      cached && cached.epoch === hostApiWorkspaceCacheEpoch && Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS
    );
    let allWorkspaces = cacheValid ? cached.workspaces : await fetchFreshWorkspaces();
    let matched = matchWorkspaces(allWorkspaces);
    if (matched.length === 0 && cacheValid) {
      allWorkspaces = await fetchFreshWorkspaces();
      matched = matchWorkspaces(allWorkspaces);
    }
    if (matched.length === 0) return { ok: false, reason: `workspace.list returned no workspaces for ${envName}` };
    const parsed = parsePairedEnvWorktrees(
      {
        result: {
          worktrees: matched.map((w) => ({
            id: w.id,
            path: w.path,
            ...w.kind ? { kind: w.kind } : {},
            ...w.projectKind ? { projectKind: w.projectKind } : {},
            ...w.name ? { displayName: w.name } : {},
            project: w.project ?? null,
            ...w.projectId !== void 0 ? { projectId: w.projectId } : {},
            ...w.repoId !== void 0 ? { repoId: w.repoId } : {},
            ...w.repoName !== void 0 ? { repoName: w.repoName } : {},
            ...w.isMainWorktree !== void 0 ? { isMainWorktree: w.isMainWorktree } : {},
            branch: w.branch ?? null
          }))
        }
      },
      null
    );
    if (!parsed) return { ok: false, reason: `workspace.list workspaces for ${envName} missing id/path` };
    return { ok: true, wt: { ...parsed, workspaceId: parsed.selector.replace(/^id:/, "") } };
  } catch (err) {
    return { ok: false, reason: `workspace.list failed: ${extractExecErrorDetail(err)}` };
  }
}
async function fetchPairedHostWorkspacesViaHostApi(hostApi, envName, envId, timeoutMs, opts = {}) {
  if (hostApi.has && !hostApi.has("workspace.list")) return [];
  const runtimeId = opts.runtimeId ?? null;
  const hasExplicitId = Boolean((envId ?? "").trim() || (runtimeId ?? "").trim());
  const matchWorkspaces = (allWorkspaces) => {
    const exactMatches = hasExplicitId ? allWorkspaces.filter((w) => matchesPairedHostIdByExactId(w.hostId, envId, runtimeId)) : [];
    return exactMatches.length > 0 ? exactMatches : allWorkspaces.filter((w) => matchesPairedHostIdByName(w.hostId, envName, !hasExplicitId));
  };
  const fetchFresh = async () => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = await withCallTimeout(hostApi.call("workspace.list", {}), timeoutMs, "workspace.list");
    const allWorkspaces = (listed?.workspaces ?? []).filter((w) => Boolean(w?.id && w.path));
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      hostApiWorkspaceCache.set(hostApi, { epoch: epochBefore, atMs: Date.now(), workspaces: allWorkspaces });
    }
    return allWorkspaces;
  };
  try {
    const cached = !opts.force ? hostApiWorkspaceCache.get(hostApi) : void 0;
    const cacheValid = Boolean(
      cached && cached.epoch === hostApiWorkspaceCacheEpoch && Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS
    );
    let allWorkspaces = cacheValid ? cached.workspaces : await fetchFresh();
    let matched = matchWorkspaces(allWorkspaces);
    if (matched.length === 0 && cacheValid) {
      allWorkspaces = await fetchFresh();
      matched = matchWorkspaces(allWorkspaces);
    }
    return matched;
  } catch {
    return [];
  }
}
async function listPairedEnvProjectsViaHostApi(hostApi, envName, envId, timeoutMs = 1e4, opts = {}) {
  if (hostApi.has && !hostApi.has("project.list")) {
    return { ok: false, reason: "project.list not supported by host" };
  }
  const runtimeId = opts.runtimeId ?? null;
  const hasExplicitId = Boolean((envId ?? "").trim() || (runtimeId ?? "").trim());
  const matchProjects = (allProjects) => {
    const exactMatches = hasExplicitId ? allProjects.filter((p) => matchesPairedHostIdByExactId(p.hostId, envId, runtimeId)) : [];
    return exactMatches.length > 0 ? exactMatches : allProjects.filter((p) => matchesPairedHostIdByName(p.hostId, envName, !hasExplicitId));
  };
  const fetchFreshProjects = async () => {
    const epochBefore = hostApiWorkspaceCacheEpoch;
    const listed = await withCallTimeout(hostApi.call("project.list", {}), timeoutMs, "project.list");
    const allProjects = (listed?.projects ?? []).filter((p) => Boolean(p?.path));
    if (hostApiWorkspaceCacheEpoch === epochBefore) {
      hostApiProjectCache.set(hostApi, { epoch: epochBefore, atMs: Date.now(), projects: allProjects });
    }
    return allProjects;
  };
  try {
    const cached = !opts.force ? hostApiProjectCache.get(hostApi) : void 0;
    const cacheValid = Boolean(
      cached && cached.epoch === hostApiWorkspaceCacheEpoch && Date.now() - cached.atMs < HOST_API_WORKSPACES_TTL_MS
    );
    let allProjects = cacheValid ? cached.projects : await fetchFreshProjects();
    let matched = matchProjects(allProjects);
    if (matched.length === 0 && cacheValid) {
      allProjects = await fetchFreshProjects();
      matched = matchProjects(allProjects);
    }
    if (matched.length === 0) {
      return { ok: false, reason: `project.list returned no projects for ${envName}` };
    }
    const baseRepos = normalizeProjectListToRepos(matched);
    const projectRawName = (p) => {
      const explicit = p.name?.trim();
      if (explicit) return explicit.toLowerCase();
      const parts = p.path ? pathSegments(p.path) : [];
      return (parts[parts.length - 1] ?? "").toLowerCase();
    };
    const projectNameCounts = /* @__PURE__ */ new Map();
    for (const p of matched) {
      const rn = projectRawName(p);
      if (rn) projectNameCounts.set(rn, (projectNameCounts.get(rn) ?? 0) + 1);
    }
    const hiddenIds = /* @__PURE__ */ new Set();
    const hiddenNormPaths = /* @__PURE__ */ new Set();
    const hiddenUniqueNames = /* @__PURE__ */ new Set();
    const hiddenPathsRaw = [];
    const seenHiddenKeys = /* @__PURE__ */ new Set();
    const addHiddenPath = (rawPath) => {
      if (!rawPath?.trim()) return;
      const k = normRepoPathKey(rawPath);
      if (seenHiddenKeys.has(k)) return;
      seenHiddenKeys.add(k);
      hiddenNormPaths.add(k);
      hiddenPathsRaw.push(rawPath);
    };
    const idByPath = /* @__PURE__ */ new Map();
    const uniqueNameByPath = /* @__PURE__ */ new Map();
    for (const p of matched) {
      const rn = projectRawName(p);
      const isUniqueName = Boolean(rn && projectNameCounts.get(rn) === 1);
      if (p.hidden === true || p.kind === "folder") {
        if (p.id) hiddenIds.add(p.id);
        addHiddenPath(p.path);
        if (isUniqueName) hiddenUniqueNames.add(rn);
      } else if (p.path) {
        const pk = normRepoPathKey(p.path);
        if (p.id) idByPath.set(pk, p.id);
        if (isUniqueName) uniqueNameByPath.set(pk, rn);
      }
    }
    const hostWorkspaces = await fetchPairedHostWorkspacesViaHostApi(hostApi, envName, envId, timeoutMs, opts);
    const wsByProjectId = /* @__PURE__ */ new Map();
    const wsByUniqueName = /* @__PURE__ */ new Map();
    for (const w of hostWorkspaces) {
      if (!w.path) continue;
      const normW = normRepoPathKey(w.path);
      const pid = (w.projectId ?? "").trim();
      const explicitPname = (w.project ?? "").trim().toLowerCase();
      const inferredBucket = !pid && !explicitPname && isNestedWorktreePath(w.path) ? inferWorktreeProjectName({ path: w.path }).toLowerCase() : "";
      const effectiveName = explicitPname || inferredBucket;
      if (pid && hiddenIds.has(pid) || hiddenNormPaths.has(normW) || !pid && effectiveName && hiddenUniqueNames.has(effectiveName)) {
        addHiddenPath(w.path);
        continue;
      }
      if (pid) {
        const list = wsByProjectId.get(pid) ?? [];
        list.push(w.path);
        wsByProjectId.set(pid, list);
      } else if (effectiveName && projectNameCounts.get(effectiveName) === 1) {
        const list = wsByUniqueName.get(effectiveName) ?? [];
        list.push(w.path);
        wsByUniqueName.set(effectiveName, list);
      }
    }
    const enriched = baseRepos.map((r) => {
      const rk = normRepoPathKey(r.path);
      const pid = idByPath.get(rk);
      const uniqueName = uniqueNameByPath.get(rk);
      const aliases = dedupeAliasPaths(r.path, [
        ...pid ? wsByProjectId.get(pid) ?? [] : [],
        ...uniqueName ? wsByUniqueName.get(uniqueName) ?? [] : []
      ]);
      return aliases ? { ...r, aliasPaths: aliases } : r;
    });
    const ambiguousNames = Array.from(projectNameCounts.entries()).filter(([, count]) => count > 1).map(([name]) => name);
    return { ok: true, repos: enriched, hiddenPaths: hiddenPathsRaw, ambiguousNames, authoritative: true };
  } catch (err) {
    return { ok: false, reason: `project.list failed: ${extractExecErrorDetail(err)}` };
  }
}
async function listPairedEnvReposWithMetaAsync(envName, orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync, hostCtx = {}) {
  if (hostCtx.hostApi) {
    const viaProjects = await listPairedEnvProjectsViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 1e4, {
      runtimeId: hostCtx.runtimeId ?? null
    });
    if (viaProjects.ok && viaProjects.authoritative) {
      return {
        repos: viaProjects.repos,
        hiddenPaths: viaProjects.hiddenPaths,
        ambiguousNames: viaProjects.ambiguousNames,
        fromWorkspaceFallback: false
      };
    }
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, envName, hostCtx.envId, 1e4, {
      runtimeId: hostCtx.runtimeId ?? null
    });
    if (viaHost.ok) {
      return {
        repos: viaHost.wt.repos,
        hiddenPaths: viaHost.wt.hiddenPaths ?? [],
        ambiguousNames: [],
        fromWorkspaceFallback: true
      };
    }
  }
  const refresh = envReposStale.delete(envName);
  try {
    const setupRaw = await runJson(orcaBin, ["project", "setups", "--environment", envName], 1e4);
    const allLocalSetups = (setupRaw?.result?.setups ?? []).filter(
      (s) => Boolean(s?.path) && (!s.hostId || s.hostId === "local") && s.setupState !== "missing"
    );
    if (allLocalSetups.length > 0) {
      const setupHiddenPaths = [];
      const seenSetupHidden = /* @__PURE__ */ new Set();
      const addSetupHidden = (rawPath) => {
        if (!rawPath?.trim()) return;
        const k = normRepoPathKey(rawPath);
        if (seenSetupHidden.has(k)) return;
        seenSetupHidden.add(k);
        setupHiddenPaths.push(rawPath);
      };
      const setupNameCounts = /* @__PURE__ */ new Map();
      const rawSetupName = (s) => {
        const explicit = s.displayName?.trim();
        if (explicit) return explicit.toLowerCase();
        const segs = s.path ? pathSegments(s.path) : [];
        return (segs[segs.length - 1] ?? "").toLowerCase();
      };
      for (const s of allLocalSetups) {
        const rn = rawSetupName(s);
        if (rn) setupNameCounts.set(rn, (setupNameCounts.get(rn) ?? 0) + 1);
      }
      const hiddenSetupIds = /* @__PURE__ */ new Set();
      const hiddenSetupUniqueNames = /* @__PURE__ */ new Set();
      const visibleSetupIdByPath = /* @__PURE__ */ new Map();
      const visibleSetupUniqueNameByPath = /* @__PURE__ */ new Map();
      for (const s of allLocalSetups) {
        const kind = s.kind ?? s.projectKind;
        const rn = rawSetupName(s);
        const isUniqueName = Boolean(rn && setupNameCounts.get(rn) === 1);
        const sid = (s.projectId ?? s.id ?? "").trim();
        if (s.hidden === true || kind === "folder") {
          if (sid) hiddenSetupIds.add(sid);
          addSetupHidden(s.path);
          if (isUniqueName) hiddenSetupUniqueNames.add(rn);
        } else if (s.path) {
          const pk = normRepoPathKey(s.path);
          if (sid) visibleSetupIdByPath.set(pk, sid);
          if (isUniqueName) visibleSetupUniqueNameByPath.set(pk, rn);
        }
      }
      const setupRepos = normalizeProjectListToRepos(
        allLocalSetups.map((s) => ({
          ...s.projectId || s.id ? { id: s.projectId ?? s.id } : {},
          ...s.displayName ? { name: s.displayName } : {},
          ...s.kind || s.projectKind ? { kind: s.kind ?? s.projectKind } : {},
          ...s.hidden !== void 0 ? { hidden: s.hidden } : {},
          ...s.path ? { path: s.path } : {}
        }))
      );
      const ambiguousNames = Array.from(setupNameCounts.entries()).filter(([, count]) => count > 1).map(([name]) => name);
      const wtInfo = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh);
      for (const hp of wtInfo?.hiddenPaths ?? []) addSetupHidden(hp);
      const rawWts = wtInfo?.worktrees ?? [];
      const wsByProjectId = /* @__PURE__ */ new Map();
      const wsByUniqueName = /* @__PURE__ */ new Map();
      for (const wt of rawWts) {
        const normW = normRepoPathKey(wt.path);
        const pid = (wt.projectId ?? "").trim();
        const explicitPname = (wt.project ?? "").trim().toLowerCase();
        const inferredBucket = !pid && !explicitPname && isNestedWorktreePath(wt.path) ? inferWorktreeProjectName({ path: wt.path }).toLowerCase() : "";
        const effectiveName = explicitPname || inferredBucket;
        if (pid && hiddenSetupIds.has(pid) || seenSetupHidden.has(normW) || !pid && effectiveName && hiddenSetupUniqueNames.has(effectiveName)) {
          addSetupHidden(wt.path);
          continue;
        }
        if (pid) {
          const list = wsByProjectId.get(pid) ?? [];
          list.push(wt.path);
          wsByProjectId.set(pid, list);
        } else if (effectiveName && setupNameCounts.get(effectiveName) === 1) {
          const list = wsByUniqueName.get(effectiveName) ?? [];
          list.push(wt.path);
          wsByUniqueName.set(effectiveName, list);
        }
      }
      const enrichedSetups = setupRepos.map((r) => {
        const rk = normRepoPathKey(r.path);
        const pid = visibleSetupIdByPath.get(rk);
        const uniqueName = visibleSetupUniqueNameByPath.get(rk);
        const aliases = dedupeAliasPaths(r.path, [
          ...r.aliasPaths ?? [],
          ...pid ? wsByProjectId.get(pid) ?? [] : [],
          ...uniqueName ? wsByUniqueName.get(uniqueName) ?? [] : []
        ]);
        return aliases ? { ...r, aliasPaths: aliases } : r;
      });
      return { repos: enrichedSetups, hiddenPaths: setupHiddenPaths, ambiguousNames, fromWorkspaceFallback: false };
    }
  } catch {
  }
  const wtFallback = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson, refresh);
  return {
    repos: wtFallback?.repos ?? [],
    hiddenPaths: wtFallback?.hiddenPaths ?? [],
    ambiguousNames: [],
    fromWorkspaceFallback: true
  };
}
async function listWorktreeAgentsAsync(worktree = "current", orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync) {
  try {
    const res = await runJson(orcaBin, ["agent", "list", "--worktree", worktree], 1e4);
    return parseWorktreeAgents(JSON.stringify(res));
  } catch {
    return [];
  }
}
function parseOrcaModelList(agent, res) {
  if (!res.ok) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const m of res.result?.models ?? []) {
    const rawId = typeof m["id"] === "string" ? m["id"].trim() : "";
    const rawResolved = typeof m["resolvedModel"] === "string" ? m["resolvedModel"].trim() : "";
    const model = rawId || rawResolved;
    if (!model || model === "default" || model.split("/").includes("group") || seen.has(model)) continue;
    seen.add(model);
    const hasEffortsArray = Array.isArray(m["efforts"]);
    const efforts = hasEffortsArray ? Array.from(
      new Set(
        m["efforts"].map((e) => e && typeof e === "object" ? e.value : void 0).filter((v) => typeof v === "string" && GATE_EFFORTS.has(v))
      )
    ) : void 0;
    out.push({
      id: `${agent}/${model}`,
      agent,
      model,
      family: inferModelFamily(model),
      ...typeof m["label"] === "string" ? { label: m["label"] } : {},
      ...efforts !== void 0 ? { efforts } : {}
    });
  }
  return out;
}
function formatModelCatalogWarning(agent, rawMessage) {
  const prefix = agent.trim();
  let cleaned = rawMessage.trim();
  if (prefix) {
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dupPrefixRe = new RegExp(`^${escaped}\\s*[:\uFF1A]\\s*`, "i");
    while (dupPrefixRe.test(cleaned)) {
      cleaned = cleaned.replace(dupPrefixRe, "").trim();
    }
  }
  return prefix ? `${prefix}: ${cleaned || "model_catalog_unavailable"}` : cleaned;
}
function buildRemoteModelsProbeCommand(isWindows, nonce) {
  const beginTag = `-BEGIN-B64:${nonce}`;
  const endTag = `-END:${nonce}`;
  const errTag = `-ERR:${nonce}`;
  if (isWindows) {
    return `$ErrorActionPreference="SilentlyContinue";if(!(gcm orca)){Write-Output("@@OG"+"${errTag} 127");exit 0};$r=(& orca agent installed --json|Out-String);$rc=$LASTEXITCODE;$ag=@();$ie=$null;try{$j=$r|ConvertFrom-Json;if($rc -eq 0 -and $j.ok -and $null -ne $j.result.agents){$ag=@($j.result.agents|%{$_.id}|?{$_ -in @('claude','codex','antigravity','opencode')}|select -u)}else{$ie=if($j.error.message){"$($j.error.message)"}elseif($j.error){"$($j.error)"}else{'agent_installed_failed'};$ag=@('claude','codex')}}catch{$ie='agent_installed_failed';$ag=@('claude','codex')};$m=@{};foreach($a in $ag){try{$m[$a]=(& orca agent models --agent $a --json|Out-String|ConvertFrom-Json)}catch{$m[$a]=@{ok=$false;error='parse_failed'}}};$b=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@{ok=$true;agents=$ag;instErr=$ie;modelsByAgent=$m}|ConvertTo-Json -Depth 10 -Compress)));Write-Output("@@OG"+"${beginTag}");for($i=0;$i -lt $b.Length;$i+=100){Write-Output $b.Substring($i,[Math]::Min(100,$b.Length-$i))};Write-Output("@@OG"+"${endTag} 0")`;
  }
  const probeJs = [
    'const {execFileSync}=require("child_process"),S=new Set(["claude","codex","antigravity","opencode"]),run=(a,t)=>{try{return JSON.parse(execFileSync("orca",[...a,"--json"],{encoding:"utf8",timeout:t,maxBuffer:16*1024*1024}))}catch(e){return{ok:false,error:String(e.message||e)}}};',
    'const inst=run(["agent","installed"],15000);let agents=[],instErr=null;',
    'if(inst&&inst.ok&&inst.result&&Array.isArray(inst.result.agents)){agents=[...new Set(inst.result.agents.map(x=>typeof x.id==="string"?x.id.trim():"").filter(x=>S.has(x)))]}else{instErr=inst&&inst.error?String(inst.error.message||inst.error):"agent_installed_failed";agents=["claude","codex"]}',
    'const modelsByAgent={};for(const a of agents){modelsByAgent[a]=run(["agent","models","--agent",a],45000)}',
    "process.stdout.write(JSON.stringify({ok:true,agents,instErr,modelsByAgent}));"
  ].join("");
  const qJs = probeJs.replace(/'/g, "'\\''");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac`,
    `if ! command -v orca >/dev/null 2>&1; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else`,
    `if [ -n "\${_OG_N:-}" ] && [ -x "$_OG_N" ]; then _OG_M="$_OG_N"; elif [ -z "\${_OG_M:-}" ] || [ ! -x "$_OG_M" ]; then _OG_M=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && { _OG_M="$c"; break; }; done; fi`,
    `if [ -z "$_OG_M" ]; then printf '\\n%s%s 127\\n' '@@OG' '${errTag}'; else _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-models-$$"); "$_OG_M" -e '${qJs}' >"$_OG_T"; _OG_RC=$?; printf '\\n%s%s\\n' '@@OG' '${beginTag}'; base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T"; printf '\\n%s%s %s\\n' '@@OG' '${endTag}' "$_OG_RC"; fi; fi`
  ].join("\n");
}
async function listModelsViaOrca(environment, orcaBin = resolveOrcaCliBin(), runJson = runOrcaJsonAsync, hostCtx = {}) {
  if (environment && hostCtx.hostApi) {
    if (syncTransportDeactivated) return { models: [] };
    const startEpoch = syncTerminalEpoch;
    const viaHost = await resolvePairedEnvViaHostApi(hostCtx.hostApi, environment, hostCtx.envId, 1e4, {
      runtimeId: hostCtx.runtimeId ?? null
    });
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) return { models: [] };
    if (viaHost.ok) {
      const attemptProbe = async (reuse) => {
        const nonce = randomBytes2(4).toString("hex");
        const rawCmd = buildRemoteModelsProbeCommand(viaHost.wt.isWindows, nonce);
        const hostCmd = viaHost.wt.isWindows ? wrapWindowsHostApiCommand(rawCmd) : rawCmd;
        if (!hostCmd) return null;
        const res = await enqueueEnvCommand(environment, () => {
          if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
            return Promise.resolve({
              ok: false,
              fallback: false,
              error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u63A2\u6D4B\u6A21\u578B\u3002",
              metrics: { mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: 0, spawns: 0 }
            });
          }
          return runPairedTerminalViaHostApi(hostCtx.hostApi, environment, viaHost.wt, "[owlgate \xB7 sync]", hostCmd, {
            timeoutMs: 6e4,
            pollIntervalMs: 200,
            startEpoch,
            isReadOnly: true,
            reuse,
            isDone: (lines) => isMarkedCommandDone(lines, nonce)
          });
        });
        if (!res.ok) return !res.fallback && (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) ? { aborted: true } : null;
        const ext = extractMarkedCliJson(res.lines, { nonce, truncated: res.truncated });
        if (!ext.ok) {
          if (!ext.cliMissing) closeSyncTerminalForEnv(environment);
          return { retryBroken: Boolean(!ext.cliMissing && reuse && (ext.truncated || res.metrics.mode === "send")) };
        }
        try {
          const parsed = JSON.parse(ext.jsonText);
          const warnings2 = [];
          if (parsed.instErr) warnings2.push(formatModelCatalogWarning("orca", parsed.instErr));
          const models2 = [];
          for (const agent of parsed.agents ?? []) {
            const raw = parsed.modelsByAgent?.[agent];
            if (!raw || !raw.ok) {
              const msg = typeof raw?.error === "string" ? raw.error : raw?.error && typeof raw.error === "object" && typeof raw.error.message === "string" ? raw.error.message : "orca agent models failed";
              warnings2.push(formatModelCatalogWarning(agent, msg));
            } else {
              models2.push(...parseOrcaModelList(agent, raw));
            }
          }
          return { result: warnings2.length === 0 ? { models: models2 } : { models: models2, warnings: warnings2, error: warnings2.join("; ") } };
        } catch {
          return null;
        }
      };
      const first = await attemptProbe(true);
      if (first && "aborted" in first && first.aborted) return { models: [] };
      if (first && "result" in first && first.result) return first.result;
      if (first && "retryBroken" in first && first.retryBroken) {
        const second = await attemptProbe(true);
        if (second && "aborted" in second && second.aborted) return { models: [] };
        if (second && "result" in second && second.result) return second.result;
      }
    }
  }
  if (syncTransportDeactivated) return { models: [] };
  const envArgs = environment ? ["--environment", environment] : [];
  let targetAgents = FALLBACK_GATE_AGENTS;
  const warnings = [];
  try {
    const installed = await runJson(orcaBin, ["agent", "installed", ...envArgs], environment ? 25e3 : 15e3);
    if (installed?.ok && Array.isArray(installed.result?.agents)) {
      targetAgents = Array.from(
        new Set(
          installed.result.agents.map((a) => typeof a?.id === "string" ? a.id.trim() : "").filter((id) => isSupportedGateAgent(id))
        )
      );
    } else if (installed?.ok === false) {
      warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(installed.error ?? "agent installed failed")));
    }
  } catch (err) {
    warnings.push(formatModelCatalogWarning("orca", extractExecErrorDetail(err)));
  }
  if (targetAgents.length === 0) return warnings.length === 0 ? { models: [] } : { models: [], warnings, error: warnings.join("; ") };
  const perAgent = await Promise.all(
    targetAgents.map(async (agent) => {
      try {
        const res = await runJson(
          orcaBin,
          ["agent", "models", "--agent", agent, ...envArgs],
          environment ? 6e4 : 45e3
        );
        if (!res.ok) {
          const msg = typeof res.error === "string" ? res.error : res.error && typeof res.error === "object" && typeof res.error.message === "string" ? res.error.message : "orca agent models failed";
          warnings.push(formatModelCatalogWarning(agent, msg));
          return [];
        }
        return parseOrcaModelList(agent, res);
      } catch (err) {
        warnings.push(formatModelCatalogWarning(agent, extractExecErrorDetail(err)));
        return [];
      }
    })
  );
  const models = perAgent.flat();
  return warnings.length === 0 ? { models } : { models, warnings, error: warnings.join("; ") };
}
var MAX_WIN_ENCODED_CMD_CHARS = 3500;
function wrapWindowsHostApiCommand(psScript) {
  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const cmd = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${encoded}`;
  return cmd.length <= MAX_WIN_ENCODED_CMD_CHARS ? cmd : null;
}
function buildPairedEnvCommand(args, isWindows, opts = {}) {
  const fullArgs = args.includes("--json") ? [...args] : [...args, "--json"];
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const beginSuffix = `-BEGIN-B64${suffix}`;
  const endSuffix = `-END${suffix}`;
  const errSuffix = `-ERR${suffix}`;
  if (isWindows) {
    const psArgs = fullArgs.map((a) => `'${a.replace(/(\\*)"/g, '$1$1\\"').replace(/'/g, "''")}'`).join(", ");
    return `$og="$env:LOCALAPPDATA\\owlgate";if(($env:PATH -split ';')[0] -ne $og){$env:PATH="$og;$env:PATH"};$env:ELECTRON_RUN_AS_NODE="1";$env:NODE_USE_ENV_PROXY="1";$ogArgs=@(${psArgs});Write-Output("@@OG"+"${beginSuffix}");$b="$og\\bin\\owlgate.bundle.mjs";$ok=$false;if(Test-Path -LiteralPath $b){if($script:_ogN -and (Test-Path -LiteralPath $script:_ogN)){$ok=$true}elseif($nc=Get-Command node -ErrorAction SilentlyContinue){try{if([int](& $nc.Source -p "process.versions.node.split('.')[0]" 2>$null) -ge 24){$script:_ogN=$nc.Source;$ok=$true}}catch{}}};$raw=$null;$rc=127;if($ok){$raw=(& $script:_ogN $b @ogArgs|Out-String);$rc=$LASTEXITCODE}elseif(Get-Command owlgate -ErrorAction SilentlyContinue){$raw=(& owlgate @ogArgs|Out-String);$rc=$LASTEXITCODE};if($null -ne $raw){$b64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($raw));for($i=0;$i -lt $b64.Length;$i+=100){Write-Output $b64.Substring($i,[Math]::Min(100,$b64.Length-$i))};Write-Output("@@OG"+"${endSuffix} "+$rc)}else{Write-Output("@@OG"+"${errSuffix} 127")}`;
  }
  const shArgs = fullArgs.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  return [
    `case "$PATH" in "$HOME/.local/bin:"*|"$HOME/.local/bin") ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac; _OG_B="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs"`,
    `if [ -f "$_OG_B" ] && { [ -z "\${_OG_N:-}" ] || [ ! -x "$_OG_N" ]; }; then _OG_N=""; for c in "$(command -v node 2>/dev/null)" $(find "$HOME/.local/orca-server" -maxdepth 4 -name node -type f 2>/dev/null); do [ -x "$c" ] && "$c" -e 'process.exit(parseInt(process.versions.node)<24?1:0)' </dev/null 2>/dev/null && { _OG_N="$c"; break; }; done; fi`,
    `if [ -f "$_OG_B" ] && [ -n "\${_OG_N:-}" ]; then _OG_H=1; elif command -v owlgate >/dev/null 2>&1; then _OG_H=2; else _OG_H=0; fi`,
    `if [ "$_OG_H" -gt 0 ]; then _OG_T=$(mktemp 2>/dev/null || echo "/tmp/owlgate-sync-$$"); set -- ${shArgs}`,
    `if [ "$_OG_H" -eq 1 ]; then NODE_USE_ENV_PROXY=1 "$_OG_N" "$_OG_B" "$@" >"$_OG_T"; _OG_RC=$?; else hash -r 2>/dev/null || true; owlgate "$@" >"$_OG_T"; _OG_RC=$?; fi`,
    `printf '\\n%s%s\\n' '@@OG' '${beginSuffix}'; base64 <"$_OG_T" | tr -d '\\r\\n' | fold -w 100; rm -f "$_OG_T"; printf '\\n%s%s %s\\n' '@@OG' '${endSuffix}' "$_OG_RC"; else printf '\\n%s%s 127\\n' '@@OG' '${errSuffix}'; fi`
  ].join("\n");
}
function cleanTerminalLine(line) {
  return line.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
}
function tryExtractJsonObject(rawText) {
  const start = rawText.indexOf("{");
  const end = rawText.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const slice = rawText.slice(start, end + 1);
    try {
      JSON.parse(slice);
      return slice;
    } catch {
    }
  }
  return null;
}
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function isMarkedCommandDone(rawLines, nonce) {
  const suffix = nonce ? `:${escapeRegExp(nonce)}` : "";
  const endRe = new RegExp(`^@@OG-END${suffix}\\s+-?\\d+\\b`);
  const errRe = new RegExp(`^@@OG-ERR${suffix}\\b`);
  return rawLines.some((raw) => {
    const t = cleanTerminalLine(raw).trim();
    return endRe.test(t) || errRe.test(t);
  });
}
function extractMarkedCliJson(rawLines, opts = {}) {
  const lines = rawLines.map(cleanTerminalLine);
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const escSuffix = escapeRegExp(suffix);
  const errRe = new RegExp(`^@@OG-ERR${escSuffix}\\s+127\\b`);
  const endRe = new RegExp(`^@@OG-END${escSuffix}\\s+(-?\\d+)\\b`);
  const beginB64 = `@@OG-BEGIN-B64${suffix}`;
  const beginPlain = `@@OG-BEGIN${suffix}`;
  if (lines.some((l) => errRe.test(l.trim()))) {
    return { ok: false, cliMissing: true, error: "\u8FDC\u7AEF\u4E3B\u673A\u5C1A\u672A\u5B89\u88C5 owlgate CLI\u3002" };
  }
  let endIdx = -1;
  let exitCode = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = endRe.exec(lines[i].trim());
    if (m) {
      endIdx = i;
      exitCode = Number.parseInt(m[1], 10);
      break;
    }
  }
  if (endIdx < 0) {
    const hasNotFound = lines.some((l) => /command not found|not recognized/i.test(l));
    return {
      ok: false,
      ...hasNotFound ? { cliMissing: true } : {},
      error: hasNotFound ? "\u8FDC\u7AEF\u4E3B\u673A\u5C1A\u672A\u5B89\u88C5 owlgate CLI\u3002" : "\u672A\u6536\u5230\u8FDC\u7AEF CLI \u7ED3\u675F\u6807\u8BB0\u3002"
    };
  }
  let beginIdx = -1;
  let isBase64 = false;
  for (let i = endIdx - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim();
    if (trimmed === beginB64) {
      beginIdx = i;
      isBase64 = true;
      break;
    }
    if (trimmed === beginPlain) {
      beginIdx = i;
      isBase64 = false;
      break;
    }
  }
  if (beginIdx < 0) {
    return {
      ok: false,
      ...opts.truncated ? { truncated: true } : {},
      error: opts.truncated ? "\u8FDC\u7AEF\u8F93\u51FA\u8D85\u8FC7 2000 \u884C\u4E0A\u9650\u88AB\u622A\u65AD\uFF0C\u8D77\u59CB\u6807\u8BB0\u4E22\u5931\uFF0C\u65E0\u6CD5\u89E3\u6790 JSON\u3002" : "\u672A\u6536\u5230\u8FDC\u7AEF CLI \u8D77\u59CB\u6807\u8BB0\uFF08\u8F93\u51FA\u53EF\u80FD\u5DF2\u88AB\u622A\u65AD\uFF09\u3002"
    };
  }
  const bodyLines = lines.slice(beginIdx + 1, endIdx);
  if (isBase64) {
    const b64 = bodyLines.join("").replace(/[^A-Za-z0-9+/=]/g, "");
    if (b64.length > 0) {
      const decoded = Buffer.from(b64, "base64").toString("utf8").trim();
      const jsonText = tryExtractJsonObject(decoded);
      if (jsonText) return { ok: true, jsonText, exitCode };
    }
    return {
      ok: false,
      ...opts.truncated ? { truncated: true } : {},
      error: opts.truncated ? `\u8FDC\u7AEF\u8F93\u51FA\u8D85\u8FC7 2000 \u884C\u4E0A\u9650\u88AB\u622A\u65AD\uFF0C\u65E0\u6CD5\u5B8C\u6574\u89E3\u6790 JSON\uFF08exit=${exitCode}\uFF09\u3002` : `\u8FDC\u7AEF CLI Base64 \u8F93\u51FA\u672A\u5305\u542B\u6709\u6548 JSON\uFF08exit=${exitCode}\uFF09\u3002`
    };
  }
  const candidates = [bodyLines.join("\n").trim(), bodyLines.join("").trim()];
  for (const cand of candidates) {
    const jsonText = tryExtractJsonObject(cand);
    if (jsonText) return { ok: true, jsonText, exitCode };
  }
  return { ok: false, error: `\u8FDC\u7AEF CLI \u672A\u8FD4\u56DE\u6709\u6548 JSON\uFF08exit=${exitCode}\uFF09\u3002` };
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function parseTerminalCursor(v) {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) {
    const n = Number.parseInt(v.trim(), 10);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}
function isConfirmedHandleGoneError(err) {
  if (!err || typeof err !== "object" || err instanceof SyntaxError) return false;
  const e = err;
  if (e.killed === true || e.signal != null || e.code === "ETIMEDOUT" || e.code === "ECONNRESET" || e.code === "EPIPE") return false;
  const out = typeof e.stdout === "string" ? e.stdout.trim() : Buffer.isBuffer(e.stdout) ? e.stdout.toString("utf8").trim() : "";
  if (!out.startsWith("{")) return false;
  try {
    const p = JSON.parse(out);
    if (!p.error || typeof p.error !== "object") return false;
    const d = p.error.data;
    if (!d || typeof d !== "object") return false;
    if (d.orchestrationRequestId != null && String(d.orchestrationRequestId).trim() !== "") return false;
    if (d.effectsApplied !== void 0 && d.effectsApplied !== false) return false;
    if (d.retrySafe !== void 0 && d.retrySafe !== true) return false;
    const outcome = d.deliveryOutcome !== void 0 ? String(d.deliveryOutcome).trim().toLowerCase() : void 0;
    if (outcome !== void 0 && outcome !== "not_delivered") return false;
    if (!(d.effectsApplied === false || d.retrySafe === true || outcome === "not_delivered")) return false;
    const code = String(p.error.code ?? "");
    const msg = String(p.error.message ?? "");
    if (/--retry-request\b/i.test(msg)) return false;
    return /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/i.test(code) || /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/i.test(msg);
  } catch {
    return false;
  }
}
async function runPairedTerminalOnce(orcaBin, envName, wt, title, command, opts) {
  const runJson = opts.runJson ?? runOrcaJsonAsync;
  const tStart = Date.now();
  const startEpoch = opts.startEpoch ?? syncTerminalEpoch;
  let mode = "create", stageMs = 0, readPolls = 0, readMs = 0, spawns = 0;
  const snapMetrics = () => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns });
  const closeHandle = (h) => {
    inFlightSyncTerminals.delete(h);
    spawns += 1;
    const p = runJson(orcaBin, ["terminal", "close", "--environment", envName, "--terminal", h], 6e3).then(() => void 0, () => void 0);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
  };
  let handle = "";
  let cursor = 0;
  let reusing = false;
  const cached = opts.reuse ? envSyncTerminals.get(envName) : void 0;
  if (cached && (cached.selector !== wt.selector || cached.isWindows !== wt.isWindows)) {
    envSyncTerminals.delete(envName);
    closeHandle(cached.handle);
  } else if (cached) {
    let sendAttempted = false;
    try {
      cursor = cached.cursor;
      if (cursor === null) {
        spawns += 1;
        const p = await runJson(orcaBin, ["terminal", "read", "--environment", envName, "--terminal", cached.handle, "--limit", "1"], 8e3);
        if (p?.ok === false) throw new Error("probe");
        cursor = parseTerminalCursor(p?.result?.terminal?.latestCursor) ?? parseTerminalCursor(p?.result?.terminal?.nextCursor);
      }
      const tSend = Date.now();
      spawns += 1;
      sendAttempted = true;
      let sent;
      try {
        sent = await runJson(orcaBin, ["terminal", "send", "--environment", envName, "--terminal", cached.handle, "--text", command, "--enter"], 12e3);
      } finally {
        stageMs = Date.now() - tSend;
      }
      if (sent?.["ok"] === false) {
        throw Object.assign(new Error(extractExecErrorDetail(sent["error"] ?? "terminal send failed")), { stdout: JSON.stringify(sent) });
      }
      handle = cached.handle;
      reusing = true;
      mode = "send";
    } catch (err) {
      envSyncTerminals.delete(envName);
      if (sendAttempted && !isConfirmedHandleGoneError(err)) {
        closeHandle(cached.handle);
        return { ok: false, error: `\u5411 ${envName} \u590D\u7528\u7EC8\u7AEF\u53D1\u9001\u547D\u4EE4\u5931\u8D25: ${extractExecErrorDetail(err)}`, metrics: { ...snapMetrics(), mode: "send" } };
      }
      cursor = 0;
      mode = "recreate";
    }
  }
  if (!reusing) {
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
      return { ok: false, error: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u6253\u5F00\u7EC8\u7AEF\u3002`, metrics: snapMetrics() };
    }
    try {
      const tCreate = Date.now();
      spawns += 1;
      const createAndRegisterP = (async () => {
        const res = await runJson(
          orcaBin,
          ["terminal", "create", "--environment", envName, "--worktree", wt.selector, "--title", title, "--keep-open", ...wt.isWindows ? ["--shell", "powershell.exe"] : [], "--command", command],
          12e3
        );
        if (res?.ok === false) throw new Error(extractExecErrorDetail(res.error ?? "terminal create failed"));
        const h = res?.result?.terminal?.handle ?? "";
        if (h) inFlightSyncTerminals.set(h, { envName, handle: h, orcaBin, runJson });
        return h;
      })();
      const trackP = createAndRegisterP.then(() => void 0, () => void 0);
      inFlightCreatePromises.add(trackP);
      try {
        handle = await createAndRegisterP;
      } finally {
        inFlightCreatePromises.delete(trackP);
        stageMs = Date.now() - tCreate;
      }
    } catch (err) {
      envWorktreeCache.delete(envName);
      return {
        ok: false,
        error: `\u65E0\u6CD5\u5728 ${envName} \u6253\u5F00\u7EC8\u7AEF: ${err instanceof Error ? err.message : String(err)}`,
        metrics: snapMetrics()
      };
    }
    if (!handle) {
      envWorktreeCache.delete(envName);
      return { ok: false, error: `\u4E3B\u673A ${envName} \u672A\u8FD4\u56DE\u7EC8\u7AEF\u53E5\u67C4\u3002`, metrics: snapMetrics() };
    }
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
      if (inFlightSyncTerminals.has(handle)) closeHandle(handle);
      return { ok: false, error: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u5173\u95ED ${envName} \u7EC8\u7AEF\u3002`, metrics: snapMetrics() };
    }
  }
  const deadline = Date.now() + opts.timeoutMs;
  let keepReusable = false;
  try {
    const accumulated = [];
    let rewound = false;
    let pollAttempt = 0;
    const MAX_LINES = 2e4;
    while (true) {
      const readArgs = [
        "terminal",
        "read",
        "--environment",
        envName,
        "--terminal",
        handle,
        ...cursor !== null ? ["--cursor", String(cursor)] : [],
        "--limit",
        "2000"
      ];
      const tRead = Date.now();
      spawns += 1;
      readPolls += 1;
      let readRes;
      try {
        readRes = await runJson(orcaBin, readArgs, 8e3);
      } finally {
        readMs += Date.now() - tRead;
      }
      if (readRes?.ok === false) throw new Error("terminal read failed");
      const term = readRes?.result?.terminal;
      const tail = term?.tail ?? [];
      const nextCur = parseTerminalCursor(term?.nextCursor);
      const oldestCur = parseTerminalCursor(term?.oldestCursor);
      const latestCur = parseTerminalCursor(term?.latestCursor);
      const hasCursors = nextCur !== null;
      if (cursor === 0 && !rewound && term?.limited && oldestCur !== null && oldestCur > 0 && Date.now() < deadline) {
        rewound = true;
        accumulated.length = 0;
        cursor = oldestCur;
        continue;
      }
      const prevCursor = cursor;
      if (!hasCursors) accumulated.length = 0;
      const completedBase = prevCursor !== null ? prevCursor : oldestCur;
      const sliceCount = hasCursors && completedBase !== null && nextCur >= completedBase && tail.length > nextCur - completedBase ? nextCur - completedBase : tail.length;
      for (let i = 0; i < sliceCount; i += 1) {
        if (accumulated.length < MAX_LINES) accumulated.push(tail[i]);
      }
      if (hasCursors) cursor = nextCur;
      const done = opts.isDone(accumulated);
      if (done || Date.now() >= deadline) {
        if (opts.reuse && done && hasCursors && cursor !== null && !syncTransportDeactivated && syncTerminalEpoch === startEpoch) {
          inFlightSyncTerminals.delete(handle);
          envSyncTerminals.set(envName, { handle, selector: wt.selector, isWindows: wt.isWindows, orcaBin, runJson, cursor });
          keepReusable = true;
        } else {
          if (opts.reuse) envSyncTerminals.delete(envName);
          if (inFlightSyncTerminals.has(handle) || reusing) closeHandle(handle);
          keepReusable = true;
        }
        return { ok: true, lines: accumulated, metrics: snapMetrics() };
      }
      if (hasCursors && term?.limited && latestCur !== null && cursor !== latestCur && cursor !== prevCursor) {
        continue;
      }
      if (opts.pollIntervalMs > 0) {
        await sleep(
          pollAttempt === 0 ? Math.min(80, opts.pollIntervalMs) : pollAttempt === 1 ? Math.min(150, opts.pollIntervalMs) : opts.pollIntervalMs
        );
        pollAttempt += 1;
      } else {
        closeHandle(handle);
        keepReusable = true;
        return { ok: true, lines: accumulated, metrics: snapMetrics() };
      }
    }
  } catch (err) {
    if (reusing) envSyncTerminals.delete(envName);
    closeHandle(handle);
    keepReusable = true;
    return { ok: false, error: err instanceof Error ? err.message : String(err), metrics: snapMetrics() };
  } finally {
    if (!keepReusable) closeHandle(handle);
  }
}
function isHostApiUnsupportedError(err) {
  const detail = extractExecErrorDetail(err).toLowerCase();
  return /not_permitted|method_not_found|unsupported|unknown method|invalid_params|capability|permission|not supported|unavailable/.test(detail);
}
function isPermanentHostApiMethodUnsupportedError(err) {
  const detail = extractExecErrorDetail(err).toLowerCase();
  return /not_permitted|method_not_found|unsupported|unknown method|capability|permission|not supported/.test(detail);
}
function isConfirmedHostApiHandleGoneError(err) {
  if (!err || typeof err !== "object") return false;
  const e = err;
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  const detail = extractExecErrorDetail(err).toLowerCase();
  if (/timed out|etimedout|econnreset|epipe/.test(code) || /timed out|etimedout|econnreset|epipe/.test(detail)) {
    return false;
  }
  return /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/.test(code) || /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/.test(detail);
}
function extractRateLimitRetryAfterMs(err) {
  if (!err || typeof err !== "object") return null;
  const e = err;
  const code = String(e.code ?? e.data?.code ?? "").trim().toLowerCase();
  const detail = extractExecErrorDetail(err).toLowerCase();
  if (code !== "rate_limited" && !/\brate_limited\b/.test(detail)) return null;
  const raw = typeof e.retryAfterMs === "number" ? e.retryAfterMs : typeof e.data?.retryAfterMs === "number" ? e.data.retryAfterMs : 500;
  return Number.isFinite(raw) ? Math.min(5e3, Math.max(50, Math.round(raw))) : 500;
}
async function runPairedTerminalViaHostApi(hostApi, envName, wt, title, command, opts) {
  const tStart = Date.now();
  let mode = "create", stageMs = 0, readPolls = 0, readMs = 0;
  const snapMetrics = () => ({ mode, stageMs, readPolls, readMs, totalMs: Date.now() - tStart, spawns: 0 });
  if (hostApi.has && (!hostApi.has("terminal.create") || !hostApi.has("terminal.read") || !hostApi.has("terminal.close"))) {
    return { ok: false, fallback: true, error: "Host API terminal methods unavailable", metrics: snapMetrics() };
  }
  if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
    return { ok: false, fallback: false, error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u6253\u5F00\u8FDC\u7AEF\u7EC8\u7AEF\u3002", metrics: snapMetrics() };
  }
  const closeTerm = (id) => {
    inFlightHostApiTerminals.delete(id);
    const p = withCallTimeout(hostApi.call("terminal.close", { terminalId: id }), 6e3, "terminal.close").then(() => void 0, () => void 0);
    inFlightClosePromises.add(p);
    void p.finally(() => inFlightClosePromises.delete(p));
  };
  let terminalId = "";
  let reusing = false;
  let reusableSession = false;
  const canUseSendText = () => Boolean(opts.reuse && !hostApiSendTextUnsupported.has(hostApi) && (!hostApi.has || hostApi.has("terminal.sendText")));
  const sendTextWithRateLimitRetry = async (tid, budgetMs) => {
    const sendDeadline = Date.now() + budgetMs;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const rem = Math.max(50, sendDeadline - Date.now());
      try {
        return await withCallTimeout(
          hostApi.call("terminal.sendText", { terminalId: tid, text: command, enter: true }),
          rem,
          "terminal.sendText"
        );
      } catch (err) {
        const retryAfterMs = extractRateLimitRetryAfterMs(err);
        if (retryAfterMs !== null && attempt < 2 && Date.now() < sendDeadline && !syncTransportDeactivated && syncTerminalEpoch === opts.startEpoch) {
          await sleep(Math.min(retryAfterMs, Math.max(50, sendDeadline - Date.now())));
          continue;
        }
        throw err;
      }
    }
    return null;
  };
  const cached = opts.reuse ? hostApiSyncTerminals.get(envName) : void 0;
  if (cached && (cached.hostApi !== hostApi || cached.workspaceId !== wt.workspaceId || cached.isWindows !== wt.isWindows || !canUseSendText())) {
    hostApiSyncTerminals.delete(envName);
    closeTerm(cached.terminalId);
  } else if (cached) {
    const tSend = Date.now();
    try {
      const sent = await sendTextWithRateLimitRetry(cached.terminalId, opts.createTimeoutMs ?? 12e3);
      stageMs = Date.now() - tSend;
      if (sent && typeof sent === "object" && sent.accepted === true) {
        terminalId = cached.terminalId;
        reusing = true;
        reusableSession = true;
        mode = "send";
      } else if (sent && typeof sent === "object" && sent.accepted === false || opts.isReadOnly) {
        invalidateHostApiWorkspaceCache();
        hostApiSyncTerminals.delete(envName);
        closeTerm(cached.terminalId);
        mode = "recreate";
      } else {
        invalidateHostApiWorkspaceCache();
        hostApiSyncTerminals.delete(envName);
        closeTerm(cached.terminalId);
        return {
          ok: false,
          fallback: false,
          error: "Host API terminal.sendText \u8FD4\u56DE\u5F02\u5E38\u72B6\u6001\uFF0C\u4E3A\u907F\u514D\u5199\u64CD\u4F5C\u91CD\u590D\u6267\u884C\u5DF2\u4E2D\u6B62\u3002",
          metrics: { ...snapMetrics(), mode: "send" }
        };
      }
    } catch (err) {
      stageMs = Date.now() - tSend;
      invalidateHostApiWorkspaceCache();
      hostApiSyncTerminals.delete(envName);
      if (isConfirmedHostApiHandleGoneError(err)) {
        mode = "recreate";
      } else if (isPermanentHostApiMethodUnsupportedError(err)) {
        hostApiSendTextUnsupported.add(hostApi);
        closeTerm(cached.terminalId);
        mode = "recreate";
      } else if (opts.isReadOnly) {
        closeTerm(cached.terminalId);
        mode = "recreate";
      } else {
        closeTerm(cached.terminalId);
        return {
          ok: false,
          fallback: false,
          error: `Host API terminal.sendText \u5931\u8D25: ${extractExecErrorDetail(err)}`,
          metrics: { ...snapMetrics(), mode: "send" }
        };
      }
    }
  }
  const createHostTerminal = async (params) => {
    let createTimedOut = false;
    const tCreate = Date.now();
    try {
      const rawCreateP = hostApi.call("terminal.create", params);
      void rawCreateP.then((late) => {
        const lateId = typeof late?.terminalId === "string" ? late.terminalId.trim() : "";
        if (createTimedOut && lateId) closeTerm(lateId);
      }, () => {
      });
      const createP = (async () => {
        const created = await withCallTimeout(rawCreateP, opts.createTimeoutMs ?? 12e3, "terminal.create");
        const tid2 = typeof created?.terminalId === "string" ? created.terminalId.trim() : "";
        if (tid2) inFlightHostApiTerminals.set(tid2, { terminalId: tid2, hostApi });
        return tid2;
      })();
      const trackP = createP.then(() => void 0, () => void 0);
      inFlightCreatePromises.add(trackP);
      let tid = "";
      try {
        tid = await createP;
      } finally {
        inFlightCreatePromises.delete(trackP);
        stageMs += Date.now() - tCreate;
      }
      if (!tid) {
        invalidateHostApiWorkspaceCache();
        return { ok: false, fallback: opts.isReadOnly, error: "Host API terminal.create \u672A\u8FD4\u56DE terminalId" };
      }
      return { ok: true, terminalId: tid };
    } catch (err) {
      createTimedOut = err instanceof Error && err.message.includes("timed out");
      invalidateHostApiWorkspaceCache();
      const shouldFallback = opts.isReadOnly ? true : isHostApiUnsupportedError(err);
      return { ok: false, fallback: shouldFallback, error: `Host API terminal.create \u5931\u8D25: ${extractExecErrorDetail(err)}` };
    }
  };
  if (!reusing) {
    if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
      return { ok: false, fallback: false, error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u6253\u5F00\u8FDC\u7AEF\u7EC8\u7AEF\u3002", metrics: snapMetrics() };
    }
    if (canUseSendText()) {
      const created = await createHostTerminal({ workspaceId: wt.workspaceId, title });
      if (!created.ok) {
        return { ok: false, fallback: created.fallback, error: created.error, metrics: snapMetrics() };
      }
      if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
        if (inFlightHostApiTerminals.has(created.terminalId)) closeTerm(created.terminalId);
        return { ok: false, fallback: false, error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u5173\u95ED\u8FDC\u7AEF\u7EC8\u7AEF\u3002", metrics: snapMetrics() };
      }
      const tSend = Date.now();
      let needOneShotFallback = false;
      try {
        const sent = await sendTextWithRateLimitRetry(created.terminalId, opts.createTimeoutMs ?? 12e3);
        stageMs += Date.now() - tSend;
        if (sent && typeof sent === "object" && sent.accepted === true) {
          terminalId = created.terminalId;
          reusableSession = true;
        } else if (sent && typeof sent === "object" && sent.accepted === false || opts.isReadOnly) {
          invalidateHostApiWorkspaceCache();
          closeTerm(created.terminalId);
          needOneShotFallback = true;
        } else {
          invalidateHostApiWorkspaceCache();
          closeTerm(created.terminalId);
          return {
            ok: false,
            fallback: false,
            error: "Host API terminal.sendText \u8FD4\u56DE\u5F02\u5E38\u72B6\u6001\uFF0C\u4E3A\u907F\u514D\u5199\u64CD\u4F5C\u91CD\u590D\u6267\u884C\u5DF2\u4E2D\u6B62\u3002",
            metrics: snapMetrics()
          };
        }
      } catch (err) {
        stageMs += Date.now() - tSend;
        invalidateHostApiWorkspaceCache();
        closeTerm(created.terminalId);
        if (isPermanentHostApiMethodUnsupportedError(err)) {
          hostApiSendTextUnsupported.add(hostApi);
          needOneShotFallback = true;
        } else if (isConfirmedHostApiHandleGoneError(err)) {
          needOneShotFallback = true;
        } else {
          return {
            ok: false,
            fallback: opts.isReadOnly,
            error: `Host API terminal.sendText \u5931\u8D25: ${extractExecErrorDetail(err)}`,
            metrics: snapMetrics()
          };
        }
      }
      if (needOneShotFallback) {
        const oneShot = await createHostTerminal({ workspaceId: wt.workspaceId, title, command });
        if (!oneShot.ok) {
          return { ok: false, fallback: oneShot.fallback, error: oneShot.error, metrics: snapMetrics() };
        }
        terminalId = oneShot.terminalId;
        reusableSession = false;
      }
    } else {
      const oneShot = await createHostTerminal({ workspaceId: wt.workspaceId, title, command });
      if (!oneShot.ok) {
        return { ok: false, fallback: oneShot.fallback, error: oneShot.error, metrics: snapMetrics() };
      }
      terminalId = oneShot.terminalId;
      reusableSession = false;
    }
    if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
      if (inFlightHostApiTerminals.has(terminalId)) closeTerm(terminalId);
      return { ok: false, fallback: false, error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u5173\u95ED\u8FDC\u7AEF\u7EC8\u7AEF\u3002", metrics: snapMetrics() };
    }
  }
  const deadline = Date.now() + opts.timeoutMs;
  let pollAttempt = 0;
  let lastLines = [];
  let lastTruncated = false;
  let keepReusable = false;
  try {
    while (true) {
      const tRead = Date.now();
      readPolls += 1;
      const readBudget = Math.min(8e3, Math.max(1e3, deadline - Date.now()));
      let res;
      try {
        res = await withCallTimeout(hostApi.call("terminal.read", { terminalId, maxLines: 2e3 }), readBudget, "terminal.read");
      } catch (err) {
        const retryAfterMs = extractRateLimitRetryAfterMs(err);
        if (retryAfterMs !== null && Date.now() < deadline && !syncTransportDeactivated && syncTerminalEpoch === opts.startEpoch) {
          await sleep(Math.min(retryAfterMs, Math.max(50, deadline - Date.now())));
          continue;
        }
        const shouldFallback = opts.isReadOnly && readPolls === 1 && isHostApiUnsupportedError(err);
        return { ok: false, fallback: shouldFallback, error: `Host API terminal.read \u5931\u8D25: ${extractExecErrorDetail(err)}`, metrics: snapMetrics() };
      } finally {
        readMs += Date.now() - tRead;
      }
      lastLines = Array.isArray(res?.lines) ? res.lines : [];
      lastTruncated = Boolean(res?.truncated);
      const done = opts.isDone(lastLines);
      if (done || Date.now() >= deadline) {
        if (done && reusableSession && !lastTruncated && lastLines.length < HOST_API_SCROLLBACK_ROTATE_LINES && !syncTransportDeactivated && syncTerminalEpoch === opts.startEpoch) {
          inFlightHostApiTerminals.delete(terminalId);
          hostApiSyncTerminals.set(envName, { terminalId, workspaceId: wt.workspaceId, isWindows: wt.isWindows, hostApi });
          keepReusable = true;
        }
        return { ok: true, lines: lastLines, truncated: lastTruncated, metrics: snapMetrics() };
      }
      if (syncTransportDeactivated || syncTerminalEpoch !== opts.startEpoch) {
        return { ok: false, fallback: false, error: "\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u5DF2\u4E2D\u6B62\u8FDC\u7AEF\u8BFB\u53D6\u3002", metrics: snapMetrics() };
      }
      if (opts.pollIntervalMs > 0) {
        const step = pollAttempt === 0 ? 40 : pollAttempt === 1 ? 80 : pollAttempt === 2 ? 120 : 200;
        await sleep(Math.min(step, opts.pollIntervalMs));
        pollAttempt += 1;
      } else {
        return { ok: true, lines: lastLines, truncated: lastTruncated, metrics: snapMetrics() };
      }
    }
  } finally {
    if (!keepReusable) {
      if (hostApiSyncTerminals.get(envName)?.terminalId === terminalId) {
        hostApiSyncTerminals.delete(envName);
      }
      if (terminalId && (inFlightHostApiTerminals.has(terminalId) || reusing && !syncTransportDeactivated && syncTerminalEpoch === opts.startEpoch)) {
        closeTerm(terminalId);
      }
    }
  }
}
async function runCliOnPairedEnv(envName, args, opts = {}) {
  const tTotal = Date.now();
  const startEpoch = syncTerminalEpoch;
  if (syncTransportDeactivated) {
    return { ok: false, output: null, error: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u6267\u884C\u8FDC\u7AEF\u547D\u4EE4\u3002` };
  }
  return enqueueEnvCommand(envName, async () => {
    if (syncTransportDeactivated || syncTerminalEpoch !== startEpoch) {
      return { ok: false, output: null, error: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u6267\u884C\u8FDC\u7AEF\u547D\u4EE4\u3002` };
    }
    const cmdLabel = args.slice(0, 2).join(" ") || "cli";
    const isReadOnly = isReadOnlyRemoteArgs(args);
    if (opts.hostApi) {
      const viaHost = await resolvePairedEnvViaHostApi(opts.hostApi, envName, opts.envId, 1e4, {
        runtimeId: opts.runtimeId ?? null
      });
      if (viaHost.ok) {
        const executeHostApiAttempt = async (reuse) => {
          const nonce = randomBytes2(4).toString("hex");
          const rawCmd = buildPairedEnvCommand(args, viaHost.wt.isWindows, { nonce });
          const hostCmd = viaHost.wt.isWindows ? wrapWindowsHostApiCommand(rawCmd) : rawCmd;
          if (!hostCmd) return null;
          const hostRun = await runPairedTerminalViaHostApi(opts.hostApi, envName, viaHost.wt, "[owlgate \xB7 sync]", hostCmd, {
            timeoutMs: opts.timeoutMs ?? 2e4,
            ...opts.createTimeoutMs !== void 0 ? { createTimeoutMs: opts.createTimeoutMs } : {},
            pollIntervalMs: opts.pollIntervalMs ?? 200,
            startEpoch,
            isReadOnly,
            reuse,
            isDone: (lines) => isMarkedCommandDone(lines, nonce)
          });
          return { nonce, hostRun };
        };
        let attempt = await executeHostApiAttempt(true);
        if (attempt) {
          let { nonce, hostRun } = attempt;
          if (hostRun.ok) {
            let extracted2 = extractMarkedCliJson(hostRun.lines, { nonce, truncated: hostRun.truncated });
            if (!extracted2.ok && !extracted2.cliMissing) {
              closeSyncTerminalForEnv(envName);
              if (isReadOnly && (extracted2.truncated || hostRun.metrics.mode === "send")) {
                const retry = await executeHostApiAttempt(true);
                if (retry) {
                  nonce = retry.nonce;
                  hostRun = retry.hostRun;
                  if (hostRun.ok) {
                    extracted2 = extractMarkedCliJson(hostRun.lines, { nonce, truncated: hostRun.truncated });
                  }
                }
              }
            }
            const reportHost = (ok, error) => opts.onExecDiag?.({ envName, command: cmdLabel, transport: "host_api", ...hostRun.metrics, totalMs: Date.now() - tTotal, spawns: 0, ok, ...error ? { error } : {} });
            if (hostRun.ok) {
              if (!extracted2.ok) {
                reportHost(false, extracted2.error);
                return { ok: false, output: null, ...extracted2.cliMissing ? { cliMissing: true } : {}, error: extracted2.error };
              }
              const checked2 = validateCliOutput2(JSON.parse(extracted2.jsonText));
              if (!checked2.ok) {
                reportHost(false, "\u8FDC\u7AEF JSON \u672A\u901A\u8FC7 schema \u6821\u9A8C\u3002");
                return { ok: false, output: null, error: "\u8FDC\u7AEF JSON \u672A\u901A\u8FC7 schema \u6821\u9A8C\u3002" };
              }
              const errMsg2 = checked2.value.ok ? void 0 : checked2.value.error?.message ?? "\u8FDC\u7AEF\u547D\u4EE4\u6267\u884C\u5931\u8D25";
              reportHost(checked2.value.ok, errMsg2);
              return { ok: checked2.value.ok, output: checked2.value, ...errMsg2 ? { error: errMsg2 } : {} };
            }
            if (!hostRun.fallback) {
              reportHost(false, hostRun.error);
              return { ok: false, output: null, error: hostRun.error };
            }
            opts.onDiag?.("warn", `Host API fallback to CLI for ${envName} (${cmdLabel}): ${hostRun.error}`);
          } else {
            const reportHost = (ok, error) => opts.onExecDiag?.({ envName, command: cmdLabel, transport: "host_api", ...hostRun.metrics, totalMs: Date.now() - tTotal, spawns: 0, ok, ...error ? { error } : {} });
            if (!hostRun.fallback) {
              reportHost(false, hostRun.error);
              return { ok: false, output: null, error: hostRun.error };
            }
            opts.onDiag?.("warn", `Host API fallback to CLI for ${envName} (${cmdLabel}): ${hostRun.error}`);
          }
        } else {
          opts.onDiag?.("info", `Host API Windows command too long for ${envName} (${cmdLabel}); falling back to CLI`);
        }
      } else {
        opts.onDiag?.("warn", `Host API workspace lookup fallback for ${envName} (${cmdLabel}): ${viaHost.reason}`);
      }
    }
    const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
    const runJson = opts.runJson ?? runOrcaJsonAsync;
    const hadWtCache = envWorktreeCache.has(envName);
    const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName, runJson);
    const wtSpawns = hadWtCache ? 0 : 1;
    if (!wt) {
      const error = `\u4E3B\u673A ${envName} \u4E0A\u672A\u627E\u5230\u53EF\u7528\u5DE5\u4F5C\u533A\u6216\u672A\u8FDE\u901A\u3002`;
      opts.onExecDiag?.({ envName, command: cmdLabel, transport: "orca_subprocess", mode: "create", stageMs: 0, readPolls: 0, readMs: 0, totalMs: Date.now() - tTotal, spawns: wtSpawns, ok: false, error });
      return { ok: false, output: null, error };
    }
    const run = await runPairedTerminalOnce(
      orcaBin,
      envName,
      wt,
      "[owlgate \xB7 sync]",
      buildPairedEnvCommand(args, wt.isWindows),
      {
        timeoutMs: opts.timeoutMs ?? 2e4,
        pollIntervalMs: opts.pollIntervalMs ?? 250,
        reuse: true,
        runJson,
        startEpoch,
        isDone: (lines) => isMarkedCommandDone(lines)
      }
    );
    const report = (ok, error) => opts.onExecDiag?.({ envName, command: cmdLabel, transport: "orca_subprocess", ...run.metrics, totalMs: Date.now() - tTotal, spawns: run.metrics.spawns + wtSpawns, ok, ...error ? { error } : {} });
    if (!run.ok) {
      report(false, run.error);
      return { ok: false, output: null, error: run.error };
    }
    const extracted = extractMarkedCliJson(run.lines);
    if (!extracted.ok) {
      report(false, extracted.error);
      return { ok: false, output: null, ...extracted.cliMissing ? { cliMissing: true } : {}, error: extracted.error };
    }
    const checked = validateCliOutput2(JSON.parse(extracted.jsonText));
    if (!checked.ok) {
      report(false, "\u8FDC\u7AEF JSON \u672A\u901A\u8FC7 schema \u6821\u9A8C\u3002");
      return { ok: false, output: null, error: "\u8FDC\u7AEF JSON \u672A\u901A\u8FC7 schema \u6821\u9A8C\u3002" };
    }
    const errMsg = checked.value.ok ? void 0 : checked.value.error?.message ?? "\u8FDC\u7AEF\u547D\u4EE4\u6267\u884C\u5931\u8D25";
    report(checked.value.ok, errMsg);
    return { ok: checked.value.ok, output: checked.value, ...errMsg ? { error: errMsg } : {} };
  });
}
var INSTALL_READY_MARKER = "@@OG-INSTALL-READY";
var INSTALL_OK_RE = /^@@OG-INSTALL-OK(?:\s+(.*))?$/;
var INSTALL_ERR_RE = /^@@OG-INSTALL-ERR\b/;
var PAYLOAD_BEGIN_MARKER = "@@OG-PAYLOAD-BEGIN";
var PAYLOAD_END_MARKER = "@@OG-PAYLOAD-END";
var DEFAULT_INSTALL_CHUNK_SIZE_POSIX = 32e3;
var DEFAULT_INSTALL_CHUNK_SIZE_WIN_EXE = 24e3;
var DEFAULT_INSTALL_CHUNK_SIZE_WIN_CMD = 6e3;
function resolveInstallChunkSize(orcaBin, explicitChunkSize, platform = process.platform) {
  if (explicitChunkSize !== void 0) return Math.max(256, explicitChunkSize);
  if (platform === "win32") {
    return /\.(?:cmd|bat)$/i.test(orcaBin.trim()) ? DEFAULT_INSTALL_CHUNK_SIZE_WIN_CMD : DEFAULT_INSTALL_CHUNK_SIZE_WIN_EXE;
  }
  return DEFAULT_INSTALL_CHUNK_SIZE_POSIX;
}
var REMOTE_BUNDLED_INSTALLER_JS = [
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  'const os = require("node:os");',
  "const payloadFile = process.argv[2];",
  "const nodeBin = process.execPath;",
  'const isWin = process.platform === "win32";',
  'const installRoot = isWin ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "owlgate") : path.join(os.homedir(), ".local", "share", "owlgate");',
  'const suffix = process.pid + "-" + Math.random().toString(36).slice(2, 10);',
  'const staging = path.join(installRoot, ".staging-" + suffix);',
  'const backup = path.join(installRoot, ".backup-" + suffix);',
  'const lockFile = path.join(installRoot, ".install.lock");',
  'const allowed = new Set(["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml", "prompts/reviewer.md", "prompts/oracle-plan.md", "prompts/oracle-decide.md", "prompts/oracle-arbitrate.md"]);',
  'const required = ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/default.yaml", "policy/l2-rules.yaml"];',
  'const LEGACY_WIN_LOCAL_RE = /^"([A-Za-z]:[\\\\/][^"%*?]+)"\\s+"([A-Za-z]:[\\\\/][^"%*?]+[\\\\/]bin[\\\\/]owlgate\\.mjs)"\\s+%\\*$/i;',
  'const LEGACY_WIN_REMOTE_RE = /^node\\s+"([^"]+)"\\s+%\\*$/i;',
  'const LEGACY_POSIX_REMOTE_RE = /^exec\\s+"[^"]+"\\s+"([^"]+)"\\s+"\\$@"$/;',
  "const ORCA_PLUGINS_RE = /[\\\\/](?:appdata[\\\\/](?:roaming|local)|\\.config|library[\\\\/]application support)[\\\\/]orca[\\\\/]plugins[\\\\/][^\\\\/]*owlgate[^\\\\/]*[\\\\/]bin[\\\\/]owlgate\\.mjs$/i;",
  'const normWin = (p) => p.replace(/[\\\\/]+/g, "\\\\").replace(/\\\\$/, "").toLowerCase();',
  "const hasMarkerLine = (text, marker, ci) => text.split(/\\r?\\n/).some((l) => (ci ? l.trim().toLowerCase() : l.trim()) === (ci ? marker.toLowerCase() : marker));",
  "const isLegacyWinShim = (text, expectedRemoteEntry) => {",
  "  const ls = text.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);",
  `  if (ls.length === 4 && ls[0].toLowerCase() === "@echo off" && ls[1].toLowerCase() === "setlocal" && ls[2] === 'set "ELECTRON_RUN_AS_NODE=1"') {`,
  "    const m = LEGACY_WIN_LOCAL_RE.exec(ls[3]);",
  "    if (m && m[2] && ORCA_PLUGINS_RE.test(m[2])) return true;",
  "  }",
  '  if (ls.length === 2 && ls[0].toLowerCase() === "@echo off" && expectedRemoteEntry) {',
  "    const m = LEGACY_WIN_REMOTE_RE.exec(ls[1]);",
  '    if (m && m[1] && !m[1].includes("%") && normWin(m[1]) === normWin(expectedRemoteEntry)) return true;',
  "  }",
  "  return false;",
  "};",
  "const isLegacyPosixShim = (text, expectedRemoteEntry) => {",
  "  const ls = text.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);",
  '  if (ls.length !== 2 || ls[0] !== "#!/bin/sh") return false;',
  "  const m = LEGACY_POSIX_REMOTE_RE.exec(ls[1]);",
  "  return Boolean(m && m[1] && m[1] === expectedRemoteEntry);",
  "};",
  "const swapped = [];",
  "let committed = false;",
  "let restoreFailed = false;",
  "let lockAcquired = false;",
  "let shimTmp = null;",
  "let shimBakPath = null;",
  "const rollback = () => {",
  "  for (let i = swapped.length - 1; i >= 0; i -= 1) {",
  "    const step = swapped[i];",
  "    if (step.hadPrev) {",
  "      try { fs.renameSync(step.bak, step.dst); } catch {",
  "        try { fs.rmSync(step.dst, { force: true }); fs.renameSync(step.bak, step.dst); } catch { restoreFailed = true; }",
  "      }",
  "    } else {",
  "      try { fs.rmSync(step.dst, { force: true }); } catch {}",
  "    }",
  "  }",
  "};",
  "const releaseLock = () => {",
  "  if (!lockAcquired) return;",
  "  lockAcquired = false;",
  "  try { fs.rmSync(lockFile, { force: true }); } catch {}",
  "};",
  "let shimPreserved = false;",
  "try {",
  '  const parsed = JSON.parse(fs.readFileSync(payloadFile, "utf8"));',
  '  if (!parsed || typeof parsed !== "object" || !parsed.files || typeof parsed.files !== "object") throw new Error("Invalid bundle payload");',
  '  for (const req of required) { if (typeof parsed.files[req] !== "string") throw new Error("Missing " + req); }',
  "  const entries = Object.entries(parsed.files);",
  '  for (const [rel, content] of entries) { if (!allowed.has(rel) || typeof content !== "string") throw new Error("Unexpected file " + rel); }',
  '  const topDirs = [...new Set(entries.map(([rel]) => rel.split("/")[0]))];',
  "  try {",
  "    const rootSt = fs.lstatSync(installRoot);",
  '    if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) throw new Error("Install root is not a directory");',
  '  } catch (e) { if (!e || e.code !== "ENOENT") throw e; }',
  "  fs.mkdirSync(installRoot, { recursive: true });",
  "  if (fs.existsSync(lockFile)) {",
  "    let stale = false;",
  "    try {",
  '      const rawPid = fs.readFileSync(lockFile, "utf8").trim();',
  "      const lp = Number.parseInt(rawPid, 10);",
  "      if (!rawPid || !Number.isFinite(lp) || lp <= 0) { stale = true; }",
  '      else { try { process.kill(lp, 0); } catch (ke) { if (ke && ke.code === "ESRCH") stale = true; } }',
  "      if (!stale) {",
  "        const lst = fs.lstatSync(lockFile);",
  '        if (lst && typeof lst.mtimeMs === "number" && Date.now() - lst.mtimeMs > 10 * 60_000) stale = true;',
  "      }",
  "    } catch { stale = true; }",
  "    if (stale) { try { fs.rmSync(lockFile, { force: true }); } catch {} }",
  '    else throw new Error("Another OwlGate install is already in progress");',
  "  }",
  "  try {",
  '    fs.writeFileSync(lockFile, String(process.pid), { encoding: "utf8", flag: "wx" });',
  "    lockAcquired = true;",
  "  } catch (le) {",
  '    if (!le || le.code !== "EEXIST") { try { fs.rmSync(lockFile, { force: true }); } catch {} }',
  "    throw le;",
  "  }",
  "  for (const sub of topDirs) {",
  "    const dstDir = path.join(installRoot, sub);",
  "    try {",
  "      const st = fs.lstatSync(dstDir);",
  '      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("Target path is not a directory: " + sub);',
  '    } catch (e) { if (!e || e.code !== "ENOENT") throw e; }',
  "  }",
  "  for (const [rel] of entries) {",
  '    const dstFile = path.join(installRoot, ...rel.split("/"));',
  "    try {",
  "      const st = fs.lstatSync(dstFile);",
  '      if (st.isSymbolicLink() || !st.isFile()) throw new Error("Target file is not a regular file: " + rel);',
  '    } catch (e) { if (!e || e.code !== "ENOENT") throw e; }',
  "  }",
  "  fs.mkdirSync(staging, { recursive: true });",
  "  for (const [rel, content] of entries) {",
  '    const stg = path.join(staging, ...rel.split("/"));',
  "    fs.mkdirSync(path.dirname(stg), { recursive: true });",
  '    fs.writeFileSync(stg, content, "utf8");',
  "  }",
  '  if (!isWin) fs.chmodSync(path.join(staging, "bin", "owlgate.mjs"), 0o755);',
  "  fs.mkdirSync(backup, { recursive: true });",
  "  for (const [rel] of entries) {",
  '    const parts = rel.split("/");',
  "    const stg = path.join(staging, ...parts);",
  "    const dst = path.join(installRoot, ...parts);",
  "    const bak = path.join(backup, ...parts);",
  "    fs.mkdirSync(path.dirname(dst), { recursive: true });",
  "    let hadPrev = false;",
  "    if (fs.existsSync(dst)) {",
  "      fs.mkdirSync(path.dirname(bak), { recursive: true });",
  "      fs.renameSync(dst, bak);",
  "      hadPrev = true;",
  "    }",
  "    try {",
  "      fs.renameSync(stg, dst);",
  "      swapped.push({ dst, bak, hadPrev });",
  "    } catch (err) {",
  "      if (hadPrev) { try { fs.renameSync(bak, dst); } catch { restoreFailed = true; } }",
  "      throw err;",
  "    }",
  "  }",
  '  const legacyEntry = path.join(installRoot, "bin", "owlgate.mjs");',
  '  const bundle = path.join(installRoot, "bin", "owlgate.bundle.mjs");',
  "  const stageAndSwapShim = (shim, desired, mode) => {",
  '    shimTmp = path.join(path.dirname(shim), ".owlgate-shim-" + suffix);',
  '    const shimBak = path.join(path.dirname(shim), ".owlgate-shim-bak-" + suffix);',
  '    if (mode !== undefined) { fs.writeFileSync(shimTmp, desired, { encoding: "utf8", mode }); fs.chmodSync(shimTmp, mode); }',
  '    else { fs.writeFileSync(shimTmp, desired, "utf8"); }',
  "    let hadPrev = false;",
  "    if (fs.existsSync(shim)) { fs.renameSync(shim, shimBak); hadPrev = true; shimBakPath = shimBak; }",
  "    try {",
  "      fs.renameSync(shimTmp, shim);",
  "      shimTmp = null;",
  "      swapped.push({ dst: shim, bak: shimBak, hadPrev });",
  "    } catch (err) {",
  "      if (hadPrev) { try { fs.renameSync(shimBak, shim); shimBakPath = null; } catch { restoreFailed = true; } }",
  "      throw err;",
  "    }",
  "  };",
  "  if (isWin) {",
  '    const shim = path.join(installRoot, "owlgate.cmd");',
  '    const marker = "rem owlgate-plugin-shim";',
  '    const desired = "@echo off\\r\\n" + marker + "\\r\\nsetlocal\\r\\nset \\"NODE_USE_ENV_PROXY=1\\"\\r\\n\\"" + nodeBin + "\\" \\"" + bundle + "\\" %*\\r\\n";',
  "    let exists = false; let managed = true;",
  "    try {",
  "      const st = fs.lstatSync(shim); exists = true;",
  '      if (st.isSymbolicLink() || !st.isFile()) { managed = false; } else { const cur = fs.readFileSync(shim, "utf8"); managed = hasMarkerLine(cur, marker, true) || isLegacyWinShim(cur, legacyEntry); }',
  '    } catch (e) { if (!e || e.code !== "ENOENT") { exists = true; managed = false; } }',
  "    if (exists && !managed) { shimPreserved = true; }",
  "    else { stageAndSwapShim(shim, desired); }",
  "  } else {",
  '    const binDir = path.join(os.homedir(), ".local", "bin");',
  "    fs.mkdirSync(binDir, { recursive: true });",
  '    const shim = path.join(binDir, "owlgate");',
  '    const marker = "# owlgate-plugin-shim";',
  "    let exists = false; let managed = true;",
  "    try {",
  "      const st = fs.lstatSync(shim); exists = true;",
  '      if (st.isSymbolicLink() || !st.isFile()) { managed = false; } else { const cur = fs.readFileSync(shim, "utf8"); managed = hasMarkerLine(cur, marker, false) || isLegacyPosixShim(cur, legacyEntry); }',
  '    } catch (e) { if (!e || e.code !== "ENOENT") { exists = true; managed = false; } }',
  "    if (exists && !managed) { shimPreserved = true; }",
  "    else {",
  `      const q = (s) => "'" + s.replace(/'/g, "'\\\\''") + "'";`,
  '      const desired = "#!/bin/sh\\n" + marker + "\\nNODE_USE_ENV_PROXY=1 exec " + q(nodeBin) + " " + q(bundle) + " \\"$@\\"\\n";',
  "      stageAndSwapShim(shim, desired, 0o755);",
  "    }",
  "  }",
  "  committed = true;",
  "} catch (err) {",
  "  if (!committed) rollback();",
  "  if (shimTmp) { try { fs.rmSync(shimTmp, { force: true }); } catch {} }",
  "  if (!restoreFailed) {",
  "    try { fs.rmSync(backup, { recursive: true, force: true }); } catch {}",
  "    if (shimBakPath) { try { fs.rmSync(shimBakPath, { force: true }); } catch {} }",
  "  }",
  "  try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}",
  "  releaseLock();",
  '  const msg = (err && err.message ? err.message : String(err)) + (restoreFailed ? " (backup retained at " + backup + ")" : "");',
  '  process.stdout.write("\\n@@OG" + "-INSTALL-ERR " + msg.replace(/[\\r\\n]+/g, " ") + "\\n");',
  "  process.exit(1);",
  "}",
  "try { fs.rmSync(backup, { recursive: true, force: true }); } catch {}",
  "if (shimBakPath) { try { fs.rmSync(shimBakPath, { force: true }); } catch {} }",
  "try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}",
  "releaseLock();",
  'process.stdout.write("\\n@@OG" + "-INSTALL-OK" + (shimPreserved ? " SHIM-PRESERVED" : "") + "\\n");',
  "process.exit(0);"
].join("\n");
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
  const files = {};
  const fileNames = [];
  for (const rel of BUNDLED_CLI_REQUIRED_FILES) {
    const abs = join9(pluginRoot, ...rel.split("/"));
    if (!existsSync12(abs)) {
      return { ok: false, error: `\u672A\u627E\u5230\u63D2\u4EF6\u5185\u7F6E\u7684 CLI \u6587\u4EF6\uFF1A${rel}` };
    }
    files[rel] = readFileSync7(abs, "utf8");
    fileNames.push(rel);
  }
  for (const rel of BUNDLED_CLI_OPTIONAL_FILES) {
    const abs = join9(pluginRoot, ...rel.split("/"));
    if (existsSync12(abs)) {
      files[rel] = readFileSync7(abs, "utf8");
      fileNames.push(rel);
    }
  }
  const gz = gzipSync(
    Buffer.from(JSON.stringify({ installer: REMOTE_BUNDLED_INSTALLER_JS, files }), "utf8"),
    { level: 9 }
  );
  const sha256 = createHash4("sha256").update(gz).digest("hex");
  return {
    ok: true,
    payload: {
      version: PLUGIN_VERSION,
      sha256,
      base64: gz.toString("base64"),
      fileNames
    }
  };
}
function buildCliInstallCommand(isWindows, expectedSha256) {
  const sha = expectedSha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(sha)) {
    throw new Error(`Invalid payload SHA-256 digest: ${expectedSha256}`);
  }
  if (isWindows) {
    const winBoot = REMOTE_BOOTSTRAP_LINES.join(" ");
    return `try { $ErrorActionPreference = "Stop"; $nodeCmd = Get-Command node -ErrorAction Stop; $nodeBin = $nodeCmd.Source; $nodeMaj = [int](& $nodeBin -p "process.versions.node.split('.')[0]"); if ($nodeMaj -lt 24) { throw "Node >= 24 required (found $nodeMaj)" }; $r = "$env:LOCALAPPDATA\\owlgate"; $boot = "$r\\.boot-$PID-$(Get-Random)"; New-Item -ItemType Directory -Force -Path $boot | Out-Null; try { $code = '${winBoot}'; Set-Content -LiteralPath "$boot\\boot.cjs" -Value $code -Encoding Ascii; & $nodeBin "$boot\\boot.cjs" "${sha}"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } } finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $boot } } catch { Write-Output ("@@OG" + "-INSTALL-ERR " + $_.Exception.Message) }`;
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
  if (!packed.ok) {
    return { ok: false, message: packed.error };
  }
  const { payload } = packed;
  const timeoutMs = opts.timeoutMs ?? 9e4;
  const deadline = Date.now() + timeoutMs;
  const startEpoch = syncTerminalEpoch;
  if (syncTransportDeactivated) {
    return { ok: false, message: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002` };
  }
  return enqueueEnvCommand(envName, async () => {
    const isDeactivated = () => syncTransportDeactivated || syncTerminalEpoch !== startEpoch;
    if (isDeactivated()) {
      return { ok: false, message: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002` };
    }
    const orcaBin = opts.orcaBin ?? resolveOrcaCliBin();
    const chunkSize = resolveInstallChunkSize(orcaBin, opts.chunkSize);
    const wt = await resolvePairedEnvWorktreeAsync(orcaBin, envName);
    if (isDeactivated()) {
      return { ok: false, message: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002` };
    }
    if (!wt) return { ok: false, message: `\u4E3B\u673A ${envName} \u4E0A\u672A\u627E\u5230\u53EF\u7528\u5DE5\u4F5C\u533A\u3002` };
    let handle = "";
    try {
      const createBudget = deadline - Date.now();
      if (createBudget <= 0) {
        return { ok: false, message: `${envName} \u5B89\u88C5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u3002` };
      }
      const createAndRegisterP = (async () => {
        const created = await runOrcaJsonAsync(
          orcaBin,
          [
            "terminal",
            "create",
            "--environment",
            envName,
            "--worktree",
            wt.selector,
            "--title",
            "[owlgate \xB7 install]",
            "--keep-open",
            ...wt.isWindows ? ["--shell", "powershell.exe"] : [],
            "--command",
            buildCliInstallCommand(wt.isWindows, payload.sha256)
          ],
          Math.min(12e3, createBudget)
        );
        const h = created?.result?.terminal?.handle ?? "";
        if (h) inFlightSyncTerminals.set(h, { envName, handle: h, orcaBin, runJson: runOrcaJsonAsync });
        return h;
      })();
      const trackP = createAndRegisterP.then(() => void 0, () => void 0);
      inFlightCreatePromises.add(trackP);
      try {
        handle = await createAndRegisterP;
      } finally {
        inFlightCreatePromises.delete(trackP);
      }
    } catch (err) {
      envWorktreeCache.delete(envName);
      return {
        ok: false,
        message: `\u65E0\u6CD5\u5728 ${envName} \u6253\u5F00\u7EC8\u7AEF: ${extractExecErrorDetail(err)}`
      };
    }
    if (!handle) {
      envWorktreeCache.delete(envName);
      return { ok: false, message: `\u4E3B\u673A ${envName} \u672A\u8FD4\u56DE\u7EC8\u7AEF\u53E5\u67C4\u3002` };
    }
    const accumulated = [];
    let cursor = null;
    let rewound = false;
    const MAX_LINES = 2e4;
    const pollUntil = async (isDone, pollDeadline) => {
      let pollAttempt = 0;
      while (true) {
        if (isDeactivated()) throw new Error(`\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002`);
        const readArgs = [
          "terminal",
          "read",
          "--environment",
          envName,
          "--terminal",
          handle,
          ...cursor !== null ? ["--cursor", String(cursor)] : [],
          "--limit",
          "2000"
        ];
        const readRes = await runOrcaJsonAsync(orcaBin, readArgs, 8e3);
        if (isDeactivated()) throw new Error(`\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002`);
        const term = readRes?.result?.terminal;
        const tail = term?.tail ?? [];
        const hasCursors = typeof term?.nextCursor === "number";
        if (cursor === null && !rewound && term?.limited && typeof term.oldestCursor === "number" && Date.now() < pollDeadline) {
          rewound = true;
          accumulated.length = 0;
          cursor = term.oldestCursor;
          continue;
        }
        const prevCursor = cursor;
        if (!hasCursors) accumulated.length = 0;
        for (const line of tail) {
          if (accumulated.length < MAX_LINES) accumulated.push(line);
        }
        if (hasCursors) cursor = term.nextCursor;
        if (isDone(accumulated)) return true;
        if (Date.now() >= pollDeadline) return false;
        if (hasCursors && term?.limited && typeof term.latestCursor === "number" && cursor !== term.latestCursor && cursor !== prevCursor) {
          continue;
        }
        await sleep(pollAttempt === 0 ? 100 : pollAttempt === 1 ? 200 : 350);
        pollAttempt += 1;
      }
    };
    try {
      if (isDeactivated()) {
        return { ok: false, message: `\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002` };
      }
      const ready = await pollUntil(
        (lines) => lines.some((raw) => {
          const t = cleanTerminalLine(raw).trim();
          return t === INSTALL_READY_MARKER || INSTALL_ERR_RE.test(t);
        }),
        Math.min(deadline, Date.now() + 2e4)
      );
      const earlyErr = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      if (earlyErr) {
        return { ok: false, message: `${envName} \u5B89\u88C5\u5931\u8D25\uFF1A${earlyErr.trim()}` };
      }
      if (!ready) {
        return { ok: false, message: `${envName} \u5B89\u88C5\u5668\u542F\u52A8\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A Node >= 24\u3002` };
      }
      const framedPayload = `${PAYLOAD_BEGIN_MARKER}${payload.base64}${PAYLOAD_END_MARKER}`;
      const totalChunks = Math.ceil(framedPayload.length / chunkSize);
      const sendChunk = async (text, chunkIndex) => {
        if (isDeactivated()) {
          throw new Error(`\u63D2\u4EF6\u5DF2\u5378\u8F7D\uFF0C\u53D6\u6D88\u5728 ${envName} \u5B89\u88C5 CLI\u3002`);
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          throw new Error(`${envName} \u5B89\u88C5\u5305\u4F20\u8F93\u8D85\u65F6\uFF08\u7B2C ${chunkIndex}/${totalChunks} \u6BB5\uFF09\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u3002`);
        }
        let sent;
        try {
          sent = await runOrcaJsonAsync(
            orcaBin,
            ["terminal", "send", "--environment", envName, "--terminal", handle, "--text", text],
            Math.min(25e3, remainingMs)
          );
        } catch (err) {
          if (isExecTimeoutError(err) || Date.now() >= deadline) {
            throw new Error(`${envName} \u5B89\u88C5\u5305\u4F20\u8F93\u8D85\u65F6\uFF08\u7B2C ${chunkIndex}/${totalChunks} \u6BB5\uFF09\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u3002`);
          }
          throw new Error(
            `\u5411 ${envName} \u4F20\u8F93\u5B89\u88C5\u5305\u5931\u8D25\uFF08\u7B2C ${chunkIndex}/${totalChunks} \u6BB5\uFF09\uFF1A${extractExecErrorDetail(err)}`
          );
        }
        if (sent?.["ok"] === false) {
          throw new Error(
            `\u5411 ${envName} \u4F20\u8F93\u5B89\u88C5\u5305\u5931\u8D25\uFF08\u7B2C ${chunkIndex}/${totalChunks} \u6BB5\uFF09\uFF1A${extractExecErrorDetail(sent["error"] ?? "terminal send failed")}`
          );
        }
        if (Date.now() >= deadline) {
          throw new Error(`${envName} \u5B89\u88C5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u3002`);
        }
      };
      for (let i = 0, chunkIdx = 1; i < framedPayload.length; i += chunkSize, chunkIdx += 1) {
        await sendChunk(framedPayload.slice(i, i + chunkSize), chunkIdx);
      }
      await pollUntil(
        (lines) => lines.some((raw) => {
          const t = cleanTerminalLine(raw).trim();
          return INSTALL_OK_RE.test(t) || INSTALL_ERR_RE.test(t);
        }),
        deadline
      );
      const okLine = accumulated.map((l) => cleanTerminalLine(l).trim()).find((l) => INSTALL_OK_RE.test(l));
      if (okLine) {
        closeSyncTerminalForEnv(envName);
        const preserved = okLine.includes("SHIM-PRESERVED");
        return {
          ok: true,
          message: preserved ? `${envName} CLI \u5DF2\u540C\u6B65\u4E3A\u63D2\u4EF6\u5185\u7F6E\u7248\u672C v${payload.version}\uFF08\u5DF2\u4FDD\u7559\u73B0\u6709\u7684\u975E\u63D2\u4EF6\u7BA1\u7406 shim\uFF09` : `${envName} CLI \u5DF2\u540C\u6B65\u4E3A\u63D2\u4EF6\u5185\u7F6E\u7248\u672C v${payload.version}`
        };
      }
      const errLine = accumulated.map(cleanTerminalLine).find((l) => INSTALL_ERR_RE.test(l.trim()));
      return {
        ok: false,
        message: errLine ? `${envName} \u5B89\u88C5\u5931\u8D25\uFF1A${errLine.trim()}` : `${envName} \u5B89\u88C5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u914D\u5BF9\u4E3B\u673A\u8FDE\u901A\u6027\u4E0E Node >= 24\u3002`
      };
    } catch (err) {
      return { ok: false, message: extractExecErrorDetail(err) };
    } finally {
      if (inFlightSyncTerminals.delete(handle)) {
        const closeP = runOrcaJsonAsync(
          orcaBin,
          ["terminal", "close", "--environment", envName, "--terminal", handle],
          6e3
        ).then(() => void 0, () => void 0);
        inFlightClosePromises.add(closeP);
        try {
          await closeP;
        } finally {
          inFlightClosePromises.delete(closeP);
        }
      }
    }
  });
}

// src/apps/plugin/policy-scope-store.ts
import { realpathSync as realpathSync9 } from "node:fs";
import { tmpdir } from "node:os";
import { join as join13 } from "node:path";

// src/adapters/fs/policy-writer.ts
var import_yaml3 = __toESM(require_dist(), 1);
import { execFileSync as execFileSync2 } from "node:child_process";
import { createHash as createHash5, randomBytes as randomBytes3 } from "node:crypto";
import {
  chmodSync as chmodSync4,
  closeSync,
  copyFileSync,
  existsSync as existsSync13,
  mkdirSync as mkdirSync5,
  openSync,
  readFileSync as readFileSync8,
  realpathSync as realpathSync7,
  renameSync as renameSync2,
  rmSync,
  statSync as statSync5,
  writeFileSync as writeFileSync4,
  writeSync
} from "node:fs";
import { basename as basename3, dirname as dirname7, join as join10, resolve as resolve6 } from "node:path";
function isPlainObject2(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}
function canonicalizePolicyFilePath(filePath, platform = process.platform) {
  let cur = resolve6(filePath);
  const tail = [];
  while (!existsSync13(cur)) {
    const parent = dirname7(cur);
    if (parent === cur) break;
    tail.unshift(basename3(cur));
    cur = parent;
  }
  try {
    if (existsSync13(cur)) cur = realpathSync7.native(cur);
  } catch {
  }
  const full = tail.length > 0 ? join10(cur, ...tail) : cur;
  const isWin = platform === "win32" || /^[A-Za-z]:[\\/]/.test(full) || full.startsWith("\\\\");
  return isWin ? full.replace(/\//g, "\\").toLowerCase() : full;
}
function checkExpectedTargetPath(actualPath, expectPath, platform) {
  if (!expectPath?.trim()) return null;
  if (canonicalizePolicyFilePath(actualPath, platform) !== canonicalizePolicyFilePath(expectPath, platform)) {
    return `Policy target changed (expected ${expectPath}, actual ${actualPath}).`;
  }
  return null;
}
function checkExpectedHashValue(filePath, actual, expectHash) {
  if (expectHash === void 0) return null;
  if (actual === null) {
    return expectHash === "absent" ? null : `Expected hash ${expectHash} for ${filePath}, but file does not exist (use --expect-hash absent).`;
  }
  return actual === expectHash ? null : `Policy file ${filePath} changed concurrently (expected ${expectHash}, actual ${actual}).`;
}
var HELD_POLICY_LOCKS = /* @__PURE__ */ new Set();
var LOCK_STALE_MS = 3e4;
var LOCK_MAX_ATTEMPTS = 25;
var LOCK_RETRY_WAIT_MS = 20;
var SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
function sleepSyncMs(ms) {
  try {
    Atomics.wait(SLEEP_BUF, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
    }
  }
}
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}
function readLockOwner(lockPath) {
  try {
    const parsed = JSON.parse(readFileSync8(lockPath, "utf8"));
    return {
      ...typeof parsed.pid === "number" ? { pid: parsed.pid } : {},
      ...typeof parsed.token === "string" ? { token: parsed.token } : {}
    };
  } catch {
    return null;
  }
}
function withPolicyFileLocks(targetPaths, repoRootForExclude, fn) {
  const uniqueSorted = [...new Set(targetPaths.map((p) => resolve6(p)))].sort();
  const acquired = [];
  const releaseAll = () => {
    for (let i = acquired.length - 1; i >= 0; i--) {
      const { lockPath, fd, token } = acquired[i];
      try {
        closeSync(fd);
      } catch {
      }
      try {
        const current = readLockOwner(lockPath);
        if (current?.token === token) {
          rmSync(lockPath, { force: true });
        }
      } catch {
      }
      HELD_POLICY_LOCKS.delete(lockPath);
    }
  };
  try {
    for (const target of uniqueSorted) {
      const lockPath = `${target}.lock`;
      if (HELD_POLICY_LOCKS.has(lockPath)) {
        releaseAll();
        return {
          ok: false,
          code: "POLICY_CONFLICT",
          error: `Policy file ${target} is currently locked by another concurrent write.`
        };
      }
      try {
        mkdirSync5(dirname7(lockPath), { recursive: true });
      } catch (err) {
        releaseAll();
        return {
          ok: false,
          code: "IO_ERROR",
          error: `Failed to create policy directory for ${target}: ${err instanceof Error ? err.message : String(err)}`
        };
      }
      if (repoRootForExclude && target === resolve6(join10(repoRootForExclude, POLICY_REL_PATH))) {
        ensureRepoBackupExcluded(repoRootForExclude);
      }
      const token = randomBytes3(8).toString("hex");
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
          const code = err?.code;
          if (code !== "EEXIST") {
            releaseAll();
            return {
              ok: false,
              code: "IO_ERROR",
              error: `Failed to acquire lock ${lockPath}: ${err instanceof Error ? err.message : String(err)}`
            };
          }
          try {
            const st = statSync5(lockPath);
            if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
              const owner = readLockOwner(lockPath);
              const ownerDead = owner?.pid !== void 0 ? !isPidAlive(owner.pid) : true;
              if (ownerDead) {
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
      if (fd === null) {
        releaseAll();
        return {
          ok: false,
          code: "POLICY_CONFLICT",
          error: `Policy file ${target} is locked by another concurrent write.`
        };
      }
      HELD_POLICY_LOCKS.add(lockPath);
      acquired.push({ lockPath, fd, token });
    }
    return { ok: true, value: fn() };
  } finally {
    releaseAll();
  }
}
function ensureRepoBackupExcluded(repoRoot) {
  const patterns = [".owlgate/policy.yaml.bak", ".owlgate/policy.yaml.lock"];
  try {
    const rel = execFileSync2("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: repoRoot, encoding: "utf8" }).trim();
    const excludePath = resolve6(repoRoot, rel);
    mkdirSync5(dirname7(excludePath), { recursive: true });
    const existing = existsSync13(excludePath) ? readFileSync8(excludePath, "utf8") : "";
    const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
    const missing = patterns.filter((p) => !lines.has(p));
    if (missing.length > 0) {
      const prefix = existing.length > 0 && !existing.endsWith("\n") ? `${existing}
` : existing;
      writeFileSync4(excludePath, `${prefix}${missing.join("\n")}
`, "utf8");
    }
  } catch {
  }
}
function writePolicyFileAtomic(filePath, content, repoRootForExclude) {
  mkdirSync5(dirname7(filePath), { recursive: true });
  let existingMode = null;
  if (existsSync13(filePath)) {
    if (process.platform !== "win32") {
      try {
        existingMode = statSync5(filePath).mode & 511;
      } catch {
        existingMode = null;
      }
    }
    copyFileSync(filePath, `${filePath}.bak`);
    if (existingMode !== null) {
      try {
        chmodSync4(`${filePath}.bak`, existingMode);
      } catch {
      }
    }
    if (repoRootForExclude) ensureRepoBackupExcluded(repoRootForExclude);
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes3(4).toString("hex")}.tmp`;
  writeFileSync4(tmpPath, content, existingMode !== null ? { encoding: "utf8", mode: existingMode } : "utf8");
  if (existingMode !== null) {
    try {
      chmodSync4(tmpPath, existingMode);
    } catch {
    }
  }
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
  if (isPlainObject2(next["review"]) && next["review"]["reviewer_family"] !== void 0) {
    const cf = isPlainObject2(next["cross_family"]) ? { ...next["cross_family"] } : {};
    if (cf["reviewer"] === void 0) cf["reviewer"] = next["review"]["reviewer_family"];
    next["cross_family"] = cf;
    delete next["review"]["reviewer_family"];
  }
  for (const k of ["cross_family", "roles", "review"]) {
    if (isPlainObject2(next[k]) && Object.keys(next[k]).length === 0) delete next[k];
  }
  if (next["version"] === void 0) next["version"] = 1;
  return next;
}
function resolveTargetPath(repoRoot, scope, env, platform) {
  if (scope === "global") {
    const p = resolveGlobalPolicyPath(env, platform);
    if (!p) {
      return {
        ok: false,
        code: "POLICY_CONFIG_ERROR",
        error: "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set)."
      };
    }
    return { ok: true, path: p };
  }
  if (!repoRoot) {
    return { ok: false, code: "POLICY_CONFIG_ERROR", error: "repoRoot is required for repo policy scope." };
  }
  const effectiveRepoRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
  return { ok: true, path: join10(effectiveRepoRoot, POLICY_REL_PATH), effectiveRepoRoot };
}
function reloadEffectiveForScope(input, targetPath, repoRawOverride) {
  const root = input.repoRoot ?? dirname7(targetPath);
  return loadPolicy(root, {
    ...input.env ? { env: input.env } : {},
    ...input.platform ? { platform: input.platform } : {},
    ...input.scope === "global" ? { repoPolicyOverride: null } : repoRawOverride !== void 0 ? { repoPolicyOverride: { raw: repoRawOverride, path: targetPath } } : {}
  });
}
function loadLayerForEdit(input) {
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const targetPath = resolved.path;
  const targetConflict = checkExpectedTargetPath(targetPath, input.expectPath, input.platform);
  if (targetConflict) return { ok: false, code: "POLICY_CONFLICT", error: targetConflict };
  if (!existsSync13(targetPath)) {
    const conflict2 = checkExpectedHashValue(targetPath, null, input.expectHash);
    if (conflict2) return { ok: false, code: "POLICY_CONFLICT", error: conflict2 };
    return { ok: true, targetPath, hash: null, data: {} };
  }
  const parsed = parsePolicyOverlayFile(targetPath, input.scope);
  if (!parsed.ok) {
    if (input.expectHash !== void 0) {
      const actualHash = createHash5("sha256").update(readFileSync8(targetPath)).digest("hex");
      const conflict2 = checkExpectedHashValue(targetPath, actualHash, input.expectHash);
      if (conflict2) return { ok: false, code: "POLICY_CONFLICT", error: conflict2 };
    }
    return { ok: false, code: "POLICY_CONFIG_ERROR", error: parsed.err.error };
  }
  const conflict = checkExpectedHashValue(targetPath, parsed.sha256, input.expectHash);
  if (conflict) return { ok: false, code: "POLICY_CONFLICT", error: conflict };
  return { ok: true, targetPath, hash: parsed.sha256, data: structuredClone(parsed.overlay) };
}
function prepareValidatedLayer(input, targetPath, nextObj) {
  const checked = validateOwlGatePolicyOverlay2(normalizeWrittenLayer(nextObj));
  if (!checked.ok) {
    return { ok: false, code: "INVALID_POLICY_VALUE", error: `Invalid policy overlay for ${targetPath}: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}` };
  }
  if (input.scope === "global" && checked.value.rules !== void 0) {
    if (!hasL2HumanGuardRule({ version: 1, roles: { oracle: [], reviewer: [] }, rules: checked.value.rules })) {
      return { ok: false, code: "GATE_RELAXATION_FORBIDDEN", error: `Global policy ${targetPath} cannot remove { when: { risk: L2 }, then: { action: human } } (INV-18).` };
    }
  }
  const yaml = (0, import_yaml3.stringify)(checked.value);
  const hash = createHash5("sha256").update(yaml, "utf8").digest("hex");
  return { ok: true, overlay: checked.value, yaml, hash };
}
function validateAndCommitLayer(input, targetPath, nextObj, effectiveRepoRoot) {
  const prepared = prepareValidatedLayer(input, targetPath, nextObj);
  if (!prepared.ok) return prepared;
  if (input.scope === "repo") {
    const preCheck = reloadEffectiveForScope(input, targetPath, prepared.yaml);
    if (!preCheck.ok) return { ok: false, code: "POLICY_CONFIG_ERROR", error: preCheck.error };
  }
  try {
    const repoRootForExclude = input.scope === "repo" ? effectiveRepoRoot ?? input.repoRoot ?? void 0 : void 0;
    writePolicyFileAtomic(targetPath, prepared.yaml, repoRootForExclude);
  } catch (err) {
    return { ok: false, code: "IO_ERROR", error: `Failed to write ${targetPath}: ${err instanceof Error ? err.message : String(err)}` };
  }
  const reloaded = reloadEffectiveForScope(input, targetPath);
  if (!reloaded.ok) return { ok: false, code: "POLICY_CONFIG_ERROR", error: reloaded.error };
  return { ok: true, path: targetPath, hash: prepared.hash, layer: prepared.overlay, policy: reloaded.policy, warnings: reloaded.warnings };
}
var FORBIDDEN_SEGMENTS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
function getNested(obj, dottedKey) {
  let cur = obj;
  for (const seg of dottedKey.split(".").filter(Boolean)) {
    if (FORBIDDEN_SEGMENTS.has(seg) || !isPlainObject2(cur) || !Object.hasOwn(cur, seg)) return void 0;
    cur = cur[seg];
  }
  return cur;
}
function setNested(obj, dottedKey, value) {
  const parts = dottedKey.split(".").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => FORBIDDEN_SEGMENTS.has(p))) return false;
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    if (!Object.hasOwn(cur, seg) || !isPlainObject2(cur[seg])) cur[seg] = {};
    cur = cur[seg];
  }
  cur[parts[parts.length - 1]] = structuredClone(value);
  return true;
}
function deleteNested(obj, dottedKey) {
  const parts = dottedKey.split(".").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => FORBIDDEN_SEGMENTS.has(p))) return false;
  const stack = [];
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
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
function applyPolicyPatch(input) {
  const patchChecked = validateOwlGatePolicyOverlay2(input.patch);
  if (!patchChecked.ok) {
    return { ok: false, code: "INVALID_POLICY_VALUE", error: `Invalid policy patch: ${patchChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}` };
  }
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const locked = withPolicyFileLocks(
    [resolved.path],
    input.scope === "repo" ? resolved.effectiveRepoRoot : void 0,
    () => {
      const loaded = loadLayerForEdit(input);
      if (!loaded.ok) return loaded;
      const next = structuredClone(loaded.data);
      const { patch } = input;
      if (typeof patch["enforce"] === "boolean") next["enforce"] = patch["enforce"];
      const patchCf = isPlainObject2(patch["cross_family"]) ? patch["cross_family"] : void 0;
      if (patchCf) {
        const cf = isPlainObject2(next["cross_family"]) ? { ...next["cross_family"] } : {};
        if (patchCf["reviewer"] !== void 0) cf["reviewer"] = patchCf["reviewer"];
        if (patchCf["oracle"] !== void 0) cf["oracle"] = patchCf["oracle"];
        next["cross_family"] = cf;
      }
      if (isPlainObject2(patch["roles"])) {
        const roles = isPlainObject2(next["roles"]) ? { ...next["roles"] } : {};
        if (Array.isArray(patch["roles"]["oracle"])) roles["oracle"] = structuredClone(patch["roles"]["oracle"]);
        if (Array.isArray(patch["roles"]["reviewer"])) roles["reviewer"] = structuredClone(patch["roles"]["reviewer"]);
        next["roles"] = roles;
      }
      if (isPlainObject2(patch["review"])) {
        const rev = isPlainObject2(next["review"]) ? { ...next["review"] } : {};
        for (const [k, v] of Object.entries(patch["review"])) if (v !== void 0) rev[k] = v;
        if (patch["review"]["reviewer_family"] !== void 0 && patchCf?.["reviewer"] === void 0) {
          const cf = isPlainObject2(next["cross_family"]) ? { ...next["cross_family"] } : {};
          cf["reviewer"] = patch["review"]["reviewer_family"];
          next["cross_family"] = cf;
          delete rev["reviewer_family"];
        }
        next["review"] = rev;
      }
      if (isPlainObject2(patch["oracle"])) {
        const ora = isPlainObject2(next["oracle"]) ? { ...next["oracle"] } : {};
        for (const [k, v] of Object.entries(patch["oracle"])) if (v !== void 0) ora[k] = v;
        next["oracle"] = ora;
      }
      if (Array.isArray(patch["rules"])) next["rules"] = structuredClone(patch["rules"]);
      return validateAndCommitLayer(input, loaded.targetPath, next, resolved.effectiveRepoRoot);
    }
  );
  return locked.ok ? locked.value : locked;
}
function unsetPolicyKeys(input) {
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const locked = withPolicyFileLocks(
    [resolved.path],
    input.scope === "repo" ? resolved.effectiveRepoRoot : void 0,
    () => {
      const loaded = loadLayerForEdit(input);
      if (!loaded.ok) return loaded;
      const next = structuredClone(loaded.data);
      let deleted = false;
      if (loaded.hash !== null) {
        for (const key of input.keys) {
          if (deleteNested(next, key)) deleted = true;
          if ((key === "cross_family.reviewer" || key === "review.reviewer_family") && (deleteNested(next, "cross_family.reviewer") || deleteNested(next, "review.reviewer_family"))) {
            deleted = true;
          }
        }
      }
      if (loaded.hash === null || !deleted) {
        const reloaded = reloadEffectiveForScope(input, loaded.targetPath);
        if (!reloaded.ok) return { ok: false, code: "POLICY_CONFIG_ERROR", error: reloaded.error };
        return {
          ok: true,
          path: loaded.targetPath,
          hash: loaded.hash ?? "",
          layer: loaded.data,
          policy: reloaded.policy,
          warnings: reloaded.warnings
        };
      }
      return validateAndCommitLayer(input, loaded.targetPath, next, resolved.effectiveRepoRoot);
    }
  );
  return locked.ok ? locked.value : locked;
}
var PROMOTABLE_CONTAINER_CHILDREN = {
  review: [...REVIEW_SCALAR_KEYS, "reviewer_family"],
  oracle: [...ORACLE_SCALAR_KEYS],
  cross_family: ["reviewer", "oracle"],
  roles: ["oracle", "reviewer"]
};
function promotePolicyKeys(input) {
  const repoIn = { repoRoot: input.repoRoot, scope: "repo", ...input.expectRepoHash !== void 0 ? { expectHash: input.expectRepoHash } : {}, ...input.expectRepoPath !== void 0 ? { expectPath: input.expectRepoPath } : {}, ...input.env ? { env: input.env } : {}, ...input.platform ? { platform: input.platform } : {} };
  const globalIn = { repoRoot: input.repoRoot, scope: "global", ...input.expectGlobalHash !== void 0 ? { expectHash: input.expectGlobalHash } : {}, ...input.env ? { env: input.env } : {}, ...input.platform ? { platform: input.platform } : {} };
  const repoTarget = resolveTargetPath(repoIn.repoRoot, "repo", input.env, input.platform);
  if (!repoTarget.ok) return repoTarget;
  const globalTarget = resolveTargetPath(globalIn.repoRoot, "global", input.env, input.platform);
  if (!globalTarget.ok) return globalTarget;
  const locked = withPolicyFileLocks(
    [repoTarget.path, globalTarget.path],
    repoTarget.effectiveRepoRoot,
    () => {
      const repoLoaded = loadLayerForEdit(repoIn);
      if (!repoLoaded.ok) return repoLoaded;
      const globalLoaded = loadLayerForEdit(globalIn);
      if (!globalLoaded.ok) return globalLoaded;
      const nextGlobal = structuredClone(globalLoaded.data);
      const nextRepo = structuredClone(repoLoaded.data);
      const promoted = [];
      const promoteSingleKey = (key, allowAliasLookup = true) => {
        if (Object.hasOwn(PROMOTABLE_CONTAINER_CHILDREN, key)) {
          const container = getNested(repoLoaded.data, key);
          if (!isPlainObject2(container)) return null;
          const hasCanonicalReviewer = getNested(repoLoaded.data, "cross_family.reviewer") !== void 0;
          const children = PROMOTABLE_CONTAINER_CHILDREN[key];
          for (const child of children) {
            if (!Object.hasOwn(container, child)) continue;
            if (key === "review" && child === "reviewer_family" && hasCanonicalReviewer) continue;
            const childErr = promoteSingleKey(`${key}.${child}`, false);
            if (childErr) return childErr;
          }
          return null;
        }
        const isReviewerFamily = key === "cross_family.reviewer" || key === "review.reviewer_family";
        const val = isReviewerFamily && allowAliasLookup ? getNested(repoLoaded.data, "cross_family.reviewer") ?? getNested(repoLoaded.data, "review.reviewer_family") : getNested(repoLoaded.data, key);
        if (val === void 0) return null;
        if (isPlainObject2(val)) {
          return {
            ok: false,
            code: "INVALID_POLICY_VALUE",
            error: `Cannot promote container key "${key}" directly; specify concrete leaf keys.`
          };
        }
        const canonical = isReviewerFamily ? "cross_family.reviewer" : key;
        if (!promoted.includes(canonical)) {
          if (!setNested(nextGlobal, canonical, val)) {
            return { ok: false, code: "INVALID_POLICY_VALUE", error: `Invalid policy key "${key}".` };
          }
          promoted.push(canonical);
        }
        deleteNested(nextRepo, key);
        if (isReviewerFamily) {
          deleteNested(nextRepo, "cross_family.reviewer");
          deleteNested(nextRepo, "review.reviewer_family");
        }
        return null;
      };
      for (const key of input.keys) {
        const err = promoteSingleKey(key);
        if (err) return err;
      }
      if (promoted.length === 0) {
        return { ok: false, code: "KEY_NOT_FOUND", error: `None of the requested keys exist in ${repoLoaded.targetPath}: ${input.keys.join(", ")}` };
      }
      const globalPrep = prepareValidatedLayer(globalIn, globalLoaded.targetPath, nextGlobal);
      if (!globalPrep.ok) return globalPrep;
      const repoPrep = prepareValidatedLayer(repoIn, repoLoaded.targetPath, nextRepo);
      if (!repoPrep.ok) return repoPrep;
      const globalWrite = validateAndCommitLayer(globalIn, globalLoaded.targetPath, nextGlobal);
      if (!globalWrite.ok) return globalWrite;
      const repoWrite = validateAndCommitLayer(repoIn, repoLoaded.targetPath, nextRepo, repoTarget.effectiveRepoRoot);
      if (!repoWrite.ok) return repoWrite;
      return {
        ok: true,
        promotedKeys: promoted,
        globalPath: globalWrite.path,
        repoPath: repoWrite.path,
        globalHash: globalWrite.hash,
        repoHash: repoWrite.hash,
        policy: repoWrite.policy,
        warnings: [
          ...repoWrite.warnings,
          `\u5DF2\u5C06 ${promoted.join(", ")} \u63D0\u5347\u81F3\u5168\u5C40\u7B56\u7565 ${globalWrite.path}\uFF1A\u672C\u4ED3\u5E93\u5408\u5E76\u7ED3\u679C\u4E0D\u53D8\uFF0C\u4F46\u540C\u4E3B\u673A\u5176\u4ED6\u4ED3\u5E93\u7684\u9ED8\u8BA4\u7B56\u7565\u5C06\u968F\u4E4B\u66F4\u65B0\u3002`
        ]
      };
    }
  );
  return locked.ok ? locked.value : locked;
}

// src/apps/plugin/v1-panel-service.ts
var import_yaml4 = __toESM(require_dist(), 1);
import { execFile as execFile3 } from "node:child_process";
import { existsSync as existsSync15, readFileSync as readFileSync10, realpathSync as realpathSync8 } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename as basename4, join as join12 } from "node:path";

// src/adapters/fs/session-tokens.ts
import { closeSync as closeSync2, existsSync as existsSync14, openSync as openSync2, readdirSync as readdirSync2, readFileSync as readFileSync9, readSync, statSync as statSync6 } from "node:fs";
import { homedir as homedir6 } from "node:os";
import { join as join11 } from "node:path";
var MATCH_WINDOW_MS = 12e4;
var CLAUDE_HEAD_BYTES = 16384;
var CODEX_HEAD_BYTES = 16384;
var CODEX_TAIL_BYTES = 131072;
function computeRoundsDurationMs(rounds, opts = {}) {
  if (rounds.length === 0) return null;
  let total = 0;
  let hasMeasured = false;
  const nowMs = opts.nowMs ?? Date.now();
  for (let i = 0; i < rounds.length; i += 1) {
    const r = rounds[i];
    const startMs = Date.parse(r.startedAt);
    if (!Number.isFinite(startMs)) continue;
    if (r.endedAt) {
      const endMs = Date.parse(r.endedAt);
      if (Number.isFinite(endMs) && endMs > startMs) {
        total += endMs - startMs;
        hasMeasured = true;
      }
    } else if (opts.running && i === rounds.length - 1 && nowMs > startMs) {
      total += nowMs - startMs;
      hasMeasured = true;
    }
  }
  return hasMeasured ? total : null;
}
function readHeadUtf8(filePath, maxBytes) {
  const fd = openSync2(filePath, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const n = readSync(fd, buf, 0, maxBytes, 0);
    return buf.toString("utf8", 0, n);
  } finally {
    closeSync2(fd);
  }
}
function readTailUtf8(filePath, size, maxBytes) {
  const len = Math.min(size, maxBytes);
  if (len <= 0) return "";
  const fd = openSync2(filePath, "r");
  try {
    const buf = Buffer.alloc(len);
    const n = readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8", 0, n);
  } finally {
    closeSync2(fd);
  }
}
function encodeClaudeProjectDir(worktreePath) {
  return worktreePath.replace(/[^a-zA-Z0-9-]/g, "-");
}
function parseClaudeUsageTokens(filePath) {
  try {
    const content = readFileSync9(filePath, "utf8");
    const byMsgId = /* @__PURE__ */ new Map();
    let anonymousSum = 0;
    for (const line of content.split("\n")) {
      if (!line.includes('"usage"')) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const u = parsed.message?.usage;
      if (!u) continue;
      const tot = (typeof u.input_tokens === "number" ? u.input_tokens : 0) + (typeof u.output_tokens === "number" ? u.output_tokens : 0) + (typeof u.cache_creation_input_tokens === "number" ? u.cache_creation_input_tokens : 0) + (typeof u.cache_read_input_tokens === "number" ? u.cache_read_input_tokens : 0);
      if (tot <= 0) continue;
      const msgId = typeof parsed.message?.id === "string" && parsed.message.id ? parsed.message.id : null;
      if (msgId) {
        const prev = byMsgId.get(msgId) ?? 0;
        if (tot > prev) byMsgId.set(msgId, tot);
      } else {
        anonymousSum += tot;
      }
    }
    let total = anonymousSum;
    for (const v of byMsgId.values()) total += v;
    return total > 0 ? total : null;
  } catch {
    return null;
  }
}
function parseCodexUsageTokens(filePath, size) {
  try {
    const tail = readTailUtf8(filePath, size, CODEX_TAIL_BYTES);
    const lines = tail.split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (!line.includes("total_token_usage")) continue;
      try {
        const o = JSON.parse(line);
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
  constructor(homeDir = homedir6()) {
    this.homeDir = homeDir;
  }
  listClaudeFiles(worktreePath) {
    const encoded = encodeClaudeProjectDir(worktreePath);
    const cached = this.claudeDirCache.get(encoded);
    if (cached) return cached;
    const dir = join11(this.homeDir, ".claude", "projects", encoded);
    const out = [];
    if (existsSync14(dir)) {
      try {
        for (const name of readdirSync2(dir)) {
          if (!name.endsWith(".jsonl")) continue;
          const fp = join11(dir, name);
          try {
            const st = statSync6(fp);
            const head = readHeadUtf8(fp, CLAUDE_HEAD_BYTES);
            const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
            const ts = m ? Date.parse(m[1]) : st.birthtimeMs;
            if (Number.isFinite(ts)) {
              out.push({ path: fp, startMs: ts, mtimeMs: st.mtimeMs });
            }
          } catch {
          }
        }
      } catch {
      }
    }
    this.claudeDirCache.set(encoded, out);
    return out;
  }
  listCodexFilesForDate(dateObj) {
    const key = `${dateObj.getFullYear()}/${String(dateObj.getMonth() + 1).padStart(2, "0")}/${String(dateObj.getDate()).padStart(2, "0")}`;
    const cached = this.codexDateCache.get(key);
    if (cached) return cached;
    const dir = join11(this.homeDir, ".codex", "sessions", key);
    const out = [];
    if (existsSync14(dir)) {
      try {
        for (const name of readdirSync2(dir)) {
          if (!name.endsWith(".jsonl")) continue;
          const fp = join11(dir, name);
          try {
            const st = statSync6(fp);
            const head = readHeadUtf8(fp, CODEX_HEAD_BYTES);
            const tsM = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
            const cwdM = /"cwd"\s*:\s*"([^"]+)"/.exec(head);
            if (!tsM || !cwdM) continue;
            const ts = Date.parse(tsM[1]);
            if (!Number.isFinite(ts)) continue;
            out.push({
              path: fp,
              cwdNorm: normalizeWorktreePath(cwdM[1]),
              startMs: ts,
              mtimeMs: st.mtimeMs,
              size: st.size
            });
          } catch {
          }
        }
      } catch {
      }
    }
    this.codexDateCache.set(key, out);
    return out;
  }
  matchClaudeFile(worktreePath, startedMs, endedMs) {
    const files = this.listClaudeFiles(worktreePath);
    let best = null;
    let bestDelta = MATCH_WINDOW_MS;
    for (const f of files) {
      if (f.mtimeMs < startedMs - 6e4) continue;
      if (endedMs !== null && f.startMs > endedMs + 6e4) continue;
      const delta = Math.abs(f.startMs - startedMs);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = f;
      }
    }
    return best?.path ?? null;
  }
  matchCodexFile(worktreePath, startedMs) {
    const targetNorm = normalizeWorktreePath(worktreePath);
    const dates = [
      new Date(startedMs),
      new Date(startedMs - 864e5),
      new Date(startedMs + 864e5)
    ];
    let best = null;
    let bestDelta = MATCH_WINDOW_MS;
    for (const d of dates) {
      for (const f of this.listCodexFilesForDate(d)) {
        if (f.cwdNorm !== targetNorm) continue;
        const delta = Math.abs(f.startMs - startedMs);
        if (delta < bestDelta) {
          bestDelta = delta;
          best = f;
        }
      }
    }
    return best;
  }
  getFileTokens(agent, filePath, size = 0) {
    if (this.tokenCache.has(filePath)) return this.tokenCache.get(filePath) ?? null;
    const val = agent === "claude" ? parseClaudeUsageTokens(filePath) : parseCodexUsageTokens(filePath, size);
    this.tokenCache.set(filePath, val);
    return val;
  }
  resolveCaseTokens(worktreePath, rounds) {
    if (!worktreePath || rounds.length === 0) return null;
    const seenPaths = /* @__PURE__ */ new Set();
    let total = 0;
    let found = false;
    for (const r of rounds) {
      const ag = r.agent?.trim().toLowerCase();
      if (ag !== "claude" && ag !== "codex") continue;
      const startMs = Date.parse(r.startedAt);
      if (!Number.isFinite(startMs)) continue;
      const endMs = r.endedAt ? Date.parse(r.endedAt) : null;
      if (ag === "claude") {
        const fp = this.matchClaudeFile(worktreePath, startMs, endMs !== null && Number.isFinite(endMs) ? endMs : null);
        if (!fp || seenPaths.has(fp)) continue;
        seenPaths.add(fp);
        const tok = this.getFileTokens("claude", fp);
        if (tok !== null) {
          total += tok;
          found = true;
        }
      } else {
        const f = this.matchCodexFile(worktreePath, startMs);
        if (!f || seenPaths.has(f.path)) continue;
        seenPaths.add(f.path);
        const tok = this.getFileTokens("codex", f.path, f.size);
        if (tok !== null) {
          total += tok;
          found = true;
        }
      }
    }
    return found ? total : null;
  }
};

// src/apps/plugin/policy-format.ts
var DOC_ONLY_PATTERN_RE = /^(?:docs\/|\*\*\/\*\.md$|\*\.md$|\.changeset\/|readme|changelog|license)/i;
var EVENT_LABELS = {
  review: "\u4EE3\u7801\u5BA1\u67E5",
  plan: "\u65B9\u6848\u8BC4\u5BA1",
  decide: "\u4EE3\u7406\u51B3\u7B56",
  arbitrate: "\u4E89\u8BAE\u4EF2\u88C1"
};
function formatLinesChangedZh(raw) {
  const m = /^(>=|<=|>|<|==|=)?\s*(\d+)$/.exec(raw.trim());
  if (!m) return `\u6539\u52A8\u884C\u6570 ${raw.trim()}`;
  const op = m[1] ?? ">";
  const count = m[2];
  if (op === ">") return `\u5355\u6B21\u6539\u52A8\u8D85\u8FC7 ${count} \u884C`;
  if (op === ">=") return `\u5355\u6B21\u6539\u52A8\u4E0D\u5C11\u4E8E ${count} \u884C`;
  if (op === "<") return `\u5355\u6B21\u6539\u52A8\u5C11\u4E8E ${count} \u884C`;
  if (op === "<=") return `\u5355\u6B21\u6539\u52A8\u4E0D\u8D85\u8FC7 ${count} \u884C`;
  return `\u5355\u6B21\u6539\u52A8\u7B49\u4E8E ${count} \u884C`;
}
function isDocOnlyPatterns(patterns) {
  return patterns.length > 0 && patterns.every((p) => DOC_ONLY_PATTERN_RE.test(p.trim()));
}
function formatRuleActionZh(thenObj) {
  const action = (thenObj.action ?? "review").trim().toLowerCase();
  const effort = (thenObj.effort ?? "").trim().toLowerCase();
  const model = (thenObj.model ?? "").trim();
  const modelHint = model ? `\u6307\u5B9A\u6A21\u578B\uFF1A${model}` : void 0;
  if (action === "skip") {
    return { actionLabel: "\u8DF3\u8FC7\u5BA1\u67E5", actionTone: "neutral", ...modelHint ? { modelHint } : {} };
  }
  if (action === "human") {
    return { actionLabel: "\u4EBA\u5DE5\u786E\u8BA4", actionTone: "warning", ...modelHint ? { modelHint } : {} };
  }
  if (action === "no_model") {
    return { actionLabel: "\u65E0\u53EF\u7528\u6A21\u578B", actionTone: "warning", ...modelHint ? { modelHint } : {} };
  }
  let actionLabel = "\u6807\u51C6\u5BA1\u67E5";
  let actionTone = "success";
  if (effort === "xhigh") {
    actionLabel = "\u6DF1\u5EA6\u5BA1\u67E5 \xB7 xhigh";
    actionTone = "accent";
  } else if (effort === "high") {
    actionLabel = "\u6DF1\u5EA6\u5BA1\u67E5 \xB7 high";
    actionTone = "accent";
  } else if (effort === "low") {
    actionLabel = "\u5FEB\u901F\u5BA1\u67E5 \xB7 low";
    actionTone = "success";
  } else if (effort === "medium") {
    actionLabel = "\u6807\u51C6\u5BA1\u67E5 \xB7 medium";
    actionTone = "success";
  } else if (effort) {
    actionLabel = `\u6807\u51C6\u5BA1\u67E5 \xB7 ${effort}`;
  }
  return { actionLabel, actionTone, ...modelHint ? { modelHint } : {} };
}
function formatPolicyRuleZh(rule) {
  const thenRaw = rule["then"] ?? {};
  const actionInfo = formatRuleActionZh({
    ...typeof thenRaw["action"] === "string" ? { action: thenRaw["action"] } : {},
    ...typeof thenRaw["effort"] === "string" ? { effort: thenRaw["effort"] } : {},
    ...typeof thenRaw["model"] === "string" ? { model: thenRaw["model"] } : {}
  });
  if ("default" in rule) {
    return {
      title: "\u5176\u4F59\u4EE3\u7801\u6539\u52A8\uFF08\u515C\u5E95\uFF09",
      ...actionInfo.modelHint ? { subtitle: actionInfo.modelHint } : {},
      actionLabel: actionInfo.actionLabel,
      actionTone: actionInfo.actionTone
    };
  }
  const w = rule["when"] ?? {};
  const titleParts = [];
  const subParts = [];
  if (typeof w["risk"] === "string" && w["risk"].trim()) {
    const risk = w["risk"].trim().toUpperCase();
    if (risk === "L2") titleParts.push("\u9AD8\u98CE\u9669\u6539\u52A8\uFF08L2 \u7EA2\u7EBF\uFF09");
    else if (risk === "L1") titleParts.push("\u4E2D\u98CE\u9669\u6539\u52A8\uFF08L1\uFF09");
    else if (risk === "L0") titleParts.push("\u4F4E\u98CE\u9669\u6539\u52A8\uFF08L0\uFF09");
    else titleParts.push(`\u98CE\u9669\u7B49\u7EA7 ${risk}`);
  }
  if (typeof w["event"] === "string" && w["event"].trim()) {
    const ev = w["event"].trim().toLowerCase();
    titleParts.push(EVENT_LABELS[ev] ?? `\u89E6\u53D1\u4E8B\u4EF6\uFF1A${ev}`);
  }
  if (Array.isArray(w["paths"])) {
    const patterns = w["paths"].filter((p) => typeof p === "string" && p.trim().length > 0).map((p) => p.trim());
    if (patterns.length > 0) {
      const only = w["only"] === true;
      if (only) {
        titleParts.push(
          isDocOnlyPatterns(patterns) ? "\u4EC5\u6539\u52A8\u6587\u6863\u6216\u53D8\u66F4\u8BB0\u5F55" : "\u4EC5\u6539\u52A8\u6307\u5B9A\u8DEF\u5F84"
        );
      } else {
        titleParts.push("\u6D89\u53CA\u5173\u952E\u8DEF\u5F84");
      }
      subParts.push(patterns.join(" \xB7 "));
    }
  }
  if (typeof w["lines_changed"] === "string" && w["lines_changed"].trim()) {
    titleParts.push(formatLinesChangedZh(w["lines_changed"]));
  }
  if (actionInfo.modelHint) {
    subParts.push(actionInfo.modelHint);
  }
  const title = titleParts.join("\u4E14") || "\u81EA\u5B9A\u4E49\u6761\u4EF6";
  const subtitle = subParts.join(" \xB7 ");
  return {
    title,
    ...subtitle ? { subtitle } : {},
    actionLabel: actionInfo.actionLabel,
    actionTone: actionInfo.actionTone
  };
}

// src/apps/plugin/v1-panel-service.ts
var SESSION_MISSING_MESSAGE = "\u4F1A\u8BDD\u5DF2\u4E0D\u5728 Orca \u5386\u53F2\u4E2D";
var RUNNING_WORKSPACE_FOCUSED_MESSAGE = "\u4F1A\u8BDD\u8FD0\u884C\u4E2D\uFF0C\u5DF2\u5207\u6362\u5230\u5BF9\u5E94\u5DE5\u4F5C\u533A";
var RUNNING_UNREACHABLE_MESSAGE = "\u4F1A\u8BDD\u8FD0\u884C\u4E2D\uFF0C\u4F46\u672A\u627E\u5230\u53EF\u805A\u7126\u7684\u7EC8\u7AEF\u6216\u5DE5\u4F5C\u533A";
function parseSessionTimestamp(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim().length > 0) return raw;
  return void 0;
}
function sessionTimeMs(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : Number.NaN;
  if (typeof value === "string") return Date.parse(value);
  return Number.NaN;
}
function normalizeSessions(raw) {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray(raw.sessions) ? raw.sessions : [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const s = item;
    const sessionId = typeof s["sessionId"] === "string" ? s["sessionId"] : typeof s["id"] === "string" ? s["id"] : "";
    const agent = typeof s["agent"] === "string" ? s["agent"] : "";
    if (!sessionId) continue;
    const createdAt = parseSessionTimestamp(s["createdAt"]);
    const updatedAt = parseSessionTimestamp(s["updatedAt"]);
    out.push({
      sessionId,
      agent,
      ...typeof s["workspaceId"] === "string" ? { workspaceId: s["workspaceId"] } : {},
      ...typeof s["branch"] === "string" ? { branch: s["branch"] } : {},
      ...typeof s["messageCount"] === "number" ? { messageCount: s["messageCount"] } : {},
      ...typeof s["totalTokens"] === "number" ? { totalTokens: s["totalTokens"] } : {},
      ...typeof s["running"] === "boolean" ? { running: s["running"] } : {},
      ...typeof s["terminalId"] === "string" ? { terminalId: s["terminalId"] } : {},
      ...createdAt !== void 0 ? { createdAt } : {},
      ...updatedAt !== void 0 ? { updatedAt } : {}
    });
  }
  return out;
}
async function listOrcaSessionsSafe(orca) {
  try {
    const raw = await orca.host.call("agent.listSessions", { limit: 200 });
    return normalizeSessions(raw);
  } catch {
    return [];
  }
}
function canonicalLocalPathKey(dirPath) {
  if (!dirPath.trim()) return "";
  try {
    return normRepoPathKey(realpathSync8.native(dirPath));
  } catch {
    return normRepoPathKey(dirPath);
  }
}
function isNonExactLocalGitRoot(dirPath) {
  if (!dirPath.trim() || !existsSync15(dirPath)) return false;
  try {
    const resolved = resolveRepoRoot(dirPath);
    return canonicalLocalPathKey(resolved) !== canonicalLocalPathKey(dirPath);
  } catch {
    return true;
  }
}
async function listLocalWorkspacesSafe(orca, opts = {}) {
  const pathsById = /* @__PURE__ */ new Map();
  const coveredPaths = /* @__PURE__ */ new Set();
  const hiddenPaths = /* @__PURE__ */ new Set();
  const hiddenRawPaths = [];
  const ambiguousNames = /* @__PURE__ */ new Set();
  const addHidden = (rawPath) => {
    if (!rawPath?.trim()) return;
    const key = normRepoPathKey(rawPath);
    if (!key) return;
    coveredPaths.add(key);
    if (!hiddenPaths.has(key)) {
      hiddenPaths.add(key);
      hiddenRawPaths.push(rawPath);
    }
  };
  const localWorkspaces = [];
  const seenPaths = /* @__PURE__ */ new Set();
  try {
    const listed = await orca.host.call("workspace.list", {});
    for (const w of listed?.workspaces ?? []) {
      if (!w?.path) continue;
      const norm = normalizeWorktreePath(w.path);
      if (w.id && norm) pathsById.set(w.id, norm);
      const isLocal = !w.hostId || w.hostId === "local";
      if (!isLocal || seenPaths.has(w.path)) continue;
      seenPaths.add(w.path);
      localWorkspaces.push({
        ...w.id ? { id: w.id } : {},
        path: w.path,
        ...w.name ? { name: w.name } : {},
        ...w.project !== void 0 ? { project: w.project } : {},
        ...w.projectId !== void 0 ? { projectId: w.projectId } : {},
        ...w.repoId !== void 0 ? { repoId: w.repoId } : {},
        ...w.repoName !== void 0 ? { repoName: w.repoName } : {},
        ...w.isMainWorktree !== void 0 ? { isMainWorktree: w.isMainWorktree } : {}
      });
    }
  } catch {
  }
  let repos = [];
  let authoritativeProjects = false;
  if (opts.includeProjects !== false && (!orca.host.has || orca.host.has("project.list"))) {
    try {
      const listedProjects = await orca.host.call("project.list", {});
      const allLocalProjects = (listedProjects?.projects ?? []).filter(
        (p) => Boolean(p?.path) && (!p.hostId || p.hostId === "local")
      );
      if (allLocalProjects.length > 0) {
        authoritativeProjects = true;
        const projectRawName = (p) => {
          const explicit = p.name?.trim();
          if (explicit) return explicit.toLowerCase();
          const cleaned = (p.path ?? "").replace(/[\\/]+$/, "");
          return (cleaned.split(/[\\/]/).pop() ?? "").toLowerCase();
        };
        const projectNameCounts = /* @__PURE__ */ new Map();
        for (const p of allLocalProjects) {
          const rn = projectRawName(p);
          if (rn) projectNameCounts.set(rn, (projectNameCounts.get(rn) ?? 0) + 1);
        }
        for (const [rn, cnt] of projectNameCounts.entries()) {
          if (cnt > 1) ambiguousNames.add(rn);
        }
        const hiddenIds = /* @__PURE__ */ new Set();
        const hiddenUniqueNames = /* @__PURE__ */ new Set();
        const visibleIdByNormPath = /* @__PURE__ */ new Map();
        const visibleUniqueNameByNormPath = /* @__PURE__ */ new Map();
        const filteredLocalProjects = allLocalProjects.map(
          (p) => p.path && p.kind !== "folder" && isNonExactLocalGitRoot(p.path) ? { ...p, kind: "folder" } : p
        );
        for (const p of filteredLocalProjects) {
          const normP = p.path ? normRepoPathKey(p.path) : "";
          const rn = projectRawName(p);
          const isUniqueName = Boolean(rn && projectNameCounts.get(rn) === 1);
          if (p.hidden === true || p.kind === "folder") {
            if (p.id) hiddenIds.add(p.id);
            addHidden(p.path);
            if (isUniqueName) hiddenUniqueNames.add(rn);
          } else if (normP) {
            if (p.id) visibleIdByNormPath.set(normP, p.id);
            if (isUniqueName) visibleUniqueNameByNormPath.set(normP, rn);
            coveredPaths.add(normP);
          }
        }
        const normalized = normalizeProjectListToRepos(filteredLocalProjects);
        const wsByProjectId = /* @__PURE__ */ new Map();
        const wsByPrimaryNorm = /* @__PURE__ */ new Map();
        const wsByUniqueName = /* @__PURE__ */ new Map();
        for (const w of localWorkspaces) {
          const normW = normRepoPathKey(w.path);
          if (isNonExactLocalGitRoot(w.path)) {
            addHidden(w.path);
            continue;
          }
          const primary = resolvePrimaryRepoRoot(w.path);
          const normPrimary = primary ? normRepoPathKey(primary) : "";
          const explicitProjName = (w.project ?? "").trim().toLowerCase();
          const inferredBucket = !w.projectId && !normPrimary && !explicitProjName && isNestedWorktreePath(w.path) ? inferWorktreeProjectName({ path: w.path }).toLowerCase() : "";
          const wProjName = explicitProjName || inferredBucket;
          if (w.projectId && hiddenIds.has(w.projectId) || normPrimary && hiddenPaths.has(normPrimary) || normW && hiddenPaths.has(normW) || !w.projectId && !normPrimary && wProjName && hiddenUniqueNames.has(wProjName)) {
            addHidden(w.path);
            continue;
          }
          if (w.projectId) {
            const list = wsByProjectId.get(w.projectId) ?? [];
            list.push(w.path);
            wsByProjectId.set(w.projectId, list);
          }
          if (normPrimary) {
            const list = wsByPrimaryNorm.get(normPrimary) ?? [];
            list.push(w.path);
            wsByPrimaryNorm.set(normPrimary, list);
          }
          if (!w.projectId && !normPrimary && wProjName && projectNameCounts.get(wProjName) === 1) {
            const list = wsByUniqueName.get(wProjName) ?? [];
            list.push(w.path);
            wsByUniqueName.set(wProjName, list);
          }
        }
        repos = normalized.map((r) => {
          const normR = normRepoPathKey(r.path);
          const pid = normR ? visibleIdByNormPath.get(normR) : void 0;
          const uniqueName = normR ? visibleUniqueNameByNormPath.get(normR) : void 0;
          const rawAliases = [
            ...pid ? wsByProjectId.get(pid) ?? [] : [],
            ...normR ? wsByPrimaryNorm.get(normR) ?? [] : [],
            ...uniqueName ? wsByUniqueName.get(uniqueName) ?? [] : []
          ];
          const seenAlias = /* @__PURE__ */ new Set([normR]);
          const aliases = [];
          for (const a of rawAliases) {
            const na = normRepoPathKey(a);
            if (!na || seenAlias.has(na)) continue;
            seenAlias.add(na);
            coveredPaths.add(na);
            aliases.push(a);
          }
          return aliases.length > 0 ? { ...r, aliasPaths: aliases } : r;
        });
      }
    } catch {
    }
  }
  if (!authoritativeProjects) {
    const gitWorkspaces = localWorkspaces.filter((w) => {
      if (isNonExactLocalGitRoot(w.path)) {
        addHidden(w.path);
        return false;
      }
      return true;
    });
    repos = collapseWorktreesToProjects(gitWorkspaces, {
      resolvePrimaryRoot: resolvePrimaryRepoRoot
    });
    for (const r of repos) {
      const nr = normRepoPathKey(r.path);
      if (nr) coveredPaths.add(nr);
      for (const a of r.aliasPaths ?? []) {
        const na = normRepoPathKey(a);
        if (na) coveredPaths.add(na);
      }
    }
  }
  return { pathsById, repos, coveredPaths, hiddenPaths, hiddenRawPaths, ambiguousNames };
}
async function listWorkspacePathsByIdSafe(orca) {
  return (await listLocalWorkspacesSafe(orca, { includeProjects: false })).pathsById;
}
function matchOrcaSession(sessions, query, workspacePathsById) {
  if (query.sessionId) {
    const exact = sessions.find((s) => s.sessionId === query.sessionId);
    if (exact) return exact;
  }
  if (!query.agent || !query.worktreePath) return null;
  const targetAgent = query.agent.toLowerCase();
  const targetPath = normalizeWorktreePath(query.worktreePath);
  const startedMs = query.startedAt ? Date.parse(query.startedAt) : Number.NaN;
  let best = null;
  let bestDelta = 5 * 6e4;
  for (const s of sessions) {
    if (s.agent.toLowerCase() !== targetAgent) continue;
    const wsMatches = !s.workspaceId || workspaceIdMatchesPath(s.workspaceId, targetPath, workspacePathsById);
    if (!wsMatches) continue;
    const ts = s.createdAt ?? s.updatedAt;
    if (Number.isNaN(startedMs) || ts === void 0) {
      if (!best) best = s;
      continue;
    }
    const createdMs = sessionTimeMs(ts);
    if (Number.isNaN(createdMs)) continue;
    const delta = Math.abs(createdMs - startedMs);
    if (delta <= bestDelta) {
      bestDelta = delta;
      best = s;
    }
  }
  return best;
}
function formatRuleWhen(rule) {
  if ("default" in rule) return "default";
  const w = rule["when"] ?? {};
  const parts = [];
  if (w["risk"]) parts.push(`risk=${String(w["risk"])}`);
  if (w["event"]) parts.push(`event=${String(w["event"])}`);
  if (Array.isArray(w["paths"])) {
    parts.push(`paths=${JSON.stringify(w["paths"])}${w["only"] ? " (only)" : ""}`);
  }
  if (w["lines_changed"]) parts.push(`lines ${String(w["lines_changed"])}`);
  return parts.join(" & ") || "when";
}
function formatRuleThen(rule) {
  const t = rule["then"] ?? {};
  const parts = [String(t["action"] ?? "review")];
  if (t["effort"]) parts.push(`effort=${String(t["effort"])}`);
  if (t["model"]) parts.push(`model=${String(t["model"])}`);
  return parts.join(" ");
}
function policyObjectToSummaryView(policy, source, path) {
  const cfg = resolveReviewConfig(policy);
  const cf = resolveCrossFamilyConfig(policy);
  return {
    source,
    path,
    enforce: policy.enforce ?? true,
    reviewerFamily: cf.reviewer,
    crossFamily: cf,
    review: {
      reviewer_family: cf.reviewer,
      arbitrate_after: cfg.arbitrate_after,
      max_rounds: cfg.max_rounds,
      rotate_after_rounds: cfg.rotate_after_rounds,
      rotate_after_tokens: cfg.rotate_after_tokens,
      timeout_minutes: cfg.timeout_minutes
    },
    oracleCandidates: policy.roles.oracle.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: c.effort ?? "xhigh",
      ...c.enabled !== void 0 ? { enabled: c.enabled } : {}
    })),
    reviewerCandidates: policy.roles.reviewer.map((c) => ({
      agent: c.agent,
      model: c.model,
      effort: c.effort ?? "high",
      ...c.enabled !== void 0 ? { enabled: c.enabled } : {}
    })),
    rules: policy.rules.map((r, index) => {
      const raw = r;
      const zh = formatPolicyRuleZh(raw);
      return {
        index,
        when: formatRuleWhen(raw),
        then: formatRuleThen(raw),
        title: zh.title,
        ...zh.subtitle ? { subtitle: zh.subtitle } : {},
        actionLabel: zh.actionLabel,
        actionTone: zh.actionTone
      };
    })
  };
}
function emptyPolicySummary(source, path, error) {
  return {
    source,
    path,
    ...error ? { error } : {},
    enforce: true,
    reviewerFamily: DEFAULT_REVIEW_CONFIG.reviewer_family,
    review: { ...DEFAULT_REVIEW_CONFIG },
    oracleCandidates: [],
    reviewerCandidates: [],
    rules: []
  };
}
var PROMPT_TEMPLATE_SPECS = [
  {
    id: "reviewer",
    file: "reviewer.md",
    role: "Reviewer",
    purpose: "\u72EC\u7ACB\u5BA1\u67E5 base..head \u5DEE\u5F02\u3001\u590D\u73B0\u963B\u65AD\u95EE\u9898\u5E76\u8F93\u51FA PASS/BLOCK"
  },
  {
    id: "oracle-plan",
    file: "oracle-plan.md",
    role: "Oracle \xB7 \u65B9\u6848",
    purpose: "\u7F16\u7801\u524D\u65B9\u6848\u5BA1\u67E5\uFF08owlgate oracle plan\uFF09\uFF0C\u8F93\u51FA APPROVE/REVISE"
  },
  {
    id: "oracle-decide",
    file: "oracle-decide.md",
    role: "Oracle \xB7 \u51B3\u7B56",
    purpose: "\u6258\u7BA1\u671F\u95F4\u4EE3\u7406\u53EF\u9006 L1 \u51B3\u7B56\uFF08owlgate oracle decide\uFF09"
  },
  {
    id: "oracle-arbitrate",
    file: "oracle-arbitrate.md",
    role: "Oracle \xB7 \u4EF2\u88C1",
    purpose: "\u4E89\u8BAE\u6216\u8FDE\u7EED BLOCK \u4EF2\u88C1\uFF08owlgate oracle arbitrate\uFF09"
  }
];
function buildPromptTemplatesSummary(repoRoot) {
  return PROMPT_TEMPLATE_SPECS.map((spec) => {
    const customPath = repoRoot ? join12(repoRoot, ".owlgate", "prompts", spec.file) : null;
    if (customPath && existsSync15(customPath)) {
      return {
        ...spec,
        source: "repo",
        path: `.owlgate/prompts/${spec.file}`
      };
    }
    return {
      ...spec,
      source: "bundled",
      path: `prompts/${spec.file}`
    };
  });
}
function buildPolicySummary(repoRoot) {
  if (!repoRoot) {
    return emptyPolicySummary("default", "policy/default.yaml");
  }
  const loaded = loadPolicy(repoRoot);
  if (!loaded.ok) {
    return emptyPolicySummary("error", loaded.path, loaded.error);
  }
  return policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path);
}
function reviewerVerdictLabel(c, lastRound) {
  const reason = lastRound?.reason ?? "";
  const sameFamily = reason.includes("\u5DF2\u7528\u540C\u5BB6\u65CF");
  const userSkipped = c.status === "skipped" && reason.startsWith("\u7528\u6237\u8DF3\u8FC7");
  const map = {
    pass: sameFamily ? "PASS (\u540C\u5BB6\u65CF)" : "PASS",
    block: "BLOCK",
    running: "\u5BA1\u67E5\u4E2D",
    skipped: userSkipped ? "\u7528\u6237\u8DF3\u8FC7" : "\u7B56\u7565\u8DF3\u8FC7",
    human: "\u9700\u4EBA\u5DE5",
    tampered: "\u5DE5\u4F5C\u533A\u88AB\u6539",
    error: "\u5F02\u5E38"
  };
  return { verdictLabel: map[c.status] ?? c.status.toUpperCase(), sameFamily, userSkipped };
}
function oracleConclusionLabel(c, lastRound) {
  if (lastRound?.result) {
    try {
      const parsed = JSON.parse(lastRound.result);
      if (parsed.result === "DECIDE" && parsed.option_id) {
        return `DECIDE ${parsed.option_id}`;
      }
      if (parsed.result) return parsed.result;
    } catch {
    }
  }
  return c.status.toUpperCase();
}
async function buildV1PanelSnapshot(orca, options = {}) {
  const sessions = await listOrcaSessionsSafe(orca);
  const store = new SqliteV1Store(options.v1DbPath ?? defaultV1DbPath());
  try {
    const allCases = store.listCases({ limit: 100 });
    const presence = store.getSetting("presence") === "resting" ? "resting" : "online";
    const paused = store.getSetting("paused") === "1";
    const arbitratedReviewIds = new Set(
      allCases.filter((c) => c.role === "oracle" && c.kind === "arbitrate" && c.planPath).map((c) => c.planPath)
    );
    const casesWithLastRound = allCases.map((c) => {
      const rounds = store.listRounds(c.caseId);
      return { c, rounds, lastRound: rounds[rounds.length - 1] ?? null };
    });
    const tokenResolver = new LocalTranscriptTokenResolver();
    const needsWorkspaceMap = options.repos === void 0 || casesWithLastRound.some(({ lastRound }) => {
      const sid = lastRound?.sessionId;
      return !sid || !sessions.some((s) => s.sessionId === sid);
    });
    const wsScan = needsWorkspaceMap ? await listLocalWorkspacesSafe(orca) : {
      pathsById: /* @__PURE__ */ new Map(),
      repos: [],
      coveredPaths: /* @__PURE__ */ new Set(),
      hiddenPaths: /* @__PURE__ */ new Set(),
      hiddenRawPaths: [],
      ambiguousNames: /* @__PURE__ */ new Set()
    };
    const workspacePathsById = wsScan.pathsById;
    const reviewers = [];
    const oracles = [];
    for (const { c, rounds, lastRound } of casesWithLastRound) {
      const matchedSession = matchOrcaSession(
        sessions,
        {
          sessionId: lastRound?.sessionId ?? null,
          worktreePath: c.worktreePath,
          agent: lastRound?.agent ?? null,
          startedAt: lastRound?.startedAt ?? c.createdAt
        },
        workspacePathsById
      );
      const modelLabel = lastRound?.agent && lastRound?.model ? `${lastRound.agent}/${lastRound.model}` : "\u2014";
      const running = matchedSession?.running ?? c.status === "running";
      const durationMs = c.status === "skipped" ? null : computeRoundsDurationMs(rounds, { running });
      const totalTokens = c.status === "skipped" ? null : matchedSession?.totalTokens ?? tokenResolver.resolveCaseTokens(c.worktreePath, rounds);
      if (c.role === "reviewer") {
        const meta = reviewerVerdictLabel(c, lastRound);
        reviewers.push({
          caseId: c.caseId,
          repo: c.repo,
          branch: c.branch ?? "(detached)",
          worktreePath: c.worktreePath,
          status: c.status,
          verdictLabel: meta.verdictLabel,
          round: c.round,
          arbitrated: arbitratedReviewIds.has(c.caseId),
          sameFamily: meta.sameFamily,
          userSkipped: meta.userSkipped,
          modelLabel,
          agent: lastRound?.agent ?? null,
          totalTokens,
          durationMs,
          endedAt: lastRound?.endedAt ?? null,
          running,
          sessionId: matchedSession?.sessionId ?? lastRound?.sessionId ?? null,
          terminalHandle: lastRound?.terminalHandle ?? null,
          startedAt: lastRound?.startedAt ?? c.createdAt,
          updatedAt: c.updatedAt
        });
      } else {
        const kind = c.kind === "plan" || c.kind === "decide" || c.kind === "arbitrate" ? c.kind : "plan";
        const kindLabel = kind === "plan" ? "\u65B9\u6848" : kind === "decide" ? "\u51B3\u7B56" : "\u4EF2\u88C1";
        const title = kind === "plan" && c.planPath ? basename4(c.planPath) : kind === "arbitrate" && c.planPath ? `\u4EF2\u88C1 ${c.planPath}` : lastRound?.reason || c.caseId;
        oracles.push({
          caseId: c.caseId,
          title,
          kind,
          kindLabel,
          conclusion: oracleConclusionLabel(c, lastRound),
          status: c.status,
          worktreePath: c.worktreePath,
          modelLabel,
          agent: lastRound?.agent ?? null,
          totalTokens,
          durationMs,
          endedAt: lastRound?.endedAt ?? null,
          running,
          sessionId: matchedSession?.sessionId ?? lastRound?.sessionId ?? null,
          terminalHandle: lastRound?.terminalHandle ?? null,
          startedAt: lastRound?.startedAt ?? c.createdAt,
          updatedAt: c.updatedAt
        });
      }
    }
    const rawBaseRepos = options.repos ?? wsScan.repos;
    const repoRoot = options.repoRoot ?? options.activeWorkspaceRepo ?? rawBaseRepos[0]?.path ?? allCases[0]?.worktreePath ?? null;
    const activeWorkspace = options.activeWorkspaceRepo !== void 0 ? options.activeWorkspaceRepo : repoRoot;
    const primaryOfActive = activeWorkspace ? resolvePrimaryRepoRoot(activeWorkspace) : null;
    const normPrimaryOfActive = primaryOfActive ? canonicalLocalPathKey(primaryOfActive) : "";
    const effectiveHiddenPaths = new Set(wsScan.hiddenPaths);
    const effectiveHiddenRawPaths = [...wsScan.hiddenRawPaths];
    const hideLocalPath = (p) => {
      if (!p) return;
      const normP = normRepoPathKey(p);
      if (!effectiveHiddenPaths.has(normP)) {
        effectiveHiddenPaths.add(normP);
        effectiveHiddenRawPaths.push(p);
      }
    };
    if (activeWorkspace && isNonExactLocalGitRoot(activeWorkspace)) {
      hideLocalPath(activeWorkspace);
    }
    if (repoRoot && repoRoot !== activeWorkspace && isNonExactLocalGitRoot(repoRoot)) {
      hideLocalPath(repoRoot);
    }
    if (activeWorkspace && normPrimaryOfActive && (effectiveHiddenPaths.has(normPrimaryOfActive) || effectiveHiddenRawPaths.some((hp) => canonicalLocalPathKey(hp) === normPrimaryOfActive))) {
      hideLocalPath(activeWorkspace);
    }
    const linkedBaseRepos = activeWorkspace && normPrimaryOfActive ? rawBaseRepos.map(
      (r) => canonicalLocalPathKey(r.path) === normPrimaryOfActive ? {
        ...r,
        aliasPaths: Array.from(/* @__PURE__ */ new Set([...r.aliasPaths ?? [], activeWorkspace]))
      } : r
    ) : rawBaseRepos;
    const activeEffectivePolicyPath = activeWorkspace ? resolveEffectiveRepoPolicyPath(activeWorkspace) : null;
    const activeHasRepoPolicy = Boolean(activeEffectivePolicyPath && existsSync15(activeEffectivePolicyPath));
    const reconciled = reconcileActiveRepoIntoProjects(linkedBaseRepos, activeWorkspace, {
      activePolicyRepoPath: activeHasRepoPolicy ? activeEffectivePolicyPath : null,
      activeRepoOverride: activeWorkspace ? activeHasRepoPolicy : void 0,
      coveredPaths: wsScan.coveredPaths,
      hiddenPaths: effectiveHiddenPaths,
      ambiguousNames: wsScan.ambiguousNames
    });
    const repos = reconciled.map((r) => ({
      ...r,
      hasOverride: r.hasOverride ?? existsSync15(resolveEffectiveRepoPolicyPath(r.path))
    }));
    const hosts = options.hosts && options.hosts.length > 0 ? options.hosts : [{ hostId: "local", label: "\u672C\u5730", kind: "local", reachable: true, stale: false }];
    return {
      hostId: "local",
      hosts,
      repos,
      ...effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {},
      repoRoot,
      pluginVersion: PLUGIN_VERSION,
      cliVersion: PLUGIN_VERSION,
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: resolveLocalCliPath(),
      connection: "\u672C\u673A CLI",
      presence,
      paused,
      reviewers,
      oracles,
      policy: buildPolicySummary(repoRoot),
      prompts: buildPromptTemplatesSummary(repoRoot),
      refreshedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  } finally {
    store.close();
  }
}
function workspaceIdMatchesPath(workspaceId, normalizedTarget, workspacePathsById) {
  const mapped = workspacePathsById?.get(workspaceId);
  if (mapped) {
    return mapped === normalizedTarget;
  }
  const sep = workspaceId.indexOf("::");
  const candidate = sep !== -1 ? workspaceId.slice(sep + 2) : workspaceId;
  return normalizeWorktreePath(candidate) === normalizedTarget || normalizeWorktreePath(workspaceId).endsWith(normalizedTarget);
}
function findWorkspaceIdInMap(workspacePathsById, worktreePath) {
  const target = normalizeWorktreePath(worktreePath);
  if (!target) return null;
  for (const [id, path] of workspacePathsById.entries()) {
    if (path === target || workspaceIdMatchesPath(id, target)) return id;
  }
  return null;
}
async function findRunningTerminalIdSafe(orca, opts) {
  try {
    const raw = await orca.host.call(
      "terminal.list",
      opts.workspaceId ? { workspaceId: opts.workspaceId } : {}
    );
    const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray(raw.terminals) ? raw.terminals : [];
    const targetPath = normalizeWorktreePath(opts.worktreePath);
    const targetAgent = opts.agent?.trim().toLowerCase() ?? "";
    const matchingWorkspace = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const t = item;
      const id = typeof t["id"] === "string" ? t["id"] : typeof t["terminalId"] === "string" ? t["terminalId"] : typeof t["handle"] === "string" ? t["handle"] : "";
      if (!id) continue;
      const tWsId = typeof t["workspaceId"] === "string" ? t["workspaceId"] : typeof t["worktreeId"] === "string" ? t["worktreeId"] : "";
      const tPath = typeof t["worktreePath"] === "string" ? normalizeWorktreePath(t["worktreePath"]) : "";
      const wsMatches = opts.workspaceId !== null && tWsId === opts.workspaceId || tPath !== "" && targetPath !== "" && tPath === targetPath || tWsId !== "" && targetPath !== "" && workspaceIdMatchesPath(tWsId, targetPath, opts.workspacePathsById);
      if (!wsMatches) continue;
      const tAgent = typeof t["agent"] === "string" ? t["agent"] : typeof t["agentIdentity"] === "string" ? t["agentIdentity"] : "";
      const tTitle = typeof t["title"] === "string" ? t["title"] : "";
      matchingWorkspace.push({ id, agent: tAgent.toLowerCase(), title: tTitle.toLowerCase() });
    }
    if (matchingWorkspace.length === 0) return null;
    if (targetAgent) {
      const byAgent = matchingWorkspace.find(
        (t) => t.agent === targetAgent || t.title.includes(targetAgent)
      );
      if (byAgent) return byAgent.id;
    }
    if (matchingWorkspace.length === 1) return matchingWorkspace[0].id;
    return null;
  } catch {
    return null;
  }
}
async function jumpToV1Session(orca, req) {
  const sessions = await listOrcaSessionsSafe(orca);
  let cachedWorkspacePaths = null;
  const getWorkspacePathsById = async () => {
    if (cachedWorkspacePaths === null) {
      cachedWorkspacePaths = await listWorkspacePathsByIdSafe(orca);
    }
    return cachedWorkspacePaths;
  };
  const resolveWorkspaceId = async (worktreePath) => findWorkspaceIdInMap(await getWorkspacePathsById(), worktreePath);
  let matched = req.sessionId ? sessions.find((s) => s.sessionId === req.sessionId) ?? null : null;
  if (!matched && req.agent && req.worktreePath) {
    const wsMap = await getWorkspacePathsById();
    matched = matchOrcaSession(
      sessions,
      {
        sessionId: null,
        worktreePath: req.worktreePath,
        agent: req.agent,
        startedAt: req.startedAt ?? null
      },
      wsMap
    );
  }
  if (matched) {
    if (matched.running === true) {
      const directTerminalId = matched.terminalId || req.terminalHandle || null;
      if (directTerminalId) {
        try {
          await orca.host.call("terminal.focus", { terminalId: directTerminalId });
          return { ok: true, mode: "focused" };
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          return { ok: false, mode: "error", message: `\u65E0\u6CD5\u805A\u7126\u8FD0\u884C\u4E2D\u7684\u7EC8\u7AEF\uFF1A${detail}` };
        }
      }
      const workspaceId = matched.workspaceId ?? await resolveWorkspaceId(req.worktreePath);
      const wsMap = cachedWorkspacePaths ?? /* @__PURE__ */ new Map();
      const activeTerminalId = await findRunningTerminalIdSafe(orca, {
        workspaceId,
        worktreePath: req.worktreePath,
        agent: matched.agent || req.agent || null,
        workspacePathsById: wsMap
      });
      if (activeTerminalId) {
        try {
          await orca.host.call("terminal.focus", { terminalId: activeTerminalId });
          return { ok: true, mode: "focused" };
        } catch {
        }
      }
      if (workspaceId) {
        try {
          await orca.host.call("workspace.open", { workspaceId });
          return {
            ok: true,
            mode: "workspace_focused",
            message: RUNNING_WORKSPACE_FOCUSED_MESSAGE
          };
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          return { ok: false, mode: "error", message: `\u65E0\u6CD5\u6253\u5F00\u8FD0\u884C\u4E2D\u7684\u5DE5\u4F5C\u533A\uFF1A${detail}` };
        }
      }
      return { ok: false, mode: "error", message: RUNNING_UNREACHABLE_MESSAGE };
    } else {
      const workspaceId = matched.workspaceId ?? await resolveWorkspaceId(req.worktreePath);
      const agent = (matched.agent || req.agent || "").trim();
      if (workspaceId && agent) {
        try {
          const resumed = await orca.host.call("agent.resume", {
            workspaceId,
            agent,
            sessionId: matched.sessionId
          });
          const terminalId = resumed?.terminalId ?? resumed?.terminal ?? resumed?.handle;
          if (terminalId) {
            try {
              await orca.host.call("terminal.focus", { terminalId });
            } catch {
            }
          }
          return { ok: true, mode: "resumed" };
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          const message = `\u65E0\u6CD5\u6062\u590D\u4F1A\u8BDD\uFF1A${detail}`;
          try {
            await orca.host.call("notifications.show", {
              title: "OwlGate",
              body: message
            });
          } catch {
          }
          return { ok: false, mode: "error", message };
        }
      }
    }
  }
  try {
    const workspaceId = await resolveWorkspaceId(req.worktreePath);
    if (workspaceId) {
      await orca.host.call("workspace.open", { workspaceId });
    }
  } catch {
  }
  try {
    await orca.host.call("notifications.show", {
      title: "OwlGate",
      body: SESSION_MISSING_MESSAGE
    });
  } catch {
  }
  return { ok: false, mode: "workspace_fallback", message: SESSION_MISSING_MESSAGE };
}
function execGitAsync(cwd, args) {
  return new Promise((resolvePromise, reject) => {
    execFile3(
      "git",
      [...args],
      { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => err ? reject(err) : resolvePromise(String(stdout))
    );
  });
}
function parseNumstatZ(raw) {
  const tokens = raw.split("\0");
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const parts = tokens[i]?.split("	");
    if (!parts || parts.length < 3) continue;
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const deleted = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const pathPart = parts.slice(2).join("	");
    const target = pathPart === "" ? (i += 2, tokens[i] || tokens[i - 1]) : pathPart;
    if (target) out.push({ path: target, added, deleted });
  }
  return out;
}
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
  const statusRaw = (await execGitAsync(repoRoot, ["status", "--porcelain"])).trim();
  if (statusRaw.length > 0) {
    const byPath = /* @__PURE__ */ new Map();
    const hasHead = await execGitAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD"]).then(() => true, () => false);
    const trackedRaw = await execGitAsync(repoRoot, ["diff", "-z", "--numstat", hasHead ? "HEAD" : "--cached"]);
    for (const s of parseNumstatZ(trackedRaw)) {
      const prev = byPath.get(s.path);
      byPath.set(s.path, { added: (prev?.added ?? 0) + s.added, deleted: (prev?.deleted ?? 0) + s.deleted });
    }
    const untrackedRaw = await execGitAsync(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"]);
    for (const rel of untrackedRaw.split("\0").filter(Boolean)) {
      if (byPath.has(rel)) continue;
      const buf = await readFile(join12(repoRoot, rel)).catch(() => Buffer.alloc(0));
      byPath.set(rel, { added: countBufferLines(buf), deleted: 0 });
    }
    return {
      changedFiles: Array.from(byPath.entries()).map(([path, s]) => ({ path, added: s.added, deleted: s.deleted })),
      baseRef: hasHead ? "HEAD" : null,
      targetRef: "WORKING"
    };
  }
  const allRefsRaw = await execGitAsync(repoRoot, ["for-each-ref", "--format=%(refname)	%(symref)	%(objectname)", "refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"]).catch(() => "");
  const refMap = /* @__PURE__ */ new Map();
  for (const line of allRefsRaw.split(/\r?\n/)) {
    if (!line) continue;
    const [ref, sym = "", sha = ""] = line.split("	");
    if (ref) refMap.set(ref, { sym, sha });
  }
  const ohSym = refMap.get("refs/remotes/origin/HEAD")?.sym ?? "";
  let branch = ohSym.startsWith("refs/remotes/origin/") ? ohSym.slice("refs/remotes/origin/".length) : "";
  if (!branch) branch = ["main", "master"].find((c) => refMap.has(`refs/heads/${c}`)) ?? ["main", "master"].find((c) => refMap.has(`refs/remotes/origin/${c}`)) ?? ((await execGitAsync(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "main")).trim() || "main");
  let targetRef = branch;
  if (!branch.includes("/")) {
    let localSha = refMap.get(`refs/heads/${branch}`)?.sha ?? "";
    let remoteSha = refMap.get(`refs/remotes/origin/${branch}`)?.sha ?? "";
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
      const localAnc = await execGitAsync(repoRoot, ["merge-base", "--is-ancestor", localSha, remoteSha]).then(() => true, () => false);
      const remoteAnc = localAnc ? false : await execGitAsync(repoRoot, ["merge-base", "--is-ancestor", remoteSha, localSha]).then(() => true, () => false);
      targetRef = remoteAnc ? branch : `refs/remotes/origin/${branch}`;
    }
  }
  const baseSha = (await execGitAsync(repoRoot, ["merge-base", targetRef, "HEAD"]).catch(() => "")).trim();
  const changedFiles = baseSha ? parseNumstatZ(await execGitAsync(repoRoot, ["diff", "-z", "--numstat", baseSha, "HEAD"])) : [];
  return { changedFiles, baseRef: baseSha || null, targetRef: baseSha ? "HEAD" : null };
}
async function readGitFileAtRefAsync(repoRoot, ref, relPath) {
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean);
  const prefix = [];
  let hops = 0;
  while (parts.length > 0) {
    const seg = parts.shift();
    if (seg === ".") continue;
    if (seg === "..") {
      if (prefix.length === 0) return null;
      prefix.pop();
      continue;
    }
    const candidate = [...prefix, seg].join("/");
    const line = (await execGitAsync(repoRoot, ["ls-tree", ref, "--", candidate]).catch(() => "")).trim();
    if (!line) return null;
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return null;
    const mode = m[1];
    const kind = m[2];
    const sha = m[3];
    if (mode === "120000") {
      hops += 1;
      if (hops > 8) return null;
      const linkTarget = (await execGitAsync(repoRoot, ["cat-file", "blob", sha]).catch(() => "")).trim();
      if (!linkTarget || linkTarget.startsWith("/")) return null;
      parts.unshift(...linkTarget.split("/").filter(Boolean));
      continue;
    }
    if (parts.length > 0) {
      if (kind !== "tree") return null;
      prefix.push(seg);
    } else {
      if (kind !== "blob") return null;
      return execGitAsync(repoRoot, ["cat-file", "blob", sha]).catch(() => null);
    }
  }
  return null;
}
async function isOwlgateDevCheckoutAtRefAsync(repoRoot, ref) {
  const raw = await readGitFileAtRefAsync(repoRoot, ref, "package.json");
  if (raw === null) return false;
  try {
    return JSON.parse(raw).name === "owlgate";
  } catch {
    return false;
  }
}
async function resolvePolicyAtRefAsync(repoRoot, ref) {
  let repoPolicyOverride = null;
  let defaultPolicyOverride;
  const readPackaged = async () => {
    const packaged = resolvePackagedAsset("policy", "default.yaml");
    if (packaged) {
      const raw = await readFile(packaged, "utf8").catch(() => null);
      if (raw !== null) return { raw, path: packaged };
    }
    const embedded = getEmbeddedDefaultPolicyRaw();
    return embedded !== null ? { raw: embedded, path: EMBEDDED_DEFAULT_POLICY_PATH } : null;
  };
  if (ref) {
    const [repoRaw, defRaw] = await Promise.all([
      readGitFileAtRefAsync(repoRoot, ref, POLICY_REL_PATH),
      readGitFileAtRefAsync(repoRoot, ref, "policy/default.yaml")
    ]);
    if (repoRaw !== null) {
      repoPolicyOverride = { raw: repoRaw, path: `${ref.slice(0, 7)}:${POLICY_REL_PATH}` };
    }
    if (defRaw !== null && await isOwlgateDevCheckoutAtRefAsync(repoRoot, ref)) {
      defaultPolicyOverride = { raw: defRaw, path: `${ref.slice(0, 7)}:policy/default.yaml` };
    } else {
      const packaged = await readPackaged();
      if (!packaged) return null;
      defaultPolicyOverride = packaged;
    }
  } else {
    const packaged = await readPackaged();
    if (packaged) defaultPolicyOverride = packaged;
  }
  const hookRes = resolvePolicyForHook(repoRoot, {
    ...defaultPolicyOverride ? { defaultPolicyOverride } : {},
    repoPolicyOverride
  });
  return hookRes.passThrough ? null : hookRes.policy;
}
async function readL2RulesRawAtRefAsync(repoRoot, ref) {
  if (ref) {
    const raw = await readGitFileAtRefAsync(repoRoot, ref, "policy/l2-rules.yaml");
    if (raw !== null) return raw;
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged ? readFile(packaged, "utf8").catch(() => null) : null;
}
async function resolvePolicyDiffAsync(repoRoot, baseRef, targetRef, workingCopyPolicy) {
  if (targetRef === null) return void 0;
  const [previous, prevL2] = await Promise.all([
    resolvePolicyAtRefAsync(repoRoot, baseRef),
    readL2RulesRawAtRefAsync(repoRoot, baseRef)
  ]);
  if (!previous) return void 0;
  if (targetRef === "HEAD") {
    const [next, nextL22] = await Promise.all([
      resolvePolicyAtRefAsync(repoRoot, "HEAD"),
      readL2RulesRawAtRefAsync(repoRoot, "HEAD")
    ]);
    const l2Changed2 = prevL2 !== nextL22;
    if (!next) return void 0;
    return { previous, next, ...l2Changed2 ? { l2RulesRemovedOrWeakened: true } : {} };
  }
  const nextL2 = await readFile(join12(repoRoot, "policy", "l2-rules.yaml"), "utf8").catch(() => null) ?? await readL2RulesRawAtRefAsync(repoRoot, null);
  const normEol = (s) => s === null ? null : s.replace(/\r\n/g, "\n");
  const l2Changed = normEol(prevL2) !== normEol(nextL2);
  return { previous, next: workingCopyPolicy, ...l2Changed ? { l2RulesRemovedOrWeakened: true } : {} };
}
async function runV1PolicyTest(repoPath, deps = {}) {
  try {
    const repoRoot = (await execGitAsync(repoPath, ["rev-parse", "--show-toplevel"])).trim();
    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) {
      return { ok: false, error: loaded.error };
    }
    const glob = new PicomatchGlobMatcher();
    const l2Rules = loadBundledL2Rules(repoRoot);
    const [diffStats, modelsList, wtAgents] = await Promise.all([
      collectChangedFileStatsAsync(repoRoot),
      deps.availableModels ? Promise.resolve(deps.availableModels) : deps.listModels ? deps.listModels().catch(() => []) : listModelsViaOrca(null).then((r) => r.models).catch(() => []),
      deps.listWorktreeAgents ? deps.listWorktreeAgents().catch(() => []) : listWorktreeAgentsAsync("current")
    ]);
    const { changedFiles, baseRef, targetRef } = diffStats;
    const policyDiff = await resolvePolicyDiffAsync(repoRoot, baseRef, targetRef, loaded.policy);
    const risk = assessRisk(
      { changedPaths: changedFiles.map((f) => f.path), ...policyDiff ? { policyDiff } : {} },
      l2Rules,
      glob
    );
    const available = modelsList.map((m) => ({
      agent: m.agent,
      model: m.model,
      family: m.family
    }));
    const author = wtAgents.find((a) => a.state === "working") ?? wtAgents[0];
    const authorAgent = author?.agent ?? null;
    const authorFamily = inferAuthorFamily(authorAgent, author?.model ?? null);
    const decision = decide(
      loaded.policy,
      {
        event: "manual",
        changedFiles,
        risk: risk.tier,
        authorAgent,
        authorFamily,
        available,
        reviewState: null
      },
      glob
    );
    if (decision.action === "review") {
      return {
        ok: true,
        action: decision.action,
        ruleIndex: decision.ruleIndex,
        reason: decision.reason,
        agent: decision.pick.agent,
        model: decision.pick.model,
        effort: decision.pick.effort,
        family: decision.pick.family,
        crossFamily: decision.pick.crossFamily
      };
    }
    return {
      ok: true,
      action: decision.action,
      ruleIndex: "ruleIndex" in decision ? decision.ruleIndex ?? null : null,
      reason: decision.reason
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// src/apps/plugin/policy-scope-store.ts
var isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
var asFamily = (v) => v === "prefer_cross" || v === "require_cross" || v === "any" ? v : void 0;
function parsePolicyObjectCompat(raw, source, path, meta = {}) {
  const checked = validateOwlGatePolicy2(raw);
  if (!checked.ok) return null;
  const base = policyObjectToSummaryView(checked.value, source, path);
  const cf = resolveCrossFamilyConfig(checked.value);
  return {
    ...base,
    reviewerFamily: cf.reviewer,
    crossFamily: cf,
    ...meta.layers ? { layers: meta.layers } : {},
    ...meta.fieldSources ? { fieldSources: meta.fieldSources } : {},
    ...meta.hashes ? { hashes: meta.hashes } : {}
  };
}
function mergeScopedPolicyOverlays(globalOverlay, repoOverlay, meta) {
  const def = loadPolicy(join13(tmpdir(), "owlgate-default-only-nonexistent"), { ignoreGlobal: true, repoPolicyOverride: null });
  const merged = def.ok ? structuredClone(def.policy) : { version: 1, enforce: true, review: { ...DEFAULT_REVIEW_CONFIG }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] };
  const fieldSources = {
    enforce: "default",
    "cross_family.reviewer": "default",
    "cross_family.oracle": "default",
    "roles.reviewer": "default",
    "roles.oracle": "default",
    rules: "default"
  };
  for (const k of REVIEW_SCALAR_KEYS) fieldSources[`review.${k}`] = "default";
  const applyLayer2 = (ov, src) => {
    if (typeof ov["enforce"] === "boolean") {
      merged["enforce"] = ov["enforce"];
      fieldSources["enforce"] = src;
    }
    const review = isObj(merged["review"]) ? { ...merged["review"] } : {};
    if (isObj(ov["review"])) {
      for (const k of REVIEW_SCALAR_KEYS) if (ov["review"][k] !== void 0) {
        review[k] = ov["review"][k];
        fieldSources[`review.${k}`] = src;
      }
      const legacyF = asFamily(ov["review"]["reviewer_family"]);
      if (legacyF) {
        review["reviewer_family"] = legacyF;
        fieldSources["cross_family.reviewer"] = src;
      }
    }
    merged["review"] = review;
    const cf = isObj(merged["cross_family"]) ? { ...merged["cross_family"] } : { reviewer: asFamily(review["reviewer_family"]) ?? "prefer_cross", oracle: "prefer_cross" };
    const rawCf = isObj(ov["cross_family"]) ? ov["cross_family"] : void 0;
    const revF = asFamily(rawCf?.["reviewer"]) ?? (isObj(ov["review"]) ? asFamily(ov["review"]["reviewer_family"]) : void 0);
    const oraF = asFamily(rawCf?.["oracle"]);
    if (revF) {
      cf["reviewer"] = revF;
      delete review["reviewer_family"];
      fieldSources["cross_family.reviewer"] = src;
    }
    if (oraF) {
      cf["oracle"] = oraF;
      fieldSources["cross_family.oracle"] = src;
    }
    merged["cross_family"] = cf;
    const roles = isObj(merged["roles"]) ? { ...merged["roles"] } : {};
    if (isObj(ov["roles"])) {
      if (Array.isArray(ov["roles"]["reviewer"])) {
        roles["reviewer"] = ov["roles"]["reviewer"];
        fieldSources["roles.reviewer"] = src;
      }
      if (Array.isArray(ov["roles"]["oracle"])) {
        roles["oracle"] = ov["roles"]["oracle"];
        fieldSources["roles.oracle"] = src;
      }
    }
    merged["roles"] = roles;
    if (Array.isArray(ov["rules"])) {
      merged["rules"] = ov["rules"];
      fieldSources["rules"] = src;
    }
  };
  if (meta.globalExists) applyLayer2(globalOverlay, "global");
  if (meta.repoExists) applyLayer2(repoOverlay, "repo");
  const source = meta.repoExists ? "repo" : meta.globalExists ? "global" : "default";
  const path = meta.repoExists && meta.repoPath ? meta.repoPath : meta.globalExists ? meta.globalPath : def.ok ? def.path : "policy/default.yaml";
  const layers = { global: meta.globalExists ? meta.globalPath : null, repo: meta.repoExists && meta.repoPath ? meta.repoPath : null };
  return parsePolicyObjectCompat(merged, source, path, { layers, fieldSources, hashes: meta.hashes }) ?? emptyPolicySummary("error", path, "\u5408\u5E76\u7B56\u7565\u914D\u7F6E\u5931\u8D25");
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
  const loaded = loadPolicy(resolvedRepo, {
    ...scope === "global" ? { repoPolicyOverride: null } : {},
    ...opts.env ? { env: opts.env } : {},
    ...opts.platform ? { platform: opts.platform } : {}
  });
  if (!loaded.ok) {
    return emptyPolicySummary("error", loaded.path, loaded.error);
  }
  const base = policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path);
  return {
    ...base,
    layers: { global: loaded.layers.global ?? null, repo: loaded.layers.repo ?? null },
    fieldSources: loaded.fieldSources,
    hashes: loaded.hashes
  };
}
var CONFLICT_MESSAGE = "\u6587\u4EF6\u5DF2\u88AB\u5176\u4ED6\u5730\u65B9\u4FEE\u6539\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6";
var TARGET_CONFLICT_MESSAGE = "\u7B56\u7565\u76EE\u6807\u6587\u4EF6\u5DF2\u53D8\u66F4\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6\u5F53\u524D\u6709\u6548\u7B56\u7565";
function mapWriteResult(res) {
  if (res.ok) return { ok: true, path: res.path };
  return res.code === "POLICY_CONFLICT" ? {
    ok: false,
    conflict: true,
    error: res.error.startsWith("Policy target changed") ? TARGET_CONFLICT_MESSAGE : CONFLICT_MESSAGE
  } : { ok: false, error: res.error };
}
function resolveExactGitRepoRoot(dirPath) {
  try {
    const resolved = resolveRepoRoot(dirPath);
    let realHint = dirPath;
    let realResolved = resolved;
    try {
      realHint = realpathSync9.native(dirPath);
      realResolved = realpathSync9.native(resolved);
    } catch {
    }
    const same = process.platform === "win32" ? realHint.replace(/\//g, "\\").toLowerCase() === realResolved.replace(/\//g, "\\").toLowerCase() : realHint === realResolved;
    if (!same) {
      return { ok: false, error: `\u6240\u9009\u76EE\u5F55 ${dirPath} \u4F4D\u4E8E Git \u4ED3\u5E93 ${resolved} \u5185\u90E8\uFF0C\u4E0D\u662F\u72EC\u7ACB\u7684\u4ED3\u5E93\u6839\u76EE\u5F55\u3002` };
    }
    return { ok: true, root: resolved };
  } catch {
    return { ok: false, error: `\u6240\u9009\u76EE\u5F55 ${dirPath} \u4E0D\u662F Git \u4ED3\u5E93\u6839\u76EE\u5F55\uFF0C\u65E0\u6CD5\u5199\u5165\u4ED3\u5E93\u7EA7\u7B56\u7565\u3002` };
  }
}
function saveLocalScopedPolicyPatch(opts) {
  let repoRoot = null;
  if (opts.scope === "repo" && opts.repoRoot) {
    const rr = resolveExactGitRepoRoot(opts.repoRoot);
    if (!rr.ok) return { ok: false, error: rr.error };
    repoRoot = rr.root;
  }
  return mapWriteResult(
    applyPolicyPatch({
      scope: opts.scope,
      repoRoot,
      patch: opts.patch,
      ...opts.expectHash !== void 0 ? { expectHash: opts.expectHash } : {},
      ...opts.scope === "repo" && opts.expectPath !== void 0 ? { expectPath: opts.expectPath } : {},
      ...opts.env ? { env: opts.env } : {},
      ...opts.platform ? { platform: opts.platform } : {}
    })
  );
}
function unsetLocalPolicyKeys(opts) {
  let repoRoot = null;
  if (opts.scope === "repo" && opts.repoRoot) {
    const rr = resolveExactGitRepoRoot(opts.repoRoot);
    if (!rr.ok) return { ok: false, error: rr.error };
    repoRoot = rr.root;
  }
  return mapWriteResult(
    unsetPolicyKeys({
      scope: opts.scope,
      repoRoot,
      keys: opts.keys,
      ...opts.expectHash !== void 0 ? { expectHash: opts.expectHash } : {},
      ...opts.scope === "repo" && opts.expectPath !== void 0 ? { expectPath: opts.expectPath } : {},
      ...opts.env ? { env: opts.env } : {},
      ...opts.platform ? { platform: opts.platform } : {}
    })
  );
}
function promoteLocalPolicyKeys(opts) {
  const rr = resolveExactGitRepoRoot(opts.repoRoot);
  if (!rr.ok) return { ok: false, error: rr.error };
  const res = promotePolicyKeys({
    repoRoot: rr.root,
    keys: opts.keys,
    ...opts.expectRepoHash !== void 0 ? { expectRepoHash: opts.expectRepoHash } : {},
    ...opts.expectGlobalHash !== void 0 ? { expectGlobalHash: opts.expectGlobalHash } : {},
    ...opts.expectRepoPath !== void 0 ? { expectRepoPath: opts.expectRepoPath } : {},
    ...opts.env ? { env: opts.env } : {},
    ...opts.platform ? { platform: opts.platform } : {}
  });
  if (res.ok) return { ok: true, globalPath: res.globalPath, repoPath: res.repoPath };
  return res.code === "POLICY_CONFLICT" ? {
    ok: false,
    conflict: true,
    error: res.error.startsWith("Policy target changed") ? TARGET_CONFLICT_MESSAGE : CONFLICT_MESSAGE
  } : { ok: false, error: res.error };
}

// src/apps/plugin/remote-host-service.ts
import { basename as basename5 } from "node:path";
function defaultRunRemote(ops) {
  return ops?.runRemote ?? ((e, a) => runCliOnPairedEnv(e, a, {
    ...ops?.hostApi ? { hostApi: ops.hostApi } : {},
    ...ops?.resolveEnvId ? { envId: ops.resolveEnvId(e) } : {},
    ...ops?.resolveRuntimeId ? { runtimeId: ops.resolveRuntimeId(e) } : {},
    ...ops?.onExecDiag ? { onExecDiag: ops.onExecDiag } : {},
    ...ops?.onDiag ? { onDiag: (level, detail) => ops.onDiag(level, "remote.transport", `env:${e}`, detail) } : {}
  }));
}
function asStr(v) {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}
function asBool(v) {
  return v === true;
}
function asNum(v, fallback = 0) {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
function asNumOrNull(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function fallbackDurationMs(rawDuration, status, startedAt, endedAt, updatedAt) {
  const explicit = asNumOrNull(rawDuration);
  if (explicit !== null) return explicit >= 0 ? explicit : null;
  if (status === "skipped" || status === "running") return null;
  const sMs = Date.parse(startedAt);
  const eMs = Date.parse(endedAt ?? updatedAt);
  if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs) return null;
  return eMs - sMs;
}
function mapRemoteReviewer(raw) {
  const caseId = asStr(raw["caseId"]);
  if (!caseId) return null;
  const status = asStr(raw["status"]) ?? "unknown";
  const sameFamily = asBool(raw["sameFamily"]);
  const userSkipped = asBool(raw["userSkipped"]);
  const verdictMap = {
    pass: sameFamily ? "PASS (\u540C\u5BB6\u65CF)" : "PASS",
    block: "BLOCK",
    running: "\u5BA1\u67E5\u4E2D",
    skipped: userSkipped ? "\u7528\u6237\u8DF3\u8FC7" : "\u7B56\u7565\u8DF3\u8FC7",
    human: "\u9700\u4EBA\u5DE5",
    tampered: "\u5DE5\u4F5C\u533A\u88AB\u6539",
    error: "\u5F02\u5E38"
  };
  const modelLabel = asStr(raw["model"]) ?? "\u2014";
  const agent = asStr(raw["agent"]) ?? (modelLabel.includes("/") ? modelLabel.split("/")[0] : null);
  const startedAt = asStr(raw["startedAt"]) ?? asStr(raw["updatedAt"]) ?? "";
  const endedAt = asStr(raw["endedAt"]);
  const updatedAt = asStr(raw["updatedAt"]) ?? "";
  return {
    caseId,
    repo: asStr(raw["repo"]) ?? "",
    branch: asStr(raw["branch"]) ?? "(detached)",
    worktreePath: asStr(raw["worktreePath"]) ?? "",
    status,
    verdictLabel: verdictMap[status] ?? status.toUpperCase(),
    round: asNum(raw["round"], 0),
    arbitrated: asBool(raw["arbitrated"]),
    sameFamily,
    userSkipped,
    modelLabel,
    agent,
    totalTokens: asNumOrNull(raw["totalTokens"]),
    durationMs: fallbackDurationMs(raw["durationMs"], status, startedAt, endedAt, updatedAt),
    endedAt,
    running: status === "running",
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    startedAt,
    updatedAt
  };
}
function mapRemoteOracle(raw) {
  const caseId = asStr(raw["caseId"]);
  if (!caseId) return null;
  const rawKind = asStr(raw["kind"]);
  const kind = rawKind === "decide" || rawKind === "arbitrate" ? rawKind : "plan";
  const kindLabel = kind === "plan" ? "\u65B9\u6848" : kind === "decide" ? "\u51B3\u7B56" : "\u4EF2\u88C1";
  const planPath = asStr(raw["planPath"]);
  const title = asStr(raw["title"]) ?? (kind === "plan" && planPath ? basename5(planPath) : kind === "arbitrate" && planPath ? `\u4EF2\u88C1 ${planPath}` : asStr(raw["branch"]) ?? caseId);
  const status = asStr(raw["status"]) ?? "unknown";
  const modelLabel = asStr(raw["model"]) ?? "\u2014";
  const agent = asStr(raw["agent"]) ?? (modelLabel.includes("/") ? modelLabel.split("/")[0] : null);
  const startedAt = asStr(raw["startedAt"]) ?? asStr(raw["updatedAt"]) ?? "";
  const endedAt = asStr(raw["endedAt"]);
  const updatedAt = asStr(raw["updatedAt"]) ?? "";
  return {
    caseId,
    title,
    kind,
    kindLabel,
    conclusion: asStr(raw["conclusion"]) ?? status.toUpperCase(),
    status,
    worktreePath: asStr(raw["worktreePath"]) ?? "",
    modelLabel,
    agent,
    totalTokens: asNumOrNull(raw["totalTokens"]),
    durationMs: fallbackDurationMs(raw["durationMs"], status, startedAt, endedAt, updatedAt),
    endedAt,
    running: status === "running",
    sessionId: asStr(raw["sessionId"]),
    terminalHandle: asStr(raw["terminalHandle"]),
    startedAt,
    updatedAt
  };
}
function parsePolicyLayers(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const o = raw;
  const global = typeof o["global"] === "string" ? o["global"] : o["global"] === null ? null : void 0;
  const repo = typeof o["repo"] === "string" ? o["repo"] : o["repo"] === null ? null : void 0;
  if (global === void 0 && repo === void 0) return void 0;
  return { ...global !== void 0 ? { global } : {}, ...repo !== void 0 ? { repo } : {} };
}
function parseFieldSources(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const out = {};
  for (const [k, v] of Object.entries(raw)) if (v === "default" || v === "global" || v === "repo") out[k] = v;
  return Object.keys(out).length > 0 ? out : void 0;
}
function parseLayerHashes(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const o = raw;
  return { global: typeof o["global"] === "string" ? o["global"] : null, repo: typeof o["repo"] === "string" ? o["repo"] : null };
}
function parsePolicyPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw;
  const path = asStr(obj["path"]) ?? ".owlgate/policy.yaml";
  const layers = parsePolicyLayers(obj["layers"]);
  const fieldSources = parseFieldSources(obj["fieldSources"]);
  const hashes = parseLayerHashes(obj["hashes"]);
  if (obj["ok"] === false) {
    const errRepoLayer = layers?.repo ?? (obj["source"] === "repo" && asStr(obj["path"]) ? asStr(obj["path"]) : void 0);
    const errLayers = errRepoLayer ? { ...layers ?? {}, repo: errRepoLayer } : layers;
    return {
      ...emptyPolicySummary("error", path, asStr(obj["error"]) ?? "\u7B56\u7565\u914D\u7F6E\u9519\u8BEF"),
      ...errLayers ? { layers: errLayers } : {},
      ...hashes ? { hashes } : {}
    };
  }
  const source = obj["source"] === "repo" ? "repo" : obj["source"] === "global" ? "global" : "default";
  return parsePolicyObjectCompat(obj["policy"], source, path, { ...layers ? { layers } : {}, ...fieldSources ? { fieldSources } : {}, ...hashes ? { hashes } : {} });
}
function parseGlobalPolicyPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw;
  if (obj["scope"] !== "global") return null;
  const globalPath = asStr(obj["path"]) ?? "~/.config/owlgate/policy.yaml";
  const hashes = parseLayerHashes(obj["hashes"]) ?? { global: asStr(obj["hash"]), repo: null };
  if (obj["ok"] === false) {
    return {
      ...emptyPolicySummary("error", globalPath, asStr(obj["error"]) ?? "\u5168\u5C40\u7B56\u7565\u914D\u7F6E\u9519\u8BEF"),
      hashes
    };
  }
  const layerObj = obj["layer"] && typeof obj["layer"] === "object" && !Array.isArray(obj["layer"]) ? obj["layer"] : {};
  return mergeScopedPolicyOverlays(layerObj, {}, {
    globalPath,
    repoPath: null,
    globalExists: obj["exists"] === true,
    repoExists: false,
    hashes
  });
}
var isPolicyConflict = (res) => res.output?.error?.code === "POLICY_CONFLICT" || Boolean(res.error?.includes("POLICY_CONFLICT"));
var REMOTE_ROOT_PROBE_TTL_MS = 5 * 60 * 1e3;
var remoteRootProbeCache = /* @__PURE__ */ new Map();
async function buildPairedEnvSnapshot(envName, options) {
  const runRemote = defaultRunRemote(options.ops);
  const listReposMeta = options.ops?.listRepos ? async (e) => ({
    repos: await options.ops.listRepos(e),
    hiddenPaths: [],
    ambiguousNames: [],
    fromWorkspaceFallback: false
  }) : (e) => listPairedEnvReposWithMetaAsync(e, void 0, void 0, {
    ...options.ops?.hostApi ? { hostApi: options.ops.hostApi } : {},
    ...options.ops?.resolveEnvId ? { envId: options.ops.resolveEnvId(e) } : {},
    ...options.ops?.resolveRuntimeId ? { runtimeId: options.ops.resolveRuntimeId(e) } : {}
  });
  const repoDiscovery = await listReposMeta(envName).catch((err) => {
    options.ops?.onDiag?.("warn", "remote.repos", options.hostId, `listRepos failed: ${err instanceof Error ? err.message : String(err)}`);
    return {
      repos: [],
      hiddenPaths: [],
      ambiguousNames: [],
      fromWorkspaceFallback: false
    };
  });
  const repos = repoDiscovery.repos;
  const hiddenPathsRaw = repoDiscovery.hiddenPaths;
  const hiddenPathsSet = new Set(hiddenPathsRaw.map((p) => normRepoPathKey(p)).filter(Boolean));
  const ambiguousNamesSet = new Set(repoDiscovery.ambiguousNames.map((n) => n.toLowerCase()));
  const targetRepo = options.repoRoot ?? options.activeWorkspaceRepo ?? repos[0]?.path ?? null;
  const statusArgs = [
    "status",
    "--all",
    "--include-policy",
    ...targetRepo ? ["--repo-root", targetRepo] : []
  ];
  const statusRes = await runRemote(envName, statusArgs);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (!statusRes.ok || !statusRes.output?.data) {
    const cliMissing = Boolean(statusRes.cliMissing);
    let cliVersion2 = normalizeVersion(asStr(statusRes.output?.data?.["cliVersion"]));
    if (!cliMissing && !cliVersion2 && statusRes.output !== null) {
      const verRes = await runRemote(envName, ["version"]).catch((err) => {
        options.ops?.onDiag?.("warn", "remote.version", options.hostId, `version probe failed: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      });
      if (verRes?.ok && verRes.output?.data) {
        cliVersion2 = normalizeVersion(asStr(verRes.output.data["version"]));
      }
    }
    const cliUpdateAvailable2 = Boolean(cliVersion2 && compareSemver(PLUGIN_VERSION, cliVersion2) > 0);
    const errText = cliUpdateAvailable2 ? `\u8FDC\u7AEF\u4E3B\u673A ${envName} CLI \u7248\u672C\u8FC7\u65E7\uFF08v${cliVersion2}\uFF09\uFF0C\u8BF7\u5347\u7EA7\u81F3 v${PLUGIN_VERSION}\u3002` : statusRes.error ?? `\u65E0\u6CD5\u8FDE\u63A5\u4E3B\u673A ${envName}`;
    const updatedHosts2 = options.hosts.map(
      (h) => h.hostId === options.hostId ? { ...h, reachable: Boolean(cliVersion2) || cliMissing, stale: !cliVersion2 && !cliMissing, errorMessage: errText } : h
    );
    return {
      hostId: options.hostId,
      hosts: updatedHosts2,
      repos,
      ...hiddenPathsRaw.length > 0 ? { hiddenRepoPaths: hiddenPathsRaw } : {},
      repoRoot: targetRepo,
      pluginVersion: PLUGIN_VERSION,
      cliVersion: cliVersion2,
      cliMissing,
      cliUpdateAvailable: cliUpdateAvailable2,
      localCliPath: null,
      connection: `\u914D\u5BF9\u73AF\u5883 ${envName}`,
      presence: "online",
      paused: false,
      hostError: errText,
      reviewers: [],
      oracles: [],
      policy: emptyPolicySummary("default", "policy/default.yaml"),
      dataStale: !cliMissing,
      lastSuccessAt: null,
      refreshedAt: nowIso
    };
  }
  const data = statusRes.output.data;
  const rawReviewers = Array.isArray(data["reviewers"]) ? data["reviewers"] : [];
  const rawOracles = Array.isArray(data["oracles"]) ? data["oracles"] : [];
  let reviewers = rawReviewers.filter((r) => Boolean(r) && typeof r === "object").map(mapRemoteReviewer).filter((r) => r !== null);
  let oracles = rawOracles.filter((o) => Boolean(o) && typeof o === "object").map(mapRemoteOracle).filter((o) => o !== null);
  const needsTokens = options.ops?.hostApi && (reviewers.some((r) => r.status !== "skipped" && r.sessionId && r.totalTokens === null) || oracles.some((o) => o.sessionId && o.totalTokens === null));
  if (needsTokens) {
    try {
      const rawSessions = await Promise.race([
        options.ops.hostApi.call("agent.listSessions", { limit: 200 }),
        new Promise((resolve7) => setTimeout(() => resolve7(null), 1500))
      ]);
      const list = Array.isArray(rawSessions) ? rawSessions : rawSessions && typeof rawSessions === "object" && Array.isArray(rawSessions.sessions) ? rawSessions.sessions : [];
      const tokensBySession = /* @__PURE__ */ new Map();
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const s = item;
        const sid = typeof s["sessionId"] === "string" ? s["sessionId"] : typeof s["id"] === "string" ? s["id"] : "";
        const tok = typeof s["totalTokens"] === "number" && Number.isFinite(s["totalTokens"]) ? s["totalTokens"] : null;
        if (sid && tok !== null && tok > 0) tokensBySession.set(sid, tok);
      }
      if (tokensBySession.size > 0) {
        reviewers = reviewers.map(
          (r) => r.totalTokens === null && r.sessionId && tokensBySession.has(r.sessionId) ? { ...r, totalTokens: tokensBySession.get(r.sessionId) } : r
        );
        oracles = oracles.map(
          (o) => o.totalTokens === null && o.sessionId && tokensBySession.has(o.sessionId) ? { ...o, totalTokens: tokensBySession.get(o.sessionId) } : o
        );
      }
    } catch {
    }
  }
  const presence = data["presence"] === "resting" ? "resting" : "online";
  const paused = data["paused"] === true;
  let cliVersion = normalizeVersion(asStr(data["cliVersion"])) ?? normalizeVersion(options.knownCliVersion);
  let policy = parsePolicyPayload(data["policy"]);
  const globalPolicy = parseGlobalPolicyPayload(data["globalPolicy"]);
  if (!cliVersion) {
    const verRes = await runRemote(envName, ["version"]).catch((err) => {
      options.ops?.onDiag?.("warn", "remote.version", options.hostId, `version probe failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (verRes?.ok && verRes.output?.data) {
      cliVersion = normalizeVersion(asStr(verRes.output.data["version"]));
    }
  }
  const cliUpdateAvailable = Boolean(
    cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0
  );
  const isLegacyV0Cli = Boolean(cliVersion && compareSemver(cliVersion, "1.0.0") < 0);
  const effectiveRepo = targetRepo ?? asStr(data["repoRoot"]) ?? reviewers[0]?.worktreePath ?? null;
  if (!isLegacyV0Cli && !policy && effectiveRepo) {
    const cfgRes = await runRemote(envName, ["config", "show", "--repo-root", effectiveRepo]).catch((err) => {
      options.ops?.onDiag?.("warn", "remote.config", options.hostId, `config show fallback failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (cfgRes?.ok && cfgRes.output?.data) {
      policy = parsePolicyPayload({ ok: true, ...cfgRes.output.data });
    } else if (cfgRes && !cfgRes.ok && cfgRes.error) {
      policy = emptyPolicySummary("error", `${effectiveRepo}/.owlgate/policy.yaml`, cfgRes.error);
    }
  }
  const updatedHosts = options.hosts.map(
    (h) => h.hostId === options.hostId ? { ...h, reachable: true, stale: false, errorMessage: null } : h
  );
  const activeRepoOverride = policy?.layers !== void 0 ? Boolean(policy.layers.repo) : policy?.source === "repo" ? true : void 0;
  const activePolicyRepoPath = policy?.layers?.repo ?? (policy?.source === "repo" ? policy.path : null);
  const normActivePolicy = activePolicyRepoPath ? normRepoPathKey(activePolicyRepoPath) : "";
  const activeInheritsHidden = Boolean(effectiveRepo && normActivePolicy) && Array.from(hiddenPathsSet).some(
    (h) => normActivePolicy === normRepoPathKey(`${h}/.owlgate/policy.yaml`)
  );
  const effectiveHiddenPaths = new Set(hiddenPathsSet);
  const effectiveHiddenRawPaths = [...hiddenPathsRaw];
  const markHiddenPath = (rawPath) => {
    const normP = normRepoPathKey(rawPath);
    if (!normP || effectiveHiddenPaths.has(normP)) return;
    effectiveHiddenPaths.add(normP);
    effectiveHiddenRawPaths.push(rawPath);
  };
  const isStrictSubdirOf = (childPath, parentPath) => {
    const normChild = normRepoPathKey(childPath);
    const normParent = normRepoPathKey(parentPath);
    return Boolean(normChild && normParent) && normChild !== normParent && (normChild.startsWith(`${normParent}/`) || normChild.startsWith(`${normParent}\\`));
  };
  const remoteReportedRepoRoot = "repoRoot" in data ? asStr(data["repoRoot"]) : void 0;
  const activeIsNonGitOrNestedSubdir = (() => {
    if (!effectiveRepo || !("repoRoot" in data)) return false;
    if (data["repoRoot"] === null) return true;
    if (!remoteReportedRepoRoot) return false;
    return isStrictSubdirOf(effectiveRepo, remoteReportedRepoRoot);
  })();
  if (effectiveRepo && (activeInheritsHidden || activeIsNonGitOrNestedSubdir)) {
    markHiddenPath(effectiveRepo);
  }
  if (repoDiscovery.fromWorkspaceFallback && !isLegacyV0Cli && repos.length > 0) {
    const normTarget = targetRepo ? normRepoPathKey(targetRepo) : "";
    const nowMs = Date.now();
    for (const r of repos) {
      const normR = normRepoPathKey(r.path);
      if (effectiveHiddenPaths.has(normR)) continue;
      if (normTarget && normR === normTarget) {
        if (activeIsNonGitOrNestedSubdir) {
          markHiddenPath(r.path);
          remoteRootProbeCache.set(`${options.hostId}\0${normR}`, { valid: false, atMs: nowMs });
        } else if ("repoRoot" in data) {
          remoteRootProbeCache.set(`${options.hostId}\0${normR}`, { valid: true, atMs: nowMs });
        }
        continue;
      }
      const cacheKey = `${options.hostId}\0${normR}`;
      const cached = remoteRootProbeCache.get(cacheKey);
      if (cached && nowMs - cached.atMs < REMOTE_ROOT_PROBE_TTL_MS) {
        if (!cached.valid) markHiddenPath(r.path);
        continue;
      }
      const probe = await runRemote(envName, ["config", "path", "--scope", "repo", "--repo-root", r.path]).catch(
        () => null
      );
      if (!probe || probe.output === null) continue;
      if (!probe.ok || probe.output.ok === false) {
        markHiddenPath(r.path);
        remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs });
        continue;
      }
      const reportedRepoRoot = asStr(probe.output.data?.["repoRoot"]);
      if (reportedRepoRoot) {
        const valid = !isStrictSubdirOf(r.path, reportedRepoRoot);
        if (!valid) markHiddenPath(r.path);
        remoteRootProbeCache.set(cacheKey, { valid, atMs: nowMs });
        continue;
      }
      const reportedPath = asStr(probe.output.data?.["path"]);
      const policyRoot = reportedPath ? reportedPath.replace(/[\\/]\.owlgate[\\/]policy\.yaml$/i, "") : "";
      const isLegacySubdir = Boolean(policyRoot) && isStrictSubdirOf(r.path, policyRoot) && !isNestedWorktreePath(r.path) && !/[\\/]\.worktrees[\\/]/i.test(r.path);
      if (isLegacySubdir) {
        markHiddenPath(r.path);
        remoteRootProbeCache.set(cacheKey, { valid: false, atMs: nowMs });
      } else {
        remoteRootProbeCache.set(cacheKey, { valid: true, atMs: nowMs });
      }
    }
  }
  const reconcileRepo = options.activeWorkspaceRepo ?? effectiveRepo;
  let reconcilePolicyRepoPath = activePolicyRepoPath;
  let reconcileRepoOverride = activeRepoOverride;
  const reconcileAlreadyPrimary = Boolean(
    reconcileRepo && repos.some((r) => normRepoPathKey(r.path) === normRepoPathKey(reconcileRepo))
  );
  if (reconcileRepo && !isLegacyV0Cli && (!effectiveRepo || normRepoPathKey(reconcileRepo) !== normRepoPathKey(effectiveRepo))) {
    if (reconcileAlreadyPrimary) {
      reconcilePolicyRepoPath = null;
      reconcileRepoOverride = void 0;
    } else {
      const activePolRes = await loadRemoteScopedPolicy(envName, "repo", reconcileRepo, options.ops).catch(() => null);
      if (activePolRes?.ok && activePolRes.policy.source !== "error") {
        reconcilePolicyRepoPath = activePolRes.policy.layers?.repo ?? (activePolRes.policy.source === "repo" ? activePolRes.policy.path : null);
        reconcileRepoOverride = activePolRes.policy.layers !== void 0 ? Boolean(activePolRes.policy.layers.repo) : activePolRes.policy.source === "repo" ? true : void 0;
        if (reconcilePolicyRepoPath && Array.from(effectiveHiddenPaths).some(
          (h) => normRepoPathKey(reconcilePolicyRepoPath) === normRepoPathKey(`${h}/.owlgate/policy.yaml`)
        )) {
          markHiddenPath(reconcileRepo);
        }
      } else {
        reconcilePolicyRepoPath = null;
        reconcileRepoOverride = void 0;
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
    effectiveRepos = effectiveRepos.map(
      (r) => normRepoPathKey(r.path) === normEff && r.hasOverride === void 0 ? { ...r, hasOverride: activeRepoOverride } : r
    );
  }
  return {
    hostId: options.hostId,
    hosts: updatedHosts,
    repos: effectiveRepos,
    ...effectiveHiddenRawPaths.length > 0 ? { hiddenRepoPaths: effectiveHiddenRawPaths } : {},
    repoRoot: effectiveRepo,
    pluginVersion: PLUGIN_VERSION,
    cliVersion,
    cliMissing: false,
    cliUpdateAvailable,
    localCliPath: null,
    connection: `\u914D\u5BF9\u73AF\u5883 ${envName}`,
    presence,
    paused,
    hostError: isLegacyV0Cli ? `\u8FDC\u7AEF\u4E3B\u673A ${envName} CLI \u7248\u672C\u4E3A v${cliVersion}\uFF08v0\uFF09\uFF0C\u8BF7\u5347\u7EA7\u81F3 v${PLUGIN_VERSION} \u4EE5\u542F\u7528 v1 \u9762\u677F\u3002` : null,
    reviewers,
    oracles,
    policy: policy ?? emptyPolicySummary("default", "policy/default.yaml"),
    ...globalPolicy ? { globalPolicy } : {},
    dataStale: false,
    lastSuccessAt: nowIso,
    refreshedAt: nowIso
  };
}
var ROLE_CROSS_FAMILY_MIN_CLI_VERSION = "1.3.0";
var LAYERED_POLICY_MIN_CLI_VERSION = "1.5.0";
function toLegacyPolicyPatch(patch, envName, cliVersion) {
  if (patch.cross_family?.oracle !== void 0) {
    return { ok: false, error: `\u8FDC\u7AEF ${envName} CLI\uFF08v${cliVersion}\uFF09\u4E0D\u652F\u6301 Oracle \u8DE8\u5BB6\u65CF\u7B56\u7565\uFF0C\u8BF7\u5728\u300C\u7CFB\u7EDF\u300D\u9875\u5347\u7EA7 CLI \u81F3 ${ROLE_CROSS_FAMILY_MIN_CLI_VERSION}+\u3002` };
  }
  const hasDisabled = [...patch.roles?.oracle ?? [], ...patch.roles?.reviewer ?? []].some((c) => c.enabled === false);
  if (hasDisabled) {
    return { ok: false, error: `\u8FDC\u7AEF ${envName} CLI\uFF08v${cliVersion}\uFF09\u4E0D\u652F\u6301\u505C\u7528\u5019\u9009\u6A21\u578B\uFF0C\u8BF7\u5728\u300C\u7CFB\u7EDF\u300D\u9875\u5347\u7EA7 CLI \u81F3 ${ROLE_CROSS_FAMILY_MIN_CLI_VERSION}+\u3002` };
  }
  const nextReview = patch.cross_family?.reviewer ? { ...patch.review ?? {}, reviewer_family: patch.cross_family.reviewer } : patch.review;
  const legacyPatch = {
    ...patch.enforce !== void 0 ? { enforce: patch.enforce } : {},
    ...patch.roles ? {
      roles: {
        ...patch.roles.oracle ? { oracle: patch.roles.oracle.map(({ enabled: _e, ...c }) => c) } : {},
        ...patch.roles.reviewer ? { reviewer: patch.roles.reviewer.map(({ enabled: _e, ...c }) => c) } : {}
      }
    } : {},
    ...nextReview ? { review: nextReview } : {}
  };
  return { ok: true, patch: legacyPatch };
}
async function loadRemoteScopedPolicy(envName, scope, repoRoot, ops = {}) {
  const args = scope === "global" ? ["config", "show", "--scope", "global"] : ["config", "show", "--scope", "effective", ...repoRoot ? ["--repo-root", repoRoot] : []];
  const res = await defaultRunRemote(ops)(envName, args);
  if (!res.ok || !res.output?.data) {
    const err = res.error ?? `\u8FDC\u7AEF ${envName} \u8BFB\u53D6\u7B56\u7565\u5931\u8D25`;
    return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
  }
  const d = res.output.data;
  if (scope === "global") {
    const parsedGlobal = parseGlobalPolicyPayload(d);
    if (!parsedGlobal) {
      const err = `\u8FDC\u7AEF ${envName} CLI \u7248\u672C\u8FC7\u65E7\uFF0C\u4E0D\u652F\u6301\u5168\u5C40\u9ED8\u8BA4\u7B56\u7565\uFF0C\u8BF7\u5728\u300C\u7CFB\u7EDF\u300D\u9875\u5347\u7EA7 CLI \u81F3 ${LAYERED_POLICY_MIN_CLI_VERSION}+\u3002`;
      return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
    }
    return { ok: parsedGlobal.source !== "error", policy: parsedGlobal, ...parsedGlobal.error ? { error: parsedGlobal.error } : {} };
  }
  const parsed = parsePolicyPayload({ ok: true, ...d });
  return parsed ? { ok: true, policy: parsed } : { ok: false, policy: emptyPolicySummary("error", "", `\u8FDC\u7AEF ${envName} \u8FD4\u56DE\u7684\u7B56\u7565\u683C\u5F0F\u65E0\u6CD5\u89E3\u6790`), error: `\u8FDC\u7AEF ${envName} \u8FD4\u56DE\u7684\u7B56\u7565\u683C\u5F0F\u65E0\u6CD5\u89E3\u6790` };
}
var REMOTE_TARGET_CONFLICT_MESSAGE = "\u7B56\u7565\u76EE\u6807\u6587\u4EF6\u5DF2\u53D8\u66F4\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6\u5F53\u524D\u6709\u6548\u7B56\u7565";
async function verifyRemoteExpectedRepoPath(envName, repoRoot, expectPath, ops) {
  if (!repoRoot || !expectPath?.trim()) return { ok: true };
  const probe = await defaultRunRemote(ops)(envName, ["config", "path", "--scope", "repo", "--repo-root", repoRoot]).catch(() => null);
  if (!probe || !probe.ok || !probe.output?.data) return { ok: true };
  const actualPath = asStr(probe.output.data["path"]);
  if (actualPath && normRepoPathKey(actualPath) !== normRepoPathKey(expectPath)) {
    return { ok: false, conflict: true, error: REMOTE_TARGET_CONFLICT_MESSAGE };
  }
  return { ok: true };
}
async function runRemoteConfigMutation(envName, args, failMsg, ops) {
  const res = await defaultRunRemote(ops)(envName, args);
  return res.ok ? { ok: true } : isPolicyConflict(res) ? {
    ok: false,
    conflict: true,
    error: res.error?.includes("Policy target changed") ? REMOTE_TARGET_CONFLICT_MESSAGE : "\u6587\u4EF6\u5DF2\u88AB\u5176\u4ED6\u5730\u65B9\u4FEE\u6539\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6"
  } : { ok: false, error: res.error ?? failMsg };
}
async function saveRemotePolicyPatch(envName, repoRoot, patch, ops = {}, scopeOpts = {}) {
  const scope = scopeOpts.scope ?? "repo";
  if (scope === "repo" && scopeOpts.expectPath) {
    const check = await verifyRemoteExpectedRepoPath(envName, repoRoot, scopeOpts.expectPath, ops);
    if (!check.ok) return check;
  }
  return runRemoteConfigMutation(envName, ["config", "set", ...scopeOpts.scope ? ["--scope", scope] : [], ...scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : [], ...scopeOpts.expectHash ? ["--expect-hash", scopeOpts.expectHash] : [], ...scope === "repo" && scopeOpts.expectPath ? ["--expect-path", scopeOpts.expectPath] : [], "--patch", JSON.stringify(patch)], `\u8FDC\u7AEF ${envName} \u4FDD\u5B58\u7B56\u7565\u5931\u8D25`, ops);
}
async function unsetRemotePolicyKeys(envName, scope, repoRoot, keys, expectHash, ops = {}, expectPath) {
  if (scope === "repo" && expectPath) {
    const check = await verifyRemoteExpectedRepoPath(envName, repoRoot, expectPath, ops);
    if (!check.ok) return check;
  }
  return runRemoteConfigMutation(envName, ["config", "unset", "--scope", scope, ...scope === "repo" && repoRoot ? ["--repo-root", repoRoot] : [], ...expectHash ? ["--expect-hash", expectHash] : [], ...scope === "repo" && expectPath ? ["--expect-path", expectPath] : [], ...keys], `\u8FDC\u7AEF ${envName} \u6062\u590D\u7EE7\u627F\u5931\u8D25`, ops);
}
async function promoteRemotePolicyKeys(envName, repoRoot, keys, expectHashes, ops = {}) {
  if (expectHashes.repoPath) {
    const check = await verifyRemoteExpectedRepoPath(envName, repoRoot, expectHashes.repoPath, ops);
    if (!check.ok) return check;
  }
  return runRemoteConfigMutation(envName, ["config", "promote", "--repo-root", repoRoot, ...expectHashes.repo ? ["--expect-repo-hash", expectHashes.repo] : [], ...expectHashes.global ? ["--expect-global-hash", expectHashes.global] : [], ...expectHashes.repoPath ? ["--expect-repo-path", expectHashes.repoPath] : [], ...keys], `\u8FDC\u7AEF ${envName} \u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u5931\u8D25`, ops);
}
async function runRemotePolicyTest(envName, repoRoot, ops = {}) {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, ["policy", "test", "--repo-root", repoRoot]);
  if (!res.ok || !res.output?.data) {
    return { ok: false, error: res.error ?? `\u8FDC\u7AEF ${envName} \u7B56\u7565\u8BD5\u8DD1\u5931\u8D25` };
  }
  const d = res.output.data;
  return {
    ok: true,
    ...typeof d["action"] === "string" ? { action: d["action"] } : {},
    ...typeof d["ruleIndex"] === "number" || d["ruleIndex"] === null ? { ruleIndex: d["ruleIndex"] } : {},
    ...typeof d["reason"] === "string" ? { reason: d["reason"] } : {},
    ...typeof d["agent"] === "string" ? { agent: d["agent"] } : {},
    ...typeof d["model"] === "string" ? { model: d["model"] } : {},
    ...typeof d["effort"] === "string" ? { effort: d["effort"] } : {},
    ...typeof d["family"] === "string" ? { family: d["family"] } : {},
    ...typeof d["crossFamily"] === "boolean" || d["crossFamily"] === null ? { crossFamily: d["crossFamily"] } : {}
  };
}
async function setRemotePresence(envName, mode, ops = {}) {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, ["presence", mode]);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "\u5207\u6362\u6258\u7BA1\u72B6\u6001\u5931\u8D25" };
}
async function setRemotePaused(envName, paused, ops = {}) {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, [paused ? "pause" : "resume"]);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "\u5207\u6362\u6682\u505C\u72B6\u6001\u5931\u8D25" };
}
async function installRemoteCli(envName, ops = {}) {
  const install = ops.installCli ?? ((e) => installCliOnPairedEnv(e));
  return install(envName);
}
var VALID_GUIDANCE_STATES = /* @__PURE__ */ new Set([
  "active",
  "paused_by_switch",
  "not_installed",
  "partial",
  "needs_trust",
  "disabled_by_user",
  "unsupported"
]);
function parseGuidanceStatusData(data) {
  if (typeof data["enabled"] !== "boolean" || !Array.isArray(data["agents"])) return null;
  const agents = [];
  for (const item of data["agents"]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item;
    const id = typeof o["id"] === "string" ? o["id"] : null;
    const name = typeof o["name"] === "string" ? o["name"] : id;
    const rawState = typeof o["state"] === "string" ? o["state"] : "";
    if (!id || !name || !VALID_GUIDANCE_STATES.has(rawState)) continue;
    const configPaths = Array.isArray(o["configPaths"]) ? o["configPaths"].filter((p) => Boolean(p) && typeof p === "object").map((p) => ({
      path: typeof p["path"] === "string" ? p["path"] : "",
      installed: p["installed"] === true,
      ...typeof p["trusted"] === "boolean" ? { trusted: p["trusted"] } : {},
      ...p["disabled"] === true ? { disabled: true } : {}
    })).filter((p) => p.path.length > 0) : [];
    agents.push({
      id,
      name,
      supported: o["supported"] === true,
      state: rawState,
      reason: typeof o["reason"] === "string" ? o["reason"] : "",
      actionHint: typeof o["actionHint"] === "string" ? o["actionHint"] : null,
      configPaths
    });
  }
  return { enabled: data["enabled"], agents };
}
function formatRemoteGuidanceError(envName, res, fallback) {
  const code = res.output?.error?.code;
  const msg = res.output?.error?.message ?? res.error ?? "";
  if (code === "UNKNOWN_COMMAND" || msg.includes('\u672A\u77E5\u547D\u4EE4 "guidance"')) {
    return `\u8FDC\u7AEF ${envName} CLI \u7248\u672C\u8FC7\u65E7\uFF0C\u8BF7\u5148\u5728\u4E0B\u65B9\u5347\u7EA7 CLI \u540E\u4F7F\u7528 Agent \u81EA\u52A8\u63D0\u9192\u3002`;
  }
  return msg || fallback;
}
async function loadRemoteGuidanceStatus(envName, ops = {}) {
  const runRemote = defaultRunRemote(ops);
  const res = await runRemote(envName, ["guidance", "status"]);
  if (!res.ok || !res.output?.data) {
    return { ok: false, error: formatRemoteGuidanceError(envName, res, `\u8BFB\u53D6\u8FDC\u7AEF ${envName} \u81EA\u52A8\u63D0\u9192\u72B6\u6001\u5931\u8D25`) };
  }
  const parsed = parseGuidanceStatusData(res.output.data);
  if (!parsed) {
    return { ok: false, error: `\u8FDC\u7AEF ${envName} \u8FD4\u56DE\u7684\u81EA\u52A8\u63D0\u9192\u72B6\u6001\u683C\u5F0F\u65E0\u6CD5\u89E3\u6790` };
  }
  return { ok: true, status: parsed };
}
async function runRemoteGuidanceAction(envName, action, agent, ops = {}) {
  const runRemote = defaultRunRemote(ops);
  const args = ["guidance", action, ...agent ? ["--agent", agent] : []];
  const res = await runRemote(envName, args);
  if (!res.ok || !res.output?.data) {
    return { ok: false, error: formatRemoteGuidanceError(envName, res, `\u8FDC\u7AEF ${envName} \u6267\u884C guidance ${action} \u5931\u8D25`) };
  }
  const parsed = parseGuidanceStatusData(res.output.data);
  const warnings = Array.isArray(res.output.warnings) ? res.output.warnings.filter((w) => typeof w === "string") : [];
  const codexTrust = parseCodexTrustReceipt(res.output.data["codexTrust"]);
  return {
    ok: true,
    ...parsed ? { status: parsed } : {},
    ...warnings.length > 0 ? { warnings } : {},
    ...codexTrust ? { codexTrust } : {}
  };
}

// src/apps/plugin/worker.ts
var ACTIVE_HOST_STORAGE_KEY = "activeHost";
var DIAG_LOGS_STORAGE_KEY = "diagnosticLogs";
var SNAPSHOT_CACHE_STORAGE_KEY = "snapshotCache:v1";
var MODEL_CACHE_STORAGE_KEY = "modelCache:v1";
var PERSISTED_CACHE_MAX_HOSTS = 12;
var PERSISTED_SNAPSHOT_MAX_ITEMS = 50;
var DIAG_COPY_MAX_CHARS = 256e3;
var MODEL_CACHE_TTL_MS = 10 * 6e4;
var FAILURE_COOLDOWN_MS = 6e4;
var MAX_FAILURE_BACKOFF_MS = 5 * 6e4;
function buildHostOptions(entries, activeHostId) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (host) => {
    if (seen.has(host.hostId)) return;
    seen.add(host.hostId);
    out.push(host);
  };
  const localEntry = entries.find((e) => e.hostId === "local");
  add({
    hostId: "local",
    label: localEntry?.label ?? "\u672C\u5730",
    kind: "local",
    reachable: true,
    stale: false,
    platform: localEntry?.platform ?? process.platform
  });
  for (const e of entries) {
    if (e.hostId === "local") continue;
    add({
      hostId: e.hostId,
      label: e.label,
      kind: "environment",
      reachable: true,
      stale: false,
      ...e.platform ? { platform: e.platform } : {}
    });
  }
  if (activeHostId !== "local" && !seen.has(activeHostId)) {
    add({
      hostId: activeHostId,
      label: hostKeyLabel(activeHostId),
      kind: "environment",
      reachable: true,
      stale: false
    });
  }
  return out;
}
function createPluginWorker(deps = {}) {
  return (orca) => {
    activateSyncTerminals();
    const workspacePathById = /* @__PURE__ */ new Map();
    const workspaceHostById = /* @__PURE__ */ new Map();
    const envIdByName = /* @__PURE__ */ new Map();
    const runtimeIdByName = /* @__PURE__ */ new Map();
    const discoveredEnvNames = /* @__PURE__ */ new Set();
    const repoOverrideByHost = /* @__PURE__ */ new Map();
    const selectedRepoByHost = /* @__PURE__ */ new Map();
    const activeWorkspaceByHost = /* @__PURE__ */ new Map();
    const modelCacheByHost = /* @__PURE__ */ new Map();
    const lastSnapshotByHost = /* @__PURE__ */ new Map();
    const lastGoodSnapshotByHost = /* @__PURE__ */ new Map();
    const lastGoodByHostRepo = /* @__PURE__ */ new Map();
    const inFlightSnapshot = /* @__PURE__ */ new Map();
    const inFlightModels = /* @__PURE__ */ new Map();
    const hostFetchSeq = /* @__PURE__ */ new Map();
    const hostBackoff = /* @__PURE__ */ new Map();
    const diagBuffer = new DiagnosticRingBuffer(150);
    const timingTracker = new HostTimingTracker(20);
    const hostPlatformById = /* @__PURE__ */ new Map();
    const execDiagSeqByHost = /* @__PURE__ */ new Map();
    let diagHydrated = false;
    let cacheHydratePromise = null;
    let snapshotPersistChain = Promise.resolve();
    let modelPersistChain = Promise.resolve();
    let latestRemoteVersion = null;
    let activeHostId = "local";
    const nowFn = deps.now ?? Date.now;
    const discoverHostsFn = deps.discoverHosts ?? ((opts) => discoverOrcaCliHostsAsync(void 0, opts));
    const listModelsFn = deps.listModels ?? ((env) => listModelsViaOrca(env, void 0, void 0, {
      hostApi: orca.host,
      envId: env ? envIdByName.get(env.toLowerCase()) ?? null : null,
      runtimeId: env ? runtimeIdByName.get(env.toLowerCase()) ?? null : null
    }));
    const installLocalCliFn = deps.installLocalCli ?? (() => ensureLocalCliAutoInstalled());
    const fetchLatestTagFn = deps.fetchLatestReleaseTag ?? (() => fetchLatestReleaseTag());
    const copyClipboardFn = deps.copyToClipboard ?? ((text) => copyToSystemClipboard(text));
    const compactSnapshotForStorage = (snap) => ({
      ...snap,
      reviewers: snap.reviewers.slice(0, PERSISTED_SNAPSHOT_MAX_ITEMS),
      oracles: snap.oracles.slice(0, PERSISTED_SNAPSHOT_MAX_ITEMS)
    });
    const persistSnapshotCache = () => {
      snapshotPersistChain = snapshotPersistChain.then(() => ensureCacheHydrated()).then(async () => {
        const out = {};
        let count = 0;
        for (const [hostId, snap] of lastGoodSnapshotByHost.entries()) {
          if (count >= PERSISTED_CACHE_MAX_HOSTS) break;
          out[hostId] = compactSnapshotForStorage(snap);
          count += 1;
        }
        await orca.storage.set(SNAPSHOT_CACHE_STORAGE_KEY, out);
      }).catch(() => {
      });
    };
    const persistModelCache = () => {
      modelPersistChain = modelPersistChain.then(() => ensureCacheHydrated()).then(async () => {
        const out = {};
        let count = 0;
        for (const [hostId, entry] of modelCacheByHost.entries()) {
          if (count >= PERSISTED_CACHE_MAX_HOSTS) break;
          if (entry.models.length === 0 && (entry.error || entry.warnings && entry.warnings.length > 0)) continue;
          out[hostId] = entry;
          count += 1;
        }
        await orca.storage.set(MODEL_CACHE_STORAGE_KEY, out);
      }).catch(() => {
      });
    };
    const ensureCacheHydrated = () => {
      if (cacheHydratePromise) return cacheHydratePromise;
      cacheHydratePromise = (async () => {
        try {
          const [storedSnaps, storedModels] = await Promise.all([
            orca.storage.get(SNAPSHOT_CACHE_STORAGE_KEY).catch(() => null),
            orca.storage.get(MODEL_CACHE_STORAGE_KEY).catch(() => null)
          ]);
          if (storedSnaps && typeof storedSnaps === "object" && !Array.isArray(storedSnaps)) {
            for (const [hostId, raw] of Object.entries(storedSnaps)) {
              if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
              const snap = raw;
              if (typeof snap.hostId !== "string" || typeof snap.refreshedAt !== "string" || !snap.policy || typeof snap.policy !== "object" || !Array.isArray(snap.reviewers) || !Array.isArray(snap.oracles) || !Array.isArray(snap.hosts) || !Array.isArray(snap.repos)) {
                continue;
              }
              const typed = snap;
              if (!lastSnapshotByHost.has(hostId)) lastSnapshotByHost.set(hostId, typed);
              if (!lastGoodSnapshotByHost.has(hostId)) lastGoodSnapshotByHost.set(hostId, typed);
              if (typed.repoRoot) {
                const key = `${hostId}\0${typed.repoRoot}`;
                if (!lastGoodByHostRepo.has(key)) lastGoodByHostRepo.set(key, typed);
              }
            }
          }
          if (storedModels && typeof storedModels === "object" && !Array.isArray(storedModels)) {
            for (const [hostId, raw] of Object.entries(storedModels)) {
              if (!raw || typeof raw !== "object" || Array.isArray(raw) || modelCacheByHost.has(hostId)) continue;
              const entry = raw;
              if (typeof entry.atMs !== "number" || !Array.isArray(entry.models)) continue;
              const warnings = Array.isArray(entry.warnings) ? entry.warnings.filter((w) => typeof w === "string") : void 0;
              const error = typeof entry.error === "string" ? entry.error : void 0;
              modelCacheByHost.set(hostId, {
                atMs: entry.atMs,
                ttlMs: typeof entry.ttlMs === "number" ? entry.ttlMs : MODEL_CACHE_TTL_MS,
                models: entry.models,
                ...warnings && warnings.length > 0 ? { warnings } : {},
                ...error ? { error } : {}
              });
            }
          }
        } catch {
        }
      })();
      return cacheHydratePromise;
    };
    const computeModelCacheTtlMs = (res) => {
      const hasWarn = Boolean(res.error || res.warnings && res.warnings.length > 0);
      if (res.models.length === 0) return hasWarn ? 0 : 15e3;
      return hasWarn ? 6e4 : MODEL_CACHE_TTL_MS;
    };
    const storeModelCache = (targetHost, res) => {
      modelCacheByHost.set(targetHost, {
        atMs: nowFn(),
        ttlMs: computeModelCacheTtlMs(res),
        models: res.models,
        ...res.warnings && res.warnings.length > 0 ? { warnings: res.warnings } : {},
        ...res.error ? { error: res.error } : {}
      });
      if (res.models.length > 0 || !(res.error || res.warnings && res.warnings.length > 0)) {
        persistModelCache();
      }
    };
    const ensureDiagHydrated = async () => {
      if (diagHydrated) return;
      diagHydrated = true;
      try {
        const stored = await orca.storage.get(DIAG_LOGS_STORAGE_KEY);
        if (Array.isArray(stored)) {
          diagBuffer.seed(stored);
        }
      } catch {
      }
    };
    const logDiag = (entry) => {
      diagBuffer.record({ source: entry.source ?? "worker", ...entry });
      void orca.storage.set(DIAG_LOGS_STORAGE_KEY, diagBuffer.list()).catch(() => {
      });
    };
    const describeHostConnection = (hostId) => {
      const parsed = parseHostKey(hostId);
      return parsed.kind === "paired" ? `\u914D\u5BF9\u73AF\u5883 ${parsed.envName}` : "\u672C\u673A CLI";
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
      const fallbackOk = stats.lastOkAt === null && snap && !snap.dataStale && !snap.hostError ? Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) : Number.NaN;
      return {
        ...stats,
        lastOkAt: stats.lastOkAt ?? (Number.isFinite(fallbackOk) ? fallbackOk : null),
        lastError: snap && !snap.dataStale && !snap.hostError ? null : stats.lastError ?? snap?.hostError ?? null
      };
    };
    const buildModelCatalogSummary = (hostId) => {
      const cached = modelCacheByHost.get(hostId);
      return cached ? { count: cached.models.length, fetchedAt: cached.atMs, warningCount: cached.warnings?.length ?? (cached.error ? 1 : 0) } : { count: 0, fetchedAt: null, warningCount: 0 };
    };
    const recordRepoOverrideFromPolicy = (hostId, repoRoot, pol) => {
      if (!repoRoot || !pol) return;
      const hasOv = pol.layers !== void 0 ? Boolean(pol.layers.repo) : pol.source === "repo" ? true : void 0;
      if (hasOv === void 0) return;
      let m = repoOverrideByHost.get(hostId);
      if (!m) {
        m = /* @__PURE__ */ new Map();
        repoOverrideByHost.set(hostId, m);
      }
      m.set(repoRoot, hasOv);
    };
    const decorateSnapshot = (snap, persist = true) => {
      recordRepoOverrideFromPolicy(snap.hostId, snap.repoRoot, snap.policy);
      const ovMap = repoOverrideByHost.get(snap.hostId);
      const repos = ovMap ? snap.repos.map((r) => r.hasOverride === void 0 && ovMap.has(r.path) ? { ...r, hasOverride: ovMap.get(r.path) } : r) : snap.repos;
      const latestVersion = latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0 ? latestRemoteVersion : PLUGIN_VERSION;
      const cliUpdateAvailable = snap.cliUpdateAvailable || Boolean(snap.cliVersion && compareSemver(PLUGIN_VERSION, snap.cliVersion) > 0);
      const decorated = {
        ...snap,
        repos,
        latestCliVersion: latestVersion,
        cliUpdateAvailable,
        localCliPath: snap.localCliPath ?? (snap.hostId === "local" ? resolveLocalCliPath() : null),
        connection: snap.connection ?? describeHostConnection(snap.hostId),
        connectionStats: buildConnectionStats(snap.hostId, snap.hosts, snap),
        modelCatalog: buildModelCatalogSummary(snap.hostId)
      };
      if (persist) {
        lastSnapshotByHost.set(decorated.hostId, decorated);
        const hostEntry = decorated.hosts.find((h) => h.hostId === decorated.hostId);
        if (!decorated.dataStale && !hostEntry?.stale && !decorated.cliMissing) {
          lastGoodSnapshotByHost.set(decorated.hostId, decorated);
          if (decorated.repoRoot) {
            lastGoodByHostRepo.set(`${decorated.hostId}\0${decorated.repoRoot}`, decorated);
          }
          persistSnapshotCache();
        }
      }
      return decorated;
    };
    const effectiveRemoteOps = {
      ...deps.remoteOps,
      hostApi: deps.remoteOps?.hostApi ?? orca.host,
      resolveEnvId: deps.remoteOps?.resolveEnvId ?? ((envName) => envIdByName.get(envName.toLowerCase()) ?? null),
      resolveRuntimeId: deps.remoteOps?.resolveRuntimeId ?? ((envName) => runtimeIdByName.get(envName.toLowerCase()) ?? null),
      onDiag: (level, event, hostId, detail) => {
        deps.remoteOps?.onDiag?.(level, event, hostId, detail);
        logDiag({ level, event, hostId, detail });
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
    const refreshWorkspaceIndex = async () => {
      try {
        const listed = await orca.host.call("workspace.list", {});
        for (const ws of listed?.workspaces ?? []) {
          if (ws?.id && ws.path) {
            workspacePathById.set(ws.id, ws.path);
          }
          if (ws?.id) {
            workspaceHostById.set(ws.id, ws.hostId?.trim() || "local");
          }
        }
      } catch (err) {
        logDiag({ level: "warn", event: "workspace.list", hostId: "local", detail: err instanceof Error ? err.message : String(err) });
      }
    };
    const canonicalizeWorkspaceHost = (rawHostId, entries) => {
      const raw = (rawHostId ?? "").trim();
      if (!raw || raw === "local") return "local";
      if (raw.startsWith("env:")) {
        const name = raw.slice("env:".length);
        const exact = entries.find((e) => e.hostId === raw);
        if (exact) return exact.hostId;
        const ci = entries.find(
          (e) => e.kind === "environment" && e.envName?.toLowerCase() === name.toLowerCase()
        );
        return ci?.hostId ?? raw;
      }
      const idToken = raw.startsWith("runtime:") ? raw.slice("runtime:".length) : raw;
      const byExactId = entries.find(
        (e) => e.kind === "environment" && (Boolean(e.runtimeId) && e.runtimeId === idToken || Boolean(e.envId) && e.envId === idToken)
      );
      if (byExactId) return byExactId.hostId;
      const byEnvName = entries.find(
        (e) => e.kind === "environment" && e.envName?.toLowerCase() === idToken.toLowerCase()
      );
      if (byEnvName) return byEnvName.hostId;
      return "local";
    };
    const indexDiscoveredHostIds = (entries) => {
      for (const h of entries) {
        if (h.kind === "environment" && h.envName) {
          const key = h.envName.toLowerCase();
          discoveredEnvNames.add(key);
          if (h.envId) envIdByName.set(key, h.envId);
          if (h.runtimeId) runtimeIdByName.set(key, h.runtimeId);
        }
      }
    };
    const ensurePairedHostIdentity = async (parsed) => {
      if (parsed.kind !== "paired") return;
      const key = parsed.envName.toLowerCase();
      if (!runtimeIdByName.has(key) && !discoveredEnvNames.has(key)) {
        await loadHosts(false);
      }
    };
    const resolveActiveWorkspaceHost = async (preloadedHosts) => {
      try {
        const ctx = await orca.host.call("workspace.readContext", {});
        const wsId = ctx?.workspaceId?.trim() || null;
        if (!wsId) {
          return { hostId: activeHostId, workspaceId: null, repoRoot: null };
        }
        if (!workspaceHostById.has(wsId) || !workspacePathById.has(wsId)) {
          await refreshWorkspaceIndex();
        }
        const hostEntries = preloadedHosts ?? (await discoverHostsFn({ force: false }).catch(() => ({
          hosts: []
        }))).hosts;
        if (!preloadedHosts) indexDiscoveredHostIds(hostEntries);
        const rawHost = workspaceHostById.get(wsId) ?? (wsId.includes("|") ? wsId.slice(0, wsId.indexOf("|")) : null) ?? (wsId.includes("::") ? wsId.slice(0, wsId.indexOf("::")) : null);
        const resolvedHost = canonicalizeWorkspaceHost(rawHost, hostEntries);
        const sep = wsId.indexOf("::");
        const repoRoot = workspacePathById.get(wsId) ?? (sep !== -1 && wsId.slice(sep + 2) ? wsId.slice(sep + 2) : null);
        if (repoRoot) {
          activeWorkspaceByHost.set(resolvedHost, repoRoot);
        }
        return { hostId: resolvedHost, workspaceId: wsId, repoRoot };
      } catch {
        return { hostId: activeHostId, workspaceId: null, repoRoot: null };
      }
    };
    const resolveCurrentRepoRoot = async () => {
      const wsHost = await resolveActiveWorkspaceHost();
      return wsHost.hostId === "local" ? wsHost.repoRoot : null;
    };
    const loadHostsWithEntries = async (force = false) => {
      try {
        const discovered = await discoverHostsFn({ force });
        indexDiscoveredHostIds(discovered.hosts);
        return { hosts: buildHostOptions(discovered.hosts, activeHostId), entries: discovered.hosts };
      } catch (err) {
        logDiag({ level: "warn", event: "hosts.discover", hostId: "local", detail: err instanceof Error ? err.message : String(err) });
        return { hosts: buildHostOptions([], activeHostId), entries: [] };
      }
    };
    const loadHosts = async (force = false) => (await loadHostsWithEntries(force)).hosts;
    const retainLastGoodOnFailure = (targetHost, requestedRepo, rawSnap, errText) => {
      const prevGood = lastGoodSnapshotByHost.get(targetHost);
      if (!prevGood || rawSnap.cliMissing) return rawSnap;
      const repoMatch = requestedRepo && prevGood.repoRoot !== requestedRepo ? lastGoodByHostRepo.get(`${targetHost}\0${requestedRepo}`) : prevGood;
      return {
        ...prevGood,
        repoRoot: requestedRepo ?? prevGood.repoRoot,
        policy: repoMatch ? repoMatch.policy : rawSnap.policy,
        hosts: rawSnap.hosts,
        cliVersion: rawSnap.cliVersion ?? prevGood.cliVersion,
        cliMissing: rawSnap.cliMissing,
        cliUpdateAvailable: rawSnap.cliVersion !== null ? rawSnap.cliUpdateAvailable : prevGood.cliUpdateAvailable,
        latestCliVersion: rawSnap.latestCliVersion ?? prevGood.latestCliVersion ?? null,
        hostError: errText,
        dataStale: true,
        lastSuccessAt: prevGood.lastSuccessAt ?? prevGood.refreshedAt
      };
    };
    const fetchSnapshotForHost = async (targetHost, parsed, req, fetchSeq) => {
      const { hosts, entries: hostEntries } = await loadHostsWithEntries(false);
      const startedAt = nowFn();
      if (parsed.kind === "local") {
        const wsHost2 = await resolveActiveWorkspaceHost(hostEntries);
        const liveLocalWorkspace = wsHost2.hostId === "local" ? wsHost2.repoRoot : null;
        if (liveLocalWorkspace) {
          activeWorkspaceByHost.set("local", liveLocalWorkspace);
        }
        const activeWorkspaceRepo2 = liveLocalWorkspace ?? activeWorkspaceByHost.get("local") ?? req.repoRoot ?? selectedRepoByHost.get("local") ?? null;
        const repoRoot2 = req.repoRoot ?? liveLocalWorkspace ?? activeWorkspaceByHost.get("local") ?? selectedRepoByHost.get("local") ?? null;
        const rawLocal = await buildV1PanelSnapshot(orca, {
          repoRoot: repoRoot2,
          activeWorkspaceRepo: activeWorkspaceRepo2,
          hosts,
          ...deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}
        });
        const snap2 = decorateSnapshot(
          {
            ...rawLocal,
            policy: loadLocalScopedPolicy(rawLocal.repoRoot ? "repo" : "global", rawLocal.repoRoot),
            globalPolicy: loadLocalScopedPolicy("global", null)
          },
          hostFetchSeq.get(targetHost) === fetchSeq
        );
        logDiag({
          level: snap2.policy.error ? "warn" : "info",
          event: "v1.snapshot",
          hostId: targetHost,
          durationMs: nowFn() - startedAt,
          detail: `reviewers=${snap2.reviewers.length} oracles=${snap2.oracles.length} repo=${snap2.repoRoot ?? "none"}${snap2.policy.error ? ` policyErr=${snap2.policy.error}` : ""}`
        });
        return snap2;
      }
      const wsHost = await resolveActiveWorkspaceHost(hostEntries);
      if (wsHost.hostId === targetHost && wsHost.repoRoot) {
        activeWorkspaceByHost.set(targetHost, wsHost.repoRoot);
      } else if (!activeWorkspaceByHost.has(targetHost) && req.repoRoot) {
        activeWorkspaceByHost.set(targetHost, req.repoRoot);
      }
      const activeWorkspaceRepo = activeWorkspaceByHost.get(targetHost) ?? req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const repoRoot = req.repoRoot ?? activeWorkspaceRepo ?? selectedRepoByHost.get(targetHost) ?? null;
      const knownCliVersion = lastSnapshotByHost.get(targetHost)?.cliVersion ?? lastGoodSnapshotByHost.get(targetHost)?.cliVersion ?? null;
      const rawSnap = await buildPairedEnvSnapshot(parsed.envName, {
        hostId: targetHost,
        hosts,
        repoRoot,
        activeWorkspaceRepo,
        knownCliVersion,
        ops: effectiveRemoteOps
      });
      const isLatest = hostFetchSeq.get(targetHost) === fetchSeq;
      const hostEntry = rawSnap.hosts.find((h) => h.hostId === targetHost);
      const failed = Boolean(rawSnap.dataStale || hostEntry?.stale && rawSnap.hostError);
      let snap;
      if (failed) {
        const errText = rawSnap.hostError ?? `\u65E0\u6CD5\u8FDE\u63A5\u4E3B\u673A ${parsed.envName}`;
        const reachableLegacyCli = Boolean(rawSnap.cliUpdateAvailable && hostEntry?.reachable && !hostEntry.stale);
        if (isLatest) {
          const fails = (hostBackoff.get(targetHost)?.consecutiveFailures ?? 0) + 1;
          hostBackoff.set(targetHost, {
            consecutiveFailures: fails,
            nextRetryAtMs: nowFn() + Math.min(MAX_FAILURE_BACKOFF_MS, FAILURE_COOLDOWN_MS * 2 ** (fails - 1)),
            lastError: errText,
            reachableLegacyCli
          });
        }
        snap = decorateSnapshot(retainLastGoodOnFailure(targetHost, repoRoot, rawSnap, errText), isLatest);
      } else {
        if (isLatest) hostBackoff.delete(targetHost);
        snap = decorateSnapshot(rawSnap, isLatest);
      }
      logDiag({
        level: snap.hostError || snap.cliMissing ? "warn" : "info",
        event: "v1.snapshot",
        hostId: targetHost,
        durationMs: nowFn() - startedAt,
        detail: snap.hostError ? snap.hostError : `reviewers=${snap.reviewers.length} oracles=${snap.oracles.length} cli=${snap.cliVersion ?? "missing"}`
      });
      return snap;
    };
    const buildSnapshotForHost = async (req) => {
      const targetHost = toHostKey(req.hostId ?? activeHostId);
      if (targetHost !== activeHostId) {
        activeHostId = targetHost;
        void orca.storage.set(ACTIVE_HOST_STORAGE_KEY, targetHost).catch(() => {
        });
      }
      if (req.repoRoot) {
        selectedRepoByHost.set(targetHost, req.repoRoot);
      }
      await ensureCacheHydrated();
      const parsed = parseHostKey(targetHost);
      const effectiveRepo = req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      const dedupeKey = `${targetHost}\0${effectiveRepo ?? ""}`;
      if (parsed.kind === "paired" && !req.force) {
        const bo = hostBackoff.get(targetHost);
        if (bo && nowFn() < bo.nextRetryAtMs) {
          const prevGood = lastGoodSnapshotByHost.get(targetHost);
          const latestSnap = lastSnapshotByHost.get(targetHost);
          const cached = prevGood ?? latestSnap;
          if (cached) {
            const repoMatch = effectiveRepo && cached.repoRoot !== effectiveRepo ? lastGoodByHostRepo.get(`${targetHost}\0${effectiveRepo}`) : cached;
            const liveLegacy = Boolean(bo.reachableLegacyCli && latestSnap?.cliUpdateAvailable);
            return decorateSnapshot({
              ...cached,
              repoRoot: effectiveRepo ?? cached.repoRoot,
              policy: repoMatch ? repoMatch.policy : emptyPolicySummary("error", "", bo.lastError),
              cliVersion: liveLegacy && latestSnap?.cliVersion ? latestSnap.cliVersion : cached.cliVersion,
              cliUpdateAvailable: liveLegacy ? true : cached.cliUpdateAvailable,
              hosts: cached.hosts.map(
                (h) => h.hostId === targetHost ? liveLegacy ? { ...h, reachable: true, stale: false, errorMessage: bo.lastError } : { ...h, reachable: false, stale: true, errorMessage: bo.lastError } : h
              ),
              hostError: bo.lastError,
              dataStale: true,
              lastSuccessAt: prevGood ? prevGood.lastSuccessAt ?? prevGood.refreshedAt : cached.lastSuccessAt ?? null
            }, false);
          }
        }
      }
      if (parsed.kind === "paired" && req.force) {
        invalidatePairedEnvRepos(parsed.envName);
      }
      const existing = !req.force ? inFlightSnapshot.get(dedupeKey) : void 0;
      if (existing) return existing;
      const fetchSeq = (hostFetchSeq.get(targetHost) ?? 0) + 1;
      hostFetchSeq.set(targetHost, fetchSeq);
      const task = fetchSnapshotForHost(targetHost, parsed, req, fetchSeq);
      inFlightSnapshot.set(dedupeKey, task);
      try {
        return await task;
      } finally {
        if (inFlightSnapshot.get(dedupeKey) === task) inFlightSnapshot.delete(dedupeKey);
      }
    };
    const pushSnapshotUpdate = async () => {
      if (activeHostId !== "local") return;
      try {
        const snap = await buildSnapshotForHost({ hostId: "local" });
        orca.panels.post("v1.snapshot.updated", snap);
      } catch {
      }
    };
    void refreshWorkspaceIndex();
    void ensureCacheHydrated();
    void orca.storage.get(ACTIVE_HOST_STORAGE_KEY).then((saved) => {
      if (typeof saved === "string" && saved.trim()) {
        activeHostId = toHostKey(saved);
      }
    }).catch(() => {
    });
    orca.hooks.on("agent.tool.before", (event) => {
      const res = evaluateToolBeforeHook(event, {
        ...deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {},
        resolveWorkspacePath: (wsId) => workspacePathById.get(wsId),
        onNotify: (title, body) => {
          void orca.host.call("notifications.show", { title, body }).catch(() => {
          });
        }
      });
      if (res?.deny) {
        logDiag({
          level: "warn",
          event: "agent.tool.before",
          hostId: "local",
          detail: `denied ${event.tool ?? event.toolName ?? "tool"}: ${res.deny}`
        });
      }
      return res;
    });
    orca.panels.handle(
      "v1.workspaceHost",
      async () => resolveActiveWorkspaceHost()
    );
    orca.panels.handle("v1.snapshot", async (req) => {
      if (req?.cachedOnly) {
        await ensureCacheHydrated();
        const targetHost = toHostKey(req.hostId ?? activeHostId);
        if (req.repoRoot) {
          const exactRepo = lastGoodByHostRepo.get(`${targetHost}\0${req.repoRoot}`);
          if (exactRepo) return exactRepo;
          const latest = lastSnapshotByHost.get(targetHost);
          return latest && latest.repoRoot === req.repoRoot ? latest : null;
        }
        return lastSnapshotByHost.get(targetHost) ?? null;
      }
      return buildSnapshotForHost(req ?? {});
    });
    orca.panels.handle("v1.ping", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      const prevSnap = lastSnapshotByHost.get(targetHost);
      if (parsed.kind === "local") {
        return { ok: true, durationMs: 0, cliVersion: prevSnap?.cliVersion ?? null, connectionStats: buildConnectionStats("local", prevSnap?.hosts ?? []) };
      }
      await ensurePairedHostIdentity(parsed);
      const startedAt = nowFn();
      const beforeSeq = execDiagSeqByHost.get(targetHost) ?? 0;
      const runRemote = effectiveRemoteOps.runRemote ?? ((envName, args) => runCliOnPairedEnv(envName, args, {
        ...effectiveRemoteOps.hostApi ? { hostApi: effectiveRemoteOps.hostApi } : {},
        ...effectiveRemoteOps.resolveEnvId ? { envId: effectiveRemoteOps.resolveEnvId(envName) } : {},
        ...effectiveRemoteOps.resolveRuntimeId ? { runtimeId: effectiveRemoteOps.resolveRuntimeId(envName) } : {},
        ...effectiveRemoteOps.onExecDiag ? { onExecDiag: effectiveRemoteOps.onExecDiag } : {},
        ...effectiveRemoteOps.onDiag ? { onDiag: (level, detail) => effectiveRemoteOps.onDiag(level, "remote.transport", `env:${envName}`, detail) } : {}
      }));
      const res = await runRemote(parsed.envName, ["version"]).catch((err) => ({ ok: false, output: null, error: err instanceof Error ? err.message : String(err) }));
      const durationMs = Math.max(0, Math.round(nowFn() - startedAt));
      const rawVer = res.ok && res.output?.data ? res.output.data["version"] : null;
      const cliVersion = typeof rawVer === "string" ? normalizeVersion(rawVer) : null;
      if ((execDiagSeqByHost.get(targetHost) ?? 0) === beforeSeq) {
        timingTracker.record(targetHost, { durationMs, spawns: null, ok: res.ok, atMs: nowFn(), ...res.error ? { error: res.error } : {} });
      }
      logDiag({ level: res.ok ? "info" : "warn", event: "v1.ping", hostId: targetHost, durationMs, detail: res.ok ? `version=${cliVersion ?? "ok"}` : res.error ?? "ping failed" });
      if (res.ok) hostBackoff.delete(targetHost);
      const latestSnap = lastSnapshotByHost.get(targetHost);
      const connectionStats = buildConnectionStats(targetHost, latestSnap?.hosts ?? prevSnap?.hosts ?? []);
      if (latestSnap) lastSnapshotByHost.set(targetHost, { ...latestSnap, connectionStats });
      const lastGood = lastGoodSnapshotByHost.get(targetHost);
      if (lastGood) lastGoodSnapshotByHost.set(targetHost, { ...lastGood, connectionStats });
      return { ok: res.ok, durationMs, cliVersion, ...res.error ? { error: res.error } : {}, connectionStats };
    });
    orca.panels.handle(
      "v1.models.list",
      async (req) => {
        await ensureCacheHydrated();
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const force = Boolean(req?.force);
        const cached = modelCacheByHost.get(targetHost);
        if (req?.cachedOnly) {
          if (cached) {
            return {
              ok: cached.models.length > 0 || !cached.error,
              hostId: targetHost,
              models: cached.models,
              cached: true,
              ...cached.warnings && cached.warnings.length > 0 ? { warnings: cached.warnings } : {},
              ...cached.error ? { error: cached.error } : {}
            };
          }
          return { ok: true, hostId: targetHost, models: [], cached: false };
        }
        if (!force && cached && cached.ttlMs > 0 && nowFn() - cached.atMs < cached.ttlMs) {
          return {
            ok: cached.models.length > 0 || !cached.error,
            hostId: targetHost,
            models: cached.models,
            cached: true,
            ...cached.warnings && cached.warnings.length > 0 ? { warnings: cached.warnings } : {},
            ...cached.error ? { error: cached.error } : {}
          };
        }
        const existingModels = !force ? inFlightModels.get(targetHost) : void 0;
        if (existingModels) return existingModels;
        const fetchTask = fetchModelsForHost(targetHost);
        inFlightModels.set(targetHost, fetchTask);
        try {
          return await fetchTask;
        } finally {
          if (inFlightModels.get(targetHost) === fetchTask) inFlightModels.delete(targetHost);
        }
      }
    );
    const fetchModelsForHost = async (targetHost) => {
      const parsed = parseHostKey(targetHost);
      await ensurePairedHostIdentity(parsed);
      const startedAt = nowFn();
      const res = await listModelsFn(parsed.kind === "paired" ? parsed.envName : null);
      storeModelCache(targetHost, res);
      logDiag({
        level: res.warnings && res.warnings.length > 0 ? "warn" : "info",
        event: "v1.models.list",
        hostId: targetHost,
        durationMs: nowFn() - startedAt,
        detail: `models=${res.models.length}${res.error ? ` warnings=${res.error}` : ""}`
      });
      return {
        ok: res.models.length > 0 || !res.error,
        hostId: targetHost,
        models: res.models,
        ...res.warnings && res.warnings.length > 0 ? { warnings: res.warnings } : {},
        ...res.error ? { error: res.error } : {}
      };
    };
    const legacyRemoteCliVersion = (targetHost, parsed) => {
      if (parsed.kind !== "paired") return null;
      const ver = lastSnapshotByHost.get(targetHost)?.cliVersion ?? lastGoodSnapshotByHost.get(targetHost)?.cliVersion ?? null;
      return ver && compareSemver(ver, LAYERED_POLICY_MIN_CLI_VERSION) < 0 ? ver : null;
    };
    const legacyLayeredErr = (envName, ver) => `\u8FDC\u7AEF ${envName} CLI\uFF08v${ver}\uFF09\u4E0D\u652F\u6301\u5206\u5C42\u7B56\u7565\uFF0C\u8BF7\u5728\u300C\u7CFB\u7EDF\u300D\u9875\u5347\u7EA7 CLI \u81F3 ${LAYERED_POLICY_MIN_CLI_VERSION}+\u3002`;
    const loadScopedPolicyForHost = async (targetHost, parsed, scope, repoRoot) => {
      if (parsed.kind === "local") return { ok: true, policy: loadLocalScopedPolicy(scope, repoRoot) };
      await ensurePairedHostIdentity(parsed);
      const legacyVer = legacyRemoteCliVersion(targetHost, parsed);
      if (scope === "global" && legacyVer) {
        const err = legacyLayeredErr(parsed.envName, legacyVer);
        return { ok: false, policy: emptyPolicySummary("error", "", err), error: err };
      }
      return loadRemoteScopedPolicy(parsed.envName, scope, repoRoot, effectiveRemoteOps);
    };
    const resolveConfigContext = async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      await ensurePairedHostIdentity(parsed);
      const scope = req?.scope === "global" ? "global" : "repo";
      const repoRoot = scope === "global" ? null : req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
      return { targetHost, parsed, scope, repoRoot };
    };
    const finishConfigMutation = async (ctx, res, okMsg, failMsg) => {
      if (!res.ok && !res.conflict) return { ok: false, error: res.error ?? failMsg };
      const snapshot = await buildSnapshotForHost({ hostId: ctx.targetHost, force: true });
      const snapshotFresh = !snapshot.dataStale && !snapshot.cliMissing;
      let resolvedPolicy;
      let effectiveSnapshot = snapshot;
      const applyMutatedRepoOverride = (pol) => {
        if (ctx.scope !== "repo" || !ctx.repoRoot) return;
        recordRepoOverrideFromPolicy(ctx.targetHost, ctx.repoRoot, pol);
        const hasOv = pol.layers !== void 0 ? Boolean(pol.layers.repo) : pol.source === "repo" ? true : void 0;
        if (hasOv === void 0) return;
        effectiveSnapshot = {
          ...effectiveSnapshot,
          repos: effectiveSnapshot.repos.map((r) => r.path === ctx.repoRoot ? { ...r, hasOverride: hasOv } : r)
        };
      };
      if (snapshotFresh) {
        if (ctx.scope === "global") {
          if (snapshot.globalPolicy) {
            resolvedPolicy = snapshot.globalPolicy;
          } else {
            const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, "global", null);
            if (reloaded.ok && reloaded.policy.source !== "error") {
              resolvedPolicy = reloaded.policy;
              effectiveSnapshot = { ...snapshot, globalPolicy: reloaded.policy };
            }
          }
        } else if (ctx.repoRoot && snapshot.repoRoot === ctx.repoRoot) {
          resolvedPolicy = snapshot.policy;
        } else {
          const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
          if (reloaded.ok && reloaded.policy.source !== "error") {
            resolvedPolicy = reloaded.policy;
            applyMutatedRepoOverride(reloaded.policy);
          }
        }
      } else {
        const reloaded = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
        if (reloaded.ok && reloaded.policy.source !== "error") {
          resolvedPolicy = reloaded.policy;
          applyMutatedRepoOverride(reloaded.policy);
          effectiveSnapshot = ctx.scope === "global" ? { ...effectiveSnapshot, globalPolicy: reloaded.policy } : ctx.repoRoot && effectiveSnapshot.repoRoot === ctx.repoRoot ? { ...effectiveSnapshot, policy: reloaded.policy } : effectiveSnapshot;
        } else if (snapshot.globalPolicy) {
          const { globalPolicy: _staleGlobal, ...withoutStaleGlobal } = snapshot;
          effectiveSnapshot = withoutStaleGlobal;
        }
      }
      if (!res.ok) {
        return {
          ok: false,
          conflict: true,
          error: res.error ?? "\u6587\u4EF6\u5DF2\u88AB\u5176\u4ED6\u5730\u65B9\u4FEE\u6539\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6",
          ...resolvedPolicy ? { policy: resolvedPolicy } : {},
          snapshot: effectiveSnapshot
        };
      }
      if (snapshotFresh || resolvedPolicy) {
        orca.panels.post("v1.snapshot.updated", effectiveSnapshot);
      }
      return {
        ok: true,
        message: okMsg,
        ...resolvedPolicy ? { policy: resolvedPolicy } : {},
        snapshot: effectiveSnapshot
      };
    };
    orca.panels.handle("v1.config.show", async (req) => {
      const ctx = await resolveConfigContext(req);
      const res = await loadScopedPolicyForHost(ctx.targetHost, ctx.parsed, ctx.scope, ctx.repoRoot);
      if (ctx.scope === "repo") recordRepoOverrideFromPolicy(ctx.targetHost, ctx.repoRoot, res.policy);
      return { ok: res.ok && res.policy.source !== "error", scope: ctx.scope, policy: res.policy, ...res.policy.error ? { error: res.policy.error } : {} };
    });
    orca.panels.handle("v1.config.save", async (req) => {
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: "\u8BF7\u5148\u9009\u62E9\u4E00\u4E2A\u4ED3\u5E93\u5DE5\u4F5C\u533A\u518D\u4FDD\u5B58\u914D\u7F6E\u3002" };
      if (!req?.patch || typeof req.patch !== "object") return { ok: false, error: "\u914D\u7F6E\u66F4\u65B0\u5185\u5BB9\u4E3A\u7A7A\u3002" };
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      if (ctx.parsed.kind === "paired" && legacyVer) {
        if (ctx.scope === "global") return { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) };
        let patchToSend = req.patch;
        if (compareSemver(legacyVer, ROLE_CROSS_FAMILY_MIN_CLI_VERSION) < 0) {
          const converted = toLegacyPolicyPatch(req.patch, ctx.parsed.envName, legacyVer);
          if (!converted.ok) return { ok: false, error: converted.error };
          patchToSend = converted.patch;
        }
        const startedAt2 = nowFn();
        const saved2 = await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, patchToSend, effectiveRemoteOps);
        logDiag({ level: saved2.ok ? "info" : "error", event: "v1.config.save", hostId: ctx.targetHost, durationMs: nowFn() - startedAt2, detail: saved2.ok ? "saved legacy repo policy" : saved2.error ?? "failed" });
        return finishConfigMutation(ctx, saved2, `${ctx.parsed.envName} \u7B56\u7565\u914D\u7F6E\u5DF2\u4FDD\u5B58`, "\u4FDD\u5B58\u7B56\u7565\u5931\u8D25");
      }
      const startedAt = nowFn();
      const saved = ctx.parsed.kind === "local" ? saveLocalScopedPolicyPatch({ scope: ctx.scope, repoRoot: ctx.repoRoot, patch: req.patch, ...req.expectHash !== void 0 ? { expectHash: req.expectHash } : {}, ...ctx.scope === "repo" && req.expectPath !== void 0 ? { expectPath: req.expectPath } : {} }) : await saveRemotePolicyPatch(ctx.parsed.envName, ctx.repoRoot, req.patch, effectiveRemoteOps, { ...req.scope ? { scope: ctx.scope } : {}, ...req.expectHash !== void 0 ? { expectHash: req.expectHash } : {}, ...ctx.scope === "repo" && req.expectPath !== void 0 ? { expectPath: req.expectPath } : {} });
      logDiag({ level: saved.ok ? "info" : "error", event: "v1.config.save", hostId: ctx.targetHost, durationMs: nowFn() - startedAt, detail: saved.ok ? `saved ${ctx.scope} policy` : saved.error ?? "failed" });
      const okMsg = ctx.scope === "global" ? "\u5168\u5C40\u9ED8\u8BA4\u7B56\u7565\u5DF2\u4FDD\u5B58" : ctx.parsed.kind === "local" ? "\u7B56\u7565\u914D\u7F6E\u5DF2\u4FDD\u5B58\u5230 .owlgate/policy.yaml" : `${ctx.parsed.envName} \u7B56\u7565\u914D\u7F6E\u5DF2\u4FDD\u5B58`;
      return finishConfigMutation(ctx, saved, okMsg, "\u4FDD\u5B58\u7B56\u7565\u5931\u8D25");
    });
    orca.panels.handle("v1.config.unset", async (req) => {
      const ctx = await resolveConfigContext(req);
      if (ctx.scope === "repo" && !ctx.repoRoot) return { ok: false, error: "\u8BF7\u5148\u9009\u62E9\u4E00\u4E2A\u4ED3\u5E93\u5DE5\u4F5C\u533A\u3002" };
      if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: "\u672A\u6307\u5B9A\u8981\u6062\u590D\u7EE7\u627F\u7684\u5B57\u6BB5\u3002" };
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      if (ctx.parsed.kind === "paired" && legacyVer) return { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) };
      const res = ctx.parsed.kind === "local" ? unsetLocalPolicyKeys({ scope: ctx.scope, repoRoot: ctx.repoRoot, keys: req.keys, ...req.expectHash !== void 0 ? { expectHash: req.expectHash } : {}, ...ctx.scope === "repo" && req.expectPath !== void 0 ? { expectPath: req.expectPath } : {} }) : await unsetRemotePolicyKeys(ctx.parsed.envName, ctx.scope, ctx.repoRoot, req.keys, req.expectHash, effectiveRemoteOps, ctx.scope === "repo" ? req.expectPath : void 0);
      return finishConfigMutation(ctx, res, "\u5DF2\u6062\u590D\u7EE7\u627F\u5168\u5C40\u8BBE\u7F6E", "\u6062\u590D\u7EE7\u627F\u5931\u8D25");
    });
    orca.panels.handle("v1.config.promote", async (req) => {
      const ctx = await resolveConfigContext({ ...req, scope: "repo" });
      if (!ctx.repoRoot) return { ok: false, error: "\u8BF7\u5148\u9009\u62E9\u4E00\u4E2A\u4ED3\u5E93\u5DE5\u4F5C\u533A\u3002" };
      if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: "\u672A\u6307\u5B9A\u8981\u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u7684\u5B57\u6BB5\u3002" };
      const legacyVer = legacyRemoteCliVersion(ctx.targetHost, ctx.parsed);
      if (ctx.parsed.kind === "paired" && legacyVer) return { ok: false, error: legacyLayeredErr(ctx.parsed.envName, legacyVer) };
      const res = ctx.parsed.kind === "local" ? promoteLocalPolicyKeys({ repoRoot: ctx.repoRoot, keys: req.keys, ...req.expectRepoHash !== void 0 ? { expectRepoHash: req.expectRepoHash } : {}, ...req.expectGlobalHash !== void 0 ? { expectGlobalHash: req.expectGlobalHash } : {}, ...req.expectRepoPath !== void 0 ? { expectRepoPath: req.expectRepoPath } : {} }) : await promoteRemotePolicyKeys(ctx.parsed.envName, ctx.repoRoot, req.keys, { ...req.expectRepoHash !== void 0 ? { repo: req.expectRepoHash } : {}, ...req.expectGlobalHash !== void 0 ? { global: req.expectGlobalHash } : {}, ...req.expectRepoPath !== void 0 ? { repoPath: req.expectRepoPath } : {} }, effectiveRemoteOps);
      return finishConfigMutation(ctx, res, "\u5DF2\u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u5E76\u6E05\u7406\u4ED3\u5E93\u8986\u76D6", "\u8BBE\u4E3A\u5168\u5C40\u9ED8\u8BA4\u5931\u8D25");
    });
    orca.panels.handle("v1.presence.set", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const mode = req?.mode === "resting" ? "resting" : "online";
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        try {
          store.setSetting("presence", mode);
        } finally {
          store.close();
        }
      } else {
        await ensurePairedHostIdentity(parsed);
        const res = await setRemotePresence(parsed.envName, mode, effectiveRemoteOps);
        if (!res.ok) return { ok: false, error: res.error ?? "\u5207\u6362\u6258\u7BA1\u72B6\u6001\u5931\u8D25" };
      }
      const snapshot = await buildSnapshotForHost({
        hostId: targetHost,
        ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {},
        force: true
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return {
        ok: true,
        message: mode === "resting" ? "\u5DF2\u5207\u4E3A\u4F11\u606F\u6258\u7BA1" : "\u5DF2\u5207\u56DE\u5728\u7EBF\u6A21\u5F0F",
        snapshot
      };
    });
    orca.panels.handle("v1.pause.set", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const paused = Boolean(req?.paused);
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        try {
          store.setSetting("paused", paused ? "1" : "0");
        } finally {
          store.close();
        }
      } else {
        await ensurePairedHostIdentity(parsed);
        const res = await setRemotePaused(parsed.envName, paused, effectiveRemoteOps);
        if (!res.ok) return { ok: false, error: res.error ?? "\u5207\u6362\u6682\u505C\u72B6\u6001\u5931\u8D25" };
      }
      const snapshot = await buildSnapshotForHost({
        hostId: targetHost,
        ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {},
        force: true
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return {
        ok: true,
        message: paused ? "\u5DF2\u6682\u505C\u65B0\u7684\u5BA1\u67E5\u4E0E Oracle \u6D3E\u53D1" : "\u5DF2\u6062\u590D\u5BA1\u67E5\u4E0E Oracle \u6D3E\u53D1",
        snapshot
      };
    });
    orca.panels.handle(
      "v1.guidance.status",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const parsed = parseHostKey(targetHost);
        if (parsed.kind === "local") {
          try {
            const status = buildGuidanceStatus({
              ...deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}
            });
            return { ok: true, hostId: targetHost, status };
          } catch (err) {
            return {
              ok: false,
              hostId: targetHost,
              error: err instanceof Error ? err.message : "\u8BFB\u53D6\u672C\u673A\u81EA\u52A8\u63D0\u9192\u72B6\u6001\u5931\u8D25"
            };
          }
        }
        await ensurePairedHostIdentity(parsed);
        const remote = await loadRemoteGuidanceStatus(parsed.envName, effectiveRemoteOps);
        return {
          ok: remote.ok,
          hostId: targetHost,
          ...remote.status ? { status: remote.status } : {},
          ...remote.error ? { error: remote.error } : {}
        };
      }
    );
    orca.panels.handle("v1.guidance.action", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const action = req?.action;
      const agent = typeof req?.agent === "string" && req.agent.trim() ? req.agent.trim() : void 0;
      if (action !== "install" && action !== "uninstall" && action !== "on" && action !== "off") {
        return { ok: false, hostId: targetHost, error: "\u65E0\u6548\u7684\u81EA\u52A8\u63D0\u9192\u64CD\u4F5C" };
      }
      const parsed = parseHostKey(targetHost);
      const okLabels = {
        install: agent ? `\u5DF2\u4E3A ${agent} \u5B89\u88C5\u81EA\u52A8\u63D0\u9192\u94A9\u5B50` : "\u5DF2\u5B89\u88C5\u81EA\u52A8\u63D0\u9192\u94A9\u5B50",
        uninstall: agent ? `\u5DF2\u79FB\u9664 ${agent} \u81EA\u52A8\u63D0\u9192\u94A9\u5B50` : "\u5DF2\u79FB\u9664\u81EA\u52A8\u63D0\u9192\u94A9\u5B50",
        on: "\u5DF2\u5F00\u542F\u81EA\u52A8\u63D0\u9192",
        off: "\u5DF2\u5173\u95ED\u81EA\u52A8\u63D0\u9192"
      };
      if (parsed.kind === "local") {
        try {
          const argv = ["guidance", action, ...agent ? ["--agent", agent] : []];
          const res = await handleGuidance(parseCliArgs(argv), {
            cwd: process.cwd(),
            ...deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}
          });
          if (res.exitCode !== 0 || !res.output.ok) {
            return {
              ok: false,
              hostId: targetHost,
              error: res.output.error?.message ?? "\u66F4\u65B0\u81EA\u52A8\u63D0\u9192\u914D\u7F6E\u5931\u8D25"
            };
          }
          const status = buildGuidanceStatus({
            ...deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}
          });
          const warnings2 = res.output.warnings ?? [];
          const data = res.output.data;
          return {
            ok: true,
            hostId: targetHost,
            status,
            message: guidanceActionMessage(okLabels[action], parseCodexTrustReceipt(data?.["codexTrust"]), warnings2),
            ...warnings2.length > 0 ? { warnings: warnings2 } : {}
          };
        } catch (err) {
          return {
            ok: false,
            hostId: targetHost,
            error: err instanceof Error ? err.message : "\u66F4\u65B0\u81EA\u52A8\u63D0\u9192\u914D\u7F6E\u5931\u8D25"
          };
        }
      }
      await ensurePairedHostIdentity(parsed);
      const remote = await runRemoteGuidanceAction(parsed.envName, action, agent, effectiveRemoteOps);
      if (!remote.ok) {
        return { ok: false, hostId: targetHost, error: remote.error ?? "\u8FDC\u7AEF\u66F4\u65B0\u81EA\u52A8\u63D0\u9192\u5931\u8D25" };
      }
      const warnings = remote.warnings ?? [];
      return {
        ok: true,
        hostId: targetHost,
        ...remote.status ? { status: remote.status } : {},
        message: guidanceActionMessage(okLabels[action], remote.codexTrust ?? null, warnings),
        ...warnings.length > 0 ? { warnings } : {}
      };
    });
    orca.panels.handle("v1.installCli", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      const startedAt = Date.now();
      if (parsed.kind === "local") {
        const installed = installLocalCliFn();
        logDiag({
          level: installed.installedPath ? "info" : "error",
          event: "v1.installCli",
          hostId: "local",
          durationMs: Date.now() - startedAt,
          detail: installed.installedPath ? `local cli ready at ${installed.installedPath}` : installed.error ?? "install failed"
        });
        if (!installed.installedPath) {
          return { ok: false, error: installed.error ?? "\u672C\u673A CLI \u5B89\u88C5\u5931\u8D25" };
        }
        const snapshot2 = await buildSnapshotForHost({
          hostId: "local",
          ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {},
          force: true
        });
        return {
          ok: true,
          message: installed.preserved ? `\u5DF2\u4FDD\u7559\u73B0\u6709\u7684\u975E\u63D2\u4EF6\u7BA1\u7406 CLI\uFF08${installed.installedPath}\uFF09\uFF0C\u672A\u8986\u76D6` : `\u672C\u673A CLI \u5DF2\u5C31\u7EEA\uFF08${installed.installedPath}\uFF09`,
          snapshot: snapshot2
        };
      }
      const res = await installRemoteCli(parsed.envName, effectiveRemoteOps);
      logDiag({
        level: res.ok ? "info" : "error",
        event: "v1.installCli",
        hostId: targetHost,
        durationMs: Date.now() - startedAt,
        detail: `v${PLUGIN_VERSION}: ${res.message}`
      });
      if (!res.ok) return { ok: false, error: res.message };
      if (Date.now() - startedAt >= 85e3) {
        void buildSnapshotForHost({
          hostId: targetHost,
          ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {},
          force: true
        }).then((snapshot2) => orca.panels.post("v1.snapshot.updated", snapshot2)).catch(() => {
        });
        return { ok: true, message: res.message };
      }
      const snapshot = await buildSnapshotForHost({
        hostId: targetHost,
        ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {},
        force: true
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return { ok: true, message: res.message, snapshot };
    });
    orca.panels.handle(
      "v1.checkUpdate",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const startedAt = Date.now();
        const latestRes = await fetchLatestTagFn();
        const parsedLatest = latestRes.ok && latestRes.tag ? normalizeVersion(latestRes.tag) : null;
        if (parsedLatest) latestRemoteVersion = parsedLatest;
        const snapshot = await buildSnapshotForHost({
          hostId: targetHost,
          ...req?.repoRoot !== void 0 ? { repoRoot: req.repoRoot } : {},
          force: true
        });
        const latestVersion = latestRemoteVersion && compareSemver(latestRemoteVersion, PLUGIN_VERSION) > 0 ? latestRemoteVersion : PLUGIN_VERSION;
        const currentVersion = snapshot.cliVersion;
        const updateAvailable = Boolean(
          currentVersion && compareSemver(latestVersion, currentVersion) > 0
        );
        const pluginUpdateAvailable = compareSemver(latestVersion, PLUGIN_VERSION) > 0;
        const message = !latestRes.ok ? `\u68C0\u67E5\u66F4\u65B0\u5931\u8D25\uFF1A${latestRes.error ?? "\u7F51\u7EDC\u5F02\u5E38"}` : snapshot.cliMissing ? `\u63D2\u4EF6\u5185\u7F6E CLI v${PLUGIN_VERSION}\uFF0C\u5F53\u524D\u4E3B\u673A\u5C1A\u672A\u5B89\u88C5 CLI` : pluginUpdateAvailable ? `\u53D1\u73B0\u65B0\u7248\u672C v${latestVersion}\uFF08\u5F53\u524D\u63D2\u4EF6 v${PLUGIN_VERSION}\uFF09\uFF0C\u8BF7\u5728 Orca \u63D2\u4EF6\u7BA1\u7406\u4E2D\u66F4\u65B0\u63D2\u4EF6\u540E\u540C\u6B65 CLI` : updateAvailable ? `\u53D1\u73B0\u53EF\u540C\u6B65\u7684\u5185\u7F6E CLI v${PLUGIN_VERSION}\uFF08\u5F53\u524D v${currentVersion}\uFF09` : `\u5F53\u524D\u5DF2\u662F\u6700\u65B0\u7248\u672C\uFF08v${currentVersion ?? PLUGIN_VERSION}\uFF09`;
        logDiag({
          level: latestRes.ok ? "info" : "warn",
          event: "v1.checkUpdate",
          hostId: targetHost,
          durationMs: Date.now() - startedAt,
          detail: `latest=${latestVersion} current=${currentVersion ?? "missing"} updateAvailable=${String(updateAvailable)}${latestRes.error ? ` err=${latestRes.error}` : ""}`
        });
        return {
          ok: latestRes.ok,
          latestVersion,
          currentVersion,
          updateAvailable,
          message,
          snapshot
        };
      }
    );
    orca.panels.handle(
      "diagnostics.list",
      async (req) => {
        await ensureDiagHydrated();
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const snap = lastSnapshotByHost.get(targetHost) ?? null;
        const entries = diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
        const reportText = formatDiagnosticReport({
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
        });
        return { entries, reportText };
      }
    );
    orca.panels.handle("diagnostics.record", async (req) => {
      await ensureDiagHydrated();
      if (!req?.event || !req?.detail) return { ok: false };
      logDiag({
        level: req.level ?? "error",
        source: "panel",
        event: req.event,
        ...req.hostId ? { hostId: req.hostId } : {},
        detail: req.detail
      });
      return { ok: true };
    });
    orca.panels.handle(
      "diagnostics.copy",
      async (req) => {
        const text = typeof req?.text === "string" ? req.text : "";
        if (!text || text.length > DIAG_COPY_MAX_CHARS) return { ok: false };
        return { ok: await copyClipboardFn(redactSecrets(text)) };
      }
    );
    orca.panels.handle(
      "diagnostics.export",
      async (req) => {
        await ensureDiagHydrated();
        try {
          const targetHost = toHostKey(req?.hostId ?? activeHostId);
          const snap = lastSnapshotByHost.get(targetHost) ?? null;
          const entries = diagBuffer.list().filter((e) => !e.hostId || e.hostId === targetHost);
          const content = typeof req?.text === "string" && req.text.trim().length > 0 ? redactSecrets(req.text) : formatDiagnosticReport({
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
          });
          const logsDir = deps.exportLogsDir ?? join14(homedir7(), ".local", "state", "owlgate", "logs");
          mkdirSync6(logsDir, { recursive: true });
          const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19);
          const filePath = join14(logsDir, `owlgate-diag-${stamp}.log`);
          writeFileSync5(filePath, content, "utf8");
          logDiag({
            level: "info",
            event: "diagnostics.export",
            hostId: targetHost,
            detail: `exported to ${filePath}`
          });
          return { ok: true, path: filePath };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
    );
    orca.panels.handle(
      "diagnostics.clear",
      async (req) => {
        await ensureDiagHydrated();
        if (req?.hostId) diagBuffer.clearHost(req.hostId);
        else diagBuffer.clear();
        void orca.storage.set(DIAG_LOGS_STORAGE_KEY, diagBuffer.list()).catch(() => {
        });
        return { ok: true };
      }
    );
    orca.panels.handle(
      "v1.jump",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const parsed = parseHostKey(targetHost);
        if (parsed.kind === "paired") {
          return {
            ok: false,
            mode: "workspace_fallback",
            message: `\u8FDC\u7AEF\u4E3B\u673A ${parsed.envName} \u7684\u4F1A\u8BDD\u8BF7\u5728\u5BF9\u5E94 Orca \u8FDC\u7A0B\u5DE5\u4F5C\u533A\u4E2D\u67E5\u770B\u3002`
          };
        }
        return jumpToV1Session(orca, req);
      }
    );
    orca.panels.handle(
      "v1.policyTest",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const parsed = parseHostKey(targetHost);
        const repoRoot = req?.repoRoot ?? selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
        if (!repoRoot) return { ok: false, error: "\u5F53\u524D\u6CA1\u6709\u6253\u5F00\u7684\u4ED3\u5E93\u5DE5\u4F5C\u533A\u3002" };
        if (parsed.kind === "paired") {
          await ensurePairedHostIdentity(parsed);
          return runRemotePolicyTest(parsed.envName, repoRoot, effectiveRemoteOps);
        }
        const cachedModels = modelCacheByHost.get("local");
        const freshModels = cachedModels && cachedModels.ttlMs > 0 && nowFn() - cachedModels.atMs < cachedModels.ttlMs ? cachedModels.models : void 0;
        return runV1PolicyTest(repoRoot, {
          ...freshModels ? { availableModels: freshModels } : {},
          listModels: async () => {
            const res = await listModelsFn(null);
            storeModelCache("local", res);
            return res.models;
          },
          listWorktreeAgents: async () => {
            const targetWsId = Array.from(workspacePathById.entries()).find(
              ([id, p]) => p === repoRoot && (workspaceHostById.get(id) ?? "local") === "local"
            )?.[0];
            if (targetWsId) {
              try {
                const raw = await orca.host.call("agents.list", { workspaceId: targetWsId });
                const mapped = (raw?.agents ?? []).filter((a) => {
                  if (typeof a?.agent !== "string" || a.agent.trim().length === 0) return false;
                  if (a.workspaceId && a.workspaceId !== targetWsId) return false;
                  if (a.worktreePath && a.worktreePath !== repoRoot) return false;
                  return true;
                }).map((a) => ({ agent: a.agent.trim(), ...a.state ? { state: a.state } : {} }));
                if (mapped.length > 0) return mapped;
              } catch {
              }
            }
            return listWorktreeAgentsAsync(repoRoot ? `path:${repoRoot}` : "current");
          }
        });
      }
    );
    orca.events?.on("agent.status.changed", pushSnapshotUpdate);
    orca.events?.on("workspace.changed", async () => {
      invalidatePairedEnvRepos();
      await refreshWorkspaceIndex();
      const wsHost = await resolveActiveWorkspaceHost();
      if (wsHost.repoRoot) {
        activeWorkspaceByHost.set(wsHost.hostId, wsHost.repoRoot);
        selectedRepoByHost.set(wsHost.hostId, wsHost.repoRoot);
      }
      if (wsHost.workspaceId) {
        orca.panels.post("v1.workspaceHost.changed", wsHost);
      }
      if (wsHost.hostId === "local" && activeHostId === "local") {
        await pushSnapshotUpdate();
      }
    });
  };
}
async function deactivate() {
  await clearSyncTerminals({ deactivate: true });
}
var worker_default = createPluginWorker();
export {
  createPluginWorker,
  deactivate,
  worker_default as default
};
