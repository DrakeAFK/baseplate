import { ConflictError } from '#lib/server/validation.js';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { saveMeetingContent } from '#lib/server/services/workspace.js';

const schema = z.object({
	body: z.string().max(2_000_000),
	revision: z.string()
});

export const PUT: RequestHandler = async ({ request, params }) => {
	try {
		const payload = schema.parse(await request.json());
		return json({ document: saveMeetingContent(params.id, payload.body, payload.revision) });
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Invalid request' },
			{ status: error instanceof ConflictError ? 409 : 400 }
		);
	}
};
