# Graph language design

- Current sections define design intent.
- History records approaches explored, not additional requirements.
- Core semantics, host/storage protocol proposals, and open encodings have different status. A concrete host schema below does not make its fields or policies language primitives.

## Nodes and pairs

- Node: an immutable set of ordered pairs `(L, R)`, named by an id. Access is a request to an available capability; projections, construction, and submission are interpretations of that one operation. No primitive must enumerate the rows.
- A stored node's id is its content address (CID). A handler may supply stored rows, implicit/computed rows, native behavior, a graph-defined interpretation, an alternative parser, or a remote service. Its representation is private; its request and evidence contract is observable.
- Node ids name subjects, patterns, and capabilities in requests. An id alone supplies neither a handler nor permission to use it; the interpreter must have a corresponding capability in scope.
- Both operands: structured nodes. Empty node: no pairs.
- Literals, patterns, and computations: graph structure; no node-data payload.
- Operand order matters. Row enumeration order does not. Identical rows deduplicate.
- A CID identifies syntax; different syntax may have equivalent meaning.
- Reusing a function CID shares immutable structure by value. Updating one application's graph creates new CIDs along its edited path; it does not change other references to the function.
- Projection connections belong to the application graph. Do not keep mutable argument assignments globally against the shared function CID; separate invocation identifiers are not required merely to isolate pure structural evaluation.
- All graph access crosses one attachment/handle boundary. Primitives and UI peers receive scoped handles, never a separate graph store or registry.

## Minimal peer runtime: proposed boundary

- Public interaction has two roles: send/receive an expression request, and establish/accept a peer attachment. Answers, continuation calls, disconnection, cancellation, and capability negotiation can themselves be requests once an endpoint is available.
- The host supplies the first root endpoint and installs the initial native implementations. Attaching to a parent is then a request through an existing endpoint; accept returns a scoped connection/handle and the bindings it grants. A root need not have a graph parent.
- Attaching a live peer creates a receiving endpoint and its local context. Navigating a handle into a node does not create a new peer. Parent/child topology alone grants no access to sibling or private capabilities.
- Necessary local machinery: retain/build immutable graph descriptions and endpoint state, associate available native implementations with scoped bindings, and schedule/deliver messages. These are host responsibilities behind the handle, not additional language-level query/eval/store methods.
- An owner enforcing exclusive acceptance must make checking and updating its grant indivisible relative to competing submissions. A serialized local transition can provide this for one owner; distributed ownership requires its own protocol. No global lock service or consensus mechanism is implied.
- Persistence, hashing/signature verification, clocks, external I/O, and durable journals are capability implementations supplied where needed. A minimal local peer need not implement every host's capability set; external-effect protocols still require their stated persistence/recovery guarantees.
- Matching, case selection, quotation, variable resolution, solving, and modality composition belong to supplied interpretations. Specify the initial native interpretation and how it can apply graph-defined handlers; an interface alone does not define those semantics.
- Sending may acknowledge local acceptance/delivery without reporting a computed answer. No default exactly-once delivery, response deadline, or whole-graph completion guarantee follows from the interface.
- Attachment contract still to choose: peer versus connection identity, initial trust/grants, multiple parent connections, delegation to sub-peers, and closure/reconnection behavior. Keep transport addresses, graph node ids, and granted capabilities distinct even when represented by related graph references.

### Uniform handler contract: immediate implementation focus

- Establish one request-delivery interface and adapt every capability implementation to it before expanding evaluator semantics. A common interface must carry the same lifecycle meaning across implementations, not merely wrap several incompatible return conventions.
- Proposed TypeScript boundary, using a handle to the delivered query in the receiving attachment:

```ts
interface CapabilityHandler {
  receive(query: Handle): Promise<void>;
}
```

- Successful resolution acknowledges admission of the delivery, not evaluation, a match, or completion. Processing may continue independently. A delivery error is not a logical refutation of the query; an admitted worker may produce no answer.
- Arguments, modality bindings, evidence requirements, and continuation references are reached through the query graph as required by its capability protocol. Do not require a universal request-record schema or a separate callback/result object in this interface.
- Answers, errors, attachment negotiation, and continuation closure are further query deliveries to the corresponding available capabilities. No additional `read`, `evaluate`, `check`, `reply`, or polling method is required at the common boundary. The host still bootstraps its first endpoint/native bindings.
- Sending resolves an available endpoint and delivers to this interface. A remote adapter serializes authorized references and evidence; the receiving side creates its own local handle. Do not transfer the sender's in-memory attachment context or assume knowledge of a CID grants access.
- Native evaluators, graph-defined modalities, memory/disk persistence peers, remote adapters, UI handlers, and continuations expose this same boundary. They may use different private storage, transport, and scheduling APIs behind it; those APIs are not alternative entrances for capability callers.
- Scope is the enclosing graph context of the row: its parent node and, where inherited bindings matter, the enclosing path. Reference that context rather than inventing a separate string/UUID solely to label scope. Stable edit identities and protocol-specific occurrence identities are separate concerns.
- One conformance suite must exercise every adapter: admission without an answer, delayed and multiple answer submissions, nested calls, explicit error submissions, context/grant preservation, and value/evidence association. A silently running worker must not block unrelated delivery. Reusing a definition must not mix invocation bindings.
- Validate the boundary first with a minimal local handler and a forwarding adapter, then adapt persistence, native invocation, remote delivery, and UI callers. The richer modality, transport, and ownership protocols remain separate worked examples; do not make their entire theory a prerequisite for exercising delivery.

## Handle editing and commit

- A handle starts at the head of its attachment's ref and moves only along rows that exist. Knowing a CID reaches nothing; a node outside the attachment is reached through a row naming it.
- A node the attachment made may be held as a draft before it is placed in a row. A draft reads only nodes held locally and cannot be written through.
- Writes apply to the current head. Rows added through different handles both stay; an ancestor changed through another row is followed by its key. Replacing a node that changed since the handle read it is a stale write.
- Moving a shared head is a candidate head accepted by the approval capability bound in scope (owner approval locally; BFT as one possible policy); the transition is recorded in the derivation.
- Current-head draft edits and approved commits are distinct operations: additions may compose while authoring, but an approval for a specific previous head must be rejected as stale if that head changes. Re-approval is a new request, not a silent rebase of the old approval.
- Intended handle contract: editing operations may use stable, draft-local UUID references for nodes being edited, alongside CIDs for immutable values.
- UUID references resolve through the handle's draft. Independent applications/edits must not share mutable draft entries merely because they start from the same CID.
- Commit freezes a draft snapshot, resolves draft references to committed child CIDs, and hashes parents from those resolved rows. Publish the resulting root only after resolution succeeds; unresolved draft references cannot escape into committed rows.
- UUID-to-CID resolution preserves intended sharing; identical committed content may deduplicate. Existing immutable CID references remain unchanged.
- UUIDs used as peer/request identities may remain encoded graph data; converting draft references does not erase semantic identity or effect history.
- Keep draft resolution behind the same attachment/handle boundary.

```mermaid
flowchart LR
  D["Handle draft: UUID references + existing CIDs"] --> F["Freeze snapshot; resolve children; hash parents"]
  F --> C["Committed root: CID references only"]
```

## Relations and patterns

- Nodes may describe many relations or matches, including infinitely many through finite descriptions.
- Edges may be computed rather than stored individually.
- Patterns select matching structure; querying need not enumerate the entire relation.
- Multiple matches remain representable; a node need not identify one matching instance.

## Evaluation and dependencies

