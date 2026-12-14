const MAX_AMOUNT_CENTS = 999999999999n;

function amountToCents(amount) {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError('Amounts must be finite and non-negative.');
  }
  const cents = Math.round(amount * 100);
  if (Math.abs(amount * 100 - cents) > 1e-7 || cents > Number(MAX_AMOUNT_CENTS)) {
    throw new RangeError('Amounts must use at most two decimal places and fit the invoice amount limit.');
  }
  return BigInt(cents);
}

function calculateInvoiceAmounts(items, discount, tax) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new RangeError('An invoice must contain at least one item.');
  }
  let subtotalCents = 0n;
  const calculatedItems = items.map((item) => {
    if (!Number.isFinite(item.quantity) || item.quantity <= 0 ||
        Math.abs(item.quantity * 1000 - Math.round(item.quantity * 1000)) > 1e-7) {
      throw new RangeError('Quantities must be positive and use at most three decimal places.');
    }
    const quantityMilli = BigInt(Math.round(item.quantity * 1000));
    const unitPriceCents = amountToCents(item.unitPrice);
    const totalCents = (quantityMilli * unitPriceCents + 500n) / 1000n;
    if (totalCents > MAX_AMOUNT_CENTS) {
      throw new RangeError('An invoice item exceeds the invoice amount limit.');
    }
    subtotalCents += totalCents;
    return {
      ...item,
      unitPrice: Number(unitPriceCents) / 100,
      totalPrice: Number(totalCents) / 100,
    };
  });

  const discountCents = amountToCents(discount);
  const taxCents = amountToCents(tax);
  if (subtotalCents > MAX_AMOUNT_CENTS || discountCents > subtotalCents) {
    throw new RangeError('Discount cannot exceed the invoice subtotal.');
  }
  const totalCents = subtotalCents - discountCents + taxCents;
  if (totalCents > MAX_AMOUNT_CENTS) {
    throw new RangeError('The invoice total exceeds the invoice amount limit.');
  }
  return {
    items: calculatedItems,
    subtotal: Number(subtotalCents) / 100,
    discount: Number(discountCents) / 100,
    tax: Number(taxCents) / 100,
    total: Number(totalCents) / 100,
  };
}

function invoiceStatusFromTotals(totalCents, paidCents, refundedCents) {
  const total = BigInt(totalCents);
  const paid = BigInt(paidCents);
  const refunded = BigInt(refundedCents);
  if (paid > 0n && refunded >= paid) return 'refunded';
  if (paid >= total && paid > 0n) return 'paid';
  if (paid > 0n) return 'partially_paid';
  return 'issued';
}

module.exports = { amountToCents, calculateInvoiceAmounts, invoiceStatusFromTotals };
