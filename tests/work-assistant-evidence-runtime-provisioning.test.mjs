import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const provisioning = readFileSync(new URL("../db/admin/provision-work-assistant-evidence-runtime.sql", import.meta.url), "utf8");

test("DBA provisioning is manual and creates a dedicated least-privilege runtime role", () => {
  assert.match(provisioning, /CREATE ROLE %I LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS/u);
  assert.match(provisioning, /SELECT datdba INTO STRICT database_owner_oid[\s\S]*FROM pg_database/u);
  assert.match(provisioning, /count\(\*\)[\s\S]*FROM pg_auth_members[\s\S]*member = runtime_oid OR roleid = runtime_oid/u);
  assert.match(provisioning, /member = database_owner_oid[\s\S]*roleid = runtime_oid[\s\S]*admin_option[\s\S]*NOT inherit_option[\s\S]*NOT set_option/u);
  assert.match(provisioning, /pg_has_role\(database_owner_oid, runtime_oid, 'USAGE'\)/u);
  assert.match(provisioning, /pg_has_role\(database_owner_oid, runtime_oid, 'SET'\)/u);
  assert.match(provisioning, /GRANT CONNECT ON DATABASE %I TO %I/u);
  assert.match(provisioning, /GRANT SELECT, INSERT ON TABLE public\.work_assistant_external_effect_evidence TO %I/u);
  assert.match(provisioning, /has_database_privilege\(runtime_oid, current_database\(\), 'CONNECT'\)/u);
  assert.match(provisioning, /has_table_privilege\(runtime_oid, 'public\.work_assistant_external_effect_evidence', 'TRUNCATE'\)/u);
  assert.match(provisioning, /has_schema_privilege\(runtime_oid, 'public', 'CREATE'\)/u);
  assert.match(provisioning, /relforcerowsecurity/u);
  assert.doesNotMatch(provisioning, /\bPASSWORD\s*'/u);
  assert.doesNotMatch(provisioning, /ALTER DEFAULT PRIVILEGES/u);
});

test("DBA provisioning remains outside automatic migration discovery", () => {
  assert.match(provisioning, /never auto-applied/u);
  assert.match(provisioning, /separately approved migration/u);
});
