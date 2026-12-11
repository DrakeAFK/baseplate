import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { createCapture, listCaptures } from '#lib/server/services/capture.js';
export const GET = ({ url }: { url: URL }) =>
	json({ captures: listCaptures(url.searchParams.has('processed')) });
export const POST = async ({ request }: { request: Request }) => {
	try {
		const { body } = z.object({ body: z.string().min(1).max(100_000) }).parse(await request.json());
		return json({ capture: createCapture(body) });
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Could not capture' },
			{ status: 400 }
		);
	}
};
