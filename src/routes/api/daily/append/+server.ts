import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { appendToToday } from '#lib/server/services/workspace.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { body } = z
			.object({ body: z.string().trim().min(1).max(100_000) })
			.parse(await request.json());
		return json({ document: appendToToday(body) });
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Could not add to today' },
			{ status: 400 }
		);
	}
};
