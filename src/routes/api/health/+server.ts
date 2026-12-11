import { json } from '@sveltejs/kit';
import { indexHealth } from '$lib/server/workspace/discover';
import { getReminders } from '$lib/server/services/workspace';
import { todayDate } from '$lib/utils/dates';
export const GET = () => json({ ...indexHealth, reminders: getReminders(), today: todayDate() });
