import { appendQuotes, type AppendResult } from './append';
import { addIds, keyOf, onlyNew } from './history';
import { findNote } from './match';
import type { Book, Highlight, ImportState } from './types';

/** The new highlights of one book, and the note they belong to. */
export interface BookPlan {
	document: string;
	title: string;
	highlights: Highlight[];
	/** The note's path, or null when the book is skipped. */
	path: string | null;
	/** Why it is skipped. Empty when it isn't. */
	reason: string;
}

export interface BookResult {
	plan: BookPlan;
	added: number;
	alreadyThere: number;
	/** Why nothing was added. Empty when it worked. */
	problem: string;
}

export interface ImportReport {
	results: BookResult[];
	/** True when the list of imported highlights couldn't be saved, so the import stopped. */
	stopped: boolean;
}

export interface NoteStore {
	/** Changes one note in a single step. `change` returns the new text. */
	process(path: string, change: (text: string) => string): Promise<void>;
	/** Saves the import state. */
	save(): Promise<void>;
}

const ARTICLE = /^WB \d+ - .+\.epub$/i;

function inFolder(path: string, folder: string): boolean {
	return folder === '' || folder === '/' || path.startsWith(`${folder}/`);
}

/** Decides which note each new highlight goes to. Changes nothing. */
export function planImport(
	books: Map<string, Book>,
	highlights: Highlight[],
	state: ImportState,
	booksFolder: string,
	allPaths: string[],
): BookPlan[] {
	const groups = new Map<string, Highlight[]>();
	for (const highlight of onlyNew(highlights, state.imported).sort((a, b) => a.createdAt - b.createdAt)) {
		const group = groups.get(highlight.document);
		if (group) group.push(highlight);
		else groups.set(highlight.document, [highlight]);
	}

	const existing = new Set(allPaths);
	const candidates = allPaths.filter((path) => inFolder(path, booksFolder));
	return [...groups].map(([document, group]): BookPlan => {
		const filename = books.get(document)?.filename ?? '';
		const title = books.get(document)?.title.trim() || filename.replace(/(.)\.[^.]*$/, '$1').trim();
		const plan = { document, title: title || `Unknown book (${document.slice(0, 6)})`, highlights: group };

		if (ARTICLE.test(filename)) {
			return { ...plan, title: filename.slice(0, -5), path: null, reason: 'Wallabag articles come in a later version' };
		}
		const remembered = state.notes[document];
		if (typeof remembered === 'string' && existing.has(remembered)) return { ...plan, path: remembered, reason: '' };

		const match = findNote(title, candidates);
		if (match.path !== null) return { ...plan, path: match.path, reason: '' };
		return {
			...plan,
			path: null,
			reason: match.reason === 'several' ? 'More than one note matches this title' : 'No note matches this title',
		};
	});
}

/** Adds the quotes, one note at a time, and saves what was imported after each note. */
export async function runImport(plans: BookPlan[], state: ImportState, store: NoteStore): Promise<ImportReport> {
	const results: BookResult[] = [];
	for (const plan of plans) {
		const result: BookResult = { plan, added: 0, alreadyThere: 0, problem: plan.reason };
		results.push(result);
		if (plan.path === null) continue;

		const quotes = plan.highlights.map((highlight) => highlight.text);
		let outcome: AppendResult | null = null;
		try {
			await store.process(plan.path, (text) => {
				outcome = appendQuotes(text, quotes);
				return outcome?.text ?? text;
			});
		} catch {
			result.problem = 'The note couldn’t be changed. It will be tried again next time';
			continue;
		}
		const done = outcome as AppendResult | null;
		if (!done) {
			result.problem = 'The note has a code block that is never closed';
			continue;
		}
		result.added = done.added;
		result.alreadyThere = done.alreadyThere;

		state.imported = addIds(state.imported, plan.highlights.map(keyOf));
		state.notes = { ...state.notes, [plan.document]: plan.path };
		try {
			await store.save();
		} catch {
			// Going on would add quotes that nobody remembers adding.
			return { results, stopped: true };
		}
	}
	return { results, stopped: false };
}

/** Follows a renamed or moved note or folder. Returns null when nothing changes. */
export function followRename(notes: Record<string, string>, from: string, to: string): Record<string, string> | null {
	let changed = false;
	const entries = Object.entries(notes).map(([document, path]): [string, string] => {
		if (path !== from && !path.startsWith(`${from}/`)) return [document, path];
		changed = true;
		return [document, to + path.slice(from.length)];
	});
	return changed ? Object.fromEntries(entries) : null;
}
