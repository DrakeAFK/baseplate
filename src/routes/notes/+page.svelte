<script lang="ts">
	import { api } from '$lib/client/api';
	import { goto, invalidateAll } from '$app/navigation';
	import { formatRelative, formatDate } from '$lib/utils/dates';
	import Modal from '$lib/components/ui/Modal.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { PageData } from './$types';
	let importing = $state(false),
		importTitle = $state(''),
		importBody = $state(''),
		importProject = $state(''),
		busy = $state(false);
	async function importNote() {
		busy = true;
		error = '';
		try {
			const result = await api<{ href: string }>('/api/import', {
				title: importTitle,
				body: importBody,
				projectId: importProject || undefined
			});
			importing = false;
			await goto(result.href);
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	let { data }: { data: PageData } = $props();
	let q = $state(''),
		kind = $state('all'),
		project = $state(''),
		error = $state('');
	const filtered = $derived(
		data.notes.filter(
			(item) =>
				(kind === 'all' || item.note.kind === kind) &&
				(!project || item.project?.id === project) &&
				`${item.note.title} ${item.note.excerpt}`.toLowerCase().includes(q.toLowerCase())
		)
	);
	async function restore(id: string) {
		try {
			await api(`/api/notes/${id}/restore`, {});
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		}
	}
</script>

<div class="page">
	<header class="page-heading">
		<div>
			<p class="eyebrow">A place for the thinking</p>
			<h1>{data.archived ? 'Archived notes' : 'Notes'}</h1>
			<p class="subtitle">Working ideas, references, and decisions worth keeping.</p>
		</div>
		<div class="actions">
			<button class="button" onclick={() => (importing = true)}>Import Markdown</button><button
				class="button primary"
				onclick={() => window.dispatchEvent(new CustomEvent('bp:create', { detail: 'note' }))}
				><Icon name="plus" size={18} />New note</button
			>
		</div>
	</header>
	<div class="filter-bar">
		<label class="search-field"
			><Icon name="search" size={18} /><input
				aria-label="Filter notes"
				bind:value={q}
				placeholder="Find a note…"
			/></label
		><select aria-label="Note type" bind:value={kind}
			><option value="all">All types</option><option value="note">Working notes</option><option
				value="doc">References</option
			><option value="decision">Decisions</option><option value="meeting">Meetings</option><option
				value="daily">Daily notes</option
			><option value="project_home">Project overviews</option></select
		><select aria-label="Note project" bind:value={project}
			><option value="">All projects</option>{#each data.projects as p}<option value={p.id}
					>{p.title}</option
				>{/each}</select
		>
	</div>
	<div class="section-heading">
		<p class="muted">{filtered.length} document{filtered.length === 1 ? '' : 's'}</p>
		<a class="text-link" href={data.archived ? '/notes' : '/notes?archived'}
			>{data.archived ? 'Back to notes' : 'View archive'}</a
		>
	</div>
	{#if error}<p class="error">{error}</p>{/if}
	<div class="document-list">
		{#each filtered as item}<div class="document-row">
				<a href={item.href ?? '/notes'}
					><Icon name={item.note.kind === 'meeting' ? 'clock' : 'notes'} />
					<div>
						<h3>{item.note.kind === 'daily' ? formatDate(item.note.title) : item.note.title}</h3>
						<p>{item.note.excerpt || 'Open to continue writing'}</p>
						<small
							>{item.project?.title ?? 'Workspace'} · {formatRelative(item.note.updated_at)}</small
						>
					</div>
					<span class="badge"
						>{item.note.kind === 'doc' ? 'Reference' : item.note.kind.replaceAll('_', ' ')}</span
					></a
				>{#if data.archived}<button class="button small" onclick={() => restore(item.note.id)}
						>Restore</button
					>{/if}
			</div>{:else}<div class="empty">
				<Icon name="notes" size={30} />
				<h2>{q ? 'No matching notes' : 'Room for a new idea.'}</h2>
				<p>Capture a working thought, a reference, or the reason behind a decision.</p>
			</div>{/each}
	</div>
</div>

{#if importing}<Modal title="Import Markdown" onClose={() => (importing = false)}
		><div class="form-stack">
			<p class="muted">Preview and edit before importing. Your existing notes are preserved.</p>
			<input
				type="file"
				accept=".md,.markdown,.txt"
				aria-label="Choose Markdown file"
				onchange={async (e) => {
					const file = e.currentTarget.files?.[0];
					if (file) {
						if (file.size > 2_000_000) {
							error = 'Choose a file smaller than 2 MB';
							return;
						}
						importTitle = file.name.replace(/\.(md|markdown|txt)$/i, '');
						importBody = await file.text();
					}
				}}
			/><label>Title<input bind:value={importTitle} maxlength="180" /></label><label
				>Project<select bind:value={importProject}
					><option value="">Quick Work</option>{#each data.projects as project}<option
							value={project.id}>{project.title}</option
						>{/each}</select
				></label
			><label>Markdown<textarea rows="10" bind:value={importBody}></textarea></label>{#if error}<p
					class="error"
				>
					{error}
				</p>{/if}
			<div class="form-footer">
				<button
					class="button primary"
					onclick={importNote}
					disabled={busy || !importTitle.trim() || !importBody.trim()}
					>{busy ? 'Importing…' : 'Import as a new note'}</button
				>
			</div>
		</div></Modal
	>{/if}
