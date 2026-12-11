import { error } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/connection.js';
import { getProjectDashboard, getNoteDocument } from '#lib/server/services/workspace.js';
import type { TaskTreeItem } from '#lib/types/models.js';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = ({ params }) => {
	const project = getDb().prepare('SELECT slug FROM projects WHERE id=?').get(params.id) as
		{ slug: string } | undefined;
	if (!project) error(404, 'Project not found');
	const d = getProjectDashboard(project.slug);
	const tasks = (items: TaskTreeItem[], depth = 0): string =>
		items
			.map(
				(t) =>
					`${'  '.repeat(depth)}- [${t.status === 'done' ? 'x' : ' '}] ${t.title} (${t.status}${t.due_at ? `; due ${t.due_at}` : ''})\n${t.description_md ? `${t.description_md}\n` : ''}${tasks(t.children, depth + 1)}`
			)
			.join('\n');
	const docs = Object.values(d.notesByKind)
		.flat()
		.map((n) => `## ${n.title}\nType: ${n.kind}\n\n${getNoteDocument(n.id).body}`)
		.join('\n\n');
	const meetings = d.meetings
		.map((m) => `## ${m.title}\nMeeting: ${m.meeting_date}\n\n${getNoteDocument(m.note_id).body}`)
		.join('\n\n');
	const body = `# ${d.project.title}\n\n${d.project.summary}\n\nStatus: ${d.project.status}\nExported: ${new Date().toISOString()}\n\n${d.homeNote?.body ?? ''}\n\n## Work\n\n${Object.values(
		d.taskGroups
	)
		.map((t) => tasks(t))
		.join('\n')}\n\n${docs}\n\n${meetings}`;
	return new Response(body, {
		headers: {
			'content-type': 'text/markdown; charset=utf-8',
			'content-disposition': `attachment; filename="${project.slug}-context.md"`
		}
	});
};
