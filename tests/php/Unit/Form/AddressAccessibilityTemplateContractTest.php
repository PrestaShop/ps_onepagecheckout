<?php

/**
 * For the full copyright and license information, please view the
 * docs/licenses/LICENSE.txt file that was distributed with this source code.
 */

declare(strict_types=1);

namespace Tests\Unit\Form;

use PHPUnit\Framework\TestCase;

/**
 * The address dialogs announce their title, and the address cards do not nest controls inside a button.
 */
class AddressAccessibilityTemplateContractTest extends TestCase
{
    public function testTheAddressDialogIsNamedByItsTitle(): void
    {
        $source = $this->templateSource('address-modal.tpl');

        self::assertStringContainsString('aria-labelledby="{$modal_id}-title"', $source);
        self::assertStringContainsString('<h2 id="{$modal_id}-title"', $source);
        self::assertStringNotContainsString('aria-label="Close"', $source);
    }

    public function testTheAddressCardsAreNotButtons(): void
    {
        // Each card holds a radio and an options menu: assistive technologies ignore controls nested in a button.
        self::assertStringNotContainsString('role="button"', $this->templateSource('address-list.tpl'));
    }

    private function templateSource(string $name): string
    {
        $path = _PS_ROOT_DIR_
            . '/modules/ps_onepagecheckout/views/templates/front/checkout/_partials/one-page-checkout/'
            . $name;

        self::assertFileExists($path);

        return (string) file_get_contents($path);
    }
}
