import { getShellData } from '$lib/server/services/workspace';
import { getDb } from '$lib/server/db/connection';
import { indexHealth } from '$lib/server/workspace/discover';
import { backupStatus } from '$lib/server/workspace/backup';
export const load = () => ({
	...getShellData(),
	databaseStatus: getDb().pragma('quick_check', { simple: true }),
	indexHealth: { ...indexHealth },
	backups: backupStatus()
});
