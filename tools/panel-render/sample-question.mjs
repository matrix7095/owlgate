// Illustrative content for the start pages and catalog. Keep the panel's own fixtures untouched.
export function sampleQuestion(ownerScenario, en) {
  const example = structuredClone(ownerScenario);
  const text = (zh, english) => en ? english : zh;
  const host = example.requests["v1.workspaceHost"];
  const pipeline = example.requests["v1.snapshot"].pipelines[0];
  const step = pipeline.steps[0];
  host.displayName = "format-convert";
  host.worktreePath = "/repo/format-convert";
  host.workspaceId = "repo-1::/repo/format-convert";
  host.branch = "feat/json-field-extraction";
  pipeline.worktreePath = host.worktreePath;
  pipeline.branch = host.branch;
  step.summary = text("要让转换工具自动提取 JSON 字段吗？", "Should the converter start extracting JSON fields?");
  step.ownerQuestion = {
    reason: "new_responsibility",
    recommendation: "convert",
    options: [
      {
        id: "convert", reversible: true,
        label: text("只做格式转换", "Keep to format conversion"),
        tradeoffs: text("换 Rust、加新格式照常做。字段提取留给别的工具。", "The Rust rewrite and new formats go ahead. Extraction stays elsewhere."),
      },
      {
        id: "extract", reversible: true,
        label: text("加上字段提取", "Add field extraction"),
        tradeoffs: text("用起来更省事，但项目从此多管一类功能。",
          "Handy, but the project takes on a second kind of feature."),
      },
    ],
    ifNoDecision: text("只做格式转换，不加字段提取。", "the tool keeps to format conversion."),
  };
  return example;
}
