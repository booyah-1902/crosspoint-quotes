import type { Highlight } from './types';

/** IDs this long are random, so the same one can't belong to two highlights. */
const UNIQUE_ID_LENGTH = 16;

export const keyOf = (highlight: Highlight) => `${highlight.document}:${highlight.id}`;

/** Reads the script's imported.json. Returns null when it isn't a list of "document:id". */
export function parseHistory(text: string): string[] | null {
	let data: unknown;
	try {
		data = JSON.parse(text.replace(/^\uFEFF/, ''));
	} catch {
		return null;
	}
	if (!Array.isArray(data)) return null;
	const valid = data.every((item): item is string => typeof item === 'string' && /^[^:]+:.+$/.test(item));
	return valid ? data : null;
}

/** Adds IDs to the list, without repeats. Never removes one. */
export function addIds(imported: string[], ids: string[]): string[] {
	return [...new Set([...imported, ...ids])];
}

/**
 * Leaves out highlights that were already imported.
 * When the server merges two copies of a book, a highlight keeps its ID but gets
 * another document, so a long ID counts on its own.
 */
export function onlyNew(highlights: Highlight[], imported: string[]): Highlight[] {
	const keys = new Set(imported);
	const ids = new Set(imported.map((key) => key.slice(key.indexOf(':') + 1)));
	return highlights.filter(
		(highlight) => !keys.has(keyOf(highlight)) && !(highlight.id.length >= UNIQUE_ID_LENGTH && ids.has(highlight.id)),
	);
}
