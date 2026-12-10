import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AuthError,
  type AuthenticatedActor,
  type AuthService,
  type UserRole,
} from "./auth-service.js";
import {
  createAuthRouter,
  type HttpAuthRequest,
  requireAuth,
  requireRole,
} from "./auth-routes.js";
import {
  type Actor,
  BatchIssuanceOrchestrator,
  type ChainAnchorAdapter,
  createDeterministicTestResolver,
  createEd25519PemSigner,
  DomainError,
  type DraftCredentialItem,
  IssuanceGovernanceService,
  type MerkleProofEntry,
  PostgresGovernanceRepository,
  type RawBatchRowInput,
  type SqlClient,
} from "../../../packages/core/src/index.js";

export interface SelectiveDisclosureRequest {
  id: string;
  subjectUuid: string;
  verifierName: string;
  purpose: string;
  certId: string;
  requestedClaims: string[];
  status: "PENDING" | "APPROVED" | "DECLINED";
  proofPayload?: {
    commitment: string;
    disclosedClaims: Record<string, unknown>;
    proofHex: string;
    provider: "mnLace" | "local-fallback";
    timestamp: string;
  };
}

export interface PortalStateSnapshot {
  institution: { id: string; name: string; trustTier: string };
  batches: Array<{
    id: string;
    institutionId: string;
    items: DraftCredentialItem[];
    status: string;
    createdBy: string;
    approvedBy?: string;
    merkleRoot?: string;
    cardanoTxHash?: string;
    midnightTxHash?: string;
    createdAt: string;
    anchoredAt?: string;
  }>;
  certificates: Array<{
    id: string;
    batchId: string;
    subjectUuid: string;
    institutionId: string;
    credentialType: string;
    payloadHash: string;
    idCommitment: string;
    status: string;
    revocationReason?: string;
    supersededByCertId?: string;
    issuedAt: string;
    merkleProof?: MerkleProofEntry[];
    claims?: Record<string, unknown>;
  }>;
  disclosureRequests: SelectiveDisclosureRequest[];
  auditLogs: readonly unknown[];
}

export class SannasaPortalBackend {
  public readonly governance: IssuanceGovernanceService;
  public readonly orchestrator: BatchIssuanceOrchestrator;
  private readonly repo?: PostgresGovernanceRepository;

  private readonly batches = new Map<
    string,
    PortalStateSnapshot["batches"][number]
  >();
  private readonly certificates = new Map<
    string,
    PortalStateSnapshot["certificates"][number]
  >();
  private readonly claimsByPayloadHash = new Map<
    string,
    Record<string, unknown>
  >();
  private readonly disclosureRequests = new Map<
    string,
    SelectiveDisclosureRequest
  >();
  private readonly sharedCredentials = new Map<
    string,
    {
      shareToken: string;
      certId: string;
      disclosedClaims: Record<string, unknown>;
      createdAt: string;
    }
  >();
  private syncedAuditCount = 0;

  private readonly defaultInstitution = {
    id: "inst-state-edu",
    name: "Department of Examinations & Higher Education",
    trustTier: "STATE" as const,
    allowedCredentialTypes: [
      "NATIONAL_EXAM_RESULT",
      "DEGREE_ATTESTATION",
      "PROFESSIONAL_LICENSE",
      "OFFICIAL_CHARTER",
    ],
  };

  constructor(options?: {
    sqlClient?: SqlClient;
    anchorAdapter?: ChainAnchorAdapter;
    saltSecret?: string;
  }) {
    this.governance = new IssuanceGovernanceService();
    this.governance.registerInstitution(this.defaultInstitution);
    this.governance.registerInstitution({
      id: "11111111-1111-4111-8111-111111111111",
      name: "Lanka National Credentialing Authority",
      trustTier: "ACCREDITED",
      allowedCredentialTypes: [
        "NATIONAL_EXAM_RESULT",
        "DEGREE_ATTESTATION",
        "PROFESSIONAL_LICENSE",
        "OFFICIAL_CHARTER",
      ],
    });

    if (options?.sqlClient) {
      this.repo = new PostgresGovernanceRepository(options.sqlClient);
    }

    const { privateKey } = generateKeyPairSync("ed25519");
    const privatePem = privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString();
    const signer = createEd25519PemSigner(privatePem);
    const resolver = createDeterministicTestResolver(
      options?.saltSecret ?? "sannasa-portal-salt",
    );

    const anchorAdapter: ChainAnchorAdapter = options?.anchorAdapter ?? {
      async anchorBatchRoot({ batchId, merkleRoot }) {
        return {
          cardanoTxHash: `cardano_tx_${batchId.slice(0, 8)}_${merkleRoot.slice(0, 12)}`,
          midnightTxHash: `midnight_tx_${batchId.slice(0, 8)}_${merkleRoot.slice(0, 12)}`,
        };
      },
    };

    this.orchestrator = new BatchIssuanceOrchestrator(
      this.governance,
      resolver,
      signer,
      anchorAdapter,
    );

    this.seedInitialDisclosurePrompt();
  }

