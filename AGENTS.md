# AGENTS.md — k8s-guard Engineering Standards

- **Zero runtime dependencies**: Use only Node.js 18+ standard library modules in `src/` and `web/`.
- **Tests**: Add deterministic tests under `tests/*.test.mjs` and run `npm test` before committing.
- **Bilingual parity**: Keep `--lang en` and `--lang ko` outputs synchronized across CLI, audit findings, and web UI.
