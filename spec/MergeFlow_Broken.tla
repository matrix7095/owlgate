------------------------- MODULE MergeFlow_Broken -------------------------
\* Intentionally broken variant: marks completed upon submit without read-back confirmation.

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

SubmitMergeBroken ==
  /\ state = "ready"
  /\ state' = "completed"
  /\ UNCHANGED <<rebaseCount, readBackMerged, targetIsDefault>>

Next == SubmitMergeBroken

Spec == Init /\ [][Next]_vars

CompletedRequiresReadBack ==
  state = "completed" => (readBackMerged /\ targetIsDefault)

ThirdRebaseEscalates ==
  rebaseCount >= 3 => state = "escalated"

=============================================================================