  private seedInitialDisclosurePrompt(): void {
    const req: SelectiveDisclosureRequest = {
      id: "req-lace-01",
      subjectUuid: "subj-lk-001",
      verifierName: "University Grants & Admissions Portal",
      purpose:
        "Verify GCE A/L ICT grade claim via Midnight ZK selective disclosure",
      certId: "pending-latest",
      requestedClaims: ["subject", "grade"],
      status: "PENDING",
    };
    this.disclosureRequests.set(req.id, req);
  }

  private async syncPersistence(
    batch?: PortalStateSnapshot["batches"][number],
    certs: PortalStateSnapshot["certificates"][number][] = [],
  ): Promise<void> {
    if (!this.repo) return;

    await this.repo.upsertInstitution({
      ...this.defaultInstitution,
      active: true,
    } as never);

    if (batch) {
      await this.repo.upsertBatch(batch as never);
    }

    for (const cert of certs) {
      await this.repo.upsertCertificate(cert as never);
    }

    const allLogs = this.governance.getAuditLogs();
    if (allLogs.length > this.syncedAuditCount) {
      const pendingLogs = allLogs.slice(this.syncedAuditCount).map((entry) => ({
        ...entry,
        timestamp:
          (entry as { timestamp?: string; createdAt?: string }).timestamp ??
          (entry as { createdAt?: string }).createdAt ??
          new Date().toISOString(),
        outcome:
          (entry as { outcome?: "ALLOWED" | "BLOCKED" }).outcome ?? "ALLOWED",
      }));
      for (const logEntry of pendingLogs) {
        await this.repo.appendAuditLog(logEntry as never);
      }
      this.syncedAuditCount = allLogs.length;
    }
  }

  public getSnapshot(): PortalStateSnapshot {
    return {
      institution: {
        id: this.defaultInstitution.id,
        name: this.defaultInstitution.name,
        trustTier: this.defaultInstitution.trustTier,
      },
      batches: Array.from(this.batches.values()).reverse(),
      certificates: Array.from(this.certificates.values()).reverse(),
      disclosureRequests: Array.from(this.disclosureRequests.values()),
      auditLogs: this.governance.getAuditLogs(),
    };
  }

  public async draftFromCsv(actor: Actor, csvText: string) {
    const { parseCsvBatchRows } =
      await import("../../../packages/core/src/batch-ingestion.js");
    const parsedRows = parseCsvBatchRows(csvText);
    const institutionId = actor.institutionId || this.defaultInstitution.id;
    const batch = this.orchestrator.draftBatchFromCsv(
      actor,
      institutionId,
      csvText,
    );
    batch.items.forEach((item, idx) => {
      const claims = parsedRows[idx]?.claims;
      if (claims) {
        this.claimsByPayloadHash.set(item.payloadHash, claims);
        this.claimsByPayloadHash.set(
          `${item.subjectUuid}:${item.credentialType}`,
          claims,
        );
      }
    });
    this.batches.set(batch.id, batch);
    await this.syncPersistence(batch);
    return batch;
  }

  public async draftFromRows(actor: Actor, rows: RawBatchRowInput[]) {
    const institutionId = actor.institutionId || this.defaultInstitution.id;
    const batch = this.orchestrator.draftBatchFromRows(
      actor,
      institutionId,
      rows,
    );
    batch.items.forEach((item, idx) => {
      const claims = rows[idx]?.claims;
      if (claims) {
        this.claimsByPayloadHash.set(item.payloadHash, claims);
        this.claimsByPayloadHash.set(
          `${item.subjectUuid}:${item.credentialType}`,
          claims,
        );
      }
    });
    this.batches.set(batch.id, batch);
    await this.syncPersistence(batch);
    return batch;
  }

  public async approveBatch(actor: Actor, batchId: string) {
    const updated = this.orchestrator.approveBatch(actor, batchId);
    this.batches.set(updated.id, updated);
    await this.syncPersistence(updated);
    return updated;
  }

