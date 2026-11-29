import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createPortalServer } from "../src/server.js";

describe("Issue #21 E2E: Bulk CSV Issuance, Maker-Checker, Revoke/Re-issue & Holder Lace Disclosure", () => {
  const { server } = createPortalServer();
  let baseUrl = "";

  const clerk = {
    id: "clerk-1",
    role: "CLERK",
    institutionId: "inst-state-edu",
  };
  const registrar = {
    id: "reg-1",
    role: "REGISTRAR",
    institutionId: "inst-state-edu",
  };

  before(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("executes full Clerk CSV draft -> Registrar approve -> Sign & Anchor -> Revoke/Re-issue -> Holder Lace disclosure", async () => {
    const csvText = [
      "subject_uuid,id_commitment,credential_type,claims_json",
      'subj-lk-001,commit:9f86d081884c7d659a2feaa0c55ad015,NATIONAL_EXAM_RESULT,"{""subject"":""GCE A/L ICT"",""grade"":""A""}"',
    ].join("\n");

    const draftRes = await fetch(`${baseUrl}/api/batches/draft-csv`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ actor: clerk, csvText }),
    });
    assert.equal(draftRes.status, 201);
    const { batch: draft } = (await draftRes.json()) as {
      batch: { id: string; status: string };
    };
    assert.equal(draft.status, "DRAFT");

    const forbiddenApprove = await fetch(
      `${baseUrl}/api/batches/${draft.id}/approve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actor: clerk }),
      },
    );
    assert.equal(forbiddenApprove.status, 403);

    const approveRes = await fetch(
      `${baseUrl}/api/batches/${draft.id}/approve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actor: registrar }),
      },
    );
    assert.equal(approveRes.status, 200);
    const { batch: approved } = (await approveRes.json()) as {
      batch: { status: string };
    };
    assert.equal(approved.status, "APPROVED");

    const anchorRes = await fetch(`${baseUrl}/api/batches/${draft.id}/anchor`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ actor: registrar }),
    });
    assert.equal(anchorRes.status, 200);
    const anchoredBody = (await anchorRes.json()) as {
      batch: { status: string; cardanoTxHash: string; merkleRoot: string };
      certificates: Array<{ id: string; status: string }>;
    };
    assert.equal(anchoredBody.batch.status, "ANCHORED");
    assert.ok(anchoredBody.batch.cardanoTxHash.startsWith("cardano_tx_"));
    assert.equal(anchoredBody.certificates.length, 1);

    const issuedCertId = anchoredBody.certificates[0].id;

    const reissueRes = await fetch(
      `${baseUrl}/api/certificates/${issuedCertId}/revoke-reissue`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          actor: registrar,
          revocationReason: "Clerical grade update",
          replacementClaims: { grade: "A+" },
        }),
      },
    );
    assert.equal(reissueRes.status, 200);
    const reissueBody = (await reissueRes.json()) as {
      revokedCert: { status: string; supersededByCertId: string };
      replacementCert: { id: string; status: string };
    };
    assert.equal(reissueBody.revokedCert.status, "REVOKED");
    assert.equal(
      reissueBody.revokedCert.supersededByCertId,
      reissueBody.replacementCert.id,
    );
    assert.equal(reissueBody.replacementCert.status, "ACTIVE");

    const discloseRes = await fetch(
      `${baseUrl}/api/disclosure-requests/req-lace-01/respond`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          decision: "APPROVED",
          proofPayload: {
            commitment: "commit:9f86d081884c7d659a2feaa0c55ad015",
            disclosedClaims: { subject: "GCE A/L ICT", grade: "A+" },
            proofHex: "zk_proof_test",
            provider: "mnLace",
            timestamp: new Date().toISOString(),
          },
        }),
      },
    );
    assert.equal(discloseRes.status, 200);

    const htmlRes = await fetch(`${baseUrl}/`);
    const html = await htmlRes.text();
    assert.equal(html.includes("localStorage.setItem"), false);
    assert.equal(html.includes("sessionStorage.setItem"), false);
  });
});
