import { getInboxDocument } from '#lib/server/services/workspace.js';
import { listCaptures } from '#lib/server/services/capture.js';
export const load = () => ({
	document: getInboxDocument(),
	captures: listCaptures(),
	processed: listCaptures(true)
});
