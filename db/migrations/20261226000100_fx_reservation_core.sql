-- FX reservation persistence baseline. Apply only to a disposable development branch first.
-- PostgreSQL 18; tenant/account scope is mandatory on every domain row.

CREATE TABLE IF NOT EXISTS public.fx_account_risk_state (
  tenant_id text NOT NULL,
  account_id text NOT NULL,
  policy_version bigint NOT NULL DEFAULT 0 CHECK (policy_version >= 0),
  state_version bigint NOT NULL DEFAULT 0 CHECK (state_version >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, account_id),
  CHECK (length(tenant_id) BETWEEN 1 AND 128),
  CHECK (length(account_id) BETWEEN 1 AND 128)
);

CREATE TABLE IF NOT EXISTS public.fx_risk_reservations (
  reservation_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  account_id text NOT NULL,
  version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
  status text NOT NULL CHECK (status IN ('ACTIVE','CONSUMED','RELEASED','EXPIRED')),
  risk_amount numeric(38,18) NOT NULL CHECK (risk_amount >= 0),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  approved_position jsonb NOT NULL CHECK (jsonb_typeof(approved_position) = 'object'),
  consumed_position_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, account_id, reservation_id),
  FOREIGN KEY (tenant_id, account_id)
    REFERENCES public.fx_account_risk_state (tenant_id, account_id),
  CHECK ((status = 'CONSUMED') = (consumed_position_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS fx_reservations_active_expiry_idx
  ON public.fx_risk_reservations (tenant_id, account_id, expires_at, reservation_id)
  WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS public.fx_paper_positions (
  position_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  account_id text NOT NULL,
  reservation_id text NOT NULL,
  position_payload jsonb NOT NULL CHECK (jsonb_typeof(position_payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, account_id, reservation_id),
  UNIQUE (tenant_id, account_id, position_id),
  FOREIGN KEY (tenant_id, account_id)
    REFERENCES public.fx_account_risk_state (tenant_id, account_id),
  FOREIGN KEY (tenant_id, account_id, reservation_id)
    REFERENCES public.fx_risk_reservations (tenant_id, account_id, reservation_id)
);

CREATE TABLE IF NOT EXISTS public.fx_reservation_idempotency (
  idempotency_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id text NOT NULL,
  account_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('reserve','consume','release','expire')),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  request_digest char(64) NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  outcome jsonb NOT NULL CHECK (jsonb_typeof(outcome) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, account_id, operation, idempotency_key),
  FOREIGN KEY (tenant_id, account_id)
    REFERENCES public.fx_account_risk_state (tenant_id, account_id)
);

CREATE TABLE IF NOT EXISTS public.fx_reservation_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id text NOT NULL,
  account_id text NOT NULL,
  reservation_id text,
  operation text NOT NULL,
  actor_id text,
  correlation_id text,
  previous_state text,
  next_state text,
  previous_version bigint,
  next_version bigint,
  reason text,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  FOREIGN KEY (tenant_id, account_id)
    REFERENCES public.fx_account_risk_state (tenant_id, account_id)
);

CREATE INDEX IF NOT EXISTS fx_reservation_audit_scope_time_idx
  ON public.fx_reservation_audit (tenant_id, account_id, occurred_at DESC, audit_id DESC);

CREATE OR REPLACE FUNCTION public.fx_reject_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'fx_reservation_audit is append-only'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS fx_reservation_audit_immutable ON public.fx_reservation_audit;
CREATE TRIGGER fx_reservation_audit_immutable
  BEFORE UPDATE OR DELETE ON public.fx_reservation_audit
  FOR EACH ROW EXECUTE FUNCTION public.fx_reject_audit_mutation();

ALTER TABLE public.fx_account_risk_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_account_risk_state FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fx_risk_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_risk_reservations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fx_paper_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_paper_positions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fx_reservation_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_reservation_idempotency FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fx_reservation_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_reservation_audit FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'fx_account_risk_state',
    'fx_risk_reservations',
    'fx_paper_positions',
    'fx_reservation_idempotency',
    'fx_reservation_audit'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I USING (tenant_id = current_setting(''app.tenant_id'', true) AND account_id = current_setting(''app.account_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true) AND account_id = current_setting(''app.account_id'', true))',
      table_name || '_scope_policy', table_name
    );
  END LOOP;
END;
$$;
