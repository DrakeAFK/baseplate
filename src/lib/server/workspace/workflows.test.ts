import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { todayDate } from '#lib/utils/dates.js';
let workspace: typeof import('../services/workspace');
let backup: typeof import('./backup');
let connection: typeof import('../db/connection');
let capture: typeof import('../services/capture');
let root: string;
beforeAll(async () => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'baseplate-test-'));
	process.env.WORKSPACE_DIR = root;
	fs.mkdirSync(path.join(root, 'inbox'), { recursive: true });
	fs.writeFileSync(path.join(root, 'inbox', 'inbox.md'), '# Existing inbox\n\nKeep this thought.');
	fs.mkdirSync(path.join(root, 'daily', todayDate().slice(0, 4)), { recursive: true });
	fs.writeFileSync(
		path.join(root, 'daily', todayDate().slice(0, 4), `${todayDate()}.md`),
		'# Existing daily\n\nKeep this day.'
	);
	workspace = await import('../services/workspace');
	backup = await import('./backup');
	connection = await import('../db/connection');
	capture = await import('../services/capture');
	workspace.bootstrapWorkspace();
});
afterAll(async () => {
	await workspace?.stopWatcher();
	connection?.closeDb();
	fs.rmSync(root, { recursive: true, force: true });
});
describe('critical workspace workflows', () => {
	it('preserves existing files on startup and indexes external additions and edits', async () => {
		expect(workspace.getInboxDocument().body).toContain('Keep this thought');
		expect(workspace.getOrCreateTodayDashboard().daily.body).toContain('Keep this day');
		const dir = path.join(root, 'projects', 'quick-work', 'notes');
		await new Promise((resolve) => setTimeout(resolve, 150));
		fs.writeFileSync(path.join(dir, 'outside.md'), '# Outside note\n\nExternalSentinel');
		await vi.waitFor(() => expect(workspace.searchWorkspace('ExternalSentinel')).toHaveLength(1), {
			timeout: 3500
		});
		const raw = fs.readFileSync(path.join(dir, 'outside.md'), 'utf8');
		fs.writeFileSync(
			path.join(dir, 'outside.md'),
			raw.replace('ExternalSentinel', 'ChangedSentinel')
		);
		await vi.waitFor(() => expect(workspace.searchWorkspace('ChangedSentinel')).toHaveLength(1), {
			timeout: 3500
		});
	});
	it('keeps identity through renames, rejects stale saves, and links checklist actions without duplicates', () => {
		const project = workspace.createProject({ title: 'Recovery project', kind: 'standard' });
		const first = workspace.createNote({
			projectId: project.id,
			title: 'Same title',
			kind: 'note'
		});
		const second = workspace.createNote({
			projectId: project.id,
			title: 'Same title',
			kind: 'note'
		});
		workspace.saveNoteContent(
			first.id,
			'- [ ] Follow up',
			workspace.getNoteDocument(first.id).revision
		);
		workspace.saveNoteContent(
			second.id,
			'Separate content',
			workspace.getNoteDocument(second.id).revision
		);
		workspace.updateProject(project.id, { title: 'Renamed project' });
		expect(workspace.getNoteDocument(second.id).body).toContain('Separate content');
		expect(workspace.getNoteDocument(first.id).project?.slug).toBe(project.slug);
		const stale = workspace.getNoteDocument(first.id);
		workspace.saveNoteContent(first.id, '- [ ] Follow up\n\nNew context', stale.revision);
		expect(() => workspace.saveNoteContent(first.id, 'Stale overwrite', stale.revision)).toThrow(
			'changed elsewhere'
		);
		const [task] = workspace.extractTasksFromNote(first.id, project.id);
		expect(workspace.extractTasksFromNote(first.id, project.id)).toHaveLength(0);
		workspace.updateTask(task.id, { status: 'done' });
		expect(workspace.getNoteDocument(first.id).body).toContain('- [x] Follow up');
		expect(() => workspace.updateTask(task.id, { parent_task_id: task.id })).toThrow('itself');
		const overdue = workspace.createTask({
			projectId: project.id,
			title: 'Old commitment',
			dueAt: '2020-01-01'
		});
		expect(workspace.getTodayTasks().some((task) => task.id === overdue.id)).toBe(true);
	});
	it('carries loose daily checkboxes forward once without rewriting the prior day', () => {
		const prior = new Date();
		prior.setDate(prior.getDate() - 1);
		const date = todayDate(prior);
		const file = path.join(root, 'daily', date.slice(0, 4), `${date}.md`);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(
			file,
			`---\nkind: daily\ntitle: ${date}\nnote_date: ${date}\n---\n\n- [ ] Call from yesterday\n- [x] Finished yesterday\n`
		);
		workspace.reindexWorkspace();
		const before = workspace.getOrCreateTodayDashboard();
		expect(before.carryForward?.items).toEqual(['Call from yesterday']);
		const result = workspace.carryForwardToday();
		expect(result.added).toBe(1);
		expect(result.document.body).toContain('- [ ] Call from yesterday');
		expect(workspace.carryForwardToday().added).toBe(0);
		expect(fs.readFileSync(file, 'utf8')).toContain('- [x] Finished yesterday');
		const quickWork = workspace
			.getShellData()
			.allProjects.find((project) => project.slug === 'quick-work')!;
		const [linked] = workspace.extractTasksFromNote(result.document.note.id, quickWork.id);
		expect(linked.scheduled_for).toBe(todayDate());
		expect(workspace.getTodayTasks().some((task) => task.id === linked.id)).toBe(true);
	});
	it('adds a capture to Today once and leaves its text out of Inbox', () => {
		const item = capture.createCapture('Build tiny debug display\n\nKeep the serial trace.');
		const prior = workspace.getOrCreateTodayDashboard().daily.body;
		expect(capture.processCapture(item.id, 'daily')).toBe('/today');
		const today = workspace.getOrCreateTodayDashboard().daily.body;
		expect(today).toContain('Build tiny debug display\n\nKeep the serial trace.');
		expect(today).not.toBe(prior);
		capture.processCapture(item.id, 'daily');
		expect(workspace.getOrCreateTodayDashboard().daily.body).toBe(today);
		expect(capture.listCaptures()).not.toContainEqual(expect.objectContaining({ id: item.id }));
	});
	it('restores full state including captures, task metadata, documents, and recovery copy', async () => {
		const item = capture.createCapture('Keep this captured idea');
		const before = workspace.listTasks().length;
		const bytes = backup.createBackup();
		expect(backup.previewBackup(bytes).tasks).toBe(before);
		capture.processCapture(item.id, 'task');
		expect(workspace.listTasks()).toHaveLength(before + 1);
		await backup.restoreBackup(bytes);
		expect(workspace.listTasks()).toHaveLength(before);
		expect(capture.listCaptures().some((c) => c.id === item.id)).toBe(true);
		expect(workspace.getInboxDocument().body).toContain('Keep this thought');
		expect(fs.readdirSync(path.join(root, '.recovery'))).toHaveLength(1);
		const recovery = await import('./recovery');
		const previous = path.join(root, '.recovery', 'interrupted');
		const stage = path.join(root, '.restore-stage-interrupted');
		fs.mkdirSync(previous);
		fs.mkdirSync(stage);
		recovery.beginRestore(previous, stage, ['inbox'], ['inbox']);
		fs.renameSync(path.join(root, 'inbox'), path.join(previous, 'inbox'));
		fs.mkdirSync(path.join(root, 'inbox'));
		fs.writeFileSync(path.join(root, 'inbox', 'inbox.md'), 'Partial replacement');
		recovery.recoverInterruptedRestore();
		expect(workspace.getInboxDocument().body).toContain('Keep this thought');
		expect(fs.existsSync(path.join(root, '.restore-journal.json'))).toBe(false);
	});
});
