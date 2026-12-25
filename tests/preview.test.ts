import { describe, expect, it } from 'vitest';
import { articleFrom, groupByBook } from '../src/preview';
import type { Highlight } from '../src/types';

const mark = (document: string, createdAt: number, text = `Quote ${createdAt}`): Highlight => ({
	document,
	id: `${document}-${createdAt}`,
	text,
	createdAt,
});

describe('articleFrom', () => {
	it.each([
		['WB 12 - A title.epub', { id: '12', title: 'A title' }],
		['wb 7 - One - two.EPUB', { id: '7', title: 'One - two' }],
		['A title.epub', null],
		['WB x - A title.epub', null],
		['', null],
	])('%j', (filename, expected) => expect(articleFrom(filename)).toEqual(expected));
});

describe('groupByBook', () => {
	it('groups by book, oldest first', () => {
		const books = new Map([
			['a', { title: 'Dune', filename: 'dune.epub' }],
			['b', { title: 'Site name', filename: 'WB 12 - An article.epub' }],
		]);
		expect(groupByBook(books, [mark('a', 3), mark('b', 2), mark('a', 1)])).toEqual([
			{ title: 'Dune', isArticle: false, quotes: ['Quote 1', 'Quote 3'] },
			{ title: 'An article', isArticle: true, quotes: ['Quote 2'] },
		]);
	});

	it('falls back to the filename, then to part of the document ID', () => {
		const books = new Map([['a', { title: ' ', filename: 'My.Book.epub' }]]);
		const titles = groupByBook(books, [mark('a', 1), mark('abcdef123', 2)]).map((book) => book.title);
		expect(titles).toEqual(['My.Book', 'Unknown book (abcdef)']);
	});

	it('puts a quote with line breaks on one line', () => {
		expect(groupByBook(new Map(), [mark('a', 1, ' One\ntwo\r\n  three ')])[0]?.quotes).toEqual(['One two three']);
	});

	it('leaves the list it was given in its original order', () => {
		const list = [mark('a', 2), mark('a', 1)];
		groupByBook(new Map(), list);
		expect(list.map((h) => h.createdAt)).toEqual([2, 1]);
	});
});
