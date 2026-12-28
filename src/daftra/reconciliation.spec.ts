import { compareDocument, ExpectedDocument } from './reconciliation';
const expected: ExpectedDocument = { reference: 'PMS-1', externalId: '42', kind: 'ESTIMATE', localTotal: 115, partyId: '7' };
const estimate = { id: '42', type: 3, summary_total: '115.00', client_id: 7, currency_code: 'SAR', payment_status: 2 };
describe('Daftra document reconciliation', () => {
  it('matches amount without verifying payment', () => expect(compareDocument(expected, { Estimate: estimate })).toMatchObject({ status: 'MATCHED_AMOUNT', difference: 0, paymentVerified: false }));
  it('identifies positive and negative differences', () => {
    expect(compareDocument(expected, { Estimate: { ...estimate, summary_total: 120 } })).toMatchObject({ status: 'DIFFERENCE', difference: 5 });
    expect(compareDocument(expected, { Estimate: { ...estimate, summary_total: 110 } })).toMatchObject({ status: 'DIFFERENCE', difference: -5 });
  });
  it('never infers a missing total or trusts a different identity', () => {
    expect(compareDocument(expected, { Estimate: { ...estimate, summary_total: null } }).reason).toBe('TOTAL');
    expect(compareDocument(expected, { Estimate: { ...estimate, id: 43 } }).reason).toBe('IDENTITY');
  });
  it('requires party and currency and flags deferred deductions', () => {
    expect(compareDocument(expected, { Estimate: { ...estimate, client_id: 8 } }).reason).toBe('PARTY');
    expect(compareDocument(expected, { Estimate: { ...estimate, currency_code: 'USD' } }).reason).toBe('CURRENCY');
    expect(compareDocument({ ...expected, deferred: true }, { Estimate: estimate }).reason).toBe('DEFERRED');
  });
  it('matches purchase order only by its own identity and type', () => {
    const po = { ...expected, kind: 'PURCHASE_ORDER' as const };
    expect(compareDocument(po, { PurchaseOrder: { ...estimate, type: 13, supplier_id: 7 } }).status).toBe('MATCHED_AMOUNT');
    expect(compareDocument(po, { PurchaseOrder: estimate }).reason).toBe('TYPE');
  });
});
