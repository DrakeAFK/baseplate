import { redirect, error } from '@sveltejs/kit';
import { resolveObjectHref } from '#lib/server/services/links.js';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = ({ params }) => {
	const href = resolveObjectHref('note', params.id);
	if (!href) error(404, 'Note not found');
	redirect(307, href);
};
