/// <reference lib="webworker" />
import { build, files, version } from '$service-worker';
const worker = self as unknown as ServiceWorkerGlobalScope;
const name = `baseplate-${version}`;
const assets = [...build, ...files];
worker.addEventListener('install', (event) => {
	event.waitUntil(caches.open(name).then((cache) => cache.addAll(assets)));
});
worker.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => key.startsWith('baseplate-') && key !== name)
						.map((key) => caches.delete(key))
				)
			)
	);
});
worker.addEventListener('fetch', (event) => {
	if (event.request.method !== 'GET') return;
	const url = new URL(event.request.url);
	if (url.origin !== worker.location.origin) return;
	if (assets.includes(url.pathname))
		event.respondWith(
			caches
				.open(name)
				.then(async (cache) => (await cache.match(event.request)) ?? fetch(event.request))
		);
	else if (event.request.mode === 'navigate')
		event.respondWith(
			fetch(event.request).catch(async () => (await caches.match('/offline.html'))!)
		);
});
