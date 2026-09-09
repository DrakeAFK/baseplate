import fs from 'node:fs';
import path from 'node:path';
import { getWorkspaceDir } from './paths';
import { atomicWrite } from './files';

const journalPath = () => path.join(getWorkspaceDir(), '.restore-journal.json');
export function beginRestore(
	previous: string,
	stage: string,
	original: string[],
	incoming: string[]
) {
	atomicWrite(journalPath(), JSON.stringify({ previous, stage, original, incoming }));
}
export function finishRestore() {
	fs.rmSync(journalPath(), { force: true });
}
// A process interruption must not let startup seed a partially replaced workspace.
export function recoverInterruptedRestore() {
	if (!fs.existsSync(journalPath())) return;
	const root = getWorkspaceDir();
	const journal = JSON.parse(fs.readFileSync(journalPath(), 'utf8')) as {
		previous: string;
		stage: string;
		original: string[];
		incoming: string[];
	};
	const validName = (name: string) =>
		typeof name === 'string' && name !== '.' && name !== '..' && path.basename(name) === name;
	if (
		path.dirname(journal.previous) !== path.join(root, '.recovery') ||
		path.dirname(journal.stage) !== root ||
		!path.basename(journal.stage).startsWith('.restore-stage-') ||
		!journal.original.every(validName) ||
		!journal.incoming.every(validName)
	)
		throw new Error('Restore journal needs manual recovery before startup');
	for (const name of journal.incoming) {
		if (!journal.original.includes(name))
			fs.rmSync(path.join(root, name), { recursive: true, force: true });
	}
	for (const name of journal.original) {
		const saved = path.join(journal.previous, name);
		if (fs.existsSync(saved)) {
			fs.rmSync(path.join(root, name), { recursive: true, force: true });
			fs.renameSync(saved, path.join(root, name));
		}
	}
	fs.rmSync(journal.stage, { recursive: true, force: true });
	finishRestore();
}
