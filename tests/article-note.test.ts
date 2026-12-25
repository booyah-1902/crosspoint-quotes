import { describe, expect, it } from 'vitest';
import { articleFrom, newArticleNote, noteName, readWallabagId } from '../src/article-note';

const article = { id: '12', title: 'A title' };

describe('articleFrom', () => {
	it.each([
		['WB 12 - A title.epub', { id: '12', title: 'A title' }],
		['wb 7 - One - two.EPUB', { id: '7', title: 'One - two' }],
		['A title.epub', null],
		['WB x - A title.epub', null],
		['', null],
	])('%j', (filename, expected) => expect(articleFrom(filename)).toEqual(expected));
});

describe('noteName', () => {
	it.each([
		['Plain title', 'Plain title'],
		['A: b/c? [d] #e', 'A b c d e'],
		['..hidden..', 'hidden'],
		['???', 'Article 12'],
		['CON', 'Article 12'],
		['مقال', 'مقال'],
		['x'.repeat(300), 'x'.repeat(120)],
	])('%j', (title, expected) => expect(noteName({ id: '12', title })).toBe(expected));
});

describe('newArticleNote', () => {
	it('fills the template', () => {
		const entry = {
			title: 'He said: "hi"',
			published_by: ['Ann', 'Bob'],
			domain_name: 'a.example',
			url: 'https://a.example/x',
			preview_picture: 'https://a.example/my pic (1).png',
		};
		const text = newArticleNote(article, entry, new Date(2026, 6, 1, 0, 30).getTime() / 1000);
		expect(text).toContain('Title: "He said: \\"hi\\""\nAuthor: "Ann, Bob"\n');
		expect(text).toContain('Date Read: 2026-07-01\n');
		expect(text).toContain('![cover|150](https://a.example/my%20pic%20(1%29.png)\n');
		expect(readWallabagId(text)).toBe('12');
	});
	it('works without any details', () => {
		for (const entry of [null, {}, { title: null, published_by: null, preview_picture: null, url: 5 }]) {
			const text = newArticleNote(article, entry, 5);
			expect(text).toContain('Title: "A title"\nAuthor: ""\n');
			expect(text).toContain('Date Read: \nurl: ""\n');
			expect(text).not.toContain('![cover');
		}
	});
	it('keeps a title with line breaks inside its property', () => {
		expect(newArticleNote(article, { title: 'a\n---\nb' }, 5)).toContain('Title: "a\\n---\\nb"');
	});
});

describe('readWallabagId', () => {
	it.each([
		['---\nwallabag_id: 7\n---\n', '7'],
		['---\r\nTitle: x\r\nwallabag_id: "7"\r\n---\r\n', '7'],
		['---\nwallabag_id:\n---\n', null],
		['wallabag_id: 7', null],
	])('%j', (text, expected) => expect(readWallabagId(text)).toBe(expected));
});
