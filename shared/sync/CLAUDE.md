# Graph and sync guidance

- Follow [shared guidance](../CLAUDE.md) and [graph language design](../../docs/language-design.md).
- Preserve silence versus explicit refusal/failure; do not infer synchronization from containment or require a worker to return an answer before unrelated work proceeds.
- Follow the request/modality/continuation contract in the design. Do not introduce a privileged execution marker, a dedicated syntax-inspection primitive, or an implicit choice of modality; unresolved modality/transport encodings need worked examples before implementation.
- Preserve private scope and access boundaries, including when content is cached.
- Keep proposed effects distinct from committed results. Journal before dispatch; uncertain effects require explicit recovery, not automatic replay.
- After runtime changes, rebuild the embedded core: `cd desktop; npm run build:core`.
