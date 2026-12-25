import { describe, expect, it } from 'vitest';
import { followRename, planImport, runImport } from '../src/importer';
import { ApiError } from '../src/api';
import { newArticleNote } from '../src/article-note';
import type { Highlight, ImportState, NoteInfo } from '../src/types';

const books = new Map([
	['d1', { title: 'Dune', filename: 'dune.epub' }],
	['d2', { title: '', filename: 'Emma.epub' }],
	['d3', { title: 'Site', filename: 'WB 12 - Dune.epub' }],
]);
const FOLDERS = { booksFolder: 'Books', articlesFolder: 'Articles' };
const infos = (paths: string[]): NoteInfo[] => paths.map((path) => ({ path, wallabagId: null }));
const mark = (document: string, id: string, createdAt = 1): Highlight => ({ document, id, text: `Quote ${id}`, note: '', createdAt });
const fresh = (): ImportState => ({ historyRead: true, imported: [], wallabagQueue: [], notes: {} });

function vault(files: Record<string, string>) {
	const saves: string[] = [];
	return {
		files,
		saves,
		store: (state: ImportState) => ({
			process: async (path: string, change: (text: string) => string) => {
				files[path] = change(files[path]!);
			},
			newArticle: async (article: { id: string; title: string }, at: number) => newArticleNote(article, null, at),
			create: async (path: string, text: string) => {
				if (path in files) throw new Error('File already exists.');
				files[path] = text;
			},
			save: async () => void saves.push(JSON.stringify(state)),
		}),
	};
}

describe('planImport', () => {
	const plan = (highlights: Highlight[], state = fresh(), paths = ['Books/A - Dune.md', 'Books/Emma.md', 'Other/Dune.md']) =>
		planImport(books, highlights, state, FOLDERS, infos(paths));

	it('picks notes in the books folder only, and sorts by time', () => {
		const plans = plan([mark('d1', 'b', 2), mark('d2', 'c', 3), mark('d1', 'a', 1)]);
		expect(plans.map((p) => [p.title, p.path, p.highlights.map((h) => h.id)])).toEqual([
			['Dune', 'Books/A - Dune.md', ['a', 'b']],
			['Emma', 'Books/Emma.md', ['c']],
		]);
	});
	it('never sends an article to a book note', () => {
		expect(plan([mark('d3', 'a')])[0]).toMatchObject({ path: 'Articles/Dune.md', isNew: true });
	});
	it('explains a skip', () => {
		expect(plan([mark('d1', 'a')], fresh(), [])[0]).toMatchObject({ path: null, reason: 'No note matches this title' });
		expect(plan([mark('d1', 'a')], fresh(), ['Books/A - Dune.md', 'Books/B - Dune.md'])[0]?.reason).toContain('More than one');
		expect(plan([mark('unknown', 'a')])[0]).toMatchObject({ title: 'Unknown book (unknow)', path: null });
	});
	it('uses the remembered note while it exists', () => {
		const state = { ...fresh(), notes: { d1: 'Books/My favourite.md' } };
		expect(plan([mark('d1', 'a')], state, ['Books/My favourite.md', 'Books/Dune.md'])[0]?.path).toBe('Books/My favourite.md');
		expect(plan([mark('d1', 'a')], state, ['Books/Dune.md'])[0]?.path).toBe('Books/Dune.md');
	});
});

