import { getDb } from '../db/connection';
import { createId } from '#lib/utils/ids.js';
import { nowIso } from '#lib/utils/dates.js';
import {
	appendToToday,
	createNote,
	createTask,
	saveNoteContent,
	getNoteDocument
} from './workspace';
export interface Capture {
	id: string;
	body: string;
	created_at: string;
	processed_at: string | null;
	result_href: string | null;
}
export function listCaptures(processed = false): Capture[] {
	return getDb()
		.prepare(
			`SELECT * FROM captures WHERE processed_at IS ${processed ? 'NOT NULL' : 'NULL'} ORDER BY created_at DESC`
		)
		.all() as Capture[];
}
export function createCapture(body: string): Capture {
	const capture = {
		id: createId('nte'),
		body: body.trim(),
		created_at: nowIso(),
		processed_at: null,
		result_href: null
	};
	if (!capture.body || capture.body.length > 100_000)
		throw new Error('Capture must be between 1 and 100,000 characters');
	getDb()
		.prepare('INSERT INTO captures (id,body,created_at) VALUES (?,?,?)')
		.run(capture.id, capture.body, capture.created_at);
	return capture;
}
export function processCapture(
	id: string,
	action: 'task' | 'note' | 'doc' | 'decision' | 'daily' | 'archive' | 'restore',
	projectId?: string
): string | null {
	const db = getDb();
	const capture = db.prepare('SELECT * FROM captures WHERE id=?').get(id) as Capture | undefined;
	if (!capture) throw new Error('Capture not found');
	if (action === 'restore') {
		db.prepare('UPDATE captures SET processed_at=NULL WHERE id=?').run(id);
		return capture.result_href;
	}
	if (capture.processed_at) return capture.result_href;
	if (capture.result_href) {
		db.prepare('UPDATE captures SET processed_at=? WHERE id=?').run(nowIso(), id);
		return capture.result_href;
	}
	let href: string | null = null;
	if (action === 'daily') {
		appendToToday(capture.body);
		href = '/today';
	} else if (action !== 'archive') {
		const project = (
			projectId
				? db.prepare('SELECT id,slug FROM projects WHERE id=?').get(projectId)
				: db.prepare("SELECT id,slug FROM projects WHERE slug='quick-work'").get()
		) as { id: string; slug: string } | undefined;
		if (!project) throw new Error('Select an available project');
		const title = capture.body
			.split('\n')[0]
			.replace(/^#+\s*/, '')
			.slice(0, 140);
		if (action === 'task') {
			const task = createTask({ projectId: project.id, title, description: capture.body });
			href = `/projects/${project.slug}#task-${task.id}`;
		} else {
			const note = createNote({ projectId: project.id, title, kind: action });
			saveNoteContent(note.id, capture.body, getNoteDocument(note.id).revision);
			href = `/projects/${project.slug}/notes/${note.id}`;
		}
	}
	db.prepare('UPDATE captures SET processed_at=?,result_href=? WHERE id=?').run(nowIso(), href, id);
	return href;
}
