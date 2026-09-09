<script lang="ts">
	import { page } from '$app/state';
	import TaskNode from '$lib/components/tasks/TaskNode.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { TaskTreeItem } from '$lib/types/models';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let q = $state(''),
		status = $state('open'),
		projectId = $state('');
	const filtered = $derived(
		data.tasks.filter(
			(t) =>
				(!projectId || t.project_id === projectId) &&
				(!q || `${t.title} ${t.description_md}`.toLowerCase().includes(q.toLowerCase())) &&
				(data.archived ||
					status === 'all' ||
					(status === 'open' ? !['done', 'cancelled'].includes(t.status) : t.status === status))
		)
	);
</script>

<div class="page">
	<header class="page-heading">
		<div>
			<p class="eyebrow">Across your projects</p>
			<h1>{data.archived ? 'Archived work' : 'Work'}</h1>
			<p class="subtitle">A clear view of what’s moving, waiting, and done.</p>
		</div>
		<button
			class="button primary"
			onclick={() => window.dispatchEvent(new CustomEvent('bp:create', { detail: 'task' }))}
			><Icon name="plus" size={18} />Add task</button
		>
	</header>
	<div class="filter-bar">
		<label class="search-field"
			><Icon name="search" size={18} /><input
				aria-label="Filter tasks"
				bind:value={q}
				placeholder="Find a task…"
			/></label
		><select bind:value={projectId} aria-label="Filter by project"
			><option value="">All projects</option>{#each data.projects as p}<option value={p.id}
					>{p.title}</option
				>{/each}</select
		>{#if !data.archived}<select bind:value={status} aria-label="Task status"
				><option value="open">Open work</option><option value="todo">To do</option><option
					value="in_progress">In progress</option
				><option value="blocked">Blocked</option><option value="done">Done</option><option
					value="cancelled">Cancelled</option
				><option value="all">All work</option></select
			>{/if}
	</div>
	<div class="section-heading">
		<p class="muted">{filtered.length} task{filtered.length === 1 ? '' : 's'}</p>
		<a class="text-link" href={data.archived ? '/tasks' : '/tasks?archived'}
			>{data.archived ? 'Back to work' : 'View archive'}</a
		>
	</div>
	<div class="task-list">
		{#each filtered as task (task.id)}{@const project = data.projects.find(
				(p) => p.id === task.project_id
			)}{#if project}<div class="today-task">
					<a class="task-project-link" href={`/projects/${project.slug}`}
						>{project.title}{task.parent_task_id ? ' · Subtask' : ''}</a
					><TaskNode item={{ ...task, children: [] } as TaskTreeItem} {project} />
				</div>{/if}{:else}<div class="empty">
				<Icon name="tasks" size={28} />
				<h2>{q ? 'No matching work' : 'A clean slate.'}</h2>
				<p>{q ? 'Try another search or project.' : 'Add a task when you know the next step.'}</p>
			</div>{/each}
	</div>
</div>
