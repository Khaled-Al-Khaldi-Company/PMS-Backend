import { calculateFinancialPosition } from './financial-position';

describe('calculateFinancialPosition', () => {
  it('separates certified work, delivered purchases, approved commitments and settlements', () => {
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
      {status: 'DELIVERED', totalAmount: 100, netAmount: 115},
      {status: 'APPROVED', totalAmount: 200, netAmount: 230},
      {status: 'PENDING', totalAmount: 50, netAmount: 57.5},
      {status: 'CANCELLED', totalAmount: 999, netAmount: 999},
    ], [
      {status: 'APPROVED', amount: 25},
      {status: 'PENDING', amount: 600},
      {status: 'REJECTED', amount: 400},
    ]);
    expect(result).toMatchObject({
      actualRevenue: 1200, actualCost: 425, grossProfit: 775,
      poCost: 100, subcontractorCosts: 300, expensesCost: 25,
      openPurchaseCommitments: 200, pendingPurchaseRequests: 50,
      certifiedNetReceivable: 1265, recordedCollections: 630,
      remainingCertifiedReceivable: 635,
      certifiedNetSubcontractPayable: 310, recordedSubcontractPayments: 100,
      remainingCertifiedSubcontractPayable: 210,
    });
    expect(result.profitMargin).toBeCloseTo(64.5833, 3);
  });

  it('returns a defined zero margin for no revenue and keeps incurred cost visible', () => {
    const result = calculateFinancialPosition([], [], [{status: 'APPROVED', amount: 50}]);
    expect(result.grossProfit).toBe(-50);
    expect(result.profitMargin).toBe(0);
  });
});
