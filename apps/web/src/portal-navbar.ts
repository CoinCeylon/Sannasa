export function renderSannasaNavbarHtml(): string {
  return `  <header>
    <div class="brand-lockup">
      <img src="/assets/sannasa-logo.png" alt="Sannasa logo" class="brand-logo" />
      <div>
        <h1 style="margin:0;">Sannasa (සන්නස) Portal</h1>
        <p class="muted" style="margin:2px 0 0;">
          Active Actor: <strong id="actorLabel">Not signed in</strong> (<span id="roleLabel">UNAUTHENTICATED</span>) &bull;
          Institution: <code>inst-state-edu</code>
        </p>
      </div>
    </div>

    <div id="guestActions" style="display:flex;align-items:center;gap:8px;">
      <button type="button" id="btnOpenLogin" class="primary" onclick="openLoginModalOrCard()">Login</button>
    </div>

    <div id="sessionActions" style="display:none;align-items:center;gap:10px;">
      <span class="badge" id="activeRoleBadge">ROLE</span>
      <button type="button" id="btnLogout" class="secondary" onclick="handleLogout()">Sign Out</button>
    </div>
  </header>`;
}
