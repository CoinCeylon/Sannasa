import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalizeCredential,
  computePayloadHash,
  type VerifiableCredentialPayload,
} from "../src/canonical.js";
import {
  buildMerkleTree,
  generateMerkleProof,
  verifyMerkleProof,
} from "../src/merkle.js";

const SAMPLE_CREDENTIAL: VerifiableCredentialPayload = {
  credential_id: "550e8400-e29b-41d4-a716-446655440000",
  schema_version: "1.0.0",
  issuer: {
    institution_id: "11111111-1111-4111-8111-111111111111",
    cardano_did: "did:cardano:preprod:sannasa-issuer-01",
    trust_tier: "STATE",
  },
  subject_ref: {
    subject_uuid: "22222222-2222-4222-8222-222222222222",
    id_commitment:
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  },
  credential_type: "ACADEMIC_TRANSCRIPT",
  claims: {
    program: "B.Sc. Computer Science",
    honors: "First Class",
    credits: 120,
    distinctions: ["Algorithms", "Distributed Systems"],
    note: "Line 1\nLine 2",
  },
  issued_at: "2026-06-01T00:00:00.000Z",
  expires_at: null,
};

describe("Canonical credential serialization & payload_hash", () => {
  it("produces identical canonical JSON regardless of object key insertion order", () => {
    const reordered: VerifiableCredentialPayload = {
      expires_at: null,
      issued_at: "2026-06-01T00:00:00.000Z",
      claims: {
        note: "Line 1\nLine 2",
        distinctions: ["Algorithms", "Distributed Systems"],
        credits: 120,
        honors: "First Class",
        program: "B.Sc. Computer Science",
      },
      credential_type: "ACADEMIC_TRANSCRIPT",
      subject_ref: {
        id_commitment:
          "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
        subject_uuid: "22222222-2222-4222-8222-222222222222",
      },
      issuer: {
        trust_tier: "STATE",
        cardano_did: "did:cardano:preprod:sannasa-issuer-01",
        institution_id: "11111111-1111-4111-8111-111111111111",
      },
      schema_version: "1.0.0",
      credential_id: "550e8400-e29b-41d4-a716-446655440000",
    };

    assert.equal(
      canonicalizeCredential(SAMPLE_CREDENTIAL),
      canonicalizeCredential(reordered),
    );
    assert.equal(
      computePayloadHash(SAMPLE_CREDENTIAL),
      computePayloadHash(reordered),
    );
  });

  it("preserves array element order while normalizing CRLF line endings and stripping undefined keys", () => {
    const withUndefinedAndCrLf = {
      ...SAMPLE_CREDENTIAL,
      extra_undefined: undefined,
      claims: {
        ...SAMPLE_CREDENTIAL.claims,
        note: "Line 1\r\nLine 2",
        optional_undef: undefined,
      },
    };
    const swappedArray = {
      ...SAMPLE_CREDENTIAL,
      claims: {
        ...SAMPLE_CREDENTIAL.claims,
        distinctions: ["Distributed Systems", "Algorithms"],
      },
    };

    assert.equal(
      computePayloadHash(withUndefinedAndCrLf),
      computePayloadHash(SAMPLE_CREDENTIAL),
    );
    assert.notEqual(
      computePayloadHash(swappedArray),
      computePayloadHash(SAMPLE_CREDENTIAL),
    );
  });

  it("returns a 64-character lowercase hex SHA-256 digest and changes on any claim mutation", () => {
    const hash = computePayloadHash(SAMPLE_CREDENTIAL);
    assert.match(hash, /^[0-9a-f]{64}$/);

    const mutated: VerifiableCredentialPayload = {
      ...SAMPLE_CREDENTIAL,
      claims: {
        ...SAMPLE_CREDENTIAL.claims,
        credits: 119,
      },
    };

    assert.notEqual(computePayloadHash(mutated), hash);
  });
});

describe("Deterministic Merkle tree & proof generation/verification", () => {
  const sampleLeaves = [
    computePayloadHash(SAMPLE_CREDENTIAL),
    computePayloadHash({
      ...SAMPLE_CREDENTIAL,
      credential_id: "550e8400-e29b-41d4-a716-446655440001",
    }),
    computePayloadHash({
      ...SAMPLE_CREDENTIAL,
      credential_id: "550e8400-e29b-41d4-a716-446655440002",
    }),
    computePayloadHash({
      ...SAMPLE_CREDENTIAL,
      credential_id: "550e8400-e29b-41d4-a716-446655440003",
    }),
    computePayloadHash({
      ...SAMPLE_CREDENTIAL,
      credential_id: "550e8400-e29b-41d4-a716-446655440004",
    }),
  ];

  it("rejects an empty leaf list", () => {
    assert.throws(() => buildMerkleTree([]), /at least one leaf/i);
  });

  it("handles a single-leaf batch with an empty proof path", () => {
    const tree = buildMerkleTree([sampleLeaves[0]]);
    const proof = generateMerkleProof(tree, 0);

    assert.equal(proof.proof.length, 0);
    assert.equal(proof.merkle_root, tree.root);
    assert.equal(verifyMerkleProof(sampleLeaves[0], proof, tree.root), true);
  });

  it("handles odd leaf counts deterministically and verifies every leaf proof", () => {
    const treeA = buildMerkleTree(sampleLeaves);
    const treeB = buildMerkleTree([...sampleLeaves]);

    assert.equal(treeA.root, treeB.root);

    for (let i = 0; i < sampleLeaves.length; i++) {
      const proof = generateMerkleProof(treeA, i);
      assert.equal(proof.leaf_index, i);
      assert.equal(verifyMerkleProof(sampleLeaves[i], proof, treeA.root), true);
    }
  });

  it("rejects out-of-range indices, tampered leaf hashes, altered proof siblings, and wrong roots", () => {
    const tree = buildMerkleTree(sampleLeaves);
    assert.throws(() => generateMerkleProof(tree, -1), /out of range/i);
    assert.throws(
      () => generateMerkleProof(tree, sampleLeaves.length),
      /out of range/i,
    );

    const proof = generateMerkleProof(tree, 2);
    const tamperedLeaf = sampleLeaves[1];
    assert.equal(verifyMerkleProof(tamperedLeaf, proof, tree.root), false);

    const wrongRoot = "0".repeat(64);
    assert.equal(verifyMerkleProof(sampleLeaves[2], proof, wrongRoot), false);

    if (proof.proof.length > 0) {
      const mutatedProof = {
        ...proof,
        proof: [
          {
            ...proof.proof[0],
            hash: "f".repeat(64),
          },
          ...proof.proof.slice(1),
        ],
      };
      assert.equal(
        verifyMerkleProof(sampleLeaves[2], mutatedProof, tree.root),
        false,
      );
    }
  });
});
