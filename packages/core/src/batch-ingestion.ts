import { createHash, randomUUID } from "node:crypto";
import { DomainError, type DraftCredentialItem } from "./governance-service.js";

export interface RawBatchRowInput {
  subjectUuid?: string;
  idCommitment?: string;
  verifiedIdentifier?: string;
  identifierType?: "OLD_NIC" | "NEW_NIC" | "PASSPORT";
  credentialType: string;
  claims: Record<string, unknown>;
  issuedAt?: string;
}

export interface IdentifierResolver {
  resolveSubject(params: {
    subjectUuid?: string;
    idCommitment?: string;
    verifiedIdentifier?: string;
    identifierType?: "OLD_NIC" | "NEW_NIC" | "PASSPORT";
  }): { subjectUuid: string; idCommitment: string };
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return typeof value === "string" ? value.replace(/\r\n/g, "\n") : value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const sortedKeys = Object.keys(value as Record<string, unknown>).sort();
  const result: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const propVal = (value as Record<string, unknown>)[key];
    if (propVal !== undefined) {
      result[key] = canonicalizeValue(propVal);
    }
  }
  return result;
}

export function computeCanonicalPayloadHash(
  payload: Record<string, unknown>,
): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(payload));
  return createHash("sha256").update(canonicalJson, "utf8").digest("hex");
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function parseCsvBatchRows(csvText: string): RawBatchRowInput[] {
  const normalized = csvText.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new DomainError("INVALID_BATCH", "CSV batch input is empty");
  }

  const lines = normalized.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new DomainError(
      "INVALID_BATCH",
      "CSV batch must include a header row and at least one data row",
    );
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows: RawBatchRowInput[] = [];

  for (let r = 1; r < lines.length; r++) {
    const values = parseCsvLine(lines[r]);
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      record[headers[c]] = values[c] ?? "";
    }

    const credentialType =
      record.credential_type || record.credentialType || "";
    if (!credentialType) {
      throw new DomainError(
        "INVALID_BATCH",
        `Row ${r + 1} is missing credential_type`,
      );
    }

    let claims: Record<string, unknown> = {};
    const rawClaims = record.claims_json || record.claims || "";
    if (rawClaims) {
      try {
        const parsed = JSON.parse(rawClaims);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          claims = parsed as Record<string, unknown>;
        } else {
          throw new Error("Claims must be a JSON object");
        }
      } catch {
        throw new DomainError(
          "INVALID_BATCH",
          `Row ${r + 1} contains invalid JSON in claims`,
        );
      }
    } else {
      for (const [key, val] of Object.entries(record)) {
        if (
          ![
            "subject_uuid",
            "subjectUuid",
            "id_commitment",
            "idCommitment",
            "verified_identifier",
            "identifier_type",
            "credential_type",
            "credentialType",
            "issued_at",
            "claims_json",
            "claims",
          ].includes(key) &&
          val !== ""
        ) {
          claims[key] = val;
        }
      }
    }

    const rawIdType = (record.identifier_type || "").toUpperCase();
    const identifierType =
      rawIdType === "OLD_NIC" ||
      rawIdType === "NEW_NIC" ||
      rawIdType === "PASSPORT"
        ? rawIdType
        : undefined;

    rows.push({
      subjectUuid: record.subject_uuid || record.subjectUuid || undefined,
      idCommitment: record.id_commitment || record.idCommitment || undefined,
      verifiedIdentifier: record.verified_identifier || undefined,
      identifierType,
      credentialType,
      claims,
      issuedAt: record.issued_at || undefined,
    });
  }

  return rows;
}

export function mapRowsToDraftItems(
  rows: RawBatchRowInput[],
  resolver: IdentifierResolver,
): DraftCredentialItem[] {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new DomainError(
      "INVALID_BATCH",
      "Batch must contain at least one credential row",
    );
  }

  return rows.map((row, idx) => {
    if (!row.credentialType || !row.credentialType.trim()) {
      throw new DomainError(
        "INVALID_BATCH",
        `Item ${idx + 1} missing credentialType`,
      );
    }

    const resolved = resolver.resolveSubject({
      subjectUuid: row.subjectUuid,
      idCommitment: row.idCommitment,
      verifiedIdentifier: row.verifiedIdentifier,
      identifierType: row.identifierType,
    });

    if (!resolved.subjectUuid || !resolved.idCommitment) {
      throw new DomainError(
        "INVALID_BATCH",
        `Item ${idx + 1} could not be mapped to a valid subjectUuid and idCommitment`,
      );
    }

    const payloadHash = computeCanonicalPayloadHash({
      subjectUuid: resolved.subjectUuid,
      idCommitment: resolved.idCommitment,
      credentialType: row.credentialType.trim(),
      claims: row.claims ?? {},
      issuedAt: row.issuedAt ?? null,
    });

    return {
      subjectUuid: resolved.subjectUuid,
      idCommitment: resolved.idCommitment,
      credentialType: row.credentialType.trim(),
      payloadHash,
    };
  });
}

export function createDeterministicTestResolver(
  saltSecret = "sannasa-dev-salt",
): IdentifierResolver {
  return {
    resolveSubject({ subjectUuid, idCommitment, verifiedIdentifier }) {
      const uuid = subjectUuid?.trim() || randomUUID();
      if (idCommitment?.trim()) {
        return { subjectUuid: uuid, idCommitment: idCommitment.trim() };
      }
      const sourceMaterial = verifiedIdentifier?.trim()
        ? `${saltSecret}:${verifiedIdentifier.trim().toUpperCase()}`
        : `${saltSecret}:${uuid}`;
      const commitment =
        "commit:" +
        createHash("sha256").update(sourceMaterial, "utf8").digest("hex");
      return { subjectUuid: uuid, idCommitment: commitment };
    },
  };
}
