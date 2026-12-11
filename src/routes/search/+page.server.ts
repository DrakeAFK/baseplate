import type { PageServerLoad } from './$types';
import { listActiveProjects } from '#lib/server/services/workspace.js';

export const load: PageServerLoad = async () => {
	return {
		projects: listActiveProjects(50)
	};
};
