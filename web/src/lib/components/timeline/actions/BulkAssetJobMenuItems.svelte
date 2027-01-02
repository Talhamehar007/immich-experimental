<script lang="ts">
  import ActionMenuItem from '#lib/components/ActionMenuItem.svelte';
  import type { ActionItem } from '@immich/ui';

  interface Props {
    actions: {
      RefreshFacesJob: ActionItem;
      RefreshMetadataJob: ActionItem;
      RegenerateThumbnailJob: ActionItem;
      RefreshSmartSearchJob: ActionItem;
      RefreshOcrJob: ActionItem;
      TranscodeVideoJob: ActionItem;
      RegenerateTrickplayJob: ActionItem;
    };
  }

  let { actions }: Props = $props();
</script>

<hr />
<ActionMenuItem action={actions.RefreshFacesJob} />
<ActionMenuItem action={actions.RefreshMetadataJob} />
<ActionMenuItem action={actions.RegenerateThumbnailJob} />
<ActionMenuItem action={actions.RefreshSmartSearchJob} />
<ActionMenuItem action={actions.RefreshOcrJob} />
<ActionMenuItem action={actions.TranscodeVideoJob} />
<ActionMenuItem action={actions.RegenerateTrickplayJob} />
