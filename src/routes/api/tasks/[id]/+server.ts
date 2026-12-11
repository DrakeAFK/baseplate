import { dateOnly, reminderDate, ConflictError } from '#lib/server/validation.js';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { updateTask } from '#lib/server/services/workspace.js';

const schema = z.object({
	expected_updated_at: z.string().optional(),
	project_id: z.string().optional(),
	remind_at: reminderDate.nullable().optional(),
	reminder_seen_at: reminderDate.nullable().optional(),
	focused: z.number().int().min(0).max(1).optional(),
	parent_task_id: z.string().optional().nullable(),
	source_meeting_id: z.string().optional().nullable(),
	source_note_id: z.string().optional().nullable(),
	title: z.string().trim().min(1).max(240).optional(),
	description_md: z.string().optional(),
	status: z.enum(['todo', 'in_progress', 'blocked', 'done', 'cancelled']).optional(),
	priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
	scheduled_for: dateOnly.optional().nullable(),
	due_at: dateOnly.optional().nullable()
});

export const PATCH: RequestHandler = async ({ request, params }) => {
	try {
		const { expected_updated_at, ...payload } = schema.parse(await request.json());
		return json({ task: updateTask(params.id, payload, expected_updated_at) });
	} catch (error) {
		return json(
			{ error: error instanceof Error ? error.message : 'Invalid request' },
			{ status: error instanceof ConflictError ? 409 : 400 }
		);
	}
};
