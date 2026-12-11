import fs from 'node:fs';
import { recoverInterruptedRestore } from '#lib/server/workspace/recovery.js';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import { discoverFile, discoverWorkspace, indexHealth } from '#lib/server/workspace/discover.js';
import { ConflictError, dateOnly } from '#lib/server/validation.js';
import { getDb } from '#lib/server/db/connection.js';
import { buildOutgoingLinks } from '#lib/markdown/extract-links.js';
import { renderMarkdown } from '#lib/markdown/render.js';
import { resolveObjectHref } from './links';
import type {
	AppShellData,
	BacklinkItem,
	DailyNoteMeta,
	Meeting,
	MeetingDocument,
	Note,
	NotesIndexItem,
	NoteDocument,
	NoteKind,
	Project,
	ProjectDashboard,
	ProjectKind,
	ProjectStatus,
	ProjectWithCounts,
	SearchObjectType,
	SearchResult,
	Task,
	TaskPriority,
	TaskStatus,
	TaskTreeItem,
	TodayTask,
	TodayDashboard
} from '#lib/types/models.js';
import { formatDate, formatRelative, nowIso, todayDate } from '#lib/utils/dates.js';
import { createId } from '#lib/utils/ids.js';
import { toSlug, uniqueSlug } from '#lib/utils/slug.js';
import {
	fileExists,
	readManagedMarkdown,
	writeManagedMarkdown,
	revision
} from '#lib/server/workspace/files.js';
import {
	getDailyNotePath,
	getInboxPath,
	getMeetingPath,
	getProjectDir,
	getProjectHomePath,
	getProjectNotePath,
	getProjectsDir,
	getWorkspaceDir
} from '#lib/server/workspace/paths.js';
import { defaultTemplate } from '#lib/server/workspace/templates.js';
import { appendCarryItems, pendingCarryItems } from '#lib/server/workspace/carry-forward.js';

let bootstrapped = false;
let watcher: FSWatcher | null = null;

type Row = Record<string, string | number | null>;

