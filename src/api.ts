// Request, retry and address handling adapted from obsidian-crosspoint-sync,
// MIT, Copyright (c) 2026 Andrei Bocan. See THIRD_PARTY_NOTICES.md.
import { md5 } from './md5';
import type { Book, Highlight, Settings } from './types';

/** The server never returns more than this, and doesn't say when it left some out. */
export const SERVER_LIMIT = 5000;

const MAX_RETRIES = 4;
const MAX_WAIT_SECONDS = 60;

export interface HttpResponse {
	status: number;
	/** The parsed body, or null when it isn't JSON. */
	json: unknown;
	/** Header names in lower case. */
	headers: Record<string, string>;
}

/** Sends a GET request, or a POST request when there is a body. Throws only when there is no answer at all. */
export type Http = (url: string, headers: Record<string, string>, body?: string) => Promise<HttpResponse>;
export type Sleep = (ms: number) => Promise<void>;

/** An error whose message is safe and useful to show. It never contains a password or its MD5. */
export class ApiError extends Error {}

export interface FetchResult {
	books: Map<string, Book>;
	highlights: Highlight[];
	/** True when the server's limit was reached, so older highlights may be missing. */
	limitReached: boolean;
}

export function normalizeServerUrl(raw: string): string {
	const url = raw.trim();
	if (!url) return '';
	return (/^https?:\/\//i.test(url) ? url : `https://${url}`).replace(/\/+$/, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unexpected(): ApiError {
	return new ApiError('CrossPoint Sync sent an answer this plugin doesn’t understand. Nothing was changed.');
}

function itemsOf(body: unknown): { items: Record<string, unknown>[]; next: unknown } {
	if (!isRecord(body) || !Array.isArray(body.items)) throw unexpected();
	const items: unknown[] = body.items;
	if (!items.every(isRecord)) throw unexpected();
	return { items, next: body.next };
}

/** Reads every book and highlight from CrossPoint Sync. Never sends anything but the sign-in. */
export async function fetchHighlights(
	settings: Settings,
	password: string,
	http: Http,
	sleep: Sleep,
): Promise<FetchResult> {
	const base = normalizeServerUrl(settings.serverUrl);
	const headers = { 'x-auth-user': settings.username, 'x-auth-key': md5(password) };

	async function get(path: string): Promise<unknown> {
		for (let attempt = 0; ; attempt++) {
			let response: HttpResponse;
			try {
				response = await http(base + path, headers);
			} catch {
				throw new ApiError('Couldn’t reach CrossPoint Sync. Check your connection and the server address.');
			}
			if (response.status === 429) {
				if (attempt >= MAX_RETRIES) throw new ApiError('CrossPoint Sync is busy. Try again in a few minutes.');
				const asked = Number(response.headers['retry-after']);
				const seconds = Number.isFinite(asked) && asked > 0 ? asked : 2 ** attempt;
				await sleep(Math.min(seconds, MAX_WAIT_SECONDS) * 1000);
				continue;
			}
			if (response.status === 401) {
				throw new ApiError('CrossPoint Sync refused the sign-in. Check your username and password.');
			}
			if (response.status === 404) {
				throw new ApiError('No CrossPoint Sync server at this address. Check the server setting.');
			}
			if (response.status !== 200) throw new ApiError(`CrossPoint Sync returned error ${response.status}.`);
			return response.json;
		}
	}

	const books = new Map<string, Book>();
	const seen = new Set<string>();
	for (let cursor = ''; ; ) {
		const page = itemsOf(await get('/api/v1/documents' + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '')));
		for (const item of page.items) {
			if (typeof item.document !== 'string') throw unexpected();
			books.set(item.document, {
				title: typeof item.title === 'string' ? item.title : '',
				filename: typeof item.filename === 'string' ? item.filename : '',
			});
		}
		if (page.next === null || page.next === undefined || page.next === '') break;
		// A repeated cursor would loop forever.
		if (typeof page.next !== 'string' || seen.has(page.next)) throw unexpected();
		cursor = page.next;
		seen.add(cursor);
	}

	const { items } = itemsOf(await get('/api/v1/clippings'));
	const highlights = items.map((item): Highlight => {
		const { document, id, text, created_at: createdAt } = item;
		if (
			typeof document !== 'string' ||
			typeof id !== 'string' ||
			typeof text !== 'string' ||
			typeof createdAt !== 'number'
		) {
			throw unexpected();
		}
		return { document, id, text, note: typeof item.note === 'string' ? item.note : '', createdAt };
	});

	return { books, highlights, limitReached: highlights.length >= SERVER_LIMIT };
}
