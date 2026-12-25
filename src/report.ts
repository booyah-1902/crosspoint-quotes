import type { BookPlan, ImportReport } from './importer';
import type { SendReport } from './sender';

const QUOTE_LENGTH = 100;

export interface Report {
	title: string;
	intro: string[];
	sections: { heading: string; detail: string; quotes: string[] }[];
}

export const LIMIT_WARNING =
	'The server returned its maximum of 5000 highlights. Older ones that were never imported may be missing.';

export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function short(text: string): string {
	const line = text.trim().replace(/\s+/g, ' ');
	return line.length > QUOTE_LENGTH ? `${line.slice(0, QUOTE_LENGTH)}…` : line;
}

export function previewReport(plans: BookPlan[], limitReached: boolean, historyMissing: boolean): Report {
	const total = plans.reduce((sum, plan) => sum + plan.highlights.length, 0);
	const intro = [
		total === 0
			? 'No new highlights.'
			: `${count(total, 'new highlight', 'new highlights')} in ${count(plans.length, 'book or article', 'books and articles')}. Your notes weren’t changed.`,
	];
	if (historyMissing) intro.push('There is no imported.json in the plugin’s folder, so every highlight is shown as new.');
	if (limitReached) intro.push(LIMIT_WARNING);
	return {
		title: 'New highlights',
		intro,
		sections: plans.map((plan) => ({
			heading: `${plan.article ? 'Article: ' : ''}${plan.title} (${plan.highlights.length})`,
			detail: plan.path === null ? `Skipped: ${plan.reason}.` : `Goes to${plan.isNew ? ' a new note' : ''}: ${plan.path}`,
			quotes: plan.highlights.map(({ text, note }) => short(text) + (note.trim() ? ` (note: ${short(note)})` : '')),
		})),
	};
}

/** One line about the quotes added, or an empty text when nothing was added. */
export function addedMessage({ results }: ImportReport): string {
	const changed = results.filter((result) => result.added > 0);
	const added = changed.reduce((sum, result) => sum + result.added, 0);
	if (added === 0) return '';
	const names = changed.slice(0, 3).map((result) => result.plan.title);
	if (changed.length > 3) names.push(`${changed.length - 3} more`);
	return `Added ${count(added, 'quote', 'quotes')} to ${names.join(', ')}.`;
}

/** True when something was left out, so one line isn't enough. */
export function needsWindow({ results, stopped }: ImportReport, limitReached: boolean, send: SendReport | null): boolean {
	return stopped || limitReached || results.some((result) => result.problem) || (send !== null && (send.skipped.length > 0 || send.problem !== ''));
}

/** What happened with Wallabag. Empty when there was nothing to send. */
export function sendLines(report: SendReport | null): string[] {
	if (!report) return [];
	const lines = report.skipped.map(({ title, reason }) => `A highlight in “${title}” wasn’t sent to Wallabag: ${reason}.`);
	if (report.sent > 0) lines.unshift(`${count(report.sent, 'highlight', 'highlights')} sent to Wallabag.`);
	if (report.problem) lines.push(`Not everything was sent to Wallabag: ${report.problem.replace(/\.$/, '')}. It will be tried again.`);
	return lines;
}

export function importReport({ results, stopped }: ImportReport, limitReached: boolean, send: SendReport | null = null): Report {
	const added = results.reduce((sum, result) => sum + result.added, 0);
	const intro = [added === 0 ? 'No quotes were added.' : `${count(added, 'quote', 'quotes')} added.`];
	if (stopped) {
		intro.push('The import stopped, because the list of imported highlights couldn’t be saved. Run it again to continue.');
	}
	intro.push(...sendLines(send));
	if (limitReached) intro.push(LIMIT_WARNING);
	return {
		title: 'Import finished',
		intro,
		sections: results.map(({ plan, added: n, alreadyThere, problem }) => {
			const done = [`${n} added to ${plan.path ?? ''}`];
			if (alreadyThere > 0) done.push(`${alreadyThere} already there`);
			return { heading: plan.title, detail: problem ? `Skipped: ${problem}.` : `${done.join(', ')}.`, quotes: [] };
		}),
	};
}
