<script lang="ts">
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import { api } from '$lib/client/api';
	import { formatDate, todayDate } from '$lib/utils/dates';
	import MarkdownEditor from '$lib/components/editor/MarkdownEditor.svelte';
	import TaskNode from '$lib/components/tasks/TaskNode.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { TodayTask } from '$lib/types/models';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let noteOpen = $state(false),
		error = $state('');
	const today = $derived(data.dailyMeta.note_date);
	const focus = $derived(data.todayTasks.filter((t) => t.focused));
	const overdue = $derived(
		data.todayTasks.filter((t) => !t.focused && t.due_at && t.due_at < today)
	);
	const planned = $derived(
		data.todayTasks.filter((t) => !t.focused && !(t.due_at && t.due_at < today))
	);
	const sections = $derived([
		{ title: 'Your focus', description: 'The work you chose to move forward.', items: focus },
		{
			title: 'Overdue',
			description: 'Past-due commitments. Complete them or make a new plan.',
			items: overdue
		},
		{
			title: 'Planned & in progress',
			description: 'Planned work and things already in progress.',
			items: planned
		}
	]);
	const shell = $derived(page.data.shell);
	function taskProject(task: TodayTask) {
		return shell.allProjects.find((p) => p.id === task.project_id)!;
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

<div class="page">
	<header class="page-heading">
		<div>
			<p class="eyebrow">{formatDate(today)}</p>
			<h1>Today</h1>
			<p class="subtitle">Your focus, deadlines, and next steps.</p>
		</div>
		<button
			class="button"
			onclick={() => window.dispatchEvent(new CustomEvent('bp:create', { detail: 'task' }))}
			><Icon name="plus" size={18} />Add a task</button
		>
	</header>
	{#if error}<p class="error">{error}</p>{/if}
	{#if shell.reminders.length}<section class="reminders">
			<h2><Icon name="clock" size={19} />Time to follow up</h2>
			{#each shell.reminders as item}<div class="reminder-row">
					<a href={`/projects/${item.projectSlug}#task-${item.id}`}
						>{item.title}<small>{item.projectTitle}</small></a
					><button class="button small" onclick={() => reminder(item.id, true)}>In an hour</button
					><button class="button quiet small" onclick={() => reminder(item.id)}>Dismiss</button>
				</div>{/each}
			<p class="muted small-text">
				Reminders stay here until acknowledged, including ones missed while you were away.
			</p>
		</section>{/if}
	<div class="today-layout">
		<div class="work-column">
			{#each sections as section}{#if section.items.length}<section class="work-section">
						<div class="section-heading">
							<div>
								<h2>{section.title}<span class="count">{section.items.length}</span></h2>
								<p class="muted">{section.description}</p>
							</div>
						</div>
						<div class="task-list">
							{#each section.items as task (task.id)}{#if taskProject(task)}<div class="today-task">
										<a class="task-project-link" href={`/projects/${task.projectSlug}`}
											>{task.projectTitle}</a
										><TaskNode item={{ ...task, children: [] }} project={taskProject(task)} />
									</div>{/if}{/each}
						</div>
					</section>{/if}{/each}
			{#if !data.todayTasks.length}<div class="welcome-card">
					<span class="welcome-icon"><Icon name="today" size={32} /></span>
					<h2>No tasks planned for today</h2>
					<p>
						Pick a task from Work and pin it here, or capture something new. Your day doesn’t need
						to be crowded.
					</p>
					<div class="actions">
						<a href="/tasks" class="button primary"
							>Choose your focus<Icon name="arrow" size={17} /></a
						><button
							class="button"
							onclick={() => window.dispatchEvent(new CustomEvent('bp:create'))}
							>Quick capture</button
						>
					</div>
				</div>{/if}
		</div>
		<aside class="today-aside">
			<section class="quiet-card">
				<p class="eyebrow">Inbox</p>
				<h2>Capture now. Organize later.</h2>
				<p class="muted">Capture them in your inbox. Give them a home when you’re ready.</p>
				<button class="text-link" onclick={() => window.dispatchEvent(new CustomEvent('bp:create'))}
					>Capture a thought<Icon name="arrow" size={16} /></button
				>{#if shell.captureCount}<a href="/inbox" class="inbox-link"
						>{shell.captureCount} item{shell.captureCount === 1 ? '' : 's'} to sort</a
					>{/if}
			</section>
			<section class="recent-section">
				<h3>Pick up a project</h3>
				{#each shell.activeProjects.filter((p) => p.status === 'active').slice(0, 4) as project}<a
						href={`/projects/${project.slug}`}
						><span class="project-dot"></span><span
							>{project.title}<small>{project.openTaskCount} open tasks</small></span
						><Icon name="chevron" size={15} /></a
					>{/each}
			</section>
		</aside>
	</div>
	<section class="daily-section">
		<button
			class="disclosure-heading"
			onclick={() => (noteOpen = !noteOpen)}
			aria-expanded={noteOpen}
			><span
				><Icon name="notes" size={19} /><strong>Your daily note</strong><span class="muted"
					>A record of the day</span
				></span
			><span>{noteOpen ? '−' : '+'}</span></button
		>{#if noteOpen}{#key data.daily.note.id}<MarkdownEditor
					value={data.daily.body}
					revision={data.daily.revision}
					noteId={data.daily.note.id}
					saveUrl={`/api/notes/${data.daily.note.id}/content`}
					previewHtml={data.daily.html}
					label="Daily note"
				/>{/key}{/if}{#if data.yesterdayNote}<a
				class="text-link small-text"
				href={`/notes/daily/${data.yesterdayNote.date}`}
				>Previous daily note · {formatDate(data.yesterdayNote.date)}</a
			>{/if}
	</section>
</div>
