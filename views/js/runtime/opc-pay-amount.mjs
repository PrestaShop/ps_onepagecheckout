/**
 * Amount shown on the order button: what the customer actually pays, so always tax included.
 * `totals.total` follows the customer group's price display method and is tax excluded for
 * groups displaying prices without tax; it is only used when the tax-included total is missing.
 *
 * @param {object|null|undefined} totals  Cart presenter totals (or the OPC refresh equivalent).
 * @returns {string}
 */
export function getPayableTotalValue(totals) {
  if (!totals || typeof totals !== 'object') {
    return '';
  }

  return (totals.total_including_tax && totals.total_including_tax.value)
    || (totals.total && totals.total.value)
    || '';
}
