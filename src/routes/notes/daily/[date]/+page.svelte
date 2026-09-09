<script lang="ts">
	import DocumentView from '$lib/components/editor/DocumentView.svelte';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
</script>

{#key data.daily.note.id}<DocumentView document={data.daily} />{/key}
