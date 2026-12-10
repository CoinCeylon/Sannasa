export function renderClerkWorkspaceHtml(): string {
  return `
  <section id="clerkWorkspace" class="workspace-grid" aria-label="Issuer Issuance and Approval Workspace">
    <!-- Active Role Context Bar -->
    <div id="issuerRoleContext" class="role-context-bar">
      <div>
        <strong id="issuerRoleTitle">Clerk Issuance Workspace</strong>
        <p id="issuerRoleSubtitle" class="muted" style="margin:2px 0 0;">
          Draft certificates and save them to the Maker-Checker queue for independent Registrar approval.
        </p>
      </div>
      <span id="issuerRoleBadge" class="badge neutral">CLERK</span>
    </div>

    <!-- Top KPI Strip -->
    <div class="kpi-strip">
      <div class="kpi-card">
        <span class="kpi-label">Awaiting Registrar</span>
        <strong class="kpi-value" id="kpiDraftCount">0</strong>
        <span class="kpi-hint">DRAFT batches in Maker-Checker queue</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Ready to Anchor</span>
        <strong class="kpi-value" id="kpiApprovedCount">0</strong>
        <span class="kpi-hint">Approved by Registrar</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Anchored on Chain</span>
        <strong class="kpi-value" id="kpiAnchoredCount">0</strong>
        <span class="kpi-hint">Cardano + Midnight committed</span>
      </div>
    </div>

    <!-- Primary Creation Card with Mode Switcher (Clerk Only) -->
    <div id="clerkStudioCard" class="card clerk-studio">
      <div class="card-header-row">
        <div>
          <h2 style="margin:0;">Draft &amp; Save Certificate</h2>
          <p class="muted" style="margin:4px 0 0;">
            Saved drafts enter <strong>DRAFT</strong> status. Once a Registrar approves, the certificate is anchored to <strong>Midnight + Cardano</strong>.
          </p>
        </div>

        <div class="mode-tabs" role="tablist" aria-label="Issuance Mode">
          <button
            type="button"
            role="tab"
            id="tabSingleMode"
            class="tab-btn active"
            aria-selected="true"
            aria-controls="panelSingleMode"
            onclick="switchClerkMode('SINGLE')"
          >
            Single Certificate
          </button>
          <button
            type="button"
            role="tab"
            id="tabBulkMode"
            class="tab-btn tech-only"
            aria-selected="false"
            aria-controls="panelBulkMode"
            onclick="switchClerkMode('BULK')"
          >
            Bulk CSV Upload
          </button>
        </div>
      </div>

      <!-- PII Zero-Persistence Security Notice -->
      <div class="privacy-pill" role="note">
        <strong>Zero-PII Browser Guarantee:</strong> Raw Sri Lankan NIC / Passport numbers are resolved in volatile memory only, never written to <code>localStorage</code> or <code>sessionStorage</code>, and cleared immediately on submit.
      </div>

      <!-- MODE A: Individual Certificate Builder -->
      <form id="singleCertForm" class="mode-panel" onsubmit="handleSingleCertDraft(event)">
        <div class="split-layout">
          <div class="form-column">
            <fieldset class="form-group-box">
              <legend>1. Citizen Subject Resolution</legend>
              <div class="field-row">
                <label>
                  Subject UUID
                  <input
                    type="text"
                    id="singleSubjectUuid"
                    placeholder="e.g., subj-lk-001"
                    required
                    oninput="updateSinglePreview()"
                  />
                </label>
                <label>
                  Verified NIC / Passport (Ephemeral)
                  <input
                    type="password"
                    id="singleEphemeralId"
                    autocomplete="off"
                    placeholder="Cleared immediately after commitment"
                    oninput="updateSinglePreview()"
                  />
                </label>
              </div>
              <label class="tech-only">
                ID Commitment (Optional &mdash; auto-derived if blank)
                <input
                  type="text"
                  id="singleIdCommitment"
                  placeholder="commit:9f86d081884c7d659a2feaa0c55ad015"
                  oninput="updateSinglePreview()"
                />
              </label>
            </fieldset>

            <fieldset class="form-group-box">
              <legend>2. Credential Type &amp; Claims</legend>
              <label>
                Credential Schema
                <select id="singleCredentialType" onchange="applyCredentialPreset(); updateSinglePreview();">
                  <option value="NATIONAL_EXAM_RESULT">NATIONAL_EXAM_RESULT (GCE A/L or O/L)</option>
                  <option value="DEGREE_ATTESTATION">DEGREE_ATTESTATION (University Degree)</option>
                  <option value="PROFESSIONAL_LICENSE">PROFESSIONAL_LICENSE</option>
                </select>
              </label>

              <div class="claims-builder">
                <div class="claims-header">
                  <span>Structured Claims</span>
                  <button type="button" class="secondary small" onclick="addClaimRow()">+ Add Claim Field</button>
                </div>
                <div id="claimRowsContainer"></div>
              </div>
            </fieldset>

            <div class="action-bar">
              <button type="button" class="secondary" onclick="resetSingleCertForm()">Clear Form</button>
              <button type="submit" id="singleSubmitBtn" class="primary">Save Certificate Draft</button>
            </div>
          </div>

          <!-- Live Non-PII Payload Preview -->
          <aside class="preview-column tech-only" aria-label="Live Credential Payload Preview">
            <div class="preview-box">
              <div class="preview-header">
                <span>Canonical Batch Row Preview</span>
                <span class="badge neutral">Non-PII</span>
              </div>
              <pre id="singleJsonPreview" class="code-preview">{}</pre>
              <p class="muted small">
                This single-item batch will enter <strong>DRAFT</strong> status and await Registrar sign-off.
              </p>
            </div>
          </aside>
        </div>
      </form>

      <!-- MODE B: Bulk CSV / API Batch Ingestion -->
      <form id="clerkForm" class="mode-panel" style="display:none;" onsubmit="handleDraftBatch(event)">
        <div
          class="dropzone"
          id="csvDropzone"
          onclick="document.getElementById('csvFile').click()"
          ondragover="event.preventDefault(); this.classList.add('dragover');"
          ondragleave="this.classList.remove('dragover');"
          ondrop="handleCsvDrop(event)"
        >
          <input
            type="file"
            id="csvFile"
            accept=".csv,text/csv"
            style="display:none;"
            onchange="loadCsvFile(event)"
          />
          <p style="margin:0;font-weight:600;">Drop institutional CSV file here or click to browse</p>
          <p class="muted small" style="margin:4px 0 10px;">
            Required columns: <code>subject_uuid,id_commitment,credential_type,claims_json</code>
          </p>
          <button
            type="button"
            class="secondary small"
            onclick="event.stopPropagation(); downloadSampleCsvTemplate();"
          >
            Download Validated CSV Template
          </button>
        </div>

        <label>
          Optional Verified Identifier Input (In-Memory Only &mdash; Never Persisted)
          <input
            type="password"
            id="ephemeralId"
            autocomplete="off"
            placeholder="Raw NIC/Passport is cleared immediately and never stored"
          />
        </label>

        <label>
          Batch CSV Payload (mapped to <code>subject_uuid</code> &amp; <code>id_commitment</code>)
          <textarea
            id="csvInput"
            rows="5"
            oninput="validateCsvLive()"
          >subject_uuid,id_commitment,credential_type,claims_json
subj-lk-001,commit:9f86d081884c7d659a2feaa0c55ad015,NATIONAL_EXAM_RESULT,"{""subject"":""GCE A/L ICT"",""grade"":""A"",""year"":""2026""}"
subj-lk-002,commit:4b227777d4dd1fc61c6f884f48641d02,DEGREE_ATTESTATION,"{""degree"":""BSc Computer Science"",""honours"":""First Class"",""year"":""2026""}"</textarea>
        </label>

        <!-- Pre-flight Validation Summary -->
        <div id="csvValidationBar" class="validation-summary valid" role="status" aria-live="polite">
          2 valid rows ready for DRAFT batch creation.
        </div>

        <div class="action-bar">
          <button type="submit" id="bulkSubmitBtn" class="primary">Submit &amp; Create DRAFT Batch</button>
        </div>
      </form>
    </div>

    <!-- Maker-Checker Queue -->
    <div id="makerCheckerQueueCard" class="card">
      <div class="card-header-row">
        <div>
          <h2 style="margin:0;">Issuance Batches (Maker-Checker Workflow)</h2>
          <p class="muted small" style="margin:4px 0 0;">
            Clerks draft certificates; Registrars approve &amp; anchor them to Midnight + Cardano.
          </p>
        </div>
        <div class="filter-pills" role="group" aria-label="Filter batches by status">
          <button type="button" class="pill active" onclick="filterBatches('ALL', this)">All</button>
          <button type="button" class="pill" onclick="filterBatches('DRAFT', this)">Drafts</button>
          <button type="button" class="pill" onclick="filterBatches('APPROVED', this)">Approved</button>
          <button type="button" class="pill" onclick="filterBatches('ANCHORED', this)">Anchored</button>
        </div>
      </div>

      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Batch ID</th>
              <th>Status</th>
              <th>Certificates</th>
              <th class="tech-only">Maker</th>
              <th class="tech-only">Checker</th>
              <th>Blockchain Anchor (Midnight + Cardano)</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="batchesBody"></tbody>
        </table>
      </div>
    </div>
  </section>`;
}
