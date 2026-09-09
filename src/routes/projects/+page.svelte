<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import Icon from '$lib/components/ui/Icon.svelte';
	import { formatRelative } from '$lib/utils/dates';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let q = $state('');
	onMount(() => {
		if (page.url.searchParams.has('create'))
			window.dispatchEvent(new CustomEvent('bp:create', { detail: 'project' }));
	});
	const projects = $derived(
		data.projects.filter((p) => `${p.title} ${p.summary}`.toLowerCase().includes(q.toLowerCase()))
	);
</script>

<div class="page">
	<header class="page-heading">
		<div>
			<p class="eyebrow">Give the work a home</p>
			<h1>Projects</h1>
			<p class="subtitle">Plans, notes, and next steps. Together.</p>
		</div>
		<button
			class="button primary"
			onclick={() => window.dispatchEvent(new CustomEvent('bp:create', { detail: 'project' }))}
			><Icon name="plus" size={18} />New project</button
		>
	</header>
	<div class="filter-bar">
		<div class="segmented">
			{#each [{ id: 'active', label: 'Active' }, { id: 'on_hold', label: 'On hold' }, { id: 'completed', label: 'Completed' }, { id: 'archived', label: 'Archive' }] as tab}<a
					class:active={data.status === tab.id}
					href={`/projects?status=${tab.id}`}
					>{tab.label}<span>{data.counts[tab.id as keyof typeof data.counts]}</span></a
				>{/each}
		</div>
		<label class="search-field"
			><Icon name="search" size={18} /><input
				aria-label="Filter projects"
				bind:value={q}
				placeholder="Find a project…"
			/></label
		>
	</div>
	<div class="project-grid">
		{#each projects as project}<a class="project-card" href={`/projects/${project.slug}`}
				><div class="project-card-top">
					<span class="project-symbol"><Icon name="projects" size={22} /></span><Icon
						name="arrow"
						size={18}
					/>
				</div>
				<h2>{project.title}</h2>
				<p>{project.summary || 'A place to collect context and move the work forward.'}</p>
				<div class="project-card-footer">
					<span>{project.kind === 'perpetual' ? 'Ongoing' : 'Project'}</span><span
						>Updated {formatRelative(project.updated_at)}</span
					>
				</div></a
			>{:else}<div class="empty">
				<Icon name="projects" size={30} />
				<h2>{q ? 'Nothing by that name' : 'No projects here yet.'}</h2>
				<p>Create a project around an outcome you want to reach.</p>
			</div>{/each}
	</div>
</div>
