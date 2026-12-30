/**
 * Lift the disabling that "use same address" put on a billing control. The fields of the hidden
 * inline form stay disabled: once enabled, their empty values block the final submit.
 */
export function releaseSameAddressDisabling(control, attribute, inlineFieldsSelector) {
  if (!control.hasAttribute(attribute)) {
    return;
  }

  control.removeAttribute(attribute);

  const inlineFields = control.closest(inlineFieldsSelector);
  control.disabled = Boolean(inlineFields && inlineFields.classList.contains('d-none'));
}
