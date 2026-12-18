# Consolidation lessons

Record concrete duplication, what can be removed, and which behavior must survive each consolidation. Design intent remains in ../../docs/language-design.md. These entries distinguish proposed consolidation from completed changes.

## 2026-11-16 — Three competing query-delivery paths

Status: inspected; no runtime consolidation performed.

Files: `invocation.ts` (136 lines), `attachment-host.ts` (351 lines), and `peer.ts` (119 lines). The existing application uses invocation and AttachmentHost; the new Peer implementation currently has test consumers only within this directory. It has not replaced the older path.

### 1. Multiple owners of placement and execution

`invokeLocal` constructs a call row, adds it to a graph, calls `structural.step`, replaces the row, and interprets the result. `LocalPeer.serve` records an inbox message, creates a work row, calls `invokeLocal`, wraps the result, and records an outbox message. `Peer.receive` independently adds a submitted row and schedules an injected worker.

Consolidation target: one receiving/submission path owns placement and worker scheduling. Existing invocation becomes a convenience adapter to that path; LocalPeer should no longer own a second execution lifecycle. This is behavioral overlap, not three interchangeable implementations: Peer currently lacks the host's persistence and recovery behavior.

Lesson: adding a replacement abstraction without moving a consumer onto it increases complexity. The next peer-runtime change should migrate an existing call path and remove its superseded execution code.

### 2. Repeated request and response translation

`AttachmentHost.invoke` builds a caller call, host request, route and peer-message. `LocalPeer.serve` calls `invokeLocal`, which constructs another request with a derived delivery occurrence. The response becomes a peer-response or peer-pending node; the host additionally builds a delivery receipt and host outcome. `invokeLocal` and `AttachmentHost.answer` both inspect outcomes and translate answer/refusal into the same Invocation union.

Consolidation target: preserve the submitted query's identity through delivery, with routing and delivery attestations attached as evidence where needed. Share result interpretation while retaining independent validation at trust boundaries. Do not mistake the host's delivery attestation for the primitive's execution evidence.

Lesson: a transport hop should not require inventing another semantic invocation. Distinct evidence is useful; repeated wrapping and decoding of the same result is not automatically useful.

### 3. Duplicate transfer and serialization machinery

`AttachmentHost.adopt` recursively copies held graph content into another attachment. `peer.ts` implements another recursive traversal (`snapshot`) plus CID-checked import, and puts the reachable graph into each submission. These serve overlapping transfer needs, but have different checks and access assumptions. `LocalPeer.serially`, `AttachmentHost.write`, and `Peer.receive` also each implement promise-tail serialization for their respective mutable state.

Consolidation target: use one authorized content-access/transfer boundary and submit the query node, consistent with the intended protocol. Keep serialization local to each state owner; do not replace these queues with a global coordinator. A tiny queue helper is only worthwhile if multiple independent owners remain after the delivery paths are consolidated.

Lesson: an in-process transport should not require a second content protocol. Consolidate ownership first; extracting a generic helper while keeping all competing lifecycles would merely hide the duplication.

### Behavior that is not redundant

- Persisting intent before effects and refusing automatic replay of uncertain calls.
- Checking outcomes independently at distinct trust boundaries.
- Scoped provider access and explicit installation of native implementations.
- Retained reply handles and worker progress independent of delivery acknowledgment.

Suggested first consolidation: migrate one local invocation round trip onto the common receiver/worker path, retaining the existing journal and grant boundaries, then delete the redundant LocalPeer execution wrapper. Do not merge all three files into a larger file or remove the host safeguards to make the new prototype appear equivalent.
