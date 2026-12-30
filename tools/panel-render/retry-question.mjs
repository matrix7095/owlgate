// Illustrative content for the start pages and catalog. Keep the panel's own fixtures untouched.
export function retryQuestion(ownerScenario, en) {
  const example = structuredClone(ownerScenario);
  const text = (zh, english) => en ? english : zh;
  const host = example.requests["v1.workspaceHost"];
  const pipeline = example.requests["v1.snapshot"].pipelines[0];
  const step = pipeline.steps[0];
  host.displayName = "build-report";
  host.worktreePath = "/repo/build-report";
  host.workspaceId = "repo-1::/repo/build-report";
  host.branch = "feat/retry-failed-builds";
  pipeline.worktreePath = host.worktreePath;
  pipeline.branch = host.branch;
  step.summary = text("构建失败后，报告工具要自动重跑任务吗？", "Should the report tool retry failed builds automatically?");
  step.ownerQuestion = {
    reason: "new_responsibility",
    recommendation: "report",
    options: [
      {
        id: "report", reversible: true,
        label: text("只标出失败的步骤", "Show the failed step"),
        tradeoffs: text("从报告直接打开日志。重跑仍由构建系统负责。", "Link to the log. Leave retries to CI."),
      },
      {
        id: "retry", reversible: true,
        label: text("让报告工具自动重跑", "Retry automatically"),
        tradeoffs: text("能少一步操作，但需要执行权限，还得避免重复执行。",
          "Saves a click, but needs run access and a way to prevent duplicate jobs."),
      },
    ],
    ifNoDecision: text("保留原来的分工，不加自动重跑。", "retries stay with CI."),
  };
  return example;
}