- Submit expressions to scoped capabilities; workers deliver answers by calling continuation capabilities. Submission does not synchronously await a computed return value.
- A worker may call a success continuation, call an error/refusal continuation, or never respond. Silence is not a failed check or a refutation. A scheduler may retire stale continuations without claiming logical failure.
- Independent paths can answer at different times; a dependent continuation is invoked when its required inputs have arrived. Containment imposes no node-wide firing barrier.
- Validation accepts or rejects the supplied candidate under the requested checking capability. Obtaining additional evidence can require further requests; absence of a callback establishes nothing about validity or exhaustiveness.
- No lookup rule may require proving that a silent handler has no answers before other work can proceed. Routing, scope shadowing, and search policies are supplied by the relevant modality.
- Fetch missing nodes only when a request needs them; no eager graph synchronization or automatic reachable-subgraph transfer.

```mermaid
flowchart LR
  P["Input pair p"] --> X["Result pair x"]
  Q["Input pair q"] --> Y["Result pair y"]
  X --> J["Join"]
  Y --> J
  J --> Z["Result pair z"]
```

- Dependency example: the continuation for `x` can run before `y` answers; the continuation constructing `z` needs both. No worker needs to block on the entire containing node.

## Computation with evidence

- The same row is `(constructor, projection)` when viewed as a program and `(type, proof)` when viewed as a proof. Applying its local rules constructs the value and its derivation together; these are equivalent views, not separate evaluators or vocabularies.
- ∅ (the empty node) is 0, the additive unit; `{(∅, ∅)}` is 1, the unit. No other node is privileged: no row is data, metadata, control, or executable merely by its shape. There is no privileged application marker.
- A row `(A, p)` proposes a construction of `A` from `p`; the applicable modality validates it. The left supplies a parameter for the modality capability, which determines checking and firing together.
- A nullary tag construction should need only `(T, 1)`, when T's introduction is available in scope; unit means no further argument. The tag's string/name describes or identifies its constructor, not a string that every witness must reconstruct. Exact ordinary-row introduction/checking rules remain to be demonstrated.
- Defining a named constructor and applying it are distinct constructions. Editing may introduce constructors through an authorized editing capability; execution uses available constructors rather than inventing them. Local introductions may suffice; signatures or other verification are required only by the accepting capability's policy.
- Descriptive rows remain ordinary constructions. Do not require every row describing a type to be an argument obligation of using that type; the modality determines that relationship. The earlier universal recursive structural check is not a core axiom.
- Checking is a request with type/proof references and the applicable modality/context. Aim to validate through their CIDs and evidence; the encoding remains open. A provisional checker may implement an explicit limited rule or attestation, but must not present a placeholder acceptance as established CID-level validity.
- Evidence may be CID-encoded subgraphs, signatures, or another form accepted by the requesting capability. Identity of syntax, an attestation, and a checked construction are distinct claims.
- Scopes are reached through graph paths; sharing a constructor CID does not share mutable assignments. A reference/variable modality supplies lookup, binding, and borrowing rules rather than a universal evaluator-side search algorithm.
- Scope can be recursive. Record uses of enclosing/self-referential rows in the derivation; local checking policy determines admissibility. No blanket cycle rejection or whole-graph termination check is required. Execution budgets do not constitute proof of completion.
- Retain the applied construction, input, output, modality, bindings, and premise evidence as a graph of witnessed dependencies on the proof side. Independent subrequests do not require a sequential trace stack.
- Filling a parameter creates a new application graph with the supplied bindings and retained alternatives; never mutate an existing derivation or assignments keyed globally by a shared constructor CID.
- Multiple results and derivations are valid; retain their correspondence and branch dependencies without ordering rows. Repeated constructor identities alone establish neither completion nor invalidity.
- Recording both endpoints and the selected derivation permits reversal of witnessed transitions. It does not establish equivalence of the unannotated types. Functionality, totality, and invertibility are additional obligations only where requested.

### Transport: open rule

- `(B, A)` does not mean recursively rewriting A to B inside a proof. Do not implement that substitution as transport.
- Direction to explore: matching tags identify corresponding structure in the left and right of a row; an applied row may redirect an operation from the right to the corresponding left structure.
- Specify one concrete input row, applied row, output row, and validating evidence before fixing the transport rule. Tag matching/cancellation to unit is a candidate, not an established rule or authority grant.
- Relate this operation to abstraction and the equality transport below explicitly; they are not interchangeable by terminology alone.

## Peers, requests, and evidence

- Request view: left declares a construction/query; right supplies its argument and witnessed dependencies. A modality capability interprets both views of the same row.
- A goal or `solve` request belongs on the left. Solving constructs witnesses on the right, not a success marker in place of evidence.
- Introducing an accepted peer/capability into scope makes it available as an assumption; discovering a peer CID alone does not grant authority.
- Distinguish an available handler from its answer: the handler can satisfy requests; each answer must meet the query and the scope's evidence/authority rules.
- Preserve each value's association with its producer and derivation. Multiple answers are valid; they do not assert equality between their values.
- Answers may arrive independently. No answer yet is pending, not refutation; some answers do not establish that enumeration is complete.
- Signed requests bind query, inputs/assumptions, modality, recipient, continuation binding, and requested evidence. Signed answer submissions reference the request and continuation and bind the returned result/evidence.
- Imported assumptions retain their introducing peer, request, and scope; conclusions retain dependencies on them.
- A result without its derivation is an attestation, accepted only where the request/context permits it.
- A signature authenticates a peer's statement that it followed a modality; it does not prove compliance. The accepting scope either trusts that attestation or requires evidence it can check under an accepted interpretation. Supplying a modality parameter to a remote peer does not enforce its behavior.
- A local continuation owner can enforce its own selection/submission grants and reject unsupported remote answers. It cannot thereby prevent a remote peer from performing unreported external actions. Retain the distinction between locally enforced rules, trusted observations, and checked derivations.
- Signature chains link predecessors explicitly; chain order must not depend on row enumeration.
- Concrete row encoding and signature/authority checking rules remain to be specified.
- UI, filesystem, and remote peers use the same introduction mechanism. A local import may use a host attestation; the accepting scope still controls its authority.

## Attachment host and sub-peers

- Intended topology: the attachment host serves the device root. UI, evaluator, syntax adapters, persistence, and remote-transport peers attach beneath that local root.
- `home` is a child of the device root, shared through group synchronization among remote peers accessing the graph under the same identity. Sharing `home` does not imply sharing the device root or its local native attachments.
- Persistence supplies requested nodes through the same scoped peer request/answer mechanism. Possessing a CID does not materialize its content; peer handles obtain missing content on demand and may retain verified local copies.
- Group synchronization exchanges authorized shared-state updates; fetch their node content on demand, without eager reachable-subgraph synchronization.
- A host is itself an attached peer. Sub-peers attach beneath it and register capability offers in its scope.
- Every peer, including the evaluator, owns a handle and attachment context. Navigation handles within one attachment are not separate peers.
- Shared storage does not merge peer identity, introductions, or message ownership. All storage access crosses handles.
- The host routes calls; the evaluator is a supplying peer. Neither requires a separate process.
- Initial local routing policy over a finite registered offer set: zero → unresolved; one → dispatch; several → request selection. This is one host policy, not a requirement to choose before every query; another modality may request answers from several eligible handlers.
- A recorded delivery keeps its route and accepted submissions. Later policy changes affect unassigned/new requests, not the identity of already dispatched work.
- Local peers use host attestations. Remote signatures, delegation and disclosure require additional verification.

```mermaid
flowchart TB
  G["Saved graph head"] --- H["Attachment host • own handle"]
  H --- U["UI • own handle"]
  H --- M["Markdown • own handle"]
  H --- Y["YAML • own handle"]
  H --- E["Evaluator • own handle"]
  U -->|"register offer / introduce edit"| H
  M -->|"register offers"| H
  Y -->|"register offers"| H
  E -->|"register offers"| H
```

### Persistence peer

