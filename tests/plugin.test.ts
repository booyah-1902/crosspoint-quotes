import { beforeEach, describe, expect, it } from 'vitest';
import CrossPointQuotes from '../src/main';
import { md5 } from '../src/md5';
import { modals, network, notices } from './obsidian-stub';

const PASSWORD = 'invented-password';
const saved = { serverUrl: 'https://sync.example', username: 'reader', passwordSecret: 'my-secret' };

/** The app has no `vault`, so any attempt to touch notes fails the test. */
function start(data: unknown, secrets: Record<string, string> = { 'my-secret': PASSWORD }) {
	const app = { secretStorage: { getSecret: (name: string) => secrets[name] ?? null } };
	const plugin = new CrossPointQuotes(app as never, {} as never);
	(plugin as unknown as { saved: unknown }).saved = data;
	return plugin;
}

let requests: string[];
beforeEach(() => {
	notices.length = 0;
	modals.length = 0;
	requests = [];
	network.handler = ({ url }) => {
		requests.push(url);
		const items = url.endsWith('/clippings')
			? [{ document: 'd1', id: 'x', text: 'A quote', created_at: 1 }]
			: [{ document: 'd1', title: 'Dune', filename: 'dune.epub' }];
		return { status: 200, headers: {}, json: { items, next: null } };
	};
});

const shown = () => modals.map((modal) => modal.contentEl.lines.join('\n')).join('\n');

describe('the plugin', () => {
	it('makes no request when it loads', async () => {
		await start(saved).onload();
		expect(requests).toEqual([]);
	});

	it('shows the highlights', async () => {
		const plugin = start(saved);
		await plugin.onload();
		await plugin.preview();
		expect(shown()).toContain('1 highlight in 1 book or article');
		expect(shown()).toContain('Dune (1)');
		expect(shown()).toContain('A quote');
		expect(shown()).not.toContain('maximum of 5000');
		expect(notices).toEqual([]);
	});

	it('warns at the server limit', async () => {
		const page = network.handler;
		network.handler = (request) =>
			request.url.endsWith('/clippings')
				? {
						status: 200,
						headers: {},
						json: {
							items: Array.from({ length: 5000 }, (_, i) => ({ document: 'd1', id: `${i}`, text: 'q', created_at: i })),
						},
					}
				: page(request);
		const plugin = start(saved);
		await plugin.onload();
		await plugin.preview();
		expect(shown()).toContain('maximum of 5000');
	});

	it.each([
		['nothing is set up', null, {}],
		['the secret is missing on this device', saved, {}],
		['there is no username', { ...saved, username: '' }, { 'my-secret': PASSWORD }],
	])('asks for the sign-in and sends nothing when %s', async (_name, data, secrets) => {
		const plugin = start(data, secrets);
		await plugin.onload();
		await plugin.preview();
		expect(notices).toEqual([expect.stringContaining('username and password')]);
		expect(requests).toEqual([]);
	});

	it('saves the name of the secret, never the password or its MD5', async () => {
		const plugin = start({ ...saved, password: PASSWORD });
		await plugin.onload();
		await plugin.preview();
		await plugin.saveSettings();
		const file = JSON.stringify((plugin as unknown as { saved: unknown }).saved);
		expect(JSON.parse(file)).toEqual(saved);
		expect(file).not.toContain(PASSWORD);
		expect(file).not.toContain(md5(PASSWORD));
	});

	it('shows an error, then works again', async () => {
		const working = network.handler;
		network.handler = () => ({ status: 401, headers: {}, json: null });
		const plugin = start(saved);
		await plugin.onload();
		await plugin.preview();
		expect(notices).toEqual([expect.stringContaining('refused the sign-in')]);
		network.handler = working;
		await plugin.preview();
		expect(modals).toHaveLength(1);
	});

	it('copes with an answer that is not JSON', async () => {
		network.handler = () => ({
			status: 200,
			headers: {},
			get json(): unknown {
				throw new SyntaxError('Unexpected token <');
			},
		});
		const plugin = start(saved);
		await plugin.onload();
		await plugin.preview();
		expect(notices).toEqual([expect.stringContaining('doesn’t understand')]);
	});

	it('runs one check at a time', async () => {
		const plugin = start(saved);
		await plugin.onload();
		await Promise.all([plugin.preview(), plugin.preview()]);
		expect(modals).toHaveLength(1);
		expect(notices).toEqual(['Already checking for highlights.']);
	});
});
