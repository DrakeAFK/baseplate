import { json } from '@sveltejs/kit';
import { indexHealth } from '$lib/server/workspace/discover';
import { getReminders } from '$lib/server/services/workspace';
export const GET = () => json({ ...indexHealth, reminders: getReminders() });
