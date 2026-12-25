<?php

namespace PrestaShop\Module\PsOnePageCheckout\Checkout\Ajax;

use PrestaShop\Module\PsOnePageCheckout\Checkout\PaymentSelectionKeyBuilder;

class OnePageCheckoutPaymentMethodsHandler
{
    private \Context $context;
    private \PaymentOptionsFinder $paymentOptionsFinder;
    private PaymentSelectionKeyBuilder $selectionKeyBuilder;
    private ?\ConditionsToApproveFinder $conditionsToApproveFinder;

    public function __construct(
        \Context $context,
        ?\PaymentOptionsFinder $paymentOptionsFinder = null,
        ?PaymentSelectionKeyBuilder $selectionKeyBuilder = null,
        ?\ConditionsToApproveFinder $conditionsToApproveFinder = null,
    ) {
        $this->context = $context;
        $this->paymentOptionsFinder = $paymentOptionsFinder ?? new \PaymentOptionsFinder();
        $this->selectionKeyBuilder = $selectionKeyBuilder ?? new PaymentSelectionKeyBuilder();
        $this->conditionsToApproveFinder = $conditionsToApproveFinder;
    }

    /**
     * @param array<string,mixed> $requestParameters
     *
     * @return array<string,mixed>
     */
    public function handle(array $requestParameters = []): array
    {
        if (!\Validate::isLoadedObject($this->context->cart)) {
            return CheckoutAjaxResponse::error('Unable to load cart.');
        }

        $originalCountry = $this->context->country;
        $resolvedCountry = null;
        $taxAddressType = (string) \Configuration::get('PS_TAX_ADDRESS_TYPE');
        $addressIds = $this->resolveCountryAddressCandidates($taxAddressType, $requestParameters);

        foreach ($addressIds as $addressId) {
            $resolvedCountry = $this->loadCountryFromAddressId($addressId);
            if ($resolvedCountry instanceof \Country) {
                break;
            }
        }

        if (!$resolvedCountry instanceof \Country) {
            if ($taxAddressType === 'id_address_invoice') {
                $resolvedCountryId = (int) ($requestParameters['invoice_id_country'] ?? 0) ?: (int) ($requestParameters['id_country'] ?? 0);
            } else {
                $resolvedCountryId = (int) ($requestParameters['id_country'] ?? 0) ?: (int) ($requestParameters['delivery_id_country'] ?? 0);
            }

            if ($resolvedCountryId > 0) {
                $candidateCountry = new \Country($resolvedCountryId);
                if (\Validate::isLoadedObject($candidateCountry)) {
                    $resolvedCountry = $candidateCountry;
                }
            }
        }

        $countryId = $resolvedCountry instanceof \Country
            ? (int) $resolvedCountry->id
            : (\Validate::isLoadedObject($this->context->country) ? (int) $this->context->country->id : 0);

        try {
            if ($resolvedCountry instanceof \Country) {
                $this->context->country = $resolvedCountry;
            }

            $isFree = 0.0 == (float) $this->context->cart->getOrderTotal(true, \Cart::BOTH);
            $paymentOptions = $this->paymentOptionsFinder->present($isFree);
            $paymentOptions = $this->filterByCountry($paymentOptions, $countryId);
            $paymentOptions = $this->selectionKeyBuilder->enrichPaymentOptions($paymentOptions);
            [$selectedPaymentModule, $selectedPaymentSelectionKey] = $this->resolvePersistedSelection($paymentOptions);

            return [
                'success' => true,
                'payment_options' => $paymentOptions,
                'is_free' => $isFree,
                'selected_payment_module' => $selectedPaymentModule,
                'selected_payment_selection_key' => $selectedPaymentSelectionKey,
                // Conditions may depend on the address (termsAndConditions hook): they are refreshed with the
                // payment options, and must match what the submit validates.
                'conditions_to_approve' => $this->getConditionsToApproveFinder()->getConditionsToApproveForTemplate(),
                // Authoritative country for the front re-sync: $resolvedCountry handles the
                // inline-typed address case (not yet persisted on the cart), unlike the cart-derived
                // fallback computed centrally in AbstractOpcJsonFrontController::initContent().
                'context_refresh' => (new \PrestaShop\Module\PsOnePageCheckout\Checkout\Context\OpcContextRefreshBuilder())
                    ->build($this->context, $resolvedCountry),
            ];
        } finally {
            $this->context->country = $originalCountry;
        }
    }