function stripMarkdown(value: string): string {
	return value
		.replace(/[#>*_\-\[\]`]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function excerptForBody(body: string): string {
	return stripMarkdown(body).slice(0, 200);
}

function projectSlugById(id: string): string | null {
	const row = getDb().prepare('SELECT slug FROM projects WHERE id = ?').get(id) as
		{ slug: string } | undefined;
	return row?.slug ?? null;
}

function projectStatusSortCase(column = 'projects.status'): string {
	return `CASE ${column}
		WHEN 'active' THEN 0
		WHEN 'on_hold' THEN 1
		WHEN 'completed' THEN 2
		WHEN 'archived' THEN 3
		ELSE 4
	END`;
}

function nextProjectSortPosition(status: ProjectStatus): number {
	const row = getDb()
		.prepare(
			'SELECT COALESCE(MAX(sort_position), -1) AS max_position FROM projects WHERE status = ?'
		)
		.get(status) as { max_position: number };
	return (row.max_position ?? -1) + 1;
}

function getWorkspaceSnapshot(): AppShellData['snapshot'] {
	const db = getDb();
	return {
		projectCount: Number(
			(
				db
					.prepare(
						"SELECT COUNT(*) AS count FROM projects WHERE archived_at IS NULL AND status != 'archived'"
					)
					.get() as {
					count: number;
				}
			).count
		),
		openTaskCount: Number(
			(
				db
					.prepare(
						"SELECT COUNT(*) AS count FROM tasks WHERE archived_at IS NULL AND project_id IN (SELECT id FROM projects WHERE archived_at IS NULL AND status!='completed') AND status NOT IN ('done', 'cancelled')"
					)
					.get() as {
					count: number;
				}
			).count
		),
		noteCount: Number(
			(
				db
					.prepare(
						"SELECT COUNT(*) AS count FROM notes WHERE archived_at IS NULL AND kind IN ('note', 'doc', 'decision')"
					)
					.get() as {
					count: number;
				}
			).count
		),
		meetingCount: Number(
			(
				db.prepare('SELECT COUNT(*) AS count FROM meetings WHERE archived_at IS NULL').get() as {
					count: number;
				}
			).count
		)
	};
}

export function getProjectStatusCounts(): Record<ProjectStatus, number> {
	const db = getDb();
	const rows = db
		.prepare(
			`SELECT status, COUNT(*) AS count
			 FROM projects
			 GROUP BY status`
		)
		.all() as Array<{ status: ProjectStatus; count: number }>;

	return {
		active: rows.find((row) => row.status === 'active')?.count ?? 0,
		on_hold: rows.find((row) => row.status === 'on_hold')?.count ?? 0,
		completed: rows.find((row) => row.status === 'completed')?.count ?? 0,
		archived: rows.find((row) => row.status === 'archived')?.count ?? 0
	};
}

function ensureWorkspaceScaffold(): void {
	fs.mkdirSync(path.join(getWorkspaceDir(), '.app'), { recursive: true });
	fs.mkdirSync(path.join(getWorkspaceDir(), 'projects'), { recursive: true });
	fs.mkdirSync(path.join(getWorkspaceDir(), 'daily'), { recursive: true });
	fs.mkdirSync(path.join(getWorkspaceDir(), 'inbox'), { recursive: true });
}

function createProjectFolders(slug: string): void {
	for (const folder of ['notes', 'docs', 'decisions', 'meetings']) {
		fs.mkdirSync(path.join(getProjectDir(slug), folder), { recursive: true });
	}
}

function samePath(left: string, right: string | null | undefined): boolean {
	return right ? path.resolve(left) === path.resolve(right) : false;
}

function findAvailablePath(filePath: string, currentPath?: string): string {
	if (!fileExists(filePath) || samePath(filePath, currentPath)) {
		return filePath;
	}

	const directory = path.dirname(filePath);
	const extension = path.extname(filePath);
	const baseName = path.basename(filePath, extension);
	let counter = 2;

	while (true) {
		const candidate = path.join(directory, `${baseName}-${counter}${extension}`);
		if (!fileExists(candidate) || samePath(candidate, currentPath)) {
			return candidate;
		}
		counter += 1;
	}
}

function upsertSearchRow(
	objectType: SearchObjectType,
	objectId: string,
	title: string,
	body: string,
	projectTitle: string,
	updatedAt: string,
	projectSlug: string | null
): void {
	const db = getDb();
	db.prepare('DELETE FROM search_fts WHERE object_type = ? AND object_id = ?').run(
		objectType,
		objectId
	);
	db.prepare(
		'INSERT INTO search_fts (object_type, object_id, title, body, project_title, updated_at, project_slug) VALUES (?, ?, ?, ?, ?, ?, ?)'
	).run(objectType, objectId, title, body, projectTitle, updatedAt, projectSlug);
}

function replaceObjectLinks(fromType: 'note' | 'task', fromId: string, content: string): void {
	const db = getDb();
	db.prepare('DELETE FROM object_links WHERE from_type = ? AND from_id = ?').run(fromType, fromId);
	for (const link of buildOutgoingLinks(fromType, fromId, content)) {
		db.prepare(
			'INSERT INTO object_links (id, from_type, from_id, to_type, to_id, label, raw_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
		).run(
			link.id,
			link.from_type,
			link.from_id,
			link.to_type,
			link.to_id,
			link.label,
			link.raw_text,
			link.created_at
		);
	}
}

function getProjectById(projectId: string): Project | null {
	return (
		(getDb().prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as
			Project | undefined) ?? null
	);
}

function getProjectBySlug(slug: string): Project | null {
	return (
		(getDb().prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as Project | undefined) ??
		null
	);
}

function getNoteById(noteId: string): Note | null {
	return (
		(getDb().prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as Note | undefined) ?? null
	);
}

function getMeetingById(meetingId: string): Meeting | null {
	return (
		(getDb().prepare('SELECT * FROM meetings WHERE id = ?').get(meetingId) as
			Meeting | undefined) ?? null
	);
}

export function bootstrapWorkspace(): void {
	if (bootstrapped) return;
	recoverInterruptedRestore();
	ensureWorkspaceScaffold();
	getDb();
	discoverWorkspace();
	seedDefaults();
	reindexWorkspace();
	startWatcher();
	bootstrapped = true;
}

function seedDefaults(): void {
	const db = getDb();
	const now = nowIso();
	const quickWork = db.prepare('SELECT * FROM projects WHERE slug = ?').get('quick-work') as
		Project | undefined;

	if (!quickWork) {
		const project = createProject({
			title: 'Quick Work',
			kind: 'perpetual',
			summary: 'Default perpetual project for one-off work and short tasks.'
		});
		void project;
	}

	const inbox = db.prepare("SELECT * FROM notes WHERE kind = 'inbox'").get() as Note | undefined;
	if (!inbox) {
		if (fileExists(getInboxPath()))
			throw new Error(
				'Existing inbox could not be indexed. Repair its Markdown frontmatter before restarting; the file has been preserved.'
			);
		db.prepare(
			'INSERT INTO notes (id, project_id, kind, title, file_path, excerpt, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)'
		).run('nte_inbox', null, 'inbox', 'Inbox', getInboxPath(), '', now, now);
		writeManagedMarkdown(
			getInboxPath(),
			{
				id: 'nte_inbox',
				kind: 'inbox',
				title: 'Inbox',
				created_at: now,
				updated_at: now
			},
			defaultTemplate('inbox', 'Inbox')
		);
	}

	getOrCreateTodayDashboard();
}

export function startWatcher(): void {
	if (watcher) return;
	watcher = chokidar.watch(getWorkspaceDir(), {
		ignoreInitial: true,
		ignored: (target, stats) =>
			path
				.relative(getWorkspaceDir(), target)
				.split(path.sep)
				.some((part) => part.startsWith('.')) ||
			Boolean(stats?.isFile() && !target.endsWith('.md')),
		awaitWriteFinish: { stabilityThreshold: 250, pollInterval: 100 }
	});
	watcher.on('all', (event, filePath) => {
		if (!['add', 'change', 'unlink'].includes(event) || !filePath.endsWith('.md')) return;
		try {
			if (event !== 'unlink') {
				discoverFile(filePath);
				reindexFile(filePath);
			} else {
				const note = getDb().prepare('SELECT id FROM notes WHERE file_path=?').get(filePath) as
					{ id: string } | undefined;
				if (note)
					getDb()
						.prepare("DELETE FROM search_fts WHERE object_type='note' AND object_id=?")
						.run(note.id);
			}
			indexHealth.revision++;
			indexHealth.lastIndexedAt = nowIso();
		} catch (error) {
			indexHealth.errors = [
				...indexHealth.errors.slice(-19),
				error instanceof Error ? error.message : 'File index failed'
			];
		}
	});
	watcher.on('error', () => {
		indexHealth.errors.push('File watching stopped. Reindex or restart the workspace.');
	});
}
export async function stopWatcher(): Promise<void> {
	await watcher?.close();
	watcher = null;
}

export function listActiveProjects(limit = 24): ProjectWithCounts[] {
	return getDb()
		.prepare(
			`SELECT projects.*,
			        (SELECT COUNT(*) FROM tasks WHERE project_id = projects.id AND archived_at IS NULL AND status NOT IN ('done', 'cancelled')) AS openTaskCount,
			        (SELECT COUNT(*) FROM notes WHERE project_id = projects.id AND archived_at IS NULL AND kind IN ('note', 'doc', 'decision')) AS noteCount,
			        (SELECT COUNT(*) FROM meetings WHERE project_id = projects.id AND archived_at IS NULL) AS meetingCount
			 FROM projects
			 WHERE archived_at IS NULL AND status != 'archived'
			 ORDER BY ${projectStatusSortCase()}, sort_position ASC, updated_at DESC
			 LIMIT ?`
		)
		.all(limit) as ProjectWithCounts[];
}

export function listProjects(filters?: { status?: ProjectStatus; q?: string }): Project[] {
	const clauses = ['1=1'];
	const params: Array<string> = [];
	if (filters?.status) {
		clauses.push('status = ?');
		params.push(filters.status);
	}
	if (filters?.q) {
		clauses.push('(title LIKE ? OR summary LIKE ?)');
		params.push(`%${filters.q}%`, `%${filters.q}%`);
	}
	const orderBy = filters?.status
		? 'sort_position ASC, updated_at DESC, title COLLATE NOCASE ASC'
		: `${projectStatusSortCase()}, sort_position ASC, updated_at DESC`;
	return getDb()
		.prepare(`SELECT * FROM projects WHERE ${clauses.join(' AND ')} ORDER BY ${orderBy}`)
		.all(...params) as Project[];
}

export function createProject(input: {
	title: string;
	kind: ProjectKind;
	summary?: string;
}): Project {
	const db = getDb();
	const existing = new Set(
		(db.prepare('SELECT slug FROM projects').all() as Array<{ slug: string }>).map(
			(row) => row.slug
		)
	);
	const slug = uniqueSlug(input.title, existing);
	const project: Project = {
		id: createId('prj'),
		slug,
		title: input.title,
		kind: input.kind,
		status: 'active',
		summary: input.summary ?? '',
		sort_position: nextProjectSortPosition('active'),
		created_at: nowIso(),
		updated_at: nowIso(),
		archived_at: null
	};

	db.prepare(
		'INSERT INTO projects (id, slug, title, kind, status, summary, sort_position, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)'
	).run(
		project.id,
		project.slug,
		project.title,
		project.kind,
		project.status,
		project.summary,
		project.sort_position,
		project.created_at,
		project.updated_at
	);

	createProjectFolders(project.slug);

	const homeNote: Note = {
		id: createId('nte'),
		project_id: project.id,
		kind: 'project_home',
		title: project.title,
		file_path: getProjectHomePath(project.slug),
		excerpt: '',
		created_at: project.created_at,
		updated_at: project.updated_at,
		archived_at: null
	};

	db.prepare(
		'INSERT INTO notes (id, project_id, kind, title, file_path, excerpt, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)'
	).run(
		homeNote.id,
		homeNote.project_id,
		homeNote.kind,
		homeNote.title,
		homeNote.file_path,
		homeNote.excerpt,
		homeNote.created_at,
		homeNote.updated_at
	);

	writeManagedMarkdown(
		homeNote.file_path,
		{
			id: homeNote.id,
			kind: 'project_home',
			project: project.slug,
			project_id: project.id,
			title: project.title,
			created_at: homeNote.created_at,
			updated_at: homeNote.updated_at
		},
		defaultTemplate('project_home', project.title)
	);

	reindexFile(homeNote.file_path);
	upsertSearchRow(
		'project',
		project.id,
		project.title,
		project.summary,
		project.title,
		project.updated_at,
		project.slug
	);
	return project;
}

export function updateProject(
	id: string,
	patch: Partial<Pick<Project, 'title' | 'summary' | 'status' | 'kind'>>
): Project {
	const existing = getProjectById(id);
	if (!existing) throw new Error('Project not found');
	const db = getDb();
	let slug = existing.slug;
	const nextStatus = patch.status ?? existing.status;
	if (existing.slug === 'quick-work' && ['archived', 'completed'].includes(nextStatus))
		throw new Error(
			'Quick Work stays available for tasks without a project. Archive its individual items instead.'
		);

	if (patch.title && patch.title !== existing.title) {
		const home = db
			.prepare("SELECT * FROM notes WHERE project_id=? AND kind='project_home'")
			.get(id) as Note | undefined;
		if (home && fileExists(home.file_path)) {
			const parsed = readManagedMarkdown(home.file_path);
			writeManagedMarkdown(
				home.file_path,
				{ ...parsed.data, title: patch.title, updated_at: nowIso() },
				parsed.body
			);
			db.prepare('UPDATE notes SET title=? WHERE id=?').run(patch.title, home.id);
		}
	}

	const archivedAt =
		patch.status === undefined
			? existing.archived_at
			: patch.status === 'archived'
				? (existing.archived_at ?? nowIso())
				: null;
	const sortPosition =
		nextStatus === existing.status ? existing.sort_position : nextProjectSortPosition(nextStatus);

	const updated: Project = {
		...existing,
		title: patch.title ?? existing.title,
		summary: patch.summary ?? existing.summary,
		status: nextStatus,
		kind: patch.kind ?? existing.kind,
		slug,
		sort_position: sortPosition,
		updated_at: nowIso(),
		archived_at: archivedAt
	};

	db.prepare(
		'UPDATE projects SET slug = ?, title = ?, summary = ?, status = ?, kind = ?, sort_position = ?, updated_at = ?, archived_at = ? WHERE id = ?'
	).run(
		updated.slug,
		updated.title,
		updated.summary,
		updated.status,
		updated.kind,
		updated.sort_position,
		updated.updated_at,
		updated.archived_at,
		updated.id
	);
	upsertSearchRow(
		'project',
		updated.id,
		updated.title,
		updated.summary,
		updated.title,
		updated.updated_at,
		updated.slug
	);
	getDb()
		.prepare('UPDATE search_fts SET project_title=? WHERE project_slug=?')
		.run(updated.title, updated.slug);
	return updated;
}

export function archiveProject(id: string, archived: boolean): void {
	const project = getProjectById(id);
	if (!project) throw new Error('Project not found');
	if (project.slug === 'quick-work' && archived)
		throw new Error('Quick Work is the default project and cannot be archived');
	const nextStatus: ProjectStatus = archived
		? 'archived'
		: project.status === 'archived'
			? 'active'
			: project.status;
	getDb()
		.prepare('UPDATE projects SET status = ?, archived_at = ?, updated_at = ? WHERE id = ?')
		.run(nextStatus, archived ? nowIso() : null, nowIso(), id);
}

export function createNote(input: {
	projectId: string;
	title: string;
	kind: 'note' | 'doc' | 'decision';
}): Note {
	const project = getProjectById(input.projectId);
	if (!project) throw new Error('Project not found');
	const db = getDb();
	const noteId = createId('nte');
	const filePath = findAvailablePath(
		getProjectNotePath(project.slug, input.kind, toSlug(input.title))
	);
	const note: Note = {
		id: noteId,
		project_id: project.id,
		kind: input.kind,
		title: input.title,
		file_path: filePath,
		excerpt: '',
		created_at: nowIso(),
		updated_at: nowIso(),
		archived_at: null
	};
	db.prepare(
		'INSERT INTO notes (id, project_id, kind, title, file_path, excerpt, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)'
	).run(
		note.id,
		note.project_id,
		note.kind,
		note.title,
		note.file_path,
		note.excerpt,
		note.created_at,
		note.updated_at
	);
	writeManagedMarkdown(
		note.file_path,
		{
			id: note.id,
			kind: note.kind,
			project: project.slug,
			project_id: project.id,
			title: note.title,
			created_at: note.created_at,
			updated_at: note.updated_at
		},
		defaultTemplate(note.kind, note.title)
	);
	reindexFile(note.file_path);
	return note;
}

export function updateNote(id: string, patch: Partial<Pick<Note, 'title' | 'kind'>>): Note {
	const note = getNoteById(id);
	if (!note) throw new Error('Note not found');
	const db = getDb();
	const projectSlug = note.project_id ? projectSlugById(note.project_id) : null;
	const nextTitle = patch.title ?? note.title;
	let nextPath = note.file_path;

	const updatedAt = nowIso();
	if (patch.kind && !['note', 'doc', 'decision'].includes(note.kind))
		throw new Error('This document type cannot be changed');
	db.prepare(
		'UPDATE notes SET title = ?, kind = ?, file_path = ?, updated_at = ? WHERE id = ?'
	).run(nextTitle, patch.kind ?? note.kind, nextPath, updatedAt, id);
	if (fileExists(nextPath)) {
		const parsed = readManagedMarkdown(nextPath);
		writeManagedMarkdown(
			nextPath,
			{ ...parsed.data, title: nextTitle, kind: patch.kind ?? note.kind, updated_at: updatedAt },
			parsed.body
		);
	}
	reindexFile(nextPath);
	return getNoteById(id)!;
}

export function archiveNote(id: string, archived: boolean): void {
	getDb()
		.prepare('UPDATE notes SET archived_at = ?, updated_at = ? WHERE id = ?')
		.run(archived ? nowIso() : null, nowIso(), id);
	getDb()
		.prepare('UPDATE meetings SET archived_at=? WHERE note_id=?')
		.run(archived ? nowIso() : null, id);
}

export function saveNoteContent(id: string, body: string, expectedRevision?: string): NoteDocument {
	const note = getNoteById(id);
	if (!note) throw new Error('Note not found');
	const parsed = fileExists(note.file_path) ? readManagedMarkdown(note.file_path) : null;
	if (expectedRevision !== undefined && expectedRevision !== revision(parsed?.body ?? ''))
		throw new ConflictError();
	if (parsed) rememberVersion(id, parsed.body);
	const updatedAt = nowIso();
	writeManagedMarkdown(
		note.file_path,
		{
			...parsed?.data,
			id: note.id,
			kind: note.kind,
			project: note.project_id ? (projectSlugById(note.project_id) ?? undefined) : undefined,
			title: note.title,
			meeting_date: parsed?.data.meeting_date,
			note_date: parsed?.data.note_date,
			created_at: note.created_at,
			updated_at: updatedAt
		},
		body
	);
	getDb()
		.prepare('UPDATE notes SET excerpt = ?, updated_at = ? WHERE id = ?')
		.run(excerptForBody(body), updatedAt, id);
	reindexFile(note.file_path);
	return getNoteDocument(id);
}

export function createMeeting(input: {
	projectId: string;
	title: string;
	meetingDate: string;
}): Meeting {
	dateOnly.parse(input.meetingDate);
	const project = getProjectById(input.projectId);
	if (!project) throw new Error('Project not found');
	const db = getDb();
	const noteId = createId('nte');
	const meetingId = createId('mtg');
	const filePath = findAvailablePath(
		getMeetingPath(project.slug, input.meetingDate, toSlug(input.title))
	);
	const createdAt = nowIso();
	db.prepare(
		'INSERT INTO notes (id, project_id, kind, title, file_path, excerpt, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)'
	).run(noteId, project.id, 'meeting', input.title, filePath, '', createdAt, createdAt);
	db.prepare(
		'INSERT INTO meetings (id, project_id, note_id, title, meeting_date, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)'
	).run(meetingId, project.id, noteId, input.title, input.meetingDate, createdAt, createdAt);
	writeManagedMarkdown(
		filePath,
		{
			id: noteId,
			meeting_id: meetingId,
			kind: 'meeting',
			project: project.slug,
			project_id: project.id,
			title: input.title,
			meeting_date: input.meetingDate,
			created_at: createdAt,
			updated_at: createdAt
		},
		defaultTemplate('meeting', input.title)
	);
	reindexFile(filePath);
	return getMeetingById(meetingId)!;
}

export function updateMeeting(
	id: string,
	patch: Partial<Pick<Meeting, 'title' | 'meeting_date'>>
): Meeting {
	const meeting = getMeetingById(id);
	if (!meeting) throw new Error('Meeting not found');
	const note = getNoteById(meeting.note_id);
	if (!note) throw new Error('Meeting note missing');
	const projectSlug = projectSlugById(meeting.project_id);
	if (!projectSlug) throw new Error('Project missing');

	const nextTitle = patch.title ?? meeting.title;
	const nextDate = patch.meeting_date ?? meeting.meeting_date;
	dateOnly.parse(nextDate);
	const nextPath = note.file_path;
	const updatedAt = nowIso();
	getDb()
		.prepare('UPDATE meetings SET title = ?, meeting_date = ?, updated_at = ? WHERE id = ?')
		.run(nextTitle, nextDate, updatedAt, id);
	getDb()
		.prepare('UPDATE notes SET title = ?, file_path = ?, updated_at = ? WHERE id = ?')
		.run(nextTitle, nextPath, updatedAt, note.id);
	if (fileExists(nextPath)) {
		const parsed = readManagedMarkdown(nextPath);
		writeManagedMarkdown(
			nextPath,
			{ ...parsed.data, title: nextTitle, meeting_date: nextDate, updated_at: updatedAt },
			parsed.body
		);
	}
	reindexFile(nextPath);
	return getMeetingById(id)!;
}

export function archiveMeeting(id: string, archived: boolean): void {
	getDb()
		.prepare('UPDATE meetings SET archived_at = ?, updated_at = ? WHERE id = ?')
		.run(archived ? nowIso() : null, nowIso(), id);
	getDb()
		.prepare('UPDATE notes SET archived_at=? WHERE id=(SELECT note_id FROM meetings WHERE id=?)')
		.run(archived ? nowIso() : null, id);
}

export function saveMeetingContent(
	id: string,
	body: string,
	expectedRevision?: string
): MeetingDocument {
	const meeting = getMeetingById(id);
	if (!meeting) throw new Error('Meeting not found');
	saveNoteContent(meeting.note_id, body, expectedRevision);
	return getMeetingDocument(id);
}

export function createTask(input: {
	projectId: string;
	title: string;
	parentTaskId?: string | null;
	description?: string;
	priority?: TaskPriority;
	status?: TaskStatus;
	scheduledFor?: string | null;
	dueAt?: string | null;
	sourceMeetingId?: string | null;
	sourceNoteId?: string | null;
}): Task {
	const db = getDb();
	const existing = db
		.prepare(
			'SELECT COALESCE(MAX(position), -1) AS max_position FROM tasks WHERE project_id = ? AND parent_task_id IS ?'
		)
		.get(input.projectId, input.parentTaskId ?? null) as { max_position: number };
	validateTaskRelations(
		input.projectId,
		input.parentTaskId,
		input.sourceMeetingId,
		input.sourceNoteId
	);
	if (input.scheduledFor) dateOnly.parse(input.scheduledFor);
	if (input.dueAt) dateOnly.parse(input.dueAt);
	const status = input.status ?? 'todo';
	const task: Task = {
		id: createId('tsk'),
		project_id: input.projectId,
		parent_task_id: input.parentTaskId ?? null,
		source_meeting_id: input.sourceMeetingId ?? null,
		source_note_id: input.sourceNoteId ?? null,
		title: input.title,
		description_md: input.description ?? '',
		status,
		priority: input.priority ?? 'medium',
		scheduled_for: input.scheduledFor ?? null,
		due_at: input.dueAt ?? null,
		position: (existing.max_position ?? -1) + 1,
		remind_at: null,
		reminder_seen_at: null,
		focused: 0,
		created_at: nowIso(),
		updated_at: nowIso(),
		completed_at: status === 'done' ? nowIso() : null,
		archived_at: null
	};

	db.prepare(
		`INSERT INTO tasks (
			id, project_id, parent_task_id, source_meeting_id, source_note_id, title, description_md, status, priority,
			scheduled_for, due_at, position, created_at, updated_at, completed_at, archived_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
	).run(
		task.id,
		task.project_id,
		task.parent_task_id,
		task.source_meeting_id,
		task.source_note_id,
		task.title,
		task.description_md,
		task.status,
		task.priority,
		task.scheduled_for,
		task.due_at,
		task.position,
		task.created_at,
		task.updated_at,
		task.completed_at
	);
	replaceObjectLinks('task', task.id, task.description_md);
	upsertTaskSearch(task);
	return task;
}

function upsertTaskSearch(task: Task): void {
	const project = getProjectById(task.project_id);
	upsertSearchRow(
		'task',
		task.id,
		task.title,
		task.description_md,
		project?.title ?? '',
		task.updated_at,
		project?.slug ?? null
	);
}

export function updateTask(
	id: string,
	patch: Partial<Omit<Task, 'id' | 'created_at' | 'position'>>,
	expectedUpdatedAt?: string
): Task {
	const current = getDb().prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Task | undefined;
	if (!current) throw new Error('Task not found');
	if (expectedUpdatedAt && current.updated_at !== expectedUpdatedAt) throw new ConflictError();
	const status = patch.status ?? current.status;
	const updated: Task = {
		...current,
		...patch,
		status,
		completed_at: status === 'done' ? (current.completed_at ?? nowIso()) : null,
		updated_at: nowIso()
	};
	validateTaskRelations(
		updated.project_id,
		updated.parent_task_id,
		updated.source_meeting_id,
		updated.source_note_id,
		id
	);
	if (updated.scheduled_for) dateOnly.parse(updated.scheduled_for);
	if (updated.due_at) dateOnly.parse(updated.due_at);
	if (
		updated.project_id !== current.project_id &&
		getDb().prepare('SELECT id FROM tasks WHERE parent_task_id=?').get(id)
	)
		throw new Error('Move child tasks first');
	getDb()
		.prepare(
			`UPDATE tasks
			 SET project_id = ?, remind_at = ?, reminder_seen_at = ?, focused = ?, parent_task_id = ?, source_meeting_id = ?, source_note_id = ?, title = ?, description_md = ?, status = ?, priority = ?,
			     scheduled_for = ?, due_at = ?, updated_at = ?, completed_at = ?, archived_at = ?
			 WHERE id = ?`
		)
		.run(
			updated.project_id,
			updated.remind_at,
			updated.reminder_seen_at,
			updated.focused,
			updated.parent_task_id,
			updated.source_meeting_id,
			updated.source_note_id,
			updated.title,
			updated.description_md,
			updated.status,
			updated.priority,
			updated.scheduled_for,
			updated.due_at,
			updated.updated_at,
			updated.completed_at,
			updated.archived_at,
			id
		);
	replaceObjectLinks('task', id, updated.description_md);
	upsertTaskSearch(updated);
	syncTaskCheckbox(updated);
	return updated;
}

export function archiveTask(id: string, archived: boolean): void {
	getDb()
		.prepare('UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id = ?')
		.run(archived ? nowIso() : null, nowIso(), id);
}

function buildTaskTree(tasks: Task[]): TaskTreeItem[] {
	const byId = new Map<string, TaskTreeItem>();
	for (const task of tasks) {
		byId.set(task.id, { ...task, children: [] });
	}
	const roots: TaskTreeItem[] = [];
	for (const task of byId.values()) {
		if (task.parent_task_id && byId.has(task.parent_task_id)) {
			byId.get(task.parent_task_id)!.children.push(task);
		} else {
			roots.push(task);
		}
	}
	const sortTree = (items: TaskTreeItem[]) => {
		items.sort((a, b) => a.position - b.position || a.updated_at.localeCompare(b.updated_at));
		for (const item of items) sortTree(item.children);
	};
	sortTree(roots);
	return roots;
}

export function getProjectDashboard(slug: string): ProjectDashboard {
	const project = getProjectBySlug(slug);
	if (!project) throw new Error('Project not found');
	const db = getDb();
	const tasks = db
		.prepare(
			'SELECT * FROM tasks WHERE project_id = ? AND archived_at IS NULL ORDER BY position ASC, updated_at DESC'
		)
		.all(project.id) as Task[];
	const groupedStatuses: Record<TaskStatus, TaskTreeItem[]> = {
		todo: [],
		in_progress: [],
		blocked: [],
		done: [],
		cancelled: []
	};
	for (const task of buildTaskTree(tasks)) groupedStatuses[task.status].push(task);

	const meetings = db
		.prepare(
			`SELECT meetings.*, notes.excerpt,
			        (SELECT COUNT(*) FROM tasks WHERE tasks.source_meeting_id = meetings.id AND tasks.archived_at IS NULL) AS task_count
			 FROM meetings
			 JOIN notes ON notes.id = meetings.note_id
			 WHERE meetings.project_id = ? AND meetings.archived_at IS NULL
			 ORDER BY meetings.meeting_date DESC`
		)
		.all(project.id) as Array<Meeting & { excerpt: string; task_count: number }>;

	const notes = db
		.prepare(
			"SELECT * FROM notes WHERE project_id = ? AND kind IN ('note', 'doc', 'decision') AND archived_at IS NULL ORDER BY updated_at DESC"
		)
		.all(project.id) as Note[];

	const home = db
		.prepare("SELECT id FROM notes WHERE project_id = ? AND kind = 'project_home' LIMIT 1")
		.get(project.id) as { id: string } | undefined;

	return {
		project,
		homeNote: home ? getNoteDocument(home.id) : null,
		taskGroups: groupedStatuses,
		meetings,
		notesByKind: {
			note: notes.filter((note) => note.kind === 'note'),
			doc: notes.filter((note) => note.kind === 'doc'),
			decision: notes.filter((note) => note.kind === 'decision')
		},
		backlinks: getBacklinks('project', project.id),
		activity: [
			...meetings.map((meeting) => ({
				type: 'meeting' as const,
				id: meeting.id,
				title: meeting.title,
				updatedAt: meeting.updated_at,
				href: `/projects/${project.slug}/meetings/${meeting.id}`
			})),
			...notes.slice(0, 4).map((note) => ({
				type: 'note' as const,
				id: note.id,
				title: note.title,
				updatedAt: note.updated_at,
				href: `/projects/${project.slug}/notes/${note.id}`
			})),
			...tasks
				.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
				.slice(0, 10)
				.map((task) => ({
					type: 'task' as const,
					id: task.id,
					title: task.title,
					updatedAt: task.updated_at,
					href: `/projects/${project.slug}#task-${task.id}`
				}))
		]
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
			.slice(0, 10)
	};
}

