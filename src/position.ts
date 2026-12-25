/** Where a highlight is on Wallabag's page: paths inside its article element, and character counts. */
export interface Position {
	start: string;
	startOffset: number;
	end: string;
	endOffset: number;
}

export type PositionResult = { position: Position } | { position: null; reason: string };

/** Spaces and invisible characters differ between the reader and the page, so they aren't compared. */
const IGNORED = /[\s\u00ad\u200b-\u200d\u2060\ufeff]/;
const HIDDEN = 'script, style, noscript, template';

/** A text without spaces, for comparing quotes. */
export const compact = (text: string) => [...text].filter((char) => !IGNORED.test(char)).join('');

/**
 * The element a position is counted from. Wallabag rebuilds the inside of code blocks,
 * and adds a span for every highlight, so neither can be part of a path.
 */
function containerOf(node: Node, root: Element): Element | null {
	let container = node.parentElement;
	for (let el = container; el && el !== root; el = el.parentElement) {
		if (el.tagName === 'SPAN') container = el.parentElement;
		if (el.tagName === 'PRE') container = el;
	}
	return container === root ? null : container;
}

function pathOf(element: Element, root: Element): string {
	let path = '';
	for (let el = element; el !== root; el = el.parentElement!) {
		const same = Array.from(el.parentElement!.children).filter((sibling) => sibling.tagName === el.tagName);
		path = `/${el.tagName.toLowerCase()}[${same.indexOf(el) + 1}]${path}`;
	}
	return path;
}

/** Finds the one place where a quote appears in an article. Doesn't guess when there are more. */
export function findPosition(content: string, quote: string): PositionResult {
	// The same elements around the content as on Wallabag's page. Nothing in it runs or loads.
	const page = new DOMParser().parseFromString(`<div><article>${content}</article></div>`, 'text/html');
	const root = page.querySelector('article')!;

	const nodes: Text[] = [];
	const walker = page.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) nodes.push(walker.currentNode as Text);

	let text = '';
	const places: { node: Text; offset: number }[] = [];
	for (const node of nodes) {
		if (node.parentElement?.closest(HIDDEN)) continue;
		for (let offset = 0; offset < node.data.length; offset++) {
			const char = node.data[offset]!;
			if (IGNORED.test(char)) continue;
			text += char;
			places.push({ node, offset });
		}
	}

	const wanted = compact(quote);
	const at = wanted ? text.indexOf(wanted) : -1;
	if (at < 0) return { position: null, reason: 'its words weren’t found in the article' };
	if (text.indexOf(wanted, at + 1) >= 0) return { position: null, reason: 'its words appear more than once in the article' };

	const locate = ({ node, offset }: { node: Text; offset: number }) => {
		const container = containerOf(node, root);
		if (!container) return null;
		let before = 0;
		for (const other of nodes) {
			if (other === node) break;
			if (container.contains(other)) before += other.data.length;
		}
		return { path: pathOf(container, root), offset: before + offset };
	};
	const start = locate(places[at]!);
	const end = locate(places[at + wanted.length - 1]!);
	if (!start || !end) return { position: null, reason: 'Wallabag can’t mark this part of the article' };
	return { position: { start: start.path, startOffset: start.offset, end: end.path, endOffset: end.offset + 1 } };
}
