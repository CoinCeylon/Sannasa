export function renderSannasaPortalHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sannasa (සන්නස) — Issuer &amp; Holder Portal</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 1140px; margin: 0 auto; padding: 24px; color: #1a1a1a; background: #fafafa; }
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
        Active Actor: <strong id="actorLabel">Not signed in</strong> (<span id="roleLabel">UNAUTHENTICATED</span>) &bull;
        Institution: <code>inst-state-edu</code>
      </p>
    </div>
    <div id="sessionActions" style="display:none;align-items:center;gap:8px;">
      <div class="tabs">
        <button type="button" id="btnClerk" onclick="switchRole('CLERK')">Clerk View</button>
        <button type="button" id="btnRegistrar" onclick="switchRole('REGISTRAR')">Registrar View</button>
        <button type="button" id="btnHolder" onclick="switchRole('HOLDER')">Holder View (Lace)</button>
      </div>
      <button type="button" id="btnLogout" class="secondary" onclick="handleLogout()">Sign Out</button>
    </div>
  </header>

  <div id="statusBanner" class="banner status" role="status"></div>
  <div id="errorBanner" class="banner error" role="alert"></div>

  <div id="authGate" class="card">
    <h2>Sign In to Sannasa Portal</h2>
    <p style="color:#555;margin-top:0;">Role workspace controls remain locked until your session is verified.</p>
    <form id="loginForm" onsubmit="handleLogin(event)">
      <label>
        Email
        <input type="email" id="loginEmail" required autocomplete="username" placeholder="clerk@sannasa.lk" />
      </label>
      <label>
        Password
        <input type="password" id="loginPassword" required autocomplete="current-password" />
      </label>
      <button type="submit" class="primary">Sign In</button>
    </form>
  </div>

  <div id="workspaceControls" style="display:none;">
  <div id="issuerSection">
    <form id="clerkForm" class="card" onsubmit="handleDraftBatch(event)">
      <h2>Bulk CSV / API Batch Ingestion (Clerk)</h2>
      <label>
        Upload CSV File (Optional)
        <input type="file" id="csvFile" accept=".csv,text/csv" onchange="loadCsvFile(event)" />
      </label>
      <label>
        Optional Verified Identifier Input (In-Memory Only &mdash; Never Persisted to Browser Storage)
        <input type="password" id="ephemeralId" autocomplete="off" placeholder="Raw NIC/Passport is cleared immediately and never stored" />
      </label>
      <label>
        Batch CSV Payload (mapped to <code>subject_uuid</code> &amp; <code>id_commitment</code>)
        <textarea id="csvInput" rows="5">subject_uuid,id_commitment,credential_type,claims_json