- A sub-peer with its own attachment; one per kind of reference (CID store, UUID drafts, remote addresses), all answering the same read request.
- Local CID-storage profile: a read names a path from an explicitly granted root. The grant permits traversal only under this profile, and each step must be a row of the node above. This differs from the exact-CID disclosure profile for independent peers; a bridge must preserve the grant's policy rather than widen it implicitly.
- Grants are rows of the persistence peer's graph, under `serves(requester)`: a chain of grant and revoke entries. A requester's own stored heads are granted to it; delivering a message grants the recipient the message.
- A node a requester wrote may name only nodes it was given; a node it was given may name what it names. Naming a node is not reading it.
- Revoking stops later reads down from that root; what was served stays served.
- Retain persistence requests and answers where the journal policy requires them. Reading application content does not edit that content; delivery/receipt evidence may advance the requester's mailbox or journal head. Do not promise an unchanged whole-peer head while recording callbacks there.
- Requests for missing content use available persistence capabilities and resume dependent work through continuations. Node fetch and structural projection share this mechanism; a storage handler may provide complete finite nodes without imposing enumeration on all handlers.

### Workbench sub-peers

| Sub-peer | Registered capabilities | Other responsibilities |
| --- | --- | --- |
| `ui` | `format-text` | Source proposals/approvals, undo/redo, routing-policy choices, result display |
| `markdown` | `parse-markdown`, `concatenate` | Compile template queries and assemble output text |
| `yaml` | `parse-yaml`, `lookup` | Construct structural values; answer projections from introduced providers |
| `evaluator` | `overlay-mappings`, `evaluate-template` | Merge frontmatter/defaults; apply compiled projections; request formatting/concatenation |

- Native implementations receive only the receiving peer's request handle.
- Each sub-peer has its own attachment, peer identity, native table, ref (`workbench/<name>`) and head. Its application handle navigates into its root's `content` field.
- Sub-peers exchange nodes only through the persistence peer, by grants: the caller gives the host its call, the host gives the recipient the message, the recipient gives the host and the caller its response.
- A message is delivered by being added to the recipient's inbox; the recipient reads it there and answers it in a work row of its own graph.
- Receiving native code is trusted local code, not a sandbox for arbitrary remote implementations. A stored offer alone cannot install native code.

### Local host protocol proposal

All names below are graph vocabulary keys, not payload fields outside the graph. Record schemas are protocol-level proposals, not privileged row shapes; revise them with the continuation/modality contract before fixing an encoding.

| Location / record | Rows or fields |
| --- | --- |
| Host scope | `(host-peer, descriptor)`, `(peer identity, descriptor)`, `(capability, offer)`, `(offer, intro)`, `(host-journal, chain)` |
| Peer descriptor | `peer-endpoint`: `identity`, display `name`, `parent` host identity; host descriptor has empty parent |
| Peer root | `endpoint`, `content`, `inbox`, `outbox`, `offers`, `work`; scoped modality/persistence/dispatch bindings |
| Delivered request | `(request, context)` under `work`: the routed context, local expression, and response sub-capabilities |
| Peer content | Scope identity, native capability bindings, registration introductions, and application content/history |
| Capability offer | `capability-offer`: `capability`, `provider` peer identity, `handler`, display `name` |
| Routing policy | `routing-policy`: `capability`, selected `offer`, introducing `actor`; retained `intro` links the previous policy |
| Policy binding | `(route-for(capability), routing-policy)` in host scope; removing the binding restores automatic single-offer selection |
| Scoped offer restriction | `(offers-for(capability), offer)` rows; nearest declaration replaces host offers; an empty-node sentinel exposes none |
| Call identity, where required | `requester`, `scope`, occurrence `identity`; a transport replay names its original delivery, not a fresh effect or another alternative |
| Host delivery | Request, scope, route, continuation bindings, and witnessed submissions; no single outcome slot or mandatory result-query interface |
| Routing decision | `request`, `host`, selected `offer`, candidate snapshot, delivered `context` grant, selected policy or `only-eligible-offer` |
| Pending route | `routing-choice`: call identity, capability, requester, input, eligible offers, missing/choice reason |
| Messages | Expressions submitted to the destination capability; answers/errors are expressions submitted to their corresponding continuation capabilities |
| Delivery evidence | Route, submitting provider, request, continuation, answer and its dependencies; private subcalls need only be disclosed when required and permitted |

- A mailbox/journal is a chain of entries in its peer's head, newest first: each `(previous, entry)` and `(message, m)`. A peer writes only its own mailboxes; the same immutable message is retained in sender outbox, receiver inbox, and host journal.
- The mailbox chain records delivery order for this host protocol. It is not the proof dependency graph and does not make independent computations depend on all earlier messages. Mirroring each message through a central host is a topology choice, not a core peer requirement.
- Native registration identities are local names (`workbench/ui`, etc.); they are not cryptographic identities or authorization by themselves.
- The UI's **Peers & routing** panel shows connected peers, capabilities, message counts, and policy selectors. The graph explorer exposes the underlying rows without showing CIDs as user-facing identities.

### Dispatch and persistence

```mermaid
sequenceDiagram
  participant U as Requesting peer handle
  participant H as Host handle
  participant P as Supplying peer handle
  U->>H: Submit expression and continuation bindings
  H->>H: Resolve visible offers + recorded policy
  H->>H: Persist request, route, both mailbox copies
  H->>P: Deliver expression in granted context
  P->>P: Construct local invocation subgraph
  P->>H: Submit answer/error to continuation capability
  H->>H: Validate submission grant; journal acceptance
  H->>U: Deliver continuation expression + evidence
  Note over U,P: Submission and answer delivery are independent events
```

- Before dispatch: publish the caller's constructed nodes; resolve the single scope; snapshot offers and routing policy; checkpoint request/message evidence.
- Delivery: use the recipient's own attachment and native implementation. A per-call grant carries the request scope, introduced providers, and inherited offer restrictions; it selects the exact native handler for this delivery.
- The grant is an invocation view, not a copy of the caller's whole scope. Native tables and peer identities are never copied between attachments.
- On answer submission: retain recipient evidence; validate request/attempt/continuation links and the submission policy; record accepted answers in both endpoints and the host journal. Native execution is a local attestation, not a general proof check.
- Re-delivery of a journaled effect must not silently execute it again. A new request's meaning comes from its expression and capability protocol, not a universal polling-versus-running switch. A dispatched request may receive zero, one, or several answer submissions.
- Missing/ambiguous routes remain graph requests. Selecting a policy can resolve an unassigned request; it never silently reroutes an already dispatched one. Silence or an uncertain effect does not authorize automatic replay.
- Host mutations use a serialized write queue; handler execution stays outside it, allowing nested calls without locking the host. Each peer's mailbox writes are serialized the same way.
- Browser checkpoints persist nodes before moving the saved head; a changed saved head is rejected. This is a local checkpoint mechanism, not a transactional multi-process consensus protocol.
- Reopening reinstalls known local implementations and restores graph state/messages. It does not replay the journal. Previous workbench source history is retained when first attaching the new UI endpoint.
- Retained messages are evidence; cleanup and retirement must respect the continuation lifetime policy. Deleting a local reference must not retract another peer's copy or imply external-effect reversal.

## Scoped refusal and disclosure

- A refusal ends that handler's attempt at the request. Other handlers/peers remain available unless the surrounding policy says otherwise.
- Refusal supplies neither an answer nor a refutation; logical bottom retains its separate proof meaning.
- Express refusal policies and their reasons as graph rules/outcomes, handled through the same scoped dispatch as other results.
- Distinguish declining computation from withholding evidence: private premises may support an authorized public result.
- Disclosure applies to returned evidence and subsequent reads of its dependencies; knowing a CID does not grant access.

### Independent peer boundary and signatures