export function getBacklinks(type: SearchObjectType, id: string): BacklinkItem[] {
	const db = getDb();
	const links = db
		.prepare('SELECT * FROM object_links WHERE to_type = ? AND to_id = ? ORDER BY created_at DESC')
		.all(type, id) as Array<{ from_type: 'note' | 'task'; from_id: string }>;
	const backlinks: BacklinkItem[] = [];
	for (const link of links) {
		if (link.from_type === 'task') {
			const row = db
				.prepare(
					`SELECT tasks.id, tasks.title, tasks.description_md, projects.title AS project_title, projects.slug
					 FROM tasks
					 JOIN projects ON projects.id = tasks.project_id
					 WHERE tasks.id = ?`
				)
				.get(link.from_id) as
				| { id: string; title: string; description_md: string; project_title: string; slug: string }
				| undefined;
			if (row) {
				backlinks.push({
					fromType: 'task',
					fromId: row.id,
					title: row.title,
					projectTitle: row.project_title,
					projectSlug: row.slug,
					snippet: excerptForBody(row.description_md),
					href: `/projects/${row.slug}#task-${row.id}`
				});
			}
			continue;
		}

		const row = db
			.prepare(
				`SELECT notes.id, notes.title, notes.excerpt, notes.kind, projects.title AS project_title, projects.slug
				 FROM notes
				 LEFT JOIN projects ON projects.id = notes.project_id
				 WHERE notes.id = ?`
			)
			.get(link.from_id) as
			| {
					id: string;
					title: string;
					excerpt: string;
					kind: NoteKind;
					project_title: string | null;
					slug: string | null;
			  }
			| undefined;
		if (!row) continue;
		backlinks.push({
			fromType: 'note',
			fromId: row.id,
			title: row.title,
			projectTitle: row.project_title,
			projectSlug: row.slug,
			snippet: row.excerpt,
			href: resolveObjectHref('note', row.id)
		});
	}
	return backlinks;
}

