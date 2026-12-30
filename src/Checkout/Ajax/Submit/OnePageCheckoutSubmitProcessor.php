<?php

namespace PrestaShop\Module\PsOnePageCheckout\Checkout\Ajax\Submit;

use PrestaShop\Module\PsOnePageCheckout\Checkout\PaymentSelectionKeyBuilder;
use PrestaShop\Module\PsOnePageCheckout\Form\OnePageCheckoutForm;
use Symfony\Contracts\Translation\TranslatorInterface;

class OnePageCheckoutSubmitProcessor
{
    private \Context $context;
    private TranslatorInterface $translator;
    private OnePageCheckoutForm $opcForm;
    private \PaymentOptionsFinder $paymentOptionsFinder;
    private \ConditionsToApproveFinder $conditionsToApproveFinder;
    private PaymentSelectionKeyBuilder $paymentSelectionKeyBuilder;
    private \Closure $moduleStepHookRunner;

    /**
     * @var array<string,mixed>
     */
    private array $validationErrors = [];

    public function __construct(
        \Context $context,
        TranslatorInterface $translator,
        OnePageCheckoutForm $opcForm,
        \PaymentOptionsFinder $paymentOptionsFinder,
        \ConditionsToApproveFinder $conditionsToApproveFinder,
        ?PaymentSelectionKeyBuilder $paymentSelectionKeyBuilder = null,
        ?\Closure $moduleStepHookRunner = null,
    ) {
        $this->context = $context;
        $this->translator = $translator;
        $this->opcForm = $opcForm;
        $this->paymentOptionsFinder = $paymentOptionsFinder;
        $this->conditionsToApproveFinder = $conditionsToApproveFinder;
        $this->paymentSelectionKeyBuilder = $paymentSelectionKeyBuilder ?? new PaymentSelectionKeyBuilder();
        $this->moduleStepHookRunner = $moduleStepHookRunner ?? static function (string $moduleName, array &$parameters): void {
            \Hook::exec(
                'actionValidateStepComplete',
                $parameters,
                \Module::getModuleIdByName($moduleName)
            );
        };
    }

    /**
     * @param \CheckoutSession $checkoutSession
     * @param array<string,mixed> $requestParameters
     *
     * @return array<string,mixed>
     */
    public function process(\CheckoutSession $checkoutSession, array $requestParameters): array
    {
        $this->validationErrors = [];
        $normalizedRequestParameters = $this->applySelectedSavedAddresses(
            $this->normalizeSubmittedRequestParameters($requestParameters)
        );

        $validationResult = $this->validateAllSections($checkoutSession, $normalizedRequestParameters);
        if (!$this->isAllSectionsValid($validationResult)) {
            return $this->buildFailureResult($normalizedRequestParameters);
        }

        if (!$this->saveAllSections($checkoutSession, $normalizedRequestParameters)) {
            return $this->buildFailureResult($normalizedRequestParameters);
        }

        return [
            'success' => true,
            'validation_errors' => [],
            'form_errors' => [],
            'submitted_values' => [],
        ];
    }

    /**
     * Browser form submits omit unchecked checkboxes, but OPC always needs an explicit
     * same/different-address flag during the final submit flow.
     *
     * @param array<string,mixed> $requestParameters
     *
     * @return array<string,mixed>
     */
    private function normalizeSubmittedRequestParameters(array $requestParameters): array
    {
        if (!array_key_exists('use_same_address', $requestParameters)) {
            $requestParameters['use_same_address'] = $this->context->cart->isVirtualCart() ? '1' : '0';
        }

        return $requestParameters;
    }

