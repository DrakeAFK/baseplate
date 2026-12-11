<script lang="ts">
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import { api } from '#lib/client/api.js';
	import { formatDate } from '#lib/utils/dates.js';
	import MarkdownEditor from '#lib/components/editor/MarkdownEditor.svelte';
	import TaskNode from '#lib/components/tasks/TaskNode.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import type { TodayTask } from '#lib/types/models.js';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let editor = $state<MarkdownEditor>();
	let busy = $state(false),
		error = $state(''),
		message = $state('');
	let taskTitle = $state(''),
		taskProjectId = $state(''),
		linkProjectId = $state('');
	const shell = $derived(page.data.shell);
	const quickWorkId = $derived(shell.allProjects.find((p) => p.slug === 'quick-work')?.id ?? '');
	const today = $derived(data.dailyMeta.note_date);
	const focus = $derived(data.todayTasks.filter((t) => t.focused));
	const overdue = $derived(
		data.todayTasks.filter((t) => !t.focused && t.due_at && t.due_at < today)
	);
	const other = $derived(
		data.todayTasks.filter((t) => !t.focused && !(t.due_at && t.due_at < today))
	);
	const sections = $derived([
		{ title: 'Focus', items: focus },
		{ title: 'Overdue', items: overdue },
		{ title: 'Planned', items: other }
	]);
	function taskProject(task: TodayTask) {
		return shell.allProjects.find((p) => p.id === task.project_id);
	}
	async function carryForward() {
		busy = true;
		error = '';
		message = '';
		try {
			if (!(await editor?.flush())) return;
			const result = await api<{ added: number }>('/api/daily/carry-forward', {});
			await invalidateAll();
			message = `${result.added} item${result.added === 1 ? '' : 's'} carried forward.`;
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	async function addTask() {
		if (!taskTitle.trim()) return;
		busy = true;
		error = '';
		try {
			await api('/api/tasks', {
				projectId: taskProjectId || quickWorkId,
				title: taskTitle,
				scheduledFor: today
			});
			taskTitle = '';
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	async function linkCheckboxes() {
		busy = true;
		error = '';
		message = '';
		try {
			if (!(await editor?.flush())) return;
			const result = await api<{ tasks: unknown[] }>(`/api/notes/${data.daily.note.id}/extract`, {
				projectId: linkProjectId || quickWorkId
			});
			await invalidateAll();
			message = result.tasks.length
				? `${result.tasks.length} task${result.tasks.length === 1 ? '' : 's'} added.`
				: 'No new checkboxes.';
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	async function reminder(id: string, snooze = false) {
		try {
			await api(
				`/api/tasks/${id}`,
				snooze
					? {
							remind_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
							reminder_seen_at: null
						}
					: { reminder_seen_at: new Date().toISOString() },
				'PATCH'
			);
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		}
	}
</script>

<div class="page today-page">
	<header class="page-heading today-heading">
		<div>
			<h1>Today</h1>
			<p class="today-date">
				{new Intl.DateTimeFormat('en-US', {
					weekday: 'long',
					month: 'long',
					day: 'numeric'
				}).format(new Date(`${today}T12:00:00`))}
			</p>
		</div>
		<button class="button" onclick={() => window.dispatchEvent(new CustomEvent('bp:create'))}>
			<Icon name="plus" size={17} />Capture
		</button>
	</header>
	{#if error}<p class="error today-feedback" role="alert">{error}</p>{/if}
	{#if message}<p class="notice success today-feedback" role="status">{message}</p>{/if}
	{#if shell.reminders.length}
		<section class="reminders" aria-label="Reminders">
			<h2>Reminders</h2>
			{#each shell.reminders as item}
				<div class="reminder-row">
					<a href={`/projects/${item.projectSlug}#task-${item.id}`}
						>{item.title}<small>{item.projectTitle}</small></a
					>
					<button class="button small" onclick={() => reminder(item.id, true)}>In an hour</button>
					<button class="button quiet small" onclick={() => reminder(item.id)}>Dismiss</button>
				</div>
			{/each}
		</section>
	{/if}
	<div class="today-layout">
		<section class="today-note" aria-labelledby="today-note-title">
			<div class="today-section-head">
				<div>
					<h2 id="today-note-title">Note</h2>
				</div>
				{#if data.yesterdayNote}<a
						class="text-link"
						href={`/notes/daily/${data.yesterdayNote.date}`}
						>Previous note <Icon name="arrow" size={16} /></a
					>{/if}
			</div>
			{#if data.carryForward?.items.length}
				<div class="carry-strip">
					<div>
						<strong
							>{data.carryForward.items.length} open item{data.carryForward.items.length === 1
								? ''
								: 's'} from {formatDate(data.carryForward.fromDate)}</strong
						>
						<p>
							{data.carryForward.items.slice(0, 2).join(' · ')}{data.carryForward.items.length > 2
								? '…'
								: ''}
						</p>
					</div>
					<button class="button small" onclick={carryForward} disabled={busy}>Carry forward</button>
				</div>
			{/if}
			{#key data.daily.note.id}
				<MarkdownEditor
					bind:this={editor}
					value={data.daily.body}
					revision={data.daily.revision}
					noteId={data.daily.note.id}
					saveUrl={`/api/notes/${data.daily.note.id}/content`}
					previewHtml={data.daily.html}
					label="Daily note"
				/>
			{/key}
			<div class="note-action-row">
				<span>Checkbox syntax: <code>- [ ] task</code></span>
				<div>
					<select bind:value={linkProjectId} aria-label="Project for note checkboxes">
						<option value="">Quick Work</option>
						{#each shell.allProjects.filter((p) => p.slug !== 'quick-work') as project}<option
								value={project.id}>{project.title}</option
							>{/each}
					</select>
					<button class="button small" onclick={linkCheckboxes} disabled={busy}
						>Track checkboxes</button
					>
				</div>
			</div>
			{#if data.previousDaily}
				<details class="previous-daily">
					<summary>Previous note · {formatDate(data.previousDaily.date)}</summary>
					<div class="prose">{@html data.previousDaily.html}</div>
				</details>
			{/if}
		</section>
		<aside class="today-work" aria-labelledby="today-work-title">
			<div class="today-section-head">
				<div>
					<h2 id="today-work-title">
						Tasks <span class="count">{data.todayTasks.length}</span>
					</h2>
				</div>
				<a href="/tasks" class="text-link">All work <Icon name="arrow" size={16} /></a>
			</div>
			<form
				class="today-add-task"
				onsubmit={(event) => {
					event.preventDefault();
					void addTask();
				}}
			>
				<input
					bind:value={taskTitle}
					aria-label="New task for today"
					placeholder="Add a task for today…"
					maxlength="240"
				/>
				<button class="icon-button" aria-label="Add task" disabled={busy || !taskTitle.trim()}
					><Icon name="plus" size={19} /></button
				>
				<select bind:value={taskProjectId} aria-label="Project for new task">
					<option value="">Quick Work</option>
					{#each shell.allProjects.filter((p) => p.slug !== 'quick-work') as project}<option
							value={project.id}>{project.title}</option
						>{/each}
				</select>
			</form>
			{#each sections as section}
				{#if section.items.length}
					<section class="today-task-section">
						<h3>{section.title} <span>{section.items.length}</span></h3>
						<div class="task-list">
							{#each section.items as task (task.id)}
								{@const project = taskProject(task)}
								{#if project}<div class="today-task">
										<a class="task-project-link" href={`/projects/${task.projectSlug}`}
											>{task.projectTitle}</a
										>
										<TaskNode item={{ ...task, children: [] }} {project} />
									</div>{/if}
							{/each}
						</div>
					</section>
				{/if}
			{/each}
			{#if !data.todayTasks.length}<p class="today-empty">No tasks for today.</p>{/if}
			{#if shell.captureCount}<a href="/inbox" class="today-inbox"
					>Inbox <span>{shell.captureCount} to sort</span><Icon name="arrow" size={16} /></a
				>{/if}
		</aside>
	</div>
</div>
