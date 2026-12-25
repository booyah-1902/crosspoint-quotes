/** `exact` is false when the note's name only contains the title, or only matches the part before a colon. */
export type Match = { path: string; exact: boolean } | { path: null; reason: 'none' | 'several' };

/** Lower case, without accents or punctuation, so "Napoléon" and "napoleon" are equal. */
function plain(text: string): string {
	const letters = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
	return (letters.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).join(' ');
}

const nameOf = (path: string) => path.replace(/^.*\//, '').replace(/\.md$/i, '');

/**
 * Finds the one note for a book. Tries the full title, then the part before a colon.
 * For each, an exact name wins over a name that only contains the title.
 * A note called "Author - Title" counts as an exact match for its title.
 */
export function findNote(title: string, paths: string[]): Match {
	const notes = paths.map((path) => {
		const name = nameOf(path);
		return { path, name: plain(name), titleOnly: plain(name.replace(/^.*? - /, '')) };
	});
	const full = plain(title);
	for (const wanted of [full, plain(title.split(':')[0]!)]) {
		if (!wanted) continue;
		const exact = notes.filter((note) => note.name === wanted || note.titleOnly === wanted);
		const hits = exact.length > 0 ? exact : notes.filter((note) => ` ${note.name} `.includes(` ${wanted} `));
		if (hits.length === 1) return { path: hits[0]!.path, exact: exact.length > 0 && wanted === full };
		if (hits.length > 1) return { path: null, reason: 'several' };
	}
	return { path: null, reason: 'none' };
}
