<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import type { AppShellData, TodayTask } from '#lib/types/models.js';
	import { todayDate } from '#lib/utils/dates.js';
	import { api } from '#lib/client/api.js';
	import Icon from '../ui/Icon.svelte';
	import Modal from '../ui/Modal.svelte';
	import CommandPalette from '../command-palette/CommandPalette.svelte';
	let { shell, children }: { shell: AppShellData; children: Snippet } = $props();
	let palette = $state(false),
		menu = $state(false),
		mode = $state(''),
		title = $state(''),
		body = $state(''),
		projectId = $state(''),
		kind = $state('note'),
		date = $state(todayDate()),
		busy = $state(false),
		error = $state(''),
		feedback = $state(''),
		light = $state(false),
		online = $state(true);
	let reminders = $state<TodayTask[]>([]);
	const nav = [
		{ href: '/today', name: 'Today', icon: 'today' },
		{ href: '/tasks', name: 'Work', icon: 'tasks' },
		{ href: '/projects', name: 'Projects', icon: 'projects' },
		{ href: '/notes', name: 'Notes', icon: 'notes' },
		{ href: '/inbox', name: 'Inbox', icon: 'inbox' }
	];
	const active = (href: string) =>
		page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);
	const project = $derived(
		shell.allProjects.find((p) => page.url.pathname.startsWith(`/projects/${p.slug}`))
	);
	function open(next = 'capture') {
		mode = next;
		error = '';
		title = '';
		body = '';
		kind = 'note';
		projectId = project?.id ?? '';
		date = todayDate();
		if (next === 'capture') body = localStorage.getItem('bp-capture-draft') ?? '';
	}
	function theme() {
		light = document.documentElement.dataset.theme === 'dark';
		document.documentElement.dataset.theme = light ? 'light' : 'dark';
		localStorage.setItem('bp-theme', light ? 'light' : 'dark');
	}
	async function submit(captureDestination: 'inbox' | 'today' = 'inbox') {
		busy = true;
		error = '';
		try {
			if (mode === 'capture') {
				if (captureDestination === 'today') {
					await api('/api/daily/append', { body });
					feedback = 'Added to Today.';
				} else {
					await api('/api/captures', { body });
					feedback = 'Added to Inbox.';
				}
				localStorage.removeItem('bp-capture-draft');
			}
			if (mode === 'project') {
				const result = await api<{ project: { slug: string } }>('/api/projects', {
					title,
					kind: 'standard',
					summary: body
				});
				await goto(`/projects/${result.project.slug}`);
			}
			if (mode === 'task') {
				await api('/api/tasks', {
					projectId: projectId || shell.allProjects.find((p) => p.slug === 'quick-work')?.id,
					title,
					description: body
				});
				feedback = 'Task created.';
			}
			if (mode === 'note') {
				const result = await api<{ note: { id: string } }>('/api/notes', {
					projectId: projectId || shell.allProjects.find((p) => p.slug === 'quick-work')?.id,
					title,
					kind
				});
				const target = shell.allProjects.find(
					(p) => p.id === (projectId || shell.allProjects.find((p) => p.slug === 'quick-work')?.id)
				);
				await goto(`/projects/${target?.slug}/notes/${result.note.id}`);
			}
			if (mode === 'meeting') {
				const result = await api<{ meeting: { id: string } }>('/api/meetings', {
					projectId: projectId || shell.allProjects.find((p) => p.slug === 'quick-work')?.id,
					title,
					meetingDate: date
				});
				const target = shell.allProjects.find(
					(p) => p.id === (projectId || shell.allProjects.find((p) => p.slug === 'quick-work')?.id)
				);
				await goto(`/projects/${target?.slug}/meetings/${result.meeting.id}`);
			}
			mode = '';
			await invalidateAll();
		} catch (e) {
			error = online
				? (e as Error).message
				: 'You’re offline. Your capture is kept on this device; send it when you reconnect.';
		} finally {
			busy = false;
		}
	}
	function keys(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			palette = !palette;
		}
		if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
			e.preventDefault();
			open();
		}
	}
	onMount(() => {
		light = localStorage.getItem('bp-theme') !== 'dark';
		document.documentElement.dataset.theme = light ? 'light' : 'dark';
		online = navigator.onLine;
		const network = () => (online = navigator.onLine);
		window.addEventListener('online', network);
		window.addEventListener('offline', network);
		const create = (e: Event) => open((e as CustomEvent).detail || 'capture');
		window.addEventListener('bp:create', create);
		let revision = -1,
			serverDay = '',
			reminderSignature = JSON.stringify(shell.reminders),
			stopped = false;
		const refresh = async () => {
			if (!navigator.onLine || mode || palette) return;
			try {
				const result = await api<{ revision: number; reminders: TodayTask[]; today: string }>(
					'/api/health'
				);
				if (stopped) return;
				reminders = result.reminders;
				if (
					localStorage.getItem('bp-notifications') === 'on' &&
					'Notification' in window &&
					Notification.permission === 'granted'
				) {
					for (const reminder of result.reminders) {
						const key = `bp-alert:${reminder.id}:${reminder.remind_at}`;
						if (!localStorage.getItem(key)) {
							new Notification(reminder.title, { body: reminder.projectTitle, tag: reminder.id });
							localStorage.setItem(key, 'shown');
						}
					}
				}
				const nextReminders = JSON.stringify(result.reminders);
				if (!document.hidden) {
					if (
						serverDay !== '' &&
						serverDay !== result.today &&
						document.activeElement instanceof HTMLTextAreaElement
					)
						return;
					if (
						(revision !== -1 && revision !== result.revision) ||
						(serverDay !== '' && serverDay !== result.today) ||
						reminderSignature !== nextReminders
					)
						await invalidateAll();
					revision = result.revision;
					serverDay = result.today;
					reminderSignature = nextReminders;
				}
			} catch {
				/* Retry on next interval; editor keeps drafts. */
			}
		};
		void refresh();
		const timer = setInterval(refresh, 15_000);
		return () => {
			stopped = true;
			clearInterval(timer);
			window.removeEventListener('online', network);
			window.removeEventListener('offline', network);
			window.removeEventListener('bp:create', create);
		};
	});
	$effect(() => {
		reminders = shell.reminders;
	});
	$effect(() => {
		page.url.pathname;
		menu = false;
	});
