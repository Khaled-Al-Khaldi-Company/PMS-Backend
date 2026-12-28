# PMS phase 2: operational financial reporting and reconciliation

## Computation rules
- Certified owner and subcontract work: CERTIFIED/PAID invoices, gross amount before VAT and settlement deductions.
- PO material receipt value: sum of linked RECEIPT movements on the movement date, capped at ordered quantity, using PO unit prices (weighted average if the same material appears at different prices). Such ambiguous lines and excess/missing receipt records are flagged.
- COMPLETED is the actual inventory workflow status; legacy DELIVERED is also recognized for commitment/review. Neither status can invent receipt cost in the absence of movements.
- Open commitment: approved/completed PO ordered value less cumulative accepted receipt value; pending orders separate. Commitments in dated reports are a current snapshot, not historical balances.
- Approved expenses only. The operational surplus is not statutory P&L. Material receipt value is not consumption cost; an unlinked stock receipt is not automatically valued.
- Net invoice amounts and stored paidAmount are settlement indicators, not bank cash flow; dated reports show invoice cohorts rather than payment dates.

## Safeguards
Receipt requires an approved PO (if linked), positive quantity, adequate remaining quantity aggregated by material, and matching project warehouse if applicable. Complete the PO only once all quantities are received. Editing or deleting received PO documents is blocked. Issue checks available stock atomically; a central warehouse issue for a project needs a BOQ item for attribution. A missing Daftra PO with stock receipts requires manual reconciliation instead of resetting the local approval.

## Production reconciliation gates (no live writes performed)
1. Run full Nest and Next build plus Jest and integration tests; verify the paired frontend and backend commits together on staging.
2. Sample approved orders with zero, partial and full receipts; compare GRN quantities and value with source PO. Review mismatches, service purchases without GRN, unlinked receipts, duplicate prices and historic COMPLETED orders without movements.
3. Match material issues to project warehouse/BOQ item. A proper consumption-cost subledger still requires auditable issue unit-cost snapshots, opening inventory valuation, transfers/returns and project allocation; do not add received value and consumption value together.
4. Compare certified work, net amounts, recorded collections, and subcontract balances to Daftra reports/GL, checking VAT, retention, advances, penalties, open payment and duplicate documents.
5. Confirm the same project's dashboard, budget and Financial Summary totals agree under the same record scope and dates. Validate full final day inclusion, receipts in subsequent months and negative surplus.
6. Verify authorization and security separately before deploying. No production database changes or Daftra calls from this PR.