  public async approveAndAnchorBatch(actor: Actor, batchId: string) {
    await this.approveBatch(actor, batchId);
    return this.anchorBatch(actor, batchId);
  }

  public async anchorBatch(actor: Actor, batchId: string) {
    const existing = this.batches.get(batchId);
    if (!existing) {
      throw new DomainError("NOT_FOUND", `Batch ${batchId} not found`);
    }

    const anchored = await this.orchestrator.signAndAnchorBatch(
      actor,
      batchId,
      existing.items,
    );
    this.batches.set(anchored.batch.id, anchored.batch);

    const enrichedCerts = anchored.certificates.map((cert) => {
      const claims =
        this.claimsByPayloadHash.get(cert.payloadHash) ??
        this.claimsByPayloadHash.get(
          `${cert.subjectUuid}:${cert.credentialType}`,
        ) ?? {
          credentialType: cert.credentialType,
          batchId: cert.batchId,
          verifiedSubjectUuid: cert.subjectUuid,
        };
      const enriched = {
        ...cert,
        merkleProof: anchored.proofsBySubjectUuid[cert.subjectUuid] ?? [],
        claims,
      };
      this.certificates.set(cert.id, enriched);
      return enriched;
    });

    const latestForHolder =
      enrichedCerts.find((c) => c.subjectUuid === "subj-lk-001") ??
      enrichedCerts[0];
    if (latestForHolder) {
      const req = this.disclosureRequests.get("req-lace-01");
      if (req && req.certId === "pending-latest") {
        req.certId = latestForHolder.id;
      }
    }

    await this.syncPersistence(anchored.batch, enrichedCerts);
    return {
      batch: anchored.batch,
      certificates: enrichedCerts,
      merkleRoot: anchored.merkleRoot,
      signatureHex: anchored.signatureHex,
    };
  }

  public async revokeAndReissue(
    actor: Actor,
    certId: string,
    params: {
      revocationReason: string;
      replacementClaims?: Record<string, unknown>;
    },
  ) {
    const existing = this.certificates.get(certId);
    if (!existing) {
      throw new DomainError("NOT_FOUND", `Certificate ${certId} not found`);
    }

    const updatedClaims = {
      ...(existing.claims ?? {}),
      ...(params.replacementClaims ?? {}),
      supersedesCertId: certId,
    };

    const { computeCanonicalPayloadHash } =
      await import("../../../packages/core/src/batch-ingestion.js");
    const replacementPayloadHash = computeCanonicalPayloadHash({
      subjectUuid: existing.subjectUuid,
      idCommitment: existing.idCommitment,
      credentialType: existing.credentialType,
      claims: updatedClaims,
    });

    const result = this.governance.revokeAndReissueCertificate(actor, certId, {
      revocationReason: params.revocationReason,
      replacementPayloadHash,
      replacementIdCommitment: existing.idCommitment,
      cardanoTxHash: `cardano_revoke_${Date.now().toString(16)}`,
    });

    const revokedEntry = {
      ...existing,
      ...result.revokedCert,
    };
    const replacementEntry = {
      ...result.replacementCert,
      merkleProof: existing.merkleProof,
      claims: updatedClaims,
    };

    this.certificates.set(revokedEntry.id, revokedEntry);
    this.certificates.set(replacementEntry.id, replacementEntry);

    await this.syncPersistence(undefined, [revokedEntry, replacementEntry]);
    return {
      revokedCert: revokedEntry,
      replacementCert: replacementEntry,
    };
  }

  public respondToDisclosure(
    requestId: string,
    decision: "APPROVED" | "DECLINED",
    proofPayload?: SelectiveDisclosureRequest["proofPayload"],
  ): SelectiveDisclosureRequest {
    const req = this.disclosureRequests.get(requestId);
    if (!req) {
      throw new DomainError(
        "NOT_FOUND",
        `Disclosure request ${requestId} not found`,
      );
    }
    req.status = decision;
    if (decision === "APPROVED" && proofPayload) {
      req.proofPayload = proofPayload;
    }
    return req;
  }