</script>

<svelte:window onkeydown={keys} />
<a class="skip-link" href="#main">Skip to content</a>
<div class="app-shell">
	<aside class:open={menu} class="sidebar">
		<a class="brand" href="/today"><span class="brand-mark">b.</span><span>baseplate</span></a>
		<button class="search-trigger" onclick={() => (palette = true)}
			><Icon name="search" size={18} /><span>Search</span><kbd>⌘ K</kbd></button
		>
		<nav aria-label="Main navigation">
			{#each nav as item}<a
					class:active={active(item.href)}
					href={item.href}
					aria-current={active(item.href) ? 'page' : undefined}
					><Icon name={item.icon} /><span>{item.name}</span
					>{#if item.name === 'Inbox' && shell.captureCount}<span class="nav-count"
							>{shell.captureCount}</span
						>{/if}</a
				>{/each}
		</nav>
		<div class="sidebar-projects">
			<div class="section-eyebrow">
				Active projects<button
					class="icon-button small"
					aria-label="New project"
					onclick={() => open('project')}><Icon name="plus" size={16} /></button
				>
			</div>
			{#each shell.activeProjects.filter((p) => p.status === 'active').slice(0, 8) as p}<a
					class:current={project?.id === p.id}
					href={`/projects/${p.slug}`}><span class="project-dot"></span><span>{p.title}</span></a
				>{/each}
		</div>
		<div class="sidebar-bottom">
			<button class="button primary" onclick={() => open()}
				><Icon name="plus" size={18} />Capture</button
			>
			<div class="sidebar-utilities">
				<a href="/settings"><Icon name="settings" size={17} />Settings</a><button
					class="icon-button"
					onclick={theme}
					aria-label={light ? 'Use dark mode' : 'Use light mode'}
					><Icon name={light ? 'moon' : 'today'} size={18} /></button
				>
			</div>
		</div>
	</aside>
	<div class="workspace-main">
		<header class="topbar">
			<div class="breadcrumb">
				{#if project}<a href="/projects">Projects</a><span>/</span><a
						href={`/projects/${project.slug}`}>{project.title}</a
					>{:else}<span>Workspace</span><span>/</span><strong
						>{nav.find((n) => active(n.href))?.name ??
							(active('/settings') ? 'Settings' : 'Search')}</strong
					>{/if}
			</div>
			<div class="topbar-actions">
				{#if !online}<span class="badge warning">Offline · drafts kept locally</span>{/if}<button
					class="icon-button mobile-search"
					onclick={() => (palette = true)}
					aria-label="Search"><Icon name="search" /></button
				><button class="button small" onclick={() => open('note')}
					><Icon name="plus" size={16} />New note</button
				>
			</div>
		</header>
		<main id="main" tabindex="-1">
			{#if feedback}<div class="notice success" role="status">
					{feedback}<button
						class="icon-button small"
						aria-label="Dismiss message"
						onclick={() => (feedback = '')}><Icon name="close" size={16} /></button
					>
				</div>{/if}{#if reminders.length}<div class="reminder-banner">
					<Icon name="clock" /><a href="/today"
						>{reminders.length} reminder{reminders.length === 1 ? '' : 's'} waiting</a
					>
				</div>{/if}{@render children()}
		</main>
	</div>
</div>
<nav class="mobile-nav" aria-label="Mobile navigation">
	<a href="/today" class:active={active('/today')}><Icon name="today" /><span>Today</span></a><a
		href="/tasks"
		class:active={active('/tasks')}><Icon name="tasks" /><span>Work</span></a
	><button class="capture-fab" onclick={() => open()} aria-label="Quick capture"
		><Icon name="plus" size={25} /></button
	><a href="/projects" class:active={active('/projects')}
		><Icon name="projects" /><span>Projects</span></a
	><button class:active={menu} onclick={() => (menu = !menu)} aria-expanded={menu}
		><Icon name={menu ? 'close' : 'menu'} /><span>More</span></button
	>
</nav>
<CommandPalette
	open={palette}
	items={shell.commandPaletteItems}
	onClose={() => (palette = false)}
	onAction={(action) =>
		open(
			action === 'openCreateProject'
				? 'project'
				: action === 'openCreateTask'
					? 'task'
					: action === 'openCreateMeeting'
						? 'meeting'
						: 'note'
		)}
/>
{#if mode}<Modal
		title={mode === 'capture' ? 'Capture' : `New ${mode}`}
		onClose={() => {
			if (!busy) mode = '';
		}}
		><form
			onsubmit={(e) => {
				e.preventDefault();
				void submit();
			}}
			class="form-stack"
		>
			{#if mode === 'capture'}<p class="muted">Add to Today or leave it in Inbox.</p>
				<label
					>Your capture<textarea
						rows="5"
						bind:value={body}
						oninput={() => localStorage.setItem('bp-capture-draft', body)}
						placeholder="Add a thought or follow-up…"
						required></textarea></label
				>{:else}<label
					>{mode === 'project' ? 'Project name' : 'Title'}<input
						bind:value={title}
						maxlength="140"
						placeholder={mode === 'project' ? 'Project name' : 'Title'}
						required
					/></label
				>{#if mode !== 'project'}<label
						>Project<select bind:value={projectId}
							><option value="">Quick Work</option>{#each shell.allProjects as p}<option
									value={p.id}>{p.title}</option
								>{/each}</select
						></label
					>{/if}{#if mode === 'note'}<label
						>Type<select bind:value={kind}
							><option value="note">Working note</option><option value="doc">Reference</option
							><option value="decision">Decision</option></select
						></label
					>{/if}{#if mode === 'meeting'}<label
						>Date<input type="date" bind:value={date} required /></label
					>{/if}{#if mode === 'task' || mode === 'project'}<label
						>{mode === 'project' ? 'Outcome / purpose' : 'Context'}
						<span class="muted">(optional)</span><textarea
							rows="3"
							bind:value={body}
							maxlength={mode === 'project' ? 500 : 100000}></textarea></label
					>{/if}{/if}{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="form-footer">
				<button type="button" class="button quiet" onclick={() => (mode = '')} disabled={busy}
					>Cancel</button
				>{#if mode === 'capture'}<button
						type="button"
						class="button"
						onclick={() => void submit('today')}
						disabled={busy || !body.trim()}>Add to Today</button
					>{/if}<button
					class="button primary"
					disabled={busy || !(mode === 'capture' ? body.trim() : title.trim())}
					>{busy ? 'Saving…' : mode === 'capture' ? 'Add to Inbox' : `Create ${mode}`}<Icon
						name="arrow"
						size={17}
					/></button
				>
			</div>
		</form></Modal
	>{/if}
