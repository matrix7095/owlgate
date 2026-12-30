// Illustrative content for the start pages and catalog. Keep the panel's own fixtures untouched.
export function sampleQuestion(ownerScenario, en) {
  const example = structuredClone(ownerScenario);
  const text = (zh, english) => en ? english : zh;
  const host = example.requests["v1.workspaceHost"];
  const pipeline = example.requests["v1.snapshot"].pipelines[0];
  const step = pipeline.steps[0];
  host.displayName = "docs-site";
  host.worktreePath = "/repo/docs-site";
  host.workspaceId = "repo-1::/repo/docs-site";
  host.branch = "docs/translate-install-guide";
  pipeline.worktreePath = host.worktreePath;
  pipeline.branch = host.branch;
  step.summary = text("以后所有文档都要维护英文版吗？", "Should every page have a Spanish version from now on?");
  step.ownerQuestion = {
    reason: "new_responsibility",
    recommendation: "one",
    options: [
      {
        id: "one", reversible: true,
        label: text("只翻译这一篇", "Translate this page only"),
        tradeoffs: text("这一篇注明翻译日期。其余文档保持原样。", "Mark it with the date. Other pages stay as they are."),
      },
      {
        id: "all", reversible: true,
        label: text("所有文档维护两种语言", "Keep every page in both languages"),
        tradeoffs: text("更多人能读，但以后每次改文档都要改两遍。",
          "More people can read the docs, but every later edit is made twice."),
      },
    ],
    ifNoDecision: text("只翻译这一篇，其余文档不动。", "only this page is translated."),
  };
  return example;
}
