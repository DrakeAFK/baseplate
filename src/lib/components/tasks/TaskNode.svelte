<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import { api } from '#lib/client/api.js';
	import { formatDate, todayDate } from '#lib/utils/dates.js';
	import type { Task, TaskTreeItem, Project } from '#lib/types/models.js';
	import Icon from '../ui/Icon.svelte';
	import TaskComposer from './TaskComposer.svelte';
	import TaskNode from './TaskNode.svelte';
	let {
		item,
		project,
		depth = 0,
		highlightedTaskId = null
	}: {
		item: TaskTreeItem;
		project: Project;
		depth?: number;
		highlightedTaskId?: string | null;
	} = $props();
	let open = $state(false),
		subtask = $state(false),
		saving = $state(false),
		error = $state(''),
		draft = $state(untrack(() => ({ ...item })));
	let reminder = $state(untrack(() => localDateTimeSafe(item.remind_at))),
		parents = $state<Task[]>([]);
	let seen = $state(untrack(() => item.updated_at));
	let baseline = $state(untrack(() => JSON.stringify({ ...item, children: [] })));
	let baselineReminder = $state(untrack(() => localDateTimeSafe(item.remind_at)));
	const dirty = $derived(
		JSON.stringify({ ...draft, children: [] }) !== baseline || reminder !== baselineReminder
	);
	const overdue = $derived(
		item.due_at && item.due_at < todayDate() && !['done', 'cancelled'].includes(item.status)
	);
	const shell = $derived(page.data.shell);
	$effect(() => {
		const current = item;
		untrack(() => {
			if (seen !== current.updated_at) {
				if (!dirty) {
					draft = { ...current };
					reminder = localDateTimeSafe(current.remind_at);
					baseline = JSON.stringify({ ...current, children: [] });
					baselineReminder = reminder;
				} else error = 'This task changed elsewhere. Reload the current task before editing again.';
				seen = current.updated_at;
			}
		});
	});
	$effect(() => {
		if (open) {
			const projectId = draft.project_id;
			void api<{ tasks: Task[] }>(`/api/tasks?projectId=${projectId}`)
				.then((data) => (parents = data.tasks.filter((t) => t.id !== item.id)))
				.catch(() => (parents = []));
		}
	});
	$effect(() => {
		if (highlightedTaskId === item.id || page.url.hash === `#task-${item.id}`) open = true;
	});
	function localDateTime(value: string) {
		const date = new Date(value);
		return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
	}
	async function update(patch: Partial<Task>, expected = item.updated_at) {
		saving = true;
		error = '';
		try {
			const result = await api<{ task: Task }>(
				`/api/tasks/${item.id}`,
				{ ...patch, expected_updated_at: expected },
				'PATCH'
			);
			draft = { ...item, ...result.task };
			reminder = localDateTimeSafe(result.task.remind_at);
			baseline = JSON.stringify({ ...draft, children: [] });
			baselineReminder = reminder;
			seen = result.task.updated_at;
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			saving = false;
		}
	}
	async function save() {
		await update(
			{
				title: draft.title,
				description_md: draft.description_md,
				status: draft.status,
				priority: draft.priority,
				scheduled_for: draft.scheduled_for || null,
				due_at: draft.due_at || null,
				project_id: draft.project_id,
				parent_task_id: draft.parent_task_id || null,
				remind_at: reminder ? new Date(reminder).toISOString() : null,
				reminder_seen_at:
					reminder !== localDateTimeSafe(item.remind_at) ? null : item.reminder_seen_at
			},
			draft.updated_at
		);
	}
	function localDateTimeSafe(value: string | null) {
		return value ? localDateTime(value) : '';
	}
	async function archive() {
		saving = true;
		try {
			await api(`/api/tasks/${item.id}/${item.archived_at ? 'restore' : 'archive'}`, {});
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			saving = false;
		}
	}
</script>

<article
	id={`task-${item.id}`}
	class:task-done={item.status === 'done'}
	class:task-highlight={highlightedTaskId === item.id}
	class="task"
	style={`--depth:${Math.min(depth, 4)}`}
