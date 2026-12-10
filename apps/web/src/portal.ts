import { renderClerkWorkspaceHtml } from "./portal-clerk.js";
import { renderSannasaPortalScript } from "./portal-client-script.js";
import { renderSannasaHomeSectionHtml } from "./portal-home.js";
import { renderSannasaNavbarHtml } from "./portal-navbar.js";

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
${renderSannasaNavbarHtml()}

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
      ${renderClerkWorkspaceHtml()}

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
      <div class="role-context-bar" style="margin-bottom:16px;">
        <div>
          <strong>Holder Credential Wallet</strong>
          <p class="muted" style="margin:2px 0 0;">
            View your blockchain-anchored certificates and generate privacy-preserving share links for anyone to verify.
          </p>
        </div>
        <span class="badge status-anchored">Subject: <span id="holderSubjectLabel">subj-lk-001</span></span>
      </div>
      <div class="card">
        <h2>My Certificates</h2>
        <div id="holderCerts"></div>
      </div>
      <div class="card tech-only">
        <h2>Lace Selective-Disclosure Consent Prompts</h2>
        <div id="laceRequests"></div>
      </div>
    </div>
  </div>

${renderSannasaPortalScript()}
</body>
</html>`;
}
