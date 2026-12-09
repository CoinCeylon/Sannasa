# Sannasa (සන්නස)

Sannasa is a verifiable credential and digital identity platform built on Cardano and Midnight. It lets institutions issue tamper-evident credentials anchored via Merkle roots on Cardano while keeping citizen identity private through zero-knowledge commitments and selective disclosure on Midnight.

## Architecture & Invariants

- **Privacy & Storage:** Raw NIC numbers, Passport numbers, citizen names, dates of birth, and full credential payloads are never stored on Cardano, Midnight ledger state, QR payloads, public verification responses, or browser storage (`localStorage` or `sessionStorage`).
- **Midnight Zero-Knowledge Layer:** Compact circuits verify private witness knowledge against `id_commitment` and expose only explicitly disclosed outputs.
- **Subject Continuity:** Identity records bind to an internal `subject_uuid` rather than a NIC or Passport number across identifier renewals or changes.
- **Governance & Lifecycle:** Enforces Clerk and Registrar roles (blocking self-approval), batch states (`DRAFT`, `APPROVED`, `ANCHORED`), certificate immutability with revocation and replacement links (`superseded_by_cert_id`), key validity windows, and append-only audit logs.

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

## Repository Structure

```text
.
├── .github/workflows/ci.yml                 # CI checks for type-check, tests, circuits & DB
├── apps/web/
│   ├── src/
│   │   ├── api-handler.ts                   # REST API & portal orchestration
│   │   ├── auth-routes.ts                   # Auth endpoints (/api/auth/*) & role guards
│   │   ├── auth-service.ts                  # scrypt auth, token signing, refresh & lockout
│   │   ├── portal.ts                        # Clerk, Registrar & Holder portal UI
│   │   └── server.ts                        # HTTP server (default port 3000)
│   └── test/portal-e2e.test.ts              # HTTP & browser storage hygiene tests
├── contracts/midnight/                      # Compact contract & witness tests
├── infra/
│   ├── ci/                                  # CI verification tests
│   ├── db/
│   │   ├── schema.sql                       # Core tables, constraints & triggers
│   │   ├── schema/users.sql                 # Users & sessions schema
│   │   ├── seeds/users.seed.sql             # Local development seed data
│   │   └── verify-schema.test.ts            # Schema & PostgreSQL trigger tests
├── packages/
│   ├── cardano-anchor/                      # Cardano anchoring client & adapters
│   ├── core/
│   │   ├── src/                             # Canonical hashing, Merkle trees, QR/PDF, vault, governance & batching
│   │   └── test/                            # Core unit tests
│   └── midnight-client/                     # Lace & Midnight proof server client + tests
├── scripts/verify-compact.mjs               # Compact contract compile & test script
└── docker-compose.yml                       # Local services (core and zk profiles)
```

## Local Setup & Seeding

Start local services using Docker Compose (`core` profile for Postgres, MinIO, and Vault; `zk` profile to include the Midnight proof server):

```powershell
docker compose --profile core up -d
```

Initialize or reset `sannasa_dev`, apply schemas, and load development seed data (for local development only):

```powershell
docker exec sannasa-postgres psql -U postgres -d postgres -c "DROP DATABASE IF EXISTS sannasa_dev WITH (FORCE);"
docker exec sannasa-postgres psql -U postgres -d postgres -c "CREATE DATABASE sannasa_dev;"
Get-Content infra/db/schema.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
Get-Content infra/db/schema/users.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
Get-Content infra/db/seeds/users.seed.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
```

Seeded local development accounts:

- **Clerk:** clerk.dev@sannasa.local / ClerkDevPass123!
- **Registrar:** registrar.dev@sannasa.local / RegistrarDevPass123!
- **Holder:** holder.dev@sannasa.local / HolderDevPass123!

Configure .env with DATABASE_URL and AUTH_ACCESS_TOKEN_SECRET (at least 16 characters), then compile and start the portal:

```powershell
npx tsc
node --env-file=.env dist/apps/web/src/server.js
```

Open `http://localhost:3000` in your browser to sign in and use the portal.

## Running Tests

Run the test suites after compiling with `npx tsc`:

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

To run the live PostgreSQL schema test against a clean database without seed conflicts:

```powershell
docker exec sannasa-postgres psql -U postgres -d postgres -c "DROP DATABASE IF EXISTS sannasa_dev WITH (FORCE);"
docker exec sannasa-postgres psql -U postgres -d postgres -c "CREATE DATABASE sannasa_dev;"
Get-Content infra/db/schema.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
Get-Content infra/db/schema/users.sql -Raw | docker exec -i sannasa-postgres psql -U postgres -d sannasa_dev
$env:DATABASE_URL="postgresql://postgres:postgres@localhost:5432/sannasa_dev"
npx tsc
node --test dist/infra/db/verify-schema.test.js
```

## Roadmap

1. Cryptographic core, baseline PostgreSQL schema and triggers, signed artifacts, public verification, and CI.
2. Identity vault, Sri Lankan NIC and Passport validation, and salted `id_commitment` derivation.
3. Midnight Compact circuits, Lace and proof server integration, and Cardano Merkle root anchoring.
4. Institutional maker-checker workflows, revocation and re-issuance, portal UI, and end-to-end hardening.

## License

Apache License, Version 2.0