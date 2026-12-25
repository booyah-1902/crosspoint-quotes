import { describe, expect, it } from 'vitest';
import type { HttpResponse } from '../src/api';
import { normalizeWallabagUrl, Wallabag } from '../src/wallabag';

const login = { url: 'http://wb.example:8082/', clientId: 'id', clientSecret: 'c&s', username: 'me', password: 'p=w d' };
const reply = (json: unknown, status = 200): HttpResponse => ({ status, json, headers: {} });
const token = () => reply({ access_token: 'token' });

function server(...replies: (HttpResponse | Error)[]) {
	const sent: { url: string; headers: Record<string, string>; body?: string }[] = [];
	const wallabag = new Wallabag(login, async (url, headers, body) => {
		sent.push({ url, headers, body });
		const next = replies.shift();
		if (!next || next instanceof Error) throw next ?? new Error('Unexpected extra request');
		return next;
	});
	return { wallabag, sent };
}

describe('normalizeWallabagUrl', () => {
	it('keeps the port and a path', () => expect(normalizeWallabagUrl(' http://10.0.0.1:8082/wb/ ')).toBe('http://10.0.0.1:8082/wb'));
	it.each(['10.0.0.1:8082', '', 'http://', 'ftp://x'])('refuses %j', (url) => expect(() => normalizeWallabagUrl(url)).toThrow('http://'));
});

describe('check', () => {
	it('returns the version after signing in', async () => {
		const { wallabag, sent } = server(reply({ appname: 'wallabag', version: '2.6.19' }), token());
		expect(await wallabag.check()).toBe('2.6.19');
		expect(sent[0]).toEqual({ url: 'http://wb.example:8082/api/info', headers: {}, body: undefined });
		expect(sent[1]?.url).toBe('http://wb.example:8082/oauth/v2/token');
		expect(Object.fromEntries(new URLSearchParams(sent[1]?.body))).toEqual({
			grant_type: 'password', client_id: 'id', client_secret: 'c&s', username: 'me', password: 'p=w d',
		});
	});
	it('sends no password to something that is not Wallabag', async () => {
		const { wallabag, sent } = server(reply(null));
		await expect(wallabag.check()).rejects.toThrow('isn’t Wallabag');
		expect(sent).toHaveLength(1);
	});
	it('explains a wrong password and no connection', async () => {
		await expect(server(reply({ version: '2' }), reply({}, 400)).wallabag.check()).rejects.toThrow('refused the sign-in');
		await expect(server(new Error('x')).wallabag.check()).rejects.toThrow('Tailscale');
	});
});

describe('entry', () => {
	it('signs in once', async () => {
		const { wallabag, sent } = server(token(), reply({ id: 1 }), reply({ id: 2 }));
		await wallabag.entry('1');
		await wallabag.entry('2');
		expect(sent).toHaveLength(3);
		expect(sent[2]?.headers).toEqual({ Authorization: 'Bearer token' });
	});
	it('returns null for a deleted article', async () => expect(await server(token(), reply(null, 404)).wallabag.entry('1')).toBeNull());
	it.each([
		['another article', reply({ id: 9 }), 'doesn’t understand'],
		['a page', reply(null), 'doesn’t understand'],
		['an error', reply(null, 500), 'error 500'],
	])('refuses %s', async (_name, answer, message) => {
		await expect(server(token(), answer).wallabag.entry('1')).rejects.toThrow(message);
	});
	it('does not ask again after a failed sign-in', async () => {
		const { wallabag, sent } = server(new Error('offline'));
		await expect(wallabag.entry('1')).rejects.toThrow('Couldn’t reach');
		await expect(wallabag.entry('2')).rejects.toThrow('Couldn’t reach');
		expect(sent).toHaveLength(1);
	});
});
