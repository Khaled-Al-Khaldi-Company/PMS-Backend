/**
 * Operational project financial position (SAR), not a general ledger or IFRS P&L.
 * Gross certified work and delivered PO values exclude VAT; retention/advance
 * deductions and VAT belong to settlement, not the gross work comparison.
 * A delivered PO is a cost proxy: inventory consumption and supplier invoices
 * must be reconciled separately before treating this as accounting actuals.
 */
type Invoice = { status: string; contract?: { type: string } | null; grossAmount: number; netAmount: number; paidAmount?: number };
type Purchase = { status: string; totalAmount: number; netAmount: number; paidAmount?: number };
type Expense = { status: string; amount: number };

const amount = (value: number | undefined): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};
export const isCertified = (i: Invoice) => ['CERTIFIED', 'PAID'].includes(i.status);
export const isRevenue = (i: Invoice) => isCertified(i) && i.contract?.type === 'MAIN_CONTRACT';
export const isSubcontractCost = (i: Invoice) => isCertified(i) && i.contract?.type === 'SUBCONTRACT';
export const isDeliveredPurchase = (p: Purchase) => p.status === 'DELIVERED';
export const isApprovedExpense = (e: Expense) => e.status === 'APPROVED';
const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + amount(value(row)), 0);
export const margin = (revenue: number, cost: number) => revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0;

export function calculateFinancialPosition(invoices: Invoice[], purchases: Purchase[], expenses: Expense[]) {
  const revenueInvoices = invoices.filter(isRevenue);
  const subcontractInvoices = invoices.filter(isSubcontractCost);
  const delivered = purchases.filter(isDeliveredPurchase);
  const approvedExpenses = expenses.filter(isApprovedExpense);
  const actualRevenue = sum(revenueInvoices, i => i.grossAmount);
  const subcontractorCosts = sum(subcontractInvoices, i => i.grossAmount);
  const poCost = sum(delivered, p => p.totalAmount);
  const expensesCost = sum(approvedExpenses, e => e.amount);
  const actualCost = poCost + subcontractorCosts + expensesCost;
  const openPurchaseCommitments = sum(purchases.filter(p => p.status === 'APPROVED'), p => p.totalAmount);
  const pendingPurchaseRequests = sum(purchases.filter(p => p.status === 'PENDING'), p => p.totalAmount);
  const certifiedNetReceivable = sum(revenueInvoices, i => i.netAmount);
  const recordedCollections = sum(revenueInvoices, i => i.paidAmount ?? 0);
  const certifiedNetSubcontractPayable = sum(subcontractInvoices, i => i.netAmount);
  const recordedSubcontractPayments = sum(subcontractInvoices, i => i.paidAmount ?? 0);
  return {
    actualRevenue, actualCost, grossProfit: actualRevenue - actualCost,
    profitMargin: margin(actualRevenue, actualCost),
    poCost, subcontractorCosts, expensesCost,
    openPurchaseCommitments, pendingPurchaseRequests,
    certifiedNetReceivable, recordedCollections,
    remainingCertifiedReceivable: certifiedNetReceivable - recordedCollections,
    certifiedNetSubcontractPayable, recordedSubcontractPayments,
    remainingCertifiedSubcontractPayable: certifiedNetSubcontractPayable - recordedSubcontractPayments,
  };
}