export function getNoteDocument(noteId: string): NoteDocument {
	const note = getNoteById(noteId);
	if (!note) throw new Error('Note not found');
	const project = note.project_id ? getProjectById(note.project_id) : null;
	const missing = !fileExists(note.file_path);
	const body = missing ? '' : readManagedMarkdown(note.file_path).body;
	return {
		note,
		project,
		body,
		html: renderMarkdown(body),
		backlinks: getBacklinks('note', note.id),
		relatedTasks: getDb()
			.prepare(
				'SELECT * FROM tasks WHERE source_note_id=? AND archived_at IS NULL ORDER BY updated_at DESC'
			)
			.all(note.id) as Task[],
		missing,
		revision: revision(body)
	};
}

export function getMeetingDocument(meetingId: string): MeetingDocument {
	const meeting = getMeetingById(meetingId);
	if (!meeting) throw new Error('Meeting not found');
	const note = getNoteById(meeting.note_id);
	const project = getProjectById(meeting.project_id);
	if (!note || !project) throw new Error('Meeting references invalid records');
	const missing = !fileExists(note.file_path);
	const body = missing ? '' : readManagedMarkdown(note.file_path).body;
	return {
		meeting,
		note,
		project,
		body,
		html: renderMarkdown(body),
		backlinks: getBacklinks('meeting', meeting.id),
		relatedTasks: getDb()
			.prepare(
				'SELECT * FROM tasks WHERE source_meeting_id = ? AND archived_at IS NULL ORDER BY updated_at DESC'
			)
			.all(meeting.id) as Task[],
		missing,
		revision: revision(body)
	};
}

