import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/connection.js';
import { z } from 'zod';
import { extractTasksFromNote } from '#lib/server/services/workspace.js';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = async ({ params, request }) => {
	try {
		const { projectId } = z.object({ projectId: z.string() }).parse(await request.json());
		const meeting = getDb().prepare('SELECT id FROM meetings WHERE note_id=?').get(params.id) as
			{ id: string } | undefined;
		return json({ tasks: extractTasksFromNote(params.id, projectId, meeting?.id) });
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Extraction failed' },
			{ status: 400 }
		);
	}
};
