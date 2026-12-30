import assert from 'node:assert/strict';
import test from 'node:test';

import {releaseSameAddressDisabling} from '../../views/js/runtime/address/opc-same-address-state.mjs';

const FIELDS_SELECTOR = '#opc-billing-address-fields';
const ATTRIBUTE = 'data-opc-disabled-by-same-address';

function billingControl({inlineForm = null} = {}) {
  const attributes = new Set([ATTRIBUTE]);

  return {
    disabled: true,
    hasAttribute: (name) => attributes.has(name),
    removeAttribute: (name) => attributes.delete(name),
    closest(selector) {
      assert.equal(selector, FIELDS_SELECTOR);

      return inlineForm && {classList: {contains: (name) => name === 'd-none' && inlineForm === 'hidden'}};
    },
  };
}

function release(control) {
  releaseSameAddressDisabling(control, ATTRIBUTE, FIELDS_SELECTOR);

  return control;
}

test('a field of the hidden inline billing form stays disabled, so it is neither validated nor posted', () => {
  const control = release(billingControl({inlineForm: 'hidden'}));

  assert.equal(control.disabled, true);
  assert.equal(control.hasAttribute(ATTRIBUTE), false);
});

test('a field of the visible inline billing form is enabled again', () => {
  assert.equal(release(billingControl({inlineForm: 'visible'})).disabled, false);
});

test('a saved billing address radio is enabled again', () => {
  assert.equal(release(billingControl()).disabled, false);
});

test('a control disabled for another reason is left alone', () => {
  const control = billingControl();
  control.removeAttribute(ATTRIBUTE);

  assert.equal(release(control).disabled, true);
});
