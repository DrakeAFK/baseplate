import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { archiveNote } from '#lib/server/services/workspace.js';

export const POST: RequestHandler = async ({ params }) => {
	archiveNote(params.id, false);
	return json({ ok: true });
};
