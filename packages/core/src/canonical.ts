import { createHash } from "node:crypto";

export interface IssuerSummary {
  institution_id: string;
  cardano_did: string;
  trust_tier: "STATE" | "ACCREDITED" | "COMMUNITY";
}

export interface SubjectReference {
  subject_uuid: string;
  id_commitment: string;
}

export interface VerifiableCredentialPayload {
  credential_id: string;
  schema_version: string;
  issuer: IssuerSummary;
  subject_ref: SubjectReference;
  credential_type: string;
  claims: Record<string, unknown>;
  issued_at: string;
  expires_at?: string | null;
}

function normalizeValue(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number"
  ) {
    return value;
  }
  if (typeof value === "string") {
    return value.replace(/\r\n/g, "\n");
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      const normalized = normalizeValue(item);
      return normalized === undefined ? null : normalized;
    });
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const sortedObj: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const normalized = normalizeValue(record[key]);
      if (normalized !== undefined) {
        sortedObj[key] = normalized;
      }
    }
    return sortedObj;
  }
  return String(value);
}

export function canonicalizeCredential(
  payload: VerifiableCredentialPayload,
): string {
  const normalized = normalizeValue(payload);
  return JSON.stringify(normalized);
}

export function computePayloadHash(
  payload: VerifiableCredentialPayload,
): string {
  const canonical = canonicalizeCredential(payload);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}
