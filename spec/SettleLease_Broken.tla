------------------------ MODULE SettleLease_Broken ------------------------
\* Intentionally broken variant: omits settledCount = 0 guard to verify TLC catches double settlement.

EXTENDS Naturals

CONSTANTS Workers, Shas

VARIABLES
  lockedSha,
  leaseHolder,
  settledCount,
  settledSha,
  attestedSha

vars == <<lockedSha, leaseHolder, settledCount, settledSha, attestedSha>>

Init ==
  /\ lockedSha \in Shas
  /\ leaseHolder = "NONE"
  /\ settledCount = 0
  /\ settledSha = "NONE"
  /\ attestedSha = "NONE"

AcquireLease(w) ==
  /\ leaseHolder = "NONE"
  /\ leaseHolder' = w
  /\ UNCHANGED <<lockedSha, settledCount, settledSha, attestedSha>>

SettleBroken(w, sha) ==
  /\ leaseHolder = w
  /\ sha = lockedSha
  /\ settledCount' = settledCount + 1
  /\ settledSha' = sha
  /\ attestedSha' = sha
  /\ UNCHANGED <<lockedSha, leaseHolder>>

Next ==
  \/ \E w \in Workers : AcquireLease(w)
  \/ \E w \in Workers, s \in Shas : SettleBroken(w, s)

Spec == Init /\ [][Next]_vars

AtMostOneSettlement == settledCount <= 1

AttestationCoversSettledSha ==
  attestedSha # "NONE" => (attestedSha = settledSha /\ settledSha = lockedSha)

=============================================================================
