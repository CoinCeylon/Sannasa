import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type Actor,
  IssuanceGovernanceService,
} from "../src/governance-service.js";
import {
  createDeterministicTestResolver,
  parseCsvBatchRows,
} from "../src/batch-ingestion.js";
import {
  BatchIssuanceOrchestrator,
  type ChainAnchorAdapter,
  type PayloadSigner,
} from "../src/issuance-orchestrator.js";

describe("Issue 4.2: Bulk CSV/API batch ingestion & signing/anchoring orchestration", () => {
  const clerk: Actor = {
    id: "clerk-1",
    role: "CLERK",
    institutionId: "inst-1",
  };
  const registrar: Actor = {
    id: "reg-1",
    role: "REGISTRAR",
    institutionId: "inst-1",
  };

  it("ingests CSV rows mapped to subject_uuid/id_commitment, approves, signs, anchors, and generates Merkle proofs", async () => {
    const governance = new IssuanceGovernanceService();
    governance.registerInstitution({
      id: "inst-1",
      name: "National Exams Board",
      trustTier: "STATE",
      allowedCredentialTypes: ["NATIONAL_EXAM_RESULT"],
    });

    const resolver = createDeterministicTestResolver("test-salt");
    const signer: PayloadSigner = {
      signDigestHex: (digestHex) => `sig:${digestHex.slice(0, 16)}`,
    };
    const anchorAdapter: ChainAnchorAdapter = {
      anchorBatchRoot: async ({ merkleRoot }) => ({
        cardanoTxHash: `cardano_tx_${merkleRoot.slice(0, 12)}`,
        midnightTxHash: `midnight_tx_${merkleRoot.slice(0, 12)}`,
      }),
    };

    const orchestrator = new BatchIssuanceOrchestrator(
      governance,
      resolver,
      signer,
      anchorAdapter,
    );

    const csv = [
      "subject_uuid,id_commitment,credential_type,claims_json",
      'subj-a,commit:a1,NATIONAL_EXAM_RESULT,"{""grade"":""A"",""subject"":""ICT""}"',
      'subj-b,commit:b1,NATIONAL_EXAM_RESULT,"{""grade"":""B"",""subject"":""Maths""}"',
    ].join("\n");

    const parsedRows = parseCsvBatchRows(csv);
    assert.equal(parsedRows.length, 2);

    const draft = orchestrator.draftBatchFromCsv(clerk, "inst-1", csv);
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.items.length, 2);

    const approved = orchestrator.approveBatch(registrar, draft.id);
    assert.equal(approved.status, "APPROVED");

    const anchored = await orchestrator.signAndAnchorBatch(
      registrar,
      draft.id,
      draft.items,
    );
    assert.equal(anchored.batch.status, "ANCHORED");
    assert.equal(anchored.certificates.length, 2);
    assert.ok(anchored.merkleRoot.length === 64);
    assert.ok(Array.isArray(anchored.proofsBySubjectUuid["subj-a"]));
    assert.ok(Array.isArray(anchored.proofsBySubjectUuid["subj-b"]));
    assert.ok(anchored.signatureHex.startsWith("sig:"));
  });

  it("does not advance batch status to ANCHORED if chain anchoring fails", async () => {
    const governance = new IssuanceGovernanceService();
    governance.registerInstitution({
      id: "inst-1",
      name: "National Exams Board",
      trustTier: "STATE",
      allowedCredentialTypes: ["NATIONAL_EXAM_RESULT"],
    });

    const resolver = createDeterministicTestResolver("test-salt");
    const signer: PayloadSigner = {
      signDigestHex: (d) => `sig:${d.slice(0, 12)}`,
    };
    const failingAdapter: ChainAnchorAdapter = {
      anchorBatchRoot: async () => {
        throw new Error("Cardano anchor timeout");
      },
    };

    const orchestrator = new BatchIssuanceOrchestrator(
      governance,
      resolver,
      signer,
      failingAdapter,
    );

    const draft = orchestrator.draftBatchFromRows(clerk, "inst-1", [
      {
        subjectUuid: "subj-c",
        idCommitment: "commit:c1",
        credentialType: "NATIONAL_EXAM_RESULT",
        claims: { grade: "A" },
      },
    ]);
    orchestrator.approveBatch(registrar, draft.id);

    await assert.rejects(
      () => orchestrator.signAndAnchorBatch(registrar, draft.id, draft.items),
      /Cardano anchor timeout/,
    );
  });
});
