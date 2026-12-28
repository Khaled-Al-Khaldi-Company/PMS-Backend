# Read-only reconciliation
- Main-contract certificates link to estimates; subcontract certificates and procurement link to purchase orders. None proves an actual cash payment or accounting posting.
- Match requires explicit external ID, document type, mapped party, SAR currency and inclusive total within one halala. Deferred deductions and missing fields require human review.
- The report covers approved/certified and previously linked documents, eight per page. CSV exports the displayed page. It is not a ledger, bank reconciliation or historical settlement report.
- Missing external documents do not reset local approval or clear links. Existing stored paid amounts are not verified or overwritten; historical incorrect amounts require separate finance review.
- The connector read sample did not authenticate the PMS account or verify the live legacy API response contract. Verify on an authorized test project before merging, particularly currency, document type and party formats, and whether API2 supports GET by ID.
- Preview build must not mutate the database (removed prisma db push).
