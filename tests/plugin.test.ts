import { beforeEach, describe, expect, it } from 'vitest';
import CrossPointQuotes from '../src/main';
import { md5 } from '../src/md5';
import type { PluginData } from '../src/types';
import { MarkdownView, modals, network, notices } from './obsidian-stub';

const PASSWORD = 'invented-password';
const saved = { serverUrl: 'https://sync.example', username: 'reader', passwordSecret: 'my-secret', booksFolder: 'Books' };
const HISTORY = '.obsidian/plugins/crosspoint-quotes/imported.json';
const NOTE = 'Books/A - Dune.md';
const before = '---\nRating: 5\n---\n## Highlights\n1. "Old"\nMy thought\n2.\n';
const after = '---\nRating: 5\n---\n## Highlights\n1. "Old"\nMy thought\n2. "New"\n   My note\n';

/** A vault that only offers what the plugin may use. Any other call, such as delete, fails the test. */
function start(options: { data?: unknown; secrets?: Record<string, string>; files?: Record<string, string>; views?: MarkdownView[] } = {}) {
	const files: Record<string, string> = options.files ?? { [NOTE]: before, [HISTORY]: '["d1:old"]' };
	const written: string[] = [];
	let onRename: (file: { path: string }, from: string) => void = () => {};
	const app = {
		secretStorage: { getSecret: (name: string) => (options.secrets ?? { 'my-secret': PASSWORD })[name] ?? null },
		workspace: { getLeavesOfType: () => (options.views ?? []).map((view) => ({ view })) },
		vault: {
			configDir: '.obsidian',
			on: (_event: string, callback: typeof onRename) => (onRename = callback),
			adapter: { exists: async (path: string) => path in files, read: async (path: string) => files[path] },
			getFolderByPath: (path: string) => (path === 'Books' ? {} : null),
			getMarkdownFiles: () => Object.keys(files).filter((path) => path.endsWith('.md')).map((path) => ({ path })),
			getFileByPath: (path: string) => (path in files ? { path } : null),
			process: async (file: { path: string }, change: (text: string) => string) => {
				files[file.path] = change(files[file.path]!);
				written.push(file.path);
			},
		},
	};
	const plugin = new CrossPointQuotes(app as never, { id: 'crosspoint-quotes' } as never);
	const disk = plugin as unknown as { saved: PluginData };
	disk.saved = ('data' in options ? options.data : saved) as PluginData;
	return { plugin, files, written, disk, rename: (from: string, to: string) => onRename({ path: to }, from) };
}

let requests: string[];
beforeEach(() => {
	notices.length = 0;
	modals.length = 0;
	requests = [];
	network.handler = ({ url }) => {
		requests.push(url);
		const items = url.endsWith('/clippings')
			? [
					{ document: 'd1', id: 'new', text: 'New', note: 'My note', created_at: 2 },
					{ document: 'd1', id: 'old', text: 'Old', created_at: 1 },
				]
			: [{ document: 'd1', title: 'Dune', filename: 'dune.epub' }];
		return { status: 200, headers: {}, json: { items, next: null } };
	};
});

const shown = () => modals.map((modal) => modal.contentEl.lines.join('\n')).join('\n');
/** Presses a button in the newest window, once it is open. */
async function press(name: string) {
	while (!modals.at(-1)?.contentEl.buttons.has(name)) await new Promise((resolve) => setTimeout(resolve, 0));
	modals.at(-1)!.contentEl.buttons.get(name)!();
}

describe('preview', () => {
	it('makes no request when the plugin loads', async () => {
		await start().plugin.onload();
		expect(requests).toEqual([]);
	});

	it('lists only new highlights and their note, and changes no note', async () => {
		const { plugin, files, written } = start();
		await plugin.onload();
		await plugin.preview();
		expect(shown()).toContain('1 new highlight in 1 book.');
		expect(shown()).toContain(`Goes to: ${NOTE}`);
		expect(shown()).toContain('New (note: My note)');
		expect(shown()).not.toContain('Old');
		expect(files[NOTE]).toBe(before);
		expect(written).toEqual([]);
	});

	it('says when the history is missing, and asks again next time', async () => {
		const { plugin, disk } = start({ files: { [NOTE]: before } });
		await plugin.onload();
		await plugin.preview();
		expect(shown()).toContain('2 new highlights');
		expect(shown()).toContain('no imported.json');
		expect(disk.saved.historyRead).not.toBe(true);
	});

	it.each([
		['nothing is set up', { data: null }, 'username and password'],
		['the secret is missing on this device', { secrets: {} }, 'username and password'],
		['there is no books folder', { data: { ...saved, booksFolder: '' } }, 'Add your books folder'],
		['the books folder does not exist', { data: { ...saved, booksFolder: 'Bokos' } }, 'no folder called “Bokos”'],
	])('explains and sends nothing when %s', async (_name, options, message) => {
		const { plugin } = start(options);
		await plugin.onload();
		await plugin.preview();
		await plugin.import();
		expect(notices).toEqual([expect.stringContaining(message), expect.stringContaining(message)]);
		expect(requests).toEqual([]);
	});
});

