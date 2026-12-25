import { describe, expect, it } from 'vitest';
import { addIds, onlyNew, parseHistory } from '../src/history';

const mark = (document: string, id: string) => ({ document, id, text: 'q', note: '', createdAt: 1 });
const LONG = 'a'.repeat(32);

describe('parseHistory', () => {
	it.each([
		['["d1:a","d2:b"]', ['d1:a', 'd2:b']],
		['\uFEFF["d1:a"]', ['d1:a']],
		['[]', []],
		['["d1:a"', null],
		['', null],
		['{"d1":"a"}', null],
		['["d1:a", 5]', null],
		['["no separator"]', null],
	])('%j', (text, expected) => expect(parseHistory(text)).toEqual(expected));
});

describe('addIds', () => {
	it('adds without repeats and keeps the old ones', () => {
		expect(addIds(['a:1', 'b:2'], ['b:2', 'c:3'])).toEqual(['a:1', 'b:2', 'c:3']);
	});
});

describe('onlyNew', () => {
	it('leaves out imported highlights', () => {
		expect(onlyNew([mark('d1', 'a'), mark('d1', 'b')], ['d1:a'])).toEqual([mark('d1', 'b')]);
	});
	it('recognises a highlight whose book was merged into another', () => {
		expect(onlyNew([mark('d2', LONG)], [`d1:${LONG}`])).toEqual([]);
	});
	it('does not trust a short ID on its own', () => {
		expect(onlyNew([mark('d2', '1')], ['d1:1'])).toHaveLength(1);
	});
});