describe('runImport', () => {
	const run = async (state: ImportState, files: Record<string, string>, highlights: Highlight[]) => {
		const v = vault(files);
		const plans = planImport(books, highlights, state, FOLDERS, infos(Object.keys(files)));
		return { ...v, report: await runImport(plans, state, v.store(state)) };
	};

	it('adds quotes and saves after each note', async () => {
		const state = fresh();
		const { files, saves, report } = await run(
			state,
			{ 'Books/Dune.md': '## Highlights\n', 'Books/Emma.md': '## Highlights\n' },
			[mark('d1', 'a'), mark('d2', 'b')],
		);
		expect(files).toEqual({ 'Books/Dune.md': '## Highlights\n1. "Quote a"\n', 'Books/Emma.md': '## Highlights\n1. "Quote b"\n' });
		expect(saves.map((s) => (JSON.parse(s) as ImportState).imported)).toEqual([['d1:a'], ['d1:a', 'd2:b']]);
		expect(state.notes).toEqual({ d1: 'Books/Dune.md', d2: 'Books/Emma.md' });
		expect(report.results.map((r) => r.added)).toEqual([1, 1]);
	});

	it('adds a note with its quote, and ignores a note written later', async () => {
		const state = fresh();
		const files = { 'Books/Dune.md': '## Highlights\n' };
		const first = { ...mark('d1', 'a'), note: 'My note' };
		await run(state, files, [first, mark('d1', 'b', 2)]);
		const expected = '## Highlights\n1. "Quote a"\n   My note\n2. "Quote b"\n';
		expect(files['Books/Dune.md']).toBe(expected);
		await run(state, files, [{ ...first, note: 'Changed' }, { ...mark('d1', 'b', 2), note: 'Added later' }]);
		expect(files['Books/Dune.md']).toBe(expected);
	});

	it('does not add a quote you deleted from the note', async () => {
		const state = fresh();
		await run(state, { 'Books/Dune.md': '## Highlights\n' }, [mark('d1', 'a')]);
		const again = await run(state, { 'Books/Dune.md': '## Highlights\n' }, [mark('d1', 'a')]);
		expect(again.files['Books/Dune.md']).toBe('## Highlights\n');
		expect(again.report.results).toEqual([]);
	});

	it('does not add twice when the last run wrote the note but could not save', async () => {
		const files = { 'Books/Dune.md': '## Highlights\n', 'Books/Emma.md': '## Highlights\n' };
		const highlights = [mark('d1', 'a'), mark('d2', 'b')];
		const state = fresh();
		const v = vault(files);
		const broken = { ...v.store(state), save: async () => Promise.reject(new Error('disk full')) };
		const report = await runImport(planImport(books, highlights, state, FOLDERS, infos(Object.keys(files))), state, broken);
		expect(report).toMatchObject({ stopped: true, results: [{ added: 1 }] });
		expect(files['Books/Emma.md']).toBe('## Highlights\n');

		const afterRestart = fresh();
		const { report: second } = await run(afterRestart, files, highlights);
		expect(files['Books/Dune.md']).toBe('## Highlights\n1. "Quote a"\n');
		expect(second.results.map((r) => [r.added, r.alreadyThere])).toEqual([[0, 1], [1, 0]]);
		expect(afterRestart.imported).toEqual(['d1:a', 'd2:b']);
	});

	it('leaves skipped and refused notes to try again later', async () => {
		const state = fresh();
		const { files, saves, report } = await run(state, { 'Books/Dune.md': '```\nopen' }, [mark('d1', 'a'), mark('d2', 'b')]);
		expect(files['Books/Dune.md']).toBe('```\nopen');
		expect(report.results.map((r) => r.problem)).toEqual([expect.stringContaining('code block'), expect.stringContaining('No note')]);
		expect(state.imported).toEqual([]);
		expect(saves).toEqual([]);
	});

	it('goes on with the next note when one cannot be changed', async () => {
		const state = fresh();
		const files = { 'Books/Dune.md': '', 'Books/Emma.md': '## Highlights\n' };
		const good = vault(files).store(state);
		const store = {
			...good,
			process: (path: string, change: (text: string) => string) =>
				path.includes('Dune') ? Promise.reject(new Error('locked')) : good.process(path, change),
		};
		const plans = planImport(books, [mark('d1', 'a'), mark('d2', 'b')], state, FOLDERS, infos(Object.keys(files)));
		const report = await runImport(plans, state, store);
		expect(report.results.map((r) => r.added)).toEqual([0, 1]);
		expect(state.imported).toEqual(['d2:b']);
	});
});

describe('followRename', () => {
	it('follows a note and a folder', () => {
		expect(followRename({ d1: 'Books/A.md', d2: 'Books/B.md' }, 'Books/A.md', 'Read/Z.md')).toEqual({ d1: 'Read/Z.md', d2: 'Books/B.md' });
		expect(followRename({ d1: 'Books/A.md', d2: 'Booksmart/B.md' }, 'Books', 'Read')).toEqual({ d1: 'Read/A.md', d2: 'Booksmart/B.md' });
	});
	it('says when nothing changed', () => expect(followRename({ d1: 'Books/A.md' }, 'Books/B.md', 'C.md')).toBeNull());
});

