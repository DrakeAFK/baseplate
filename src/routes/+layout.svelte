<script lang="ts">
	import './layout.css';
	import AppShell from '#lib/components/app-shell/AppShell.svelte';

	let { data, children } = $props();
</script>

<svelte:head>
	<link rel="icon" href="/icon.svg" />
	<link rel="manifest" href="/manifest.webmanifest" />
	<meta name="theme-color" content="#f3f1eb" />
	<title>Baseplate</title>
</svelte:head>

<AppShell shell={data.shell}>
	{@render children()}
</AppShell>
