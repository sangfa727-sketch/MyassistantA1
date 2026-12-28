

# Permission & Approval Foundation — Phase 4 (first slice)

## Permission request and approval evidence contracts

- `validatePermissionRequest` defines a bounded request envelope binding an actor and tenant to one task, capability, effect class, resource identity, and SHA-256 digest of the exact action payload. The request has a bounded UTC validity window.
- `validateApprovalRecord` validates a decision record carrying the same action-binding fields, a decision, an approver identity, and its own validity window.
- `evaluateApprovalBinding` checks exact request/approval correspondence, request and approval expiry, denial, and independent approver separation for elevated confirmation. It returns evidence-matching status only.
- Read-only requests use `approvalLevel: none`; write/external actions require an approval level; financial and destructive actions require elevated confirmation.
- An approval cannot be replayed for a different actor, tenant, task, capability, resource, effect, or payload digest. Changing even one action parameter must produce a new digest and approval.

## Security boundary and non-goals

- These contracts validate data shape and compare claims. They do **not** authenticate actor or approver identities, prove that an approval record was issued by a trusted service, evaluate tenant membership/RBAC/ABAC, establish resource ownership, enforce policy, or authorize execution.
- A production gate must obtain actor identity from a trusted server-side session, load policy and tenant scope from trusted storage, compute the payload digest server-side, authenticate the approver, persist an immutable approval event, re-check policy and expiry immediately before execution, and prevent replay/idempotently bind the action.
- Model output, client-submitted actor IDs, catalog `enabled`, capability candidates, and approval JSON are untrusted input. None may be treated as a permission grant.
- No tool invocation, business action, database mutation, production identity lookup, or approval persistence is included in this first slice.

## Verification

`tests/permission-approval-contract.test.mjs` covers action binding, tenant/actor/task/capability/resource/payload mismatch, effect-to-approval requirements, elevated approver separation, denial, expiry, malformed digests, unknown fields, accessor rejection without getter execution, and output isolation.
