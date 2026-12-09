export function renderSannasaNavbarHtml(): string {
  return `  <header>
    <div class="brand-lockup">
      <img src="/assets/sannasa-logo.png" alt="Sannasa logo" class="brand-logo" />
      <h1 style="margin:0;">Sannasa Portal</h1>
    </div>

    <div style="display:flex;align-items:center;gap:8px;">
      <button type="button" id="btnOpenLogin" class="primary" onclick="openLoginModalOrCard()">Sign In</button>
      <button type="button" id="btnViewPortal" class="primary" style="display:none;" onclick="openPortalWorkspace()">View Portal</button>
    </div>
  </header>`;
}
