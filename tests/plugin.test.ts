// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CrossPointQuotes from '../src/main';
import { md5 } from '../src/md5';
import type { PluginData } from '../src/types';
import { activity, MarkdownView, modals, network, notices } from './obsidian-stub';

const PASSWORD = 'invented-password';
const saved = { serverUrl: 'https://sync.example', username: 'reader', passwordSecret: 'my-secret', booksFolder: 'Books' };
const wallabagSettings = {
	articlesFolder: 'Articles',
	wallabagUrl: 'http://wallabag.example:8082/',
	wallabagClientId: 'client',
	wallabagUsername: 'reader',
	wallabagClientSecretSecret: 'wb-client',
	wallabagPasswordSecret: 'wb-password',
};
const noWallabag = Object.fromEntries(Object.keys(wallabagSettings).map((key) => [key, '']));
const HISTORY = '.obsidian/plugins/crosspoint-quotes/imported.json';
const NOTE = 'Books/A - Dune.md';
const before = '---\nRating: 5\n---\n## Highlights\n1. "Old"\nMy thought\n2.\n';
const after = '---\nRating: 5\n---\n## Highlights\n1. "Old"\nMy thought\n2. "New"\n   My note\n';

/** A vault that only offers what the plugin may use. Any other call, such as delete, fails the test. */
function start(options: { data?: unknown; secrets?: Record<string, string>; files?: Record<string, string>; views?: MarkdownView[] } = {}) {
	const files: Record<string, string> = options.files ?? { [NOTE]: before, [HISTORY]: '["d1:old"]' };
	const written: string[] = [];
	const folders = ['Books'];
	const local = new Map<string, unknown>();
	let type = () => {};
	let ready = () => {};
	let onRename: (file: { path: string }, from: string) => void = () => {};
	const app = {
		secretStorage: { getSecret: (name: string) => (options.secrets ?? { 'my-secret': PASSWORD })[name] ?? null },
		metadataCache: { getFileCache: () => null },
		loadLocalStorage: (key: string) => local.get(key) ?? null,
		saveLocalStorage: (key: string, value: unknown) => void local.set(key, value),
		workspace: {
			on: (_event: string, callback: () => void) => (type = callback),
			onLayoutReady: (callback: () => void) => (ready = callback),
			getLeavesOfType: () => (options.views ?? []).map((view) => ({ view })),
		},
		vault: {
			configDir: '.obsidian',
			on: (_event: string, callback: typeof onRename) => (onRename = callback),
			adapter: { exists: async (path: string) => path in files, read: async (path: string) => files[path] },
			getFolderByPath: (path: string) => (folders.includes(path) ? {} : null),
			getMarkdownFiles: () => Object.keys(files).filter((path) => path.endsWith('.md')).map((path) => ({ path })),
			create: async (path: string, text: string) => {
				if (path in files) throw new Error('File already exists.');
				files[path] = text;
				written.push(path);
			},
			createFolder: async (path: string) => void folders.push(path),
			cachedRead: async (file: { path: string }) => files[file.path],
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
	return { plugin, files, written, disk, folders, local, type: () => type(), ready: () => ready(), rename: (from: string, to: string) => onRename({ path: to }, from) };
}

let requests: string[];
beforeEach(() => {
	notices.length = 0;
	modals.length = 0;
	activity.length = 0;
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
		expect(shown()).toContain('1 new highlight in 1 book or article.');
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
		expect(disk.saved).toEqual({ 
			...saved,
			...noWallabag,
			historyRead: true,
			imported: ['d1:old', 'd1:new'],
			notes: { d1: NOTE },
			sendToWallabag: false,
			wallabagQueue: [],
		});
		expect(notices).toEqual(['Added 1 quote to Dune.']);
		expect(modals).toEqual([]);
	});

	it('shows that it is syncing until the result is known', async () => {
		const { plugin } = start();
		await plugin.onload();
		await plugin.import();
		await plugin.import();
		network.handler = () => ({ status: 500, headers: {}, json: null });
		await plugin.import();
		const syncing = ['show: Syncing highlights...', 'hide: Syncing highlights...'];
		expect(activity.filter((text) => !text.startsWith('status:'))).toEqual([
			...syncing,
			'Added 1 quote to Dune.',
			...syncing,
			'No new highlights.',
			...syncing,
			'CrossPoint Sync returned error 500.',
		]);
	});

	it('explains in a window why a book was skipped', async () => {
		const { plugin } = start({ files: { [HISTORY]: '["d1:old"]' } });
		await plugin.onload();
		await plugin.import();
		expect(shown()).toContain('Skipped:');
		expect(notices).toEqual([]);
	});

	it('hides the message and says nothing more when the plugin is turned off', async () => {
		const { plugin } = start();
		await plugin.onload();
		const running = plugin.import();
		plugin.onunload();
		await running;
		expect(activity.filter((text) => text.startsWith('show:'))).toHaveLength(activity.filter((text) => text.startsWith('hide:')).length);
		expect([notices, modals]).toEqual([[], []]);
	});

	it('changes nothing the second time, also after a restart', async () => {
		const first = start();
		await first.plugin.onload();
		await first.plugin.import();
		notices.length = 0;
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
		expect(notices).toEqual(['Added 1 quote to Dune.']);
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
		expect(notices).toEqual(['Already checking for highlights.', 'Added 1 quote to Dune.']);
	});
});

