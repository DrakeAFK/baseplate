// Linked checkboxes already live as tasks; only loose items need carrying into a new day.
function checklistItems(body: string, includeLinked: boolean): string[] {
	let fence = '';
	const items: string[] = [];
	for (const line of body.split('\n')) {
		const boundary = line.match(/^\s*(`{3,}|~{3,})/);
		if (boundary) {
			if (!fence) fence = boundary[1];
			else if (boundary[1][0] === fence[0] && boundary[1].length >= fence.length) fence = '';
			continue;
		}
		if (fence || (!includeLinked && /<!-- bp:tsk_[a-f0-9]{24} -->/.test(line))) continue;
		const match = line.match(/^\s*[-*]\s+\[ \]\s+(.+?)(?:\s*<!-- bp:tsk_[a-f0-9]{24} -->)?\s*$/);
		if (match) items.push(match[1]);
	}
	return [...new Set(items)];
}

export function looseChecklistItems(body: string): string[] {
	return checklistItems(body, false);
}

export function pendingCarryItems(previous: string, current: string): string[] {
	const existing = new Set(checklistItems(current, true));
	return looseChecklistItems(previous).filter((item) => !existing.has(item));
}

export function appendCarryItems(current: string, items: string[]): string {
	if (!items.length) return current;
	const clean = current.trimEnd();
	const lines = items.map((item) => `- [ ] ${item}`).join('\n');
	const heading = /^## Carried forward\s*$/m.exec(clean);
	if (!heading) return `${clean ? `${clean}\n\n` : ''}## Carried forward\n\n${lines}\n`;
	const sectionStart = heading.index + heading[0].length;
	const nextHeading = /^#{1,2}\s+/m.exec(clean.slice(sectionStart));
	const insertAt = nextHeading ? sectionStart + nextHeading.index : clean.length;
	const before = clean.slice(0, insertAt).trimEnd();
	const after = clean.slice(insertAt).trimStart();
	return `${before}\n\n${lines}${after ? `\n\n${after}` : ''}\n`;
}
