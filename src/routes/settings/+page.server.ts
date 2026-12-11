import { getShellData } from '#lib/server/services/workspace.js';
import { getDb } from '#lib/server/db/connection.js';
import { indexHealth } from '#lib/server/workspace/discover.js';
import { backupStatus } from '#lib/server/workspace/backup.js';
export const load = () => ({
	...getShellData(),
	databaseStatus: getDb().pragma('quick_check', { simple: true }),
	indexHealth: { ...indexHealth },
	backups: backupStatus()
});
