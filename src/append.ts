/** Numbers above this are taken for years, not for a list. */
const MAX_NUMBER = 999;

interface Line {
	text: string;
	/** The line's own ending: "\n", "\r\n", or "" at the end of the file. */
	eol: string;
}

export interface Quote {
	text: string;
	/** Your note on the highlight, or an empty text. */
	note: string;
}

export interface AppendResult {
	text: string;
	added: number;
	/** Quotes that were already in the section. */
	alreadyThere: number;
}

function splitLines(text: string): Line[] {
	const lines: Line[] = [];
	for (const match of text.matchAll(/([^\n]*?)(\r?\n|$)/g)) {
		if (match[0] === '') break;
		lines.push({ text: match[1]!, eol: match[2]! });
	}
	return lines;
}

/** Marks lines inside properties or a code block. Returns null when a code block is never closed. */
function findProtected(lines: Line[]): boolean[] | null {
	const result = lines.map(() => false);
	let start = 0;
	if (/^\uFEFF?---\s*$/.test(lines[0]?.text ?? '')) {
		const close = lines.findIndex((line, i) => i > 0 && /^---\s*$/.test(line.text));
		if (close > 0) {
			start = close + 1;
			result.fill(true, 0, start);
		}
	}
	let fence = '';
	for (let i = start; i < lines.length; i++) {
		const { text } = lines[i]!;
		if (fence) {
			result[i] = true;
			const close = /^\s*(`{3,}|~{3,})\s*$/.exec(text)?.[1];
			if (close && close[0] === fence[0] && close.length >= fence.length) fence = '';
			continue;
		}
		const open = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}(?=[^`]*$)|~{3,})/.exec(text)?.[1];
		if (open) {
			result[i] = true;
			fence = open;
		}
	}
	return fence ? null : result;
}

const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ');

/** For comparing quotes: ignores the number, spacing and the quote marks around the text. */
function bare(line: string): string {
	return oneLine(line)
		.replace(/[“”]/g, '"')
		.replace(/[‘’]/g, "'")
		.replace(/^["'\s]+|["'\s]+$/g, '');
}

/**
 * Puts a note on one line. A backslash is added when its first characters would
 * otherwise turn into a heading, a ruler, a code block or an empty list number.
 */
function noteLine(note: string): string {
	return oneLine(note)
		.replace(/^(?=#{1,6}(\s|$)|`{3}|~{3}|[-=*_\s]+$)/, '\\')
		.replace(/^(\d+)([.)])$/, '$1\\$2');
}

const isBlank = (line: Line) => line.text.trim() === '';
const isEmptyNumber = (line: Line) => /^\s*\d+\.\s*$/.test(line.text);

/** True when a numbered line can follow directly without joining the paragraph above it. */
function continuesList(section: Line[]): boolean {
	let first = section.length - 1;
	while (first > 0 && !isBlank(section[first - 1]!)) first--;
	return first < 0 || /^\s*(\d+[.)]|[-*+])\s/.test(section[first]!.text);
}

/**
 * Adds quotes to the end of a note's Highlights section, as `4. "Quote"`.
 * Every existing line stays, except the empty numbers at the very end of the section.
 * A quote's note goes on an indented line under it, only at the moment the quote is added.
 * Returns null, meaning "don't touch this note", when a code block is never closed.
 */
export function appendQuotes(text: string, quotes: Quote[]): AppendResult | null {
	const lines = splitLines(text);
	const isProtected = findProtected(lines);
	if (!isProtected) return null;

	const heading = lines.findIndex((line, i) => !isProtected[i] && /^#{1,6}\s+Highlights\s*$/.test(line.text));
	const level = heading < 0 ? 0 : /^#+/.exec(lines[heading]!.text)![0].length;
	let end = lines.length;
	if (heading >= 0) {
		const nextHeading = new RegExp(`^#{1,${level}}\\s`);
		const next = lines.findIndex((line, i) => i > heading && !isProtected[i] && nextHeading.test(line.text));
		if (next >= 0) end = next;
	}
	const start = heading < 0 ? end : heading + 1;

	// Leave out what is already in the section, and repeats within this batch.
	// Only numbered lines count as quotes, so your own text never hides one.
	const numbered = lines.slice(start, end).filter((line) => /^\d+\.\s/.test(line.text));
	const present = new Set(numbered.map((line) => bare(line.text.replace(/^\d+\.\s*/, ''))));
	const fresh: Quote[] = [];
	let alreadyThere = 0;
	for (const quote of quotes) {
		const key = bare(quote.text);
		if (key ? present.has(key) : !quote.note.trim()) {
			if (key) alreadyThere++;
			continue;
		}
		present.add(key);
		fresh.push(quote);
	}
	if (fresh.length === 0) return { text, added: 0, alreadyThere };

	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const line = (content: string): Line => ({ text: content, eol });

	// The template's blanks: empty numbers with nothing but blank lines after them.
	let contentEnd = end;
	while (contentEnd > start && (isBlank(lines[contentEnd - 1]!) || isEmptyNumber(lines[contentEnd - 1]!))) contentEnd--;
	const tail = lines.slice(contentEnd, end);
	const firstEmpty = tail.findIndex(isEmptyNumber);
	const blanksBefore = firstEmpty < 0 ? [] : tail.slice(0, firstEmpty);
	const blanksAfter = tail.slice(blanksBefore.length).filter((item) => !isEmptyNumber(item));

	const before = [...lines.slice(0, contentEnd), ...blanksBefore];
	let last = 0;
	for (let i = start; i < contentEnd; i++) {
		const number = isProtected[i] ? undefined : /^(\d+)\./.exec(lines[i]!.text)?.[1];
		if (number && Number(number) <= MAX_NUMBER) last = Math.max(last, Number(number));
	}

	const added: Line[] = [];
	if (heading < 0) {
		if (before.length > 0 && !isBlank(before[before.length - 1]!)) added.push(line(''));
		added.push(line('## Highlights'));
	} else if (blanksBefore.length === 0 && !continuesList(lines.slice(start, contentEnd))) {
		added.push(line(''));
	}
	for (const quote of fresh) {
		const marker = `${++last}. `;
		added.push(line(`${marker}"${oneLine(quote.text)}"`));
		const note = noteLine(quote.note);
		// Indented as far as the quote's text, so it belongs to the same list item.
		if (note) added.push(line(' '.repeat(marker.length) + note));
	}
	if (end < lines.length && blanksAfter.length === 0) added.push(line(''));

	// The file keeps its own last line ending, or keeps having none.
	const result = [...before, ...added, ...blanksAfter, ...lines.slice(end)];
	for (const item of result.slice(0, -1)) item.eol ||= eol;
	result[result.length - 1]!.eol = /\r?\n$/.exec(text)?.[0] ?? '';
	return { text: result.map((item) => item.text + item.eol).join(''), added: fresh.length, alreadyThere };
}
