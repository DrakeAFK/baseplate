<script lang="ts">
	import { onMount } from 'svelte';
	import { EditorState } from '@codemirror/state';
	import { EditorView, keymap, placeholder, scrollPastEnd, drawSelection } from '@codemirror/view';
	import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
	import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
	import { HighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language';
	import {
		autocompletion,
		completionKeymap,
		closeBrackets,
		closeBracketsKeymap,
		type Completion,
		type CompletionContext
	} from '@codemirror/autocomplete';
	import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
	import { tags } from '@lezer/highlight';

	let {
		value,
		label,
		onChange,
		onBlur,
		onSave,
		onLink
	}: {
		value: string;
		label: string;
		onChange: (value: string) => void;
		onBlur: () => void;
		onSave: () => void;
		onLink: () => void;
	} = $props();

	let host: HTMLDivElement;
	let view: EditorView | null = null;
	let applyingExternal = false;

	const highlight = HighlightStyle.define([
		{ tag: tags.heading, color: 'var(--accent)', fontWeight: '650' },
		{ tag: tags.strong, fontWeight: '700' },
		{ tag: tags.emphasis, fontStyle: 'italic' },
		{ tag: [tags.link, tags.url], color: 'var(--accent)' },
		{ tag: tags.quote, color: 'var(--muted)' },
		{ tag: tags.monospace, color: 'var(--accent)' },
		{ tag: tags.meta, color: 'var(--subtle)' }
	]);

	const blocks: Completion[] = [
		{ label: '/heading 1', detail: '#', apply: '# ' },
		{ label: '/heading 2', detail: '##', apply: '## ' },
		{ label: '/heading 3', detail: '###', apply: '### ' },
		{ label: '/bullet list', detail: '-', apply: '- ' },
		{ label: '/numbered list', detail: '1.', apply: '1. ' },
		{ label: '/checkbox', detail: '- [ ]', apply: '- [ ] ' },
		{ label: '/quote', detail: '>', apply: '> ' },
		{ label: '/divider', detail: '---', apply: '---\n' },
		{
			label: '/code block',
			detail: '```',
			apply(view, _completion, from, to) {
				view.dispatch({
					changes: { from, to, insert: '```\n\n```' },
					selection: { anchor: from + 4 }
				});
			}
		}
	];

	function markdownHints(context: CompletionContext) {
		const line = context.state.doc.lineAt(context.pos);
		const before = line.text.slice(0, context.pos - line.from);
		const slash = /^\s*\/([a-z ]*)$/i.exec(before);
		if (slash) {
			return {
				from: context.pos - slash[1].length - 1,
				options: blocks,
				validFor: /^\/[a-z ]*$/i
			};
		}
		if (context.explicit && /^\s*$/.test(before)) return { from: context.pos, options: blocks };
		return null;
	}

	function replaceDocument(next: string) {
		if (!view || view.state.doc.toString() === next) return;
		const anchor = Math.min(view.state.selection.main.anchor, next.length);
		applyingExternal = true;
		try {
			view.dispatch({
				changes: { from: 0, to: view.state.doc.length, insert: next },
				selection: { anchor }
			});
		} finally {
			applyingExternal = false;
		}
	}

	$effect(() => {
		replaceDocument(value);
	});

	onMount(() => {
		view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: value,
				extensions: [
					EditorView.lineWrapping,
					EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'true' }),
					EditorView.updateListener.of((update) => {
						if (update.docChanged && !applyingExternal) onChange(update.state.doc.toString());
					}),
					EditorView.domEventHandlers({
						keydown(event) {
							if (!(event.metaKey || event.ctrlKey)) return false;
							const key = event.key.toLowerCase();
							if (key === 's') onSave();
							else if (key === 'k') {
								event.stopPropagation();
								onLink();
							} else if (key === 'b') wrapSelection('**', 'bold text');
							else if (key === 'i') wrapSelection('*', 'italic text');
							else return false;
							event.preventDefault();
							return true;
						},
						blur() {
							onBlur();
						}
					}),
					keymap.of([
						...closeBracketsKeymap,
						...defaultKeymap,
						...historyKeymap,
						...searchKeymap,
						...completionKeymap
					]),
					history(),
					drawSelection(),
					bracketMatching(),
					closeBrackets(),
					markdown({ base: markdownLanguage }),
					syntaxHighlighting(highlight),
					autocompletion({ override: [markdownHints] }),
					highlightSelectionMatches(),
					placeholder('Write here…'),
					scrollPastEnd()
				]
			})
		});
		return () => {
			view?.destroy();
			view = null;
		};
	});

	export function insert(text: string) {
		if (!view) return;
		const { from, to } = view.state.selection.main;
		view.dispatch({
			changes: { from, to, insert: text },
			selection: { anchor: from + text.length },
			scrollIntoView: true
		});
	}

	export function selectedText(): string {
		if (!view) return '';
		const { from, to } = view.state.selection.main;
		return view.state.doc.sliceString(from, to);
	}

	export function wrapSelection(mark: string, fallback: string) {
		if (!view) return;
		const { from, to } = view.state.selection.main;
		const selected = view.state.doc.sliceString(from, to) || fallback;
		view.dispatch({
			changes: { from, to, insert: `${mark}${selected}${mark}` },
			selection: { anchor: from + mark.length, head: from + mark.length + selected.length },
			scrollIntoView: true
		});
		view.focus();
	}

	export function prefixLine(prefix: string) {
		if (!view) return;
		const cursor = view.state.selection.main.anchor;
		const line = view.state.doc.lineAt(cursor);
		view.dispatch({
			changes: { from: line.from, insert: prefix },
			selection: { anchor: cursor + prefix.length },
			scrollIntoView: true
		});
		view.focus();
	}

	export function refreshAndFocus() {
		view?.requestMeasure();
		view?.focus();
	}
</script>

<div class="markdown-source" bind:this={host}></div>
