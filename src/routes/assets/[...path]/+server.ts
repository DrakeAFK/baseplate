import { error } from '@sveltejs/kit';
import fs from 'node:fs';
import path from 'node:path';
import { getWorkspaceDir } from '#lib/server/workspace/paths.js';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = ({ params }) => {
	const root = path.join(getWorkspaceDir(), 'attachments');
	const target = path.resolve(root, params.path);
	if (
		!target.startsWith(root + path.sep) ||
		!fs.existsSync(target) ||
		!fs.statSync(target).isFile() ||
		!fs.realpathSync(target).startsWith(fs.realpathSync(root) + path.sep)
	)
		error(404, 'Attachment not found');
	const mime: Record<string, string> = {
		'.png': 'image/png',
		'.jpg': 'image/jpeg',
		'.jpeg': 'image/jpeg',
		'.webp': 'image/webp',
		'.gif': 'image/gif',
		'.pdf': 'application/pdf',
		'.txt': 'text/plain'
	};
	const type = mime[path.extname(target).toLowerCase()] ?? 'application/octet-stream';
	return new Response(fs.readFileSync(target), {
		headers: {
			'content-type': type,
			'content-disposition': `${type.startsWith('image/') ? 'inline' : 'attachment'}; filename="${path.basename(target).replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
			'content-security-policy': "default-src 'none'; sandbox"
		}
	});
};
