import { createHash } from "node:crypto";

export type MerklePosition = "left" | "right";

export interface MerkleProofStep {
  position: MerklePosition;
  hash: string;
}

export interface MerkleProof {
  algorithm: "SHA256";
  version: 1;
  leaf_index: number;
  leaf_hash: string;
  merkle_root: string;
  proof: MerkleProofStep[];
}

export interface MerkleTree {
  root: string;
  leaves: string[];
  levels: string[][];
}

const HEX_64_REGEX = /^[0-9a-f]{64}$/;

function sha256Hex(...chunks: Buffer[]): string {
  const hash = createHash("sha256");
  for (const chunk of chunks) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function parseHexDigest(hex: string, label: string): Buffer {
  const normalized = hex.toLowerCase();
  if (!HEX_64_REGEX.test(normalized)) {
    throw new Error(`Invalid 64-char hex digest for ${label}`);
  }
  return Buffer.from(normalized, "hex");
}

export function hashLeaf(payloadHashHex: string): string {
  const payloadBytes = parseHexDigest(payloadHashHex, "payload_hash");
  return sha256Hex(Buffer.from([0x00]), payloadBytes);
}

export function hashNode(leftHex: string, rightHex: string): string {
  const leftBytes = parseHexDigest(leftHex, "left node");
  const rightBytes = parseHexDigest(rightHex, "right node");
  return sha256Hex(Buffer.from([0x01]), leftBytes, rightBytes);
}

export function buildMerkleTree(payloadHashes: string[]): MerkleTree {
  if (payloadHashes.length === 0) {
    throw new Error("Merkle tree requires at least one leaf");
  }

  const leaves = payloadHashes.map((h) => hashLeaf(h));
  const levels: string[][] = [leaves];
  let currentLevel = leaves;

  while (currentLevel.length > 1) {
    const working =
      currentLevel.length % 2 === 1
        ? [...currentLevel, currentLevel[currentLevel.length - 1]]
        : currentLevel;

    const nextLevel: string[] = [];
    for (let i = 0; i < working.length; i += 2) {
      nextLevel.push(hashNode(working[i], working[i + 1]));
    }
    levels.push(nextLevel);
    currentLevel = nextLevel;
  }

  return {
    root: currentLevel[0],
    leaves,
    levels,
  };
}

export function generateMerkleProof(
  tree: MerkleTree,
  leafIndex: number,
): MerkleProof {
  if (
    !Number.isInteger(leafIndex) ||
    leafIndex < 0 ||
    leafIndex >= tree.leaves.length
  ) {
    throw new Error("Leaf index out of range");
  }

  const proof: MerkleProofStep[] = [];
  let idx = leafIndex;

  for (let levelIdx = 0; levelIdx < tree.levels.length - 1; levelIdx++) {
    const level = tree.levels[levelIdx];
    const working =
      level.length % 2 === 1 ? [...level, level[level.length - 1]] : level;
    const isRightNode = idx % 2 === 1;
    const siblingIdx = isRightNode ? idx - 1 : idx + 1;

    proof.push({
      position: isRightNode ? "left" : "right",
      hash: working[siblingIdx],
    });

    idx = Math.floor(idx / 2);
  }

  return {
    algorithm: "SHA256",
    version: 1,
    leaf_index: leafIndex,
    leaf_hash: tree.leaves[leafIndex],
    merkle_root: tree.root,
    proof,
  };
}

export function verifyMerkleProof(
  payloadHashHex: string,
  merkleProof: MerkleProof,
  expectedRootHex: string,
): boolean {
  try {
    parseHexDigest(expectedRootHex, "expectedRoot");
    let currentHash = hashLeaf(payloadHashHex);

    for (const step of merkleProof.proof) {
      if (step.position === "left") {
        currentHash = hashNode(step.hash, currentHash);
      } else if (step.position === "right") {
        currentHash = hashNode(currentHash, step.hash);
      } else {
        return false;
      }
    }

    return (
      currentHash === expectedRootHex.toLowerCase() &&
      merkleProof.merkle_root.toLowerCase() === expectedRootHex.toLowerCase()
    );
  } catch {
    return false;
  }
}
