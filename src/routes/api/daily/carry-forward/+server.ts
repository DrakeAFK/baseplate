import { json } from '@sveltejs/kit';
import { carryForwardToday } from '#lib/server/services/workspace.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async () => {
	try {
		return json(carryForwardToday());
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Could not carry items forward' },
			{ status: 400 }
		);
	}
};
