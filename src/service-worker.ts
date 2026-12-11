/// <reference lib="webworker" />

import { immutable, assets } from '$app/manifest';
import { version } from '$app/env';
import { resolve } from '$app/paths';

const worker = self as unknown as ServiceWorkerGlobalScope;
const name = `baseplate-${version}`;
const cachedAssets = [...immutable, ...assets].map((asset) => resolve(asset));

worker.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(name).then((cache) => cache.addAll(cachedAssets))
    );
});

worker.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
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

    if (cachedAssets.includes(url.pathname)) {
        event.respondWith(
            caches
                .open(name)
                .then(async (cache) =>
                    (await cache.match(event.request)) ?? fetch(event.request)
                )
        );
    } else if (event.request.mode === 'navigate') {
        event.respondWith(
            fetch(event.request).catch(async () =>
                (await caches.match(resolve('/offline.html'))) ??
                Response.error()
            )
        );
    }
});