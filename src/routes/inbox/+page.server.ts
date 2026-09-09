import { getInboxDocument } from '$lib/server/services/workspace';
import { listCaptures } from '$lib/server/services/capture';
export const load = () => ({
	document: getInboxDocument(),
	captures: listCaptures(),
	processed: listCaptures(true)
});
