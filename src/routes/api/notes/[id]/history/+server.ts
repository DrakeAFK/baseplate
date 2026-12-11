import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/connection.js';
import { getNoteDocument } from '#lib/server/services/workspace.js';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = ({ params }) =>
	json({
		document: getNoteDocument(params.id),
		versions: getDb()
			.prepare(
				'SELECT id,body,created_at FROM note_versions WHERE note_id=? ORDER BY id DESC LIMIT 50'
			)
			.all(params.id)
	});
