import { App, Modal } from 'obsidian';
import type { BookPreview } from './preview';

const QUOTE_LENGTH = 100;

function count(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

/** Shows what is on the server. It has no buttons that change anything. */
export class PreviewModal extends Modal {
	constructor(
		app: App,
		private readonly books: BookPreview[],
		private readonly limitReached: boolean,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.setTitle('Highlights on CrossPoint Sync');

		const total = this.books.reduce((sum, book) => sum + book.quotes.length, 0);
		contentEl.createEl('p', {
			text:
				total === 0
					? 'No highlights found. Check that sync clippings is on in the reader’s settings, then sync.'
					: `${count(total, 'highlight', 'highlights')} in ${count(this.books.length, 'book or article', 'books and articles')}. Your notes weren’t changed.`,
		});
		if (this.limitReached) {
			contentEl.createEl('p', {
				cls: 'mod-warning',
				text: 'The server returned its maximum of 5000 highlights. Older ones that were never imported may be missing.',
			});
		}

		for (const book of this.books) {
			const kind = book.isArticle ? 'Article: ' : '';
			contentEl.createEl('h4', { text: `${kind}${book.title} (${book.quotes.length})` });
			const list = contentEl.createEl('ol');
			for (const quote of book.quotes) {
				const short = quote.length > QUOTE_LENGTH ? `${quote.slice(0, QUOTE_LENGTH)}…` : quote;
				list.createEl('li', { text: short });
			}
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
