import { calculateFinancialPosition, valuePurchaseReceipts } from './financial-position';
const receipt = (id: string, quantity: number, date: string) => ({ id, materialId: 'm', type: 'RECEIPT', quantity, date: new Date(date) });
const po = (status: string, quantity: number, unitPrice: number, materialTransactions: ReturnType<typeof receipt>[] = []) => ({
  status, totalAmount: quantity * unitPrice, netAmount: quantity * unitPrice * 1.15,
  items: [{ materialId: 'm', quantity, unitPrice }], materialTransactions,
});
describe('operational financial position', () => {
  it('separates certified work, partial receipts, outstanding commitments and recorded payments', () => {
    const invoice = (type: string, status: string, grossAmount: number, netAmount: number, paidAmount = 0) =>
      ({ contract: { type }, status, grossAmount, netAmount, paidAmount });
    const result = calculateFinancialPosition([
      invoice('MAIN_CONTRACT', 'CERTIFIED', 1000, 1035, 400),
      invoice('MAIN_CONTRACT', 'PAID', 200, 230, 230),
      invoice('MAIN_CONTRACT', 'DRAFT', 9000, 9000),
      invoice('SUBCONTRACT', 'CERTIFIED', 300, 310, 100),
      invoice('SUBCONTRACT', 'DRAFT', 8000, 8000),
      invoice('UNKNOWN', 'CERTIFIED', 7000, 7000),
    ], [
      po('COMPLETED', 10, 10, [receipt('1', 10, '2026-10-01')]),
      po('APPROVED', 20, 10, [receipt('2', 5, '2026-11-01')]),
      po('PENDING', 5, 10), po('CANCELLED', 1, 999),
    ], [{status:'APPROVED',amount:25}, {status:'PENDING',amount:600}, {status:'REJECTED',amount:400}]);
    expect(result).toMatchObject({
      actualRevenue:1200, actualCost:475, grossProfit:725,
      poCost:150, subcontractorCosts:300, expensesCost:25, openPurchaseCommitments:150,
      pendingPurchaseRequests:50, purchaseReviewCount:0,
      certifiedNetReceivable:1265, recordedCollections:630, remainingCertifiedReceivable:635,
      certifiedNetSubcontractPayable:310, recordedSubcontractPayments:100,
      remainingCertifiedSubcontractPayable:210,
    });
  });
  it('reports receipts on movement date and does not count an excessive receipt twice', () => {
    const p = po('COMPLETED', 10, 5, [receipt('1', 4, '2026-10-01'), receipt('2', 9, '2026-11-01')]);
    const r = valuePurchaseReceipts(p, {from:new Date('2026-11-01'), until:new Date('2026-12-01')});
    expect(r.receiptRows[0].value).toBe(30);
    expect(r.receivedValue).toBe(50);
    expect(r.reviewRequired).toBe(true);
    expect(r.openCommitment).toBe(0);
  });
  it('flags a completed order without receipts instead of inventing a cost', () => {
    const r = valuePurchaseReceipts(po('COMPLETED', 10, 5));
    expect(r.receivedValue).toBe(0);
    expect(r.reviewRequired).toBe(true);
    expect(r.openCommitment).toBe(50);
  });
  it('uses a weighted PO price where receipt cannot identify an individual line and flags ambiguity', () => {
    const p = {...po('APPROVED', 10, 5, [receipt('1', 5, '2026-10-01')]), totalAmount:70, items:[{materialId:'m',quantity:5,unitPrice:4},{materialId:'m',quantity:5,unitPrice:10}]};
    expect(valuePurchaseReceipts(p)).toMatchObject({receivedValue:35, openCommitment:35, reviewRequired:true});
  });
});
