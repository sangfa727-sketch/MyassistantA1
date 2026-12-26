# Inventory Returns and Adjustments Cost Policy

Status: proposed calculation policy for Math Foundation v1.55.0
Scope: deterministic calculations only. This document does not authorize stock mutation, journal posting, database changes, or production workflow changes.

## 1. Core invariants
- Every quantity event must have a positive quantity and an explicit event type.
- Cost must be traceable to a source transaction, approved valuation, or the current cost layers supplied to the calculation.
- Never infer a missing historical cost from a current price or silently substitute zero.
- Quantity movement and inventory valuation must reconcile independently.
- All outputs are calculations; callers remain responsible for authorization, persistence, idempotency, and audit records.
- Negative stock is rejected. A caller must not create a cost layer by silently allowing an issue beyond available layers.

## 2. Customer returns
A customer return must reference the original sale line and its recorded COGS unit cost.
- restockable: add the returned quantity at the original sale-line COGS unit cost.
- quarantined: track physical custody separately; do not add it to sellable on-hand quantity until inspection approves it.
- damaged: do not restore sellable inventory. Recognize recoverable inventory value only under an explicit approved inspection/valuation decision; otherwise keep it out of inventory value and classify the loss separately.
- A return without a resolvable original sale-line cost is rejected for automatic valuation and routed for authorized review.
- A return must not exceed the unreturned quantity of its original sale line. This cumulative control requires persisted return history and is outside this calculation-only module.

## 3. Supplier returns
A supplier return must reference the original receipt layer or receipt line.
- FIFO: remove quantity from the referenced original receipt layer at that layer's original unit cost; require the caller-supplied remaining quantity for that exact layer and reject a return exceeding it. Do not consume an arbitrary newer layer.
- Weighted average: reduce inventory at the carrying cost applicable under the perpetual weighted-average ledger at the return posting point. The current Math Foundation weighted-average helper blends only the layers supplied for one calculation and is not a perpetual ledger; it must not be presented as one.
- If the original receipt/cost reference is unavailable, reject automatic valuation and require authorized cost resolution.
- Return quantity must not exceed the unreturned received quantity. Enforcing cumulative returned quantity requires persisted transaction history.

## 4. Positive stock adjustments
- Require an approved unit cost and a non-empty approval/reference identifier.
- FIFO: create a distinct adjustment layer with its own immutable source ID and approved unit cost.
- Weighted average: blend the adjustment value into the current carrying-value pool at the adjustment posting point. Do not treat the helper's batch weighted average as a perpetual ledger.
- An unapproved, missing, zero, or negative cost is rejected; no market-price guess or zero-cost default is allowed.

## 5. Negative stock adjustments and write-offs
- FIFO: consume supplied current layers in receipt order.
- Weighted average: use the current carrying average from the supplied valuation pool, with the explicit limitation that the helper is a batch calculation, not a perpetual moving-average ledger.
- Damaged, expired, lost, or obsolete stock is classified as an inventory loss/write-off, not sales COGS.
- The calculation returns the carrying cost removed and a distinct event classification. Journal account mapping is outside scope.

## 6. Required event outcomes
| Event | Quantity effect | Cost basis | Sellable stock |
| --- | --- | --- | --- |
| Customer return, restockable | Increase | Original sale-line COGS | Increase |
| Customer return, quarantined | Custody only | No sellable valuation until inspection | No change |
| Customer return, damaged | No sellable increase | Approved recoverable value or zero inventory recognition pending review | No change |
| Supplier return | Decrease | Referenced receipt layer / applicable carrying cost | Decrease |
| Positive adjustment | Increase | Approved unit cost | Increase |
| Negative adjustment | Decrease | Current FIFO / weighted-average carrying cost | Decrease |
| Damage / expiry write-off | Decrease | Current carrying cost | Decrease; loss classification |

## 7. Explicit non-goals and controls still requiring persistence
This policy alone cannot enforce cumulative return limits, duplicate-event prevention, authorization, concurrency, immutable audit history, or stock reservation/ledger atomicity. Those require a persistent inventory ledger with transaction IDs, source-line references, idempotency keys, approval records, and transactional locking/constraints. No production database or schema change is included in this phase.

## 8. Test matrix before implementation is considered complete
- Customer return: restockable, quarantined, damaged, missing source sale cost, over-return.
- Supplier return: FIFO referenced layer, weighted-average carrying cost, missing receipt reference/cost/available quantity, source-layer over-return.
- Positive adjustment: approved cost, missing approval, missing cost, zero and negative approved cost rejection.
- Negative adjustment/write-off: FIFO multi-layer depletion, weighted-average precision, insufficient stock, zero-quantity and negative-quantity rejection.
- Integrity: duplicate IDs, duplicate event/idempotency references at the future ledger boundary, decimal precision, currency rounding, quantity/value conservation.