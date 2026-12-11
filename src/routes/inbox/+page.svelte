<script lang="ts">
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import { api } from '#lib/client/api.js';
	import { formatRelative } from '#lib/utils/dates.js';
	import Icon from '#lib/components/ui/Icon.svelte';
	import MarkdownEditor from '#lib/components/editor/MarkdownEditor.svelte';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let processed = $state(false),
		scratch = $state(false),
		projectId = $state(''),
		selected = $state<string[]>([]),
		busy = $state(false),
		error = $state('');
	const entries = $derived(processed ? data.processed : data.captures);
	async function process(ids: string[], action: string) {
		busy = true;
		error = '';
		try {
			for (const id of ids)
				await api(`/api/captures/${id}`, { action, projectId: projectId || undefined });
			selected = [];
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
			await invalidateAll();
		} finally {
			busy = false;
		}
	}
</script>

<div class="page">
	<header class="page-heading">
		<div>
			<p class="eyebrow">Unsorted</p>
			<h1>Inbox</h1>
			<p class="subtitle">Turn captures into tasks or notes, or archive them.</p>
		</div>
		<button
			class="button primary"
			onclick={() => window.dispatchEvent(new CustomEvent('bp:create'))}
			><Icon name="plus" size={18} />Capture</button
		>
	</header>
	<div class="filter-bar">
		<div class="segmented">
			<button
				class:active={!processed}
				onclick={() => {
					processed = false;
					selected = [];
				}}>To sort <span>{data.captures.length}</span></button
			><button
				class:active={processed}
				onclick={() => {
					processed = true;
					selected = [];
				}}>Processed</button
			>
		</div>
		<select bind:value={projectId} aria-label="Destination project"
			><option value="">Send to Quick Work</option
			>{#each page.data.shell.allProjects as project}<option value={project.id}
					>Send to {project.title}</option
				>{/each}</select
		>
	</div>
	{#if error}<p class="error">{error}</p>{/if}{#if selected.length}<div class="bulk-bar">
			<strong>{selected.length} selected</strong><button
				class="button small"
				onclick={() => process(selected, 'task')}
				disabled={busy}>Make tasks</button
			><button class="button small" onclick={() => process(selected, 'daily')} disabled={busy}
				>Add to Today</button
			><button class="button small" onclick={() => process(selected, 'archive')} disabled={busy}
				>Archive</button
			>
		</div>{/if}
	<div class="capture-list">
		{#each entries as entry}<article class="capture-card">
				<div class="capture-top">
					{#if !processed}<input
							type="checkbox"
							bind:group={selected}
							value={entry.id}
							aria-label={`Select ${entry.body.slice(0, 60)}`}
						/>{/if}<small>{formatRelative(entry.created_at)}</small>{#if entry.result_href}<a
							class="text-link"
							href={entry.result_href}>Open saved item<Icon name="arrow" size={15} /></a
						>{/if}
				</div>
				<p class="capture-body">{entry.body}</p>
				<div class="capture-actions">
					{#if processed}<button
							class="button small"
							onclick={() => process([entry.id], 'restore')}
							disabled={busy}>Return to inbox</button
						>{:else}<button
							class="button small"
							onclick={() => process([entry.id], 'task')}
							disabled={busy}><Icon name="tasks" size={16} />Make task</button
						><button
							class="button small"
							onclick={() => process([entry.id], 'daily')}
							disabled={busy}>Add to Today</button
						><button
							class="button small"
							onclick={() => process([entry.id], 'note')}
							disabled={busy}>Make note</button
						><button
							class="button small"
							onclick={() => process([entry.id], 'decision')}
							disabled={busy}>Keep as decision</button
						><button
							class="icon-button"
							onclick={() => process([entry.id], 'archive')}
							disabled={busy}
							aria-label="Archive capture"><Icon name="archive" size={17} /></button
						>{/if}
				</div>
			</article>{:else}<div class="empty roomy">
				<Icon name="inbox" size={32} />
				<h2>{processed ? 'No processed items' : 'Inbox is empty'}</h2>
				<p>
					{processed
						? 'Items you sort or archive will appear here.'
						: 'Use Capture to add an item.'}
				</p>
			</div>{/each}
	</div>
	<section class="daily-section">
		<button class="disclosure-heading" onclick={() => (scratch = !scratch)} aria-expanded={scratch}
			><span
				><Icon name="notes" size={18} /><strong>Scratchpad</strong><span class="muted"
					>Your original freeform inbox</span
				></span
			><span>{scratch ? '−' : '+'}</span></button
		>{#if scratch}<MarkdownEditor
				value={data.document.body}
				revision={data.document.revision}
				noteId={data.document.note.id}
				saveUrl={`/api/notes/${data.document.note.id}/content`}
				previewHtml={data.document.html}
				label="Inbox scratchpad"
			/>{/if}
	</section>
</div>
