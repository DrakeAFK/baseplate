<script lang="ts">
	import { page } from '$app/state';
	import { invalidateAll, goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import { api } from '#lib/client/api.js';
	import { formatRelative } from '#lib/utils/dates.js';
	import { taskFromSelection } from '#lib/utils/task-selection.js';
	import type { NoteDocument, MeetingDocument } from '#lib/types/models.js';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import Icon from '../ui/Icon.svelte';
	import Modal from '../ui/Modal.svelte';
	let { document }: { document: NoteDocument | MeetingDocument } = $props();
	let view = $state(untrack(() => document)),
		edit = $state(false),
		title = $state(''),
		kind = $state('note'),
		date = $state(''),
		error = $state(''),
		message = $state(''),
		busy = $state(false),
		targetProject = $state('');
	let editor = $state<MarkdownEditor>(null!);
	$effect(() => {
		view = document;
	});
	const meeting = $derived('meeting' in view ? view.meeting : null);
	const saveUrl = $derived(
		meeting ? `/api/meetings/${meeting.id}/content` : `/api/notes/${view.note.id}/content`
	);
	const back = $derived(view.project ? `/projects/${view.project.slug}#notes` : '/notes');
	const editableKind = $derived(['note', 'doc', 'decision'].includes(view.note.kind));
	const projects = $derived(page.data.shell.allProjects);
	function metadata() {
		title = view.note.title;
		kind = view.note.kind;
		date = meeting?.meeting_date ?? '';
		edit = true;
	}
	async function saveMeta() {
		busy = true;
		error = '';
		try {
			if (!(await editor.flush())) throw new Error('Save or resolve the draft first');
			await api(
				meeting ? `/api/meetings/${meeting.id}` : `/api/notes/${view.note.id}`,
				meeting ? { title, meeting_date: date } : { title, ...(editableKind ? { kind } : {}) },
				'PATCH'
			);
			edit = false;
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	async function extract() {
		busy = true;
		error = '';
		try {
			if (!(await editor.flush())) throw new Error('Save or resolve the draft first');
			const projectId =
				view.project?.id || targetProject || projects.find((p) => p.slug === 'quick-work')?.id;
			const result = await api<{ tasks: unknown[] }>(`/api/notes/${view.note.id}/extract`, {
				projectId
			});
			message = result.tasks.length
				? `${result.tasks.length} action${result.tasks.length === 1 ? '' : 's'} linked to work.`
				: 'Existing actions updated. Add Markdown checkboxes to create more.';
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	async function createTaskFromNote(selectedText: string) {
		const draft = taskFromSelection(selectedText);
		const projectId =
			view.project?.id ||
			targetProject ||
			projects.find((project) => project.slug === 'quick-work')?.id;
		if (!projectId) throw new Error('Choose a project for this task.');
		await api('/api/tasks', {
			projectId,
			title: draft.title,
			description: draft.description,
			sourceNoteId: view.note.id,
			...(meeting ? { sourceMeetingId: meeting.id } : {})
		});
		await invalidateAll();
	}
	async function archive() {
		busy = true;
		try {
			if (!(await editor.flush())) return;
			await api(
				`/api/${meeting ? 'meetings' : 'notes'}/${meeting?.id ?? view.note.id}/${view.note.archived_at ? 'restore' : 'archive'}`,
				{}
			);
			await goto(back);
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	async function download() {
		if (!(await editor.flush())) return;
		const a = window.document.createElement('a');
		const url = URL.createObjectURL(new Blob([view.body], { type: 'text/markdown' }));
		a.href = url;
		a.download = `${view.note.title.replace(/[^\p{L}\p{N} -]/gu, '') || 'note'}.md`;
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<div class="page document-page">
	<a class="back-link" href={back}>
		<Icon name="back" size={16} />{view.project?.title ?? 'All notes'}
	</a>
	<header class="page-heading">
		<div>
			<p class="eyebrow">
				{view.note.kind.replaceAll('_', ' ')} · Updated {formatRelative(view.note.updated_at)}
			</p>
			<h1>{view.note.title}</h1>
		</div>
		<div class="actions">
			<button class="button small" onclick={download}>
				<Icon name="download" size={16} />Export
			</button><button class="button small" onclick={metadata}>Edit details</button>
		</div>
	</header>
	{#if view.missing}<div class="notice warning">
			This document’s file is missing. History may contain a recoverable copy. A new save will
			recreate the file.
		</div>{/if}{#if error}<p class="notice error" role="alert">{error}</p>{/if}{#if message}<p
			class="notice success"
			role="status"
		>
			{message}
		</p>{/if}
	{#key view.note.id}<MarkdownEditor
			bind:this={editor}
			value={view.body}
			revision={view.revision}
			noteId={view.note.id}
			{saveUrl}
			previewHtml={view.html}
			label={view.note.title}
			onCreateTask={createTaskFromNote}
			onSaved={(payload) => {
				view = (payload as { document: typeof view }).document;
			}}
		/>{/key}
	<div class="document-bottom">
		<section>
			<h2>Turn thinking into action</h2>
			<p class="muted">
				Select text above and use Task from selection to make a linked task. For checkboxes, write <code>
					- [ ] Follow up
				</code> and link the checklist to Work so completion updates the note.
			</p>
			<div class="actions">
				{#if !view.project}<select
						aria-label="Project for tasks from this note"
						bind:value={targetProject}
					>
						<option value="">Quick Work</option>{#each projects as project}<option
								value={project.id}
							>
								{project.title}
							</option>{/each}
					</select>{/if}<button class="button" onclick={extract} disabled={busy}>
					<Icon name="tasks" size={17} />Link checkboxes
				</button>
			</div>
		</section>
		<section>
			<h2>Linked here<span class="count">{view.backlinks.length}</span></h2>
			{#each view.backlinks as link}<a class="backlink" href={link.href ?? back}>
					<strong>{link.title}</strong><span>{link.projectTitle ?? 'Workspace'}</span>
					<p>{link.snippet}</p>
				</a>{:else}<p class="muted">Links from other notes and tasks will appear here.</p>{/each}
		</section>
	</div>
	{#if 'relatedTasks' in view && view.relatedTasks.length}<section class="work-section">
			<h2>Linked actions</h2>
			{#each view.relatedTasks as task}<a
					class="linked-action"
					href={`/projects/${projects.find((p) => p.id === task.project_id)?.slug}#task-${task.id}`}
				>
					<Icon name={task.status === 'done' ? 'check' : 'tasks'} size={17} /><span>
						{task.title}
					</span><small>{task.status.replaceAll('_', ' ')}</small>
				</a>{/each}
		</section>{/if}
</div>
{#if edit}<Modal title="Document details" onClose={() => (edit = false)}>
		<form
			class="form-stack"
			onsubmit={(e) => {
				e.preventDefault();
				void saveMeta();
			}}
		>
			<label>
				Title<input bind:value={title} maxlength="180" required />
			</label>{#if editableKind}<label>
					Type<select bind:value={kind}>
						<option value="note">Working note</option><option value="doc">Reference</option><option
							value="decision"
						>
							Decision
						</option>
					</select>
				</label>{/if}{#if meeting}<label>
					Meeting date<input type="date" bind:value={date} required />
				</label>{/if}{#if error}<p class="error">{error}</p>{/if}
			<div class="form-footer">
				{#if editableKind || meeting}<button
						type="button"
						class="button quiet"
						onclick={archive}
						disabled={busy}
					>
						{view.note.archived_at ? 'Restore' : 'Archive'}
					</button>{/if}<button class="button primary" disabled={busy}>Save details</button>
			</div>
		</form>
	</Modal>{/if}
