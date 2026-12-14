export function taskFromSelection(selection: string): { title: string; description: string } {
	const lines = selection.trim().split(/\r?\n/);
	const first = lines.findIndex((line) => line.trim());
	if (first < 0) throw new Error('Select text in the note first.');
	const line = lines[first].trim();
	if (/^[-*+]\s+\[[ xX]\]/.test(line))
		throw new Error('Use Link checkboxes so completion stays in sync with the note.');
	const title = line.replace(/^(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, '').trim();
	if (!title) throw new Error('Select a line with text to make a task.');
	const description = [
		title.slice(240).trim(),
		lines
			.slice(first + 1)
			.join('\n')
			.trim()
	]
		.filter(Boolean)
		.join('\n\n')
		.trim();
	return { title: title.slice(0, 240), description };
}
