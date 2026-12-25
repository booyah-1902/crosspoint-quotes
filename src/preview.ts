import type { Book, Highlight } from './types';

export interface BookPreview {
	title: string;
	isArticle: boolean;
	/** Oldest first, each on one line. */
	quotes: string[];
}

/** Wallabag downloads are named "WB <id> - <title>.epub". */
export function articleFrom(filename: string): { id: string; title: string } | null {
	const match = /^WB (\d+) - (.+)\.epub$/i.exec(filename);
	return match ? { id: match[1]!, title: match[2]!.trim() } : null;
}

function titleOf(document: string, book: Book | undefined): string {
	const article = articleFrom(book?.filename ?? '');
	if (article) return article.title;
	const stem = (book?.filename ?? '').replace(/(.)\.[^.]*$/, '$1');
	return book?.title.trim() || stem.trim() || `Unknown book (${document.slice(0, 6)})`;
}

/** Groups highlights by book, oldest first, in the order highlights.py uses. */
export function groupByBook(books: Map<string, Book>, highlights: Highlight[]): BookPreview[] {
	const groups = new Map<string, BookPreview>();
	for (const highlight of [...highlights].sort((a, b) => a.createdAt - b.createdAt)) {
		let group = groups.get(highlight.document);
		if (!group) {
			const book = books.get(highlight.document);
			group = {
				title: titleOf(highlight.document, book),
				isArticle: articleFrom(book?.filename ?? '') !== null,
				quotes: [],
			};
			groups.set(highlight.document, group);
		}
		group.quotes.push(highlight.text.trim().replace(/\s+/g, ' '));
	}
	return [...groups.values()];
}
