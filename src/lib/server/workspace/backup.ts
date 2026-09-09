import fs from 'node:fs';
import { beginRestore, finishRestore } from './recovery';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { getDb, closeDb } from '../db/connection';
import { migrate } from '../db/migrate';
import { getWorkspaceDir } from './paths';
import { atomicWrite, walkFiles } from './files';
import { stopWatcher, startWatcher, reindexWorkspace } from '../services/workspace';

const tables = [
	'projects',
	'notes',
	'meetings',
	'daily_notes',
	'tasks',
	'captures',
	'note_versions',
	'app_settings',
	'recent_items'
] as const;
const scalar = z.union([z.string(), z.number(), z.null()]);
const schema = z.object({
	format: z.literal('baseplate'),
	version: z.literal(1),
	createdAt: z.string(),
	tables: z.record(z.string(), z.array(z.record(z.string(), scalar))),
	files: z.array(z.object({ path: z.string(), content: z.string() }))
});
type Bundle = z.infer<typeof schema>;
export let maintenance = false;
export function createBackup(): Buffer {
	const db = getDb(),
		root = getWorkspaceDir();
	const rows = Object.fromEntries(
		tables.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()])
	);
	for (const row of rows.notes as Array<{ file_path: string }>)
		row.file_path = path.relative(root, row.file_path);
	const files = walkFiles(root).map((file) => ({
		path: path.relative(root, file),
		content: fs.readFileSync(file).toString('base64')
	}));
	return gzipSync(
		JSON.stringify({
			format: 'baseplate',
			version: 1,
			createdAt: new Date().toISOString(),
			tables: rows,
			files
		})
	);
}
function readBundle(buffer: Buffer): Bundle {
	const bundle = schema.parse(
		JSON.parse(gunzipSync(buffer, { maxOutputLength: 250 * 1024 * 1024 }).toString('utf8'))
	);
	if (
		Object.keys(bundle.tables).some((table) => !tables.includes(table as (typeof tables)[number]))
	)
		throw new Error('Backup contains unsupported tables');
	const safePath = (value: string) =>
		value.length > 0 &&
		!path.isAbsolute(value) &&
		!value.split(/[\\/]/).some((part) => part === '..' || part.startsWith('.'));
	const names = new Set<string>();
	for (const file of bundle.files) {
		if (!safePath(file.path) || names.has(file.path))
			throw new Error('Backup contains an invalid or duplicate file path');
		names.add(file.path);
	}
	for (const note of bundle.tables.notes ?? [])
		if (typeof note.file_path !== 'string' || !safePath(note.file_path))
			throw new Error('Backup contains an invalid note path');
	return bundle;
}
function stageBundle(bundle: Bundle): string {
	const root = getWorkspaceDir(),
		stage = path.join(root, `.restore-stage-${randomUUID()}`);
	fs.mkdirSync(path.join(stage, '.app'), { recursive: true });
	const db = new Database(path.join(stage, '.app', 'app.db'));
	try {
		migrate(db);
		db.pragma('foreign_keys = ON');
		db.transaction(() => {
			db.pragma('defer_foreign_keys = ON');
			for (const table of tables) {
				const allowed = (
					db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
				).map((c) => c.name);
				for (const original of bundle.tables[table] ?? []) {
					const row = { ...original };
					if (table === 'notes') row.file_path = path.join(root, String(row.file_path));
					const keys = Object.keys(row);
					if (!keys.length || keys.some((key) => !allowed.includes(key)))
						throw new Error('Backup schema is newer than this application');
					db.prepare(
						`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`
					).run(...keys.map((key) => row[key]));
				}
			}
		})();
		if (
			(db.pragma('foreign_key_check') as unknown[]).length ||
			db.pragma('quick_check', { simple: true }) !== 'ok'
		)
			throw new Error('Backup integrity check failed');
		for (const file of bundle.files)
			atomicWrite(path.join(stage, file.path), Buffer.from(file.content, 'base64'));
		db.close();
		return stage;
	} catch (error) {
		db.close();
		fs.rmSync(stage, { recursive: true, force: true });
		throw error;
	}
}
export function previewBackup(buffer: Buffer) {
	const bundle = readBundle(buffer),
		stage = stageBundle(bundle);
	fs.rmSync(stage, { recursive: true, force: true });
	return {
		createdAt: bundle.createdAt,
		projects: bundle.tables.projects?.length ?? 0,
		tasks: bundle.tables.tasks?.length ?? 0,
		notes: bundle.tables.notes?.length ?? 0,
		files: bundle.files.length
	};
}
export async function restoreBackup(buffer: Buffer): Promise<void> {
	if (maintenance) throw new Error('A restore is already running');
	const bundle = readBundle(buffer),
		stage = stageBundle(bundle),
		root = getWorkspaceDir();
	const previous = path.join(root, '.recovery', randomUUID());
	const moved: string[] = [],
		installed: string[] = [];
	maintenance = true;
	try {
		await stopWatcher();
		closeDb();
		fs.mkdirSync(previous, { recursive: true });
		const original = fs
			.readdirSync(root)
			.filter(
				(name) =>
					name !== '.recovery' &&
					name !== '.restore-journal.json' &&
					!name.startsWith('.restore-stage-')
			);
		beginRestore(previous, stage, original, fs.readdirSync(stage));
		try {
			for (const name of original) {
				fs.renameSync(path.join(root, name), path.join(previous, name));
				moved.push(name);
			}
			for (const name of fs.readdirSync(stage)) {
				fs.renameSync(path.join(stage, name), path.join(root, name));
				installed.push(name);
			}
			getDb();
			reindexWorkspace();
			finishRestore();
		} catch (error) {
			closeDb();
			for (const name of installed.reverse())
				fs.renameSync(path.join(root, name), path.join(stage, name));
			for (const name of moved.reverse())
				fs.renameSync(path.join(previous, name), path.join(root, name));
			finishRestore();
			throw error;
		}
		// Previous contents remain under .recovery, including on mounted Docker volumes.
		lastCheckpoint = '';
	} finally {
		maintenance = false;
		startWatcher();
		if (fs.existsSync(stage)) fs.rmSync(stage, { recursive: true, force: true });
	}
}
let lastCheckpoint = '';
export function ensureDailyBackup(): void {
	const today = new Date().toISOString().slice(0, 10);
	if (lastCheckpoint === today) return;
	const folder = path.join(getWorkspaceDir(), '.app', 'backups'),
		target = path.join(folder, `${today}.baseplate.gz`);
	if (!fs.existsSync(target)) atomicWrite(target, createBackup());
	lastCheckpoint = today;
	const backups = fs
		.readdirSync(folder)
		.filter((file) => /^\d{4}-\d{2}-\d{2}\.baseplate\.gz$/.test(file))
		.sort()
		.reverse();
	for (const old of backups.slice(7)) fs.unlinkSync(path.join(folder, old));
}
export function backupStatus() {
	const folder = path.join(getWorkspaceDir(), '.app', 'backups');
	return fs.existsSync(folder)
		? fs
				.readdirSync(folder)
				.filter((name) => name.endsWith('.baseplate.gz'))
				.sort()
				.reverse()
		: [];
}
