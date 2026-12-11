import { json } from '@sveltejs/kit';
import { previewBackup, restoreBackup } from '#lib/server/workspace/backup.js';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = async ({ request, url }) => {
	try {
		const file = (await request.formData()).get('file');
		if (!(file instanceof File) || file.size > 100 * 1024 * 1024)
			throw new Error('Choose a Baseplate backup smaller than 100 MB');
		const buffer = Buffer.from(await file.arrayBuffer());
		if (url.searchParams.get('apply') === 'true') {
			await restoreBackup(buffer);
			return json({ ok: true });
		}
		return json(previewBackup(buffer));
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Restore failed' },
			{ status: 400 }
		);
	}
};
