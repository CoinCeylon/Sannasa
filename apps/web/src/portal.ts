export function renderSannasaPortalHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sannasa (සන්නස) — Issuer &amp; Holder Portal</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 1120px; margin: 0 auto; padding: 24px; color: #1a1a1a; background: #fafafa; }
    header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; margin-bottom: 20px; }
    .tabs button { padding: 8px 14px; border: 1px solid #ccc; background: #fff; border-radius: 6px; cursor: pointer; font-weight: 600; }
    .tabs button.active { background: #1e293b; color: #fff; border-color: #1e293b; }
    .card { background: #fff; border: 1px solid #ddd; border-radius: 8px; padding: 16px; margin-bottom: 20px; }
    .banner { padding: 12px; border-radius: 6px; margin-bottom: 16px; display: none; }
    .banner.status { background: #eefaf0; border: 1px solid #74c687; }
    .banner.error { background: #fff0f0; border: 1px solid #e06c75; }
    label { display: block; font-weight: 600; margin-bottom: 12px; }
    input, textarea, select { display: block; width: 100%; box-sizing: border-box; padding: 8px; margin-top: 4px; border: 1px solid #ccc; border-radius: 4px; }
    textarea { font-family: monospace; }
    button.primary { background: #0f172a; color: #fff; border: none; padding: 9px 14px; border-radius: 6px; cursor: pointer; font-weight: 600; }
    button.secondary { background: #f1f5f9; color: #0f172a; border: 1px solid #cbd5e1; padding: 6px 10px; border-radius: 4px; cursor: pointer; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #eee; vertical-align: top; }
    code { background: #f1f5f9; padding: 2px 5px; border-radius: 4px; font-size: 12px; }
    pre { background: #f8fafc; padding: 10px; border-radius: 6px; overflow-x: auto; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1 style="margin:0;">Sannasa (සන්නස) Portal</h1>
      <p style="margin:4px 0 0;color:#555;">
        Active Actor: <strong id="actorLabel">clerk-colombo-01</strong> (<span id="roleLabel">CLERK</span>) &bull;
        Institution: <code>inst-state-edu</code>
      </p>
    </div>
    <div class="tabs">
      <button type="button" id="btnClerk" class="active" onclick="switchRole('CLERK')">Clerk View</button>
      <button type="button" id="btnRegistrar" onclick="switchRole('REGISTRAR')">Registrar View</button>
      <button type="button" id="btnHolder" onclick="switchRole('HOLDER')">Holder View (Lace)</button>
    </div>
  </header>

  <div id="statusBanner" class="banner status" role="status"></div>
  <div id="errorBanner" class="banner error" role="alert"></div>

  <div id="issuerSection">
    <form id="clerkForm" class="card" onsubmit="handleDraftBatch(event)">
      <h2>Bulk CSV / Batch Draft (Clerk)</h2>
      <label>
        Batch Code
        <input type="text" id="batchCode" value="BATCH-2026-Q4-01" />
      </label>
      <label>
        Optional Verified Identifier Lookup (In-Memory Only &mdash; Never Stored in Browser)
        <input type="password" id="ephemeralId" autocomplete="off" placeholder="NIC/Passport transient lookup (cleared on submit)" />
      </label>
      <label>
        Batch CSV Payload (mapped to <code>subject_uuid</code> &amp; <code>id_commitment</code>)
        <textarea id="csvInput" rows="5">subject_uuid,id_commitment,credential_type,claims_json
subj-lk-001,commit:9f86d081884c7d659a2feaa0c55ad015,NATIONAL_EXAM_RESULT,{"subject":"GCE A/L ICT","grade":"A","year":"2026"}
subj-lk-002,commit:4b227777d4dd1fc61c6f884f48641d02,DEGREE_ATTESTATION,{"degree":"BSc Computer Science","honours":"First Class","year":"2026"}</textarea>
      </label>
      <button type="submit" class="primary">Create DRAFT Batch</button>
    </form>

    <div class="card">
      <h2>Issuance Batches (Maker-Checker Workflow)</h2>
      <table>
        <thead>
          <tr>
            <th>Batch Code</th>
            <th>Status</th>
            <th>Maker</th>
            <th>Checker</th>
            <th>Items</th>
            <th>Anchor</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody id="batchesBody"></tbody>
      </table>
    </div>

    <form id="registrarRevokeForm" class="card" style="display:none;" onsubmit="handleRevokeAndReissue(event)">
      <h2>Revoke &amp; Re-issue Credential (Immutable History)</h2>
      <label>
        Target Certificate ID
        <select id="certSelect"></select>
      </label>
      <label>
        Revocation Reason
        <input type="text" id="revocationReason" value="Clerical grade update" />
      </label>
      <label>
        Replacement Grade / Claim Value
        <input type="text" id="replacementGrade" value="A+" />
      </label>
      <button type="submit" class="primary">Revoke &amp; Re-issue Replacement</button>
    </form>
  </div>

  <div id="holderSection" style="display:none;">
    <div class="card">
      <h2>Holder Credential Vault (Subject: <code>subj-lk-001</code>)</h2>
      <div id="holderCerts"></div>
    </div>
    <div class="card">
      <h2>Lace Selective-Disclosure Consent Prompts</h2>
      <div id="laceRequests"></div>
    </div>
  </div>

  <script>
    let roleView = "CLERK";
    let actorId = "clerk-colombo-01";

    const state = {
      batches: [
        {
          id: "batch-1001",
          batchCode: "BATCH-2026-EXAMS-01",
          createdBy: "clerk-colombo-01",
          approvedBy: null,
          status: "DRAFT",
          itemCount: 2,
          merkleRoot: null,
          cardanoTxHash: null
        }
      ],
      credentials: [
        {
          certId: "cert-8801",
          subjectUuid: "subj-lk-001",
          idCommitment: "commit:9f86d081884c7d659a2feaa0c55ad015",
          credentialType: "NATIONAL_EXAM_RESULT",
          payloadHash: "sha256:7d865e959b2466918c9863afca942d0fb89d7c9ac0c99bafc3749504ded97730",
          status: "ACTIVE",
          revocationReason: null,
          supersededByCertId: null,
          claims: { subject: "GCE A/L ICT", grade: "A", year: "2026" }
        }
      ],
      disclosureRequests: [
        {
          id: "req-lace-01",
          verifierName: "University Grants & Admissions Portal",
          purpose: "Verify GCE A/L ICT grade claim via Midnight ZK proof",
          certId: "cert-8801",
          requestedClaims: ["subject", "grade"],
          status: "PENDING"
        }
      ]
    };

    function showBanner(type, msg) {
      const s = document.getElementById("statusBanner");
      const e = document.getElementById("errorBanner");
      s.style.display = "none";
      e.style.display = "none";
      if (type === "status") { s.textContent = msg; s.style.display = "block"; }
      if (type === "error") { e.textContent = msg; e.style.display = "block"; }
    }

    function switchRole(nextRole) {
      roleView = nextRole;
      actorId = nextRole === "CLERK" ? "clerk-colombo-01" : nextRole === "REGISTRAR" ? "registrar-colombo-01" : "holder-subj-lk-001";
      document.getElementById("actorLabel").textContent = actorId;
      document.getElementById("roleLabel").textContent = roleView;
      document.getElementById("btnClerk").classList.toggle("active", roleView === "CLERK");
      document.getElementById("btnRegistrar").classList.toggle("active", roleView === "REGISTRAR");
      document.getElementById("btnHolder").classList.toggle("active", roleView === "HOLDER");
      document.getElementById("issuerSection").style.display = roleView === "HOLDER" ? "none" : "block";
      document.getElementById("holderSection").style.display = roleView === "HOLDER" ? "block" : "none";
      document.getElementById("clerkForm").style.display = roleView === "CLERK" ? "block" : "none";
      document.getElementById("registrarRevokeForm").style.display = roleView === "REGISTRAR" ? "block" : "none";
      showBanner(null, "");
      render();
    }

    function handleDraftBatch(e) {
      e.preventDefault();
      const lines = document.getElementById("csvInput").value.split("\\n").map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        return showBanner("error", "Provide a CSV header and at least one credential row.");
      }
      // Clear ephemeral raw NIC/Passport input immediately; never write to localStorage/sessionStorage
      document.getElementById("ephemeralId").value = "";
      const code = document.getElementById("batchCode").value.trim() || "BATCH-DRAFT";
      state.batches.unshift({
        id: "batch-" + Date.now(),
        batchCode: code,
        createdBy: actorId,
        approvedBy: null,
        status: "DRAFT",
        itemCount: lines.length - 1,
        merkleRoot: null,
        cardanoTxHash: null
      });
      showBanner("status", "Drafted " + code + " (" + (lines.length - 1) + " items) as " + actorId + ".");
      render();
    }

    function approveBatch(batchId) {
      const b = state.batches.find(x => x.id === batchId);
      if (!b) return;
      if (b.createdBy === actorId) {
        return showBanner("error", "Maker-Checker violation: Approver cannot be the same actor who drafted the batch.");
      }
      b.status = "APPROVED";
      b.approvedBy = actorId;
      showBanner("status", "Approved batch " + b.batchCode + ".");
      render();
    }

    function anchorBatch(batchId) {
      const b = state.batches.find(x => x.id === batchId);
      if (!b || b.status !== "APPROVED") return;
      b.status = "ANCHORED";
      b.merkleRoot = "merkle_" + batchId.slice(-6) + "_" + b.itemCount;
      b.cardanoTxHash = "cardano_tx_" + Date.now().toString(16);
      state.credentials.unshift({
        certId: "cert-" + Math.floor(1000 + Math.random() * 9000),
        subjectUuid: "subj-lk-001",
        idCommitment: "commit:9f86d081884c7d659a2feaa0c55ad015",
        credentialType: "DEGREE_ATTESTATION",
        payloadHash: "sha256:" + Date.now().toString(16).padStart(64, "0").slice(0, 64),
        status: "ACTIVE",
        revocationReason: null,
        supersededByCertId: null,
        claims: { degree: "BSc Computer Science", batch: b.batchCode }
      });
      showBanner("status", "Anchored " + b.batchCode + " on Cardano (" + b.cardanoTxHash + ").");
      render();
    }

    function handleRevokeAndReissue(e) {
      e.preventDefault();
      const targetId = document.getElementById("certSelect").value;
      const reason = document.getElementById("revocationReason").value.trim();
      const grade = document.getElementById("replacementGrade").value.trim() || "A+";
      if (!reason) return showBanner("error", "A revocation reason is required.");
      const existing = state.credentials.find(c => c.certId === targetId);
      if (!existing) return;
      const replacementId = "cert-" + Math.floor(1000 + Math.random() * 9000);
      existing.status = "REVOKED";
      existing.revocationReason = reason;
      existing.supersededByCertId = replacementId;
      state.credentials.unshift({
        ...existing,
        certId: replacementId,
        status: "ACTIVE",
        revocationReason: null,
        supersededByCertId: null,
        payloadHash: "sha256:" + replacementId.padEnd(64, "a"),
        claims: { ...existing.claims, grade, supersedes: existing.certId }
      });
      showBanner("status", "Revoked " + existing.certId + " (superseded by " + replacementId + ").");
      render();
    }

    function laceDecision(reqId, decision) {
      const req = state.disclosureRequests.find(r => r.id === reqId);
      if (!req) return;
      req.status = decision;
      showBanner("status", decision === "APPROVED" ? "Lace selective-disclosure proof authorized." : "Lace selective-disclosure request declined.");
      render();
    }

    function render() {
      const tbody = document.getElementById("batchesBody");
      tbody.innerHTML = state.batches.map(b => \`
        <tr>
          <td><strong>\${b.batchCode}</strong><br/><code>\${b.id}</code></td>
          <td>\${b.status}</td>
          <td>\${b.createdBy}</td>
          <td>\${b.approvedBy || "&mdash;"}</td>
          <td>\${b.itemCount}</td>
          <td>\${b.cardanoTxHash ? "Root: <code>" + b.merkleRoot + "</code><br/>Tx: <code>" + b.cardanoTxHash + "</code>" : "&mdash;"}</td>
          <td>
            \${roleView === "REGISTRAR" && b.status === "DRAFT" ? '<button class="secondary" onclick="approveBatch(\\'' + b.id + '\\')">Approve</button>' : ""}
            \${roleView === "REGISTRAR" && b.status === "APPROVED" ? '<button class="secondary" onclick="anchorBatch(\\'' + b.id + '\\')">Sign &amp; Anchor</button>' : ""}
          </td>
        </tr>
      \`).join("");

      const certSelect = document.getElementById("certSelect");
      certSelect.innerHTML = state.credentials.map(c =>
        \`<option value="\${c.certId}">\${c.certId} &mdash; \${c.credentialType} (\${c.status})</option>\`
      ).join("");

      const holderCerts = document.getElementById("holderCerts");
      holderCerts.innerHTML = state.credentials.filter(c => c.subjectUuid === "subj-lk-001").map(c => \`
        <div style="border:1px solid #e5e5e5;padding:12px;border-radius:6px;margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;">
            <strong>\${c.credentialType}</strong>
            <span>Status: <strong>\${c.status}</strong></span>
          </div>
          <div style="font-size:13px;margin-top:6px;">
            <div>Certificate ID: <code>\${c.certId}</code></div>
            <div>ID Commitment: <code>\${c.idCommitment}</code></div>
            <div>Payload Hash: <code>\${c.payloadHash}</code></div>
            \${c.supersededByCertId ? '<div>Superseded By: <code>' + c.supersededByCertId + '</code> (' + c.revocationReason + ')</div>' : ""}
          </div>
          <pre>\${JSON.stringify(c.claims, null, 2)}</pre>
        </div>
      \`).join("");

      const laceDiv = document.getElementById("laceRequests");
      laceDiv.innerHTML = state.disclosureRequests.map(r => \`
        <div style="border:1px solid #e5e5e5;padding:12px;border-radius:6px;margin-bottom:12px;">
          <div><strong>Verifier:</strong> \${r.verifierName}</div>
          <div><strong>Purpose:</strong> \${r.purpose}</div>
          <div><strong>Disclosed Claims Only:</strong> <code>\${r.requestedClaims.join(", ")}</code> (Raw NIC/Passport omitted)</div>
          <div><strong>Consent Status:</strong> \${r.status}</div>
          \${r.status === "PENDING" ? '<div style="margin-top:8px;display:flex;gap:8px;"><button class="primary" onclick="laceDecision(\\'' + r.id + '\\', \\'APPROVED\\')">Approve in Lace</button><button class="secondary" onclick="laceDecision(\\'' + r.id + '\\', \\'DECLINED\\')">Decline</button></div>' : ""}
        </div>
      \`).join("");
    }

    render();
  </script>
</body>
</html>`;
}
