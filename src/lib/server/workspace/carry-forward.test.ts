import { describe, expect, it } from 'vitest';
import { appendCarryItems, pendingCarryItems } from './carry-forward';

describe('daily carry forward', () => {
	it('only offers loose open items, without fenced examples or linked tasks', () => {
		const previous = `- [ ] Call Sam\n- [x] Filed\n- [ ] Tracked <!-- bp:tsk_aaaaaaaaaaaaaaaaaaaaaaaa -->\n\`\`\`md\n- [ ] Example\n\`\`\`\n- [ ] Call Sam\n- [ ] Review draft`;
		expect(pendingCarryItems(previous, '- [ ] Review draft')).toEqual(['Call Sam']);
		expect(
			pendingCarryItems('- [ ] Call Sam', '- [ ] Call Sam <!-- bp:tsk_aaaaaaaaaaaaaaaaaaaaaaaa -->')
		).toEqual([]);
	});
	it('adds items once and leaves existing writing intact', () => {
		const current = '# Today\n\nA thought.';
		const next = appendCarryItems(current, ['Call Sam']);
		expect(next).toContain('A thought.\n\n## Carried forward\n\n- [ ] Call Sam');
		expect(pendingCarryItems('- [ ] Call Sam', next)).toEqual([]);
		expect(appendCarryItems('', ['Call Sam'])).toBe('## Carried forward\n\n- [ ] Call Sam\n');
		expect(
			appendCarryItems('## Carried forward\n\n- [ ] Call Sam\n\n## Later\n\nKeep this.', [
				'Email Jo'
			])
		).toBe('## Carried forward\n\n- [ ] Call Sam\n\n- [ ] Email Jo\n\n## Later\n\nKeep this.\n');
	});
});
