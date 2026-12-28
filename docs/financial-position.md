# PMS Phase 2 — operational financial reporting

## Proposed definition (review with finance before merging)

| Metric | Source and rule |
|---|---|
| Certified owner work | MAIN_CONTRACT invoices with CERTIFIED or PAID status, grossAmount before VAT and settlement deductions |
| Certified subcontract work | SUBCONTRACT invoices with CERTIFIED or PAID status, grossAmount |
| Delivered material purchase proxy | DELIVERED purchase orders, totalAmount before VAT |
| Open purchase commitments | APPROVED purchase orders, totalAmount before VAT; kept outside incurred costs |
| Pending requests | PENDING purchase orders; kept outside commitments and costs |
| Approved expenses | APPROVED expenses, recorded amount (no VAT split in Expense schema) |
| Operating work surplus | Certified owner work minus certified subcontract work, delivered purchases and approved expenses |
| Recorded settlements | Certified invoices' netAmount and stored paidAmount, separate from gross work; not a dated cash-flow measure |

Unknown contract types and nonapproved statuses are excluded. A zero revenue denominator yields zero margin by convention. The agreed scope is the same records and date basis; dashboard dates are document dates, not cash dates. No schema or Daftra writes.

## Reconciliation gates

- Compare each project's dashboard, budget report and Financial Summary for the same project/time scope.
- Compare project detail frontend to its new financialPosition object; update it and labels before production release. Remove fixed KPI growth values.
- Verify that the actual receipt workflow updates DELIVERED; the reviewed inventory and purchase service did not show a DELIVERED transition. Until receipt status is reliable, this proxy can understate material cost.
- Determine whether delivered materials have been consumed, and reconcile with inventory movements and Daftra supplier invoices to avoid double counting.
- Confirm VAT on expenses, treatment of penalties and other deductions, retention, advances, and deferred deductions with finance. Gross work is not statutory revenue recognition.
- Match stored paidAmount to Daftra and confirm document mapping/status rules; do not infer a dated cash flow or assume payment data are current.
- Run full backend build, Jest tests, and integration tests with representative sanitized records before merge.
