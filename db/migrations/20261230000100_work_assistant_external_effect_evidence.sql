-- Durable, tenant-scoped append-only ledger for cryptographically authenticated
-- external-effect observations. Apply to a disposable development branch first.
-- Runtime access requires a dedicated non-owner role with explicit SELECT/INSERT grants.

CREATE TABLE public.work_assistant_external_effect_evidence (
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  evidence_key text NOT NULL CHECK (evidence_key ~ '^[a-f0-9]{64}$'),
  execution_id text NOT NULL CHECK (length(execution_id) BETWEEN 1 AND 200),
  actor_id text NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
  operation_id text NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 200),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 240),
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[a-f0-9]{64}$'),
  evidence_id text NOT NULL CHECK (length(evidence_id) BETWEEN 1 AND 200),
  source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 120),
  status text NOT NULL CHECK (status IN ('not_started','not_accepted','accepted','completed','unknown')),
  observed_at timestamptz NOT NULL,
  checked_at timestamptz NOT NULL,
  authentication_algorithm text NOT NULL CHECK (authentication_algorithm = 'Ed25519'),
  authentication_source_id text NOT NULL CHECK (authentication_source_id = source_id),
  authentication_key_id text NOT NULL CHECK (length(authentication_key_id) BETWEEN 1 AND 120),
  authentication_payload_sha256 text NOT NULL CHECK (authentication_payload_sha256 ~ '^[a-f0-9]{64}$'),
  authentication_verified_at timestamptz NOT NULL,
  observation jsonb NOT NULL CHECK (jsonb_typeof(observation) = 'object'),
  authentication jsonb NOT NULL CHECK (jsonb_typeof(authentication) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, evidence_key),
  CHECK (checked_at >= observed_at),
  CHECK (authentication_verified_at >= checked_at),
  CHECK (observation->>'version' = '1'),
  CHECK (observation->>'tenantId' = tenant_id),
  CHECK (observation->>'executionId' = execution_id),
  CHECK (observation->>'actorId' = actor_id),
  CHECK (observation->>'operationId' = operation_id),
  CHECK (observation->>'idempotencyKey' = idempotency_key),
  CHECK (observation->>'payloadDigest' = payload_digest),
  CHECK (observation->>'evidenceId' = evidence_id),
  CHECK (observation->>'sourceId' = source_id),
  CHECK (observation->>'status' = status),
  CHECK ((observation->>'observedAt')::timestamptz = observed_at),
  CHECK ((observation->>'checkedAt')::timestamptz = checked_at),
  CHECK (authentication->>'algorithm' = authentication_algorithm),
  CHECK (authentication->>'sourceId' = authentication_source_id),
  CHECK (authentication->>'keyId' = authentication_key_id),
  CHECK (authentication->>'payloadSha256' = authentication_payload_sha256),
  CHECK ((authentication->>'verifiedAt')::timestamptz = authentication_verified_at)
);

CREATE INDEX work_assistant_external_effect_evidence_execution_idx
  ON public.work_assistant_external_effect_evidence
    (tenant_id, execution_id, checked_at DESC, evidence_key);

CREATE INDEX work_assistant_external_effect_evidence_source_idx
  ON public.work_assistant_external_effect_evidence
    (tenant_id, source_id, evidence_id);

CREATE OR REPLACE FUNCTION public.work_assistant_reject_external_effect_evidence_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'work_assistant_external_effect_evidence is append-only'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER work_assistant_external_effect_evidence_immutable
  BEFORE UPDATE OR DELETE ON public.work_assistant_external_effect_evidence
  FOR EACH ROW EXECUTE FUNCTION public.work_assistant_reject_external_effect_evidence_mutation();

ALTER TABLE public.work_assistant_external_effect_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_assistant_external_effect_evidence FORCE ROW LEVEL SECURITY;

CREATE POLICY work_assistant_external_effect_evidence_tenant_scope
  ON public.work_assistant_external_effect_evidence
  AS PERMISSIVE FOR ALL TO PUBLIC
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- A database owner's ALTER DEFAULT PRIVILEGES can attach grants to every new
-- table. Remove every non-owner role grant inherited by this new table before
-- the DBA explicitly grants SELECT/INSERT to the dedicated evidence runtime role.
-- This deliberately avoids assuming a particular environment's role names.
DO $$
DECLARE
  granted_role record;
BEGIN
  FOR granted_role IN
    SELECT DISTINCT grantee_role.rolname
    FROM pg_class AS ledger_table
    CROSS JOIN LATERAL aclexplode(
      COALESCE(ledger_table.relacl, acldefault('r', ledger_table.relowner))
    ) AS table_acl
    JOIN pg_roles AS grantee_role ON grantee_role.oid = table_acl.grantee
    WHERE ledger_table.oid = 'public.work_assistant_external_effect_evidence'::regclass
      AND table_acl.grantee <> ledger_table.relowner
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON TABLE public.work_assistant_external_effect_evidence FROM %I',
      granted_role.rolname
    );
  END LOOP;
END;
$$;

REVOKE ALL PRIVILEGES ON TABLE public.work_assistant_external_effect_evidence FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION public.work_assistant_reject_external_effect_evidence_mutation() FROM PUBLIC;
