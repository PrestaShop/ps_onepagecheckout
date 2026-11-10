import {OPC_EVENTS} from './events';
import {emitAddressUpdate} from './address-events';
import OPC_SELECTORS from './selectors';
import {
  getConfiguredOpcMessage,
  getConfiguredOpcUrl,
  normalizeErrorEventResponse,
  setOpcRuntimePersistAddressDraft,
} from './runtime/opc-runtime';
import {updateButtonSpinner} from './runtime/form/opc-button-loader';

/**
 * Copyright since 2007 PrestaShop SA and Contributors
 * PrestaShop is an International Registered Trademark & Property of PrestaShop SA
 */
(function psOpcAddressModalRuntime() {
const $ = window.$ || window.jQuery;
const prestashop = window.prestashop || {};

if (!$) {
  return;
}

const MODAL_SELECTOR = OPC_SELECTORS.modals.address;
const SAVE_SELECTOR = '#submit-address-modal, .js-opc-save-address';
const COUNTRY_SELECTOR = '[name="id_country"], [name$="id_country"]';
const MODAL_FIELDS_CONTAINER_SELECTOR = '.js-opc-address-modal-fields';
const MODAL_SCOPES = MODAL_SELECTOR.split(',').map((selector) => selector.trim());
const SAVE_TARGETS = SAVE_SELECTOR.split(',').map((selector) => selector.trim());
const COUNTRY_TARGETS = COUNTRY_SELECTOR.split(',').map((selector) => selector.trim());
const MODAL_SAVE_SELECTOR = MODAL_SCOPES.flatMap((modalSelector) => {
  return SAVE_TARGETS.map((targetSelector) => `${modalSelector} ${targetSelector}`);
}).join(', ');
const MODAL_COUNTRY_SELECTOR = MODAL_SCOPES.flatMap((modalSelector) => {
  return COUNTRY_TARGETS.map((targetSelector) => `${modalSelector} ${targetSelector}`);
}).join(', ');
const MODAL_FIELD_SELECTOR = MODAL_SCOPES.flatMap((modalSelector) => {
  return ['input', 'select', 'textarea'].map((fieldSelector) => `${modalSelector} ${fieldSelector}`);
}).join(', ');
const SAVE_ATTEMPTED_ATTRIBUTE = 'data-opc-save-attempted';
const SAVE_SPINNER_SELECTOR = '[data-opc-address-save-spinner]';
const FIELD_ERROR_ATTRIBUTE = 'data-opc-field-error';
const URL_KEYS = {
  addressesList: 'addressesList',
  addressModal: 'addressModal',
  saveAddress: 'saveAddress',
  deleteAddress: 'deleteAddress',
  addressForm: 'addressForm',
};
const OPC_ADDRESSES_SECTION_SELECTOR = OPC_SELECTORS.opc.addressesSection;
const DELIVERY_SECTION_SELECTOR = OPC_SELECTORS.opc.deliverySection;
const DELIVERY_FIELDS_SELECTOR = OPC_SELECTORS.opc.deliveryFields;
const BILLING_SECTION_SELECTOR = OPC_SELECTORS.opc.billingSection;
const BILLING_FIELDS_SELECTOR = OPC_SELECTORS.opc.billingFields;
const DISABLED_BY_SAME_ADDRESS_ATTRIBUTE = 'data-opc-disabled-by-same-address';
const SERVER_MANAGED_FIELDS = new Set([
  'id_country',
  'invoice_id_country',
  'id_state',
  'invoice_id_state',
  'use_same_address',
]);
const NON_PRESERVABLE_FIELD_TYPES = new Set(['hidden', 'file', 'submit', 'button', 'image', 'reset']);

const ADDRESS_FIELDS = [
  'id_address',
  'alias',
  'firstname',
  'lastname',
  'company',
  'vat_number',
  'address1',
  'address2',
  'city',
  'postcode',
  'id_state',
  'id_country',
  'phone',
];
const FIELD_ERROR_CLASS = 'js-opc-field-error';
const GLOBAL_ERROR_CLASS = 'js-opc-address-modal-error';
const DELETE_CONFIRM_MODAL_ID = 'opc-delete-address-confirm-modal';
const RESTORE_SELECTION_ID_ATTRIBUTE = 'data-opc-restore-address-id';
const RESTORE_SELECTION_RADIO_NAME_ATTRIBUTE = 'data-opc-restore-radio-name';
const SKIP_RESTORE_SELECTION_ATTRIBUTE = 'data-opc-skip-restore-selection';
const MODAL_ACTIVE_DATA_KEY = 'opcModalActive';
const ADDRESS_LIST_CONFIG = {
  delivery: {
    listSelector: OPC_SELECTORS.opc.deliveryList,
    loaderTemplateSelector: '#opc-delivery-address-loader',
    errorTemplateSelector: '#opc-delivery-address-error',
  },
  billing: {
    listSelector: OPC_SELECTORS.opc.billingList,
    loaderTemplateSelector: '#opc-billing-address-loader',
    errorTemplateSelector: '#opc-billing-address-error',
  },
};
let pendingAddressListRefreshOptions = null;
let addressListGeneration = 0;

function emitHandleError(eventType, response, fallbackMessage = '') {
  prestashop.emit('handleError', {
    eventType,
    resp: normalizeErrorEventResponse(response, fallbackMessage),
  });
}

function isNonSubmittableField($field) {
  return $field.is(':button, [type="button"], [type="submit"], [type="reset"], [type="image"], [type="file"]');
}

function getFieldType($field) {
  return String($field.prop('type') || '').toLowerCase();
}

function isServerManagedField(name) {
  return !name || SERVER_MANAGED_FIELDS.has(name);
}

function isClientPreservableField(name, $field) {
  if (isServerManagedField(name)) {
    return false;
  }

  return !NON_PRESERVABLE_FIELD_TYPES.has(getFieldType($field));
}

function preserveFieldValue(preservedFields, name, $field) {
  const type = getFieldType($field);

  if (type === 'checkbox') {
    if (!Array.isArray(preservedFields[name])) {
      preservedFields[name] = [];
    }

    if ($field.is(':checked')) {
      preservedFields[name].push(String($field.val()));
    }

    return;
  }

  if (type === 'radio') {
    if ($field.is(':checked')) {
      preservedFields[name] = String($field.val());
    }

    return;
  }

  preservedFields[name] = $field.val();
}

function restoreFieldValue($field, preservedValue) {
  const type = getFieldType($field);

  if (typeof preservedValue === 'undefined') {
    return;
  }

  if (type === 'checkbox') {
    const checkedValues = Array.isArray(preservedValue) ? preservedValue : [];
    $field.prop('checked', checkedValues.includes(String($field.val())));

    return;
  }

  if (type === 'radio') {
    $field.prop('checked', String($field.val()) === String(preservedValue));

    return;
  }

  $field.val(preservedValue);
}

function preserveAddressesSectionFields($addressForm, $scope) {
  const preservedFields = Object.create(null);
  const $root = $scope && $scope.length ? $scope : $addressForm;

  $root.find('input, select, textarea').each((_, field) => {
    const $field = $(field);
    const name = String($field.prop('name') || '');

    if (!isClientPreservableField(name, $field)) {
      return;
    }

    preserveFieldValue(preservedFields, name, $field);
  });

  return preservedFields;
}

function restoreAddressesSectionFields($addressForm, preservedFields) {
  $addressForm.find('input, select, textarea').each((_, field) => {
    const $field = $(field);
    const name = String($field.prop('name') || '');

    if (!isClientPreservableField(name, $field)) {
      return;
    }

    restoreFieldValue($field, preservedFields[name]);
  });
}

function setModalFieldsDisabled($modal, disabled) {
  $modal.find('input, select, textarea').each((_, field) => {
    const $field = $(field);

    if ($field.is('[type="hidden"]') || isNonSubmittableField($field)) {
      return;
    }

    $field.prop('disabled', disabled);
  });
}

function disableClosedModalFields() {
  $(MODAL_SELECTOR).each((_, modal) => {
    const $modal = $(modal);

    if (!$modal.hasClass('show')) {
      setModalFieldsDisabled($modal, true);
    }
  });
}

function retriggerCheckoutValidation() {
  const form = document.querySelector(OPC_SELECTORS.opc.checkout);

  if (!form) {
    return;
  }

  form.dispatchEvent(new Event('change', {bubbles: true}));
}

function getModalField($modal, fieldName) {
  const $exactField = $modal.find(`[name="${fieldName}"]`).first();
  if ($exactField.length) {
    return $exactField;
  }

  return $modal.find(`[name$="${fieldName}"]`).first();
}

function getAddressSection($addressForm, sectionSelector, fieldsSelector) {
  const $fields = $addressForm.find(fieldsSelector).first();
  if ($fields.length) {
    return $fields;
  }

  return $addressForm.find(sectionSelector).first();
}

function getAddressSectionFieldValue($addressForm, sectionSelector, fieldsSelector, fieldName) {
  const $section = getAddressSection($addressForm, sectionSelector, fieldsSelector);
  if (!$section.length) {
    return '';
  }

  const $field = $section.find(`[name="${fieldName}"]`).first();
  if (!$field.length) {
    return '';
  }

  return String($field.val() || '');
}

function setAddressSectionFieldValue($addressForm, sectionSelector, fieldsSelector, fieldName, value) {
  if (typeof value === 'undefined' || value === null || String(value) === '') {
    return;
  }

  const $section = getAddressSection($addressForm, sectionSelector, fieldsSelector);
  if (!$section.length) {
    return;
  }

  const $field = $section.find(`[name="${fieldName}"]`).first();
  if (!$field.length) {
    return;
  }

  $field.val(String(value));
}

function getUseSameAddressField($scope) {
  return $scope.find(OPC_SELECTORS.opc.useSameAddress).first();
}

function getUseSameAddressState($scope) {
  const $field = getUseSameAddressField($scope);

  if (!$field.length) {
    return false;
  }

  return $field.is(':checked');
}

function setUseSameAddressState($scope, useSameAddress) {
  getUseSameAddressField($scope).prop('checked', useSameAddress);
}

function syncBillingSectionConstraints($addressForm, useSameAddress) {
  const $billingSection = $addressForm.find(BILLING_SECTION_SELECTOR).first();

  if (!$billingSection.length) {
    return;
  }

  $billingSection.toggle(!useSameAddress);

  $billingSection.find('input, select, textarea').each((_, field) => {
    const $field = $(field);

    if (useSameAddress) {
      if (!$field.prop('disabled')) {
        $field.attr(DISABLED_BY_SAME_ADDRESS_ATTRIBUTE, '1');
        $field.prop('disabled', true);
      }

      return;
    }

    if ($field.attr(DISABLED_BY_SAME_ADDRESS_ATTRIBUTE) === '1') {
      $field.prop('disabled', false);
      $field.removeAttr(DISABLED_BY_SAME_ADDRESS_ATTRIBUTE);
    }
  });
}

function resetModalFields($modal) {
  const knownFields = new Set(ADDRESS_FIELDS);

  ADDRESS_FIELDS.forEach((fieldName) => {
    if (fieldName === 'id_address') {
      getModalField($modal, fieldName).val('');

      return;
    }

    const $field = getModalField($modal, fieldName);
    if (!$field.length) {
      return;
    }

    $field.val('');
  });


  $modal.find('input, select, textarea').each((_, field) => {
    const $field = $(field);
    const name = String($field.attr('name') || '');

    if (!name || knownFields.has(name) || isServerManagedField(name)) {
      return;
    }

    const type = getFieldType($field);

    if (type === 'hidden' || NON_PRESERVABLE_FIELD_TYPES.has(type)) {
      return;
    }

    if (type === 'checkbox' || type === 'radio') {
      $field.prop('checked', false);

      return;
    }

    $field.val('');
  });
}

function clearValidationErrors($modal) {
  $modal.find(`.${FIELD_ERROR_CLASS}`).remove();
  $modal.find(`.${GLOBAL_ERROR_CLASS}`).remove();
  $modal.find(`[${FIELD_ERROR_ATTRIBUTE}="1"]`).removeAttr(FIELD_ERROR_ATTRIBUTE);
  $modal.find('.is-invalid').removeClass('is-invalid');
}

function isVisibleModalField(field) {
  if (!(field instanceof HTMLElement)) {
    return false;
  }

  const computedStyle = window.getComputedStyle(field);

  return computedStyle.display !== 'none'
    && computedStyle.visibility !== 'hidden'
    && field.getClientRects().length > 0;
}

function isModalFieldValid(field) {
  if (
    !(field instanceof HTMLInputElement)
    && !(field instanceof HTMLSelectElement)
    && !(field instanceof HTMLTextAreaElement)
  ) {
    return true;
  }

  if (field.disabled || !isVisibleModalField(field)) {
    return true;
  }

  if (!field.checkValidity()) {
    return false;
  }

  // checkValidity() ignores minLength/maxLength for values set programmatically (e.g. restored
  // after a country re-render), because the HTML "dirty value" flag is only set by user typing.
  // Enforce them manually so a value that is too short/long for the newly selected country
  // reports the same error before any failed save round-trip.
  const value = String(field.value || '');
  if (value !== '') {
    const minLength = parseInt(field.getAttribute('minlength') || '', 10);
    if (!Number.isNaN(minLength) && value.length < minLength) {
      return false;
    }

    const maxLength = parseInt(field.getAttribute('maxlength') || '', 10);
    if (!Number.isNaN(maxLength) && value.length > maxLength) {
      return false;
    }
  }

  return true;
}

function isModalFormValid($modal) {
  return $modal
    .find('input, select, textarea')
    .toArray()
    .every((field) => isModalFieldValid(field));
}

function isModalRefreshPending($modal) {
  return Boolean($modal.data('opcRefreshPending'));
}

// A refresh that failed leaves the field set on the previous country while the select shows the
// new one; keep Save blocked until a later refresh succeeds (or the modal is reopened).
function isModalRefreshFailed($modal) {
  return Boolean($modal.data('opcRefreshFailed'));
}

function isModalSavePending($modal) {
  return Boolean($modal.data('opcSavePending'));
}

function setModalSaveButtonsState($buttons, disabled, loading) {
  $buttons.prop('disabled', disabled);
  $buttons.each((_, button) => updateButtonSpinner(button, SAVE_SPINNER_SELECTOR, loading));
}

// Mirrors the guest "Pay" form: flag invalid fields with `is-invalid` so
// the customer sees which fields block Save before the backend request.
function markModalFieldsValidity($modal) {
  $modal.find('input, select, textarea').each((_, field) => {
    if (
      !(field instanceof HTMLInputElement)
      && !(field instanceof HTMLSelectElement)
      && !(field instanceof HTMLTextAreaElement)
    ) {
      return;
    }

    const $field = $(field);
    if (field.disabled || !isVisibleModalField(field)) {
      $field.removeClass('is-invalid');
      $field.removeAttr(FIELD_ERROR_ATTRIBUTE);

      return;
    }

    if ($field.attr(FIELD_ERROR_ATTRIBUTE) === '1') {
      $field.addClass('is-invalid');

      return;
    }

    $field.toggleClass('is-invalid', !isModalFieldValid(field));
  });
}

function reportModalFirstInvalidField($modal) {
  const invalidField = $modal.find('input, select, textarea').toArray().find((field) => (
    (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)
    && !field.disabled
    && isVisibleModalField(field)
    && !isModalFieldValid(field)
  ));

  if (!invalidField) {
    return;
  }

  // Native bubble for browser-enforced constraints (e.g. empty required); fall back to focus
  // for values the browser passes but the manual length check rejects.
  if (typeof invalidField.reportValidity === 'function' && !invalidField.checkValidity()) {
    invalidField.reportValidity();

    return;
  }

  $(invalidField).trigger('focus');
}

function updateModalSaveState($modal) {
  const $saveButtons = $modal.find(SAVE_SELECTOR);

  if (!$saveButtons.length) {
    return;
  }

  const modalElement = $modal.get(0);
  const isOpen = modalElement instanceof HTMLElement && $modal.hasClass('show');
  if (!isOpen) {
    setModalSaveButtonsState($saveButtons, true, false);

    return;
  }

  // Keep Save unavailable only while the modal cannot safely submit.
  // Field errors are shown on click, before the backend request.
  const isLoading = isModalSavePending($modal);
  const isBlocked = isLoading || isModalRefreshPending($modal) || isModalRefreshFailed($modal);
  setModalSaveButtonsState($saveButtons, isBlocked, isLoading);

  // After a save attempt, keep the invalid-field highlights in sync as the customer edits.
  if ($modal.attr(SAVE_ATTEMPTED_ATTRIBUTE) === '1') {
    markModalFieldsValidity($modal);
  }
}

function updateModalTitle($modal, type) {
  const $title = $modal.find('.modal-header h2').first();

  if (!$title.length) {
    return;
  }

  const nextTitle = type === 'edit'
    ? String($modal.attr('data-title-edit') || '')
    : String($modal.attr('data-title-new') || '');

  if (nextTitle !== '') {
    $title.text(nextTitle);
  }
}

function populateForm($modal, address) {
  if (!address || typeof address !== 'object') {
    return;
  }

  Object.keys(address).forEach((fieldName) => {
    const value = typeof address[fieldName] === 'undefined' ? '' : address[fieldName];
    const $field = getModalField($modal, fieldName);

    if (!$field.length) {
      return;
    }

    $field.val(value);
  });
}

function getAddressFromTrigger($trigger) {
  const jsonAttr = $trigger.attr('data-address');
  let address = {};

  if (typeof jsonAttr === 'string' && jsonAttr !== '') {
    try {
      const parsed = JSON.parse(jsonAttr);

      if (parsed && typeof parsed === 'object') {
        address = parsed;

        // Remove text-based labels to prevent conflicts with ID fields when using partial selectors (name$="")
        const keysToExclude = ['country', 'state'];
        keysToExclude.forEach(key => {
          delete address[key];
        });
      }
    } catch (e) {
    }
  }

  ADDRESS_FIELDS.forEach((fieldName) => {
    if (address[fieldName] === undefined) {
      const attributeValue = $trigger.attr(`data-${fieldName}`);

      if (typeof attributeValue !== 'undefined') {
        address[fieldName] = attributeValue;
      }
    }
  });

  return address;
}

function getModalType($trigger) {
  return String($trigger.attr('data-type') || 'create');
}

function getAddressTypeForModal($modal) {
  return $modal.is('#modal-invoice') ? 'invoice' : 'delivery';
}

/**
 * Apply a saved address (flat name => value map) onto the freshly rendered modal fields.
 * Used in edit mode, where the address country may differ from the page-rendered modal.
 * The country select is skipped so the server-selected country (and its state list) wins.
 * Fields in `editedFieldNames` keep what the customer typed while the fields were loading.
 */
function applyAddressValuesToContainer($scope, address, editedFieldNames = new Set()) {
  if (!address) {
    return;
  }

  Object.keys(address).forEach((name) => {
    if (/id_country$/.test(name)) {
      return;
    }

    const $field = $scope.find(`[name="${name}"], [name$="${name}"]`).first();
    if (!$field.length || editedFieldNames.has(String($field.prop('name') || ''))) {
      return;
    }

    restoreFieldValue($field, address[name]);
  });
}

/**
 * Names of the fields whose value changed between two snapshots of preserveAddressesSectionFields.
 */
function getEditedFieldNames(valuesBefore, valuesAfter) {
  const editedFieldNames = new Set();

  if (!valuesBefore) {
    return editedFieldNames;
  }

  Object.keys(valuesAfter).forEach((name) => {
    if (JSON.stringify(valuesAfter[name]) !== JSON.stringify(valuesBefore[name])) {
      editedFieldNames.add(name);
    }
  });

  return editedFieldNames;
}

/**
 * Resolve the swappable fields container, creating it for backward compatibility when a theme
 * still overrides the pre-refactor address-modal.tpl (which has no `.js-opc-address-modal-fields`
 * wrapper). The legacy markup is migrated once: the hidden technical controls (id_address, token,
 * address_type) stay at the modal-body level and the country-dependent fields are wrapped, so the
 * refresh works instead of silently no-ooping.
 *
 * @return {jQuery}
 */
function ensureModalFieldsContainer($modal) {
  const $existing = $modal.find(MODAL_FIELDS_CONTAINER_SELECTOR).first();
  if ($existing.length) {
    return $existing;
  }

  const $body = $modal.find('.modal-body').first();
  if (!$body.length) {
    return $();
  }

  const hiddenNames = ['id_address', 'token', 'address_type'];
  const $hidden = $body
    .find('input[type="hidden"]')
    .filter((_, el) => hiddenNames.includes(String($(el).attr('name') || '')));
  const $container = $('<div>', {'class': 'js-opc-address-modal-fields'});

  $container.append($body.children().not($hidden));
  $body.empty().append($hidden).append($container);

  return $container;
}

/**
 * Re-render the modal fields for the selected country so per-country rules (postcode
 * length/required, state field, identification number, field order) stay in sync.
 *
 * In-progress values are preserved across the swap using the shared preserve/restore
 * helpers (so grouped checkbox/radio hook fields keep their values). When `addressValues`
 * is provided (edit mode), the saved address is applied on top once the new country's
 * fields - including its state list - exist, except on the fields the customer changed
 * while the request was in flight.
 *
 * While the request is in flight the modal is marked pending so Save stays disabled, and a
 * per-modal refresh generation guards against out-of-order responses: a slower earlier
 * response is ignored once a newer country change has been requested.
 */
function refreshModalFields($modal, countryId, addressValues) {
  const addressModalUrl = getConfiguredOpcUrl(URL_KEYS.addressModal);
  const $container = ensureModalFieldsContainer($modal);

  if (!addressModalUrl || !$container.length || String(countryId || '') === '') {
    updateModalSaveState($modal);

    return $.Deferred().resolve().promise();
  }

  // Edit mode: snapshot the saved address as rendered, so the response can tell which fields the
  // customer changed while the request was in flight.
  const valuesBeforeRequest = addressValues ? preserveAddressesSectionFields($container) : null;
  const generation = (Number($modal.data('opcRefreshGeneration')) || 0) + 1;
  $modal.data('opcRefreshGeneration', generation);
  $modal.data('opcRefreshPending', true);
  $modal.data('opcRefreshFailed', false);
  updateModalSaveState($modal);
  const isStale = () => Number($modal.data('opcRefreshGeneration')) !== generation;

  return $.post(addressModalUrl, {
    id_country: String(countryId),
    address_type: getAddressTypeForModal($modal),
    // Only the initial edit refresh needs the saved address. Later country
    // changes preserve the user's in-progress values on the client.
    id_address: addressValues ? String(addressValues.id_address || addressValues.id || '') : '',
  }).done((response) => {
    if (isStale()) {
      return;
    }

    $modal.data('opcRefreshPending', false);

    if (!response || response.success === false || typeof response.fields_html !== 'string') {
      // The field set still belongs to the previous country while the select shows the new one.
      // Keep Save disabled until a successful retry so a stale structure can't be submitted.
      $modal.data('opcRefreshFailed', true);
      emitHandleError('opcAddressModalFields', response, getConfiguredOpcMessage('addressFieldsLoadFailed', 'Unable to load address fields.'));
      updateModalSaveState($modal);

      return;
    }

    // show.bs.modal fires before Bootstrap adds `.show`; keep applying responses while the
    // modal is opening, but ignore late responses after it has been closed.
    if (!$modal.hasClass('show') && !$modal.data(MODAL_ACTIVE_DATA_KEY)) {
      updateModalSaveState($modal);

      return;
    }

    // Recapture the latest values immediately before the swap so edits typed during the
    // in-flight window are preserved (not overwritten by a snapshot taken before the request).
    const preservedFields = preserveAddressesSectionFields($container);
    $container.html(response.fields_html);

    const editedFieldNames = getEditedFieldNames(valuesBeforeRequest, preservedFields);

    if (addressValues) {
      // Preserve only fields edited while the request was in flight,
      // without overwriting server-side Extra Properties.
      const editedFields = Object.fromEntries(
        [...editedFieldNames].map((name) => [name, preservedFields[name]])
      );

      restoreAddressesSectionFields($container, editedFields);
    } else {
      restoreAddressesSectionFields($container, preservedFields);
    }

    applyAddressValuesToContainer($container, addressValues, editedFieldNames);
    setModalFieldsDisabled($modal, false);
    updateModalSaveState($modal);
  }).fail((jqXHR) => {
    if (isStale()) {
      return;
    }

    $modal.data('opcRefreshPending', false);
    $modal.data('opcRefreshFailed', true);
    emitHandleError('opcAddressModalFields', jqXHR && jqXHR.responseJSON, getConfiguredOpcMessage('addressFieldsLoadFailed', 'Unable to load address fields.'));
    updateModalSaveState($modal);
  });
}

function showDeleteConfirmation() {
  const deferred = $.Deferred();
  const $modal = $(`#${DELETE_CONFIRM_MODAL_ID}`);
  let confirmed = false;

  if (!$modal.length) {
    deferred.resolve(false);

    return deferred.promise();
  }

  const handleConfirm = () => {
    confirmed = true;
    hideModal($modal);
  };

  const handleHidden = () => {
    $modal.off('.opcDeleteConfirm');
    deferred.resolve(confirmed);
  };

  $modal.on('click.opcDeleteConfirm', '.js-opc-delete-address-confirm', handleConfirm);
  $modal.on('hidden.bs.modal.opcDeleteConfirm', handleHidden);
  showModal($modal);

  return deferred.promise();
}

function appendFieldError($field, message) {
  if (!$field.length || !message) {
    return;
  }

  $field.addClass('is-invalid');
  $field.attr(FIELD_ERROR_ATTRIBUTE, '1');

  const $target = $field.closest('.form-group').length ? $field.closest('.form-group') : $field.parent();
  $target.append($('<div>', {
    class: `invalid-feedback d-block ${FIELD_ERROR_CLASS}`,
    text: message,
  }));
}

function renderValidationErrors($modal, errors) {
  clearValidationErrors($modal);

  if (!errors || typeof errors !== 'object') {
    return;
  }

  let $firstInvalidField = $();

  Object.entries(errors).forEach(([fieldName, fieldErrors]) => {
    const messages = Array.isArray(fieldErrors) ? fieldErrors.filter(Boolean) : [];
    if (messages.length === 0) {
      return;
    }

    if (fieldName === '') {
      $modal.find('.modal-body').first().prepend($('<div>', {
        class: `alert alert-danger ${GLOBAL_ERROR_CLASS}`,
        text: messages.join(' '),
      }));

      return;
    }

    const $field = getModalField($modal, fieldName);
    appendFieldError($field, messages[0]);

    if (!$firstInvalidField.length && $field.length) {
      $firstInvalidField = $field;
    }
  });

  if ($firstInvalidField.length) {
    $firstInvalidField.trigger('focus');
  }
}

function getAddressListSelectorForRadioName(radioName) {
  if (radioName === 'id_address_delivery') {
    return OPC_SELECTORS.opc.deliveryList;
  }

  if (radioName === 'id_address_invoice') {
    return OPC_SELECTORS.opc.billingList;
  }

  return '';
}

function getAddressModalForRadioName(radioName) {
  if (radioName === 'id_address_delivery') {
    return $('#modal-delivery');
  }

  if (radioName === 'id_address_invoice') {
    return $('#modal-invoice');
  }

  return $();
}

function clearRememberedSelection($modal) {
  $modal.removeAttr(RESTORE_SELECTION_ID_ATTRIBUTE);
  $modal.removeAttr(RESTORE_SELECTION_RADIO_NAME_ATTRIBUTE);
  $modal.removeAttr(SKIP_RESTORE_SELECTION_ATTRIBUTE);
}

function rememberSelectedSavedAddressBeforeCreate(radioName) {
  const listSelector = getAddressListSelectorForRadioName(radioName);
  const $modal = getAddressModalForRadioName(radioName);

  if (!listSelector || !$modal.length) {
    return;
  }

  const previousSelection = getSelectedSavedAddress(listSelector, radioName);

  clearRememberedSelection($modal);

  if (!previousSelection.idAddress) {
    return;
  }

  $modal.attr(RESTORE_SELECTION_ID_ATTRIBUTE, previousSelection.idAddress);
  $modal.attr(RESTORE_SELECTION_RADIO_NAME_ATTRIBUTE, radioName);
}

function restoreRememberedSelection($modal) {
  if ($modal.attr(SKIP_RESTORE_SELECTION_ATTRIBUTE) === '1') {
    clearRememberedSelection($modal);

    return;
  }

  const radioName = String($modal.attr(RESTORE_SELECTION_RADIO_NAME_ATTRIBUTE) || '');
  const addressId = String($modal.attr(RESTORE_SELECTION_ID_ATTRIBUTE) || '');
  const listSelector = getAddressListSelectorForRadioName(radioName);

  clearRememberedSelection($modal);

  if (!radioName || !addressId || !listSelector) {
    return;
  }

  const $radio = $(listSelector)
    .find(`${OPC_SELECTORS.opc.addressRadio}[name="${radioName}"][value="${addressId}"]`)
    .first();

  if (!$radio.length) {
    return;
  }

  if ($radio.is(':checked')) {
    syncAddressItemStyles($radio.closest(OPC_SELECTORS.opc.addressItem).parent());

    return;
  }

  $radio.prop('checked', true);
  syncAddressItemStyles($radio.closest(OPC_SELECTORS.opc.addressItem).parent());
}

function getTemplateHtml(templateSelector) {
  const template = document.querySelector(templateSelector);

  return template ? template.innerHTML : '';
}

function getAddressListConfig(listType) {
  if (!Object.prototype.hasOwnProperty.call(ADDRESS_LIST_CONFIG, listType)) {
    return null;
  }

  return ADDRESS_LIST_CONFIG[listType];
}

function getAddressListTypes(options = {}) {
  const requestedListTypes = Array.isArray(options.listTypes) && options.listTypes.length > 0
    ? options.listTypes
    : Object.keys(ADDRESS_LIST_CONFIG);

  const matchedListTypes = requestedListTypes
    .map((listType) => ({
      listType,
      config: getAddressListConfig(listType),
    }))
    .filter(({config}) => config !== null && $(config.listSelector).length > 0);

  const visibleListTypes = matchedListTypes
    .filter(({config}) => $(config.listSelector).is(':visible'))
    .map(({listType}) => listType);

  return visibleListTypes.length > 0
    ? visibleListTypes
    : matchedListTypes.map(({listType}) => listType);
}

function renderAddressListsState(listTypes, templateKey) {
  listTypes.forEach((listType) => {
    const config = getAddressListConfig(listType);

    if (!config) {
      return;
    }

    const $list = $(config.listSelector);
    const templateHtml = getTemplateHtml(config[templateKey]);

    if ($list.length && templateHtml) {
      $list.html(templateHtml);
    }
  });
}

function getListTypesForAddressType(addressType) {
  return addressType === 'invoice' ? ['billing'] : ['delivery'];
}

function serializeModalFields($modal) {
  const serializedFields = [];

  $modal.find('input, select, textarea').each((_, field) => {
    const $field = $(field);
    const name = String($field.attr('name') || '');

    if (name === '' || $field.prop('disabled')) {
      return;
    }

    if (($field.is(':checkbox') || $field.is(':radio')) && !$field.is(':checked')) {
      return;
    }

    serializedFields.push({
      name,
      value: String($field.val() || ''),
    });
  });

  serializedFields.push({
    name: 'use_same_address',
    value: getUseSameAddressState($(OPC_ADDRESSES_SECTION_SELECTOR).first()) ? '1' : '0',
  });

  return $.param(serializedFields);
}

function showModal($modal) {
  if (!$modal.length) {
    return;
  }

  if (window.bootstrap && typeof window.bootstrap.Modal === 'function') {
    window.bootstrap.Modal.getOrCreateInstance($modal.get(0)).show();

    return;
  }

  if (typeof $modal.modal === 'function') {
    $modal.modal('show');
  }
}

function hideModal($modal) {
  if (!$modal.length) {
    return;
  }

  if (window.bootstrap && typeof window.bootstrap.Modal === 'function') {
    const instance = window.bootstrap.Modal.getInstance($modal.get(0));

    if (instance) {
      instance.hide();

      return;
    }
  }

  if (typeof $modal.modal === 'function') {
    $modal.modal('hide');
  }
}

function syncAddressItemStyles($scope) {
  if (!$scope.length) {
    return;
  }

  $scope.find(OPC_SELECTORS.opc.addressItem).each((_, item) => {
    const $item = $(item);
    const isSelected = $item.find(OPC_SELECTORS.opc.addressRadio).first().is(':checked');

    $item.toggleClass('border-primary selected z-1', isSelected);
    $item.find(OPC_SELECTORS.opc.addressLabel).first().toggleClass('fw-semibold', isSelected);
  });
}

function syncAllSavedAddressItemStyles() {
  syncAddressItemStyles($(OPC_SELECTORS.opc.deliveryList));
  syncAddressItemStyles($(OPC_SELECTORS.opc.billingList));
}

function refreshAddressesSection(options = {}) {
  const addressFormUrl = getConfiguredOpcUrl(URL_KEYS.addressForm);
  const $addressForm = $(OPC_ADDRESSES_SECTION_SELECTOR).first();
  const resetInlineAddressState = Boolean(options.resetInlineAddressState);

  if (!addressFormUrl || !$addressForm.length) {
    return $.Deferred().resolve().promise();
  }

  const payload = {
    use_same_address: getUseSameAddressState($addressForm) ? '1' : '0',
  };

  if (!resetInlineAddressState) {
    payload.id_address_delivery = getAddressSectionFieldValue($addressForm, DELIVERY_SECTION_SELECTOR, DELIVERY_FIELDS_SELECTOR, 'id_address_delivery');
    payload.id_address_invoice = getAddressSectionFieldValue($addressForm, BILLING_SECTION_SELECTOR, BILLING_FIELDS_SELECTOR, 'id_address_invoice');
    payload.id_country = getAddressSectionFieldValue($addressForm, DELIVERY_SECTION_SELECTOR, DELIVERY_FIELDS_SELECTOR, 'id_country');
    payload.invoice_id_country = getAddressSectionFieldValue($addressForm, BILLING_SECTION_SELECTOR, BILLING_FIELDS_SELECTOR, 'invoice_id_country');
  }

  const useSameAddress = payload.use_same_address !== '0';
  // On a hard reset (the customer deleted a saved address — notably the LAST one): do NOT carry the
  // DELETED type's inline field values across the re-render. Preserving them would re-fill the inline
  // form with the just-deleted address (and re-apply its hidden id_address_delivery), so
  // hasUsableDeliveryAddress() would still return true and the carrier/payment sections would stay
  // wrongly accessible for an address that no longer exists. The server's fresh (empty, id 0) render
  // stays for that type — matching a full page reload. But preserve the OTHER address type's inline
  // values: deleting a saved DELIVERY address must NOT wipe an unsaved separate BILLING address the
  // customer is still entering (and vice versa). listTypes carries exactly the deleted type
  // (getListTypesForAddressType -> ['delivery'] | ['billing']).
  let preservedFields;
  if (options.preserveInlineFields === false) {
    // The billing inline was HIDDEN until this delete (2+ addresses): its DOM only holds a stale
    // mirror (possibly of the just-deleted address), never something the customer typed. Let the
    // fresh server render stand for BOTH types — matching a full page reload.
    preservedFields = null;
  } else if (resetInlineAddressState) {
    const deletedDelivery = !Array.isArray(options.listTypes) || options.listTypes.includes('delivery');
    const $preserveScope = $addressForm.find(deletedDelivery ? BILLING_FIELDS_SELECTOR : DELIVERY_FIELDS_SELECTOR);
    preservedFields = preserveAddressesSectionFields($addressForm, $preserveScope);
  } else {
    preservedFields = preserveAddressesSectionFields($addressForm);
  }

  return $.post(addressFormUrl, payload).done((response) => {
    if (!response || typeof response.addresses_section !== 'string') {
      return;
    }

    $addressForm.html(response.addresses_section);
    if (preservedFields) {
      restoreAddressesSectionFields($addressForm, preservedFields);
    }
    setUseSameAddressState($addressForm, useSameAddress);
    syncBillingSectionConstraints($addressForm, useSameAddress);
    if (!resetInlineAddressState) {
      setAddressSectionFieldValue($addressForm, DELIVERY_SECTION_SELECTOR, DELIVERY_FIELDS_SELECTOR, 'id_country', payload.id_country);
      setAddressSectionFieldValue($addressForm, BILLING_SECTION_SELECTOR, BILLING_FIELDS_SELECTOR, 'invoice_id_country', payload.invoice_id_country);
    }

    pendingAddressListRefreshOptions = null;
    syncAllSavedAddressItemStyles();
    prestashop.emit(OPC_EVENTS.updatedOpcAddressForm, {target: $addressForm, resp: response});

    if (options.listTypes?.includes('delivery')) {
      emitAddressUpdate('delivery', {resp: response});
      return;
    }

    if (options.listTypes?.includes('billing')) {
      emitAddressUpdate('billing', {resp: response});
    }
  });
}

function renderAddressListsLoadingState(listTypes) {
  renderAddressListsState(listTypes, 'loaderTemplateSelector');
}

function renderAddressListsErrorState(listTypes) {
  renderAddressListsState(listTypes, 'errorTemplateSelector');
}

// Clear an inline address form back to a blank state (values + hidden ids + selects), so it no longer
// reflects a just-deleted saved address.
function resetInlineAddressFields($fields) {
  if (!$fields || !$fields.length) {
    return;
  }

  $fields.find('input, textarea').each((_, field) => {
    const $field = $(field);
    const type = String($field.attr('type') || '').toLowerCase();

    if (type === 'checkbox' || type === 'radio') {
      return;
    }

    $field.val('');
  });
  // Reset the state select but KEEP the country one: clearing the country would force the buyer to
  // re-pick it AND leave a re-typed billing incomplete (so it would not persist). The country stays
  // pre-set to the just-deleted address' country, matching a fresh separate-billing form.
  $fields.find('select').not('[name$="id_country"]').val('');
}

function applyAddressListsResponse(response, options = {}) {
  const previousDeliverySelection = getSelectedSavedAddress(OPC_SELECTORS.opc.deliveryList, 'id_address_delivery');
  const previousBillingSelection = getSelectedSavedAddress(OPC_SELECTORS.opc.billingList, 'id_address_invoice');
  const addressCount = parseInt(response.address_count, 10) || 0;
  const $deliveryList = $(OPC_SELECTORS.opc.deliveryList);
  const $deliveryFields = $(DELIVERY_FIELDS_SELECTOR);
  const $billingList = $(OPC_SELECTORS.opc.billingList);
  const $billingFields = $(BILLING_FIELDS_SELECTOR);

  if ($deliveryList.length && typeof response.delivery_html === 'string') {
    $deliveryList.html(response.delivery_html);
  }

  if ($billingList.length && typeof response.billing_html === 'string') {
    $billingList.html(response.billing_html);
  }

  $deliveryList.toggleClass('d-none', addressCount <= 0);
  $deliveryFields.toggleClass('d-none', addressCount > 0);
  $deliveryFields.find('input, select, textarea').prop('disabled', addressCount > 0);

  $billingList.toggleClass('d-none', addressCount <= 1);
  $billingFields.toggleClass('d-none', addressCount > 1);
  $billingFields.find('input, select, textarea').prop('disabled', addressCount > 1);

  // A delete that drops the billing back to its inline form must clear that inline form — whichever
  // address TYPE was deleted. The hidden inline billing fields carry a stale prefill (the cart
  // invoice address, or a mirror of the just-deleted delivery address) AND a stale hidden
  // id_address_invoice that makes a re-typed billing "update" an existing/deleted address instead of
  // creating a new one. The billing inline was hidden while 2+ addresses existed, so nothing the
  // customer typed can be lost by resetting it here; the delivery inline (possibly in-progress) is
  // never touched.
  if (options.resetInlineAddressState && addressCount <= 1) {
    resetInlineAddressFields($billingFields);
  }

  const $addressForm = $(OPC_ADDRESSES_SECTION_SELECTOR).first();
  if ($addressForm.length) {
    syncBillingSectionConstraints($addressForm, getUseSameAddressState($addressForm));
  }

  syncAllSavedAddressItemStyles();

  emitSavedAddressSelectionIfNeeded(
    OPC_EVENTS.opcDeliveryAddressSelected,
    previousDeliverySelection,
    getSelectedSavedAddress(OPC_SELECTORS.opc.deliveryList, 'id_address_delivery'),
    Boolean(options.refreshDeliverySelection)
  );
  emitSavedAddressSelectionIfNeeded(
    OPC_EVENTS.opcBillingAddressSelected,
    previousBillingSelection,
    getSelectedSavedAddress(OPC_SELECTORS.opc.billingList, 'id_address_invoice'),
    Boolean(options.refreshBillingSelection)
  );
}

function refreshAddressLists(options = {}) {
  const addressesListUrl = getConfiguredOpcUrl(URL_KEYS.addressesList);
  const listTypes = getAddressListTypes(options);
  const fallbackMessage = getConfiguredOpcMessage('refreshAddressesFailed', 'Unable to refresh addresses.');
  const generation = ++addressListGeneration;

  pendingAddressListRefreshOptions = {
    ...options,
    listTypes,
  };

  if (!addressesListUrl) {
    prestashop.emit(OPC_EVENTS.opcAddressesLoading, {listTypes});

    return refreshAddressesSection(options)
      .done((response) => prestashop.emit(OPC_EVENTS.opcAddressesUpdated, response))
      .fail((jqXHR) => prestashop.emit(OPC_EVENTS.opcAddressesFailed, jqXHR && jqXHR.responseJSON));
  }

  renderAddressListsLoadingState(listTypes);
  prestashop.emit(OPC_EVENTS.opcAddressesLoading, {listTypes});

  return $.post(addressesListUrl)
    .then((response) => {
      if (generation !== addressListGeneration) {
        return response;
      }

      if (!response || response.success === false || typeof response.address_count === 'undefined') {
        renderAddressListsErrorState(listTypes);
        emitHandleError('opcAddressesList', response, fallbackMessage);
        prestashop.emit(OPC_EVENTS.opcAddressesFailed, response);

        return response;
      }

      const addressCount = parseInt(response.address_count, 10) || 0;

      // Keep draft autosave aligned with whether an inline form remains: enabled while no saved address
      // is left (delivery inline). Also re-enable it when a DELETE drops a SEPARATE billing back to its
      // inline form (<= 1 saved address left + "use same address" off): otherwise a billing re-typed
      // there would never persist — the delivery case already works because it drops to 0 addresses.
      // Scoped to the delete so it never turns autosave on for the ordinary saved-address flows.
      const billingReturnedToInlineAfterDelete = Boolean(options.resetInlineAddressState)
        && addressCount <= 1
        && getUseSameAddressState($(OPC_ADDRESSES_SECTION_SELECTOR).first()) === false;
      setOpcRuntimePersistAddressDraft(addressCount <= 0 || billingReturnedToInlineAfterDelete);

      if (billingReturnedToInlineAfterDelete && addressCount > 0) {
        // The billing falls back to its inline form: re-render the section from the SERVER (the same
        // path the delivery fallback takes at count 0) so the post-delete state matches a full page
        // reload by construction — customer identity prefilled, no stale mirror of a deleted address,
        // and the hidden invoice id reflecting the actual cart invoice address. The previously-hidden
        // billing DOM holds nothing customer-typed, so nothing is preserved across the swap.
        return refreshAddressesSection({...options, preserveInlineFields: false})
          .done((sectionResponse) => prestashop.emit(OPC_EVENTS.opcAddressesUpdated, sectionResponse || response))
          .fail((jqXHR) => prestashop.emit(OPC_EVENTS.opcAddressesFailed, jqXHR && jqXHR.responseJSON));
      }

      if (addressCount <= 0) {
        return refreshAddressesSection(options)
          .done((sectionResponse) => prestashop.emit(OPC_EVENTS.opcAddressesUpdated, sectionResponse || response))
          .fail((jqXHR) => prestashop.emit(OPC_EVENTS.opcAddressesFailed, jqXHR && jqXHR.responseJSON));
      }

      pendingAddressListRefreshOptions = null;
      applyAddressListsResponse(response, options);
      prestashop.emit(OPC_EVENTS.opcAddressesUpdated, response);

      return response;
    })
    .fail((jqXHR) => {
      if (generation !== addressListGeneration) {
        return;
      }

      renderAddressListsErrorState(listTypes);
      emitHandleError('opcAddressesList', jqXHR && jqXHR.responseJSON, fallbackMessage);
      prestashop.emit(OPC_EVENTS.opcAddressesFailed, jqXHR && jqXHR.responseJSON);
    });
}

function getSelectedSavedAddress(listSelector, radioName) {
  const $radio = $(listSelector).find(`${OPC_SELECTORS.opc.addressRadio}[name="${radioName}"]:checked`).first();
  const addressId = String($radio.val() || '');

  if (!$radio.length || addressId === '' || addressId === 'new_address') {
    return {
      idAddress: '',
      target: null,
    };
  }

  const $item = $radio.closest(OPC_SELECTORS.opc.addressItem);

  return {
    idAddress: addressId,
    target: $item.length ? $item.get(0) : $radio.get(0),
  };
}

function emitSavedAddressSelectionIfNeeded(eventName, previousSelection, currentSelection, forceRefresh = false) {
  if (!currentSelection.idAddress) {
    return;
  }

  if (!forceRefresh && previousSelection.idAddress === currentSelection.idAddress) {
    return;
  }

  prestashop.emit(eventName, currentSelection);
}

$(document).on('show.bs.modal', MODAL_SELECTOR, (event) => {
  const $modal = $(event.currentTarget);
  const $trigger = $(event.relatedTarget);
  const modalType = getModalType($trigger);
  let triggerAddress = null;

  $modal.removeAttr(SKIP_RESTORE_SELECTION_ATTRIBUTE);
  if (modalType !== 'create') {
    $modal.removeAttr(RESTORE_SELECTION_ID_ATTRIBUTE);
    $modal.removeAttr(RESTORE_SELECTION_RADIO_NAME_ATTRIBUTE);
  }
  updateModalTitle($modal, modalType);
  clearValidationErrors($modal);
  resetModalFields($modal);
  setModalFieldsDisabled($modal, false);
  $modal.data(MODAL_ACTIVE_DATA_KEY, true);
  $modal.removeAttr(SAVE_ATTEMPTED_ATTRIBUTE);
  $modal.data('opcRefreshPending', false);
  $modal.data('opcRefreshFailed', false);

  if (modalType === 'edit') {
    triggerAddress = getAddressFromTrigger($trigger);
    populateForm($modal, triggerAddress);
    // Rebuild the fields for the edited address country, then re-apply its values:
    // the server-rendered modal reflects the checkout country, which may differ.
    refreshModalFields($modal, String(triggerAddress.id_country || ''), triggerAddress);

    return;
  }

  updateModalSaveState($modal);
});

$(document).on('shown.bs.modal', MODAL_SELECTOR, (event) => {
  const $modal = $(event.currentTarget);
  setModalFieldsDisabled($modal, false);
  updateModalSaveState($modal);
});

$(document).on('hidden.bs.modal', MODAL_SELECTOR, (event) => {
  const $modal = $(event.currentTarget);
  restoreRememberedSelection($modal);
  clearValidationErrors($modal);
  // Clear in-flight refresh state so a reopened modal starts clean (a pending response that
  // resolves after close is already guarded by the generation + visibility checks).
  $modal.data('opcRefreshPending', false);
  $modal.data('opcRefreshFailed', false);
  $modal.data(MODAL_ACTIVE_DATA_KEY, false);
  $modal.removeAttr(SAVE_ATTEMPTED_ATTRIBUTE);
  setModalFieldsDisabled($modal, true);
  updateModalSaveState($modal);
});

$(document).on('change', MODAL_COUNTRY_SELECTOR, (event) => {
  const $modal = $(event.currentTarget).closest(MODAL_SELECTOR);
  const countryId = String($(event.currentTarget).val() || '');

  refreshModalFields($modal, countryId);
});

$(document).on('input change', MODAL_FIELD_SELECTOR, (event) => {
  updateModalSaveState($(event.currentTarget).closest(MODAL_SELECTOR));
});

$(document).on('click', OPC_SELECTORS.opc.addressItem, (event) => {
  const $target = $(event.target);
  const $item = $target.closest(OPC_SELECTORS.opc.addressItem);

  if (!$item.length || $target.closest('.opc-address-card__actions').length) {
    return;
  }

  const $radio = $item.find(OPC_SELECTORS.opc.addressRadio).first();
  if (!$radio.length) {
    return;
  }

  if (!$radio.is(':checked')) {
    if (String($radio.val() || '') === 'new_address') {
      rememberSelectedSavedAddressBeforeCreate(String($radio.attr('name') || ''));
    }

    $radio.prop('checked', true).trigger('change');

    return;
  }

  syncAddressItemStyles($item.parent());
});

$(document).on('change', OPC_SELECTORS.opc.addressRadio, (event) => {
  const $radio = $(event.currentTarget);
  const $item = $radio.closest(OPC_SELECTORS.opc.addressItem);
  const $scope = $item.parent();
  const selectedAddressId = String($radio.val() || '');
  const radioName = String($radio.attr('name') || '');

  syncAddressItemStyles($scope);

  if (selectedAddressId === '' || selectedAddressId === 'new_address') {
    return;
  }

  if (radioName === 'id_address_delivery') {
    prestashop.emit(OPC_EVENTS.opcDeliveryAddressSelected, {
      idAddress: selectedAddressId,
      target: $item.get(0),
    });

    return;
  }

  if (radioName === 'id_address_invoice') {
    prestashop.emit(OPC_EVENTS.opcBillingAddressSelected, {
      idAddress: selectedAddressId,
      target: $item.get(0),
    });
  }
});

$(document).on('click', '[data-opc-action="retry-addresses"]', (event) => {
  event.preventDefault();
  refreshAddressLists(pendingAddressListRefreshOptions || {});
});

$(document).on('click', MODAL_SAVE_SELECTOR, (event) => {
  event.preventDefault();

  const saveAddressUrl = getConfiguredOpcUrl(URL_KEYS.saveAddress);
  const $button = $(event.currentTarget);
  const $modal = $button.closest(MODAL_SELECTOR);

  if (!saveAddressUrl || !$modal.length) {
    emitHandleError(
      'opcSaveAddress',
      null,
      getConfiguredOpcMessage('missingSaveAddressUrl', 'Missing OPC save address URL.')
    );

    return;
  }

  setModalFieldsDisabled($modal, false);

  // Like the guest "Pay" form: on an explicit submit, surface field validation and an error
  // notification instead of silently posting when something is invalid.
  $modal.attr(SAVE_ATTEMPTED_ATTRIBUTE, '1');
  markModalFieldsValidity($modal);
  if (!isModalFormValid($modal)) {
    reportModalFirstInvalidField($modal);
    emitHandleError(
      'opcSaveAddress',
      null,
      getConfiguredOpcMessage('addressFieldsInvalid', 'Please correct the highlighted address fields.')
    );

    return;
  }

  const payload = serializeModalFields($modal);
  const payloadParams = new URLSearchParams(payload);
  const addressType = String(payloadParams.get('address_type') || ($modal.is('#modal-invoice') ? 'invoice' : 'delivery'));

  $modal.data('opcSavePending', true);
  updateModalSaveState($modal);

  $.post(saveAddressUrl, payload)
    .done((response) => {
      if (!response || response.success === false) {
        if (response && response.errors) {
          renderValidationErrors($modal, response.errors);
        }

        emitHandleError(
          'opcSaveAddress',
          response,
          getConfiguredOpcMessage('saveAddressFailed', 'Unable to save address.')
        );

        return;
      }

      clearValidationErrors($modal);
      $modal.attr(SKIP_RESTORE_SELECTION_ATTRIBUTE, '1');
      hideModal($modal);
      refreshAddressLists({
        listTypes: getListTypesForAddressType(addressType),
        refreshDeliverySelection: addressType === 'delivery',
        refreshBillingSelection: addressType === 'invoice',
      });
    })
    .fail((jqXHR) => {
      emitHandleError(
        'opcSaveAddress',
        jqXHR && jqXHR.responseJSON,
        getConfiguredOpcMessage('saveAddressFailed', 'Unable to save address.')
      );
    })
    .always(() => {
      $modal.data('opcSavePending', false);
      updateModalSaveState($modal);
    });
});

$(document).on('click', '.js-delete-address', (event) => {
  event.preventDefault();

  const deleteAddressUrl = getConfiguredOpcUrl(URL_KEYS.deleteAddress);
  const $button = $(event.currentTarget);

  if (!deleteAddressUrl || !$button.length) {
    emitHandleError(
      'opcDeleteAddress',
      null,
      getConfiguredOpcMessage('missingDeleteAddressUrl', 'Missing OPC delete address URL.')
    );

    return;
  }

  showDeleteConfirmation().then((confirmed) => {
    if (!confirmed) {
      return;
    }

    const addressType = String($button.attr('data-address-type') || 'delivery');
    $button.prop('disabled', true);

    $.post(deleteAddressUrl, {
      id_address: String($button.attr('data-id-address') || ''),
    })
      .done((response) => {
        if (!response || response.success === false) {
          emitHandleError(
            'opcDeleteAddress',
            response,
            getConfiguredOpcMessage('deleteAddressFailed', 'Unable to delete address.')
          );
          $button.prop('disabled', false);

          return;
        }

        refreshAddressLists({
          listTypes: getListTypesForAddressType(addressType),
          resetInlineAddressState: true,
        });
      })
      .fail((jqXHR) => {
        emitHandleError(
          'opcDeleteAddress',
          jqXHR && jqXHR.responseJSON,
          getConfiguredOpcMessage('deleteAddressFailed', 'Unable to delete address.')
        );
        $button.prop('disabled', false);
      });
  });
});

function disableHiddenInlineAddressFields() {
  [DELIVERY_FIELDS_SELECTOR, BILLING_FIELDS_SELECTOR].forEach((selector) => {
    const $section = $(selector);

    if ($section.length && $section.hasClass('d-none')) {
      $section.find('input, select, textarea').prop('disabled', true);
    }
  });
}

$(function () {
  disableClosedModalFields();
  disableHiddenInlineAddressFields();
  $(MODAL_SELECTOR).each((_, modal) => updateModalSaveState($(modal)));
  syncAllSavedAddressItemStyles();
  retriggerCheckoutValidation();
});

prestashop.on(OPC_EVENTS.updatedOpcAddressForm, () => {
  disableClosedModalFields();
  disableHiddenInlineAddressFields();
  $(MODAL_SELECTOR).each((_, modal) => updateModalSaveState($(modal)));
  retriggerCheckoutValidation();
});
}());
