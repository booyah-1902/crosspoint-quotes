// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { findPosition, type Position } from '../src/position';

/** Turns a position back into words the way Wallabag's page does (annotator, SerializedRange.normalize). */
function wordsAt(content: string, position: Position): string {
	document.body.innerHTML = `<div><article>${content}</article></div>`;
	const root = document.querySelector('article')!;
	const find = (path: string, target: number, offset: number) => {
		const node = document.evaluate(`.${path}`, root, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue!;
		const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
		let length = 0;
		while (walker.nextNode()) {
			const text = walker.currentNode as Text;
			if (length + text.data.length > target) return { text, offset: offset - length };
			length += text.data.length;
		}
		throw new Error('Offset not found');
	};
	const start = find(position.start, position.startOffset, position.startOffset);
	const end = find(position.end, position.endOffset - 1, position.endOffset);
	const range = document.createRange();
	range.setStart(start.text, start.offset);
	range.setEnd(end.text, end.offset);
	return range.toString();
}

describe('findPosition', () => {
	it.each([
		['plain text', '<p>One</p><p>Two three four</p>', 'three', 'three'],
		['bold text and links', '<p>A <b>bold</b> and <a href="#">linked <i>word</i></a> here</p>', 'bold and linked word', 'bold and linked word'],
		['two paragraphs', '<div><p>First one.</p>\n<p>Second one.</p></div>', 'one.\nSecond', 'one.\nSecond'],
		['different spaces', '<p>Two\n   words\u00a0here</p>', 'Two words here', 'Two\n   words\u00a0here'],
		['soft hyphens', '<p>hy\u00adphen</p>', 'hyphen', 'hy\u00adphen'],
		['the start and end of an element', '<p>x</p><p>All of it</p>', 'All of it', 'All of it'],
		['the same tag used several times', '<ul><li>a</li><li>b</li><li>target</li></ul>', 'target', 'target'],
		['emoji and Arabic', '<p>😀 مرحبا بالعالم</p>', 'بالعالم', 'بالعالم'],
		['words inside spans', '<p>One <span>two <span>three</span></span> four</p>', 'three four', 'three four'],
		['code blocks', '<p>x</p><pre><code>let <span>a</span> = 1;</code></pre>', 'a = 1', 'a = 1'],
		['escaped characters', '<p>5 &lt; 6 &amp; 7</p>', '5 < 6 & 7', '5 < 6 & 7'],
	])('marks the right words in %s', (_name, content, quote, expected) => {
		const { position } = findPosition(content, quote);
		expect(wordsAt(content, position!)).toBe(expected);
	});

	it('leaves out spans and the inside of code blocks from paths', () => {
		expect(findPosition('<p>One <span>two</span></p>', 'two').position?.start).toBe('/p[1]');
		expect(findPosition('<pre><code>two</code></pre>', 'two').position?.start).toBe('/pre[1]');
	});

	it.each([
		['words that appear twice', '<p>same</p><p>same</p>', 'same', 'more than once'],
		['words that overlap themselves', '<p>ababa</p>', 'aba', 'more than once'],
		['missing words', '<p>One</p>', 'Two', 'weren’t found'],
		['an empty quote', '<p>One</p>', ' ', 'weren’t found'],
		['words in a script', '<script>secret</script><p>x</p>', 'secret', 'weren’t found'],
		['text outside every element', 'loose text<p>x</p>', 'loose', 'can’t mark'],
	])('refuses %s', (_name, content, quote, reason) => {
		expect(findPosition(content, quote)).toEqual({ position: null, reason: expect.stringContaining(reason) });
	});
});
