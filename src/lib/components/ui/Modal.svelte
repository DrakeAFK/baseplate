<script lang="ts">
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
	let { title, onClose, children }: { title: string; onClose: () => void; children: Snippet } =
		$props();
	let element: HTMLDialogElement;
	onMount(() => {
		const before = document.activeElement as HTMLElement;
		element.showModal();
		return () => before?.focus();
	});
</script>

<dialog
	bind:this={element}
	class="modal"
	oncancel={(event) => {
		event.preventDefault();
		onClose();
	}}
	aria-label={title}
>
	<div class="modal-heading">
		<h2>{title}</h2>
		<button class="icon-button" aria-label="Close dialog" onclick={onClose}
			><Icon name="close" /></button
		>
	</div>
	{@render children()}
</dialog>
