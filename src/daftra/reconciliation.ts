export type DocumentKind = 'ESTIMATE' | 'PURCHASE_ORDER';
export interface ExpectedDocument {
  reference: string;
  externalId: string | null;
  kind: DocumentKind;
  localTotal: number;
  partyId: string | null;
  deferred?: boolean;
}
export function compareDocument(expected: ExpectedDocument, response: any) {
  const initial = { reference: expected.reference, externalId: expected.externalId, kind: expected.kind,
    localTotal: expected.localTotal, remoteTotal: null as number | null, difference: null as number | null,
    paymentVerified: false, status: 'REVIEW', reason: 'UNVERIFIED' };
  const key = expected.kind === 'ESTIMATE' ? 'Estimate' : 'PurchaseOrder';
  const node = response?.data?.[key] ?? response?.[key] ?? response?.data ?? response;
  if (!node || Array.isArray(node) || String(node.id ?? '') !== expected.externalId)
    return { ...initial, reason: 'IDENTITY' };
  const type = node.type;
  if (type != null && String(type) !== (expected.kind === 'ESTIMATE' ? '3' : '13'))
    return { ...initial, reason: 'TYPE' };
  if (type == null && !response?.[key] && !response?.data?.[key])
    return { ...initial, reason: 'TYPE' };
  const amount = node.summary_total ?? node.total_amount ?? node.total;
  const remoteTotal = amount !== undefined && amount !== null && String(amount).trim() !== '' && Number.isFinite(Number(amount)) ? Number(amount) : null;
  if (remoteTotal === null || !Number.isFinite(expected.localTotal)) return { ...initial, reason: 'TOTAL' };
  const difference = Math.round((remoteTotal - expected.localTotal) * 100) / 100;
  const party = expected.kind === 'ESTIMATE' ? node.client_id : node.supplier_id;
  if (!expected.partyId || party == null || String(party) !== expected.partyId)
    return { ...initial, remoteTotal, difference, reason: 'PARTY' };
  if (expected.deferred) return { ...initial, remoteTotal, difference, reason: 'DEFERRED' };
  const currency = node.currency_code ?? node.currency;
  if (typeof currency !== 'string' || currency.toUpperCase() !== 'SAR')
    return { ...initial, remoteTotal, difference, reason: 'CURRENCY' };
  return { ...initial, remoteTotal, difference, status: Math.abs(difference) <= 0.01 ? 'MATCHED_AMOUNT' : 'DIFFERENCE', reason: 'AMOUNT' };
}
