-------------------------- MODULE ReviewIntensity --------------------------
\* @covers: src/kernel/review-intensity.ts
\* @verified-commit: initial

VARIABLES
  patchMatches,
  docsOnly,
  hitsL2,
  smallDiff,
  intensity

vars == <<patchMatches, docsOnly, hitsL2, smallDiff, intensity>>

Init ==
  /\ patchMatches \in BOOLEAN
  /\ docsOnly \in BOOLEAN
  /\ hitsL2 \in BOOLEAN
  /\ smallDiff \in BOOLEAN
  /\ intensity = "pending"

Choose ==
  /\ intensity = "pending"
  /\ intensity' =
       IF patchMatches THEN "reuse"
       ELSE IF docsOnly /\ ~hitsL2 THEN "skip_preflight_only"
       ELSE IF smallDiff /\ ~hitsL2 THEN "diff_review"
       ELSE "full_review"
  /\ UNCHANGED <<patchMatches, docsOnly, hitsL2, smallDiff>>

Next == Choose

Spec == Init /\ [][Next]_vars

L2NeverSkippedOrDiffOnly ==
  hitsL2 => (intensity # "skip_preflight_only" /\ intensity # "diff_review")

ReuseRequiresPatchIdMatch ==
  intensity = "reuse" => patchMatches

=============================================================================