  public createShareLink(
    actor: Actor,
    certId: string,
    selectedClaimKeys?: string[],
  ) {
    const cert = this.certificates.get(certId);
    if (!cert) {
      throw new DomainError("NOT_FOUND", `Certificate ${certId} not found`);
    }
    if (cert.status !== "ACTIVE") {
      throw new DomainError(
        "INVALID_STATE",
        `Only ACTIVE certificates can be shared (current status: ${cert.status})`,
      );
    }

    const sourceClaims = cert.claims ?? {};
    const disclosedClaims: Record<string, unknown> = {};
    const keys =
      Array.isArray(selectedClaimKeys) && selectedClaimKeys.length > 0
        ? selectedClaimKeys
        : Object.keys(sourceClaims);

    for (const key of keys) {
      if (key in sourceClaims) {
        disclosedClaims[key] = sourceClaims[key];
      }
    }

    const shareToken = `share_${randomBytes(10).toString("hex")}`;
    const createdAt = new Date().toISOString();
    const record = {
      shareToken,
      certId: cert.id,
      disclosedClaims,
      createdAt,
    };
    this.sharedCredentials.set(shareToken, record);

    return {
      ...record,
      sharedBy: actor.id,
    };
  }

  public verifyCertificatePublic(
    certIdOrPayloadHash: string,
    shareToken?: string,
  ) {
    const query = certIdOrPayloadHash.trim();
    let cert = this.certificates.get(query);
    if (!cert) {
      for (const candidate of this.certificates.values()) {
        if (candidate.payloadHash === query) {
          cert = candidate;
          break;
        }
      }
    }

    if (!cert) {
      return null;
    }

    const batch = this.batches.get(cert.batchId);
    const isAnchored = batch?.status === "ANCHORED" && Boolean(batch.merkleRoot);
    const status =
      cert.status === "REVOKED"
        ? "REVOKED"
        : cert.status === "ACTIVE" && isAnchored
          ? "VALID"
          : "INVALID";

    let disclosedClaims: Record<string, unknown> | null = null;
    if (shareToken) {
      const share = this.sharedCredentials.get(shareToken.trim());
      if (share && share.certId === cert.id) {
        disclosedClaims = share.disclosedClaims;
      }
    }

    return {
      status,
      certId: cert.id,
      credentialType: cert.credentialType,
      payloadHash: cert.payloadHash,
      issuedAt: cert.issuedAt,
      issuer: {
        id: this.defaultInstitution.id,
        name: this.defaultInstitution.name,
        trustTier: this.defaultInstitution.trustTier,
      },
      anchor: {
        batchId: cert.batchId,
        batchStatus: batch?.status ?? null,
        merkleRoot: batch?.merkleRoot ?? null,
        merkleRootValid: Boolean(isAnchored),
        cardanoTxHash: batch?.cardanoTxHash ?? null,
        midnightTxHash: batch?.midnightTxHash ?? null,
        anchoredAt: batch?.anchoredAt ?? null,
      },
      revocationReason: cert.revocationReason ?? null,
      supersededByCertId: cert.supersededByCertId ?? null,
      disclosedClaims,
      verifiedAt: new Date().toISOString(),
    };
  }
}

