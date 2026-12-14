const assert = require('node:assert/strict');
const test = require('node:test');
const {
  amountToCents,
  calculateInvoiceAmounts,
  invoiceStatusFromTotals,
} = require('./billing-domain');

test('calculates invoice item totals and explicit discount and tax without float drift', () => {
  const amounts = calculateInvoiceAmounts([
    { itemType: 'consultation', description: 'Consultation', quantity: 1, unitPrice: 125.5 },
    { itemType: 'medicine', description: 'Medicine', quantity: 2.5, unitPrice: 10.1 },
  ], 5, 2.75);

  assert.deepEqual(amounts, {
    items: [
      { itemType: 'consultation', description: 'Consultation', quantity: 1, unitPrice: 125.5, totalPrice: 125.5 },
      { itemType: 'medicine', description: 'Medicine', quantity: 2.5, unitPrice: 10.1, totalPrice: 25.25 },
    ],
    subtotal: 150.75,
    discount: 5,
    tax: 2.75,
    total: 148.5,
  });
});

test('rejects invalid quantities, excessive precision, and discounts above subtotal', () => {
  assert.throws(() => amountToCents(1.001), RangeError);
  assert.throws(() => calculateInvoiceAmounts([], 0, 0), RangeError);
  assert.throws(() => calculateInvoiceAmounts([
    { quantity: 0, unitPrice: 5, itemType: 'service', description: 'Invalid' },
  ], 0, 0), RangeError);
  assert.throws(() => calculateInvoiceAmounts([
    { quantity: 1, unitPrice: 5, itemType: 'service', description: 'Visit' },
  ], 5.01, 0), RangeError);
});

test('derives invoice state from successful payments and refunds', () => {
  assert.equal(invoiceStatusFromTotals(10000, 0, 0), 'issued');
  assert.equal(invoiceStatusFromTotals(10000, 5000, 0), 'partially_paid');
  assert.equal(invoiceStatusFromTotals(10000, 10000, 0), 'paid');
  assert.equal(invoiceStatusFromTotals(10000, 10000, 2500), 'paid');
  assert.equal(invoiceStatusFromTotals(10000, 5000, 1000), 'partially_paid');
  assert.equal(invoiceStatusFromTotals(10000, 10000, 10000), 'refunded');
});