export function getInboxDocument(): NoteDocument {
	const row = getDb().prepare("SELECT id FROM notes WHERE kind = 'inbox' LIMIT 1").get() as {
		id: string;
	};
	return getNoteDocument(row.id);
}

export function listNotesIndex(archived = false): NotesIndexItem[] {
	const rows = getDb()
		.prepare(
			`SELECT notes.*, daily_notes.note_date AS daily_note_date,
			        projects.id AS project__id, projects.slug AS project__slug, projects.title AS project__title,
			        projects.kind AS project__kind, projects.status AS project__status, projects.summary AS project__summary,
			        projects.sort_position AS project__sort_position, projects.created_at AS project__created_at,
			        projects.updated_at AS project__updated_at, projects.archived_at AS project__archived_at
			 FROM notes
			 LEFT JOIN daily_notes ON daily_notes.note_id = notes.id
			 LEFT JOIN projects ON projects.id = notes.project_id
			 WHERE notes.archived_at IS ${archived ? 'NOT NULL' : 'NULL'} AND (projects.archived_at IS NULL OR ${archived ? '1' : '0'})
			 ORDER BY notes.updated_at DESC, notes.created_at DESC`
		)
		.all();

	return rows.map((row) => {
		const typed = row as Row;
		return {
			note: row as Note,
			project: typed.project__id
				? {
						id: String(typed.project__id),
						slug: String(typed.project__slug),
						title: String(typed.project__title),
						kind: typed.project__kind as ProjectKind,
						status: typed.project__status as ProjectStatus,
						summary: String(typed.project__summary),
						sort_position: Number(typed.project__sort_position),
						created_at: String(typed.project__created_at),
						updated_at: String(typed.project__updated_at),
						archived_at: (typed.project__archived_at as string | null) ?? null
					}
				: null,
			dailyNoteDate: (typed.daily_note_date as string | null) ?? null,
			href: resolveObjectHref('note', String(typed.id))
		};
	});
}