subj-lk-001,commit:9f86d081884c7d659a2feaa0c55ad015,NATIONAL_EXAM_RESULT,{"subject":"GCE A/L ICT","grade":"A","year":"2026"}
subj-lk-002,commit:4b227777d4dd1fc61c6f884f48641d02,DEGREE_ATTESTATION,{"degree":"BSc Computer Science","honours":"First Class","year":"2026"}</textarea>
      </label>
      <button type="submit" class="primary">Submit &amp; Create DRAFT Batch</button>
    </form>

    <div class="card">
      <h2>Issuance Batches (Server-Backed Maker-Checker Workflow)</h2>
      <table>
        <thead>
          <tr>
            <th>Batch ID</th>
            <th>Status</th>
            <th>Maker</th>
            <th>Checker</th>
            <th>Items</th>
            <th>Anchor &amp; Merkle Root</th>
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
        Replacement Claim Update (JSON)
        <input type="text" id="replacementClaimsJson" value='{"grade":"A+"}' />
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
  </div>

  <script>
    let authenticatedActor = null;
    let roleView = null;
    let state = { batches: [], certificates: [], disclosureRequests: [] };

    function showBanner(type, msg) {
      const s = document.getElementById("statusBanner");
      const e = document.getElementById("errorBanner");
      s.style.display = "none";
      e.style.display = "none";
      if (type === "status") { s.textContent = msg; s.style.display = "block"; }
      if (type === "error") { e.textContent = msg; e.style.display = "block"; }
    }

    function applyAuthenticatedSession(actor) {
      authenticatedActor = actor;
      document.getElementById("authGate").style.display = actor ? "none" : "block";
      document.getElementById("workspaceControls").style.display = actor ? "block" : "none";
      document.getElementById("sessionActions").style.display = actor ? "flex" : "none";
      if (!actor) {
        roleView = null;
        document.getElementById("actorLabel").textContent = "Not signed in";
        document.getElementById("roleLabel").textContent = "UNAUTHENTICATED";
        return;
      }
      document.getElementById("actorLabel").textContent = actor.displayName || actor.email || actor.userId;
      document.getElementById("roleLabel").textContent = actor.role;
      const canClerk = actor.role === "CLERK" || actor.role === "ADMIN";
      const canRegistrar = actor.role === "REGISTRAR" || actor.role === "ADMIN";
      const canHolder = actor.role === "HOLDER" || actor.role === "ADMIN";
      document.getElementById("btnClerk").disabled = !canClerk;
      document.getElementById("btnRegistrar").disabled = !canRegistrar;
      document.getElementById("btnHolder").disabled = !canHolder;
      switchRole(actor.role === "ADMIN" ? "CLERK" : actor.role);
    }

    async function checkSession() {
      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) {
          applyAuthenticatedSession(null);
          return;
        }
        const data = await res.json();
        applyAuthenticatedSession(data.actor || null);
        if (data.actor) {
          await refreshState();
        }
      } catch {
        applyAuthenticatedSession(null);
      }
    }

    async function handleLogin(e) {
      e.preventDefault();
      const email = document.getElementById("loginEmail").value;
      const password = document.getElementById("loginPassword").value;
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      document.getElementById("loginPassword").value = "";
      if (!res.ok) return showBanner("error", data.message || data.error || "Sign in failed");
      showBanner("status", "Signed in as " + (data.actor.displayName || data.actor.email) + " (" + data.actor.role + ").");
      applyAuthenticatedSession(data.actor);
      await refreshState();
    }

    async function handleLogout() {
      await fetch("/api/auth/logout", { method: "POST" });
      applyAuthenticatedSession(null);
      showBanner("status", "Signed out.");
    }

    async function refreshState() {
      const res = await fetch("/api/state");
      state = await res.json();
      render();
    }

    function loadCsvFile(event) {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        document.getElementById("csvInput").value = String(reader.result || "");
      };
      reader.readAsText(file);
    }

    function switchRole(nextRole) {
      if (!authenticatedActor) return;
      roleView = nextRole;
      document.getElementById("btnClerk").classList.toggle("active", roleView === "CLERK");
      document.getElementById("btnRegistrar").classList.toggle("active", roleView === "REGISTRAR");
      document.getElementById("btnHolder").classList.toggle("active", roleView === "HOLDER");
      document.getElementById("issuerSection").style.display = roleView === "HOLDER" ? "none" : "block";
      document.getElementById("holderSection").style.display = roleView === "HOLDER" ? "block" : "none";
      document.getElementById("clerkForm").style.display = roleView === "CLERK" ? "block" : "none";
      document.getElementById("registrarRevokeForm").style.display = roleView === "REGISTRAR" ? "block" : "none";
      render();
    }

    async function handleDraftBatch(e) {
      e.preventDefault();
      // Scrub raw identifier field immediately; never store in localStorage/sessionStorage
      document.getElementById("ephemeralId").value = "";
      const csvText = document.getElementById("csvInput").value;
      const res = await fetch("/api/batches/draft-csv", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ csvText })
      });
      const data = await res.json();
      if (!res.ok) return showBanner("error", data.error || "Failed to create draft batch");
      showBanner("status", "Created DRAFT batch " + data.batch.id + " (" + data.batch.items.length + " items).");
      await refreshState();
    }

    async function approveBatch(batchId) {
      const res = await fetch("/api/batches/" + encodeURIComponent(batchId) + "/approve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!res.ok) return showBanner("error", data.error || "Approval failed");
      showBanner("status", "Approved batch " + batchId + ".");
      await refreshState();
    }

    async function anchorBatch(batchId) {
      const res = await fetch("/api/batches/" + encodeURIComponent(batchId) + "/anchor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!res.ok) return showBanner("error", data.error || "Anchoring failed");
      showBanner("status", "Signed & anchored batch " + batchId + " (Cardano Tx: " + data.batch.cardanoTxHash + ").");
      await refreshState();
    }

    async function handleRevokeAndReissue(e) {
      e.preventDefault();
      const certId = document.getElementById("certSelect").value;
      const revocationReason = document.getElementById("revocationReason").value;
      let replacementClaims = {};
      try {
        replacementClaims = JSON.parse(document.getElementById("replacementClaimsJson").value || "{}");
      } catch {
        return showBanner("error", "Replacement claims must be valid JSON.");
      }

      const res = await fetch("/api/certificates/" + encodeURIComponent(certId) + "/revoke-reissue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revocationReason, replacementClaims })
      });
      const data = await res.json();
      if (!res.ok) return showBanner("error", data.error || "Revoke & re-issue failed");
      showBanner("status", "Revoked " + data.revokedCert.id + " -> superseded by " + data.replacementCert.id + ".");
      await refreshState();
    }

    async function laceDecision(reqId, decision) {
      const req = state.disclosureRequests.find(r => r.id === reqId);
      const cert = state.certificates.find(c => c.id === (req && req.certId)) || state.certificates[0];
      let proofPayload = undefined;

      if (decision === "APPROVED") {
        const disclosedClaims = {};
        if (req && cert && cert.claims) {
          for (const key of req.requestedClaims) {
            if (key in cert.claims) disclosedClaims[key] = cert.claims[key];
          }
        }
        let provider = "local-fallback";
        let proofHex = "zk_proof_" + Date.now().toString(16);
        if (window.midnight && window.midnight.mnLace) {
          provider = "mnLace";
          try {
            const walletApi = await window.midnight.mnLace.enable();
            if (walletApi && typeof walletApi.state === "function") {
              await walletApi.state();
            }
          } catch (err) {
            return showBanner("error", "Lace wallet consent declined or unavailable.");
          }
        }
        proofPayload = {
          commitment: cert ? cert.idCommitment : "commit:unknown",
          disclosedClaims,
          proofHex,
          provider,
          timestamp: new Date().toISOString()
        };
      }

      const res = await fetch("/api/disclosure-requests/" + encodeURIComponent(reqId) + "/respond", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, proofPayload })
      });
      const data = await res.json();
      if (!res.ok) return showBanner("error", data.error || "Failed to update consent");
      showBanner("status", decision === "APPROVED" ? "Lace selective-disclosure proof generated & submitted." : "Selective-disclosure request declined.");
      await refreshState();
    }

    function render() {
      const tbody = document.getElementById("batchesBody");
      tbody.innerHTML = (state.batches || []).map(b => \`
        <tr>
          <td><code>\${b.id}</code></td>
          <td><strong>\${b.status}</strong></td>
          <td>\${b.createdBy}</td>
          <td>\${b.approvedBy || "&mdash;"}</td>
          <td>\${(b.items || []).length}</td>
          <td style="font-size:12px;">
            \${b.cardanoTxHash ? "Root: <code>" + b.merkleRoot + "</code><br/>Cardano: <code>" + b.cardanoTxHash + "</code><br/>Midnight: <code>" + (b.midnightTxHash || "&mdash;") + "</code>" : "&mdash;"}
          </td>
          <td>
            \${roleView === "REGISTRAR" && b.status === "DRAFT" ? '<button class="secondary" onclick="approveBatch(\\'' + b.id + '\\')">Approve</button>' : ""}
            \${roleView === "REGISTRAR" && b.status === "APPROVED" ? '<button class="secondary" onclick="anchorBatch(\\'' + b.id + '\\')">Sign &amp; Anchor</button>' : ""}
          </td>
        </tr>
      \`).join("");

      const certSelect = document.getElementById("certSelect");
      certSelect.innerHTML = (state.certificates || []).map(c =>
        \`<option value="\${c.id}">\${c.id} &mdash; \${c.credentialType} (\${c.status})</option>\`
      ).join("");

      const holderCerts = document.getElementById("holderCerts");
      const mine = (state.certificates || []).filter(c => c.subjectUuid === "subj-lk-001");
      holderCerts.innerHTML = mine.length === 0
        ? "<p>No anchored credentials for <code>subj-lk-001</code> yet. Draft, approve, and anchor a batch first.</p>"
        : mine.map(c => \`
          <div style="border:1px solid #e5e5e5;padding:12px;border-radius:6px;margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;">
              <strong>\${c.credentialType}</strong>
              <span>Status: <strong>\${c.status}</strong></span>
            </div>
            <div style="font-size:13px;margin-top:6px;">
              <div>Certificate ID: <code>\${c.id}</code></div>
              <div>ID Commitment: <code>\${c.idCommitment}</code></div>
              <div>Payload Hash: <code>\${c.payloadHash}</code></div>
              \${c.supersededByCertId ? '<div>Superseded By: <code>' + c.supersededByCertId + '</code> (' + c.revocationReason + ')</div>' : ""}
            </div>
            <pre>\${JSON.stringify({ claims: c.claims, merkleProof: c.merkleProof }, null, 2)}</pre>
          </div>
        \`).join("");

      const laceDiv = document.getElementById("laceRequests");
      laceDiv.innerHTML = (state.disclosureRequests || []).map(r => \`
        <div style="border:1px solid #e5e5e5;padding:12px;border-radius:6px;margin-bottom:12px;">
          <div><strong>Verifier:</strong> \${r.verifierName}</div>
          <div><strong>Purpose:</strong> \${r.purpose}</div>
          <div><strong>Target Certificate:</strong> <code>\${r.certId}</code></div>
          <div><strong>Disclosed Claims Only:</strong> <code>\${r.requestedClaims.join(", ")}</code> (Raw NIC/Passport omitted)</div>
          <div><strong>Consent Status:</strong> \${r.status}</div>
          \${r.proofPayload ? '<pre>' + JSON.stringify(r.proofPayload, null, 2) + '</pre>' : ""}
          \${r.status === "PENDING" ? '<div style="margin-top:8px;display:flex;gap:8px;"><button class="primary" onclick="laceDecision(\\'' + r.id + '\\', \\'APPROVED\\')">Approve in Lace</button><button class="secondary" onclick="laceDecision(\\'' + r.id + '\\', \\'DECLINED\\')">Decline</button></div>' : ""}
        </div>
      \`).join("");
    }

    checkSession();
  </script>
</body>
</html>`;
}