- Independent graphs own separate interpreter attachments, native handlers, caches, and private keys. A local host's sub-peer bridge is currently trusted shared access, not isolation from other local native code.
- Disclosure grants a specific recipient access to exact node CIDs. Neither receiving a CID nor reading its parent grants descendant access. A disclosed node necessarily reveals the CIDs in its rows; do not disclose that node if those references are themselves sensitive.
- Recheck grants for each served read and returned value/evidence. Withholding a node prevents future service; it cannot erase copies already disclosed. Release a separate public attestation when the full derivation is private.
- A requirement for a signature by public key K is an evidence requirement. A scoped signing capability can construct that evidence; verification establishes what K signed, not permission for every capability. Keep signing authority separate from signature possession.
- Bind signatures to the protocol, participants, exact expression/answer, modality and continuation bindings, and any session/delivery identities required by that protocol. Approve the statement to sign; do not expose an unrestricted signing oracle. Private keys remain behind their native attachment.
- Signed peer links use pinned keys and bound expression/continuation messages through the same capability request contract. Disclosure to a remote peer grants exact CIDs; a grant reaches nothing below them.
- Remote capabilities install through explicit scoped offers. Input roots must first be supplied by the caller. Native handlers remain responsible for validating input-directed accesses; this is not a sandbox for hostile handlers.
- Returned value/evidence CIDs require explicit disclosure. A finite-node response must verify against its CID before admission; computed projections require evidence accepted by their requesting modality. Do not automatically import the remote proof tree.
- Suppress transport replay and retain uncertain deliveries without collapsing distinct answer submissions. Specify crash recovery, cross-session retries, and continuation ownership before using remote effects that require those guarantees.
- Exercise independent handles and signing keys with an opaque relay: lazy reads, withheld descendants, unauthorized requests, undisclosed answers, tampering, replay, continuation closure, and grant withdrawal.

```mermaid
sequenceDiagram
  participant A as Graph A / interpreter handle
  participant P as IPC relay
  participant B as Graph B / interpreter handle
  A->>P: Signed expression + input reference + continuation
  P->>B: Relay unchanged
  B->>A: Signed read request for input CID
  A-->>B: Explicitly disclosed rows only
  B->>B: Verify evidence; interpret through local modality
  B->>A: Signed submission to continuation (result/evidence refs)
  A->>B: Optional further query through supplied capability
```

- Retirement decision: use the new handle foundation. Preserve the old lessons (device/home separation, scoped offers, authenticated node provision, relay acknowledgments); remaining legacy consumers still need replacement before deleting their supporting source files.

## Requests, modalities, and choice

- One exposed operation: submit an expression/query to a capability available to the receiving peer. An unevaluated function on the left can request construction; an answer can come from existing rows, computation, or delegated requests. Query and handle are not separate primitive methods.
- A pattern request yields references to matching rows and evidence of the match. Node fetch, projection, checking, unification, execution, and editing use the same request mechanism; their interpretation and evidence requirements are supplied by capabilities.
- On receipt, create an expression in the receiving peer's local invocation subgraph, applying the supplied argument through its available handler for the requested capability. Peer-local global bindings are not authority over every peer's graph.
- A sub-handler is called as a sub-peer. Instantiate its response capability within the parent's invocation subgraph; answering means submitting an expression to that capability. The caller need not see the subgraph unless evidence disclosure is requested and granted.
- UI actions also create and evaluate expressions; edits retain their action and approval evidence rather than bypassing the construction mechanism.
- A peer normally calls the provided continuation directly. There need not be a separate operation to retrieve a completed result. A peer may instead provide a reference/capability for further queries, including independently available parts of a result.
- What is queried determines whether an operation is performed, an existing occurrence is observed, or further computation is requested. A repeated expression CID alone defines none of those policies. Where a protocol needs occurrence or replay identities, encode them in its graph; do not impose a universal result-polling API or fresh invocation id on pure evaluation.
- Native, graph-defined, parser-backed, persistence, and remote implementations obey the same request/evidence contract. Supplying a capability does not automatically make its answers trusted or reveal its private implementation.

### Modality composition and quotation

- The left node has a parameter accepting a modality capability. That capability supplies both checking and firing behavior; it is not a privileged marker or a fixed enum of modes.
- Modalities are constructed from other modalities through ordinary graph applications. A linear modality may request variable/reference interpretation before enforcing a resource-use rule; that interpretation may itself request scoped resolution or persistence.
- Retain component requests, bindings, and their evidence dependencies. Checking follows the dependencies of the selected rules; it is not automatically reverse execution. Validate an ownership witness without re-performing the acquisition it attests.
- Trees of modality constructions may share immutable subgraphs. Sharing a modality definition does not implicitly share a particular mutable binding, choice, or resource-use record.
- Quotation/literal interpretation and variable declaration/reference are candidate modalities. Their relation to CID/persistence interpretation is an open design question, not an identity imposed on them.
- Syntax versus evaluation remains to be worked out through the modality parameter; do not introduce a dedicated syntax-inspection capability as a settled interface. An expression's shape or mere visibility must not trigger its execution.
- Candidate example: the same expression with one modality binding answers about its row structure, and with another binding performs its construction. These are applications of supplied modality definitions, not built-in syntax/eval switches. If the binding lives in the surrounding application, the expression's own CID need not change.
- Example to resolve, using `e = (f, a)`: bind the modality parameter in an application of e. A literal interpretation should establish the row's structure without invoking f; an execution interpretation may apply f to a and return its derivation. These behaviors are requirements for the example, not a completed graph encoding.
- The same expression interpreted under different modality bindings is a different application/context even when its syntax CID is shared. Evidence must retain the binding used; caching by expression CID alone must not mix those interpretations.
- For a nested expression, compare passing the parent's modality, resolving a child-local binding, and explicit delegation by the parent modality. Do not silently cross from literal interpretation to execution while inspecting a child. Whether quotation captures bindings or preserves unresolved references remains open.
- Open: the ordinary-row encoding of the parameter, how it is resolved before interpretation, whether a parent passes or replaces it for child expressions, how nested quotation preserves references, and how checking records the selected interpretation. Work through one actual graph example before fixing those rules.
- Capabilities, parameters, and descriptions are ordinary rows. Their name/icon/string structure need not be reconstructed as an input to every application; the chosen modality defines its role.

### Continuations and submission ownership

- Different parts of a graph may answer independently. Multiple calls to a continuation supply witnessed alternatives (sum/choice possibilities), not an implicit conjunction or an automatic selection. Downstream consumers select or explicitly combine them.
- Proposed lifetime mechanism: a producer holds an evidenced submission lease/lock for the continuation and may submit answers while it remains valid. This is a capability protocol to specify, not a new primitive lock opcode.
- A caller may request closure after the first accepted submission instead of permitting multiple submissions. Acceptance and closure must agree at the continuation owner so concurrent submissions cannot both consume a single-use grant. Record the accepted submission; this is an explicit arrival-based policy, not a first-row rule for unordered sets.
- Open: ownership/delegation, scheduling or expiry, close/revoke races, error-continuation lifetime, stale cleanup, and distributed enforcement. Closing a continuation prevents later acceptance; it does not undo accepted answers or external effects, or prove all possible answers were enumerated.
- An error/refusal concerns the responding attempt unless the parent protocol explicitly closes wider work. Other workers' answers remain possible. Silence requires neither a failure callback nor proof of no matches.

### Case selection through submission grants

