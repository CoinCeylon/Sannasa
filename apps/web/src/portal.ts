import { renderSannasaPortalScript } from "./portal-client-script.js";
import { renderSannasaHomeSectionHtml } from "./portal-home.js";

export function renderSannasaPortalHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sannasa (සන්නස) — Issuer &amp; Holder Portal</title>
  <link rel="icon" type="image/png" href="/assets/sannasa-logo.png" />
  <link rel="stylesheet" href="/theme.css" />
</head>
<body>
  <header>
    <div class="brand-lockup">
      <img src="/assets/sannasa-logo.png" alt="Sannasa logo" class="brand-logo" />
      <div>
        <h1 style="margin:0;">Sannasa (සන්නස) Portal</h1>
        <p style="margin:4px 0 0;color:#CBD5E1;">
          Active Actor: <strong id="actorLabel">Not signed in</strong> (<span id="roleLabel">UNAUTHENTICATED</span>) &bull;
          Institution: <code>inst-state-edu</code>
        </p>
      </div>
    </div>

    <div id="guestActions" style="display:flex;align-items:center;gap:8px;">
      <button type="button" id="btnHome" class="secondary" onclick="showHomeView()">Home</button>
      <button type="button" id="btnOpenLogin" class="primary" onclick="openLoginModalOrCard()">Login</button>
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

${renderSannasaHomeSectionHtml()}

  <div id="authGate" class="card" style="display:none;">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
      <h2 style="margin:0;">Sign In to Sannasa Portal</h2>
      <button type="button" class="secondary" onclick="showHomeView()">Back to Home</button>
    </div>
    <p class="muted">Role workspace controls remain locked until your session is verified.</p>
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

${renderSannasaPortalScript()}
</body>
</html>`;
}
