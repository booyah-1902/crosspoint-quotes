import { ApiError } from './api';
import { appendQuotes, type AppendResult } from './append';
import { articleFrom, noteName, type Article } from './article-note';
import { addIds, keyOf, onlyNew } from './history';
import { findNote } from './match';
import type { Book, Highlight, ImportState, NoteInfo } from './types';

/** The new highlights of one book, and the note they belong to. */
export interface BookPlan {
	document: string;
	title: string;
	highlights: Highlight[];
	/** Set for a Wallabag article. */
	article: Article | null;
	/** The note's path, or null when the book is skipped. */
	path: string | null;
	/** True when the note doesn't exist yet. Only article notes are created. */
	isNew: boolean;
	/** False when the note's name only contains the title, so it could be another book. */
	certain: boolean;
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
	/** The text of a new article note, without quotes. */
	newArticle(article: Article, highlightedAt: number): Promise<string>;
	/** Creates a note. Fails when it already exists. */
	create(path: string, text: string): Promise<void>;
	/** Saves the import state. */
	save(): Promise<void>;
}

function inFolder(path: string, folder: string): boolean {
	return folder === '/' || path.startsWith(`${folder}/`);
}

const nameOf = (path: string) => path.replace(/^.*\//, '').replace(/\.md$/i, '').toLowerCase();

/** Finds an article's note by its Wallabag ID, then by name. Otherwise picks the path for a new one. */
function findArticleNote(article: Article, folder: string, notes: NoteInfo[]): Pick<BookPlan, 'path' | 'isNew' | 'reason'> {
	const sameId = notes.filter((note) => note.wallabagId === article.id);
	const inArticles = sameId.filter((note) => inFolder(note.path, folder));
	const hits = inArticles.length > 0 ? inArticles : sameId;
	if (hits.length === 1) return { path: hits[0]!.path, isNew: false, reason: '' };
	if (hits.length > 1) return { path: null, isNew: false, reason: 'More than one note has this article’s Wallabag ID' };
	if (!folder) return { path: null, isNew: false, reason: 'Add an articles folder in the plugin’s settings' };

	const name = noteName(article);
	const sameName = notes.filter(
		(note) => inFolder(note.path, folder) && [name, article.title].some((n) => n.toLowerCase() === nameOf(note.path)),
	);
	const withoutId = sameName.filter((note) => note.wallabagId === null);
	if (withoutId.length === 1) return { path: withoutId[0]!.path, isNew: false, reason: '' };
	if (withoutId.length > 1) return { path: null, isNew: false, reason: 'More than one note has this article’s title' };

	// A note with this name belongs to another article.
	const path = `${folder === '/' ? '' : `${folder}/`}${name}${sameName.length > 0 ? ` (WB ${article.id})` : ''}.md`;
	if (notes.some((note) => note.path.toLowerCase() === path.toLowerCase())) {
		return { path: null, isNew: false, reason: 'Another note already uses the name for this article' };
	}
	return { path, isNew: true, reason: '' };
}

/** Decides which note each new highlight goes to. Changes nothing. */
export function planImport(
	books: Map<string, Book>,
	highlights: Highlight[],
	state: ImportState,
	folders: { booksFolder: string; articlesFolder: string },
	allNotes: NoteInfo[],
): BookPlan[] {
	const groups = new Map<string, Highlight[]>();
	for (const highlight of onlyNew(highlights, state.imported).sort((a, b) => a.createdAt - b.createdAt)) {
		const group = groups.get(highlight.document);
		if (group) group.push(highlight);
		else groups.set(highlight.document, [highlight]);
	}

	const { booksFolder, articlesFolder } = folders;
	const existing = new Set(allNotes.map((note) => note.path));
	// Article notes never match as books, unless the books live inside the articles folder.
	const separate = articlesFolder !== '' && booksFolder !== articlesFolder && !inFolder(booksFolder, articlesFolder);
	const candidates = allNotes
		.filter(({ path, wallabagId }) => wallabagId === null && inFolder(path, booksFolder))
		.filter(({ path }) => !separate || !inFolder(path, articlesFolder))
		.map(({ path }) => path);
	const notes = [...allNotes];
	return [...groups].map(([document, group]): BookPlan => {
		const filename = books.get(document)?.filename ?? '';
		const article = articleFrom(filename);
		const title = article?.title ?? (books.get(document)?.title.trim() || filename.replace(/(.)\.[^.]*$/, '$1').trim());
		const plan = {
			document,
			title: title || `Unknown book (${document.slice(0, 6)})`,
			highlights: group,
			article,
			isNew: false,
			certain: true,
		};

		const remembered = state.notes[document];
		if (typeof remembered === 'string' && existing.has(remembered)) return { ...plan, path: remembered, reason: '' };

		if (article) {
			const target = findArticleNote(article, articlesFolder, notes);
			// The next article in this list must see the note this one is going to create.
			if (target.isNew) notes.push({ path: target.path!, wallabagId: article.id });
			return { ...plan, ...target };
		}

		const match = findNote(title, candidates);
		if (match.path !== null) return { ...plan, path: match.path, certain: match.exact, reason: '' };
		return {
			...plan,
			path: null,
			reason: match.reason === 'several' ? 'More than one note matches this title' : 'No note matches this title',
		};
	});
}

/** Skips uncertain matches. For imports that nobody is watching. */
export function onlyCertain(plans: BookPlan[]): BookPlan[] {
	return plans.map((plan) =>
		plan.path === null || plan.certain
			? plan
			: { ...plan, path: null, reason: 'Only part of the note’s name matches. Import it once yourself to confirm' },
	);
}

/** Adds the quotes, one note at a time, and saves what was imported after each note. */
export async function runImport(
	plans: BookPlan[],
	state: ImportState,
	store: NoteStore,
	/** Asked again for every article, because the switch can be turned off during an import. */
	sendToWallabag: () => boolean = () => false,
): Promise<ImportReport> {
	const results: BookResult[] = [];
	const toCreate = new Set(plans.filter((plan) => plan.isNew).map((plan) => plan.path));
	for (const plan of plans) {
		const result: BookResult = { plan, added: 0, alreadyThere: 0, problem: plan.reason };
		results.push(result);
		if (plan.path === null) continue;

		let outcome: AppendResult | null = null;
		try {
			if (plan.article && toCreate.has(plan.path)) {
				// The note is created with its quotes in one step, so it's never left half done.
				const text = await store.newArticle(plan.article, plan.highlights[0]!.createdAt);
				outcome = appendQuotes(text, plan.highlights);
				if (outcome) await store.create(plan.path, outcome.text);
				toCreate.delete(plan.path);
			} else {
				await store.process(plan.path, (text) => {
					outcome = appendQuotes(text, plan.highlights);
					return outcome?.text ?? text;
				});
			}
		} catch (error) {
			result.problem =
				error instanceof ApiError
					? error.message.replace(/\.$/, '')
					: 'The note couldn’t be changed. It will be tried again next time';
			continue;
		}
		const done = outcome;
		if (!done) {
			result.problem = 'The note has a code block that is never closed';
			continue;
		}
		result.added = done.added;
		result.alreadyThere = done.alreadyThere;

		const keys = plan.highlights.map(keyOf);
		state.imported = addIds(state.imported, keys);
		if (plan.article && sendToWallabag()) state.wallabagQueue = addIds(state.wallabagQueue, keys);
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
