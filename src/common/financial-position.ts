/**
 * Operational reporting, not statutory accounting. Material receipts are valued
 * at PO price, before VAT; receipt value is not consumption or supplier expense.
 */
type Invoice = { status: string; contract?: { type: string } | null; grossAmount: number; netAmount: number; paidAmount?: number };
type PurchaseLine = { materialId: string; quantity: number; unitPrice: number };
type Receipt = { id: string; materialId: string; type: string; quantity: number; date: Date };
type Purchase = { status: string; totalAmount: number; netAmount: number; items: PurchaseLine[]; materialTransactions: Receipt[] };
type Expense = { status: string; amount: number };
type Period = { from?: Date; until?: Date }; // inclusive start, exclusive end

const amount = (value: number | undefined): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};
export const isCertified = (i: Invoice) => ['CERTIFIED', 'PAID'].includes(i.status);
export const isRevenue = (i: Invoice) => isCertified(i) && i.contract?.type === 'MAIN_CONTRACT';
export const isSubcontractCost = (i: Invoice) => isCertified(i) && i.contract?.type === 'SUBCONTRACT';
export const isApprovedExpense = (e: Expense) => e.status === 'APPROVED';
const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + amount(value(row)), 0);
export const margin = (revenue: number, cost: number) => revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0;
const approvedPO = (p: Purchase) => ['APPROVED', 'COMPLETED', 'DELIVERED'].includes(p.status);
export const purchaseFinancialInclude = { items: true, materialTransactions: { where: { type: 'RECEIPT' } } } as const;

export function valuePurchaseReceipts(po: Purchase, period: Period = {}) {
  // Receipts identify the material rather than individual PO lines. Value at
  // weighted average of same-material ordered lines; flag multiple prices.
  const lines = new Map<string, { ordered: number; value: number; prices: Set<number> }>();
  for (const line of po.items) {
    if (line.quantity <= 0 || !Number.isFinite(line.quantity) || !Number.isFinite(line.unitPrice) || line.unitPrice < 0) continue;
    const prev = lines.get(line.materialId) ?? { ordered: 0, value: 0, prices: new Set<number>() };
    prev.ordered += line.quantity;
    prev.value += line.quantity * line.unitPrice;
    prev.prices.add(line.unitPrice);
    lines.set(line.materialId, prev);
  }
  const received = new Map<string, number>();
  let unmatchedReceipts = 0;
  let overReceiptCount = 0;
  let unapprovedReceiptCount = 0;
  let receivedValue = 0;
  const receiptRows: { id: string; date: Date; quantity: number; value: number }[] = [];
  const sorted = po.materialTransactions.filter(r => r.type === 'RECEIPT').slice()
    .sort((a, b) => +new Date(a.date) - +new Date(b.date) || a.id.localeCompare(b.id));
  for (const r of sorted) {
    const date = new Date(r.date);
    const line = lines.get(r.materialId);
    if (!line || !Number.isFinite(r.quantity) || r.quantity <= 0 || !Number.isFinite(+date)) {
      unmatchedReceipts++;
      continue;
    }
    if (!approvedPO(po)) unapprovedReceiptCount++;
    const previous = received.get(r.materialId) ?? 0;
    // Never count quantities beyond the PO. Flag them for reconciliation.
    const accepted = Math.max(0, Math.min(r.quantity, line.ordered - previous));
    if (r.quantity - accepted > 1e-8) overReceiptCount++;
    received.set(r.materialId, previous + accepted);
    const value = accepted * line.value / line.ordered;
    receivedValue += value;
    if ((!period.from || date >= period.from) && (!period.until || date < period.until)) {
      if (accepted > 0) receiptRows.push({ id: r.id, date, quantity: accepted, value });
    }
  }
  const complete = lines.size > 0 && [...lines].every(([id, l]) => (received.get(id) ?? 0) >= l.ordered - 1e-8);
  const orderedValue = [...lines.values()].reduce((total, l) => total + l.value, 0);
  const hasDataGap = ['COMPLETED', 'DELIVERED'].includes(po.status) && !complete;
  return {
    receiptRows, receivedValue, complete,
    openCommitment: approvedPO(po) ? Math.max(0, orderedValue - receivedValue) : 0,
    reviewRequired: hasDataGap || po.items.length === 0 || Math.abs(orderedValue - po.totalAmount) > 0.01 ||
      unmatchedReceipts > 0 || overReceiptCount > 0 || unapprovedReceiptCount > 0 ||
      [...lines.values()].some(l => l.prices.size > 1),
  };
}

export function calculateFinancialPosition(invoices: Invoice[], purchases: Purchase[], expenses: Expense[], period: Period = {}) {
  const revenueInvoices = invoices.filter(isRevenue);
  const subcontractInvoices = invoices.filter(isSubcontractCost);
  const approvedExpenses = expenses.filter(isApprovedExpense);
  const purchaseValuations = purchases.map(po => valuePurchaseReceipts(po, period));
  const actualRevenue = sum(revenueInvoices, i => i.grossAmount);
  const subcontractorCosts = sum(subcontractInvoices, i => i.grossAmount);
  const poCost = sum(purchaseValuations, p => sum(p.receiptRows, r => r.value));
  const expensesCost = sum(approvedExpenses, e => e.amount);
  const actualCost = poCost + subcontractorCosts + expensesCost;
  // Commitments are a current snapshot, NOT the historical month movement.
  const openPurchaseCommitments = sum(purchaseValuations, p => p.openCommitment);
  const pendingPurchaseRequests = sum(purchases.filter(p => p.status === 'PENDING'), p => p.totalAmount);
  const purchaseReviewCount = purchaseValuations.filter(p => p.reviewRequired).length;
  const certifiedNetReceivable = sum(revenueInvoices, i => i.netAmount);
  const recordedCollections = sum(revenueInvoices, i => i.paidAmount ?? 0);
  const certifiedNetSubcontractPayable = sum(subcontractInvoices, i => i.netAmount);
  const recordedSubcontractPayments = sum(subcontractInvoices, i => i.paidAmount ?? 0);
  return {
    actualRevenue, actualCost, grossProfit: actualRevenue - actualCost,
    profitMargin: margin(actualRevenue, actualCost),
    poCost, subcontractorCosts, expensesCost,
    openPurchaseCommitments, pendingPurchaseRequests, purchaseReviewCount,
    certifiedNetReceivable, recordedCollections,
    remainingCertifiedReceivable: certifiedNetReceivable - recordedCollections,
    certifiedNetSubcontractPayable, recordedSubcontractPayments,
    remainingCertifiedSubcontractPayable: certifiedNetSubcontractPayable - recordedSubcontractPayments,
  };
}