describe('import', () => {
	it('adds the new quote and changes nothing else', async () => {
		const { plugin, files, written, disk } = start();
		await plugin.onload();
		await plugin.import();
		expect(files[NOTE]).toBe(after);
		expect(written).toEqual([NOTE]);
		expect(disk.saved).toEqual({ ...saved, historyRead: true, imported: ['d1:old', 'd1:new'], notes: { d1: NOTE } });
		expect(shown()).toContain('1 quote added.');
	});

	it('changes nothing the second time, also after a restart', async () => {
		const first = start();
		await first.plugin.onload();
		await first.plugin.import();
		const second = start({ data: first.disk.saved, files: first.files });
		await second.plugin.onload();
		await second.plugin.import();
		expect(second.files[NOTE]).toBe(after);
		expect(second.written).toEqual([]);
		expect(notices).toEqual(['No new highlights.']);
	});

	it('reads imported.json only once', async () => {
		const { plugin, files, disk } = start();
		await plugin.onload();
		await plugin.preview();
		files[HISTORY] = '["d1:new"]';
		await plugin.import();
		expect(files[NOTE]).toBe(after);
		expect(disk.saved.imported).toEqual(['d1:old', 'd1:new']);
	});

	it('stops when imported.json is damaged', async () => {
		const { plugin, files, written } = start({ files: { [NOTE]: before, [HISTORY]: '["d1:' } });
		await plugin.onload();
		await plugin.import();
		expect(notices).toEqual([expect.stringContaining('damaged')]);
		expect(files[NOTE]).toBe(before);
		expect(written).toEqual([]);
		expect(requests).toEqual([]);
	});

	it('asks when imported.json is missing, and cancel changes nothing', async () => {
		const { plugin, written, disk } = start({ files: { [NOTE]: before } });
		await plugin.onload();
		await Promise.all([plugin.import(), press('Cancel')]);
		expect(written).toEqual([]);
		expect(requests).toEqual([]);
		expect(disk.saved).toEqual(saved);
	});

	it('imports everything when asked to, without repeating a quote in the note', async () => {
		const { plugin, files, disk } = start({ files: { [NOTE]: before } });
		await plugin.onload();
		await Promise.all([plugin.import(), press('Import everything as new')]);
		expect(files[NOTE]).toBe(after);
		expect(disk.saved.historyRead).toBe(true);
		expect(shown()).toContain('1 already there');
	});

	it('saves an open note first, so unsaved typing is kept', async () => {
		const files = { [NOTE]: before, [HISTORY]: '["d1:old"]' };
		const typed = before.replace('My thought', 'My longer thought');
		const open = new MarkdownView({ path: NOTE }, () => (files[NOTE] = typed));
		const other = new MarkdownView({ path: 'Books/Other.md' }, () => {});
		const { plugin } = start({ files, views: [open, other] });
		await plugin.onload();
		await plugin.import();
		expect(files[NOTE]).toBe(after.replace('My thought', 'My longer thought'));
		expect([open.saves, other.saves]).toEqual([1, 0]);
	});

	it('follows a renamed note', async () => {
		const { plugin, files, disk, rename } = start({ data: { ...saved, historyRead: true, imported: ['d1:old'], notes: { d1: NOTE } } });
		await plugin.onload();
		files['Books/Renamed.md'] = files[NOTE]!;
		delete files[NOTE];
		rename(NOTE, 'Books/Renamed.md');
		await plugin.import();
		expect(files['Books/Renamed.md']).toBe(after);
		expect(disk.saved.notes).toEqual({ d1: 'Books/Renamed.md' });
	});

	it('warns at the server limit', async () => {
		const page = network.handler;
		const items = Array.from({ length: 5000 }, (_, i) => ({ document: 'd1', id: `${i}`, text: `q${i}`, created_at: i }));
		network.handler = (request) =>
			request.url.endsWith('/clippings') ? { status: 200, headers: {}, json: { items } } : page(request);
		const { plugin } = start();
		await plugin.onload();
		await plugin.import();
		expect(shown()).toContain('maximum of 5000');
	});

	it('never saves the password or its MD5', async () => {
		const { plugin, disk } = start({ data: { ...saved, password: PASSWORD } });
		await plugin.onload();
		await plugin.import();
		expect(JSON.stringify(disk.saved)).not.toContain(PASSWORD);
		expect(JSON.stringify(disk.saved)).not.toContain(md5(PASSWORD));
	});

	it('shows an error, then works again', async () => {
		const working = network.handler;
		network.handler = () => ({ status: 401, headers: {}, json: null });
		const { plugin, files } = start();
		await plugin.onload();
		await plugin.import();
		expect(notices).toEqual([expect.stringContaining('refused the sign-in')]);
		expect(files[NOTE]).toBe(before);
		network.handler = working;
		await plugin.import();
		expect(files[NOTE]).toBe(after);
	});

	it('copes with an answer that is not JSON', async () => {
		network.handler = () => ({
			status: 200,
			headers: {},
			get json(): unknown {
				throw new SyntaxError('Unexpected token <');
			},
		});
		const { plugin, written } = start();
		await plugin.onload();
		await plugin.import();
		expect(notices).toEqual([expect.stringContaining('doesn’t understand')]);
		expect(written).toEqual([]);
	});

	it('runs one import at a time', async () => {
		const { plugin, written } = start();
		await plugin.onload();
		await Promise.all([plugin.import(), plugin.import()]);
		expect(written).toEqual([NOTE]);
		expect(notices).toEqual(['Already checking for highlights.']);
	});
});