describe('articles', () => {
	const shelf = new Map([
		['a1', { title: 'x', filename: 'WB 1 - Same title.epub' }],
		['a2', { title: 'x', filename: 'WB 2 - Same title.epub' }],
		['a1b', { title: 'x', filename: 'WB 1 - Same title.epub' }],
		['b1', { title: 'Same title', filename: 'book.epub' }],
	]);
	const target = (document: string, notes: NoteInfo[], folders = FOLDERS) => {
		const plan = planImport(shelf, [mark(document, 'q')], fresh(), folders, notes)[0]!;
		return [plan.path, plan.isNew, plan.reason];
	};
	const note = (path: string, wallabagId: string | null = null) => ({ path, wallabagId });

	it('finds the note by Wallabag ID, whatever its name', () => {
		expect(target('a1', [note('Articles/Same title.md', '2'), note('Elsewhere/Renamed.md', '1')])).toEqual(['Elsewhere/Renamed.md', false, '']);
	});
	it('then by name, ignoring case', () => {
		expect(target('a1', [note('Articles/same TITLE.md')])).toEqual(['Articles/same TITLE.md', false, '']);
	});
	it('creates a note with the ID in its name when another article has the same title', () => {
		expect(target('a1', [note('Articles/Same title.md', '2')])).toEqual(['Articles/Same title (WB 1).md', true, '']);
	});
	it('does not use a book note, even with the same title', () => {
		expect(target('a1', [note('Books/Same title.md')])).toEqual(['Articles/Same title.md', true, '']);
	});
	it('does not send a book to an article note', () => {
		expect(target('b1', [note('Articles/Same title.md'), note('Books/Same title.md', '1')])[0]).toBeNull();
		expect(target('b1', [note('All/Same title.md', '1')], { booksFolder: 'All', articlesFolder: 'All' })[0]).toBeNull();
		expect(target('b1', [note('All/Same title.md')], { booksFolder: 'All', articlesFolder: 'All' })[0]).toBe('All/Same title.md');
	});
	it('skips when it is unclear', () => {
		expect(target('a1', [note('Articles/A.md', '1'), note('Articles/B.md', '1')])[2]).toContain('More than one');
		expect(target('a1', [], { ...FOLDERS, articlesFolder: '' })[2]).toContain('articles folder');
	});

	it('creates two notes for two articles with one title, and one note for one article downloaded twice', async () => {
		const state = fresh();
		const v = vault({});
		const highlights = [mark('a1', 'q1', 1), mark('a2', 'q2', 2), mark('a1b', 'q3', 3)];
		const plans = planImport(shelf, highlights, state, FOLDERS, []);
		expect(plans.map((p) => p.path)).toEqual(['Articles/Same title.md', 'Articles/Same title (WB 2).md', 'Articles/Same title.md']);
		await runImport(plans, state, v.store(state));
		expect(v.files['Articles/Same title.md']).toContain('### Highlights\n\n1. "Quote q1"\n2. "Quote q3"\n\n### What');
		expect(v.files['Articles/Same title (WB 2).md']).toContain('wallabag_id: 2');
		expect(state.imported).toHaveLength(3);
	});

	it('tries again next time when Wallabag cannot be reached', async () => {
		const state = fresh();
		const v = vault({ 'Books/Emma.md': '' });
		const store = { ...v.store(state), newArticle: async () => Promise.reject(new ApiError('Couldn’t reach Wallabag.')) };
		const plans = planImport(new Map([...shelf, ...books]), [mark('a1', 'q'), mark('d2', 'b', 2)], state, FOLDERS, infos(Object.keys(v.files)));
		const report = await runImport(plans, state, store);
		expect(report.results.map((r) => [r.added, r.problem])).toEqual([[0, 'Couldn’t reach Wallabag'], [1, '']]);
		expect(state.imported).toEqual(['d2:b']);
		expect(Object.keys(v.files)).toEqual(['Books/Emma.md']);
	});

	it('creates the note when an earlier copy of the same article failed', async () => {
		const state = fresh();
		const v = vault({});
		const good = v.store(state);
		let calls = 0;
		const newArticle: typeof good.newArticle = (article, at) =>
			calls++ === 0 ? Promise.reject(new ApiError('Busy')) : good.newArticle(article, at);
		await runImport(planImport(shelf, [mark('a1', 'q1', 1), mark('a1b', 'q3', 3)], state, FOLDERS, []), state, { ...good, newArticle });
		expect(state.imported).toEqual(['a1b:q3']);
		expect(v.files['Articles/Same title.md']).toContain('1. "Quote q3"');
	});

	it('queues only article highlights, and only when asked to', async () => {
		for (const send of [true, false]) {
			const state = fresh();
			const v = vault({ 'Books/Emma.md': '' });
			const plans = planImport(new Map([...shelf, ...books]), [mark('a1', 'q'), mark('d2', 'b', 2)], state, FOLDERS, infos(Object.keys(v.files)));
			await runImport(plans, state, v.store(state), () => send);
			expect(state.wallabagQueue).toEqual(send ? ['a1:q'] : []);
			expect(state.imported).toHaveLength(2);
		}
	});
});
