# Backend CLAUDE.md

## Directory Summary
The Node.js/Express API server: authentication, data management, graph operations, subscriptions, and the always-on account peer for the web, desktop and CLI clients.

Follow [language design](../docs/language-design.md). Account, market, event, and allocation rules here are application protocols; do not turn their wire names or UI actions into core language opcodes.

## Responsibilities
- `index.ts` - server entry and Express app configuration
- `auth/` - authentication; `auth/deviceLogin.ts` - browser sign-in for a device without a browser (the `fos` CLI)
- `subscription/` - Stripe payments and subscriptions
- `email/` - email delivery (Postmark)
- `mcp/` - the MCP client MCP peers use
- `voice/voiceNotes.ts` - voice and media notes; `voice/organize.ts` - the organize primitive
- `search/` - semantic search over rows and the market
- `integrations/` - integration peers (OAuth providers, Stripe, the phone channel, MCP servers)
- `channels/` - chat and SMS channels; `channels/textCommands.ts` - texted commands as an adapter of the event grammar
- `util.ts` - store load/save
- `sync/provideNode.ts` - node exchange, the only sync route
- `sync/accountStore.ts` - loading and saving an account's store
- `sync/events.ts` - adapts HTTP, MCP and the WebSocket to the event grammar
- `sync/evaluation.ts`, `sync/cron.ts` - owner evaluations and scheduled runs
- `sync/sharing.ts` - published nodes
- `sync/verify.ts` - the fos `verify` handler; `sync/approve.ts` - the `approve` handler
- `sync/peerInvites.ts` - invite tokens granting scoped peer credentials
- `userDirectory.ts` - finding Fos accounts for peer search
- `tokenManager.ts`, `tokens.ts` - fos points ledger and routes
- `verifyJwt.ts`, `requestUser.ts`, `maxRequests.ts`, `promptNotifications.ts` - JWT verification, request identity, rate limiting, WebSocket notifications and presence

## Rules
- Resource submissions preserve the supplier's time bounds as data; an annotation alone does not enforce a reservation. A scheduling/ownership capability must supply any enforcement and evidence. Calendar effects require an explicit finite event start and end; do not infer an endpoint from the amount or replace null with the current time.
- Using an offered allocation authors the shared allocate invocation and runs it through the server's `allocate` handler; the input endpoint records no consumption itself.
- Market fulfillment must provide an independent result through a declared output ref, created before instructions are pinned. A supply must not point back to the task that depends on it. Withdrawal of the result must invalidate fulfillment.
- Primitive host services must be declared as typed graph refs. Runtime restoration must retain their pinned definitions and must not recreate deleted offers. Dispatch and lifecycle hooks must discover accepted primitive values through scope; grants and service-name lists must not substitute for declarations. Isolated account work must retain its enclosing server graph scope.
- Search has no route: it runs only as the fos `search` effect. Rows are told apart only by their type.
- Market proposals are taken only where the market member has `edit` or the requester is a member with `edit`.
- Integration effects are registry handlers; there are no routes per handler.
- Organize must keep the original capture input available.
- Inbound SMS must be signature-verified.
- Loads refuse rows in another data version: reset the database, nothing is migrated. Saves must not duplicate access links.
- Another account's node served to a signed-in user is propose-only.
- Peer credentials are confined to the `/user/data/peer-sync/*` namespace.
- User objects read from graphs must be re-verified before acting on them.
- Requirements and allocations are one kind of row: a requirement's ref is a hole, an allocation's ref holds the value.
- The evaluation journal is saved before dispatch; uncertainty becomes manual recovery, never a duplicate retry. If the tree changes during an external effect, the attempt remains uncertain and is not automatically repeated.
- Invited peer credentials cannot initiate account integration effects: their `complete` becomes an evaluation request.
- A stale writer must not overwrite another instance's commit, and a rejected evaluation claim must not dispatch effects.
- The server advertises `cron` only when cron is enabled.

## Event grammar
Account UI/HTTP event surfaces adapt their operations to scoped expression requests. The event grammar is an account adapter, not a universal peer protocol. Invited peers remain bounded by their accepted grants and scope; signatures alone do not grant authority. Bare CIDs authorize neither reads nor writes; node references may be carried in authorized requests, and graph changes require the appropriate accepting capability.

## Public node input
- Publishing is an ordinary member edge of an audience peer; there is no configure route and no share id (addresses are `{ owner, path }`).
- Whoever may not run or read a node gets 404, as for a node that does not exist.
- A visitor's input and votes need both the visitor and its audience to be allowed.
- A published template is an endpoint: each visitor's run is their execution, valid while the endpoint stays published to that audience.
- Choices are inputs like any other; there is no poll handler. Approvals/rankings record input and never call proposal merge. Changed poll options invalidate earlier totals, and resubmission replaces the visitor's prior input.
- Only declared unbound text slots and direct allocation requirements are exposed as fields.
- Signed-in visitors' input and local source links stay in their own account; the host stores an allowlisted projection plus a reference to that participation state. Anonymous input is owned by the host.
- Anonymous receipts use a separate derived signing key and cannot authenticate account sync.
- The read-only embed projection joins no visitor, saves nothing, and refuses Fos-user audiences and executions.
- Only the public node routes allow any origin, without credentials (guest receipts travel in the body, never cookies); every other route keeps the account origins list.

## Standard library
There is no server-owned library and no system account: the standard library is a mutable ref like any other (`shared/sync/library.ts`). Every device root has one from its build; a group shares one the way it shares any node, and members' changes are their submissions accepted under the node's merge rule.

## Operations
- Deploy: `.github/workflows/deploy-backend.yml` on push to `main`; see `infra/CLAUDE.md`.
- `FOS_ENABLE_CRON=true` enables cron. **Run it only on one always-on backend instance**: the per-user store lock is process-local. A distributed scheduler/lease is required before enabling it on multiple instances or a scale-to-zero service.
- The Discord gateway is a persistent socket: it needs min instances ≥ 1 and CPU always allocated. Set channel secrets on Cloud Run with `gcloud run services update --update-secrets`.
- Media provider calls need live-provider validation in addition to the mocked handler tests.

## TODOs
- [ ] Optimize Docker build for faster deployments
- [ ] Add monitoring and health check endpoints
- [ ] Implement backup and recovery procedures
- [ ] Implement comprehensive API documentation
- [ ] Add comprehensive logging system
- [ ] Optimize database queries with caching
- [ ] Implement API versioning strategy
- [ ] Add batch processing optimization for large vector operations
- [ ] Authority-minting handlers (fos points, calendar, confirmed payments) become primitives whose bank is a row
- [ ] Replace resource handler dispatch by requirement resource name with rows
