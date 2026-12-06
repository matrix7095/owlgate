----------------------------- MODULE MergeFlow -----------------------------
\* @covers: src/kernel/defense.ts
\* @verified-commit: initial

EXTENDS Naturals

VARIABLES
  state,
  rebaseCount,
  readBackMerged,
  targetIsDefault

vars == <<state, rebaseCount, readBackMerged, targetIsDefault>>

Init ==
  /\ state = "ready"
  /\ rebaseCount = 0
  /\ readBackMerged = FALSE
  /\ targetIsDefault = TRUE

NeedRebase ==
  /\ state = "ready"
  /\ IF rebaseCount + 1 >= 3
       THEN /\ rebaseCount' = rebaseCount + 1
            /\ state' = "escalated"
       ELSE /\ rebaseCount' = rebaseCount + 1
            /\ state' = "ready"
  /\ UNCHANGED <<readBackMerged, targetIsDefault>>

SubmitMerge ==
  /\ state = "ready"
  /\ rebaseCount < 3
  /\ state' = "polling"
  /\ UNCHANGED <<rebaseCount, readBackMerged, targetIsDefault>>

ConfirmReadBack ==
  /\ state = "polling"
  /\ readBackMerged' = TRUE
  /\ targetIsDefault' = TRUE
  /\ state' = "completed"
  /\ UNCHANGED <<rebaseCount>>

Next == NeedRebase \/ SubmitMerge \/ ConfirmReadBack

Spec == Init /\ [][Next]_vars

CompletedRequiresReadBack ==
  state = "completed" => (readBackMerged /\ targetIsDefault)

ThirdRebaseEscalates ==
  rebaseCount >= 3 => state = "escalated"

=============================================================================
