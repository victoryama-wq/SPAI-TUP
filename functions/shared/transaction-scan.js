'use strict';
const P = require('../security/policy');

// Integrity scans must finish before a caller may decide or write. Page within
// ONE transaction; never commit per page, return a prefix, or swallow read errors.
// This is a resource budget, not a business limit or a pagination API for the UI.
const PAGE_SIZE = 200;
const MAX_DOCUMENTS = 10000;
const MAX_BYTES = 32 * 1024 * 1024;
const budgets = new WeakMap();
async function scanTransaction(tx, query, {ordered = false} = {}) {
  let budget = budgets.get(tx);
  if (!budget) { budget = {documents: 0, bytes: 0}; budgets.set(tx, budget); }
  const orderedQuery = ordered ? query : query.orderBy('__name__');
  const docs = [];
  let cursor;
  for (;;) {
    const pageQuery = cursor ? orderedQuery.startAfter(cursor) : orderedQuery;
    const page = await tx.get(pageQuery.limit(PAGE_SIZE));
    for (const doc of page.docs) {
      budget.documents++;
      budget.bytes += Buffer.byteLength(JSON.stringify(doc.data(), (_key, value) =>
        value && typeof value.path === 'string' && typeof value.isEqual === 'function'
          ? {referencePath: value.path} : value), 'utf8');
      P.assert(budget.documents <= MAX_DOCUMENTS && budget.bytes <= MAX_BYTES,
        'INVENTARIO_EXCEDE_PRESUPUESTO: no se tomó una decisión con datos incompletos.',
        'resource-exhausted');
      docs.push(doc);
    }
    if (page.size < PAGE_SIZE) return {docs, size: docs.length};
    const next = page.docs[page.docs.length - 1];
    P.assert(next && next.ref.path !== cursor?.ref.path,
      'INVENTARIO_INCOMPLETO: el cursor no avanzó.', 'failed-precondition');
    cursor = next;
  }
}
module.exports = {scanTransaction, PAGE_SIZE, MAX_DOCUMENTS, MAX_BYTES};
