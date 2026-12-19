# Anchor Focus documentation

Documentation is organized by enduring system concern rather than session history.

| Document | Purpose |
| --- | --- |
| [Architecture](ARCHITECTURE.md) | Zero-dependency `build.py` single-file assembly, ordered CSS/JS modules, views, modals, and static QA invariants. |
| [Data and storage](DATA_AND_STORAGE.md) | IndexedDB (`anchor_db` v2) stores, lean `localStorage` WAL keys (`anchor.v16.*`), state sanitization, backups, and CSV/Markdown exports. |
| [Product plan & notes](PLAN.md) | Repository baseline status, observed architecture notes, and candidate future maintenance scope. |

Repository-level operational documents live at the root: [`README.md`](../README.md), [`README.txt`](../README.txt) (original `afv20` notes), [`AGENTS.md`](../AGENTS.md), [`CLAUDE.md`](../CLAUDE.md), and [`CHANGELOG.md`](../CHANGELOG.md).

## Documentation rule

Keep these files as **current-state specifications** (with [`PLAN.md`](PLAN.md) clearly marking unbuilt or optional future scope). When behavior in `src/` or `build.py` changes, update the matching document, `CHANGELOG.md`, version constants if bumped (`APP_VERSION` / `SCHEMA_VERSION`), and `tests/`.
