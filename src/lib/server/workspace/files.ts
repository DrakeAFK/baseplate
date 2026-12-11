import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import matter from 'gray-matter';
import type { NoteKind } from '#lib/types/models.js';

export interface ManagedFrontmatter {
	[key: string]: unknown;
	id: string;
	kind: NoteKind;
	title: string;
	project?: string;
	project_id?: string;
	meeting_id?: string;
	meeting_date?: string;
	note_date?: string;
	created_at: string;
	updated_at: string;
}
export function ensureDir(filePath: string): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
}
export function atomicWrite(filePath: string, content: string | Buffer): void {
	ensureDir(filePath);
	const temporary = `${filePath}.${randomUUID()}.tmp`;
	let fd: number | undefined;
	try {
		fd = fs.openSync(temporary, 'wx', 0o600);
		fs.writeFileSync(fd, content);
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = undefined;
		fs.renameSync(temporary, filePath);
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
		if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
	}
}
export function writeManagedMarkdown(
	filePath: string,
	frontmatter: ManagedFrontmatter,
	body: string
): void {
	const data = Object.fromEntries(
		Object.entries(frontmatter).filter(([, value]) => value !== undefined)
	);
	const serialized = matter.stringify(body, data);
	// gray-matter adds a final newline when the body has none. Keep the editor's
	// exact text so an autosave does not rewrite its last line and move the caret.
	atomicWrite(filePath, body.endsWith('\n') ? serialized : serialized.slice(0, -1));
}
export function readManagedMarkdown(filePath: string): { data: ManagedFrontmatter; body: string } {
	const parsed = matter(fs.readFileSync(filePath, 'utf8'));
	return { data: parsed.data as ManagedFrontmatter, body: parsed.content };
}
export function fileExists(filePath: string): boolean {
	return fs.existsSync(filePath);
}
export function revision(body: string): string {
	return createHash('sha256').update(body).digest('hex');
}
export function walkFiles(root: string): string[] {
	if (!fs.existsSync(root)) return [];
	return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name.startsWith('.') || entry.isSymbolicLink()) return [];
		const target = path.join(root, entry.name);
		return entry.isDirectory() ? walkFiles(target) : [target];
	});
}
