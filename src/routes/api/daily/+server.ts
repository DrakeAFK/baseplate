import { json } from '@sveltejs/kit';
import { getOrCreateTodayDashboard } from '#lib/server/services/workspace.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	const today = getOrCreateTodayDashboard();
	return json({ date: today.dailyMeta.note_date, body: today.daily.body, tasks: today.todayTasks });
};