export function getTodayTasks(): TodayTask[] {
	const today = todayDate();
	const db = getDb();
	const rows = db
		.prepare(
			`SELECT tasks.*, projects.title AS project_title, projects.slug AS project_slug
			 FROM tasks
			 JOIN projects ON projects.id = tasks.project_id
			 WHERE tasks.archived_at IS NULL
			   AND tasks.status NOT IN ('done', 'cancelled')
			   AND projects.archived_at IS NULL AND projects.status NOT IN ('archived','completed')
			   AND (tasks.focused = 1 OR tasks.scheduled_for <= ? OR tasks.due_at <= ? OR tasks.status = 'in_progress')
			 ORDER BY
			 	CASE tasks.status
			 		WHEN 'in_progress' THEN 0
			 		WHEN 'blocked' THEN 1
			 		WHEN 'todo' THEN 2
			 		ELSE 3
			 	END,
			 	CASE tasks.priority
			 		WHEN 'urgent' THEN 0
			 		WHEN 'high' THEN 1
			 		WHEN 'medium' THEN 2
			 		WHEN 'low' THEN 3
			 		ELSE 4
			 	END`
		)
		.all(today, today) as Array<Task & { project_title: string; project_slug: string }>;
	return rows.map((row) => ({
		...row,
		projectTitle: row.project_title,
		projectSlug: row.project_slug
	}));
}

export function getYesterdayDailyNote(): { date: string; noteId: string } | null {
	const current = todayDate();
	const prev = getDb()
		.prepare(
			'SELECT note_date, note_id FROM daily_notes WHERE note_date < ? ORDER BY note_date DESC LIMIT 1'
		)
		.get(current) as { note_date: string; note_id: string } | undefined;

	if (!prev) return null;
	return { date: prev.note_date, noteId: prev.note_id };
}

export function getOrCreateTodayDashboard(): TodayDashboard {
	const noteDate = todayDate();
	const dailyMeta = getOrCreateDailyNoteMeta(noteDate);
	const daily = getNoteDocument(dailyMeta.note_id);
	const yesterdayNote = getYesterdayDailyNote();
	const previous = yesterdayNote ? getNoteDocument(yesterdayNote.noteId) : null;

	return {
		daily,
		dailyMeta,
		todayTasks: getTodayTasks(),
		yesterdayNote,
		previousDaily:
			previous && yesterdayNote ? { date: yesterdayNote.date, html: previous.html } : null,
		carryForward:
			previous && yesterdayNote
				? { fromDate: yesterdayNote.date, items: pendingCarryItems(previous.body, daily.body) }
				: null
	};
}

export function carryForwardToday(): { document: NoteDocument; added: number } {
	const dashboard = getOrCreateTodayDashboard();
	const items = dashboard.carryForward?.items ?? [];
	if (!items.length) return { document: dashboard.daily, added: 0 };
	return {
		document: saveNoteContent(
			dashboard.daily.note.id,
			appendCarryItems(dashboard.daily.body, items),
			dashboard.daily.revision
		),
		added: items.length
	};
}

export function appendToToday(body: string): NoteDocument {
	const addition = body.trim();
	if (!addition || addition.length > 100_000)
		throw new Error('Entry must be between 1 and 100,000 characters');
	const daily = getOrCreateTodayDashboard().daily;
	const current = daily.body.trimEnd();
	return saveNoteContent(
		daily.note.id,
		current ? `${current}\n\n${addition}\n` : `${addition}\n`,
		daily.revision
	);
}

function getDailyNoteMetaByDate(noteDate: string): DailyNoteMeta | null {
	return (
		(getDb().prepare('SELECT * FROM daily_notes WHERE note_date = ?').get(noteDate) as
			DailyNoteMeta | undefined) ?? null
	);
}

function getOrCreateDailyNoteMeta(noteDate: string): DailyNoteMeta {
	const existing = getDailyNoteMetaByDate(noteDate);
	if (existing) return existing;

	const db = getDb();
	const noteId = createId('nte');
	const dailyId = createId('dly');
	const createdAt = nowIso();
	const filePath = getDailyNotePath(noteDate);
	if (fileExists(filePath)) {
		discoverFile(filePath);
		const recovered = getDailyNoteMetaByDate(noteDate);
		if (recovered) return recovered;
		throw new Error('Existing daily note could not be indexed. The file has been preserved.');
	}
	db.prepare(
		'INSERT INTO notes (id, project_id, kind, title, file_path, excerpt, created_at, updated_at, archived_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, NULL)'
	).run(noteId, 'daily', noteDate, filePath, '', createdAt, createdAt);
	db.prepare(
		'INSERT INTO daily_notes (id, note_id, note_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
	).run(dailyId, noteId, noteDate, createdAt, createdAt);
	writeManagedMarkdown(
		filePath,
		{
			id: noteId,
			kind: 'daily',
			title: noteDate,
			note_date: noteDate,
			created_at: createdAt,
			updated_at: createdAt
		},
		defaultTemplate('daily', noteDate)
	);
	reindexFile(filePath);
	return {
		id: dailyId,
		note_id: noteId,
		note_date: noteDate,
		created_at: createdAt,
		updated_at: createdAt
	};
}

export function getDailyNoteDocumentByDate(noteDate: string): {
	daily: NoteDocument;
	dailyMeta: DailyNoteMeta;
} {
	const dailyMeta = getDailyNoteMetaByDate(noteDate);
	if (!dailyMeta) throw new Error('Daily note not found');
	return {
		daily: getNoteDocument(dailyMeta.note_id),
		dailyMeta
	};
}

