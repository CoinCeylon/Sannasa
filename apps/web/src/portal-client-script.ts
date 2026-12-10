export function renderSannasaPortalScript(): string {
  return `  <script>
    let authenticatedActor = null;
    let roleView = null;
    let uiMode = "SIMPLE";
    let batchStatusFilter = "ALL";
    let state = { batches: [], certificates: [], disclosureRequests: [] };
    let shareLinksByCertId = {};

    const CREDENTIAL_PRESETS = {
      NATIONAL_EXAM_RESULT: [
        { key: "subject", value: "GCE A/L ICT" },
        { key: "grade", value: "A" },
        { key: "year", value: "2026" }
      ],
      DEGREE_ATTESTATION: [
        { key: "degree", value: "BSc Computer Science" },
        { key: "honours", value: "First Class" },
        { key: "year", value: "2026" }
      ],
      PROFESSIONAL_LICENSE: [
        { key: "license_title", value: "Chartered Engineer" },
        { key: "status", value: "ACTIVE" },
        { key: "valid_until", value: "2028-12-31" }
      ]
    };

    function escapeAttr(val) {
      return String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }

    function showBanner(type, msg) {
      const s = document.getElementById("statusBanner");
      const e = document.getElementById("errorBanner");
      s.style.display = "none";
      e.style.display = "none";
      if (type === "status") { s.textContent = msg; s.style.display = "block"; }
      if (type === "error") { e.textContent = msg; e.style.display = "block"; }
    }

    function resolveRoleView(role) {
      if (role === "ADMIN") return "ADMIN";
      if (role === "CLERK") return "CLERK";
      if (role === "REGISTRAR") return "REGISTRAR";
      if (role === "HOLDER") return "HOLDER";
      return "CLERK";
    }

    function setUiMode(mode) {
      uiMode = mode === "TECH" ? "TECH" : "SIMPLE";
      const isTech = uiMode === "TECH";
      document.body.classList.toggle("tech-mode", isTech);
      const simpleBtn = document.getElementById("btnSimpleMode");
      const techBtn = document.getElementById("btnTechMode");
      if (simpleBtn) simpleBtn.classList.toggle("active", !isTech);
      if (techBtn) techBtn.classList.toggle("active", isTech);
      if (!isTech && roleView === "CLERK") {
        switchClerkMode("SINGLE");
      }
    }

    function showPublicVerifier() {
      document.getElementById("homeView").style.display = "flex";
      document.getElementById("authGate").style.display = "none";
      document.getElementById("workspaceControls").style.display = "none";
      const portalCard = document.getElementById("portalOverviewCard");
      if (portalCard) portalCard.style.display = authenticatedActor ? "none" : "block";
      syncNavbarButtons();
    }

    function parseVerifyTarget(rawInput) {
      const trimmed = String(rawInput || "").trim();
      if (!trimmed) return { certId: "", shareToken: "" };
      try {
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/")) {
          const parsed = new URL(trimmed, window.location.origin);
          const qVerify = parsed.searchParams.get("verify");
          const qShare = parsed.searchParams.get("share") || "";
          if (qVerify) return { certId: qVerify.trim(), shareToken: qShare.trim() };
          const pathMatch = parsed.pathname.match(/^\\/c\\/([^/]+)$/);
          if (pathMatch) return { certId: decodeURIComponent(pathMatch[1]), shareToken: qShare.trim() };
        }
      } catch {
        // Treat as raw certificate ID or payload hash
      }
      return { certId: trimmed, shareToken: "" };
    }

    async function handlePublicVerify(e) {
      e.preventDefault();
      const input = document.getElementById("verifyCertInput");
      if (!input) return;
      await verifyCertificatePublic(input.value);
    }

    async function verifyCertificatePublic(rawInput) {
      const box = document.getElementById("verifyResultBox");
      const btn = document.getElementById("btnVerifyCert");
      if (!box) return;

      const { certId, shareToken } = parseVerifyTarget(rawInput);
      if (!certId) {
        box.style.display = "block";
        box.innerHTML = '<div class="record-box"><strong>Please enter a Certificate ID or Share Link.</strong></div>';
        return;
      }

      if (btn) {
        btn.disabled = true;
        btn.textContent = "Verifying...";
      }

      try {
        const qs = shareToken ? "?share=" + encodeURIComponent(shareToken) : "";
        const res = await fetch("/api/verify/" + encodeURIComponent(certId) + qs);
        const data = await res.json();
        box.style.display = "block";

        if (!res.ok || data.status === "NOT_FOUND") {
          box.innerHTML = \`
            <div class="record-box" style="border-left-color:var(--accent-maroon);">
              <span class="verify-stamp invalid">NOT FOUND</span>
              <p style="margin:10px 0 0;">No certificate matching <code>\${escapeAttr(certId)}</code> was found in the Sannasa registry.</p>
            </div>\`;
          return;
        }

        const isValid = data.status === "VALID";
        const stampClass = isValid ? "valid" : "revoked";
        const stampText = isValid ? "VALID ON MIDNIGHT + CARDANO" : (data.status === "REVOKED" ? "REVOKED" : "INVALID");

        const claims = data.disclosedClaims;
        const claimsHtml = claims && Object.keys(claims).length
          ? '<div style="margin-top:12px;"><strong>Verified Disclosed Claims:</strong><div class="claims-grid">' +
            Object.entries(claims).map(([k, v]) =>
              '<div class="claim-chip"><span class="claim-chip-key">' + escapeAttr(k) + '</span><span class="claim-chip-val">' + escapeAttr(v) + '</span></div>'
            ).join("") + "</div></div>"
          : '<p class="muted small" style="margin:10px 0 0;">Zero-Knowledge Privacy: Personal details &amp; private claims are hidden unless the Holder shares a disclosure link.</p>';

        box.innerHTML = \`
          <div class="record-box" style="border-left-color:\${isValid ? "var(--accent-teal)" : "var(--accent-maroon)"};">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
              <span class="verify-stamp \${stampClass}">\${stampText}</span>
              <span class="muted small">Verified at \${escapeAttr(new Date(data.verifiedAt).toLocaleString())}</span>
            </div>
            <div style="margin-top:12px;display:grid;gap:6px;">
              <div><strong>Credential Type:</strong> \${escapeAttr(data.credentialType)}</div>
              <div><strong>Issued By:</strong> \${escapeAttr(data.issuer ? data.issuer.name : "Unknown")} (\${escapeAttr(data.issuer ? data.issuer.trustTier : "")})</div>
              <div><strong>Issued Date:</strong> \${escapeAttr(new Date(data.issuedAt).toLocaleDateString())}</div>
              <div><strong>Blockchain Proof:</strong> \${data.anchor && data.anchor.merkleRootValid ? "Anchored on Midnight + Cardano" : "Not anchored"}</div>
              \${data.revocationReason ? '<div style="color:var(--accent-maroon);"><strong>Revocation Reason:</strong> ' + escapeAttr(data.revocationReason) + '</div>' : ""}
              \${data.supersededByCertId ? '<div><strong>Replacement Certificate:</strong> <code>' + escapeAttr(data.supersededByCertId) + '</code></div>' : ""}
            </div>
            \${claimsHtml}
            <div class="tech-only" style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-strong);">
              <div><strong>Certificate ID:</strong> <code>\${escapeAttr(data.certId)}</code></div>
              <div><strong>Payload Hash:</strong> <code>\${escapeAttr(data.payloadHash)}</code></div>
              <div><strong>Merkle Root:</strong> <code>\${escapeAttr(data.anchor && data.anchor.merkleRoot)}</code></div>
              <div><strong>Cardano Tx:</strong> <code>\${escapeAttr(data.anchor && data.anchor.cardanoTxHash)}</code></div>
              <div><strong>Midnight Tx:</strong> <code>\${escapeAttr(data.anchor && data.anchor.midnightTxHash)}</code></div>
              <pre>\${escapeAttr(JSON.stringify(data, null, 2))}</pre>
            </div>
          </div>\`;
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Verify Certificate";
        }
      }
    }

    function syncNavbarButtons() {
      const signedIn = Boolean(authenticatedActor);
      document.getElementById("btnOpenLogin").style.display = signedIn ? "none" : "inline-block";
      document.getElementById("btnLogout").style.display = signedIn ? "inline-block" : "none";
      const homeSignIn = document.getElementById("btnHomeSignIn");
      if (homeSignIn) homeSignIn.style.display = signedIn ? "none" : "inline-block";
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
      document.getElementById("homeView").style.display = "flex";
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
        document.getElementById("homeView").style.display = "flex";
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

      if (roleView === "CLERK" || roleView === "REGISTRAR") {
        await refreshSubjectsDropdown();
      }
      if (roleView === "ADMIN") {
        await refreshAdminUsers();
      }

      render();
    }

    async function refreshSubjectsDropdown() {
      const input = document.getElementById("singleSubjectUuid");
      const datalist = document.getElementById("registeredSubjectsList");
      const hint = document.getElementById("noSubjectsHint");
      if (!input || !datalist) return;
      try {
        const res = await fetch("/api/subjects");
        if (!res.ok) return;
        const data = await res.json();
        const subjects = data.subjects || [];
        if (!subjects.length) {
          datalist.innerHTML = "";
          if (hint) hint.style.display = "block";
        } else {
          if (hint) hint.style.display = "none";
          datalist.innerHTML = subjects.map(s =>
            '<option value="' + escapeAttr(s.subjectId) + '">' +
              escapeAttr(s.displayName) + " (" + escapeAttr(s.email) + ")" +
            "</option>"
          ).join("");
          if (!input.value && subjects[0]) {
            input.value = subjects[0].subjectId;
          }
        }
        updateSinglePreview();
      } catch {
        // Ignore transient fetch errors
      }
    }

    function suggestAdminSubjectId() {
      const nameEl = document.getElementById("adminNewName");
      const subEl = document.getElementById("adminNewSubjectId");
      if (!nameEl || !subEl) return;
      if (subEl.dataset.manual === "true") return;
      const slug = nameEl.value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 24);
      subEl.value = slug ? "subj-lk-" + slug : "";
    }

    function toggleAdminSubjectField() {
      const roleEl = document.getElementById("adminNewRole");
      const row = document.getElementById("adminSubjectIdRow");
      if (!roleEl || !row) return;
      row.style.display = roleEl.value === "HOLDER" ? "block" : "none";
    }

    async function refreshAdminUsers() {
      const tbody = document.getElementById("adminUsersBody");
      if (!tbody) return;
      const res = await fetch("/api/admin/users");
      if (!res.ok) return;
      const data = await res.json();
      const users = data.users || [];
      if (!users.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No users found.</td></tr>';
        return;
      }
      tbody.innerHTML = users.map(u => \`
        <tr>
          <td><strong>\${escapeAttr(u.displayName)}</strong></td>
          <td>\${escapeAttr(u.email)}</td>
          <td><span class="badge neutral">\${escapeAttr(u.role)}</span></td>
          <td>\${u.subjectId ? "<code>" + escapeAttr(u.subjectId) + "</code>" : "&mdash;"}</td>
          <td><span class="badge status-active">\${escapeAttr(u.status)}</span></td>
        </tr>
      \`).join("");
    }

    async function handleAdminAddUser(e) {
      e.preventDefault();
      const displayName = (document.getElementById("adminNewName")?.value || "").trim();
      const email = (document.getElementById("adminNewEmail")?.value || "").trim();
      const password = document.getElementById("adminNewPassword")?.value || "";
      const role = document.getElementById("adminNewRole")?.value || "HOLDER";
      const subjectId = (document.getElementById("adminNewSubjectId")?.value || "").trim();
      const btn = document.getElementById("adminAddUserBtn");

      if (btn) {
        btn.disabled = true;
        btn.textContent = "Creating User...";
      }

      try {
        const res = await fetch("/api/admin/users", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            displayName,
            email,
            password,
            role,
            subjectId: role === "HOLDER" && subjectId ? subjectId : undefined
          })
        });
        const data = await res.json();
        if (!res.ok) return showBanner("error", data.error || "Failed to create user");
        showBanner("status", "Created " + data.user.role + " user " + data.user.displayName + " (" + data.user.email + ").");
        document.getElementById("adminAddUserForm")?.reset();
        toggleAdminSubjectField();
        await refreshAdminUsers();
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Create User";
        }
      }
    }

    function switchClerkMode(mode) {
      const isSingle = mode === "SINGLE";
      const singleForm = document.getElementById("singleCertForm");
      const clerkForm = document.getElementById("clerkForm");
      if (singleForm) singleForm.style.display = isSingle ? "block" : "none";
      if (clerkForm) clerkForm.style.display = isSingle ? "none" : "block";

      const tabSingle = document.getElementById("tabSingleMode");
      const tabBulk = document.getElementById("tabBulkMode");
      if (tabSingle) {
        tabSingle.classList.toggle("active", isSingle);
        tabSingle.setAttribute("aria-selected", String(isSingle));
      }
      if (tabBulk) {
        tabBulk.classList.toggle("active", !isSingle);
        tabBulk.setAttribute("aria-selected", String(!isSingle));
      }

      if (isSingle) {
        updateSinglePreview();
      } else {
        validateCsvLive();
      }
    }

    function addClaimRow(key = "", value = "") {
      const container = document.getElementById("claimRowsContainer");
      if (!container) return;
      const row = document.createElement("div");
      row.className = "claim-kv-row";
      row.innerHTML = \`
        <input type="text" class="claim-key" placeholder="Claim key (e.g., grade)" value="\${escapeAttr(key)}" oninput="updateSinglePreview()" />
        <input type="text" class="claim-val" placeholder="Claim value (e.g., A)" value="\${escapeAttr(value)}" oninput="updateSinglePreview()" />
        <button type="button" class="secondary small" aria-label="Remove claim" onclick="this.parentElement.remove(); updateSinglePreview();">&times;</button>
      \`;
      container.appendChild(row);
      updateSinglePreview();
    }

    function applyCredentialPreset() {
      const select = document.getElementById("singleCredentialType");
      const container = document.getElementById("claimRowsContainer");
      if (!select || !container) return;
      const rows = CREDENTIAL_PRESETS[select.value] || [];
      container.innerHTML = "";
      rows.forEach(({ key, value }) => addClaimRow(key, value));
      updateSinglePreview();
    }

    function collectSingleClaims() {
      const claims = {};
      document.querySelectorAll("#claimRowsContainer .claim-kv-row").forEach((row) => {
        const keyInput = row.querySelector(".claim-key");
        const valInput = row.querySelector(".claim-val");
        const k = keyInput ? keyInput.value.trim() : "";
        const v = valInput ? valInput.value.trim() : "";
        if (k) claims[k] = v;
      });
      return claims;
    }

    function updateSinglePreview() {
      const previewEl = document.getElementById("singleJsonPreview");
      if (!previewEl) return;
      const subjectUuid = (document.getElementById("singleSubjectUuid")?.value || "").trim() || "subj-lk-001";
      const idCommitment = (document.getElementById("singleIdCommitment")?.value || "").trim() || "commit:pending";
      const credentialType = document.getElementById("singleCredentialType")?.value || "NATIONAL_EXAM_RESULT";
      const claims = collectSingleClaims();

      previewEl.textContent = JSON.stringify({
        subject_uuid: subjectUuid,
        id_commitment: idCommitment,
        credential_type: credentialType,
        claims,
        pii_persisted_in_browser: false
      }, null, 2);
    }

    function resetSingleCertForm() {
      const subEl = document.getElementById("singleSubjectUuid");
      const idEl = document.getElementById("singleIdCommitment");
      const ephEl = document.getElementById("singleEphemeralId");
      if (subEl) subEl.value = "";
      if (idEl) idEl.value = "";
      if (ephEl) ephEl.value = "";
      applyCredentialPreset();
    }

    async function handleSingleCertDraft(e) {
      e.preventDefault();
      const subjectUuid = (document.getElementById("singleSubjectUuid")?.value || "").trim();
      const idCommitment = (document.getElementById("singleIdCommitment")?.value || "").trim();
      const credentialType = document.getElementById("singleCredentialType")?.value || "NATIONAL_EXAM_RESULT";

      if (!subjectUuid) {
        return showBanner("error", "Please select a registered Holder user.");
      }

      const claims = collectSingleClaims();
      const submitBtn = document.getElementById("singleSubmitBtn");
      const originalLabel = submitBtn ? submitBtn.textContent : "";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Saving Draft...";
      }

      try {
        const res = await fetch("/api/batches/draft", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            rows: [{
              subjectUuid,
              idCommitment: idCommitment || undefined,
              credentialType,
              claims
            }]
          })
        });
        const data = await res.json();
        if (!res.ok) return showBanner("error", data.error || "Failed to save certificate draft");
        showBanner("status", "Saved certificate DRAFT batch " + data.batch.id + " (" + data.batch.items.length + " item) for Registrar approval.");
        resetSingleCertForm();
        await refreshState();
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalLabel || "Save Certificate Draft";
        }
      }
    }

    function validateCsvLive() {
      const csvInput = document.getElementById("csvInput");
      const bar = document.getElementById("csvValidationBar");
      const btn = document.getElementById("bulkSubmitBtn");
      if (!csvInput || !bar) return true;

      const raw = csvInput.value.trim();
      const lines = raw.split(/\\r?\\n/).filter(Boolean);

      if (lines.length < 2) {
        bar.className = "validation-summary error";
        bar.textContent = "Provide a CSV header row and at least one credential row.";
        if (btn) btn.disabled = true;
        return false;
      }

      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes("{") && !line.includes('"{')) {
          bar.className = "validation-summary error";
          bar.textContent = "Row " + (i + 1) + ": Wrap claims_json in double quotes (\\"{...}\\") so commas inside JSON do not split columns.";
          if (btn) btn.disabled = true;
          return false;
        }
      }

      bar.className = "validation-summary valid";
      bar.textContent = (lines.length - 1) + " row(s) ready for DRAFT batch creation.";
      if (btn) btn.disabled = false;
      return true;
    }

    function downloadSampleCsvTemplate() {
      const sample = [
        "subject_uuid,id_commitment,credential_type,claims_json",
        'subj-lk-001,commit:9f86d081884c7d659a2feaa0c55ad015,NATIONAL_EXAM_RESULT,"{""subject"":""GCE A/L ICT"",""grade"":""A"",""year"":""2026""}"'
      ].join("\\n");
      const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sannasa-batch-template.csv";
      a.click();
      URL.revokeObjectURL(url);
    }

    function loadCsvFile(event) {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const csvInput = document.getElementById("csvInput");
        if (csvInput) csvInput.value = String(reader.result || "");
        validateCsvLive();
      };
      reader.readAsText(file);
    }

    function handleCsvDrop(event) {
      event.preventDefault();
      const dropzone = document.getElementById("csvDropzone");
      if (dropzone) dropzone.classList.remove("dragover");
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (!file) return;
      loadCsvFile({ target: { files: [file] } });
    }

    function filterBatches(status, btnEl) {
      batchStatusFilter = status || "ALL";
      document.querySelectorAll(".filter-pills .pill").forEach((pill) => {
        pill.classList.toggle("active", pill === btnEl || (!btnEl && pill.textContent.toUpperCase() === batchStatusFilter));
      });
      renderBatchesTable();
    }

    function switchRole(nextRole) {
      if (!authenticatedActor) return;
      roleView = resolveRoleView(nextRole);
      const isAdmin = roleView === "ADMIN";
      const isHolder = roleView === "HOLDER";
      const isClerk = roleView === "CLERK";
      const isRegistrar = roleView === "REGISTRAR";

      document.getElementById("adminSection").style.display = isAdmin ? "block" : "none";
      document.getElementById("issuerSection").style.display = (isClerk || isRegistrar) ? "block" : "none";
      document.getElementById("holderSection").style.display = isHolder ? "block" : "none";
      const clerkWorkspace = document.getElementById("clerkWorkspace");
      const clerkStudioCard = document.getElementById("clerkStudioCard");
      const roleTitle = document.getElementById("issuerRoleTitle");
      const roleSubtitle = document.getElementById("issuerRoleSubtitle");
      const roleBadge = document.getElementById("issuerRoleBadge");

      if (clerkWorkspace) {
        clerkWorkspace.style.display = roleView === "HOLDER" ? "none" : "flex";
      }
      if (clerkStudioCard) {
        clerkStudioCard.style.display = isClerk ? "block" : "none";
        if (isClerk && !document.getElementById("claimRowsContainer")?.children.length) {
          applyCredentialPreset();
          switchClerkMode("SINGLE");
        }
      }
      if (roleTitle && roleSubtitle && roleBadge) {
        if (isRegistrar) {
          roleTitle.textContent = "Registrar Approval & Blockchain Anchoring";
          roleSubtitle.textContent = "Review drafted certificates and approve them to anchor immediately on Midnight + Cardano.";
          roleBadge.textContent = "REGISTRAR";
        } else {
          roleTitle.textContent = "Clerk Issuance Workspace";
          roleSubtitle.textContent = "Draft certificates and save them to the Maker-Checker queue for independent Registrar approval.";
          roleBadge.textContent = "CLERK";
        }
      }

      document.getElementById("registrarRevokeForm").style.display = isRegistrar ? "block" : "none";
      render();
    }

    async function handleDraftBatch(e) {
      e.preventDefault();
      const ephEl = document.getElementById("ephemeralId");
      if (ephEl) ephEl.value = "";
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

    async function approveAndAnchorBatch(batchId, btnEl) {
      const originalText = btnEl ? btnEl.textContent : "";
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = "Approving & Anchoring...";
      }
      try {
        const res = await fetch("/api/batches/" + encodeURIComponent(batchId) + "/approve-and-anchor", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (!res.ok) return showBanner("error", data.error || "Approval and anchoring failed");
        showBanner(
          "status",
          "Approved & anchored batch " + batchId + " to Midnight (" + data.batch.midnightTxHash + ") and Cardano (" + data.batch.cardanoTxHash + ")."
        );
        await refreshState();
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = originalText || "Approve & Anchor";
        }
      }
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

    function updateBatchKpis(allBatches) {
      const draftEl = document.getElementById("kpiDraftCount");
      const approvedEl = document.getElementById("kpiApprovedCount");
      const anchoredEl = document.getElementById("kpiAnchoredCount");
      if (draftEl) draftEl.textContent = String(allBatches.filter(b => b.status === "DRAFT").length);
      if (approvedEl) approvedEl.textContent = String(allBatches.filter(b => b.status === "APPROVED").length);
      if (anchoredEl) anchoredEl.textContent = String(allBatches.filter(b => b.status === "ANCHORED").length);
    }

    function renderBatchesTable() {
      const allBatches = state.batches || [];
      updateBatchKpis(allBatches);

      const visibleBatches = batchStatusFilter === "ALL"
        ? allBatches
        : allBatches.filter(b => b.status === batchStatusFilter);

      const tbody = document.getElementById("batchesBody");
      if (!visibleBatches.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No issuance batches in this view yet.</td></tr>';
        return;
      }

      tbody.innerHTML = visibleBatches.map(b => {
        const items = b.items || [];
        const statusClass = "status-" + String(b.status || "").toLowerCase();
        const itemSummary = items.slice(0, 2).map(it =>
          "<div><code>" + escapeAttr(it.credentialType) + "</code> &middot; <code>" + escapeAttr(it.subjectUuid) + "</code></div>"
        ).join("") + (items.length > 2 ? '<div class="muted small">+' + (items.length - 2) + " more</div>" : "");

        const anchorInfo = b.cardanoTxHash
          ? '<span class="simple-only badge status-anchored">Midnight + Cardano</span>' +
            '<div class="chain-meta tech-only">' +
              '<span>Root: <code>' + escapeAttr(b.merkleRoot) + '</code></span>' +
              '<span>Cardano: <code>' + escapeAttr(b.cardanoTxHash) + '</code></span>' +
              '<span>Midnight: <code>' + escapeAttr(b.midnightTxHash || "—") + '</code></span>' +
            '</div>'
          : '<span class="muted">&mdash;</span>';

        let actionHtml = '<span class="muted small">&mdash;</span>';
        if (roleView === "REGISTRAR" && b.status === "DRAFT") {
          actionHtml = '<button type="button" class="primary small" onclick="approveAndAnchorBatch(\\'' + escapeAttr(b.id) + '\\', this)">Approve &amp; Anchor</button>';
        } else if (roleView === "REGISTRAR" && b.status === "APPROVED") {
          actionHtml = '<button type="button" class="secondary small" onclick="anchorBatch(\\'' + escapeAttr(b.id) + '\\')">Sign &amp; Anchor</button>';
        } else if (roleView === "CLERK" && b.status === "DRAFT") {
          actionHtml = '<span class="muted small">Awaiting Registrar</span>';
        } else if (b.status === "ANCHORED") {
          actionHtml = '<span class="badge status-anchored">On-Chain</span>';
        }

        return \`
        <tr>
          <td><code>\${escapeAttr(b.id)}</code></td>
          <td><span class="badge \${escapeAttr(statusClass)}">\${escapeAttr(b.status)}</span></td>
          <td>\${itemSummary || '<span class="muted">0 items</span>'}</td>
          <td class="tech-only">\${escapeAttr(b.createdBy)}</td>
          <td class="tech-only">\${b.approvedBy ? escapeAttr(b.approvedBy) : "&mdash;"}</td>
          <td>\${anchorInfo}</td>
          <td>\${actionHtml}</td>
        </tr>\`;
      }).join("");
    }

    async function shareCertificate(certId) {
      const res = await fetch("/api/certificates/" + encodeURIComponent(certId) + "/share", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!res.ok) return showBanner("error", data.error || "Could not create share link");
      const shareUrl = window.location.origin + "/?verify=" + encodeURIComponent(certId) + "&share=" + encodeURIComponent(data.shareToken);
      shareLinksByCertId[certId] = { ...data, shareUrl };
      showBanner("status", "Shareable verification link created for certificate " + certId + ".");
      render();
    }

    async function copyShareUrl(certId) {
      const share = shareLinksByCertId[certId];
      if (!share) return;
      try {
        await navigator.clipboard.writeText(share.shareUrl);
        showBanner("status", "Verification link copied to clipboard.");
      } catch {
        showBanner("status", "Copy the link from the box below.");
      }
    }

    function openShareInVerifier(certId) {
      const share = shareLinksByCertId[certId];
      if (!share) return;
      showPublicVerifier();
      const input = document.getElementById("verifyCertInput");
      if (input) input.value = share.shareUrl;
      verifyCertificatePublic(share.shareUrl);
    }

    function render() {
      renderBatchesTable();

      const certSelect = document.getElementById("certSelect");
      certSelect.innerHTML = (state.certificates || []).map(c =>
        \`<option value="\${escapeAttr(c.id)}">\${escapeAttr(c.id)} &mdash; \${escapeAttr(c.credentialType)} (\${escapeAttr(c.status)})</option>\`
      ).join("");

      const holderSubject = (authenticatedActor && authenticatedActor.subjectId) || "subj-lk-001";
      const holderLabel = document.getElementById("holderSubjectLabel");
      if (holderLabel) holderLabel.textContent = holderSubject;

      const holderCerts = document.getElementById("holderCerts");
      const mine = (state.certificates || []).filter(c => c.subjectUuid === holderSubject);
      holderCerts.innerHTML = mine.length === 0
        ? "<p>No anchored credentials for <code>" + escapeAttr(holderSubject) + "</code> yet. Ask a Clerk to draft and a Registrar to approve a certificate.</p>"
        : mine.map(c => {
          const statusClass = c.status === "ACTIVE" ? "status-active" : "status-revoked";
          const claimsGrid = c.claims && Object.keys(c.claims).length
            ? '<div class="claims-grid">' + Object.entries(c.claims).map(([k, v]) =>
                '<div class="claim-chip"><span class="claim-chip-key">' + escapeAttr(k) + '</span><span class="claim-chip-val">' + escapeAttr(v) + '</span></div>'
              ).join("") + '</div>'
            : "";
          const share = shareLinksByCertId[c.id];
          const shareBoxHtml = share
            ? '<div class="share-box">' +
                '<strong>Shareable Verification Link (Ready to send to anyone):</strong>' +
                '<div class="verify-input-row">' +
                  '<input type="text" readonly value="' + escapeAttr(share.shareUrl) + '" onclick="this.select()" />' +
                  '<button type="button" class="secondary small" onclick="copyShareUrl(\\'' + escapeAttr(c.id) + '\\')">Copy Link</button>' +
                  '<button type="button" class="primary small" onclick="openShareInVerifier(\\'' + escapeAttr(c.id) + '\\')">Test in Verifier</button>' +
                '</div>' +
              '</div>'
            : "";

          return \`
          <div class="record-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
              <div>
                <strong style="font-size:15px;">\${escapeAttr(c.credentialType)}</strong>
                <div class="muted small">Issued \${escapeAttr(new Date(c.issuedAt).toLocaleDateString())} &middot; Anchored on Midnight + Cardano</div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="badge \${statusClass}">\${escapeAttr(c.status)}</span>
                \${c.status === "ACTIVE" ? '<button type="button" class="primary small" onclick="shareCertificate(\\'' + escapeAttr(c.id) + '\\')">Share Certificate</button>' : ""}
              </div>
            </div>
            \${claimsGrid}
            \${c.supersededByCertId ? '<div style="margin-top:8px;color:var(--accent-maroon);"><strong>Superseded By:</strong> <code>' + escapeAttr(c.supersededByCertId) + '</code> (' + escapeAttr(c.revocationReason) + ')</div>' : ""}
            \${shareBoxHtml}
            <div class="tech-only" style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-strong);font-size:13px;">
              <div>Certificate ID: <code>\${escapeAttr(c.id)}</code></div>
              <div>ID Commitment: <code>\${escapeAttr(c.idCommitment)}</code></div>
              <div>Payload Hash: <code>\${escapeAttr(c.payloadHash)}</code></div>
              <pre>\${escapeAttr(JSON.stringify({ claims: c.claims, merkleProof: c.merkleProof }, null, 2))}</pre>
            </div>
          </div>\`;
        }).join("");

      const laceDiv = document.getElementById("laceRequests");
      laceDiv.innerHTML = (state.disclosureRequests || []).map(r => \`
        <div class="record-box">
          <div><strong>Verifier:</strong> \${escapeAttr(r.verifierName)}</div>
          <div><strong>Purpose:</strong> \${escapeAttr(r.purpose)}</div>
          <div><strong>Target Certificate:</strong> <code>\${escapeAttr(r.certId)}</code></div>
          <div><strong>Disclosed Claims Only:</strong> <code>\${escapeAttr(r.requestedClaims.join(", "))}</code> (Raw NIC/Passport omitted)</div>
          <div><strong>Consent Status:</strong> \${escapeAttr(r.status)}</div>
          \${r.proofPayload ? '<pre>' + escapeAttr(JSON.stringify(r.proofPayload, null, 2)) + '</pre>' : ""}
          \${r.status === "PENDING" ? '<div style="margin-top:8px;display:flex;gap:8px;"><button type="button" class="primary" onclick="laceDecision(\\'' + escapeAttr(r.id) + '\\', \\'APPROVED\\')">Approve in Lace</button><button type="button" class="secondary" onclick="laceDecision(\\'' + escapeAttr(r.id) + '\\', \\'DECLINED\\')">Decline</button></div>' : ""}
        </div>
      \`).join("");
    }

    async function initPortal() {
      const params = new URLSearchParams(window.location.search);
      const verifyParam = params.get("verify");
      const shareParam = params.get("share") || "";
      const pathMatch = window.location.pathname.match(/^\\/c\\/([^/]+)$/);
      const initialCert = verifyParam || (pathMatch ? decodeURIComponent(pathMatch[1]) : "");

      if (initialCert) {
        showPublicVerifier();
        const fullTarget = shareParam
          ? window.location.origin + "/?verify=" + encodeURIComponent(initialCert) + "&share=" + encodeURIComponent(shareParam)
          : initialCert;
        const input = document.getElementById("verifyCertInput");
        if (input) input.value = fullTarget;
        await verifyCertificatePublic(fullTarget);
        return;
      }

      await checkSession();
    }

    initPortal();
  </script>`;
}
