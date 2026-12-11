import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { processCapture } from '#lib/server/services/capture.js';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = async ({ request, params }) => {
	try {
		const data = z
			.object({
				action: z.enum(['task', 'note', 'doc', 'decision', 'daily', 'archive', 'restore']),
				projectId: z.string().optional()
			})
			.parse(await request.json());
		return json({ href: processCapture(params.id, data.action, data.projectId) });
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Could not process capture' },
			{ status: 400 }
		);
	}
};
