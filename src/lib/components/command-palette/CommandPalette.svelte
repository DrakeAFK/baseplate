<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/client/api.js';
	import Modal from '../ui/Modal.svelte';
	import Icon from '../ui/Icon.svelte';
	let {
		open = false,
		items = [],
		onClose = () => {},
		onAction = (_: string) => {}
	}: {
		open?: boolean;
		items: Array<{
			id: string;
			group: string;
			label: string;
			href: string | null;
			action: string | null;
		}>;
		onClose?: () => void;
		onAction?: (action: string) => void;
	} = $props();
	let query = $state(''),
		active = $state(0),
		matches = $state<typeof items>([]),
		loading = $state(false),
		error = $state('');
	const results = $derived(query.trim() ? matches : items);
	$effect(() => {
		if (open) {
			query = '';
			active = 0;
			error = '';
		}
	});
	$effect(() => {
		const q = query;
		active = 0;
		let cancelled = false;
		if (!q.trim()) {
			matches = [];
			loading = false;
			return;
		}
		loading = true;
		const timer = setTimeout(async () => {
			try {
				const result = await api<{
					results: Array<{
						object_type: string;
						object_id: string;
						title: string;
						href: string | null;
					}>;
				}>(`/api/search?q=${encodeURIComponent(q)}`);
				if (cancelled) return;
				matches = [
					...items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase()) && i.action),
					...result.results.map((r) => ({
						id: r.object_id,
						group: r.object_type,
						label: r.title,
						href: r.href,
						action: null
					}))
				];
				error = '';
			} catch {
				if (!cancelled) error = 'Search is unavailable. Try again when connected.';
			} finally {
				if (!cancelled) loading = false;
			}
		}, 150);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});
	function choose(item: (typeof items)[number]) {
		onClose();
		if (item.href) void goto(item.href);
		if (item.action) onAction(item.action);
	}
	function keys(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			active = Math.min(active + 1, results.length - 1);
		}
		if (e.key === 'ArrowUp') {
			e.preventDefault();
			active = Math.max(0, active - 1);
		}
		if (e.key === 'Enter' && results[active]) {
			e.preventDefault();
			choose(results[active]);
		}
	}
</script>

{#if open}<Modal title="Find anything" {onClose}
		><label class="search-field"
			><Icon name="search" /><input
				aria-label="Search workspace or commands"
				bind:value={query}
				onkeydown={keys}
				placeholder="Projects, tasks, notes, or a command…"
				autocomplete="off"
			/></label
		>
		<div class="command-results">
			{#if loading}<p class="muted">Searching…</p>{/if}{#if error}<p class="error">
					{error}
				</p>{/if}{#each results as item, index (item.id)}<button
					class:chosen={index === active}
					onclick={() => choose(item)}
					><Icon
						name={item.group === 'task' ? 'tasks' : item.group === 'project' ? 'projects' : 'notes'}
						size={17}
					/><span>{item.label}</span><small>{item.group}</small></button
				>{/each}{#if !loading && !results.length}<p class="empty">
					No matches. Try a different word.
				</p>{/if}
		</div>
		<p class="keyboard-hint">↑ ↓ to move · Enter to open · Esc to close</p></Modal
	>{/if}
