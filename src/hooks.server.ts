import { indexHealth } from '#lib/server/workspace/discover.js';
import { maintenance, ensureDailyBackup } from '#lib/server/workspace/backup.js';
import type { Handle } from '@sveltejs/kit/hooks';
import { bootstrapWorkspace } from '#lib/server/services/workspace.js';
export const handle: Handle = async ({ event, resolve }) => {
	if (maintenance)
		return new Response('Workspace is restoring. Try again shortly.', { status: 503 });
	bootstrapWorkspace();
	ensureDailyBackup();
	// JSON mutations use the same origin boundary as form submissions.
	if (!['GET', 'HEAD', 'OPTIONS'].includes(event.request.method)) {
		const origin = event.request.headers.get('origin');
		if (origin && origin !== event.url.origin)
			return new Response('Cross-origin request rejected', { status: 403 });
	}
	const response = await resolve(event);
	if (response.ok && !['GET', 'HEAD', 'OPTIONS'].includes(event.request.method))
		indexHealth.revision++;
	if (event.url.pathname.startsWith('/api/')) response.headers.set('cache-control', 'no-store');
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('referrer-policy', 'same-origin');
	return response;
};
