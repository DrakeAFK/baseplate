import { z } from 'zod';
export const dateOnly = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.refine((value) => {
		const date = new Date(`${value}T12:00:00Z`);
		return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
	}, 'Use a valid calendar date');
export const reminderDate = z.string().datetime({ offset: true });
export class ConflictError extends Error {
	constructor() {
		super('This item changed elsewhere. Compare the latest version before saving.');
	}
}
