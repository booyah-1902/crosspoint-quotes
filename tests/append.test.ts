import { describe, expect, it } from 'vitest';
import { appendQuotes } from '../src/append';

const add = (text: string, ...quotes: string[]) => {
	const result = appendQuotes(text, quotes);
	if (!result) throw new Error('The note was refused');
	return result;
};

/**
 * Everything before and after one place in the note must be identical.
 * At that place, only blank lines and empty numbers may be replaced.
 */
function expectOriginalKept(before: string, after: string): void {
	const old = before.split(/\r?\n/);
	const now = after.split(/\r?\n/);
	let start = 0;
	while (start < old.length && old[start] === now[start]) start++;
	let end = 0;
	while (end < old.length - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
	const replaced = old.slice(start, old.length - end);
	expect(replaced.filter((line) => !/^\s*(\d+\.\s*)?$/.test(line))).toEqual([]);
}

describe('appendQuotes', () => {
	it('fills the empty numbers of a new note', () => {
		const before = '---\nTitle: A\n---\n### Highlights\n\n1.\n2.\n3.\n\n### What I got out of it\n\n1.\n';
		expect(add(before, 'One', 'Two').text).toBe(
			'---\nTitle: A\n---\n### Highlights\n\n1. "One"\n2. "Two"\n\n### What I got out of it\n\n1.\n',
		);
	});

	it('continues after existing quotes', () => {
		expect(add('### Highlights\n1. "One"\n2. "Two"\n\n### Next', 'Three').text).toBe(
			'### Highlights\n1. "One"\n2. "Two"\n3. "Three"\n\n### Next',
		);
	});

	it('fills an empty number that has spaces after it', () => {
		expect(add('### Highlights\n\n1. "One"\n2. \n   \n### Next\n\n1. ', 'Two').text).toBe(
			'### Highlights\n\n1. "One"\n2. "Two"\n   \n### Next\n\n1. ',
		);
	});

	it('keeps your text under a quote, and adds after it', () => {
		expect(add('## Highlights\n1. "One"\nMy thought\n   - more\n2.\n', 'Two').text).toBe(
			'## Highlights\n1. "One"\nMy thought\n   - more\n2. "Two"\n',
		);
	});

	it('starts a new block after a separate paragraph, so the quote does not join it', () => {
		expect(add('## Highlights\n1. "One"\n\nMy thought\n', 'Two').text).toBe(
			'## Highlights\n1. "One"\n\nMy thought\n\n2. "Two"\n',
		);
	});

	it('leaves an empty number alone when your text is under it', () => {
		expect(add('## Highlights\n1. "One"\n2.\nMy text\n3.\n', 'Two').text).toBe(
			'## Highlights\n1. "One"\n2.\nMy text\n3. "Two"\n',
		);
	});

	it('does not take a year for a list number', () => {
		expect(add('## Highlights\n1. "One"\n2023. What a year\n', 'Two').text).toContain('\n2. "Two"');
	});

	it('ignores headings and numbers inside a code block', () => {
		const before = '```\n## Highlights\n```\n## Highlights\n1. "One"\n\n```md\n# Title\n7. x\n```\n\n## Next\n';
		expect(add(before, 'Two').text).toBe(before.replace('```\n\n## Next', '```\n\n2. "Two"\n\n## Next'));
	});

	it('ignores a comment in the properties that looks like the heading', () => {
		expect(add('---\n# Highlights\n---\nText', 'One').text).toBe('---\n# Highlights\n---\nText\n\n## Highlights\n1. "One"');
	});

	it('refuses a note with a code block that is never closed', () => {
		expect(appendQuotes('## Highlights\n```\ncode\n', ['One'])).toBeNull();
	});

	it('stays above a heading of the same or a higher level only', () => {
		expect(add('## Highlights\n### Part 1\n1. "One"\n## Next\n', 'Two').text).toBe(
			'## Highlights\n### Part 1\n1. "One"\n\n2. "Two"\n\n## Next\n',
		);
	});

	it.each([
		['', '## Highlights\n1. "One"'],
		['Text', 'Text\n\n## Highlights\n1. "One"'],
		['Text\n', 'Text\n\n## Highlights\n1. "One"\n'],
		['Text\n\n', 'Text\n\n## Highlights\n1. "One"\n'],
		['## Mine\n1.\n', '## Mine\n1.\n\n## Highlights\n1. "One"\n'],
		['## Highlights', '## Highlights\n1. "One"'],
	])('adds to %j', (before, after) => expect(add(before, 'One').text).toBe(after));

	it('keeps Windows line endings', () => {
		expect(add('## Highlights\r\n1.\r\n\r\n## Next\r\nEnd', 'One').text).toBe(
			'## Highlights\r\n1. "One"\r\n\r\n## Next\r\nEnd',
		);
		expect(add('## Highlights\r\n1. "One"', 'Two').text).toBe('## Highlights\r\n1. "One"\r\n2. "Two"');
	});

	it('puts a quote with line breaks on one line', () => {
		expect(add('## Highlights\n', ' A\nb\r\n  c ').text).toBe('## Highlights\n1. "A b c"\n');
	});

	it('does not add a quote that is already there, whatever its quote marks', () => {
		const before = '## Highlights\n1. "“Yes,” he said."\n2. It’s plain\n3.\n';
		expect(add(before, '“Yes,” he said.', "It's plain")).toEqual({ text: before, added: 0, alreadyThere: 2 });
	});

	it('still adds a quote that is only part of an existing one', () => {
		expect(add('## Highlights\n1. "One and two"\n', 'One').added).toBe(1);
	});

	it('changes nothing the second time', () => {
		const once = add('## Highlights\n\n1.\n2.\n\n## Next\n', 'One', 'Two').text;
		expect(add(once, 'One', 'Two').text).toBe(once);
	});

	it('keeps every original line in 5000 generated notes', () => {
		const parts = [
			'## Highlights', '### Highlights', '# Title', '#### Small', '1. "Quote"', '2.', '3. ', '7. Text', '2024. Year',
			'My thought', '   indented', '- item', '> note', '', '', '   ', '---', '```', '```js', '~~~', '| a | b |', '%% x %%',
		];
		let seed = 1;
		const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
		let changed = 0;
		for (let run = 0; run < 5000; run++) {
			const eol = random(4) === 0 ? '\r\n' : '\n';
			const lines = Array.from({ length: random(14) }, () => parts[random(parts.length)]!);
			const before = lines.join(eol) + (random(2) ? eol : '');
			const result = appendQuotes(before, ['New A', 'New B']);
			if (!result) continue;
			changed++;
			expectOriginalKept(before, result.text);
			if (!/^#+ Highlights/m.test(before)) expect(result.text.startsWith(before)).toBe(true);
			const count = (text: string) => text.split(/\r?\n/).filter((line) => line.trim() && !/^\s*\d+\.\s*$/.test(line)).length;
			expect(result.text).toMatch(/^\d+\. "New A"\r?\n\d+\. "New B"/m);
			expect([2, 3]).toContain(count(result.text) - count(before));
			if (eol === '\r\n' && before.includes('\r\n')) expect(result.text).not.toMatch(/[^\r]\n/);
			expect(appendQuotes(result.text, ['New A', 'New B'])?.text).toBe(result.text);
		}
		expect(changed).toBeGreaterThan(2000);
	});
});
