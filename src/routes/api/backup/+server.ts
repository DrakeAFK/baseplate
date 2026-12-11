import { createBackup } from '#lib/server/workspace/backup.js';
export const GET = () =>
	new Response(new Uint8Array(createBackup()), {
		headers: {
			'content-type': 'application/gzip',
			'content-disposition': `attachment; filename="baseplate-${new Date().toISOString().slice(0, 10)}.baseplate.gz"`
		}
	});