    /**
     * A selected saved address is what the order will use, so it is also what gets validated: the
     * page posts its hidden inline forms too, and their empty or stale values must not replace it.
     *
     * @param array<string,mixed> $requestParameters
     *
     * @return array<string,mixed>
     */
    private function applySelectedSavedAddresses(array $requestParameters): array
    {
        $addressIdFields = ['' => 'id_address_delivery'];
        if (empty($requestParameters['use_same_address'])) {
            $addressIdFields['invoice_'] = 'id_address_invoice';
        }

        foreach ($addressIdFields as $prefix => $idFieldName) {
            $address = $this->findOwnedAddress((int) ($requestParameters[$idFieldName] ?? 0));
            if (!$address) {
                continue;
            }

            foreach (array_keys(\Address::$definition['fields']) as $fieldName) {
                $requestParameters[$prefix . $fieldName] = $address->{$fieldName};
            }
        }

        return $requestParameters;
    }

    /**
     * @param array<string,mixed> $requestParameters
     *
     * @return array<string,bool>
     */
    private function validateAllSections(\CheckoutSession $checkoutSession, array $requestParameters): array
    {
        return [
            'identity' => $this->validateIdentitySection($requestParameters),
            'address' => $this->validateAddressSection($requestParameters),
            'shipping' => $this->validateShippingSection($checkoutSession, $requestParameters),
            'payment' => $this->validatePaymentSection($checkoutSession, $requestParameters),
            'conditions' => $this->validateConditionsSection($requestParameters),
        ];
    }

    /**
     * @param array<string,mixed> $requestParameters
     */
    private function validateIdentitySection(array $requestParameters): bool
    {
        $customer = $this->context->customer;
        $email = (string) ($requestParameters['email'] ?? '');

        if (
            $email === ''
            && $customer instanceof \Customer
            && $customer->isLogged()
            && !$customer->isGuest()
        ) {
            $email = (string) $customer->email;
        }

        if ($email !== '' && \Validate::isEmail($email)) {
            return true;
        }

        $this->validationErrors['identity'] = [
            'email' => $this->translator->trans('Invalid email format.', [], 'Modules.Onepagecheckout.Shop'),
        ];

        return false;
    }

    /**
     * @param array<string,mixed> $requestParameters
     */
    private function validateAddressSection(array $requestParameters): bool
    {
        $this->opcForm->fillWith($requestParameters);

        if ($this->opcForm->validate()) {
            return true;
        }

        $this->validationErrors['address'] = $this->opcForm->getErrors();

        return false;
    }

    /**
     * @param array<string,mixed> $requestParameters
     */
    private function validateShippingSection(\CheckoutSession $checkoutSession, array $requestParameters): bool
    {
        if ($this->context->cart->isVirtualCart()) {
            return true;
        }

        $deliveryOptions = $checkoutSession->getDeliveryOptions();
        $deliveryOptionKey = isset($requestParameters['delivery_option']) && is_string($requestParameters['delivery_option'])
            ? $requestParameters['delivery_option']
            : (string) $checkoutSession->getSelectedDeliveryOption();

        if ($deliveryOptionKey === '' || empty($deliveryOptions[$deliveryOptionKey])) {
            $this->validationErrors['shipping'] = [
                'delivery_option' => $this->translator->trans('Please select a shipping method.', [], 'Modules.Onepagecheckout.Shop'),
            ];

            return false;
        }

        $currentDeliveryOption = $deliveryOptions[$deliveryOptionKey];
        $isComplete = true;

        if (!empty($currentDeliveryOption['is_module']) && !empty($currentDeliveryOption['external_module_name'])) {
            $controllerErrorsBeforeHook = $this->getControllerErrors();
            $hookParameters = [
                'step_name' => 'delivery',
                'request_params' => $requestParameters,
                'completed' => &$isComplete,
            ];
            ($this->moduleStepHookRunner)($currentDeliveryOption['external_module_name'], $hookParameters);
            // A module sets "completed" to false through the reference in the hook parameters.
            /** @var bool $isComplete */
            if (!$isComplete) {
                $this->validationErrors['shipping'] = [
                    'delivery_option' => $this->getModuleShippingErrors($controllerErrorsBeforeHook),
                ];
            }
        }

        return $isComplete;
    }

    /**
     * @return array<int,mixed>
     */
    private function getControllerErrors(): array
    {
        return $this->context->controller->errors ?? [];
    }

