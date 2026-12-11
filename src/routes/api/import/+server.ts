import { json } from '@sveltejs/kit';
import { z } from 'zod';
import matter from 'gray-matter';
import {
	createNote,
	saveNoteContent,
	getNoteDocument,
	listProjects
} from '#lib/server/services/workspace.js';
export const POST = async ({ request }: { request: Request }) => {
	try {
		const input = z
			.object({
				title: z.string().trim().min(1).max(180),
				body: z.string().max(2_000_000),
				projectId: z.string().optional(),
				kind: z.enum(['note', 'doc', 'decision']).default('note')
			})
			.parse(await request.json());
		const project = listProjects().find((p) =>
			input.projectId ? p.id === input.projectId : p.slug === 'quick-work'
		);
		if (!project) throw new Error('Project not found');
		const parsed = matter(input.body);
		const note = createNote({ projectId: project.id, title: input.title, kind: input.kind });
		saveNoteContent(note.id, parsed.content, getNoteDocument(note.id).revision);
		return json({ href: `/projects/${project.slug}/notes/${note.id}` });
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Import failed' },
			{ status: 400 }
		);
	}
};
