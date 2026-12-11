import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { archiveMeeting } from '#lib/server/services/workspace.js';

export const POST: RequestHandler = async ({ params }) => {
	archiveMeeting(params.id, false);
	return json({ ok: true });
};
