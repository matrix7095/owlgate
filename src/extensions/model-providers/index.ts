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

function effortForBudget(
  role: ModelSelection["role"],
  budget: OwlGateConfig["models"]["budget"],
): NonNullable<ModelSelection["primary"]["effort"]> {
  if (budget === "small") {
    return role === "arbitrator" ? "medium" : "low";
  }
  if (budget === "large") {
    return role === "arbitrator" || role === "oracle" ? "xhigh" : "high";
  }
  return role === "arbitrator" ? "high" : "medium";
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

      const selection: ModelSelection = {
        schema_version: 1,
        role: req.role,
        primary: {
          agent: primaryEntry.agent,
          model: primaryEntry.model,
          effort,
          family: primaryEntry.family,
        },
        fallbacks: fallbackEntries.map((f) => ({
          agent: f.agent,
          model: f.model,
          effort,
          family: f.family,
        })),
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
