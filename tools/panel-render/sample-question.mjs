// Illustrative content for the start pages and catalog. Keep the panel's own fixtures untouched.
export function sampleQuestion(ownerScenario, en) {
  const example = structuredClone(ownerScenario);
  const text = (zh, english) => en ? english : zh;
  const host = example.requests["v1.workspaceHost"];
  const pipeline = example.requests["v1.snapshot"].pipelines[0];
  const step = pipeline.steps[0];
  host.displayName = "fmtconv";
  host.worktreePath = "/repo/fmtconv";
  host.workspaceId = "repo-1::/repo/fmtconv";
  host.branch = "feat/pick-json-fields";
  pipeline.worktreePath = host.worktreePath;
  pipeline.branch = host.branch;
  step.summary = text("fmtconv 要不要也从 JSON 里挑字段？", "Should fmtconv also pick fields out of JSON?");
  step.ownerQuestion = {
    reason: "new_responsibility",
    recommendation: "convert",
    options: [
      {
        id: "convert", reversible: true,
        label: text("不加，只做转换", "No, keep converting"),
        tradeoffs: text("上周换成 Rust 没问你，因为还是在做转换。挑字段不是。", "Last week's Rust rewrite was still conversion. This isn't."),
      },
      {
        id: "pick", reversible: true,
        label: text("加上", "Yes, add it"),
        tradeoffs: text("一个 --pick 参数，四十来行。接着就会有人要查询语法。",
          "One --pick flag, 40 lines. Then come the query syntax requests."),
      },
    ],
    ifNoDecision: text("先不加，转换照常迭代。", "nothing is added and conversion work continues."),
  };
  return example;
}
