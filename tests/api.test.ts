import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ApiError, fetchHighlights, normalizeServerUrl, type HttpResponse } from '../src/api';
import { md5 } from '../src/md5';
import type { Settings } from '../src/types';

const PASSWORD = 'invented-password';
const settings = { serverUrl: 'https://sync.example/', username: 'reader', passwordSecret: 'my-secret', booksFolder: 'Books' } as Settings;

const reply = (json: unknown, status = 200, headers = {}): HttpResponse => ({ status, json, headers });
const clip = (n: number) => ({ document: 'd1', id: `id${n}`, text: `Quote ${n}`, created_at: n });

/** Answers each request in turn and records what was asked. */
function run(replies: (HttpResponse | Error)[]) {
	const urls: string[] = [];
	const sent: Record<string, string>[] = [];
	const waits: number[] = [];
	const result = fetchHighlights(
		settings,
		PASSWORD,
		async (url, headers) => {
			urls.push(url);
			sent.push(headers);
			const next = replies.shift();
			if (!next) throw new Error('Unexpected extra request');
			if (next instanceof Error) throw next;
			return next;
		},
		async (ms) => void waits.push(ms),
	);
	return { result, urls, sent, waits };
}

async function failure(replies: (HttpResponse | Error)[]): Promise<Error> {
	return run(replies).result.then(
		() => {
			throw new Error('Expected a failure');
		},
		(error: Error) => error,
	);
}

const noBooks = () => reply({ items: [], next: null });

describe('md5', () => {
	it('matches Node for short, accented and long text', () => {
		for (const text of ['', 'abc', 'pässwörd ✓', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000)])
			expect(md5(text)).toBe(createHash('md5').update(text).digest('hex'));
	});
});

describe('normalizeServerUrl', () => {
	it.each([
		['sync.example', 'https://sync.example'],
		[' https://sync.example// ', 'https://sync.example'],
		['http://10.0.0.5:8080/sync/', 'http://10.0.0.5:8080/sync'],
		['', ''],
	])('%j becomes %j', (raw, expected) => expect(normalizeServerUrl(raw)).toBe(expected));
});

describe('fetchHighlights', () => {
	it('reads books and highlights, and signs in with the MD5 of the password', async () => {
		const { result, urls, sent } = run([
			reply({ items: [{ document: 'd1', title: 'Dune', filename: 'dune.epub' }], next: null }),
			reply({ items: [clip(1)] }),
		]);
		expect(await result).toEqual({
			books: new Map([['d1', { title: 'Dune', filename: 'dune.epub' }]]),
			highlights: [{ document: 'd1', id: 'id1', text: 'Quote 1', note: '', createdAt: 1 }],
			limitReached: false,
		});
		expect(urls).toEqual(['https://sync.example/api/v1/documents', 'https://sync.example/api/v1/clippings']);
		for (const headers of sent) expect(headers).toEqual({ 'x-auth-user': 'reader', 'x-auth-key': md5(PASSWORD) });
	});

	it('follows pages of books', async () => {
		const { result, urls } = run([
			reply({ items: [{ document: 'd1', title: 'One' }], next: '17:d1' }),
			reply({ items: [{ document: 'd2', title: null }], next: null }),
			reply({ items: [] }),
		]);
		expect([...(await result).books.keys()]).toEqual(['d1', 'd2']);
		expect(urls[1]).toBe('https://sync.example/api/v1/documents?cursor=17%3Ad1');
	});

	it('stops when the server repeats a page', async () => {
		const page = () => reply({ items: [], next: 'same' });
		expect(await failure([page(), page()])).toBeInstanceOf(ApiError);
	});

	it.each([
		[4999, false],
		[5000, true],
	])('with %i highlights, limitReached is %s', async (n, expected) => {
		const items = Array.from({ length: n }, (_, i) => clip(i));
		expect((await run([noBooks(), reply({ items })]).result).limitReached).toBe(expected);
	});

	it.each([
		['My note', 'My note'],
		[null, ''],
		[undefined, ''],
	])('reads the note %j', async (note, expected) => {
		const { highlights } = await run([noBooks(), reply({ items: [{ ...clip(1), note }] })]).result;
		expect(highlights[0]?.note).toBe(expected);
	});

	it('accepts IDs of any length', async () => {
		const id = 'a'.repeat(64);
		const { highlights } = await run([noBooks(), reply({ items: [{ ...clip(1), id }] })]).result;
		expect(highlights[0]?.id).toBe(id);
	});

	it('waits as long as the server asks, then tries again', async () => {
		const { result, waits } = run([reply(null, 429, { 'retry-after': '7' }), noBooks(), reply({ items: [] })]);
		await result;
		expect(waits).toEqual([7000]);
	});

	it('never waits more than a minute at a time', async () => {
		const { result, waits } = run([reply(null, 429, { 'retry-after': '86400' }), noBooks(), reply({ items: [] })]);
		await result;
		expect(waits).toEqual([60_000]);
	});

	it('gives up after four retries', async () => {
		const { result, waits } = run(Array.from({ length: 5 }, () => reply(null, 429)));
		await expect(result).rejects.toThrow('busy');
		expect(waits).toEqual([1000, 2000, 4000, 8000]);
	});

	const failures: [string, (HttpResponse | Error)[], string][] = [
		['wrong password', [reply({ message: `no: ${PASSWORD}` }, 401)], 'refused the sign-in'],
		['wrong address', [reply(null, 404)], 'No CrossPoint Sync server'],
		['server error', [reply({ message: md5(PASSWORD) }, 500)], 'error 500'],
		['no connection', [new Error(`failed with ${md5(PASSWORD)}`)], 'Couldn’t reach'],
		['a page that is not JSON', [reply(null)], 'doesn’t understand'],
		['a list where an object belongs', [reply([])], 'doesn’t understand'],
		['a highlight without text', [noBooks(), reply({ items: [{ ...clip(1), text: null }] })], 'doesn’t understand'],
		['a highlight without an ID', [noBooks(), reply({ items: [{ ...clip(1), id: 7 }] })], 'doesn’t understand'],
	];
	it.each(failures)('explains %s without showing the password or its MD5', async (_name, replies, expected) => {
		const error = await failure(replies);
		expect(error).toBeInstanceOf(ApiError);
		expect(error.message).toContain(expected);
		expect(error.message).not.toContain(PASSWORD);
		expect(error.message).not.toContain(md5(PASSWORD));
	});
});