    private function getConditionsToApproveFinder(): \ConditionsToApproveFinder
    {
        if (null === $this->conditionsToApproveFinder) {
            $this->conditionsToApproveFinder = new \ConditionsToApproveFinder($this->context, $this->context->getTranslator());
        }

        return $this->conditionsToApproveFinder;
    }

    /**
     * @param array<string,mixed> $requestParameters
     *
     * @return int[]
     */
    private function resolveCountryAddressCandidates(string $taxAddressType, array $requestParameters): array
    {
        $requestAddressKey = $taxAddressType === 'id_address_invoice'
            ? 'id_address_invoice'
            : 'id_address_delivery';
        $requestAddressId = (int) ($requestParameters[$requestAddressKey] ?? 0);
        $cartAddressId = (int) ($this->context->cart->{$taxAddressType} ?? 0);
        // Inline billing has no address id yet, its visible country must win over stale cart data.
        $hasInlineInvoiceCountry = $taxAddressType === 'id_address_invoice'
            && $requestAddressId <= 0
            && (int) ($requestParameters['invoice_id_country'] ?? 0) > 0;
        // Same for an inline delivery address: the payment list is gated on a COMPLETE address, not a
        // persisted one (the client cannot read the hidden persisted id), so it can be fetched from a
        // complete-but-not-yet-persisted inline address (no id). The typed country must then win over a
        // stale persisted cart delivery address (e.g. right after the inline country was changed).
        $hasInlineDeliveryCountry = $taxAddressType !== 'id_address_invoice'
            && $requestAddressId <= 0
            && (int) ($requestParameters['id_country'] ?? $requestParameters['delivery_id_country'] ?? 0) > 0;

        $addressIds = [];
        if ($requestAddressId > 0) {
            $addressIds[] = $requestAddressId;
        }

        if (!$hasInlineInvoiceCountry && !$hasInlineDeliveryCountry && $cartAddressId > 0 && $cartAddressId !== $requestAddressId) {
            $addressIds[] = $cartAddressId;
        }

        return $addressIds;
    }

    private function loadCountryFromAddressId(int $addressId): ?\Country
    {
        if ($addressId <= 0) {
            return null;
        }

        $address = new \Address($addressId);
        if (!\Validate::isLoadedObject($address) || (int) $address->id_country <= 0) {
            return null;
        }

        $candidateCountry = new \Country((int) $address->id_country);
        if (!\Validate::isLoadedObject($candidateCountry)) {
            return null;
        }

        return $candidateCountry;
    }