- A case modality composes matching, selection/ownership, and branch execution through ordinary requests. No primitive case opcode or privileged lock-shaped row is required.
- A branch offer supplies the branch reference, extracted bindings, and evidence that its pattern matches the scrutinee. Matching establishes eligibility; the selection capability decides which eligible offers may proceed.
- For a known disjoint constructor such as `Left(a)`, evidence of that constructor can select its branch without executing the `Right` branch or waiting for a non-answer from it. Concrete sum/tag encodings still need the worked definitions specified below.
- For exclusive effectful execution: validate an offer, accept the selection and consume its single-use grant in one owner transition, then provide the chosen branch with permission to execute. Pure matching/speculation may precede selection; effectful branch bodies require the execution grant.
- Closing a result continuation after its first answer limits accepted results; it cannot undo effects already performed by competing branches. Selection and result continuations may have different lifetimes: one selected branch can still yield several witnessed answers.
- Overlapping patterns require an explicit policy: retain alternatives, use a chooser, accept the first valid arrival, or respect a declared priority. Row order supplies no priority; a slow earlier case is not a failed case.
- Default/ordered cases need evidence of earlier mismatch or an agreed finite-constructor dispatch rule. Silence and cleanup do not establish non-matching or exhaustive coverage.
- Remote branch selection may be attested or independently checked according to the acceptance policy. A signed claim to hold a grant does not itself demonstrate exclusive ownership; use the owner's accepted transition/evidence required by that protocol.

### Selection and correlation

- Preserve alternatives until a request calls for selection. Multiple matches alone do not request a choice.
- Selection stored at a reference permits that reference to select independently. Selection stored with shared content is shared by consumers reaching that selection binding; merely sharing an alternatives node does not choose a value.
- A choice request identifies its occurrence, candidates, and selection requirements; its answer retains selected candidate identity and chooser evidence. Labels and row order are not identities.
- Human, local, and peer handlers may supply choices. Several eligible handlers remain alternatives until an explicit policy selects or combines them.
- A set/list is a value; alternative answers are separate witnessed possibilities. Selecting or aggregating them requires an explicit operation. Empty collections need an explicit failure/default policy; unordered sets supply no implicit first element.
- Explore alternatives through separate branch environments. References to the same selection binding agree within a branch; joining conflicting selections is invalid. Independent selections may combine.

```mermaid
sequenceDiagram
  participant A as Requesting peer
  participant B as Receiving peer / modality
  participant S as Sub-peer
  A->>B: Expression + modality binding + continuation
  B->>B: Record local invocation and dependencies
  B->>S: Subexpression + scoped response capability
  S->>B: Submit answer to response capability
  B->>A: Submit result reference + evidence to continuation
  Note over A,B: Further answers require a valid submission grant
```

## First implementation boundary

- Encode expressions, continuation bindings, attempts, assumptions, answers, selections, and refusal as ordinary graph nodes. Fix their checking and scope rules before extending execution; do not create a separate proof AST.
- Start with one local request path that records delivery before running a worker and accepts later callback submissions. Distinguish delivery acknowledgement from a computed answer; no synchronous result or polling contract is required.
- Work through a modality-parameter example for literal structure versus execution before choosing its encoding. Then compose a reference modality with a consumer and retain the dependency evidence.
- Exercise human choice through the same continuation mechanism: submit, accept alternatives, select or decline, resume, inspect evidence, persist, reload.
- Preserve independent results; express synchronization through explicit dependencies/joins.
- Route UI reads/actions through graph handles and scoped handlers; derive controls from requested inputs and render answers/refusals without exposing CIDs.
- Require checks for silent and delayed workers, independent partial answers, shared/reference-local selections, refusal isolation, scope boundaries, evidence association, and reload without replaying committed effects.
- Before adopting continuation ownership, specify and test multiple submissions, close-on-first acceptance, concurrent close/submission, late answers, and verification of the submission grant. Do not infer those guarantees from a local callback alone.
- Extend the same request contract to signed peer exchange; retain journal-before-dispatch and explicit recovery for uncertain effects.

### Application envelope proposal

- These are proposed application records, not mandatory fields of every primitive request. An actual protocol must identify which fields and relationships it requires before accepting its messages.
- Records use proposed nullary tag witnesses `(record-tag, 1)` and single-valued `(field, value)` rows. Vocabulary identities are ordinary graph nodes; their encoding supplies no evaluator opcodes or automatic authority. The tag introduction rule still needs a worked ordinary-row definition.
- Set fields use nodes of `(member, 1)` rows. Duplicate members collapse; distinct witnesses remain distinct members.
- Scope and binding identities distinguish contexts; protocols that need request, attempt, or candidate occurrence identities supply them explicitly. A scope identity is not an authority grant, and pure requests need not acquire a universal occurrence identifier.

| Record | Required information |
| --- | --- |
| Assumption | Binding identity, scope, statement, introducing peer, source |
| Request | Expression/query, argument reference, modality binding, scope, assumptions, requester, recipient, continuation bindings, acceptance policy; occurrence identity when the protocol needs one |
| Attempt | Occurrence identity, request, provider, handler |
| Answer | Attempt, value, evidence, assumption dependencies |
| Choice / candidate | Candidate snapshot and selection requirement / candidate identity, value, evidence |
| Selection | Attempt, candidate, evidence, assumption dependencies |
| Refusal | Attempt, reason |
| Branch | Selection records that must agree on shared request occurrences |
| Introduction | Actor, scope, introduced subject, source action, previous value |
| Continuation binding | Parent invocation, receiving capability, permitted submitter, acceptance/lifetime policy; proposed ownership evidence |

- Initial boundary: local scoped callback delivery and explicit assumptions; keep continuation-ownership and modality encodings provisional until their examples and rules are fixed. A finite choice snapshot is distinct from an open stream of answers.
- Inspect against the caller's expected request/scope. Reject mismatched links, undeclared dependencies, malformed records, and selections outside the offered snapshot. Missing required nodes remain pending.
- Envelope validity is not acceptance: evidence, its actual free assumptions, authority, and policy still require checking. Claimed dependency lists and peer fields are not proofs or signatures.

## Bindings and goals

- Constructor projections express parameters in the same graph. Unmet projections leave the constructor available for composition; an empty proof workspace does not introduce a parameter by itself.
- Candidate solving request: an ordinary row such as `(solve, ∅)` asks the available solving capability to find a suitable witness. It is not a universal special form. Abstraction via tags/transport and the reference modality remain to be defined together.
- External parameter describes where an input comes from; rigid argument describes what a solver must treat as given. These are not necessarily separate primitive kinds. The modality determines which bindings can be solved, borrowed, or supplied externally.
- `intro`: a rigid local assumption/argument. Identity includes its binding scope; display name alone is insufficient.
- `goal`: an unresolved witness to construct. Solutions may use only assumptions available in its scope.
- Preserve alternative solutions separately. Uses of the same resolved binding agree within a solution; reference-local choices may be independent, while shared selection bindings must agree.
- Resolving a goal records evidence and substitution in a new graph version; it does not change a given argument.
- An unresolved goal is not `Void`; an introduction is not a global proof. These roles are distinct from implication arrows.
- Empty graph structure is not automatically logical bottom. `bottom -> A` is not an introduction of `A`; use a scoped assumption declaration with provenance.
- User-originated creation/editing and capability introduction leave an `intro` witness. Internal construction of immutable syntax does not itself assert or authorize that syntax.

## Edits and history

- Keep proposals, approvals, committed before/after states, and their introducing peers in graph evidence.
- Commit only against the proposal's expected prior state; do not silently rebase a stale approval.
- Undo/redo select recorded committed states without deleting evidence. Divergent redo successors require a choice.
- Reversing graph state does not reverse external effects; use explicit compensation and never replay uncertain effects automatically.

```mermaid
flowchart LR
  C["Context: x : A, f : A -> B"] --> G["Goal: ?g : B"]
  G --> W["Witness: f(x)"]
  W --> S["Solution: ?g := f(x), in this context"]
```

## Products, sums, and matching: encoding requirements

