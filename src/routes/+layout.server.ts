import type { LayoutServerLoad } from './$types';
import { bootstrapWorkspace, getShellData } from '#lib/server/services/workspace.js';

export const load: LayoutServerLoad = async () => {
	bootstrapWorkspace();
	return {
		shell: getShellData()
	};
};
