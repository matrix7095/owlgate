---------------------------- MODULE SettleLease ----------------------------
\* @covers: src/kernel/settle.ts
\* @verified-commit: initial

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
  /\ settledCount = 0
  /\ leaseHolder' = w
  /\ UNCHANGED <<lockedSha, settledCount, settledSha, attestedSha>>

Settle(w, sha) ==
  /\ leaseHolder = w
  /\ settledCount = 0
  /\ sha = lockedSha
  /\ settledCount' = settledCount + 1
  /\ settledSha' = sha
  /\ attestedSha' = sha
  /\ UNCHANGED <<lockedSha, leaseHolder>>

Next ==
  \/ \E w \in Workers : AcquireLease(w)
  \/ \E w \in Workers, s \in Shas : Settle(w, s)

Spec == Init /\ [][Next]_vars

AtMostOneSettlement == settledCount <= 1

AttestationCoversSettledSha ==
  attestedSha # "NONE" => (attestedSha = settledSha /\ settledSha = lockedSha)

=============================================================================
