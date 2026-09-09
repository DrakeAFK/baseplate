<script lang="ts">
	import { page } from '$app/state';
	import { api } from '$lib/client/api';
	import { formatRelative } from '$lib/utils/dates';
	import { onMount } from 'svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { SearchResult } from '$lib/types/models';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let q = $state(''),
		type = $state('all'),
		projectId = $state(''),
		archived = $state(false),
		loading = $state(false),
		error = $state(''),
		results = $state<SearchResult[]>([]),
		saved = $state<Array<{ q: string; type: string; projectId: string }>>([]);
	onMount(() => {
		try {
			saved = JSON.parse(localStorage.getItem('bp-searches') ?? '[]');
		} catch {
			saved = [];
		}
		q = page.url.searchParams.get('q') ?? '';
	});
	$effect(() => {
		const query = q,
			kind = type,
			project = projectId,
			include = archived;
		let cancelled = false;
		const timer = setTimeout(async () => {
			if (!query.trim()) {
				results = [];
				loading = false;
				return;
			}
			loading = true;
			error = '';
			try {
				const params = new URLSearchParams({ q: query, type: kind });
				if (project) params.set('projectId', project);
				if (include) params.set('archived', 'true');
				const data = await api<{ results: SearchResult[] }>(`/api/search?${params}`);
				if (!cancelled) results = data.results;
			} catch (e) {
				if (!cancelled) error = (e as Error).message;
			} finally {
				if (!cancelled) loading = false;
			}
		}, 180);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});
	function saveSearch() {
		if (!q.trim()) return;
		saved = [{ q, type, projectId }, ...saved.filter((s) => s.q !== q)].slice(0, 8);
		localStorage.setItem('bp-searches', JSON.stringify(saved));
	}
</script>

<div class="page">
	<header class="page-heading">
		<div>
			<p class="eyebrow">Find the thread again</p>
			<h1>Search</h1>
			<p class="subtitle">Across project names, task context, and the words in your notes.</p>
		</div>
	</header>
	<div class="filter-bar">
		<label class="search-field"
			><Icon name="search" /><input
				aria-label="Search workspace"
				bind:value={q}
				placeholder="What are you looking for?"
			/></label
		><select aria-label="Search type" bind:value={type}
			><option value="all">Everything</option><option value="project">Projects</option><option
				value="task">Tasks</option
			><option value="note">Notes</option><option value="meeting">Meetings</option></select
		><select aria-label="Search project" bind:value={projectId}
			><option value="">All projects</option>{#each data.projects as p}<option value={p.id}
					>{p.title}</option
				>{/each}</select
		>
	</div>
	<div class="section-heading">
		<label class="actions small-text"
			><input type="checkbox" bind:checked={archived} />Include archive</label
		><button class="text-link" onclick={saveSearch} disabled={!q.trim()}>Save search</button>
	</div>
	{#if saved.length}<div class="actions" style="margin-bottom:22px">
			{#each saved as item}<button
					class="button small"
					onclick={() => {
						q = item.q;
						type = item.type;
						projectId = item.projectId;
					}}>{item.q}</button
				>{/each}<button
				class="icon-button small"
				aria-label="Clear saved searches"
				onclick={() => {
					saved = [];
					localStorage.removeItem('bp-searches');
				}}><Icon name="close" size={16} /></button
			>
		</div>{/if}{#if error}<p class="notice error">{error}</p>{/if}
	<p class="muted small-text" style="margin-bottom:15px" role="status">
		{loading ? 'Searching…' : q ? `${results.length} results` : ''}
	</p>
	<div class="search-results">
		{#each results as result}<a class="search-result" href={result.href ?? '/search'}
				><span class="badge">{result.object_type}</span>
				<h2>{result.title}</h2>
				<p>{result.body}</p>
				<small>{result.project_title || 'Workspace'} · {formatRelative(result.updated_at)}</small
				></a
			>{:else}{#if !loading}<div class="empty">
					<Icon name="search" size={30} />
					<h2>{q ? 'No matches yet.' : 'Your work is worth finding.'}</h2>
					<p>
						{q
							? 'Try a different word or broaden the filters.'
							: 'Search a phrase, a project, or a decision you want to revisit.'}
					</p>
				</div>{/if}{/each}
	</div>
</div>
