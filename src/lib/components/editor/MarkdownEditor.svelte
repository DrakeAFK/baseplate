<script lang="ts">
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { api } from '#lib/client/api.js';
	import Icon from '../ui/Icon.svelte';
	import Modal from '../ui/Modal.svelte';
	import MarkdownSource from './MarkdownSource.svelte';
	let {
		value,
		saveUrl,
		revision = '',
		noteId = '',
		label = 'Note',
		previewHtml = '',
		onSaved = (_: unknown) => {},
		onCreateTask
	}: {
		value: string;
		saveUrl: string;
		revision?: string;
		noteId?: string;
		label?: string;
		previewHtml?: string;
		onSaved?: (payload: unknown) => void;
		onCreateTask?: (selectedText: string) => Promise<void>;
	} = $props();
	let draft = $state(untrack(() => value)),
		saved = $state(untrack(() => value)),
		base = $state(untrack(() => revision)),
		html = $state(untrack(() => previewHtml));
	let seenRevision = $state(untrack(() => revision));
	let mode = $state('edit'),
		saveStatus = $state('saved'),
		message = $state(''),
		history = $state(false),
		linkOpen = $state(false),
		linkQuery = $state(''),
		conflict = $state<{ body: string; revision: string } | null>(null),
		versions = $state<Array<{ id: number; body: string; created_at: string }>>([]),
		links = $state<Array<{ object_type: string; object_id: string; title: string }>>([]),
		creatingTask = $state(false);
	let source = $state<MarkdownSource>(null!),
		attachment = $state<HTMLInputElement>(null!);
	let timer: ReturnType<typeof setTimeout> | undefined,
		writing: Promise<boolean> | null = null,
		destroyed = false,
		bypass = false;
	const dirty = $derived(draft !== saved);
	const key = $derived(`bp-draft:${saveUrl}`);
	function keepDraft() {
		try {
			localStorage.setItem(key, JSON.stringify({ body: draft, revision: base }));
		} catch {
			message = 'Local draft storage is full. Keep this page open until saving finishes.';
		}
	}
	function changed() {
		keepDraft();
		saveStatus = 'unsaved';
		clearTimeout(timer);
		timer = setTimeout(() => void save(), 650);
	}
	$effect(() => {
		const incoming = revision;
		if (incoming !== seenRevision)
			untrack(() => {
				seenRevision = incoming;
				if (draft === saved) {
					draft = value;
					saved = value;
					base = incoming;
					html = previewHtml;
				} else if (incoming !== base) {
					conflict = { body: value, revision: incoming };
					saveStatus = 'conflict';
				}
			});
	});
	onMount(() => {
		try {
			const local = JSON.parse(localStorage.getItem(key) ?? 'null');
			if (local && local.body !== value) {
				draft = local.body;
				base = local.revision;
				saveStatus = 'unsaved';
				message = 'Recovered an unsaved draft from this device.';
				if (base !== revision) {
					conflict = { body: value, revision };
					saveStatus = 'conflict';
				}
			}
		} catch {
			/* An invalid browser draft must not replace a document. */
		}
	});
	async function performSave(): Promise<boolean> {
		if (!dirty) return true;
		if (conflict) return false;
		const snapshot = draft,
			url = saveUrl,
			storageKey = key;
		saveStatus = 'saving';
		try {
			const response = await fetch(url, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ body: snapshot, revision: base })
			});
			const payload = await response.json();
			if (response.status === 409) {
				const latest = await api<{ document: { body: string; revision: string } }>(
					`/api/notes/${noteId}/history`
				);
				conflict = latest.document;
				saveStatus = 'conflict';
				return false;
			}
			if (!response.ok) throw new Error(payload.error || 'Could not save');
			if (destroyed) return true;
			saved = payload.document.body;
			base = payload.document.revision;
			html = payload.document.html;
			if (draft === snapshot) {
				draft = saved;
				localStorage.removeItem(storageKey);
				saveStatus = 'saved';
				message = '';
			} else {
				keepDraft();
				saveStatus = 'unsaved';
			}
			onSaved(payload);
			return true;
		} catch (e) {
			if (!destroyed) {
				saveStatus = 'error';
				message = `${(e as Error).message}. Your draft is kept on this device.`;
			}
			return false;
		}
	}
	export async function flush(): Promise<boolean> {
		return save();
	}
	async function createTaskFromSelection() {
		if (creatingTask) return;
		const selected = source?.selectedText().trim();
		if (!selected) {
			message = 'Select text in the note first.';
			return;
		}
		creatingTask = true;
		try {
			if (!(await flush())) return;
			await onCreateTask?.(selected);
			message = 'Task created and linked to this note.';
		} catch (error) {
			message = (error as Error).message;
		} finally {
			creatingTask = false;
		}
	}
	async function save(): Promise<boolean> {
		clearTimeout(timer);
		if (writing) {
			await writing;
			if (!dirty) return true;
		}
		writing = performSave();
		const result = await writing;
		writing = null;
		if (result && dirty && !destroyed && !conflict) return save();
		return result;
	}
	beforeNavigate((navigation) => {
		if (bypass || !dirty || navigation.to?.url.pathname === location.pathname) return;
		if (navigation.willUnload) {
			keepDraft();
			navigation.cancel();
			return;
		}
		navigation.cancel();
		void save().then((ok) => {
			if (ok && navigation.to) {
				bypass = true;
				void goto(navigation.to.url).finally(() => (bypass = false));
			}
		});
	});
	function leaving(e: BeforeUnloadEvent) {
		if (dirty) {
			keepDraft();
			e.preventDefault();
		}
	}
	async function showHistory() {
		try {
			const data = await api<{ versions: typeof versions }>(`/api/notes/${noteId}/history`);
			versions = data.versions;
			history = true;
		} catch (e) {
			message = (e as Error).message;
		}
	}
	function insert(text: string) {
		mode = 'edit';
		source?.insert(text);
		void tick().then(() => source?.refreshAndFocus());
	}
	$effect(() => {
		const q = linkQuery;
		let alive = true;
		const t = setTimeout(async () => {
			if (!q.trim()) {
				links = [];
				return;
			}
			try {
				const r = await api<{ results: typeof links }>(`/api/search?q=${encodeURIComponent(q)}`);
				if (alive) links = r.results;
			} catch {
				if (alive) links = [];
			}
		}, 180);
		return () => {
			alive = false;
			clearTimeout(t);
		};
	});
	async function upload() {
		const file = attachment.files?.[0];
		if (!file) return;
		try {
			const form = new FormData();
			form.set('file', file);
			const response = await fetch(`/api/notes/${noteId}/attachment`, {
				method: 'POST',
				body: form
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.error);
			insert(`${result.image ? '!' : ''}[${result.name.replace(/[\[\]]/g, '')}](${result.url})`);
		} catch (e) {
			message = (e as Error).message;
		} finally {
			attachment.value = '';
		}
	}
	onDestroy(() => {
		destroyed = true;
		clearTimeout(timer);
	});
</script>

<svelte:window
	onbeforeunload={leaving}
	ononline={() => {
		if (dirty && !conflict) void save();
	}}
/>
<div class="editor">
	<div class="editor-toolbar">
		<div class="segmented" aria-label="Editor view">
			<button
				class:active={mode === 'edit'}
				onclick={async () => {
					mode = 'edit';
					await tick();
					source?.refreshAndFocus();
				}}
			>
				Write
			</button><button
				class:active={mode === 'preview'}
				onclick={async () => {
					if (await save()) mode = 'preview';
				}}
			>
				Read
			</button>
		</div>
		<div class="editor-tools">
			{#if onCreateTask && mode === 'edit'}<button
					class="button small quiet"
					title="Select text in the note, then make a linked task"
					disabled={creatingTask}
					onclick={createTaskFromSelection}
				>
					Task from selection
				</button>{/if}
			{#if noteId}<button
					class="icon-button"
					title="Insert link"
					aria-label="Insert workspace link"
					onclick={() => (linkOpen = true)}
				>
					<Icon name="link" size={18} />
				</button><button class="button small quiet" onclick={() => attachment.click()}>
					Attach
				</button><input hidden type="file" bind:this={attachment} onchange={upload} /><button
					class="button small quiet"
					onclick={showHistory}
				>
					History
				</button>{/if}<span
				class:save-error={saveStatus === 'error' || saveStatus === 'conflict'}
				class="save-state"
				role="status"
			>
				{saveStatus === 'saving'
					? 'Saving…'
					: saveStatus === 'unsaved'
						? 'Unsaved'
						: saveStatus === 'conflict'
							? 'Changed elsewhere'
							: saveStatus === 'error'
								? 'Not saved'
								: 'Saved'}
			</span>{#if dirty}<button
					class="button small"
					onclick={() => void save()}
					disabled={saveStatus === 'saving' || !!conflict}
				>
					Save
				</button>{/if}
		</div>
	</div>
	{#if mode === 'edit'}<div class="editor-formatting" aria-label="Markdown formatting">
			<button type="button" title="Heading 1" onclick={() => source?.prefixLine('# ')}>H1</button>
			<button type="button" title="Heading 2" onclick={() => source?.prefixLine('## ')}>H2</button>
			<span class="format-divider"></span>
			<button
				type="button"
				title="Bold · Ctrl/Cmd+B"
				onclick={() => source?.wrapSelection('**', 'bold text')}
			>
				<strong>B</strong>
			</button>
			<button
				type="button"
				title="Italic · Ctrl/Cmd+I"
				onclick={() => source?.wrapSelection('*', 'italic text')}
			>
				<em>I</em>
			</button>
			<button type="button" title="Inline code" onclick={() => source?.wrapSelection('`', 'code')}>
				Code
			</button>
			<span class="format-divider"></span>
			<button type="button" title="Bullet list" onclick={() => source?.prefixLine('- ')}>
				List
			</button>
			<button type="button" title="Checkbox" onclick={() => source?.prefixLine('- [ ] ')}>
				☐ Task
			</button>
			<span class="format-hint">Type / for blocks · Ctrl+Space for suggestions</span>
		</div>{/if}
	{#if message}<p class="editor-message" role="status">{message}</p>{/if}
	{#if conflict}<div class="conflict-panel">
			<strong>This note changed elsewhere.</strong>
			<p>Your draft is safe. Compare it with the current version below.</p>
			<pre>{conflict.body}</pre>
			<div class="actions">
				<button
					class="button"
					onclick={() => {
						draft = conflict!.body;
						saved = draft;
						base = conflict!.revision;
						conflict = null;
						localStorage.removeItem(key);
						saveStatus = 'saved';
					}}
				>
					Use current version
				</button><button
					class="button"
					onclick={() => {
						insert(`\n\n## Recovered version\n\n${conflict!.body}`);
						base = conflict!.revision;
						conflict = null;
						void save();
					}}
				>
					Keep both
				</button><button
					class="button primary"
					onclick={() => {
						base = conflict!.revision;
						conflict = null;
						void save();
					}}
				>
					Save my draft instead
				</button>
			</div>
		</div>{/if}
	<div hidden={mode !== 'edit'}>
		<MarkdownSource
			bind:this={source}
			value={draft}
			{label}
			onChange={(next) => {
				draft = next;
				changed();
			}}
			onBlur={() => {
				if (dirty && !conflict) void save();
			}}
			onSave={() => void save()}
			onLink={() => (linkOpen = true)}
		/>
	</div>
	{#if mode === 'preview'}<div class="prose reading-area">
			{@html html}
		</div>{/if}
	<div class="editor-footer">
		<span>Markdown · {draft.trim() ? draft.trim().split(/\s+/).length : 0} words</span><span>
			⌘ / Ctrl S to save
		</span>
	</div>
</div>
{#if history}<Modal title="Document history" onClose={() => (history = false)}>
		<p class="muted">The last 50 saved versions. Restoring keeps the current version in history.</p>
		<div class="history-list">
			{#each versions as version}<details>
					<summary>{new Date(version.created_at).toLocaleString()}</summary>
					<pre>{version.body}</pre>
					<button
						class="button"
						onclick={() => {
							draft = version.body;
							history = false;
							changed();
						}}
					>
						Restore this version
					</button>
				</details>{/each}
		</div>
	</Modal>{/if}
{#if linkOpen}<Modal title="Link to your workspace" onClose={() => (linkOpen = false)}>
		<label>
			Find a project, task, or note<input
				bind:value={linkQuery}
				placeholder="Start typing a title…"
			/>
		</label>
		<div class="command-results">
			{#each links as link}<button
					onclick={() => {
						insert(`[[${link.object_type}/${link.object_id}|${link.title.replace(/[\]|]/g, '')}]]`);
						linkOpen = false;
					}}
				>
					<span>{link.title}</span><small>{link.object_type}</small>
				</button>{/each}
		</div>
		<p class="muted">Links stay connected when you rename an item.</p>
	</Modal>{/if}
