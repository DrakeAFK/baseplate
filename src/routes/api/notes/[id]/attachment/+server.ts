import { json } from '@sveltejs/kit';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getNoteDocument } from '#lib/server/services/workspace.js';
import { getWorkspaceDir } from '#lib/server/workspace/paths.js';
import { atomicWrite } from '#lib/server/workspace/files.js';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = async ({ params, request }) => {
	try {
		getNoteDocument(params.id);
		const file = (await request.formData()).get('file');
		if (!(file instanceof File) || file.size > 20 * 1024 * 1024)
			throw new Error('Choose a file smaller than 20 MB');
		const filename = `${randomUUID()}-${file.name.replace(/[^\p{L}\p{N}._-]/gu, '-').slice(-100)}`;
		atomicWrite(
			path.join(getWorkspaceDir(), 'attachments', filename),
			Buffer.from(await file.arrayBuffer())
		);
		return json({
			url: `/assets/${encodeURIComponent(filename)}`,
			name: file.name,
			image: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)
		});
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Upload failed' },
			{ status: 400 }
		);
	}
};
