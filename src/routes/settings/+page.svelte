<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api } from '$lib/client/api';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let busy = $state(false),
		error = $state(''),
		message = $state(''),
		file = $state<File | null>(null),
		preview = $state<{
			createdAt: string;
			projects: number;
			tasks: number;
			notes: number;
			files: number;
		} | null>(null),
		approved = $state(false),
		light = $state(false),
		notifications = $state(false);
	onMount(() => {
		light = localStorage.getItem('bp-theme') === 'light';
		notifications = localStorage.getItem('bp-notifications') === 'on';
	});
	function theme() {
		light = document.documentElement.dataset.theme !== 'light';
		document.documentElement.dataset.theme = light ? 'light' : 'dark';
		localStorage.setItem('bp-theme', light ? 'light' : 'dark');
	}
	async function notify() {
		if (!('Notification' in window)) {
			error = 'Browser notifications aren’t available here. In-app reminders still work.';
			return;
		}
		if (notifications) {
			notifications = false;
			localStorage.removeItem('bp-notifications');
			return;
		}
		const permission = await Notification.requestPermission();
		notifications = permission === 'granted';
		localStorage.setItem('bp-notifications', notifications ? 'on' : 'off');
		if (!notifications)
			error = 'Notifications weren’t enabled. You can change this in your browser settings.';
	}
	async function reindex() {
		busy = true;
		error = '';
		try {
			await api('/api/reindex', {});
			message = 'Documents, search, and backlinks are up to date.';
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	async function restore(apply = false) {
		if (!file) return;
		busy = true;
		error = '';
		try {
			const form = new FormData();
			form.set('file', file);
			const response = await fetch(`/api/restore${apply ? '?apply=true' : ''}`, {
				method: 'POST',
				body: form
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error);
			if (apply) {
				preview = null;
				approved = false;
				file = null;
				message =
					'Backup restored. A full copy of the previous workspace was retained for recovery.';
				await invalidateAll();
			} else preview = result;
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
</script>

<div class="page">
	<header class="page-heading">
		<div>
			<p class="eyebrow">Make yourself at home</p>
			<h1>Settings</h1>
			<p class="subtitle">Your workspace, your files, your preferences.</p>
		</div>
	</header>
	{#if error}<p class="notice error" role="alert">{error}</p>{/if}{#if message}<p
			class="notice success"
			role="status"
		>
			{message}
		</p>{/if}
	<div class="settings-grid">
		<section class="settings-card">
			<h2>Appearance</h2>
			<p>A quiet workspace in whichever light you prefer. This preference stays on this device.</p>
			<button class="button" onclick={theme}
				><Icon name={light ? 'moon' : 'today'} />{light
					? 'Use dark mode'
					: 'Use light mode'}</button
			>
		</section>
		<section class="settings-card">
			<h2>Reminders</h2>
			<p>
				Reminders appear in Today until you dismiss or snooze them. Browser alerts work while
				Baseplate is open; missed reminders wait for your return.
			</p>
			<button class="button" onclick={notify}
				><Icon name="clock" />{notifications
					? 'Turn off browser alerts'
					: 'Enable browser alerts'}</button
			>
		</section>
		<section class="settings-card">
			<h2>Back up your workspace</h2>
			<p>
				One portable backup includes projects, tasks, captures, Markdown, attachments, and document
				history. Keep a copy somewhere beyond this server.
			</p>
			<a class="button primary" href="/api/backup" download
				><Icon name="download" size={18} />Download full backup</a
			>
			<dl>
				<div>
					<dt>Automatic backups</dt>
					<dd>
						{data.backups.length
							? `${data.backups.length} retained · latest ${data.backups[0].slice(0, 10)}`
							: 'Created when this workspace is next opened'}
					</dd>
				</div>
			</dl>
			<p class="small-text">
				A daily checkpoint is created when the workspace is used. The latest seven are retained on
				this server.
			</p>
		</section>
		<section class="settings-card">
			<h2>Restore a backup</h2>
			<p>
				Choose a Baseplate backup to check its contents first. Restoration replaces the workspace
				and retains a recovery copy of what was here.
			</p>
			<input
				type="file"
				accept=".gz"
				aria-label="Select Baseplate backup"
				onchange={(e) => {
					file = e.currentTarget.files?.[0] ?? null;
					preview = null;
					approved = false;
				}}
			/><button class="button" onclick={() => restore()} disabled={!file || busy}
				>{busy ? 'Working…' : 'Check backup'}</button
			>{#if preview}<div class="restore-preview">
					<p><strong>Backup from {new Date(preview.createdAt).toLocaleString()}</strong></p>
					<p>
						{preview.projects} projects · {preview.tasks} tasks · {preview.notes} documents · {preview.files}
						files
					</p>
					<label class="actions"
						><input type="checkbox" bind:checked={approved} />Replace this workspace with the
						checked backup</label
					>
				</div>
				<button class="button primary" onclick={() => restore(true)} disabled={!approved || busy}
					>Restore checked backup</button
				>{/if}
		</section>
		<section class="settings-card wide">
			<h2>Workspace health</h2>
			<dl>
				<div>
					<dt>Database</dt>
					<dd>{data.databaseStatus === 'ok' ? 'Integrity check passed' : 'Needs attention'}</dd>
				</div>
				<div>
					<dt>Document index</dt>
					<dd>
						{data.indexHealth.errors.length
							? `${data.indexHealth.errors.length} issue(s) need attention`
							: 'Up to date'}{data.indexHealth.lastIndexedAt
							? ` · ${new Date(data.indexHealth.lastIndexedAt).toLocaleString()}`
							: ''}
					</dd>
				</div>
				<div>
					<dt>Workspace folder</dt>
					<dd>{data.workspaceDir}</dd>
				</div>
			</dl>
			{#if data.indexHealth.errors.length}<ul>
					{#each data.indexHealth.errors as issue}<li class="error">{issue}</li>{/each}
				</ul>{/if}
			<div class="actions">
				<button class="button" onclick={reindex} disabled={busy}>Reindex documents</button><a
					class="text-link"
					href="/notes?archived">Archived notes</a
				><a class="text-link" href="/tasks?archived">Archived tasks</a><a
					class="text-link"
					href="/projects?status=archived">Archived projects</a
				>
			</div>
		</section>
	</div>
</div>