- Before extending equality/transport, demonstrate products and sums using the ordinary row semantics. Concrete encodings remain open; notation below specifies required behavior, not privileged node tags.
- Product: `first(pair(a,b)) = a`; `second(pair(a,b)) = b`. A product witness supplies both components; sibling alternative rows do not automatically form a conjunction.
- Sum: `match(inl(a), f, g) = f(a)`; `match(inr(b), f, g) = g(b)`. Preserve constructor choice and payload, including when both alternatives have the same payload type/value.
- Branches are alternatives selected by their right-hand patterns. A selected branch joins its own requirements; evaluating one constructed sum value does not require evaluating the other branch body.
- For a total match, establish constructor coverage separately from running the selected branch. General overlapping patterns retain all applicable results unless an explicit choice policy selects among them.
- A collection of possible sum values is distinct from one sum value with a known constructor; retain each alternative's witness and correlations.
- Keys, constructor labels, and `intro` must earn their meaning through the same rules. Do not silently interpret some claim/evidence rows as arbitrary metadata fields.
- An accepted assumption can satisfy a request for any admissible witness; it does not erase other values, derivations, or requests for a particular computation's result.
- Curry–Howard connects typed application to derivation; it does not identify a constructor with its resulting claim. Demonstrate that connection in the encoding rather than assume it.

## Equality and transport

- Keep distinct: identical syntax, successful execution, equality evidence, and indistinguishability under permitted observations.
- Context supplies available operations; the language must still specify observable outcomes. Adding operations may distinguish previously equivalent values.
- Equality goals retain endpoints, type, and scope. An assumed equality remains conditional on its context.
- Equality evidence supports reflexivity, reversal, composition, and congruence for permitted constructors.
- Transport: given `p : Eq_A(a, b)` and `v : T(a)`, construct evidence for `T(b)` under the chosen equality rules.
- Observational equality permits transport only through families that respect that observation equivalence.
- Goal substitution instantiates an unknown; transport moves evidence along an established equality. Neither equates arbitrary given arguments.
- Reversing a history recovers its input; it does not alone justify equality or unrestricted transport.
- Two implication witnesses give mutual implication. Type equivalence additionally needs round-trip witnesses `g(f(a)) = a` and `f(g(b)) = b`, uniformly for all inputs; finite examples alone do not establish infinite cases.
- Retained arguments/choices can make witnessed transitions reversible. Erasing that evidence need not preserve an inverse; type equality additionally depends on the chosen equality rules.
- Preserve the argument/choice witness across both sides of a proposed round trip; state equivalence over those witnessed states, not over an erased result.
- Concrete equality constructors, observation rules, and supported dependent type formers remain to be selected.

## Lists and maps

- Lists expose elements through positional keys.
- Position specifies placement, not execution order.
- List/map translations must preserve positions and dependencies.

## Exponent view

- Read `(L, R)` as `L^R` in this view.
- Both operands may be arbitrary nodes; `R` need not encode a number.
- Numeric multiplicity is a specialization.
- Expansion laws, composition laws, categorical foundation, and choice semantics remain unselected.

## Implementation questions from the documentation audit

- Bootstrap: which host-installed binding interprets the first request, reads its modality parameter, and constructs the first graph-defined handler? Specify a finite example without assuming an already functioning universal checker or privileged tag recognizer.
- Modality binding: where is the parameter declared and supplied, what constrains acceptable modalities, and how does a nested request inherit or replace it? Demonstrate literal and executing interpretations of the same expression with distinct evidence.
- Binding lifetime: are values/definitions captured at submission or resolved when a continuation runs? Specify what happens when a scope changes between those events; authority revocation and a captured immutable value need not have the same lifetime.
- Peer attachment: what exactly does acceptance return, which capabilities are introduced, and how do root bootstrap, invocation sub-peers, disconnection, and multiple connections relate? Distinguish an endpoint from a navigated node handle and a persisted peer description.
- Answer identity: identical rows deduplicate, but a transport retry, a distinct derivation of the same value, and a second legitimate submission may have different meanings. Define when a protocol records occurrence identity and how acceptance survives reconnect/reload without inventing a universal polling operation.
- Ownership: who owns the selection/submission grant, how are its check/update serialized, and how do delegation, expiry, cancellation, and late messages interact? A native callback or signature alone does not implement the advertised lock semantics.
- Matching and evidence: give ordinary-row examples for nullary tags, literal positions, products/sums, and case match/mismatch. Decide what a provisional checker actually checks and which assumptions it trusts; signatures and equal CIDs cannot stand in for every judgment.
- Representation: distinguish finite CID serialization from references to implicit/computed handlers. Define how such a reference is encoded and reattached; child-CID hashing cannot by itself commit a directly cyclic draft. Recursive scope or a finite description of recursion does not require a cyclic stored object.
- Grant composition: the local path-grant and remote exact-CID profiles deliberately differ. Specify how an attachment delegates one to another, which authority it can attenuate, and what evidence a bridge must preserve. Neither cached content nor an advertised id upgrades a grant.
- Transport: establish the tagged left/right correspondence and one operation across it before implementing transport, abstraction through it, or dependent equality. Keep this separate from the already defined message-delivery role of network transport.
- Small-core acceptance target: attach two local peers; supply a modality; submit an expression; let one worker remain silent while another answers; accept separately witnessed alternatives; select before one branch's effect; inspect its derivation without replay. Keep remote ownership, rich equality, and arbitrary implicit parsers as extensions of explicit contracts.

## Historical approaches

### Typed task graphs

- Model tasks as types; left/right edges as instruction and target.
- Combine graph edges with node payloads and explicit type primitives.
- Aim: one representation for data, executable tasks, and their requirements.

### Binding as proof

- Explore pattern matching as production of equality evidence (`Eq`, `refl`).
- Treat holes as requests fulfilled by bindings; explore dependent and modal types.
- Aim: connect matching, substitution, capabilities, and proof checking.

### Scoped refs and handlers

- Represent declarations, proposals, accepted values, and pinned library instances through refs.
- Resolve capabilities through scope; route native effects through handlers.
- Explore permissions, peer relays, resource grants, and transactional commits.
- Aim: share work and authority without exposing private dependencies.
- Earlier scratch notes proposed `provideNode` as the universal peer entry and cut-off refs as replacements for every mask/grant. These are historical proposals, not requirements of the expression/attachment contract; current grant profiles and reference modalities must be specified explicitly.

### Projection-based evaluation

- Treat rows as applications; interpret function rows as `(continuation, projection)`.
- Project from an input and pass matches to continuations; retain derivation witnesses.
- Explore handles, parent scopes, virtual rows, and peer requests through the same graph.
- Earlier whole-node success gates gave way to the current goal of local dependencies and explicit joins.

### Graph-only representation

- Move literals and metadata into nodes made only of pairs.
- Aim: use one structural representation for data, patterns, functions, and peer interaction.
- Separate finite descriptions from potentially infinite computed relations.

### Foundations explored

- Inheritance calculus: structural combination and inherited definitions.
- Lambda calculus and Narya: existing accounts of functions and dependent proof checking.
- Relations, Scott graph models, and co-Kleisli constructions: application via input dependencies.
- Spans, pullbacks, and slices: witnesses, compatible joins, and context.
- Polynomial functors and multinomial expansion: structured exponents and grouping terms.
- These comparisons informed the design; none was selected as the language's foundation.

## Retained reply handles: initial executable boundary

`shared/sync/peer.ts` is an isolated first implementation of delivery through retained handles. It is imported directly, not through the legacy sync barrel. A reply-handle node records destination, socket occurrence identity, and requirements. A query's left-node context can reference that node by CID. A recipient can retain that CID after delivery finishes and later attach to it to submit an answer. An unavailable descriptor or socket yields no answer.

