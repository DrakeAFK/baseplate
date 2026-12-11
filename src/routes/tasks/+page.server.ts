import { listTasks, listProjects } from '#lib/server/services/workspace.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = ({ url }) => ({
	tasks: listTasks(url.searchParams.has('archived')),
	projects: listProjects(),
	archived: url.searchParams.has('archived')
});