    /**
     * @param array<int|string, mixed> $paymentOptions
     *
     * @return array<int|string, mixed>
     */
    private function filterByCountry(array $paymentOptions, int $countryId): array
    {
        if ($paymentOptions === [] || $countryId <= 0) {
            return $paymentOptions;
        }

        $moduleNames = array_keys($paymentOptions);
        $rows = \Db::getInstance()->executeS(
            'SELECT m.`name`, mc.`id_country`
             FROM `' . _DB_PREFIX_ . 'module` m
             INNER JOIN `' . _DB_PREFIX_ . 'module_country` mc ON mc.`id_module` = m.`id_module`
             WHERE mc.`id_shop` = ' . (int) $this->context->shop->id . '
             AND m.`name` IN (\'' . implode("','", array_map('pSQL', $moduleNames)) . '\')'
        );

        if ($rows === false) {
            return $paymentOptions;
        }

        $hasRestriction = [];
        $allowedForCountry = [];
        foreach ($rows as $row) {
            $moduleName = (string) ($row['name'] ?? '');
            if ($moduleName === '') {
                continue;
            }

            $hasRestriction[$moduleName] = true;
            if ((int) $row['id_country'] === $countryId) {
                $allowedForCountry[$moduleName] = true;
            }
        }

        return array_filter(
            $paymentOptions,
            static function ($moduleName) use ($hasRestriction, $allowedForCountry): bool {
                return !isset($hasRestriction[$moduleName]) || isset($allowedForCountry[$moduleName]);
            },
            ARRAY_FILTER_USE_KEY
        );
    }

    private function getSelectedPaymentModule(): string
    {
        if (!isset($this->context->cookie)) {
            return '';
        }

        return (string) ($this->context->cookie->__get('opc_selected_payment_module') ?: '');
    }

    private function getSelectedPaymentSelectionKey(): string
    {
        if (!isset($this->context->cookie)) {
            return '';
        }

        return (string) ($this->context->cookie->__get('opc_selected_payment_selection_key') ?: '');
    }

    /**
     * @param array<int|string, mixed> $paymentOptions
     *
     * @return array{0:string,1:string}
     */
    private function resolvePersistedSelection(array $paymentOptions): array
    {
        $selectedPaymentModule = $this->getSelectedPaymentModule();
        $selectedPaymentSelectionKey = $this->getSelectedPaymentSelectionKey();

        if ($selectedPaymentModule === '' && $selectedPaymentSelectionKey === '') {
            return $this->resolveDefaultSelection($paymentOptions);
        }

        if ($this->hasValidPersistedSelection($paymentOptions, $selectedPaymentSelectionKey, $selectedPaymentModule)) {
            return [$selectedPaymentModule, $selectedPaymentSelectionKey];
        }

        $this->clearPersistedSelection();

        return $this->resolveDefaultSelection($paymentOptions);
    }

    /**
     * Default to the first available payment option when the buyer holds no (valid) choice yet.
     *
     * Merchants order payment modules by position, so the first option is the shop's preferred
     * method; preselecting it lets most buyers proceed without a mandatory extra decision at an
     * unselected list, while any other option stays one click away. The existing render and
     * client-side confirmation paths for a server-selected option are reused as-is.
     *
     * @param array<string, mixed> $paymentOptions
     *
     * @return array{0: string, 1: string}
     */
    private function resolveDefaultSelection(array $paymentOptions): array
    {
        foreach ($paymentOptions as $moduleName => $moduleOptions) {
            if (!is_array($moduleOptions)) {
                continue;
            }

            foreach ($moduleOptions as $paymentOption) {
                if (!is_array($paymentOption)) {
                    continue;
                }

                return [
                    (string) ($paymentOption['module_name'] ?? $moduleName),
                    (string) ($paymentOption['selection_key'] ?? ''),
                ];
            }
        }

        return ['', ''];
    }

    /**
     * @param array<int|string, mixed> $paymentOptions
     */
    private function hasValidPersistedSelection(
        array $paymentOptions,
        string $selectedPaymentSelectionKey,
        string $selectedPaymentModule,
    ): bool {
        if ($selectedPaymentSelectionKey !== '') {
            foreach ($paymentOptions as $moduleOptions) {
                if (!is_array($moduleOptions)) {
                    continue;
                }

                foreach ($moduleOptions as $paymentOption) {
                    if (
                        is_array($paymentOption)
                        && (string) ($paymentOption['selection_key'] ?? '') === $selectedPaymentSelectionKey
                    ) {
                        return true;
                    }
                }
            }

            return false;
        }

        return $selectedPaymentModule !== '' && array_key_exists($selectedPaymentModule, $paymentOptions);
    }

    private function clearPersistedSelection(): void
    {
        if (!isset($this->context->cookie)) {
            return;
        }

        $this->context->cookie->__unset('opc_selected_payment_option');
        $this->context->cookie->__unset('opc_selected_payment_module');
        $this->context->cookie->__unset('opc_selected_payment_selection_key');
        $this->context->cookie->write();
    }
}
