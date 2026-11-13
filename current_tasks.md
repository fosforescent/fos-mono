## Language reimplementation

Canonical semantics and open decisions: [language design](docs/language-design.md). The working notes below must not override that design.

- [ ] First milestone: one [uniform handler contract](docs/language-design.md#uniform-handler-contract-immediate-implementation-focus) for every capability implementation. Prototype delivery admission and callback queries with local/forwarding handlers, then reuse the same conformance tests for native evaluation, persistence, remote, UI, and continuation adapters. Do not add another special-purpose result-returning interface.
- [ ] Replace invented scope-label strings with references to the query's actual parent/enclosing context when adapting request validation; retain explicit protocol occurrence identities only where their semantics require them. Do not replace scope checks with unrestricted CID access.
- [ ] After establishing common delivery, work through the modality-parameter example for one expression `(f, a)`: literal interpretation versus execution, identical source CID, different application bindings/evidence. Settle parameter encoding and child delegation before extending evaluator semantics. Do not introduce a special syntax-inspection capability or a built-in mode flag.
- [ ] Preserve literal position zero when decoding text in `shared/sync/graph.ts`: distinguish the complete string-tag row from a character row using the same key (`literals.number(h, 0)` and `tags.string` have identical structure). Cover empty/single-character/Unicode strings and unordered rows; restore the host text round-trip regressions before using them as a migration baseline. A decoder correction alone need not change persisted encoding.
- [ ] Define the first local continuation contract: delivery acknowledgement, invocation-local response capability, delayed/zero/multiple submissions, and evidence links. Keep submission ownership/close-on-first rules explicit and provisional until the owner and race rules are specified.
- [ ] Replace the awaited single-outcome boundary in `shared/sync/invocation.ts` and `LocalPeer.serve` / `AttachmentHost.invoke` in `shared/sync/attachment-host.ts` with journaled request delivery and separately delivered continuation expressions. Retain scoped offers, introductions, private handles, and effect replay protection; do not require result polling.
- [ ] Remove application-marker dispatch from `shared/sync/graph.ts` and `shared/sync/structural.ts` as consumers move to the selected modality contract. Do not replace it with another privileged shape or adopt the discarded A-to-B substitution as transport.
- [ ] Adapt `shared/sync/computation.ts` records to modality/continuation bindings and multiple witnessed submissions; preserve value/evidence association and reference-local versus shared selections. Use ordinary graph rows, not a separate proof vocabulary.
- [ ] Route finite-node access/projections in `shared/sync/demand-persistence.ts` and remote delivery in `shared/sync/signed-peer.ts` through the common request contract. Preserve CID verification and disclosure grants; a signature or CID alone is not arbitrary proof acceptance.
- [ ] Move `shared/sync/document-language.ts`, the graph workbench, and CLI consumers to callback-driven dependencies. UI edits must also be witnessed expression applications. Keep unaffected source and effect-history regressions covered.
- [ ] Validate: inspecting `(f, a)` never invokes f; execution invokes it only through the supplied modality; nested modality scopes remain distinct; silent/delayed workers do not block unrelated answers; repeated submissions preserve alternatives; accepted callbacks retain their dependency graph; reload never replays an uncertain effect. Add ownership race tests only against an explicitly chosen protocol.
- [ ] Before changing persisted encodings, apply [CID version policy](docs/cid-versioning.md); after runtime changes run affected suites and rebuild the desktop embedded core. Keep transport, tag introduction, and general CID proof checking as open semantic work until their ordinary-row examples are specified.

## Library and documentation follow-ups

- [ ] Specify standard-library bootstrap and capability discovery through the accepted attachment contract; native arguments must be explicit. Keep solving/unification in supplied library capabilities where possible.
- [ ] Resolve the contracts listed in the [documentation audit](docs/language-design.md#implementation-questions-from-the-documentation-audit), using executable examples before expanding the runtime.
- [ ] Specify and test case selection before effects, separate selection/result lifetimes, overlapping/ordered/default patterns, and attested versus locally checked remote answers.
- [ ] Reconcile account activation wording: `backend/auth/CLAUDE.md` permits email or phone confirmation but also requires email verification; `infra/apiTests/README.md` calls confirmation optional. Choose the product policy explicitly rather than inferring a core authentication rule.

## Product ideas

Misc Features: 
- Mailbox / relay  
- Signature verification chains for bank/payments
- slight visual distinction for "foreign" nodes
- The Connect GitHub repository button should be in the capability menu with all the other actions
- If we start fos from the cli with fos, it should automatically do a filesystem link at that directory and add the store
- The "Find fos users" search menu -- where to put? ("analysis" --> query?)

- kanban - part of execution view
  - mapping a list of items over a composed sequence of functions/templates(/functions)
- edit/tree view can be part of execution view if executor needs to provide a workflow/function
- chat








Smoketest usecases for now: 
---
- research group share, collaboratively edit, and publish notes
  - reusing chunks by having composable templates
  - latex support
  - offline/no-llm mode
- analyze messages within group
- Track time & invoice 
- Contributing and allocating resources for tasks, then re-distributing new resources/leftovers
- chatroom

Use cases that can be helpful immediately: 
---
- email list/contact form
- quick server-required tasks that people don't want a server for
- comments section? 
- Blog-style CMS
- Payment splitting & polling (a la splitwise?)
- Invoicing
- simple inventorying


Future intended usecases:
- manage a far-reaching vibecoded project by allowing specification at progressively fine-grained levels and integrating with agents which can carry out tasks
  - Create goals & subgoals
    - Access status of them across many devices
    - Allow users to bid on tasks in marketplace
    - setup payouts integration (probably with stripe)
    - view tasks from desktop and submit branches/prs as "proposals"
      - chat within task, share notes etc
    - triggers
      - cron-type workflwos that automatically get kicked off and can go to market
- collaborate to plan a group trip
  - create nested choices/branches that others can see and sort
  - allow multiple users to allocate from calendar and inventory
    - or vs and logic in person-calendar allocations
  - splitting charges
  - in-the-moment group choices about dinner etc







Invoice flow: 
---
- create constructor for default/override/mask/merge thing..
- is about executing a function
  - requires list of time entries with descriptions etc... each masked
  - requires list of billing
  - requires contact
  - 



Feature ideas; 
---
- can push current path to other devices or peers with eye icon button ('look here') (they would have to accept)
- 