>
	<div class="task-row">
		<button
			class:checked={item.status === 'done'}
			class="task-check"
			aria-label={item.status === 'done' ? `Reopen ${item.title}` : `Complete ${item.title}`}
			disabled={saving}
			onclick={() =>
				update({
					status: item.status === 'done' ? 'todo' : 'done',
					reminder_seen_at: new Date().toISOString()
				})}
			>{#if item.status === 'done'}<Icon name="check" size={14} />{/if}</button
		><button class="task-title" onclick={() => (open = !open)} aria-expanded={open}
			><span>{item.title}</span><span class="task-meta"
				>{#if item.status === 'blocked'}<span class="warning">Blocked</span
					>{:else if item.status === 'in_progress'}<span class="accent">In progress</span
					>{/if}{#if item.due_at}<span class:overdue
						>{overdue ? 'Overdue · ' : ''}{formatDate(item.due_at)}</span
					>{:else if item.scheduled_for}<span
						>{item.scheduled_for === todayDate()
							? 'Today'
							: `Planned ${formatDate(item.scheduled_for)}`}</span
					>{/if}{#if item.priority === 'high' || item.priority === 'urgent'}<span
						class:overdue={item.priority === 'urgent'}>{item.priority}</span
					>{/if}{#if item.children.length}<span>{item.children.length} steps</span>{/if}</span
			></button
		><button
			class:accent={!!item.focused}
			class="icon-button"
			aria-label={item.focused ? 'Remove from focus' : 'Focus on this task'}
			title={item.focused ? 'Remove from focus' : 'Focus today'}
			disabled={saving}
			onclick={() => update({ focused: item.focused ? 0 : 1 })}
			><Icon name="pin" size={16} /></button
		><button
			class="icon-button"
			aria-label={`Details for ${item.title}`}
			onclick={() => (open = !open)}><Icon name="more" size={18} /></button
		>
	</div>
	{#if open}<div class="task-details form-stack">
			<label>Title<input bind:value={draft.title} maxlength="240" /></label>
			<div class="form-grid">
				<label
					>Status<select bind:value={draft.status}
						>{#each ['todo', 'in_progress', 'blocked', 'done', 'cancelled'] as status}<option
								value={status}>{status.replaceAll('_', ' ')}</option
							>{/each}</select
					></label
				><label
					>Priority<select bind:value={draft.priority}
						>{#each ['low', 'medium', 'high', 'urgent'] as priority}<option value={priority}
								>{priority}</option
							>{/each}</select
					></label
				><label>Plan for<input type="date" bind:value={draft.scheduled_for} /></label><label
					>Due date<input type="date" bind:value={draft.due_at} /></label
				>
			</div>
			<label
				>Reminder <span class="muted">(your local time)</span><input
					type="datetime-local"
					bind:value={reminder}
				/></label
			><label
				>Context<textarea
					rows="3"
					bind:value={draft.description_md}
					placeholder="What matters, what’s blocking it, or what done looks like"></textarea></label
			>
			<div class="form-grid">
				<label
					>Project<select bind:value={draft.project_id}
						>{#each shell.allProjects as p}<option value={p.id}>{p.title}</option>{/each}</select
					></label
				><label
					>Parent task<select bind:value={draft.parent_task_id}
						><option value={null}>No parent</option>{#each parents as parent}<option
								value={parent.id}>{parent.title}</option
							>{/each}</select
					></label
				>
			</div>
			{#if item.source_note_id}<a class="text-link" href={`/api/notes/${item.source_note_id}/open`}
					><Icon name="link" size={16} />Source note</a
				>{/if}
			<div class="actions">
				<button class="button primary small" onclick={save} disabled={saving}>Save details</button
				><button
					class="button small"
					onclick={() => update({ scheduled_for: todayDate() })}
					disabled={saving}>Plan today</button
				><button class="button small" onclick={() => (subtask = !subtask)}>Add subtask</button
				><button class="button quiet small" onclick={archive} disabled={saving}
					>{item.archived_at ? 'Restore' : 'Archive'}</button
				>
			</div>
			{#if subtask}<TaskComposer
					projectId={project.id}
					parentTaskId={item.id}
					onCreated={() => (subtask = false)}
				/>{/if}
		</div>{/if}
	{#if error}<p class="error" role="alert">{error}</p>
		{#if draft.updated_at !== item.updated_at}<button
				class="button small"
				onclick={() => {
					draft = { ...item };
					reminder = localDateTimeSafe(item.remind_at);
					baseline = JSON.stringify({ ...draft, children: [] });
					baselineReminder = reminder;
					error = '';
				}}>Reload current task</button
			>{/if}{/if}
	{#if item.children.length}<div class="task-children">
			{#each item.children as child (child.id)}<TaskNode
					item={child}
					{project}
					depth={depth + 1}
					{highlightedTaskId}
				/>{/each}
		</div>{/if}
</article>