`Peer` accepts transport adapters, exposes local sockets, attaches to exposed descriptors, and schedules an injected worker after accepting each row. Socket acceptance is checked on the receiving side using the adapter-authenticated sender identity. Worker completion is independent of delivery acknowledgment. Native acceptance policies and workers are explicitly installed host code; graph descriptions never install code themselves.

This first slice intentionally does not replace the existing invocation/workbench path. Socket registrations and worker scheduling are process-local; retaining the descriptor in graph storage does not yet restore the receiving socket after restart. There is no automatic dependency wake-up, replay, exactly-once processing, or group resolution implementation. Transport adapters must enforce authentication. The initial transfer adapter eagerly carries the reachable graph of the submitted row; it should only be used for deliberately disclosed query graphs until demand-driven transfer is integrated. The scope of a write is the exposed socket; broader read access and delegated constructor permissions remain governed by future graph-defined policy implementations.

## Semantic foundations, correspondence matrix, and kernel port plan

An independent experimental Lean 4 formalization (19 modules, zero `sorry`s, kept separate from `shared/kernel/FosKernel.lean`) tested how much of the language emerges directly from pure recursive nodes `Node = finite set of (Node, Node)` under the five-rule operational core already present in `FosKernel.Step` (`hit`, `id`, `chain`, `rowLeft`, `rowRight`). Results below explicitly distinguish mechanically proven theorems, proposed architecture, and open obligations.

### Layered variable, correlation, and channel model (proposed architecture)

Rather than choosing a single isolated metaphor for variables, the formal experiments point to one unified object viewed across successive aspects:

| Concept | Semantic / operational role | Status |
| --- | --- | --- |
| Variable declaration | Context slot `(val, slot)` in an enclosing node `Γ` | Proven in `HStep` / `FosKernel.FrameAt` |
| Variable reference | Projection query (`HStep.hit` against `Γ`) | Proven |
| Variable identity | Shared index in `FosTensor` (separating `(x, x)` card `n` from `(x, y)` card `n²`) | Proven |
| Variable realization | Shared witness selection (`f ; Δ`) via witness-level `SelectionCoherent` or branch-local scope commitment | Proven (counterexample + fix verified) |
| Cross-scope dependency | Complementary endpoints `(envP, envC)` created by partitioning a context across a boundary | Proven for 2-stage `chain`; multi-step open |
| Communication | Cut elimination / witness-preserving tensor contraction (`Σ x, P x × Q x`) | Proven |
| Protocol | Involutive structural session duality (`dual (dual T) = T`), distinct from non-involutive Heyting negation (`¬¬a ≠ a`) | Duality proven; full linear session fidelity open |
| Resource discipline | Enclosing `ResourcePolicy` (`none` = persistent DB/lexical fact, `some cap` = consumable auth/endpoint) | Proven on `HReach` & `TraceQuot` |

Key verified semantic distinctions to preserve in any implementation:

- **Shared commitment vs. independent lookup (`f ; Δ` vs. `Δ ; (f ⊗ f)`):** Given a nondeterministic context `Γ = {(a, x), (b, x)}`, unmodified five-rule `HStep` evaluates `(x, x)` to the full Cartesian product `{(a, a), (a, b), (b, a), (b, b)}` (independent lookup, SQL `CROSS JOIN`), not `{(a, a), (b, b)}` (shared witness selection, SQL `SELECT x.v, x.v FROM X AS x`). Enforcing witness-level `SelectionCoherent` (every hit on the same `(env, slot)` within a derivation selects the same witness — invariant under `TraceEq`) or committing to branch-local scopes `Γ_a = [(a, x)]`, `Γ_b = [(b, x)]` recovers `{(a, a), (b, b)}` without adding evaluator primitives.
- **Abstraction vs. existential contraction on the empty type:** An open hypothetical identity connection on `0` (`∀ x : 0, I_0(x, x)`) is inhabited and unique (`∏_{x:0} 1 = 1`, supporting `λx:0. x`). Existentially closing it (`Σ x : 0, I_0(x, x)`) is empty (`∑_{x:0} 1 = 0`). Open cut-pairs remain valid variable interfaces; existential closure requires an inhabitant.
- **Three distinct notions of equality:** Raw syntactic derivations distinguish scheduling order (`parSched1 ≠ parSched2`) and proof history (`id ≠ exfalso` at `0 → 0`). Mazurkiewicz trace equivalence (`TraceQuot`, commuting independent row steps) collapses scheduling inflation (`⟦parSched1⟧ = ⟦parSched2⟧`) while keeping distinct histories separate (`⟦id⟧ ≠ ⟦exfalso⟧`). Extensional function equality collapses both to the unique map `0 → 0` (`0^0 = 1`).
- **Contextual quotation vs. activation:** Under `env = 0` or `env = 1` (`{(0, 0)}`), every `RawNode` `d` of any shape is strictly inert (`y = d`, general data-isolation theorem); placing `d` in `activate d = {(d, 1)}` executes `d` via `chain` + `id`. Conversely, placing a data pair that uses `1 = {(0, 0)}` as a slot key (such as `FosKernel.pairOf` at `index 1 = one`) into the *workspace* (`env`) position accidentally executes its paired component via `chain` + `id`.
- **Five-rule sibling-blindness boundary:** Single-step arbitrary-depth `HStep` over any finite `RawNode` workspace is strictly rectangular (cannot decide `A = B` on infinitely many pairs without off-diagonal cross-over). Unbounded multi-step `HReach` *does* break sibling blindness via `HStep.chain` lockstep synchronization (a 2-row finite workspace decides `m = n` for all `m, n : Nat`), though destructively. Replacing ground `hit` with shared-index `matchBind` (`FosTensor` diagonal `Δ` / `Δ†`) keeps five rules total and internalizes arbitrary duplication (with explicit multiplicity accounting), polymorphic equality constraints, polymorphic type synthesis (`L^(R₁ + R₂) ↦ L^R₁ × L^R₂`), and generalized DB equi-joins into tiny finite workspaces.

### Correspondence matrix

| Dimension | Experimental foundations (`FosOrder`–`FosCorrelation`) | Production `shared/kernel/FosKernel.lean` | Alignment status |
| --- | --- | --- | --- |
| **Syntax & representation** | Inductive `RawNode`, faithful `RowKey = RawNode × RawNode × BitPath` embedding (no key-collision on `B = {(0,0),(1,0)}`), hereditary `HEmb`/`HIso` partial order | Axiomatic `Core` coalgebra (`Core.ext` set extensionality) + `noncomputable` bisimulation `ObservationModel` | **Divergent on multiplicity:** `Core.ext` deduplicates identical rows (`insert_replay`); carry-indexed occurrence keys reconcile sets with multiplicity |
| **Core execution rules** | 5-rule witness-bearing `HStep` (`hit`, `id`, `chain`, `rowLeft`, `rowRight`) + computable `evalHStep`/`evalHReach` proven sound & complete | 5-rule `Step` (`hit`, `id`, `chain`, `rowLeft`, `rowRight`), no computable Lean evaluator yet | **Aligned core:** same 5 rules; `FosKernel` already has reflection (`chain`) and derived `par` (`pairOf_apply`) |
| **Proof identity & provenance** | `CanonPath ≃ tensorIter`, `TraceQuot` collapsing parallel scheduling while preserving diamond provenance | `Step`/`Reach` in `Type` with `Path`/`encode`/`replay`, but `Answers`/`Through`/`Instantiates` erase to `Nonempty` (`Prop`) | **Partial:** avoid premature `Nonempty` erasure when witness identity or provenance is required |
| **Resource & session discipline** | `hreachUsesAt` + `ResourcePolicy` (`Admissible` lifted to `TraceQuot`), `DownSet` allocation residuation; closes double-use, cross-session hijack, and monotonic post-completion reuse | Persistent `Has : Prop` only; no per-occurrence usage counter or linear endpoint enforcement | **Gap in kernel:** needs witness-level usage accounting and policy layer |
| **Shared-variable correlation** | `SelectionCoherent` (lifted to `TraceQuot`) & branch-local commitment recover `f ; Δ` vs. `Δ ; (f ⊗ f)` | `Bound` embeds inline uniqueness; `Answers` is relational without branch-coherence tracking | **Gap in kernel:** needs branch-coherent selection tracking matching the "Selection and correlation" design section |
| **Type inhabitation (`L^R`)** | Reachability ≠ type inhabitation (gaps proven over `Γ = []`); exact soundness & extensional completeness proven for `0→0, 0→1, 1→0, 1→2, 2→2, (2→2)→2` in B1 and internalized via `matchBind` in B2 | `emptyStep` & `inverse_uninhabited_in_empty_scope` confirm `Step zero` is reachability-only | **Aligned boundary:** keep runtime reachability distinct from type-directed synthesis unless schematic `matchBind` is adopted |
| **Recursion & productivity (`μ`/`ν`)** | `DNode` ideal completion, Scott continuity vs. monotonicity, `PStream` observational productivity separating `badStream` from guarded streams | Coalgebraic `omega` without guardedness/productivity separation | **Semantic foundation only:** operational bridge to `HReach` over infinite streams remains open |

