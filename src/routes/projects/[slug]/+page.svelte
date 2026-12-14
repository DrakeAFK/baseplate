<script lang="ts">
	import { page } from '$app/state';
	import { invalidateAll, goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import { api } from '#lib/client/api.js';
	import { formatDate, formatRelative } from '#lib/utils/dates.js';
	import Icon from '#lib/components/ui/Icon.svelte';
	import Modal from '#lib/components/ui/Modal.svelte';
	import TaskNode from '#lib/components/tasks/TaskNode.svelte';
	import TaskComposer from '#lib/components/tasks/TaskComposer.svelte';
	import type { TaskTreeItem } from '#lib/types/models.js';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let tab = $state('work'),
		settings = $state(false),
		closed = $state(false),
		busy = $state(false),
		error = $state('');
	let title = $state(untrack(() => data.project.title)),
		summary = $state(untrack(() => data.project.summary)),
		status = $state(untrack(() => data.project.status)),
		kind = $state(untrack(() => data.project.kind));
	const roots = $derived(Object.values(data.taskGroups).flat());
	const hasOpen = (task: TaskTreeItem): boolean =>
		!['done', 'cancelled'].includes(task.status) || task.children.some(hasOpen);
	const tasks = $derived(roots.filter((t) => (closed ? !hasOpen(t) : hasOpen(t))));
	const notes = $derived(Object.values(data.notesByKind).flat());
	const brief = $derived(
		data.homeNote?.body
			.replace(/^#{1,6}\s+.*$/gm, '')
			.replace(/<!--.*?-->/g, '')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 420) ?? ''
	);
	$effect(() => {
		const hash = page.url.hash;
		if (hash.startsWith('#task-')) tab = 'work';
		else if (hash === '#notes' || hash === '#meetings') tab = 'notes';
	});
	function edit() {
		title = data.project.title;
		summary = data.project.summary;
		status = data.project.status;
		kind = data.project.kind;
		settings = true;
	}
	async function save() {
		busy = true;
		error = '';
		try {
			await api(`/api/projects/${data.project.id}`, { title, summary, status, kind }, 'PATCH');
			settings = false;
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
</script>

<div class="page">
	<a href="/projects" class="back-link"><Icon name="back" size={16} />All projects</a>
	<header class="page-heading project-heading">
		<div>
			<p class="eyebrow">
				{data.project.kind === 'perpetual' ? 'Ongoing work' : 'Project'} · {data.project.status.replaceAll(
					'_',
					' '
				)}
			</p>
			<h1>{data.project.title}</h1>
			{#if data.project.summary}<p class="subtitle">{data.project.summary}</p>{/if}
		</div>
		<div class="actions">
			<a href={`/api/projects/${data.project.id}/context`} class="button" download>
				<Icon name="download" size={17} />Export context
			</a><button class="icon-button" onclick={edit} aria-label="Project settings">
				<Icon name="settings" />
			</button>
		</div>
	</header>
	<div class="project-tabs" role="tablist" aria-label="Project views">
		{#each ['work', 'notes', 'activity'] as view}<button
				role="tab"
				aria-selected={tab === view}
				class:active={tab === view}
				onclick={() => (tab = view)}
			>
				{view === 'work' ? 'Work' : view === 'notes' ? 'Notes & knowledge' : 'Activity'}
			</button>{/each}
	</div>
	{#if tab === 'work'}<div class="project-workspace">
			<div class="project-task-column">
				<div class="section-heading">
					<h2>{closed ? 'Completed & cancelled' : 'Next steps'}</h2>
					<button class="text-link" onclick={() => (closed = !closed)}>
						{closed ? 'Show open work' : 'Show completed'}
					</button>
				</div>
				<div class="task-list">
					{#each tasks as task (task.id)}<TaskNode
							item={task}
							project={data.project}
							highlightedTaskId={page.url.hash.startsWith('#task-') ? page.url.hash.slice(6) : null}
						/>{:else}<div class="empty compact">
							<h3>{closed ? 'No completed tasks' : 'No open tasks'}</h3>
							<p>Add a task below.</p>
						</div>{/each}<TaskComposer projectId={data.project.id} />
				</div>
			</div>
			<aside class="project-context" aria-label="Project context">
				<div class="project-context-heading">
					<h2>Overview</h2>
					{#if data.homeNote}<a
							class="text-link"
							href={`/projects/${data.project.slug}/notes/${data.homeNote.note.id}`}
						>
							Open <Icon name="arrow" size={15} />
						</a>{/if}
				</div>
				<p class="project-brief">
					{brief ||
						data.project.summary ||
						'Write down the direction and current state of this project.'}
				</p>
				{#if data.notesByKind.decision.length}<div class="project-context-group">
						<h3>Decisions</h3>
						{#each data.notesByKind.decision.slice(0, 3) as note}<a
								href={`/projects/${data.project.slug}/notes/${note.id}`}
							>
								<span>{note.title}</span><Icon name="arrow" size={15} />
							</a>{/each}
					</div>{/if}
				{#if data.notesByKind.note.length || data.notesByKind.doc.length}<div
						class="project-context-group"
					>
						<h3>Recent notes</h3>
						{#each [...data.notesByKind.note, ...data.notesByKind.doc]
							.sort((a, b) => b.updated_at.localeCompare(a.updated_at))
							.slice(0, 3) as note}<a href={`/projects/${data.project.slug}/notes/${note.id}`}>
								<span>{note.title}</span><Icon name="arrow" size={15} />
							</a>{/each}
					</div>{/if}
			</aside>
		</div>
	{:else if tab === 'notes'}<div class="section-heading">
			<h2>Notes and documents</h2>
			<div class="actions">
				<button
					class="button small"
					onclick={() => window.dispatchEvent(new CustomEvent('bp:create', { detail: 'meeting' }))}
				>
					New meeting
				</button><button
					class="button primary small"
					onclick={() => window.dispatchEvent(new CustomEvent('bp:create', { detail: 'note' }))}
				>
					<Icon name="plus" size={16} />New note
				</button>
			</div>
		</div>
		<div class="document-list">
			{#if data.homeNote}<a href={`/projects/${data.project.slug}/notes/${data.homeNote.note.id}`}>
					<Icon name="projects" />
					<div>
						<h3>Project overview</h3>
						<p>{data.homeNote.note.excerpt}</p>
					</div>
					<span class="badge">Overview</span>
				</a>{/if}{#each notes as note}<a href={`/projects/${data.project.slug}/notes/${note.id}`}>
					<Icon name="notes" />
					<div>
						<h3>{note.title}</h3>
						<p>{note.excerpt || 'Open to continue writing'}</p>
					</div>
					<span class="badge">{note.kind === 'doc' ? 'Reference' : note.kind}</span>
				</a>{/each}{#each data.meetings as meeting}<a
					href={`/projects/${data.project.slug}/meetings/${meeting.id}`}
				>
					<Icon name="clock" />
					<div>
						<h3>{meeting.title}</h3>
						<p>{formatDate(meeting.meeting_date)} · {meeting.task_count} linked actions</p>
					</div>
					<span class="badge">Meeting</span>
				</a>{/each}
		</div>
	{:else}<div class="section-heading">
			<h2>Recent activity</h2>
			<p class="muted">The latest saved work in this project</p>
		</div>
		<div class="activity-list">
			{#each data.activity as activity}<a href={activity.href ?? '#'}>
					<span class="activity-dot"></span>
					<div>
						<h3>{activity.title}</h3>
						<p>{activity.type} · Updated {formatRelative(activity.updatedAt)}</p>
					</div>
					<Icon name="chevron" size={16} />
				</a>{:else}<div class="empty">Work you add or update will appear here.</div>{/each}
		</div>{/if}
</div>
{#if settings}<Modal title="Project settings" onClose={() => (settings = false)}>
		<form
			class="form-stack"
			onsubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			<label>Name<input bind:value={title} maxlength="140" required /></label><label>
				Outcome / purpose<textarea bind:value={summary} rows="3" maxlength="500"></textarea>
			</label>
			<div class="form-grid">
				<label>
					Status<select bind:value={status}>
						{#each ['active', 'on_hold', 'completed', 'archived'] as option}<option value={option}>
								{option.replaceAll('_', ' ')}
							</option>{/each}
					</select>
				</label><label>
					Kind<select bind:value={kind}>
						<option value="standard">Project</option><option value="perpetual">Ongoing work</option>
					</select>
				</label>
			</div>
			<p class="muted small-text">
				Renaming keeps existing links and files connected. Archived projects remain recoverable.
			</p>
			{#if error}<p class="error">{error}</p>{/if}
			<div class="form-footer">
				<button class="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
			</div>
		</form>
	</Modal>{/if}
