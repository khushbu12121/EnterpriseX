// Controlled fault injection — used ONLY by tests and the admin Incident Lab to prove
// that multi-step workflows roll back atomically. Never enabled by default.
export const faults = {
  failJournalPostingFor: new Set<string>(), // e.g. 'GOODS_RECEIPT'
};
