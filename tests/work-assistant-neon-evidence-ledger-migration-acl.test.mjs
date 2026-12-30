import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../db/migrations/20261230000100_work_assistant_external_effect_evidence.sql", import.meta.url), "utf8");

test("evidence migration strips inherited/default table ACL grants before DBA provisioning", () => {
  assert.match(migration, /CROSS JOIN LATERAL aclexplode\(/u);
  assert.match(migration, /table_acl\.grantee <> ledger_table\.relowner/u);
  assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE public\.work_assistant_external_effect_evidence FROM %I/u);
  assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE public\.work_assistant_external_effect_evidence FROM PUBLIC/u);
  const executableSql = migration.replace(/--.*$/gmu, "");
  assert.doesNotMatch(executableSql, /ALTER DEFAULT PRIVILEGES/u);
});
