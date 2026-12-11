import { listNotesIndex, listProjects } from '#lib/server/services/workspace.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = ({ url }) => ({
	notes: listNotesIndex(url.searchParams.has('archived')),
	projects: listProjects(),
	archived: url.searchParams.has('archived')
});
