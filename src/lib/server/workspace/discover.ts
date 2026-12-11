import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/connection';
import { getWorkspaceDir } from './paths';
import { readManagedMarkdown, writeManagedMarkdown, walkFiles } from './files';
import { createId } from '#lib/utils/ids.js';
import { nowIso } from '#lib/utils/dates.js';
import type { Note, NoteKind, Project } from '#lib/types/models.js';

export const indexHealth = { lastIndexedAt: '', errors: [] as string[], revision: 0 };
export function discoverFile(filePath: string): void {
	const root = getWorkspaceDir();
	const relative = path.relative(root, filePath);
	if (relative.startsWith('..') || path.isAbsolute(relative) || !filePath.endsWith('.md')) return;
	const parts = relative.split(path.sep);
	if (!['projects', 'daily', 'inbox', 'notes'].includes(parts[0]) || !fs.existsSync(filePath))
		return;
	const db = getDb();
	const parsed = readManagedMarkdown(filePath);
	const now = nowIso();
	let project: Project | undefined;
	if (parts[0] === 'projects' && parts.length >= 3) {
		project = db.prepare('SELECT * FROM projects WHERE slug = ?').get(parts[1]) as
			Project | undefined;
		if (!project) {
			const homePath = path.join(root, 'projects', parts[1], 'project.md');
			const home = fs.existsSync(homePath) ? readManagedMarkdown(homePath).data : parsed.data;
			const id =
				typeof home.project_id === 'string' && /^prj_[a-f0-9]{24}$/.test(home.project_id)
					? home.project_id
					: createId('prj');
			db.prepare(
				`INSERT INTO projects (id,slug,title,kind,status,summary,sort_position,created_at,updated_at) VALUES (?,?,?,'standard','active','',0,?,?)`
			).run(id, parts[1], home.title || parts[1], now, now);
			project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Project;
		}
	}
	const known = db.prepare('SELECT * FROM notes WHERE file_path = ?').get(filePath) as
		Note | undefined;
	const candidateId = parsed.data.id;
	const id =
		known?.id ??
		(typeof candidateId === 'string' && /^nte_[a-z0-9_]+$/.test(candidateId)
			? candidateId
			: createId('nte'));
	const other = db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as Note | undefined;
	if (other && other.file_path !== filePath && fs.existsSync(other.file_path))
		throw new Error(`Duplicate document identity: ${relative}`);
	if (known && candidateId && candidateId !== known.id)
		throw new Error(`Document identity changed: ${relative}`);
	const inferred: NoteKind =
		parts[0] === 'daily'
			? 'daily'
			: parts[0] === 'inbox'
				? 'inbox'
				: path.basename(filePath) === 'project.md'
					? 'project_home'
					: parts.includes('meetings')
						? 'meeting'
						: parts.includes('decisions')
							? 'decision'
							: parts.includes('docs')
								? 'doc'
								: 'note';
	const kinds = ['project_home', 'note', 'doc', 'decision', 'meeting', 'daily', 'inbox'];
	const kind = known?.kind ?? (kinds.includes(parsed.data.kind) ? parsed.data.kind : inferred);
	// YAML parsers turn unquoted YYYY-MM-DD values into Date objects.
	const dateValue: unknown = parsed.data.note_date;
	const noteDate =
		dateValue instanceof Date
			? dateValue.toISOString().slice(0, 10)
			: typeof dateValue === 'string'
				? dateValue
				: path.basename(filePath, '.md');
	const titleValue: unknown = parsed.data.title;
	const title =
		(typeof titleValue === 'string'
			? titleValue
			: titleValue instanceof Date
				? titleValue.toISOString().slice(0, 10)
				: '') ||
		parsed.body.match(/^#\s+(.+)$/m)?.[1] ||
		path.basename(filePath, '.md');
	if (kind === 'daily' && !/^\d{4}-\d{2}-\d{2}$/.test(noteDate))
		throw new Error(`Invalid daily date: ${relative}`);
	if (kind === 'meeting' && !project) throw new Error(`Meeting needs a project: ${relative}`);
	if (other) {
		db.prepare('UPDATE notes SET file_path = ? WHERE id = ?').run(filePath, id);
	} else {
		db.prepare(
			'INSERT INTO notes (id,project_id,kind,title,file_path,excerpt,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)'
		).run(
			id,
			project?.id ?? null,
			kind,
			title,
			filePath,
			'',
			parsed.data.created_at || now,
			parsed.data.updated_at || now
		);
	}
	let meetingId = parsed.data.meeting_id;
	if (kind === 'meeting') {
		const existing = db.prepare('SELECT id FROM meetings WHERE note_id=?').get(id) as
			{ id: string } | undefined;
		meetingId =
			existing?.id ??
			(typeof meetingId === 'string' && /^mtg_[a-f0-9]{24}$/.test(meetingId)
				? meetingId
				: createId('mtg'));
		if (!existing)
			db.prepare(
				'INSERT INTO meetings (id,project_id,note_id,title,meeting_date,created_at,updated_at) VALUES (?,?,?,?,?,?,?)'
			).run(
				meetingId,
				project!.id,
				id,
				title,
				parsed.data.meeting_date || now.slice(0, 10),
				now,
				now
			);
	}
	if (kind === 'daily')
		db.prepare(
			'INSERT OR IGNORE INTO daily_notes (id,note_id,note_date,created_at,updated_at) VALUES (?,?,?,?,?)'
		).run(createId('dly'), id, noteDate, now, now);
	if (
		!candidateId ||
		typeof parsed.data.title !== 'string' ||
		(kind === 'daily' && typeof parsed.data.note_date !== 'string') ||
		parsed.data.project_id !== project?.id ||
		(kind === 'meeting' && !parsed.data.meeting_id)
	) {
		writeManagedMarkdown(
			filePath,
			{
				...parsed.data,
				id,
				kind,
				title,
				project: project?.slug,
				project_id: project?.id,
				meeting_id: meetingId,
				note_date: kind === 'daily' ? noteDate : undefined,
				created_at: parsed.data.created_at || now,
				updated_at: parsed.data.updated_at || now
			},
			parsed.body
		);
	}
}
export function discoverWorkspace(): void {
	indexHealth.errors = [];
	for (const file of walkFiles(getWorkspaceDir()).filter((file) => file.endsWith('.md'))) {
		try {
			discoverFile(file);
		} catch (error) {
			indexHealth.errors.push(error instanceof Error ? error.message : 'Unable to index document');
		}
	}
	indexHealth.lastIndexedAt = nowIso();
	indexHealth.revision++;
}
