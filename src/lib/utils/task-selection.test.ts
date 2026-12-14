import { describe, expect, it } from 'vitest';
import { taskFromSelection } from './task-selection.js';

describe('taskFromSelection', () => {
	it('turns selected prose into a task and keeps the following context', () => {
		expect(taskFromSelection('  - Ship the import flow\nCheck the empty state.  ')).toEqual({
			title: 'Ship the import flow',
			description: 'Check the empty state.'
		});
	});
	it('keeps checkbox linking on the synchronized path', () => {
		expect(() => taskFromSelection('- [ ] Ship the import flow')).toThrow('Link checkboxes');
	});
	it('keeps text beyond the task title limit', () => {
		const draft = taskFromSelection('a'.repeat(245));
		expect(draft.title).toHaveLength(240);
		expect(draft.description).toBe('aaaaa');
	});
});
