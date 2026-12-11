#!/usr/bin/env node

const base = (process.env.BP_URL || 'http://127.0.0.1:5173').replace(/\/+$/, '');
const usage = `Usage:
  bp show                       Show today's note and tasks
  bp today <text>               Append to today's note
  bp inbox <text>               Add to Inbox
  bp task <title> [--project slug]  Add a task for today

Text can also come from stdin, for example: git status --short | bp today
Set BP_URL if Baseplate is not at http://127.0.0.1:5173.`;

async function request(path, body) {
	const response = await fetch(new URL(path, base), {
		method: body === undefined ? 'GET' : 'POST',
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	const payload = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(payload.error || `${response.status} ${response.statusText}`);
	return payload;
}

async function input(args) {
	const text = args.join(' ').trim();
	if (text) return text;
	if (process.stdin.isTTY) return '';
	let piped = '';
	for await (const chunk of process.stdin) piped += chunk;
	return piped.trim();
}

async function main() {
	const [command, ...args] = process.argv.slice(2);
	if (command === 'show') {
		if (args.length) throw new Error(usage);
		const { date, body, tasks } = await request('/api/daily');
		console.log(date);
		if (body.trim()) console.log(`\n${body.trimEnd()}`);
		if (tasks.length) {
			console.log('\nTasks');
			for (const task of tasks)
				console.log(
					`- ${task.title} [${task.projectTitle}]${task.due_at ? ` · due ${task.due_at}` : ''}`
				);
		}
		return;
	}
	if (command === 'today' || command === 'inbox') {
		const text = await input(args);
		if (!text) throw new Error(usage);
		await request(command === 'today' ? '/api/daily/append' : '/api/captures', { body: text });
		console.log(command === 'today' ? 'Added to Today.' : 'Added to Inbox.');
		return;
	}
	if (command === 'task') {
		const flag = args.indexOf('--project');
		let slug = 'quick-work';
		if (flag !== -1) {
			slug = args[flag + 1];
			if (!slug) throw new Error(usage);
			args.splice(flag, 2);
		}
		const title = await input(args);
		if (!title || title.length > 240) throw new Error(usage);
		const [{ projects }, { date }] = await Promise.all([
			request('/api/projects'),
			request('/api/daily')
		]);
		const project = projects.find((item) => item.slug === slug);
		if (!project) throw new Error(`Project not found: ${slug}`);
		await request('/api/tasks', { projectId: project.id, title, scheduledFor: date });
		console.log(`Added task to Today [${project.title}].`);
		return;
	}
	throw new Error(usage);
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