describe('Wallabag articles', () => {
	const secrets = { 'my-secret': PASSWORD, 'wb-client': 'invented-client-secret', 'wb-password': 'invented-wb-password' };
	let wallabag: (path: string, body?: string) => unknown;
	beforeEach(() => {
		wallabag = (path) => {
			if (path === '/api/info') return { status: 200, headers: {}, json: { appname: 'wallabag', version: '2.6.19' } };
			if (path === '/oauth/v2/token') return { status: 200, headers: {}, json: { access_token: 'invented-token' } };
			return { status: 200, headers: {}, json: { id: 12, title: 'Full: title', url: 'https://a.example/x', domain_name: 'a.example' } };
		};
		network.handler = ({ url, body }) => {
			requests.push(url);
			if (url.startsWith('http://wallabag.example:8082/')) return wallabag(url.slice('http://wallabag.example:8082'.length), body);
			const items = url.endsWith('/clippings')
				? [{ document: 'w', id: 'x', text: 'Words', note: null, created_at: 1780000000 }]
				: [{ document: 'w', title: 'x', filename: 'WB 12 - Title.epub' }];
			return { status: 200, headers: {}, json: { items, next: null } };
		};
	});
	const begin = (files: Record<string, string> = {}) =>
		start({ data: { ...saved, ...wallabagSettings, historyRead: true, imported: [] }, secrets, files });

	it('creates the folder and the note, then adds to that note', async () => {
		const { plugin, files, folders } = begin();
		await plugin.onload();
		await plugin.import();
		expect(folders).toContain('Articles');
		expect(files['Articles/Title.md']).toContain('Title: "Full: title"');
		expect(files['Articles/Title.md']).toContain('1. "Words"');
		await plugin.import();
		expect(Object.keys(files)).toEqual(['Articles/Title.md']);
	});

	it('needs no Wallabag when the note exists', async () => {
		const { plugin, files } = begin({ 'Articles/Old name.md': '---\nwallabag_id: 12\n---\n### Highlights\n' });
		await plugin.onload();
		await plugin.import();
		expect(files['Articles/Old name.md']).toContain('1. "Words"');
		expect(requests.some((url) => url.includes('wallabag'))).toBe(false);
	});

	it('preview does not contact Wallabag', async () => {
		const { plugin, files } = begin();
		await plugin.onload();
		await plugin.preview();
		expect(shown()).toContain('Goes to a new note: Articles/Title.md');
		expect(requests.some((url) => url.includes('wallabag'))).toBe(false);
		expect(files).toEqual({});
	});

	const posts = () => requests.filter((url) => url.includes('/api/annotations/'));

	it('sends nothing to Wallabag by default', async () => {
		const { plugin, disk } = begin();
		await plugin.onload();
		await plugin.import();
		expect(posts()).toEqual([]);
		expect(disk.saved.wallabagQueue).toEqual([]);
	});

	it('sends a highlight once, after the note is written', async () => {
		const content = '<p>Some Words here</p>';
		const bodies: string[] = [];
		const base = wallabag;
		wallabag = (path, body) => {
			if (path.startsWith('/api/annotations/')) {
				if (body) bodies.push(body);
				return { status: 200, headers: {}, json: body ? { id: 1 } : { total: 0, rows: [] } };
			}
			if (path.startsWith('/api/entries/')) return { status: 200, headers: {}, json: { id: 12, title: 'T', content } };
			return base(path, body);
		};
		const { plugin, files, disk } = begin();
		await plugin.onload();
		await plugin.setSendToWallabag(true);
		await plugin.import();
		await plugin.import();
		expect(files['Articles/Title.md']).toContain('1. "Words"');
		expect(bodies.map((body) => JSON.parse(body) as unknown)).toEqual([
			{ text: '', quote: 'Words', ranges: [{ start: '/p[1]', startOffset: 5, end: '/p[1]', endOffset: 10 }] },
		]);
		expect(disk.saved.wallabagQueue).toEqual([]);
		expect(notices).toEqual(['Added 1 quote to Title. 1 highlight sent to Wallabag.', 'No new highlights.']);
	});

	it('writes the note even when sending fails, and sends later', async () => {
		let broken = true;
		const base = wallabag;
		let sent = 0;
		wallabag = (path, body) => {
			if (path.startsWith('/api/annotations/')) {
				if (broken) return { status: 500, headers: {}, json: null };
				if (body) sent++;
				return { status: 200, headers: {}, json: { total: 0, rows: [] } };
			}
			if (path.startsWith('/api/entries/')) return { status: 200, headers: {}, json: { id: 12, content: '<p>Words</p>' } };
			return base(path, body);
		};
		const { plugin, files, disk } = begin();
		await plugin.onload();
		await plugin.setSendToWallabag(true);
		await plugin.import();
		expect(files['Articles/Title.md']).toContain('1. "Words"');
		expect(disk.saved.wallabagQueue).toEqual(['w:x']);
		expect(shown()).toContain('error 500');
		broken = false;
		await plugin.import();
		expect([sent, disk.saved.wallabagQueue]).toEqual([1, []]);
	});

	it('forgets what was waiting when the switch is turned off', async () => {
		const { plugin, disk } = begin();
		await plugin.onload();
		plugin.data.wallabagQueue = ['w:x'];
		await plugin.setSendToWallabag(false);
		expect(disk.saved.wallabagQueue).toEqual([]);
	});

	it('checks the connection', async () => {
		const { plugin } = begin();
		await plugin.onload();
		await plugin.checkWallabag();
		expect(notices).toEqual(['Connected to Wallabag 2.6.19. Signed in.']);
	});

	it('never shows or saves a secret when Wallabag fails', async () => {
		const all = Object.values(secrets).concat('invented-token');
		const failures: (typeof wallabag)[] = [
			(_path, body) => ({ status: 400, headers: {}, json: { error: body } }),
			(_path, body) => {
				throw new Error(`failed: ${body} ${all.join(' ')}`);
			},
			() => ({ status: 200, headers: {}, json: null }),
		];
		for (const failure of failures) {
			wallabag = failure;
			const { plugin, files, disk } = begin();
			await plugin.onload();
			await plugin.checkWallabag();
			await plugin.import();
			expect(files).toEqual({});
			for (const secret of all) expect(notices.join() + shown() + JSON.stringify(disk.saved)).not.toContain(secret);
		}
		expect(notices).toHaveLength(3);
	});
});