    /**
     * @param array<int,mixed> $controllerErrorsBeforeHook
     *
     * @return array<int,string>
     */
    private function getModuleShippingErrors(array $controllerErrorsBeforeHook): array
    {
        $newErrors = array_slice($this->getControllerErrors(), count($controllerErrorsBeforeHook));
        $messages = [];

        foreach ($newErrors as $error) {
            if (!is_string($error) || trim($error) === '' || in_array($error, $messages, true)) {
                continue;
            }

            $messages[] = $error;
        }

        if ($messages === []) {
            $messages[] = $this->translator->trans(
                'Please complete the selected shipping method.',
                [],
                'Modules.Onepagecheckout.Shop'
            );
        }

        return $messages;
    }

    /**
     * @param array<string,mixed> $requestParameters
     */
    private function validatePaymentSection(\CheckoutSession $checkoutSession, array $requestParameters): bool
    {
        $isFree = 0 == (float) $checkoutSession->getCart()->getOrderTotal(true, \Cart::BOTH);
        $paymentOptions = $this->paymentSelectionKeyBuilder->enrichPaymentOptions(
            (array) $this->paymentOptionsFinder->present($isFree)
        );
        $selectedPaymentModule = trim((string) ($requestParameters['paymentMethod'] ?? $this->getSelectedPaymentModule()));

        if ($isFree || empty($paymentOptions) || $selectedPaymentModule !== '') {
            return true;
        }

        $this->validationErrors['payment'] = [
            'paymentMethod' => $this->translator->trans('Please select a payment method.', [], 'Modules.Onepagecheckout.Shop'),
        ];

        return false;
    }

    /**
     * @param array<string,mixed> $requestParameters
     */
    private function validateConditionsSection(array $requestParameters): bool
    {
        $conditionsToApprove = (array) $this->conditionsToApproveFinder->getConditionsToApproveForTemplate();
        $submittedConditions = $requestParameters['conditions_to_approve'] ?? [];

        if (!is_array($submittedConditions)) {
            $submittedConditions = [];
        }

        foreach (array_keys($conditionsToApprove) as $conditionIdentifier) {
            if (!empty($submittedConditions[$conditionIdentifier])) {
                continue;
            }

            $this->validationErrors['conditions'] = [
                'conditions_to_approve' => $this->translator->trans('Please accept the terms of service.', [], 'Modules.Onepagecheckout.Shop'),
            ];

            return false;
        }

        return true;
    }

    /**
     * @param array<string,bool> $validationResult
     */
    private function isAllSectionsValid(array $validationResult): bool
    {
        return $validationResult['identity']
            && $validationResult['address']
            && $validationResult['shipping']
            && $validationResult['payment']
            && $validationResult['conditions'];
    }

