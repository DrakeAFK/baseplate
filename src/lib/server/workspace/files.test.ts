import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readManagedMarkdown, writeManagedMarkdown, type ManagedFrontmatter } from './files';

describe('managed Markdown', () => {
	it('preserves the exact body, including the final newline choice', () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'baseplate-markdown-'));
		const file = path.join(root, 'note.md');
		const frontmatter: ManagedFrontmatter = {
			id: 'nte_test',
			kind: 'note',
			title: 'Test',
			created_at: '2026-01-01T00:00:00.000Z',
			updated_at: '2026-01-01T00:00:00.000Z'
		};
		try {
			for (const body of ['', 'Last line', 'Last line\n', 'Last line\n\n']) {
				writeManagedMarkdown(file, frontmatter, body);
				expect(readManagedMarkdown(file).body).toBe(body);
			}
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
