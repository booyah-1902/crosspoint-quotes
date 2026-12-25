import { ApiError } from './api';
import { articleFrom } from './article-note';
import { keyOf } from './history';
import { compact, findPosition } from './position';
import type { Book, Highlight, ImportState } from './types';
import type { Wallabag } from './wallabag';

/** Wallabag refuses longer quotes. */
const MAX_QUOTE = 10_000;

export interface SendReport {
	sent: number;
	/** Highlights that won't be sent, and why. */
	skipped: { title: string; reason: string }[];
	/** Why sending stopped early. The rest is tried next time. */
	problem: string;
}

/**
 * Sends the waiting highlights to Wallabag. Each one leaves the queue once it is sent,
 * already there, or impossible to place, so one you delete in Wallabag never comes back.
 */
export async function sendQueued(
	books: Map<string, Book>,
	highlights: Highlight[],
	state: ImportState,
	wallabag: Wallabag,
	save: () => Promise<void>,
): Promise<SendReport> {
	const report: SendReport = { sent: 0, skipped: [], problem: '' };
	/** False once the switch is turned off, because that empties the queue. */
	const stillWaiting = (highlight: Highlight) => state.wallabagQueue.includes(keyOf(highlight));
	const done = async (highlight: Highlight) => {
		const key = keyOf(highlight);
		state.wallabagQueue = state.wallabagQueue.filter((item) => item !== key);
		await save();
	};

	const queued = new Set(state.wallabagQueue);
	const articleOf = ({ document }: Highlight) => articleFrom(books.get(document)?.filename ?? '');
	const waiting = highlights.filter((highlight) => queued.has(keyOf(highlight)) && articleOf(highlight));
	// Deleted on the reader since, or no longer an article: don't send it any more.
	const known = new Set(waiting.map(keyOf));
	state.wallabagQueue = state.wallabagQueue.filter((key) => known.has(key));

	const articles = new Map<string, { title: string; items: Highlight[] }>();
	for (const highlight of waiting) {
		const article = articleOf(highlight)!;
		const group = articles.get(article.id) ?? { title: article.title, items: [] };
		group.items.push(highlight);
		articles.set(article.id, group);
	}

	try {
		for (const [id, { title, items }] of articles) {
			const skip = async (highlight: Highlight, reason: string) => {
				report.skipped.push({ title, reason });
				await done(highlight);
			};
			if (!items.some(stillWaiting)) continue;
			const entry = await wallabag.entry(id);
			if (!entry) {
				for (const highlight of items) await skip(highlight, 'the article was deleted from Wallabag');
				continue;
			}
			const content = typeof entry.content === 'string' ? entry.content : '';
			const present = new Set((await wallabag.quotes(id)).map(compact));
			for (const highlight of items) {
				if (!stillWaiting(highlight)) continue;
				const quote = highlight.text.trim();
				if (present.has(compact(quote))) {
					await done(highlight);
					continue;
				}
				if (quote.length > MAX_QUOTE) {
					await skip(highlight, 'it is too long for Wallabag');
					continue;
				}
				const found = findPosition(content, quote);
				if (!found.position) {
					await skip(highlight, found.reason);
					continue;
				}
				if (!(await wallabag.addHighlight(id, quote, found.position))) {
					await skip(highlight, 'Wallabag refused it');
					continue;
				}
				report.sent++;
				present.add(compact(quote));
				await done(highlight);
			}
		}
	} catch (error) {
		report.problem = error instanceof ApiError ? error.message : 'Sending to Wallabag stopped. It will continue next time.';
	}
	return report;
}
