# Primitive features

- Capability requirements, not a claim that every host already implements them.
- One graph entrance: an attachment and its scoped handle. Primitives receive handles; no second store, replica, registry, or graph API.
- The families below use the single expression-request contract in [language design](language-design.md#requests-modalities-and-choice), not separate primitive query/eval methods. Deliver answers as requests to supplied continuation capabilities; an optional answer reference can support further queries.
- Accept scoped modality bindings and retain their evidence. Work out literal interpretation versus execution through the modality parameter; do not require a special syntax-inspection capability or dispatch from a privileged row shape.
- UI, files, devices, remote services, and variables may act as peers. Introduction records origin, accepting scope, and verification; locality alone grants nothing.
- Advertise only available capabilities through graph bindings. Missing handlers remain requests; ambiguity requires an explicit choice.
- Keep pure graph definitions in the library where possible. Native primitives supply host boundaries and bootstrap evaluation.
- Send/receive and attach/accept are the proposed public roles; see [minimal peer runtime](language-design.md#minimal-peer-runtime-proposed-boundary). Local endpoint state, message scheduling, initial native bindings, and owner-serialized acceptance support them. Capability families below are not all mandatory primitives in every peer.
- Independent-peer test: `npm run test:peer-ipc`; separate Node processes with separate graphs/interpreter handles, pinned signing keys, and explicit node/capability grants. This is a pure-call bootstrap test, not durable remote effect dispatch or a replacement for the workbench's local host bridge.

| Capability family | Common contract |
| --- | --- |
| Attach / scope | Request/accept a parent connection; supply a scoped endpoint and introduced bindings; preserve grants and source evidence; root endpoints are host-bootstrapped |
| Content | Answer requested node/key patterns with references and evidence; verify stored CIDs; store immutable nodes; publish an explicitly approved head |
| Evaluate | Interpret expressions through the supplied modality; compose requests and continuation submissions; retain arguments and the graph of witnessed dependencies |
| Verify | Check local introductions or signed peer statements against the receiving scope's policy |
| Choose | Present candidates; record selected identity and evidence; permit refusal |
| Selection / ownership | Validate a branch offer before granting exclusive effectful execution; keep selection lifetime distinct from result-submission lifetime; closing a result channel does not undo effects |
| Edit | Create/evaluate expressions for proposals, approval, commit, and undo/redo selection; retain action evidence |
| Parse / format | Markdown templates, YAML documents, graph literals, text concatenation; syntax adapters produce graph structure |
| Transport | Request/answer and explicitly authorized publication; fetch nodes on demand, never eagerly synchronize a reachable graph |
| Effects | Record proposal before dispatch and receipt afterward; retain uncertainty; compensation is explicit |
| Identity / clock | Supply occurrence identities and time as introduced host observations, not implicit global facts |

| Host | Capabilities to provide |
| --- | --- |
| Browser UI | Render graph values, enter arguments, choose/refuse, edit/approve, inspect evidence, undo/redo; local durable storage; file import/export; authorized network transport |
| Desktop / CLI | Browser UI capabilities plus scoped filesystem read/write/list/watch, stdin/stdout, Markdown/YAML runner, output-layout choice, durable graph/effect journals, OS key storage; explicitly granted process execution |
| Mobile | UI/storage/transport plus explicitly granted file/share-sheet, camera/microphone, and notification adapters; unavailable desktop features remain absent |
| Server | Durable content and head storage, signature/identity verification, request routing, scoped integration handlers, scheduled requests; no privileged universal evaluator or eager sync |
| Tests | Deterministic identities/clock, in-memory or file attachment, controllable silent/delayed/multiple callback delivery and choice/refusal, recorded native calls; the same graph interfaces as production |

## Markdown / YAML runner

- Markdown is literal text plus `{name}`, `{object.field}`, and `{list.0}` queries. `\{` escapes a literal opening brace.
- YAML supplies defaults, optionally as a multi-document stream. Frontmatter overrides each document: recursively merge mappings; replace lists/scalars, including explicit null. Frontmatter must be one mapping.
- Parse each source to a peer node; introduce it explicitly. Compile queries to projections and compose with supplied values in the computation scope.
- Format/concatenate through scoped capabilities. Missing arguments remain graph requests; never silently substitute empty strings.
- Several outputs require an output-layout choice; producing files is a separate journaled effect. Never overwrite an existing result implicitly.
- CLI: `npm run graph -- --markdown template.md --yaml values.yaml --layout stdout`.
- Files: add `--layout files --out results --evidence run.json` instead of `--layout stdout`. Evidence output must be a new file.
- Frontmatter may be used alone or with `--yaml` defaults. A single result defaults to stdout. Several results without a layout leave a pending choice.
- Example: `npm run graph -- --markdown examples/documents/hello.md --yaml examples/documents/people.yaml --layout stdout`.
- Browser workbench: `cd web; npm run dev:graph`, then open `/graph.html`. Use **Approve edits & run**, undo/redo, and history inspection; source edits require recorded approval before commitment.
- **View / refresh graph**: inspect authorized rows on demand, including literal structure and disclosed evidence/history; search supplied nodes, pan/zoom, and follow available references. Bound traversal and retain unavailable/implicit portions as references; never require enumeration of an infinite or private graph. Inspection must not execute the inspected construction; its modality encoding remains to be specified.

## Removal gate

- Each active client must use handles for reads, writes, introductions, and dispatch; no imports of `store`, `replica`, `primitives`, or `node-sync`.
- Preserve required UI operations, scoped verification, durable state, and effect recovery on the replacement path before retiring their old adapters.
- Require on-demand read tests, no authority from cached content alone, reload/evidence tests, and runnable client builds. An isolated runner alone does not satisfy the whole-client gate.
