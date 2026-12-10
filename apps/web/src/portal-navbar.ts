export function renderSannasaNavbarHtml(): string {
  return `  <header>
    <div class="brand-lockup">
      <img src="/assets/sannasa-logo.png" alt="Sannasa logo" class="brand-logo" />
      <div>
        <h1 style="margin:0;">Sannasa (සන්නස)</h1>
        <span class="muted">Verifiable Credentials on Midnight + Cardano</span>
      </div>
    </div>

    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
      <div class="view-toggle-group" role="group" aria-label="Interface Complexity Mode">
        <button type="button" id="btnSimpleMode" class="active" onclick="setUiMode('SIMPLE')">Simple View</button>
        <button type="button" id="btnTechMode" onclick="setUiMode('TECH')">Technical View</button>
      </div>
      <button type="button" id="btnOpenVerify" class="secondary" onclick="showPublicVerifier()">Verify Certificate</button>
      <button type="button" id="btnOpenLogin" class="accent-gold" onclick="openLoginModalOrCard()">Sign In</button>
      <button type="button" id="btnLogout" class="secondary" style="display:none;" onclick="handleLogout()">Logout</button>
    </div>
  </header>`;
}
