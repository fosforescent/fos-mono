# Shared module guidance

- Follow [graph language design](../docs/language-design.md); keep design explanations there.
- Inspect code and tests for runtime behavior; historical approaches are not instructions to restore them.
- Preserve immutable content addresses and ordered row operands.
- Follow the [CID version policy](../docs/cid-versioning.md).
- Run affected tests; shared suite: `cd shared; npm test`.
