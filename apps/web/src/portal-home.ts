export function renderSannasaHomeSectionHtml(): string {
  return `  <section id="homeView" class="workspace-grid" aria-label="Public Certificate Verification and Portal">
    <div id="publicVerifierCard" class="card verify-hero">
      <div class="card-header-row" style="margin-bottom:8px;">
        <div>
          <h2 style="margin:0;">Verify a Certificate (Public &amp; Open)</h2>
          <p class="muted" style="margin:4px 0 0;">
            Anyone on the internet can verify a Sannasa certificate or shared link against <strong>Midnight + Cardano</strong> &mdash; no login or personal ID required.
          </p>
        </div>
        <span class="badge status-anchored">Public Verifier</span>
      </div>

      <form id="publicVerifyForm" onsubmit="handlePublicVerify(event)">
        <div class="verify-input-row">
          <input
            type="text"
            id="verifyCertInput"
            placeholder="Paste Certificate ID (e.g. cert-...) or full Share Link"
            aria-label="Certificate ID or Share Link"
            required
          />
          <button type="submit" id="btnVerifyCert" class="primary">Verify Certificate</button>
        </div>
      </form>

      <div id="verifyResultBox" style="display:none;margin-top:16px;" aria-live="polite"></div>
    </div>

    <div id="portalOverviewCard" class="card">
      <div class="card-header-row" style="margin-bottom:8px;">
        <div>
          <h2 style="margin:0;">Institutional &amp; Holder Portal</h2>
          <p class="muted" style="margin:4px 0 0;">
            Sign in to draft certificates (<strong>Clerk</strong>), approve &amp; anchor to blockchain (<strong>Registrar</strong>), or view &amp; share your credentials (<strong>Holder</strong>).
          </p>
        </div>
        <button type="button" id="btnHomeSignIn" class="accent-gold" onclick="openLoginModalOrCard()">Sign In to Workspace</button>
      </div>
      <div class="kpi-strip" style="margin-top:12px;">
        <div class="kpi-card">
          <span class="kpi-label">1. Clerk</span>
          <strong>Draft &amp; Save</strong>
          <span class="kpi-hint">Creates a non-PII certificate draft in the queue.</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">2. Registrar</span>
          <strong>Approve &amp; Anchor</strong>
          <span class="kpi-hint">Approves draft and commits root to Midnight + Cardano.</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">3. Holder</span>
          <strong>View &amp; Share</strong>
          <span class="kpi-hint">Shares verifiable links with anyone on the internet.</span>
        </div>
      </div>
    </div>
  </section>`;
}
