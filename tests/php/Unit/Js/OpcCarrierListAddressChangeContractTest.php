<?php

declare(strict_types=1);

namespace Tests\Unit\Js;

use PHPUnit\Framework\TestCase;

class OpcCarrierListAddressChangeContractTest extends TestCase
{
    private function getScript(): string
    {
        return (string) file_get_contents(
            _PS_ROOT_DIR_ . '/modules/ps_onepagecheckout/views/js/opc-carrier-list.js'
        );
    }

    public function testAPersistedAddressWithAnotherCarrierContextRefreshesAListedSection(): void
    {
        $script = $this->getScript();

        self::assertStringContainsString(
            '...collectVisibleAddressContext(document, OPC_SELECTORS.opc.deliveryFields, DELIVERY_ADDRESS_CONTEXT_FIELDS),',
            $script
        );
        self::assertStringContainsString('...collectBillingAddressContext(document),', $script);
        self::assertStringContainsString('let persistedCarrierAddressContext = getCarrierAddressContext();', $script);

        $handlerStart = strpos($script, 'prestashop.on(OPC_EVENTS.opcAddressPersisted, (response) => {');
        self::assertNotFalse($handlerStart);
        $handler = substr($script, $handlerStart, 1200);

        self::assertStringContainsString(
            "if (response && response.address_persisted) {\n    persistedCarrierAddressContext = getCarrierAddressContext();",
            $handler
        );
        self::assertStringContainsString(
            "persistedCarrierAddressContext !== previousCarrierAddressContext\n    && getCarrierOptionsState() === OPC_OPTION_LIST_STATE.AVAILABLE",
            $handler
        );
        self::assertLessThan(
            strpos($handler, 'persistedCarrierAddressContext !== previousCarrierAddressContext'),
            strpos($handler, 'resolvePendingCountryChangeAfterPersist(response);')
        );
        self::assertLessThan(
            strpos($handler, 'carrierReadiness.refreshReadiness();'),
            strpos($handler, 'fetchCarriers();')
        );
    }
}