async function readJsonBody(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function mapErrorStatus(err: unknown): {
  status: number;
  body: Record<string, unknown>;
} {
  if (err instanceof AuthError) {
    return {
      status: err.statusCode,
      body: { code: err.code, error: err.message },
    };
  }
  if (err instanceof DomainError) {
    const map: Record<string, number> = {
      FORBIDDEN: 403,
      SELF_APPROVAL_FORBIDDEN: 403,
      TIER_BOUNDARY_VIOLATION: 403,
      CERTIFICATE_IMMUTABLE: 409,
      AUDIT_LOG_IMMUTABLE: 409,
      INVALID_TRANSITION: 409,
      INVALID_STATE: 409,
      NOT_FOUND: 404,
      INVALID_BATCH: 400,
      REVOCATION_REASON_REQUIRED: 400,
    };
    return {
      status: map[err.code] ?? 400,
      body: { code: err.code, error: err.message },
    };
  }
  return {
    status: 500,
    body: {
      code: "INTERNAL_ERROR",
      error: err instanceof Error ? err.message : "Unexpected server error",
    },
  };
}

export interface PortalApiOptions {
  authService?: AuthService;
  cookieSecure?: boolean;
}

function toDomainActor(authActor: AuthenticatedActor): Actor {
  return {
    id: authActor.userId,
    role: authActor.role as Actor["role"],
    institutionId: authActor.institutionId ?? "",
  };
}

async function authenticateAndAuthorize(
  req: IncomingMessage,
  options: PortalApiOptions | undefined,
  allowedRoles: UserRole[],
): Promise<Actor> {
  if (!options?.authService) {
    throw new AuthError(401, "UNAUTHENTICATED", "Authentication required.");
  }
  const authReq: HttpAuthRequest = {
    method: (req.method ?? "GET").toUpperCase(),
    path: req.url ?? "/",
    headers: req.headers,
    ip: req.socket?.remoteAddress ?? null,
  };
  const authActor = await requireAuth(options.authService, authReq);
  requireRole(authActor, allowedRoles);
  return toDomainActor(authActor);
}

export async function handlePortalApiRequest(
  backend: SannasaPortalBackend,
  req: IncomingMessage,
  res: ServerResponse,
  options?: PortalApiOptions,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  const method = (req.method ?? "GET").toUpperCase();

  if (!path.startsWith("/api/")) {
    return false;
  }

  try {
    if (path.startsWith("/api/auth/")) {
      if (!options?.authService) {
        sendJson(res, 401, {
          code: "AUTH_NOT_CONFIGURED",
          error: "Authentication service is not configured.",
        });
        return true;
      }
      const body = method === "POST" ? await readJsonBody(req) : undefined;
      const authRouter = createAuthRouter({
        authService: options.authService,
        cookieSecure: options.cookieSecure,
      });
      const authRes = await authRouter({
        method,
        path: req.url ?? "/",
        headers: req.headers,
        body,
        ip: req.socket?.remoteAddress ?? null,
      });
      if (authRes) {
        const headers: Record<string, string> = {
          "content-type": "application/json; charset=utf-8",
          ...authRes.headers,
        };
        res.writeHead(authRes.status, headers);
        res.end(JSON.stringify(authRes.body));
        return true;
      }
    }

    if (method === "GET" && path === "/api/state") {
      sendJson(res, 200, backend.getSnapshot());
      return true;
    }

    if (method === "GET" && path === "/api/admin/users") {
      await authenticateAndAuthorize(req, options, ["ADMIN"]);
      const users = await options!.authService!.listUsers();
      sendJson(res, 200, { users });
      return true;
    }

    if (method === "POST" && path === "/api/admin/users") {
      await authenticateAndAuthorize(req, options, ["ADMIN"]);
      const body = await readJsonBody(req);
      const user = await options!.authService!.createUser({
        email: String(body.email ?? ""),
        displayName: String(body.displayName ?? ""),
        password: String(body.password ?? ""),
        role: body.role as UserRole,
        institutionId:
          typeof body.institutionId === "string"
            ? body.institutionId
            : undefined,
        subjectId:
          typeof body.subjectId === "string" ? body.subjectId : undefined,
      });
      sendJson(res, 201, { user });
      return true;
    }

    if (method === "GET" && path === "/api/subjects") {
      await authenticateAndAuthorize(req, options, [
        "CLERK",
        "REGISTRAR",
        "ADMIN",
      ]);
      const subjects = await options!.authService!.listSubjects();
      sendJson(res, 200, { subjects });
      return true;
    }

    const verifyGetMatch = path.match(/^\/api\/verify\/([^/]+)$/);
    if (method === "GET" && verifyGetMatch) {
      const shareToken = url.searchParams.get("share") ?? undefined;
      const result = backend.verifyCertificatePublic(
        decodeURIComponent(verifyGetMatch[1]),
        shareToken,
      );
      if (!result) {
        sendJson(res, 404, {
          status: "NOT_FOUND",
          error: "Certificate not found",
        });
        return true;
      }
      sendJson(res, 200, result);
      return true;
    }

    if (method === "POST" && path === "/api/verify") {
      const body = await readJsonBody(req);
      const target = String(body.certId ?? body.payloadHash ?? "").trim();
      const shareToken =
        typeof body.shareToken === "string" ? body.shareToken : undefined;
      if (!target) {
        sendJson(res, 400, {
          code: "INVALID_REQUEST",
          error: "Certificate ID or payload hash is required.",
        });
        return true;
      }
      const result = backend.verifyCertificatePublic(target, shareToken);
      if (!result) {
        sendJson(res, 404, {
          status: "NOT_FOUND",
          error: "Certificate not found",
        });
        return true;
      }
      sendJson(res, 200, result);
      return true;
    }

    const shareMatch = path.match(/^\/api\/certificates\/([^/]+)\/share$/);
    if (method === "POST" && shareMatch) {
      const actor = await authenticateAndAuthorize(req, options, ["HOLDER"]);
      const body = await readJsonBody(req);
      const selectedClaims = Array.isArray(body.selectedClaims)
        ? body.selectedClaims.map(String)
        : undefined;
      const share = backend.createShareLink(
        actor,
        decodeURIComponent(shareMatch[1]),
        selectedClaims,
      );
      sendJson(res, 201, share);
      return true;
    }

    if (method === "POST" && path === "/api/batches/draft-csv") {
      const actor = await authenticateAndAuthorize(req, options, [
        "CLERK",
        "REGISTRAR",
      ]);
      const body = await readJsonBody(req);
      const csvText = String(body.csvText ?? "");
      const batch = await backend.draftFromCsv(actor, csvText);
      sendJson(res, 201, { batch });
      return true;
    }

    if (method === "POST" && path === "/api/batches/draft") {
      const actor = await authenticateAndAuthorize(req, options, [
        "CLERK",
        "REGISTRAR",
      ]);
      const body = await readJsonBody(req);
      const rows = (body.rows as RawBatchRowInput[]) ?? [];
      if (options?.authService) {
        for (const row of rows) {
          const sid = String(row.subjectUuid ?? "").trim();
          if (!sid || !(await options.authService.subjectExists(sid))) {
            sendJson(res, 400, {
              code: "SUBJECT_NOT_FOUND",
              error: `User/Subject "${sid || "(empty)"}" does not exist in the system. Ask an Admin to add the user first.`,
            });
            return true;
          }
        }
      }
      const batch = await backend.draftFromRows(actor, rows);
      sendJson(res, 201, { batch });
      return true;
    }

    const approveMatch = path.match(/^\/api\/batches\/([^/]+)\/approve$/);
    if (method === "POST" && approveMatch) {
      const actor = await authenticateAndAuthorize(req, options, ["REGISTRAR"]);
      const batch = await backend.approveBatch(
        actor,
        decodeURIComponent(approveMatch[1]),
      );
      sendJson(res, 200, { batch });
      return true;
    }

    const approveAndAnchorMatch = path.match(
      /^\/api\/batches\/([^/]+)\/approve-and-anchor$/,
    );
    if (method === "POST" && approveAndAnchorMatch) {
      const actor = await authenticateAndAuthorize(req, options, ["REGISTRAR"]);
      const result = await backend.approveAndAnchorBatch(
        actor,
        decodeURIComponent(approveAndAnchorMatch[1]),
      );
      sendJson(res, 200, result);
      return true;
    }

    const anchorMatch = path.match(/^\/api\/batches\/([^/]+)\/anchor$/);
    if (method === "POST" && anchorMatch) {
      const actor = await authenticateAndAuthorize(req, options, ["REGISTRAR"]);
      const result = await backend.anchorBatch(
        actor,
        decodeURIComponent(anchorMatch[1]),
      );
      sendJson(res, 200, result);
      return true;
    }

    const revokeMatch = path.match(
      /^\/api\/certificates\/([^/]+)\/revoke-reissue$/,
    );
    if (method === "POST" && revokeMatch) {
      const actor = await authenticateAndAuthorize(req, options, ["REGISTRAR"]);
      const body = await readJsonBody(req);
      const revocationReason = String(body.revocationReason ?? "");
      const replacementClaims =
        (body.replacementClaims as Record<string, unknown>) ?? {};
      const result = await backend.revokeAndReissue(
        actor,
        decodeURIComponent(revokeMatch[1]),
        { revocationReason, replacementClaims },
      );
      sendJson(res, 200, result);
      return true;
    }

    const disclosureMatch = path.match(
      /^\/api\/disclosure-requests\/([^/]+)\/respond$/,
    );
    if (method === "POST" && disclosureMatch) {
      await authenticateAndAuthorize(req, options, ["HOLDER"]);
      const body = await readJsonBody(req);
      const decision = body.decision === "APPROVED" ? "APPROVED" : "DECLINED";
      const proofPayload = body.proofPayload as
        | SelectiveDisclosureRequest["proofPayload"]
        | undefined;
      const updated = backend.respondToDisclosure(
        decodeURIComponent(disclosureMatch[1]),
        decision,
        proofPayload,
      );
      sendJson(res, 200, { request: updated });
      return true;
    }

    sendJson(res, 404, { code: "NOT_FOUND", error: "API route not found" });
    return true;
  } catch (err) {
    const mapped = mapErrorStatus(err);
    sendJson(res, mapped.status, mapped.body);
    return true;
  }
}