describe('automatic import', () => {
	const MINUTE = 60_000;
	beforeEach(() => vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ['Date'] }));
	afterEach(() => vi.useRealTimers());
	const ready = { ...saved, historyRead: true, imported: ['d1:old'] };
	const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

	it('is off by default and makes no request', async () => {
		const { plugin, ready: layoutReady } = start({ data: ready });
		await plugin.onload();
		layoutReady();
		await plugin.tick();
		expect(requests).toEqual([]);
	});

	it('keeps its switch out of data.json', async () => {
		const { plugin, disk, local } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		await plugin.save();
		expect(plugin.isAutomatic()).toBe(true);
		expect(local.size).toBe(1);
		expect(JSON.stringify(disk.saved)).not.toContain('utomatic');
	});

	it('imports, says so once, and waits 15 minutes', async () => {
		const { plugin, files } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		await plugin.tick();
		expect(files[NOTE]).toBe(after);
		expect(notices).toEqual(['Added 1 quote to Dune.']);
		const before15 = requests.length;
		wait(14 * MINUTE);
		await plugin.tick();
		expect(requests).toHaveLength(before15);
		wait(MINUTE);
		await plugin.tick();
		expect(requests.length).toBeGreaterThan(before15);
		expect(files[NOTE]).toBe(after);
		expect(notices).toHaveLength(1);
		expect(modals).toEqual([]);
	});

	it('uses the status bar, and stays quiet when nothing is new', async () => {
		const { plugin } = start({ data: { ...ready, imported: ['d1:old', 'd1:new'] } });
		await plugin.onload();
		plugin.setAutomatic(true);
		activity.length = 0;
		await plugin.tick();
		expect(activity).toEqual(['status: Syncing highlights...', 'status: ']);
	});

	it('clears the status bar after an error', async () => {
		network.handler = () => ({ status: 500, headers: {}, json: null });
		const { plugin } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		await plugin.tick();
		expect(activity.at(-2)).toBe('status: ');
		expect(notices).toEqual(['CrossPoint Sync returned error 500.']);
	});

	it('waits while you type', async () => {
		const { plugin, type } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		type();
		await plugin.tick();
		expect(requests).toEqual([]);
		wait(MINUTE);
		await plugin.tick();
		expect(requests).not.toEqual([]);
	});

	it('never runs together with a manual import', async () => {
		const { plugin, written } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		await Promise.all([plugin.tick(), plugin.import(), plugin.tick()]);
		expect(written).toEqual([NOTE]);
		wait(20 * MINUTE);
		await Promise.all([plugin.import(), plugin.tick()]);
		expect(notices.filter((text) => text.startsWith('Already'))).toHaveLength(1);
	});

	it('waits for a person when the history was never read', async () => {
		const { plugin, written } = start();
		await plugin.onload();
		plugin.setAutomatic(true);
		await plugin.tick();
		expect(notices).toEqual([expect.stringContaining('is waiting')]);
		expect([written, requests]).toEqual([[], []]);
	});

	it('shows a repeated problem once, and again after it worked', async () => {
		const working = network.handler;
		const { plugin } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		for (const broken of [true, true, false, true]) {
			network.handler = broken ? () => ({ status: 500, headers: {}, json: null }) : working;
			await plugin.tick();
			wait(15 * MINUTE);
		}
		expect(notices.filter((text) => text.includes('error 500'))).toHaveLength(2);
	});

	it('does not add to a note whose name only contains the title, until you did it once', async () => {
		const path = 'Books/Dune (a guide).md';
		const { plugin, files } = start({ data: ready, files: { [path]: before } });
		await plugin.onload();
		plugin.setAutomatic(true);
		await plugin.tick();
		expect(files[path]).toBe(before);
		expect(notices).toEqual([expect.stringContaining('1 book or article was skipped')]);
		await plugin.import();
		expect(files[path]).toBe(after);
	});

	it('does not add to another book of the same series', async () => {
		const page = network.handler;
		network.handler = (request) =>
			request.url.endsWith('/documents')
				? { status: 200, headers: {}, json: { items: [{ document: 'd1', title: 'Dune: Part Two', filename: 'x.epub' }], next: null } }
				: page(request);
		const { plugin, files } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		await plugin.tick();
		expect(files[NOTE]).toBe(before);
	});

	it('waits while the settings are open', async () => {
		const { plugin } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		const tab = (plugin as unknown as { settingTab: { shown: boolean; hide(): void } }).settingTab;
		tab.shown = true;
		await plugin.tick();
		expect(requests).toEqual([]);
		tab.hide();
		await plugin.tick();
		expect(requests).not.toEqual([]);
	});

	it('writes nothing after the plugin was turned off', async () => {
		const { plugin, written } = start({ data: ready });
		await plugin.onload();
		plugin.setAutomatic(true);
		const running = plugin.tick();
		plugin.onunload();
		await running;
		wait(20 * MINUTE);
		await plugin.tick();
		expect(written).toEqual([]);
		expect(notices).toEqual([]);
	});
});

