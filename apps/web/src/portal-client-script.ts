export function renderSannasaPortalScript(): string {
  return `  <script>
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

    function resolveRoleView(role) {
      if (role === "CLERK" || role === "ADMIN") return "CLERK";
      if (role === "REGISTRAR") return "REGISTRAR";
      if (role === "HOLDER") return "HOLDER";
      return "CLERK";
    }

    function syncNavbarButtons() {
      const signedIn = Boolean(authenticatedActor);
      document.getElementById("btnOpenLogin").style.display = signedIn ? "none" : "inline-block";
      document.getElementById("btnLogout").style.display = signedIn ? "inline-block" : "none";
    }

    function redirectToAuthenticatedPortal() {
      if (!authenticatedActor) return false;
      document.getElementById("homeView").style.display = "none";
      document.getElementById("authGate").style.display = "none";
      document.getElementById("workspaceControls").style.display = "block";
      syncNavbarButtons();
      switchRole(resolveRoleView(authenticatedActor.role));
      return true;
    }

    function showHomeView() {
      if (redirectToAuthenticatedPortal()) return;
      document.getElementById("homeView").style.display = "block";
      document.getElementById("authGate").style.display = "none";
      document.getElementById("workspaceControls").style.display = "none";
      syncNavbarButtons();
    }

    function openLoginModalOrCard() {
      if (redirectToAuthenticatedPortal()) return;
      document.getElementById("homeView").style.display = "none";
      document.getElementById("workspaceControls").style.display = "none";
      document.getElementById("authGate").style.display = "block";
      syncNavbarButtons();
      const emailInput = document.getElementById("loginEmail");
      if (emailInput) emailInput.focus();
    }

    function applyAuthenticatedSession(actor) {
      authenticatedActor = actor;
      document.getElementById("authGate").style.display = "none";

      if (!actor) {
        roleView = null;
        document.getElementById("workspaceControls").style.display = "none";
        document.getElementById("homeView").style.display = "block";
        syncNavbarButtons();
        return;
      }

      redirectToAuthenticatedPortal();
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
      if (!window.confirm("Are you sure you want to log out?")) {
        return;
      }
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
      roleView = resolveRoleView(nextRole);
      document.getElementById("issuerSection").style.display = roleView === "HOLDER" ? "none" : "block";
      document.getElementById("holderSection").style.display = roleView === "HOLDER" ? "block" : "none";
      document.getElementById("clerkForm").style.display = roleView === "CLERK" ? "block" : "none";
      document.getElementById("registrarRevokeForm").style.display = roleView === "REGISTRAR" ? "block" : "none";
      render();
    }

    async function handleDraftBatch(e) {
      e.preventDefault();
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
          <div class="record-box">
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
        <div class="record-box">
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
  </script>`;
}