    /**
     * @param array<string,mixed> $requestParameters
     */
    private function saveAllSections(\CheckoutSession $checkoutSession, array $requestParameters): bool
    {
        $customer = $this->context->customer;
        $isGuestFlow = !$customer->isLogged() || $customer->isGuest();
        if ($isGuestFlow) {
            $hookResult = array_reduce(
                \Hook::exec('actionSubmitAccountBefore', [], null, true),
                static function ($carry, $item) {
                    return $carry && $item;
                },
                true
            );
            if (!$hookResult) {
                return false;
            }
        }

        $addressIds = $this->opcForm->fillWith($requestParameters)->submit();
        if (!$addressIds) {
            $this->validationErrors['address'] = $this->opcForm->getErrors();

            return false;
        }

        // Must run BEFORE the cart address pointers are set: Context::updateCustomer() resets both
        // cart pointers to the customer's first address, which would discard a separate invoice address.
        $customer = $checkoutSession->getCustomer();
        if ($customer->isGuest() || empty($customer->firstname) || empty($customer->lastname)) {
            $address = new \Address($addressIds['id_address_delivery'], (int) $this->context->language->id);
            if ($address->id && (!empty($address->firstname) || !empty($address->lastname))) {
                $customer->firstname = $address->firstname;
                $customer->lastname = $address->lastname;
                $customer->save();
                $this->context->updateCustomer($customer);
            }
        }

        $checkoutSession->setIdAddressDelivery($addressIds['id_address_delivery']);
        $checkoutSession->setIdAddressInvoice($addressIds['id_address_invoice']);

        if (
            !$this->context->cart->isVirtualCart()
            && isset($requestParameters['delivery_option'])
            && is_string($requestParameters['delivery_option'])
            && $requestParameters['delivery_option'] !== ''
        ) {
            $checkoutSession->setDeliveryOption([
                (int) $addressIds['id_address_delivery'] => $requestParameters['delivery_option'],
            ]);
        }

        if (isset($requestParameters['delivery_message'])) {
            $checkoutSession->setMessage($requestParameters['delivery_message']);
        }

        if ((bool) \Configuration::get('PS_RECYCLABLE_PACK')) {
            $checkoutSession->setRecyclable($requestParameters['recyclable'] ?? false);
        }

        if ((bool) \Configuration::get('PS_GIFT_WRAPPING')) {
            $useGift = $requestParameters['gift'] ?? false;
            $checkoutSession->setGift(
                $useGift,
                $useGift ? ($requestParameters['gift_message'] ?? '') : ''
            );
        }

        \Hook::exec('actionCarrierProcess', ['cart' => $checkoutSession->getCart()]);

        return true;
    }

    /**
     * @param array<string,mixed> $submittedValues
     *
     * @return array<string,mixed>
     */
    private function buildFailureResult(array $submittedValues): array
    {
        $persistedSubmittedValues = $this->filterPersistedSubmittedValues($submittedValues);

        return [
            'success' => false,
            'validation_errors' => $this->validationErrors,
            'form_errors' => $this->opcForm->getErrors(),
            'submitted_values' => $persistedSubmittedValues,
            'persisted_state' => $this->opcForm->buildPersistedSubmissionState(
                $persistedSubmittedValues,
                $this->validationErrors
            ),
        ];
    }

    /**
     * @param array<string,mixed> $submittedValues
     *
     * @return array<string,mixed>
     */
    private function filterPersistedSubmittedValues(array $submittedValues): array
    {
        unset(
            $submittedValues['ajax'],
            $submittedValues['action'],
            $submittedValues['static_token'],
            $submittedValues['token'],
            $submittedValues['paymentMethod']
        );

        $submittedValues = $this->filterPersistableAddressSelections($submittedValues);

        return array_filter(
            $submittedValues,
            static fn ($value): bool => is_scalar($value) || is_array($value) || $value === null
        );
    }

    /**
     * Keep only address ids that still resolve to a real address owned by the current checkout customer.
     * This avoids restoring a stale temp preview address as a selected saved address after a failed submit.
     *
     * @param array<string,mixed> $submittedValues
     *
     * @return array<string,mixed>
     */
    private function filterPersistableAddressSelections(array $submittedValues): array
    {
        foreach (['id_address_delivery', 'id_address_invoice'] as $fieldName) {
            $addressId = (int) ($submittedValues[$fieldName] ?? 0);

            if (!$this->findOwnedAddress($addressId)) {
                unset($submittedValues[$fieldName]);
            }
        }

        return $submittedValues;
    }

    protected function findOwnedAddress(int $addressId): ?\Address
    {
        $customerId = (int) ($this->context->customer->id ?? 0);
        if ($addressId <= 0 || $customerId <= 0 || !\Customer::customerHasAddress($customerId, $addressId)) {
            return null;
        }

        $address = new \Address($addressId, (int) ($this->context->language->id ?? 0));

        return \Validate::isLoadedObject($address) && (int) $address->deleted === 0 ? $address : null;
    }

    private function getSelectedPaymentModule(): string
    {
        if (!isset($this->context->cookie)) {
            return '';
        }

        return (string) ($this->context->cookie->__get('opc_selected_payment_module') ?: '');
    }
}
