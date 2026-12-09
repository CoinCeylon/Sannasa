export function renderSannasaHomeSectionHtml(): string {
  return `  <section id="homeView" class="card">
    <h2>Welcome to Sannasa (සන්නස)</h2>
    <p class="muted" style="margin-top:0;">
      Verifiable credential and digital identity platform built on Cardano and Midnight.
      Institutions anchor deterministic batch Merkle roots while citizens preserve privacy via zero-knowledge commitments and selective disclosure.
    </p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
      <button type="button" class="primary" onclick="openLoginModalOrCard()">Sign In to Portal</button>
    </div>
  </section>`;
}
