# Sannasa (සන්නස)

**Sannasa** is a verifiable credential and digital identity platform built on **Cardano** and **Midnight**. Inspired by historical Sri Lankan royal grants and official charters, Sannasa enables institutions to issue tamper-evident credentials anchored via deterministic Merkle roots on Cardano while preserving citizen privacy through zero-knowledge commitments and selective disclosure on Midnight.

---

## Core Architectural Invariants

- **No Raw PII On-Chain, in Public Responses, or in Browser Storage**
  - Raw NIC numbers, Passport numbers, citizen names, dates of birth, and full credential payloads are never stored on Cardano, Midnight's public ledger state, QR payloads, public verification responses, or client/browser storage (`localStorage` / `sessionStorage`).
- **Midnight as ZK Witness & Selective Disclosure Layer**
  - Compact circuits (`compactc`) verify private witness knowledge (such as a normalized identifier and `subject_secret_salt` matching `id_commitment`) and expose only explicitly permitted `disclose()` outputs.
- **Immutable Internal Subject ID (`subject_uuid`)**
  - Primary identity records bind to an internal `subject_uuid` rather than a NIC or Passport number, supporting transitions across old 9-digit NICs, new 12-digit NICs, and renewed passports.
- **Two-Tier Issuer Governance & Maker-Checker**
  - Separates Tier 1 (`STATE` / `ACCREDITED`) institutions from Tier 2 (`COMMUNITY`) issuers, enforces Clerk vs. Registrar RBAC (blocking self-approval), and manages Maker-Checker batch states (`DRAFT` -> `APPROVED` -> `ANCHORED`).
- **Certificate Immutability & Revocation Semantics**
  - Issued credentials are never mutated in place; corrections follow a revoke and re-issue flow (`ACTIVE` -> `REVOKED` with `revocation_reason` and `superseded_by_cert_id`).
- **Key Validity Windows & Append-Only Audit Logs**
  - Signing keys are checked against `valid_from`, `valid_to`, and `revoked_at` timestamps, and `audit_logs` enforces append-only semantics via database triggers and repository invariants.

---

## Dual-Chain & Storage Overview

```text
+-------------------------------------------------------------------------+
|                          OFF-CHAIN / CLIENT LAYER                       |
|  * Identity & KYC Service (SL NIC & Passport validation + Vault/KMS)    |
|  * Web Portal & Wallet (Issuer Dashboard, Holder View, Lace + Prover)   |
|  * PostgreSQL (Domain State & Audit Trail) + S3/MinIO (PDF/JSON)        |
+------------------+--------------------------------------+---------------+
                   | ZK Proofs & Selective Disclosure     | Public Anchors
                   v                                      v
+----------------------------------+    +---------------------------------+
|         MIDNIGHT NETWORK         |    |            CARDANO              |
|  * Compact Smart Contracts       |◄──►|  * Authorized Issuer Registry   |
|  * Private Witness Verification  |    |  * Public Merkle Roots (Batches) |
|  * Salted id_commitment Binding  |    |  * Revocation & Auditability    |
|  * Selective Disclosure Proofs   |    |                                 |
+----------------------------------+    +---------------------------------+
```

---

## Repository Structure

```text
.
├── .github/
│   └── workflows/
│       └── ci.yml                              # CI workflow for type-check, lint, unit, circuit & integration checks
├── apps/
│   └── web/
│       ├── src/
│       │   ├── api-handler.ts                  # REST API & portal backend orchestration (batches, approval, anchoring, revocation, disclosure)
│       │   ├── portal.ts                       # Portal UI (Clerk/Registrar Issuer Dashboard & Holder View with Lace prompts)
│       │   └── server.ts                       # Node HTTP server serving portal and API routes (default port 3000)
│       └── test/
│           └── portal-e2e.test.ts              # End-to-end HTTP acceptance & browser storage hygiene tests
├── contracts/
│   └── midnight/                               # Compact smart contract (id_commitment.compact) & witness fixture tests
├── infra/
│   ├── ci/                                     # CI workflow verification tests
│   └── db/
│       ├── schema/                             # SQL schema files (core.sql, users.sql) & triggers
│       ├── seeds/                              # Development-only seed scripts (dev.sql)
│       └── verify-schema.test.ts               # Static SQL invariant checks & live PostgreSQL tests (DATABASE_URL)
├── packages/
│   ├── cardano-anchor/                         # Cardano trust anchor client, MeshJS/Lucid adapters & revocation checks
│   ├── core/
│   │   ├── src/
│   │   │   ├── index.ts                        # Public barrel exports for @sannasa/core
│   │   │   ├── types.ts                        # Shared domain types, enums & DomainError
│   │   │   ├── canonical.ts                    # Canonical credential serialization & SHA-256 payload_hash
│   │   │   ├── merkle.ts                       # Deterministic binary Merkle tree & proof helpers
│   │   │   ├── artifact-qr.ts                  # Signed JSON/PDF bundle, verify.sannasa.lk/c/<cert_id> QR & artifact URIs
│   │   │   ├── public-verifier.ts              # Public verification by cert ID or uploaded PDF/JSON + audit logging
│   │   │   ├── identity-commitment.ts          # SL old/new NIC & Passport validation + salted id_commitment
│   │   │   ├── identity-vault.ts               # subject_uuid provisioning, envelope encryption & blind indexing
│   │   │   ├── governance-service.ts           # RBAC, trust tiers, Maker-Checker state machine & revocation/re-issuance
│   │   │   ├── governance-persistence.ts       # PostgreSQL persistence helpers for governance state
│   │   │   ├── governance-repository.ts        # PostgresGovernanceRepository for batches, certificates & audit_logs
│   │   │   ├── governance-controller.ts        # GovernanceApiController & HTTP error/action mapping
│   │   │   ├── batch-ingestion.ts              # Bulk CSV/JSON batch parsing & validation
│   │   │   └── issuance-orchestrator.ts        # Batch signing, Merkle root/proofs & Cardano/Midnight anchoring
│   │   └── test/                               # Deterministic unit test suites for core modules
│   └── midnight-client/                        # Lace wallet, @meshsdk/midnight-setup & Midnight.js wrapper + tests
├── scripts/
│   └── verify-compact.mjs                      # Compiles Compact contract when compactc/compact is available & runs tests
└── docker-compose.yml                          # Local services with core (postgres, minio, vault) and zk profiles
```