export function searchWorkspace(
	query: string,
	filters?: { type?: SearchObjectType | 'all'; projectId?: string; archived?: boolean }
): SearchResult[] {
	const terms = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
	if (!terms.length) return [];
	const clauses = ['search_fts MATCH ?'];
	const params: string[] = [terms.map((term) => `"${term}"*`).join(' ')];
	if (filters?.type && filters.type !== 'all') {
		clauses.push('object_type=?');
		params.push(filters.type);
	}
	if (filters?.projectId) {
		clauses.push('project_slug=(SELECT slug FROM projects WHERE id=?)');
		params.push(filters.projectId);
	}
	if (!filters?.archived)
		clauses.push(`
		(object_type!='project' OR object_id IN (SELECT id FROM projects WHERE archived_at IS NULL)) AND
		(object_type!='task' OR object_id IN (SELECT id FROM tasks WHERE archived_at IS NULL)) AND
		(object_type!='note' OR object_id IN (SELECT id FROM notes WHERE archived_at IS NULL)) AND
		(object_type!='meeting' OR object_id IN (SELECT id FROM meetings WHERE archived_at IS NULL)) AND
		(project_slug IS NULL OR project_slug IN (SELECT slug FROM projects WHERE archived_at IS NULL))`);
	const rows = getDb()
		.prepare(
			`SELECT object_type,object_id,title,snippet(search_fts,3,'','','…',32) AS body,project_title,updated_at,project_slug FROM search_fts WHERE ${clauses.join(' AND ')} ORDER BY rank,updated_at DESC LIMIT 60`
		)
		.all(...params) as Omit<SearchResult, 'href'>[];
	return rows.map((row) => ({ ...row, href: resolveObjectHref(row.object_type, row.object_id) }));
}

function upsertRecentItem(objectType: SearchObjectType, objectId: string): void {
	getDb()
		.prepare(
			'INSERT INTO recent_items (object_type, object_id, last_opened_at) VALUES (?, ?, ?) ON CONFLICT(object_type, object_id) DO UPDATE SET last_opened_at = excluded.last_opened_at'
		)
		.run(objectType, objectId, nowIso());
}

export function touchRecentItem(objectType: SearchObjectType, objectId: string): void {
	upsertRecentItem(objectType, objectId);
}

export function getShellData(): AppShellData {
	const db = getDb();
	const snapshot = getWorkspaceSnapshot();
	const recent = db
		.prepare(
			`SELECT recent_items.*, search_fts.title, search_fts.project_slug
			 FROM recent_items
			 LEFT JOIN search_fts ON search_fts.object_type = recent_items.object_type AND search_fts.object_id = recent_items.object_id
			 ORDER BY last_opened_at DESC`
		)
		.all()
		.map((row) => {
			const typed = row as Row;
			return {
				object_type: typed.object_type as SearchObjectType,
				object_id: String(typed.object_id),
				title: String(typed.title ?? `${typed.object_type} ${typed.object_id}`),
				href: resolveObjectHref(typed.object_type as SearchObjectType, String(typed.object_id)),
				last_opened_at: String(typed.last_opened_at)
			};
		});

	return {
		workspaceDir: getWorkspaceDir(),
		activeProjects: listActiveProjects(100),
		allProjects: listActiveProjects(200),
		snapshot,
		captureCount: (
			db.prepare('SELECT COUNT(*) AS n FROM captures WHERE processed_at IS NULL').get() as {
				n: number;
			}
		).n,
		reminders: getReminders(),
		recentItems: recent,
		commandPaletteItems: [
			{ id: 'go-today', group: 'Navigate', label: 'Go to Today', href: '/today', action: null },
			{
				id: 'go-projects',
				group: 'Navigate',
				label: 'Go to Projects',
				href: '/projects',
				action: null
			},
			{ id: 'go-notes', group: 'Navigate', label: 'Go to Notes', href: '/notes', action: null },
			{ id: 'go-search', group: 'Navigate', label: 'Go to Search', href: '/search', action: null },
			{ id: 'go-inbox', group: 'Navigate', label: 'Go to Inbox', href: '/inbox', action: null },
			{
				id: 'create-project',
				group: 'Create',
				label: 'Create Project',
				href: null,
				action: 'openCreateProject'
			},
			{
				id: 'create-task',
				group: 'Create',
				label: 'Create Task',
				href: null,
				action: 'openCreateTask'
			},
			{
				id: 'create-meeting',
				group: 'Create',
				label: 'Create Meeting',
				href: null,
				action: 'openCreateMeeting'
			},
			{
				id: 'create-note',
				group: 'Create',
				label: 'Create Note',
				href: null,
				action: 'openCreateNote'
			},
			...recent.map((item) => ({
				id: `recent-${item.object_type}-${item.object_id}`,
				group: 'Recent',
				label: item.title,
				href: item.href,
				action: null
			}))
		]
	};
}

