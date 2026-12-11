<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { api } from '#lib/client/api.js';
	import Icon from '../ui/Icon.svelte';
	let {
		projectId,
		parentTaskId = null,
		submitLabel = 'Add task',
		onCreated = () => {}
	}: {
		projectId: string;
		parentTaskId?: string | null;
		compact?: boolean;
		submitLabel?: string;
		onCreated?: () => void;
	} = $props();
	let title = $state(''),
		saving = $state(false),
		error = $state('');
	async function submit() {
		if (!title.trim() || saving) return;
		saving = true;
		error = '';
		try {
			await api('/api/tasks', { projectId, parentTaskId, title });
			title = '';
			await invalidateAll();
			onCreated();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			saving = false;
		}
	}
</script>

<form
	class="task-composer"
	onsubmit={(e) => {
		e.preventDefault();
		void submit();
	}}
>
	<Icon name="plus" size={19} /><input
		aria-label={parentTaskId ? 'Subtask title' : 'New task title'}
		bind:value={title}
		maxlength="240"
		placeholder={parentTaskId ? 'Add a next step…' : 'Add a task…'}
		required
	/><button class="button small" disabled={saving || !title.trim()}
		>{saving ? 'Adding…' : submitLabel}</button
	>
</form>
{#if error}<p class="error" role="alert">{error}</p>{/if}
