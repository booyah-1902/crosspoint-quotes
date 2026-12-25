import type { Entry } from './wallabag';

export interface Article {
	id: string;
	title: string;
}

/** Wallabag downloads are named "WB <id> - <title>.epub". */
export function articleFrom(filename: string): Article | null {
	const match = /^WB (\d+) - (.+)\.epub$/i.exec(filename);
	return match ? { id: match[1]!, title: match[2]!.trim() } : null;
}

/** A file name that works on every system and in links. */
export function noteName({ id, title }: Article): string {
	const clean = title
		.replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const short = [...clean].slice(0, 120).join('').replace(/^\.+|[.\s]+$/g, '');
	const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(short);
	return short && !reserved ? short : `Article ${id}`;
}

/** Reads wallabag_id from a note's properties. */
export function readWallabagId(text: string): string | null {
	const properties = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
	return /^wallabag_id:\s*["']?(\d+)/m.exec(properties)?.[1] ?? null;
}

const asText = (value: unknown) => (typeof value === 'string' ? value : '');

/** JSON text is also valid in YAML, so any title is safe as a property. */
const quoted = (value: string) => JSON.stringify(value);

function localDate(time: number): string {
	const date = new Date(time > 1e11 ? time : time * 1000);
	if (date.getTime() < 1.6e12) return ''; // the reader's clock wasn't set
	const two = (n: number) => String(n).padStart(2, '0');
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The article template from highlights.py. `entry` is null when Wallabag no longer has the article. */
export function newArticleNote(article: Article, entry: Entry | null, highlightedAt: number): string {
	const cover = asText(entry?.preview_picture);
	const authors = Array.isArray(entry?.published_by) ? entry.published_by.map(asText).filter(Boolean) : [];
	const author = authors.join(', ') || asText(entry?.domain_name);
	const image = /^https?:\/\//i.test(cover) ? `![cover|150](${cover.replace(/\s/g, '%20').replace(/\)/g, '%29')})\n` : '';
	return `---
tagz: "[[Articles]]"
Title: ${quoted(asText(entry?.title) || article.title)}
Author: ${quoted(author)}
Rating /5:
Status: Read
Date Read: ${localDate(highlightedAt)}
url: ${quoted(asText(entry?.url))}
coverUrl: ${quoted(cover)}
wallabag_id: ${article.id}
---
${image}
### Summary

*"..."*

---
### Highlights

1.
2.
3.

### What I got out of it

1.
`;
}
