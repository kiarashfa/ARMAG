<script lang="ts">
  /**
   * `/user/`: your profile. ARMAG has no account, so the profile is what this browser keeps for
   * you: the armory, and the cloud save that can carry it to other devices.
   *
   * It is also the page Dropbox sends the visitor back to after connecting (its redirect address
   * is `/ARMAG/user/`), so it finishes that sign-in on load.
   */
  import { onMount } from 'svelte';

  import { cloudConfig } from '../../lib/cloud/config.ts';
  import { finishDropbox, isDropboxReturn, startAutoSave } from '../../lib/cloud/index.ts';
  import { cloudState } from '../../lib/cloud/state.ts';
  import { ARMORY_REPLACED_EVENT } from '../../lib/storage/armory-sync.ts';
  import { armoryStore } from '../../lib/storage/armory.ts';
  import type { ArmoryState } from '../../schemas/armory.ts';
  import CloudSave from './CloudSave.svelte';

  let { armoryPath, aboutPath }: { armoryPath: string; aboutPath: string } = $props();

  let armory = $state<ArmoryState | null>(null);
  let notice = $state('');
  let noticeError = $state(false);
  let ready = $state(false);

  const say = (message: string, error = false) => {
    notice = message;
    noticeError = error;
  };

  const arms = $derived(armory?.entries.length ?? 0);
  const owned = $derived(armory?.entries.filter((entry) => entry.ownership).length ?? 0);

  const read = () => {
    armory = armoryStore.read().value;
  };

  onMount(() => {
    read();
    ready = true;
    addEventListener(ARMORY_REPLACED_EVENT, read);
    addEventListener('storage', read);
    addEventListener(cloudConfig.events.changed, read);

    if (isDropboxReturn()) {
      say('Connecting Dropbox…');
      finishDropbox().then(
        (result) => {
          say(
            result.imported ? `Brought in ${result.imported} from Dropbox.` : 'Saved to Dropbox.',
          );
          read();
        },
        (error: unknown) =>
          say(error instanceof Error ? error.message : 'Dropbox did not connect.', true),
      );
    }
    if (cloudState()) startAutoSave();

    return () => {
      removeEventListener(ARMORY_REPLACED_EVENT, read);
      removeEventListener('storage', read);
      removeEventListener(cloudConfig.events.changed, read);
    };
  });

  const card = 'rounded-lg border border-line bg-surface-1 p-5';
</script>

{#if notice}
  <p
    role="status"
    class="type-data mt-6 rounded border px-4 py-3 text-sm text-ink {noticeError
      ? 'border-status-conflicting'
      : 'border-line-strong'} bg-surface-1"
  >
    {notice}
  </p>
{/if}

<div class="mt-6 grid gap-6 md:grid-cols-2">
  <section class={card} aria-labelledby="kept-title">
    <h2 id="kept-title" class="type-title text-xl text-ink">In this browser</h2>
    {#if !ready}
      <p class="type-body mt-3 text-sm text-ink-secondary">Reading what is stored here…</p>
    {:else if arms === 0}
      <p class="type-body mt-3 text-sm text-ink-secondary">
        Your armory is empty. Add the arms you own or follow and they are kept here.
      </p>
    {:else}
      <dl class="type-data mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
        <dt class="text-ink-muted">Armory</dt>
        <dd class="text-ink" data-testid="arms">
          {arms}
          {arms === 1 ? 'arm' : 'arms'} in {armory?.capacity} bays
        </dd>
        <dt class="text-ink-muted">Marked as owned</dt>
        <dd class="text-ink">{owned}</dd>
      </dl>
    {/if}
    <p class="type-body mt-4 text-sm text-ink-secondary">
      <a href={armoryPath} class="text-ui-accent">Open My Armory</a>
      to add, edit, back up or share it.
    </p>
    <p class="type-body mt-3 text-sm text-ink-secondary">
      There is no account and no server. Nothing leaves this browser unless you connect a cloud
      here, download a backup or share a link.
    </p>
  </section>

  <section class={card} aria-labelledby="cloud-title" data-testid="cloud-card">
    <h2 id="cloud-title" class="type-title text-xl text-ink">Cloud save</h2>
    <div class="mt-3">
      <CloudSave onresult={say} />
    </div>
    <p class="type-data mt-4 text-xs text-ink-muted">
      What is kept, and what ARMAG can see:
      <a href={`${aboutPath}#cloud-save`} class="text-ui-accent">About, Cloud save</a>.
    </p>
  </section>
</div>