describe('data.json changed by another device', () => {
	it('takes the settings and keeps every imported ID', async () => {
		const { plugin, disk } = start({ data: { ...saved, historyRead: true, imported: ['d1:mine'], notes: { d1: 'Books/A.md' } } });
		await plugin.onload();
		disk.saved = { ...disk.saved, booksFolder: 'Other', imported: ['d2:theirs'], notes: { d2: 'Books/B.md' }, historyRead: false };
		await plugin.onExternalSettingsChange();
		await plugin.save();
		expect(disk.saved).toMatchObject({
			booksFolder: 'Other',
			historyRead: true,
			imported: ['d1:mine', 'd2:theirs'],
			notes: { d1: 'Books/A.md', d2: 'Books/B.md' },
		});
	});

	it('keeps imported IDs after a restart, and rewrites the file only when needed', async () => {
		const { plugin, disk } = start({ data: { ...saved, historyRead: true, imported: ['d1:mine'] } });
		await plugin.onload();
		disk.saved = { ...disk.saved, imported: ['d2:theirs'] };
		await plugin.onExternalSettingsChange();
		expect(disk.saved.imported).toEqual(['d1:mine', 'd2:theirs']);
		const file = disk.saved;
		await plugin.onExternalSettingsChange();
		expect(disk.saved).toBe(file);
	});

	it('keeps the new name of a note when the file has the old one', async () => {
		const { plugin, disk } = start({ data: { ...saved, notes: { d1: NOTE } } });
		await plugin.onload();
		disk.saved = { ...disk.saved, notes: { d1: 'Books/Old name.md' } };
		await plugin.onExternalSettingsChange();
		expect(plugin.data.notes).toEqual({ d1: NOTE });
	});

	it('empties the Wallabag queue when sending was turned off there, and never queues twice', async () => {
		const queue = { ...saved, sendToWallabag: true, imported: ['w:a', 'w:b'], wallabagQueue: ['w:b'] };
		const { plugin, disk } = start({ data: queue });
		await plugin.onload();
		disk.saved = { ...disk.saved, wallabagQueue: ['w:a', 'w:b', 'w:c'], imported: ['w:a', 'w:b', 'w:c'] };
		await plugin.onExternalSettingsChange();
		expect(plugin.data.wallabagQueue).toEqual(['w:b', 'w:c']);
		disk.saved = { ...disk.saved, sendToWallabag: false, wallabagQueue: [] };
		await plugin.onExternalSettingsChange();
		expect(plugin.data.wallabagQueue).toEqual([]);
	});

	it('does not replace what a newer copy of the plugin saved', async () => {
		const { plugin, disk } = start({ data: { ...saved, imported: ['d1:old'] } });
		await plugin.onload();
		plugin.onunload();
		disk.saved = { ...disk.saved, booksFolder: 'New', imported: ['d1:old', 'd9:newCopy'] };
		plugin.data.imported.push('d1:justWritten');
		await plugin.save();
		expect(disk.saved.booksFolder).toBe('New');
		expect([...disk.saved.imported].sort()).toEqual(['d1:justWritten', 'd1:old', 'd9:newCopy']);
	});

	it('ignores an empty file', async () => {
		const { plugin, disk } = start({ data: saved });
		await plugin.onload();
		disk.saved = null as never;
		await plugin.onExternalSettingsChange();
		await plugin.save();
		expect(disk.saved).toMatchObject(saved);
	});
});
