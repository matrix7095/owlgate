import {
  validateModelSelection,
  type ModelSelection,
  type OwlGateConfig,
} from "../../contracts/index.js";
import { inferModelFamily, isProvenCrossFamily } from "../../kernel/model-family.js";
import {
  assertSupportedApiVersion,
  type ModelCatalogEntry,
  type ModelProvider,
  type ModelSelectionRequest,
} from "../../kernel/seams.js";

export { inferModelFamily };

type EffortLevel = NonNullable<ModelSelection["primary"]["effort"]>;
const EFFORT_RANK: Readonly<Record<EffortLevel, number>> = { low: 1, medium: 2, high: 3, xhigh: 4 };

function effortForBudget(
  role: ModelSelection["role"],
  budget: OwlGateConfig["models"]["budget"],
): EffortLevel {
  if (budget === "small") {
    return role === "arbitrator" ? "medium" : "low";
  }
  if (budget === "large") {
    return role === "arbitrator" || role === "oracle" ? "xhigh" : "high";
  }
  return role === "arbitrator" ? "high" : "medium";
}

function pickEffortForEntry(entry: ModelCatalogEntry, desired: EffortLevel): EffortLevel | undefined {
  if (entry.efforts === undefined) {
    // OpenCode rejects unknown #variant suffixes; omit effort when no catalog variants were advertised.
    return entry.agent === "opencode" ? undefined : desired;
  }
  if (entry.efforts.length === 0) return undefined;
  if (entry.efforts.includes(desired)) return desired;
  const desiredRank = EFFORT_RANK[desired];
  const atOrBelow = entry.efforts
    .filter((e) => EFFORT_RANK[e] <= desiredRank)
    .sort((a, b) => EFFORT_RANK[b] - EFFORT_RANK[a]);
  return atOrBelow[0];
}

export function createOrcaCatalogModelProvider(
  staticCatalog: readonly ModelCatalogEntry[] = [],
): ModelProvider {
  const provider: ModelProvider = {
    apiVersion: 1,
    name: "orca-catalog",
    async listCatalog(): Promise<readonly ModelCatalogEntry[]> {
      return staticCatalog;
    },
    async selectModel(req: ModelSelectionRequest): Promise<ModelSelection> {
      const catalog = req.catalog.length > 0 ? req.catalog : staticCatalog;
      if (catalog.length === 0) {
        throw new Error("Model catalog is empty; cannot select model.");
      }

      const effort = effortForBudget(req.role, req.budget);
      const authorFamily = req.authorFamily;

      const crossFamily =
        authorFamily && authorFamily !== "unknown"
          ? catalog.filter((c) => isProvenCrossFamily(authorFamily, c.family))
          : [];
      const chosenPool = crossFamily.length > 0 ? crossFamily : catalog;
      const primaryEntry = chosenPool[0]!;
      const fallbackEntries = chosenPool
        .slice(1)
        .concat(crossFamily.length > 0 ? catalog.filter((c) => !isProvenCrossFamily(authorFamily, c.family)) : []);

      const sameFamily = !isProvenCrossFamily(authorFamily, primaryEntry.family);
      const warnings: string[] = [];
      if (sameFamily) {
        warnings.push(
          authorFamily === null
            ? "Author model family unknown; conservatively marked as same_family."
            : `No cross-family model available for author family "${authorFamily}"; downgraded to same-vendor model.`,
        );
      }

      const primaryEffort = pickEffortForEntry(primaryEntry, effort);
      const selection: ModelSelection = {
        schema_version: 1,
        role: req.role,
        primary: {
          agent: primaryEntry.agent,
          model: primaryEntry.model,
          ...(primaryEffort ? { effort: primaryEffort } : {}),
          family: primaryEntry.family,
        },
        fallbacks: fallbackEntries.map((f) => {
          const fbEffort = pickEffortForEntry(f, effort);
          return {
            agent: f.agent,
            model: f.model,
            ...(fbEffort ? { effort: fbEffort } : {}),
            family: f.family,
          };
        }),
        same_family: sameFamily,
        ...(warnings.length > 0 ? { warnings } : {}),
      };

      const checked = validateModelSelection(selection);
      if (!checked.ok) {
        throw new Error(
          `Invalid ModelSelection produced: ${checked.issues.map((i) => i.message).join("; ")}`,
        );
      }
      return checked.value;
    },
  };
  assertSupportedApiVersion("ModelProvider", provider.name, provider.apiVersion);
  return provider;
}

export function createExternalCommandModelProvider(
  runner: (req: ModelSelectionRequest) => Promise<unknown>,
): ModelProvider {
  const provider: ModelProvider = {
    apiVersion: 1,
    name: "external-command",
    async listCatalog(): Promise<readonly ModelCatalogEntry[]> {
      return [];
    },
    async selectModel(req: ModelSelectionRequest): Promise<ModelSelection> {
      const raw = await runner(req);
      const checked = validateModelSelection(raw);
      if (!checked.ok) {
        throw new Error(
          `externalRouterCommand output violates model-selection.schema.json: ${checked.issues
            .map((i) => `${i.path} ${i.message}`)
            .join("; ")}`,
        );
      }
      return checked.value;
    },
  };
  assertSupportedApiVersion("ModelProvider", provider.name, provider.apiVersion);
  return provider;
}
