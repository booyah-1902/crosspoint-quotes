import { describe, expect, it } from 'vitest';
import { findNote } from '../src/match';

const find = (title: string, ...names: string[]) => {
	const match = findNote(title, names.map((name) => `Books/${name}.md`));
	return match.path === null ? match.reason : match.path.slice(6, -3);
};

describe('findNote', () => {
	it.each([
		['1984', ['George Orwell - 1984', 'Another'], 'George Orwell - 1984'],
		['Sapiens: A Brief History', ['Yuval - Sapiens'], 'Yuval - Sapiens'],
		['The Mind of Napoléon', ['Napoléon Bonaparte - The Mind of Napoleon'], 'Napoléon Bonaparte - The Mind of Napoleon'],
		['CRIME AND PUNISHMENT', ['Dostoyevsky - Crime and Punishment (1866)'], 'Dostoyevsky - Crime and Punishment (1866)'],
		['Dune', ['Dune', 'Dune Messiah'], 'Dune'],
		['Dune', ['Frank Herbert - Dune', 'Frank Herbert - Dune Messiah'], 'Frank Herbert - Dune'],
		['Mistborn: The Final Empire', ['B - Mistborn The Final Empire', 'B - Mistborn The Well'], 'B - Mistborn The Final Empire'],
		['مقدمة ابن خلدون', ['ابن خلدون - مقدمة ابن خلدون'], 'ابن خلدون - مقدمة ابن خلدون'],
	])('%s', (title, names, expected) => expect(find(title, ...names)).toBe(expected));

	it.each([
		['two notes contain the title', 'Dune', ['Dune (old)', 'Dune (new)'], 'several'],
		['two notes have the exact title', 'Dune', ['A - Dune', 'B - Dune'], 'several'],
		['only part of a word matches', 'Art', ['The Party'], 'none'],
		['the title is empty', '', ['Dune'], 'none'],
		['the title has no letters', '!!!', ['Dune'], 'none'],
	])('skips when %s', (_why, title, names, expected) => expect(find(title, ...names)).toBe(expected));
});
