<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import { closeWindow } from '../../state/window-close';
  import Button from '../common/Button.svelte';
  import SwitchRow from '../common/SwitchRow.svelte';
  const ui = useModel();
  let remember = $state(false);
  function choose(action: 'tray' | 'quit') {
    if (remember) ui.settings.set('closeAction', action);
    ui.nav.dismissSheet(); closeWindow(action, key => ui.t(key));
  }
</script>
<p class="hint">{ui.t('window.closeHint')}</p>
<div class="remember"><SwitchRow label={ui.t('window.closeRemember')} checked={remember} onchange={value => remember = value} /></div>
<Button wide onclick={() => choose('tray')}>{ui.t('window.closeTray')}</Button><Button variant="ghost" wide onclick={() => choose('quit')}>{ui.t('window.closeQuit')}</Button>
<style>
  .hint { margin-bottom: var(--space-3); }
  .remember { margin-bottom: var(--space-4); }
</style>
