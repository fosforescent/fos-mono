# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Fosforescent is a distributed, collaborative workflow system that combines human and AI inputs through a visual graph-based interface. Its graph language is under design; dependent typing, patterns, and distributed execution are goals whose semantics must be specified explicitly.

### Language Design Summary

Settled semantics and a brief history are in `docs/language-design.md`. Keep design in that one file, using terse bullets and diagrams. Historical approaches are context, not requirements.

## Design Principles

- The account server is one peer among others.
- The web UI is offline-first.
- Nodes are immutable - mutations create new nodes.
- Cids must carry the data version (`FOS_DATA_VERSION` in `shared/version.ts`). Data in another version is refused and reset, never migrated; see `docs/cid-versioning.md`.

## Development Commands

### Setup
```bash
npm install
npx prisma generate
```

### Database Management
```bash
# Reset database (drops all data)
make reset

# Run with clean database
make run-clean-backend
```

### Development
```bash
# Run backend and the web dev server together
npm run dev

# Web only / backend only / desktop (Tauri) only
npm run dev:web
npm run dev:backend
npm run dev:desktop
```

### Building
```bash
npm run build:web
npm run build:backend
npm run build:desktop
```

### Testing and Quality
```bash
# Web regressions (plain node scripts) and backend Jest
npm run test

# Shared graph/sync tests
cd shared && npx vitest run sync/

# Desktop agent runtime
cd desktop/agent-runtime && node --test

# Rust
cd desktop/src-tauri && cargo check
```

## Build Configuration

- `desktop/`: run `npm run build:core` by hand before a bare `cargo` build or test, so the embedded core (`src-tauri/js/fos-core.js`, gitignored) is current.

## Working on the Code

- Read `docs/language-design.md` before making significant changes to the core system.
- Docs state what we want, never what the code does. To learn what the code does, read the code; do not trust a doc's description of it and never write one.
- Always check the directory `CLAUDE.md` file when working in a specific area. When a design decision changes, update the intent there; do not add descriptions of the implementation.
- Keep directory guidance focused on actionable constraints and commands; do not accumulate speculative roadmaps or duplicate the design document.

## Dev Tips

- Use existing Makefile commands for Docker Compose so environment variables are loaded consistently.
