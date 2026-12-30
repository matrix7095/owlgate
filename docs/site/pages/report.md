<!-- Compare owner handoffs, verified fixes and review cost. Read a local OwlGate report without treating missing data as zero. -->

# Did the change help?

[简体中文](./report-zh.md) · [Overview](./index.md)

Compare similar tasks over the same period. Record manual handoffs, wait time, verified fixes, false alarms, total task time, token use and maintenance cost. Keep delivery and the later effect separate.

## Read a local summary

Use this only on a host whose full review ledger you are allowed to read. The project filter is applied after the ledger is read. A missing ledger can also show zero cases.

```sh
owlgate report --project --days 30 --json
```

| Under `data` | What it tells you | Limit |
| --- | --- | --- |
| `quality.firstPassCount / quality.reviewedCases` | First-round pass rate among reviewed cases | A pass rate alone cannot measure review quality. |
| `delegationDecisions` | Recorded choices in the period | Measure time saved separately. |
| `humanNeeded` | Updated cases still waiting for a person | Earlier, resolved interruptions may be absent. |
| `reviews.withApprovedPlan` and `reviews.total` | How often an approved plan was available | Check `reviews.unconfirmed` for missing evidence. |

Empty denominators mean unknown. Keep private paths, project names and transcripts out of public reports.

## Give the next run a test

Compare the steps needed for the same task before and after the change. Include any new maintenance work. For example, use the released version to inspect a failed build. Can you open the right log directly? How many searches did that save? If you lack data, leave the outcome unverified.

[Start another round](./improve.md) · [Look up commands](./cli.md)