### Remaining obligations before finalizing the kernel

1. **General multi-step context partitioning:** `general_partition_preservation` proves 2-stage (`envP`, `envC`) channel factoring and collapsing for arbitrary workspaces. Generalizing semantic preservation to arbitrary multi-step, back-and-forth partitioned executions remains open (and connects directly to multi-step session protocols).
2. **Session duality vs. session fidelity:** Involutive protocol duality (`sessionDual (sessionDual T) = T`) is purely syntactic. Full session fidelity (deadlock freedom, protocol adherence across arbitrary concurrent interleavings, and linear delegation) is not established by duality alone; so far only concrete concurrent workflow invariants, no-double-use, cross-session isolation, and no-post-completion-reuse have been proved.
3. **Linear Pair/Function duality vs. Cartesian currying:** Cartesian `(A × B → C) ≃ (A → B → C)` permits discarding and duplicating `A`. Par-style linear `pair A B ↔ func A⊥ B⊥` requires multiplicative linear semantics (`⊗` / `⅋`) integrated with `ResourcePolicy` and `DownSet` allocation constraints.
4. **Sufficiency vs. necessity of `matchBind`:** Shared-index `matchBind` is proven *sufficient* to internalize duplication, polymorphic equality, polymorphic synthesis, and generalized equi-joins while staying at 5 rules, and ground 1-step `HStep` is proven insufficient for universal equality. Uniqueness/necessity of `matchBind` among all candidate structural primitives — and making its pattern binders strictly scope-local (via `FrameAt`/`Declared`) instead of reserved marker shapes — remains to be formalized.
5. **`FosKernel.pairOf` `one`-slot reflection guard:** Because `FosKernel.Parallel.index 1 = one`, any `pairOf` placed in workspace (`L`) position of `Step` activates its second component via `Step.chain` + `Step.id`. Either separate data-position vs. workspace-position access by modality/scope or adjust non-executable record slot indices so passive records cannot trigger `Step.id`.
6. **Infinite / recursive operational bridge:** Lift the finite `evalHReach` / `TraceQuot` / `ResourcePolicy` correspondence into `DNode` ideal completion and `FosTotal` observational productivity (closing the gap between finite approximations and productive `μ`/`ν` streams).

### Minimal staged production-port proposal (`shared/kernel/FosKernel.lean`)

Preserve `FosKernel.Step`'s existing 5 rules and `Core` interface without breaking existing proofs; layer additions incrementally in separate modules importing `FosKernel`:

1. **Stage 1 — Non-breaking semantic companion module (`shared/kernel/FosSemantics.lean`, DONE):** Added `FosSemantics` to `shared/lakefile.toml` without modifying `FosKernel.lean`. Directly over `[Fos.Core]`, it provides:
   - **Data isolation & quotation boundary:** `data_isolation_zero`, `data_isolation_one`, `contextual_activate`, and `pairOf_workspace_activates_second` (`index 1 = one` workspace reflection guard).
   - **Arbitrary-depth relative `(depth, slot)` activation identity & `SolSpace` lattice:** Uses `varAddr depth slot := singleRow (index depth) slot` (matching `FosKernel.Parallel.reference`), extracts scoped event multisets `stepEvents`/`reachEvents` from unmodified 5-rule `Step`/`Reach` (where `rowLeft`/`rowRight` descend without pushing a scope and `chain` pushes its structural path onto `stack`), and unifies `coherenceSolSpace`, `resourceSolSpace`, and `commitSolSpace` in a reverse-inclusion `CompleteLattice` (`SolSpace`) invariant under injective path reindexing.
   - **Proof-relevant `TraceEq`/`TraceQuot` on `Fos.Core.Reach`:** Commutes independent `Step.rowLeft` steps via `Replaces` and proves `traceEq_preserves_events`, lifting `reachEvents`, coherence, and resource policies to `TraceQuot`.
   - **Bidirectional context-partition witness equivalence:** `partition_witness_equiv` and `partition_equiv_commutes` under isolation conditions (I1)/(I2), explicitly commuting with witness provenance, per-row resource usage, and selection coherence.
   - **Finite `Step` internalization:** `diagCheckEnv m` (finite selection coherence via `Step.hit`) and `budgetEnv cap` (finite resource countdown & exhaustion deadlock via `Reach`), alongside the scratch proof (`FosBindingDepth`) confirming the universal unbounded-domain boundary (`hstep_five_rule_no_universal_diagonal`).
2. **Stage 2 — Computable finite `Core` & witness-preserving evaluator (`shared/kernel/FosFinite.lean`, DONE):** Added constructive `FinCore : Fos.Core` (zero `Classical`, zero `noncomputable`), pure-data 5-rule `evalStepData` / `evalAdmissibleInc` proven sound and complete against `FStep`/`FReach`, ordinary-node end-to-end 2/4/16 correlation proofs, universal 3-row multi-step bitstring equality (`freach_bitsEq_iff`), exact-linearity vs. upper-bound separation (`satisfiesUpper_prefix`, `exactLinearity_not_prefix_closed`), and 5-way `EvalStatus` classification (`evalClassified_all_5_statuses`).
3. **Stage 3 — Additive Rust companion module, CI differential harness & benchmarks (`shared/kernel/witness_eval.rs`, `test-diff.mjs`, `bench_witness.rs`, DONE):** Exposed `pub mod witness_eval;` in `shared/kernel/kernel.rs` without altering any existing `Kernel` behavior or WASM exports. Uses a hash-consed `DagArena` preserving ordered row multiplicity, passes 64/64 Lean-vs-Rust differential cases (14 curated + 50 generated) with 100% `EvalStatus` and trace-quotiented witness provenance parity across all 5 statuses, and documents empirical benchmarks (Ackermann `u128` cliff at `f_index(4)`, 16.7M leaves in 27 DAG nodes, 64-bit structural matching, 200-tuple `chain` joins in 1.12 ms, and 7.6× incremental pruning speedup) alongside an explicit audit of unverified Rust-only layers.
4. **Stage 4 — Scope-local shared-index matching (optional, after Obligation #4):** Only after verifying scope-local binders over `FrameAt`/`Declared`, decide whether to generalize `Step.hit` to scope-local `matchBind` (keeping 5 rules total) or keep `Step.hit` ground and supply polymorphic rules through explicit computed `Core` capability handlers.
