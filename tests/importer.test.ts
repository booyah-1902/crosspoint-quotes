import { describe, expect, it } from 'vitest';
import { followRename, planImport, runImport } from '../src/importer';
import type { Highlight, ImportState } from '../src/types';

const books = new Map([
	['d1', { title: 'Dune', filename: 'dune.epub' }],
	['d2', { title: '', filename: 'Emma.epub' }],
	['d3', { title: 'Site', filename: 'WB 12 - Dune.epub' }],
]);
const mark = (document: string, id: string, createdAt = 1): Highlight => ({ document, id, text: `Quote ${id}`, note: '', createdAt });
const fresh = (): ImportState => ({ historyRead: true, imported: [], notes: {} });

function vault(files: Record<string, string>) {
	const saves: string[] = [];
	return {
		files,
		saves,
		store: (state: ImportState) => ({
			process: async (path: string, change: (text: string) => string) => {
				files[path] = change(files[path]!);
			},
			save: async () => void saves.push(JSON.stringify(state)),
		}),
	};
}

describe('planImport', () => {
	const plan = (highlights: Highlight[], state = fresh(), paths = ['Books/A - Dune.md', 'Books/Emma.md', 'Other/Dune.md']) =>
		planImport(books, highlights, state, 'Books', paths);

	it('picks notes in the books folder only, and sorts by time', () => {
		const plans = plan([mark('d1', 'b', 2), mark('d2', 'c', 3), mark('d1', 'a', 1)]);
		expect(plans.map((p) => [p.title, p.path, p.highlights.map((h) => h.id)])).toEqual([
			['Dune', 'Books/A - Dune.md', ['a', 'b']],
			['Emma', 'Books/Emma.md', ['c']],
		]);
	});
	it('never sends an article to a book note', () => {
		expect(plan([mark('d3', 'a')])[0]).toMatchObject({ path: null, reason: expect.stringContaining('articles') });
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
		const plans = planImport(books, highlights, state, 'Books', Object.keys(files));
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
		const report = await runImport(planImport(books, highlights, state, 'Books', Object.keys(files)), state, broken);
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
		const plans = planImport(books, [mark('d1', 'a'), mark('d2', 'b')], state, 'Books', Object.keys(files));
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
