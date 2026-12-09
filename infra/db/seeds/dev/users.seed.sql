-- Local Dev Login Credentials (development only):
--   CLERK:     clerk.dev@sannasa.local     / ClerkDevPass123!
--   REGISTRAR: registrar.dev@sannasa.local / RegistrarDevPass123!
--   HOLDER:    holder.dev@sannasa.local    / HolderDevPass123!

BEGIN;

INSERT INTO institutions (
  id,
  name,
  registration_no,
  trust_tier,
  cardano_did,
  status,
  approved_by
)
VALUES
  (
    '11111111-1111-4111-8111-111111111111',
    'Lanka National Credentialing Authority',
    'LK-AUTH-001',
    'ACCREDITED',
    'did:cardano:testnet:lk-auth-001',
    'ACTIVE',
    'system-bootstrap'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'Colombo Civic Guild',
    'LK-COMM-002',
    'COMMUNITY',
    'did:cardano:testnet:lk-comm-002',
    'ACTIVE',
    'system-bootstrap'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO subjects (id, status)
VALUES
  ('33333333-3333-4333-8333-333333333333', 'ACTIVE')
ON CONFLICT (id) DO NOTHING;

INSERT INTO users (
  id,
  email,
  display_name,
  password_hash,
  role,
  institution_id,
  subject_id,
  status
)
VALUES
  (
    '44444444-4444-4444-8444-444444444441',
    'clerk.dev@sannasa.local',
    'Dev Clerk',
    'scrypt$N=16384,r=8,p=1$c9051d0f86243f0fe8ed5a937f6cf6af$7718da1c115011f14510f29ece11bb9c33bc8bfd53ffc47898ea2bbba2e18283b6e1d5af648a112b6f28ed0e405fad75e13f1c7a596b6e716a7e8ef61ca7ee99',
    'CLERK',
    '11111111-1111-4111-8111-111111111111',
    NULL,
    'ACTIVE'
  ),
  (
    '44444444-4444-4444-8444-444444444442',
    'registrar.dev@sannasa.local',
    'Dev Registrar',
    'scrypt$N=16384,r=8,p=1$f73b7c129b0e9f9ad2c8677aa2710d81$ac3fd84d7c6dd1b090a30aa26fbc030f09732c6a600fc65bfe70c14c4da379d6dfd18dac40203a0fb9f979722aff2037fe682c2fe7627d6fae799a829f62de4d',
    'REGISTRAR',
    '11111111-1111-4111-8111-111111111111',
    NULL,
    'ACTIVE'
  ),
  (
    '44444444-4444-4444-8444-444444444443',
    'holder.dev@sannasa.local',
    'Dev Holder',
    'scrypt$N=16384,r=8,p=1$fe5bf44ac76d003e55646f49aa15837c$fba669a81ae3ab18082ec732bd8f61494671ca1b20aae09619c4982f0e0e10615b70f5d77961ec3ae8b8e726fd30b6f23f954f470fa5f84ff92fcbc462640365',
    'HOLDER',
    NULL,
    '33333333-3333-4333-8333-333333333333',
    'ACTIVE'
  )
ON CONFLICT (email) DO NOTHING;

COMMIT;