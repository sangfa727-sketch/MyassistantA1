-- DBA-only, manual provisioning for the external-effect evidence ledger runtime.
-- This file is intentionally outside db/migrations and is never auto-applied.
-- Run only after the separately approved ledger migration has been applied.
-- No password or connection secret is created or stored by this script.

DO $$
DECLARE
  runtime_role constant text := 'a1_work_assistant_evidence_runtime';
  runtime_oid oid;
  ledger_owner oid;
  database_owner_oid oid;
  ledger_rls boolean;
  ledger_force_rls boolean;
BEGIN
  SELECT oid INTO runtime_oid FROM pg_roles WHERE rolname = runtime_role;

  IF runtime_oid IS NULL THEN
    EXECUTE format(
      'CREATE ROLE %I LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
      runtime_role
    );
    SELECT oid INTO STRICT runtime_oid FROM pg_roles WHERE rolname = runtime_role;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE oid = runtime_oid
      AND (NOT rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb
        OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'Evidence runtime role exists with unsafe role attributes; review it manually';
  END IF;

  -- Neon automatically grants the current database owner an administrative
  -- membership on newly created roles. Accept only that exact managed edge:
  -- owner has ADMIN OPTION but cannot inherit or SET ROLE to the runtime.
  -- Reject every other inbound or outbound membership.
  SELECT datdba INTO STRICT database_owner_oid
  FROM pg_database
  WHERE datname = current_database();

  IF (
    SELECT count(*)
    FROM pg_auth_members
    WHERE member = runtime_oid OR roleid = runtime_oid
  ) <> 1
  OR NOT EXISTS (
    SELECT 1
    FROM pg_auth_members
    WHERE member = database_owner_oid
      AND roleid = runtime_oid
      AND admin_option
      AND NOT inherit_option
      AND NOT set_option
  )
  OR pg_has_role(database_owner_oid, runtime_oid, 'USAGE')
  OR pg_has_role(database_owner_oid, runtime_oid, 'SET')
  THEN
    RAISE EXCEPTION 'Evidence runtime role has unexpected membership or owner privilege inheritance; review manually';
  END IF;

  SELECT relowner, relrowsecurity, relforcerowsecurity
    INTO ledger_owner, ledger_rls, ledger_force_rls
  FROM pg_class
  WHERE oid = to_regclass('public.work_assistant_external_effect_evidence');

  IF ledger_owner IS NULL THEN
    RAISE EXCEPTION 'Evidence ledger table is missing; apply the separately approved migration first';
  END IF;
  IF ledger_owner = runtime_oid THEN
    RAISE EXCEPTION 'Evidence runtime role must not own the ledger table';
  END IF;
  IF NOT ledger_rls OR NOT ledger_force_rls THEN
    RAISE EXCEPTION 'Evidence ledger must have ENABLE and FORCE ROW LEVEL SECURITY';
  END IF;

  EXECUTE format(
    'REVOKE ALL PRIVILEGES ON TABLE public.work_assistant_external_effect_evidence FROM %I',
    runtime_role
  );
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), runtime_role);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', runtime_role);
  EXECUTE format(
    'GRANT SELECT, INSERT ON TABLE public.work_assistant_external_effect_evidence TO %I',
    runtime_role
  );

  IF NOT has_database_privilege(runtime_oid, current_database(), 'CONNECT') THEN
    RAISE EXCEPTION 'Evidence runtime role lacks database CONNECT';
  END IF;

  IF NOT has_schema_privilege(runtime_oid, 'public', 'USAGE')
     OR has_schema_privilege(runtime_oid, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Evidence runtime schema privileges are not least-privilege';
  END IF;

  IF NOT has_table_privilege(runtime_oid, 'public.work_assistant_external_effect_evidence', 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public.work_assistant_external_effect_evidence', 'INSERT')
     OR has_table_privilege(runtime_oid, 'public.work_assistant_external_effect_evidence', 'UPDATE')
     OR has_table_privilege(runtime_oid, 'public.work_assistant_external_effect_evidence', 'DELETE')
     OR has_table_privilege(runtime_oid, 'public.work_assistant_external_effect_evidence', 'TRUNCATE')
     OR has_table_privilege(runtime_oid, 'public.work_assistant_external_effect_evidence', 'REFERENCES')
     OR has_table_privilege(runtime_oid, 'public.work_assistant_external_effect_evidence', 'TRIGGER') THEN
    RAISE EXCEPTION 'Evidence runtime table privileges are not exactly SELECT/INSERT';
  END IF;
END;
$$;

-- Configure the login credential through the approved Neon/secret-management
-- workflow. Never commit a password or place it in application source.
-- Ensure the server-only A1_EXTERNAL_EFFECT_EVIDENCE_DATABASE_URL uses this role.