---

## Development & Test-Driven Workflow

This project follows test-driven development (TDD): write unit tests and edge-case assertions first using deterministic fixtures and fixed clocks/inputs without hitting live external networks during unit runs, then implement the minimal code to pass them.

### Local Services with Docker

Start the core local services (`postgres`, `minio`, `vault`) using the `core` profile:

```powershell
docker compose --profile core up -d
```

To also start the Midnight proof server when working on zero-knowledge flows (`zk` profile):

```powershell
docker compose --profile zk up -d
```

Check service status or stop containers when finished:

```powershell
docker compose ps
docker compose down
```

### Database Initialization & Dev Seeding

Initialize a fresh `sannasa_dev` database and apply the schema files in order:

```powershell
docker compose --profile core up -d postgres
docker exec sannasa-postgres psql -U postgres -d postgres -c "DROP DATABASE IF EXISTS sannasa_dev WITH (FORCE);"
docker exec sannasa-postgres psql -U postgres -d postgres -c "CREATE DATABASE sannasa_dev;"
Get-Content infra/db/schema.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
Get-Content infra/db/schema/users.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
```

Optionally load development-only seed data for local testing:

```powershell
Get-Content infra/db/seeds/dev/users.seed.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
```

### Launch the Web Portal

Compile TypeScript and start the portal HTTP server:

```powershell
npx tsc
node dist/apps/web/src/server.js
```

Then open **`http://localhost:3000`** in your browser to use the **Clerk View**, **Registrar View**, and **Holder View (Lace)**.

### Compile & Run Tests

```powershell
npx tsc
node --test `
  dist/packages/core/test/canonical-and-merkle.test.js `
  dist/packages/core/test/artifact-qr.test.js `
  dist/packages/core/test/public-verifier.test.js `
  dist/packages/core/test/identity-commitment.test.js `
  dist/packages/core/test/identity-vault.test.js `
  dist/packages/core/test/rbac-maker-checker-revocation.test.js `
  dist/packages/core/test/batch-issuance-and-portals.test.js `
  dist/apps/web/test/portal-e2e.test.js `
  dist/contracts/midnight/test/id-commitment-circuit.test.js `
  dist/packages/midnight-client/test/midnight-client.test.js `
  dist/packages/midnight-client/test/midnight-proof-server.integration.test.js `
  dist/packages/cardano-anchor/test/cardano-anchor.test.js `
  dist/packages/cardano-anchor/test/cardano-testnet.integration.test.js `
  dist/infra/db/verify-schema.test.js `
  dist/infra/ci/verify-ci-workflow.test.js
```

### Live PostgreSQL Schema Verification (Docker)

Ensure `sannasa_dev` is initialized with the schema (without dev seed conflicts), set `DATABASE_URL`, compile, and run the schema verification test:

```powershell
docker compose --profile core up -d postgres
docker exec sannasa-postgres psql -U postgres -d postgres -c "DROP DATABASE IF EXISTS sannasa_dev WITH (FORCE);"
docker exec sannasa-postgres psql -U postgres -d postgres -c "CREATE DATABASE sannasa_dev;"
Get-Content infra/db/schema.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
Get-Content infra/db/schema/users.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
$env:DATABASE_URL="postgresql://postgres:postgres@localhost:5432/sannasa_dev"
npx tsc
node --test dist/infra/db/verify-schema.test.js
```

---

## Roadmap

1. **Cryptographic Core, Schema Baseline & Public Verifier** - Canonical hashing, Merkle trees/proofs, baseline PostgreSQL schema & triggers, signed JSON/PDF + QR bundles, public verification flow, and CI.
2. **Identity Vault & Sri Lankan NIC / Passport Engine** - `subject_uuid` provisioning, old/new Sri Lankan NIC and Passport validation/normalization, envelope encryption, and salted `id_commitment` derivation.
3. **Midnight Compact Contract & Cardano Anchoring** - Compact circuit witness verification and selective disclosure, local Midnight Proof Server + Lace integration, and Cardano Merkle root anchoring / issuer registry / revocation checks.
4. **Institutional Maker-Checker, Revocation & Full Portal Hardening** - Clerk/Registrar RBAC, `DRAFT` -> `APPROVED` -> `ANCHORED` batch workflow, bulk issuance, `REVOKED` + `superseded_by_cert_id` re-issuance, Issuer/Holder/Verifier UIs, and end-to-end hardening.

---

## License

Licensed under the Apache License, Version 2.0.