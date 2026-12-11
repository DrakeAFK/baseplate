import { json } from '@sveltejs/kit';
import { indexHealth } from '#lib/server/workspace/discover.js';
import { getReminders } from '#lib/server/services/workspace.js';
import { todayDate } from '#lib/utils/dates.js';
export const GET = () => json({ ...indexHealth, reminders: getReminders(), today: todayDate() });
