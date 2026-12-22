import assert from 'node:assert/strict';
import test from 'node:test';

import {getPayableTotalValue} from '../../views/js/runtime/opc-pay-amount.mjs';

test('uses the tax-included total when the customer group displays prices without tax', () => {
  const totals = {
    total: {amount: 36, value: '€36.00'},
    total_including_tax: {amount: 43.2, value: '€43.20'},
    total_excluding_tax: {amount: 36, value: '€36.00'},
  };

  assert.equal(getPayableTotalValue(totals), '€43.20');
});

test('uses the tax-included total when the customer group displays prices with tax', () => {
  const totals = {
    total: {amount: 43.2, value: '€43.20'},
    total_including_tax: {amount: 43.2, value: '€43.20'},
  };

  assert.equal(getPayableTotalValue(totals), '€43.20');
});

test('falls back to the total when the tax-included total is missing', () => {
  assert.equal(getPayableTotalValue({total: {value: '€10.00'}}), '€10.00');
});

test('returns an empty string without usable totals', () => {
  assert.equal(getPayableTotalValue(null), '');
  assert.equal(getPayableTotalValue(undefined), '');
  assert.equal(getPayableTotalValue({}), '');
  assert.equal(getPayableTotalValue('€10.00'), '');
});
