# CID versioning

## Contract

- Format: `v<FOS_DATA_VERSION>-<digest>`; digest: 64 lowercase hex characters.
- Version source: [shared/version.ts](../shared/version.ts).
- Canonical rows and SHA3-256 hashing: [cid.ts](../shared/dag-implementation/cid.ts).
- Hash graph rows without a payload; preserve left/right direction, canonicalize row order.
- These rules govern serialized content-addressed graphs, not every handler's private representation. Non-CID identities or remote addresses can be encoded as ordinary graph data; they must not be inserted as unversioned child CIDs. The encoding of references to implicit/computed handlers remains a language-design question.
- Keep data and standard-library versions aligned.
- Refuse incompatible versions; reset affected data explicitly rather than migrate it.

## Changing the format

- Bump `FOS_DATA_VERSION` when changing the canonical representation or making stored data incompatible.
- Regenerate affected library content and fixtures through the graph tooling; never edit literal hashes by hand.
- Compile the library with `node scripts/compile-library.cjs` after updating its source.
- Coordinate backend/client updates and any required data reset.
- Check CID tests and affected storage/exchange boundaries before release.
