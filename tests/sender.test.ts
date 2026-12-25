// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Http, HttpResponse } from '../src/api';
import { sendQueued } from '../src/sender';
import type { Highlight, ImportState } from '../src/types';
import { Wallabag } from '../src/wallabag';

const books = new Map([['w', { title: '', filename: 'WB 5 - Article.epub' }]]);
const mark = (id: string, text: string): Highlight => ({ document: 'w', id, text, note: 'private', createdAt: 1 });
const login = { url: 'http://wb.example', clientId: 'i', clientSecret: 's', username: 'u', password: 'p' };

/** A small Wallabag that keeps highlights. */
function server(content: string | null, quotes: string[] = [], postStatus = 200) {
	const posts: { text: string; quote: string }[] = [];
	const reply = (json: unknown, status = 200): HttpResponse => ({ status, json, headers: {} });
	const http: Http = async (url, _headers, body) => {
		if (url.endsWith('/token')) return reply({ access_token: 't' });
		if (url.includes('/api/entries/')) return content === null ? reply(null, 404) : reply({ id: 5, content });
		if (!body) return reply({ total: quotes.length, rows: quotes.map((quote) => ({ quote })) });
		posts.push(JSON.parse(body) as { text: string; quote: string });
		if (postStatus === 200) quotes.push(posts.at(-1)!.quote);
		return reply({}, postStatus);
	};
	return { posts, quotes, wallabag: new Wallabag(login, http) };
}

const state = (...ids: string[]): ImportState => ({ historyRead: true, imported: [], notes: {}, wallabagQueue: ids.map((id) => `w:${id}`) });
const save = async () => {};

describe('sendQueued', () => {
	it('sends only what is waiting, without your note', async () => {
		const s = state('a');
		const { posts, wallabag } = server('<p>One Two</p>');
		const report = await sendQueued(books, [mark('a', 'One'), mark('b', 'Two')], s, wallabag, save);
		expect(posts.map(({ quote, text }) => [quote, text])).toEqual([['One', '']]);
		expect(report).toEqual({ sent: 1, skipped: [], problem: '' });
		expect(s.wallabagQueue).toEqual([]);
	});

	it('does not send what Wallabag already has, or the same words twice', async () => {
		const s = state('a', 'b', 'c');
		const { posts, wallabag } = server('<p>One Two</p>', ['O ne']);
		await sendQueued(books, [mark('a', 'One'), mark('b', 'Two'), mark('c', 'Two')], s, wallabag, save);
		expect(posts.map(({ quote }) => quote)).toEqual(['Two']);
		expect(s.wallabagQueue).toEqual([]);
	});

	it('does not send a highlight again after you deleted it in Wallabag', async () => {
		const s = state('a');
		const { posts, quotes, wallabag } = server('<p>One</p>');
		await sendQueued(books, [mark('a', 'One')], s, wallabag, save);
		quotes.length = 0;
		await sendQueued(books, [mark('a', 'One')], s, wallabag, save);
		expect(posts).toHaveLength(1);
	});

	it.each([
		['not found', '<p>x</p>', 'One', 200, 'weren’t found'],
		['too long', '<p>x</p>', 'y'.repeat(10_001), 200, 'too long'],
		['a deleted article', null, 'One', 200, 'deleted from Wallabag'],
		['refused by Wallabag', '<p>One</p>', 'One', 400, 'refused'],
	])('skips for good: %s', async (_name, content, text, status, reason) => {
		const s = state('a');
		const report = await sendQueued(books, [mark('a', text)], s, server(content, [], status).wallabag, save);
		expect(report).toMatchObject({ sent: 0, skipped: [{ title: 'Article', reason: expect.stringContaining(reason) }] });
		expect(s.wallabagQueue).toEqual([]);
	});

	it('keeps what is left when Wallabag fails', async () => {
		const s = state('a', 'b');
		const report = await sendQueued(books, [mark('a', 'One'), mark('b', 'Two')], s, server('<p>One Two</p>', [], 500).wallabag, save);
		expect(report.problem).toContain('error 500');
		expect(s.wallabagQueue).toEqual(['w:a', 'w:b']);
	});

	it('stops when it cannot save, and finds the highlight in Wallabag next time', async () => {
		const s = state('a', 'b');
		const { posts, wallabag } = server('<p>One Two</p>');
		const list = [mark('a', 'One'), mark('b', 'Two')];
		const report = await sendQueued(books, list, s, wallabag, () => Promise.reject(new Error('disk full')));
		expect(report.problem).toContain('stopped');
		await sendQueued(books, list, state('a', 'b'), wallabag, save);
		expect(posts.map(({ quote }) => quote)).toEqual(['One', 'Two']);
	});

	it('stops as soon as the switch is turned off', async () => {
		const s = state('a', 'b');
		const { posts, wallabag } = server('<p>One Two</p>');
		const turnOff = async () => void (s.wallabagQueue = []);
		await sendQueued(books, [mark('a', 'One'), mark('b', 'Two')], s, wallabag, turnOff);
		expect(posts).toHaveLength(1);
	});

	it('forgets a highlight that was deleted on the reader', async () => {
		const s = state('gone');
		s.wallabagQueue.push('book:x');
		const { posts, wallabag } = server('<p>One</p>');
		await sendQueued(books, [{ ...mark('x', 'One'), document: 'book' }], s, wallabag, save);
		expect([posts, s.wallabagQueue]).toEqual([[], []]);
	});
});
