import { createHash, createPrivateKey, sign } from "node:crypto";
import {
  DomainError,
  type Actor,
  type Certificate,
  type IssuanceBatch,
  IssuanceGovernanceService,
} from "./governance-service.js";
import {
  mapRowsToDraftItems,
  parseCsvBatchRows,
  type IdentifierResolver,
  type RawBatchRowInput,
} from "./batch-ingestion.js";

export interface MerkleProofEntry {
  position: "left" | "right";
  hash: string;
}

export interface BatchMerkleSummary {
  merkleRoot: string;
  leafHashes: string[];
  proofsBySubjectUuid: Record<string, MerkleProofEntry[]>;
}

export function buildBatchMerkleTree(leafHashes: string[]): BatchMerkleSummary {
  if (leafHashes.length === 0) {
    throw new DomainError(
      "INVALID_BATCH",
      "Cannot build Merkle tree from an empty leaf list",
    );
  }

  const normalizedLeaves = leafHashes.map((h) => h.toLowerCase());
  const proofsByIndex: MerkleProofEntry[][] = normalizedLeaves.map(() => []);
  let currentLevel = normalizedLeaves.map((hash, index) => ({
    hash,
    indices: [index],
  }));

  while (currentLevel.length > 1) {
    const nextLevel: Array<{ hash: string; indices: number[] }> = [];

    for (let i = 0; i < currentLevel.length; i += 2) {
      const left = currentLevel[i];
      const right = currentLevel[i + 1] ?? left;

      for (const idx of left.indices) {
        proofsByIndex[idx].push({ position: "right", hash: right.hash });
      }
      if (currentLevel[i + 1]) {
        for (const idx of right.indices) {
          proofsByIndex[idx].push({ position: "left", hash: left.hash });
        }
      }

      const parentHash = createHash("sha256")
        .update(`node:${left.hash}:${right.hash}`, "utf8")
        .digest("hex");

      nextLevel.push({
        hash: parentHash,
        indices: [
          ...left.indices,
          ...(currentLevel[i + 1] ? right.indices : []),
        ],
      });
    }

    currentLevel = nextLevel;
  }

  return {
    merkleRoot: currentLevel[0].hash,
    leafHashes: normalizedLeaves,
    proofsBySubjectUuid: {},
  };
}

export interface ChainAnchorAdapter {
  anchorBatchRoot(params: {
    batchId: string;
    institutionId: string;
    merkleRoot: string;
    signatureHex: string;
    idCommitments: string[];
  }): Promise<{
    cardanoTxHash: string;
    midnightTxHash?: string;
  }>;
}

export interface PayloadSigner {
  signDigestHex(digestHex: string): string | Promise<string>;
}

export function createEd25519PemSigner(privateKeyPem: string): PayloadSigner {
  const keyObj = createPrivateKey(privateKeyPem);
  return {
    signDigestHex(digestHex: string): string {
      const sig = sign(null, Buffer.from(digestHex, "hex"), keyObj);
      return sig.toString("hex");
    },
  };
}

export class BatchIssuanceOrchestrator {
  constructor(
    private readonly governance: IssuanceGovernanceService,
    private readonly resolver: IdentifierResolver,
    private readonly signer: PayloadSigner,
    private readonly anchorAdapter: ChainAnchorAdapter,
  ) {}

  draftBatchFromCsv(
    actor: Actor,
    institutionId: string,
    csvText: string,
  ): IssuanceBatch {
    const rows = parseCsvBatchRows(csvText);
    const items = mapRowsToDraftItems(rows, this.resolver);
    return this.governance.createDraftBatch(actor, { institutionId, items });
  }

  draftBatchFromRows(
    actor: Actor,
    institutionId: string,
    rows: RawBatchRowInput[],
  ): IssuanceBatch {
    const items = mapRowsToDraftItems(rows, this.resolver);
    return this.governance.createDraftBatch(actor, { institutionId, items });
  }

  approveBatch(actor: Actor, batchId: string): IssuanceBatch {
    return this.governance.approveBatch(actor, batchId);
  }

  async signAndAnchorBatch(
    actor: Actor,
    batchId: string,
    batchItems: Array<{
      subjectUuid: string;
      idCommitment: string;
      payloadHash: string;
    }>,
  ): Promise<{
    batch: IssuanceBatch;
    certificates: Certificate[];
    merkleRoot: string;
    proofsBySubjectUuid: Record<string, MerkleProofEntry[]>;
    signatureHex: string;
  }> {
    if (batchItems.length === 0) {
      throw new DomainError("INVALID_BATCH", "Batch has no items to anchor");
    }

    const merkle = buildBatchMerkleTree(batchItems.map((i) => i.payloadHash));
    const proofsBySubjectUuid: Record<string, MerkleProofEntry[]> = {};

    let level = batchItems.map((item, index) => ({
      hash: item.payloadHash.toLowerCase(),
      indices: [index],
    }));
    const proofSteps: MerkleProofEntry[][] = batchItems.map(() => []);

    while (level.length > 1) {
      const next: typeof level = [];
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i];
        const right = level[i + 1] ?? left;
        for (const idx of left.indices)
          proofSteps[idx].push({ position: "right", hash: right.hash });
        if (level[i + 1]) {
          for (const idx of right.indices)
            proofSteps[idx].push({ position: "left", hash: left.hash });
        }
        next.push({
          hash: createHash("sha256")
            .update(`node:${left.hash}:${right.hash}`, "utf8")
            .digest("hex"),
          indices: [...left.indices, ...(level[i + 1] ? right.indices : [])],
        });
      }
      level = next;
    }

    batchItems.forEach((item, index) => {
      proofsBySubjectUuid[item.subjectUuid] = proofSteps[index];
    });

    const manifestDigest = createHash("sha256")
      .update(`${batchId}:${merkle.merkleRoot}`, "utf8")
      .digest("hex");
    const signatureHex = await this.signer.signDigestHex(manifestDigest);

    const anchorReceipt = await this.anchorAdapter.anchorBatchRoot({
      batchId,
      institutionId: actor.institutionId,
      merkleRoot: merkle.merkleRoot,
      signatureHex,
      idCommitments: batchItems.map((i) => i.idCommitment),
    });

    const anchoredResult = this.governance.anchorBatch(actor, batchId, {
      merkleRoot: merkle.merkleRoot,
      cardanoTxHash: anchorReceipt.cardanoTxHash,
      midnightTxHash: anchorReceipt.midnightTxHash,
    });

    return {
      ...anchoredResult,
      merkleRoot: merkle.merkleRoot,
      proofsBySubjectUuid,
      signatureHex,
    };
  }
}
