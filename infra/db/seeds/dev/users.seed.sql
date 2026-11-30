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
    '$argon2id$v=19$m=65536,t=3,p=4$devplaceholderhash$clerkdevhash',
    'CLERK',
    '11111111-1111-4111-8111-111111111111',
    NULL,
    'ACTIVE'
  ),
  (
    '44444444-4444-4444-8444-444444444442',
    'registrar.dev@sannasa.local',
    'Dev Registrar',
    '$argon2id$v=19$m=65536,t=3,p=4$devplaceholderhash$registrardevhash',
    'REGISTRAR',
    '11111111-1111-4111-8111-111111111111',
    NULL,
    'ACTIVE'
  ),
  (
    '44444444-4444-4444-8444-444444444443',
    'holder.dev@sannasa.local',
    'Dev Holder',
    '$argon2id$v=19$m=65536,t=3,p=4$devplaceholderhash$holderdevhash',
    'HOLDER',
    NULL,
    '33333333-3333-4333-8333-333333333333',
    'ACTIVE'
  )
ON CONFLICT (email) DO NOTHING;

COMMIT;