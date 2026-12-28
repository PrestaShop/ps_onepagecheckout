{**
 * For the full copyright and license information, please view the
 * LICENSE.md file that was distributed with this source code.
 *}

{**
 * OPC — Terms & conditions partial (AJAX refresh)
 * Variables: $conditions_to_approve
 *}

{if $conditions_to_approve|count}
  <form id="conditions-to-approve" class="js-conditions-to-approve mt-3" method="GET">
  {foreach from=$conditions_to_approve item="condition" key="condition_name"}
    <div class="form-check">
      <input id="conditions_to_approve[{$condition_name}]"
             name="conditions_to_approve[{$condition_name}]"
             required
             type="checkbox"
             value="1"
             class="form-check-input"
      >
      <label class="js-terms form-check-label" for="conditions_to_approve[{$condition_name}]">
        {$condition nofilter}
      </label>
    </div>
  {/foreach}
  </form>
{/if}