export function reindexFile(filePath: string): void {
	const db = getDb();
	const note = db.prepare('SELECT * FROM notes WHERE file_path = ?').get(filePath) as
		Note | undefined;
	if (!note || !fileExists(filePath)) return;
	const parsed = readManagedMarkdown(filePath);
	const body = parsed.body;
	rememberVersion(note.id, body);
	let fence = '';
	for (const line of body.split('\n')) {
		const marker = line.match(/^\s*(`{3,}|~{3,})/);
		if (marker) {
			if (!fence) fence = marker[1];
			else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = '';
			continue;
		}
		if (fence) continue;
		const match = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s+<!-- bp:(tsk_[a-f0-9]{24}) -->$/);
		if (!match) continue;
		const task = db
			.prepare('SELECT * FROM tasks WHERE id=? AND source_note_id=?')
			.get(match[3], note.id) as Task | undefined;
		if (!task) continue;
		const status = match[1].trim() ? 'done' : task.status === 'done' ? 'todo' : task.status;
		if (task.title !== match[2] || task.status !== status) {
			db.prepare('UPDATE tasks SET title=?,status=?,completed_at=?,updated_at=? WHERE id=?').run(
				match[2],
				status,
				status === 'done' ? (task.completed_at ?? nowIso()) : null,
				nowIso(),
				task.id
			);
			upsertTaskSearch({ ...task, title: match[2], status });
		}
	}
	const excerpt = excerptForBody(body);
	db.prepare('UPDATE notes SET title = ?, excerpt = ?, updated_at = ? WHERE id = ?').run(
		parsed.data.title || note.title,
		excerpt,
		fs.statSync(filePath).mtime.toISOString(),
		note.id
	);
	replaceObjectLinks('note', note.id, body);

	if (note.kind === 'meeting') {
		const meeting = db.prepare('SELECT * FROM meetings WHERE note_id = ?').get(note.id) as
			Meeting | undefined;
		if (meeting) {
			db.prepare(
				'UPDATE meetings SET title = ?, meeting_date = ?, updated_at = ? WHERE id = ?'
			).run(
				parsed.data.title || meeting.title,
				parsed.data.meeting_date || meeting.meeting_date,
				parsed.data.updated_at || nowIso(),
				meeting.id
			);
			const project = getProjectById(meeting.project_id);
			upsertSearchRow(
				'meeting',
				meeting.id,
				parsed.data.title || meeting.title,
				body,
				project?.title ?? '',
				parsed.data.updated_at || meeting.updated_at,
				project?.slug ?? null
			);
		}
	} else if (note.kind !== 'daily' && note.kind !== 'inbox') {
		const project = note.project_id ? getProjectById(note.project_id) : null;
		upsertSearchRow(
			'note',
			note.id,
			parsed.data.title || note.title,
			body,
			project?.title ?? '',
			parsed.data.updated_at || note.updated_at,
			project?.slug ?? null
		);
	}

	if (note.kind === 'daily') {
		upsertSearchRow(
			'note',
			note.id,
			parsed.data.title || note.title,
			body,
			'',
			parsed.data.updated_at || note.updated_at,
			null
		);
	}
	if (note.kind === 'inbox') {
		upsertSearchRow(
			'note',
			note.id,
			parsed.data.title || note.title,
			body,
			'',
			parsed.data.updated_at || note.updated_at,
			null
		);
	}
}

export function reindexWorkspace(): void {
	discoverWorkspace();
	const db = getDb();
	db.prepare('DELETE FROM object_links').run();
	db.prepare('DELETE FROM search_fts').run();
	for (const project of db.prepare('SELECT * FROM projects').all() as Project[]) {
		upsertSearchRow(
			'project',
			project.id,
			project.title,
			project.summary,
			project.title,
			project.updated_at,
			project.slug
		);
	}
	for (const task of db.prepare('SELECT * FROM tasks').all() as Task[]) {
		replaceObjectLinks('task', task.id, task.description_md);
		upsertTaskSearch(task);
	}
	for (const note of db.prepare('SELECT * FROM notes').all() as Note[]) {
		if (fileExists(note.file_path)) {
			try {
				reindexFile(note.file_path);
			} catch {
				indexHealth.errors.push(
					`Unable to index ${path.relative(getWorkspaceDir(), note.file_path)}`
				);
			}
		}
	}
}

export function extractTasksFromMeetingMarkdown(meetingId: string): Task[] {
	const meeting = getMeetingDocument(meetingId);
	return extractTasksFromNote(meeting.note.id, meeting.project.id, meetingId);
}

export function extractTasksFromNote(
	noteId: string,
	projectId: string,
	meetingId?: string
): Task[] {
	const document = getNoteDocument(noteId);
	const dailyDate =
		document.note.kind === 'daily'
			? (
					getDb().prepare('SELECT note_date FROM daily_notes WHERE note_id=?').get(noteId) as
						{ note_date: string } | undefined
				)?.note_date
			: null;
	const created: Task[] = [];
	let fenced = false;
	const body = document.body
		.split('\n')
		.map((line) => {
			if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
			if (fenced) return line;
			const match = line.match(
				/^(\s*[-*]\s+\[)([ xX])(\]\s+)(.+?)(?:\s*<!-- bp:(tsk_[a-f0-9]{24}) -->)?$/
			);
			if (!match) return line;
			const title = match[4].trim();
			if (!title) return line;
			const linked = match[5]
				? (getDb()
						.prepare('SELECT * FROM tasks WHERE id=? AND source_note_id=?')
						.get(match[5], noteId) as Task | undefined)
				: undefined;
			if (linked) {
				// The marker carries identity; a checkbox edit updates the same task.
				getDb()
					.prepare('UPDATE tasks SET title=?,status=?,completed_at=?,updated_at=? WHERE id=?')
					.run(
						title,
						match[2].trim() ? 'done' : linked.status === 'done' ? 'todo' : linked.status,
						match[2].trim() ? (linked.completed_at ?? nowIso()) : null,
						nowIso(),
						linked.id
					);
				upsertTaskSearch({ ...linked, title, status: match[2].trim() ? 'done' : 'todo' });
				return line;
			}
			const legacy = getDb()
				.prepare(
					'SELECT * FROM tasks WHERE source_meeting_id IS ? AND source_note_id IS NULL AND title=?'
				)
				.get(meetingId ?? null, title) as Task | undefined;
			const task =
				legacy && meetingId
					? updateTask(legacy.id, { source_note_id: noteId })
					: createTask({
							projectId,
							title,
							status: match[2].trim() ? 'done' : 'todo',
							scheduledFor: dailyDate === todayDate() ? dailyDate : undefined,
							sourceNoteId: noteId,
							sourceMeetingId: meetingId
						});
			created.push(task);
			return `${match[1]}${match[2]}${match[3]}${title} <!-- bp:${task.id} -->`;
		})
		.join('\n');
	if (body !== document.body) saveNoteContent(noteId, body, document.revision);
	return created;
}

function syncTaskCheckbox(task: Task): void {
	if (!task.source_note_id) return;
	const note = getNoteById(task.source_note_id);
	if (!note || !fileExists(note.file_path)) return;
	const parsed = readManagedMarkdown(note.file_path);
	const body = parsed.body
		.split('\n')
		.map((line) =>
			line.includes(`<!-- bp:${task.id} -->`)
				? line.replace(
						/^(\s*[-*]\s+\[)[ xX](\]\s+).*$/,
						`$1${task.status === 'done' ? 'x' : ' '}$2${task.title} <!-- bp:${task.id} -->`
					)
				: line
		)
		.join('\n');
	if (body !== parsed.body) saveNoteContent(note.id, body, revision(parsed.body));
}

function validateTaskRelations(
	projectId: string,
	parentId?: string | null,
	meetingId?: string | null,
	noteId?: string | null,
	taskId?: string
): void {
	if (!getProjectById(projectId)) throw new Error('Project not found');
	const seen = new Set<string>(taskId ? [taskId] : []);
	let cursor = parentId;
	while (cursor) {
		if (seen.has(cursor)) throw new Error('A task cannot contain itself');
		seen.add(cursor);
		const parent = getDb()
			.prepare('SELECT project_id,parent_task_id FROM tasks WHERE id=?')
			.get(cursor) as Task | undefined;
		if (!parent || parent.project_id !== projectId)
			throw new Error('Parent task must belong to the same project');
		cursor = parent.parent_task_id;
	}
	if (meetingId && getMeetingById(meetingId)?.project_id !== projectId)
		throw new Error('Meeting must belong to the same project');
	if (noteId) {
		const note = getNoteById(noteId);
		if (!note || (note.project_id && note.project_id !== projectId))
			throw new Error('Source note must belong to this project or workspace');
	}
}

function rememberVersion(noteId: string, body: string): void {
	const db = getDb(),
		hash = revision(body);
	const latest = db
		.prepare('SELECT revision FROM note_versions WHERE note_id=? ORDER BY id DESC LIMIT 1')
		.get(noteId) as { revision: string } | undefined;
	if (latest?.revision === hash) return;
	db.prepare('INSERT INTO note_versions (note_id,body,revision,created_at) VALUES (?,?,?,?)').run(
		noteId,
		body,
		hash,
		nowIso()
	);
	db.prepare(
		'DELETE FROM note_versions WHERE note_id=? AND id NOT IN (SELECT id FROM note_versions WHERE note_id=? ORDER BY id DESC LIMIT 50)'
	).run(noteId, noteId);
}
export function getReminders(): TodayTask[] {
	return getDb()
		.prepare(
			`SELECT tasks.*,projects.title AS projectTitle,projects.slug AS projectSlug FROM tasks JOIN projects ON projects.id=tasks.project_id WHERE tasks.archived_at IS NULL AND projects.archived_at IS NULL AND projects.status!='completed' AND tasks.status NOT IN ('done','cancelled') AND remind_at<=? AND reminder_seen_at IS NULL ORDER BY remind_at`
		)
		.all(nowIso()) as TodayTask[];
}
export function listTasks(archived = false): TodayTask[] {
	return getDb()
		.prepare(
			`SELECT tasks.*,projects.title AS projectTitle,projects.slug AS projectSlug FROM tasks JOIN projects ON projects.id=tasks.project_id WHERE tasks.archived_at IS ${archived ? 'NOT NULL' : 'NULL'} AND projects.archived_at IS NULL ORDER BY tasks.focused DESC,CASE tasks.status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END,tasks.due_at IS NULL,tasks.due_at,tasks.position`
		)
		.all() as TodayTask[];
}
