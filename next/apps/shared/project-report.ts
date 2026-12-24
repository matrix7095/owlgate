/** The old path of the modules below. It goes away with its last importer in src/. */
export { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
export { computeReviewerQualitySummary, type HotspotFileStat, type ProjectRubricBriefStat, type ReviewerCaseHistoryEntry, type ReviewerQualitySummary } from "../../kernel/review-quality.js";
export { buildProjectQualityReportViews, type ProjectQualityReportView } from "../../usecases/status/project-reports.js";
export * from "../../usecases/status/same-project.js";
