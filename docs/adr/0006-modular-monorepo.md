# ADR 0006: Modular monorepo with three deployables

- **Status:** Accepted
- **Context:** A solo project needs fast iteration, but ingest, delivery and UI have different scaling and failure profiles.
- **Decision:** One pnpm and Turborepo monorepo. Three deployables (`web`, `api`, `worker`) share `core` and `db` packages. No further service splitting.
- **Consequences:** Shared types and one CI pipeline. `api` and `worker` scale independently. Package boundaries are enforced with lint rules, so `web` never imports `db` directly.
