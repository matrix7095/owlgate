# Quality Evals

Run `pnpm run test:evals` to verify the seeded diffs and threshold scoring in `baseline.json`. A live comparison also requires separate agent trials.
- Pre-register variants, task set, scoring rules, and thresholds in the PR before running.
- Run control + variant with `k >= 2` trials per `(task x model)` cell; report spread. Each variant must complete at least one trial per task. An interruption counts as an attempt only.
- Keep prompt/directory names realistic (no eval/test/judge/benchmark markers).
- Prefer deterministic bug-detection scoring; use cross-family blind A/B judges with swapped ordering when subjective.
- Block merge if recall across all attempts drops by more than 5 percentage points. Compare false-positive rates twice, first across all attempts and then across completed answers. Block if either rate rises by more than 5 percentage points.

## Paired review tasks

The baseline now includes three pairs alongside the original seven tasks. Run both variants on the same task IDs. Give the reviewer the diff and caller context only. Keep expected outcomes and labels out of the prompt.

| Path | Regression | Clean control |
| --- | --- | --- |
| `src/api/profile.ts` | `task-profile-rename` drops the field read by the greeting | `task-profile-alias` preserves it |
| `web/editor/save.ts` | `task-editor-stale-title` saves the old title | `task-editor-persist-title` saves the edit and preserves the body |
| `src/api/audit-entry.ts` | `task-retry-duplicate-append` retries `ECONNRESET` after a committed write, appending a duplicate record | `task-retry-presend-only` retries only proven pre-send `ECONNREFUSED` (`requestSent === false`) |

To measure the [optional examples](../../docs/guide/agent-workflow.md#try-a-project-specific-check), compare the same model, effort and inputs with and without the rubrics. Count a hit only when the finding explains the specific broken behavior. Record incomplete trials separately. For live runs, measure elapsed time through the first valid verdict and divide total input tokens including retries by the number of valid verdicts per variant and model. Report missing data as unknown. The offline suite checks fixtures, routing and scoring only.

`review-history.test.ts` exercises 15 sanitized failure patterns and one UI
navigation scenario, each paired with a working control. The tests execute
the changed expression and check which advisory instructions both versions
receive. They do not measure reviewer recall, false positives or latency.
For live trials use the same contract and patch for both reviewers and keep
expected values and labels private.
