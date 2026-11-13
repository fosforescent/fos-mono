# Fosforescent

- A graph-based workspace for collaborative tasks and computation.
- [Language design](docs/language-design.md): current constraints and historical approaches.
- [Documentation](docs/README.md): design, CID policy, and releases.
- [Development guidance](CLAUDE.md): setup, commands, and checks.

## Development

- Install: `npm install`.
- Web and backend: `npm run dev`.
- Desktop: `npm run dev:desktop`.
- Shared tests: `cd shared; npm test`.
- Graph workbench: `cd web; npm run dev:graph`, then open `/graph.html`.
- Markdown/YAML example: `npm run graph -- --markdown examples/documents/hello.md --yaml examples/documents/people.yaml --layout stdout`.
- CLI integration checks: `npm run test:graph-cli`.
- Run the checks relevant to the component being changed.
