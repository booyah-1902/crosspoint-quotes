import { ApiError, type Http, type HttpResponse } from './api';
import type { Position } from './position';

export interface WallabagLogin {
	url: string;
	clientId: string;
	clientSecret: string;
	username: string;
	password: string;
}

/** What Wallabag knows about an article. Every field can be missing. */
export type Entry = Record<string, unknown>;

export function normalizeWallabagUrl(raw: string): string {
	const url = raw.trim().replace(/\/+$/, '');
	// Guessing between http and https could send the password the wrong way.
	if (!/^https?:\/\/[^/]/i.test(url)) throw new ApiError('Start the Wallabag address with http:// or https://.');
	return url;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Talks to one Wallabag server. Make a new one for each import: it signs in once,
 * keeps the token in memory only, and repeats a failed sign-in's error without asking again.
 */
export class Wallabag {
	private token: Promise<string> | null = null;

	constructor(
		private readonly login: WallabagLogin,
		private readonly http: Http,
	) {}

	/** Checks the address and the sign-in. Returns the server's version. */
	async check(): Promise<string> {
		const response = await this.send('/api/info', {});
		const { version } = isRecord(response.json) ? response.json : {};
		if (response.status !== 200 || typeof version !== 'string') {
			throw new ApiError('Something answered at the Wallabag address, but it isn’t Wallabag. Check the address and port.');
		}
		await this.signIn();
		return version;
	}

	/** Reads an article. Returns null when it was deleted from Wallabag. */
	async entry(id: string): Promise<Entry | null> {
		const response = await this.get(`/api/entries/${id}.json`);
		if (response.status === 404) return null;
		if (response.status !== 200) throw new ApiError(`Wallabag returned error ${response.status}`);
		if (!isRecord(response.json) || String(response.json.id) !== id) {
			throw new ApiError('Wallabag sent an answer this plugin doesn’t understand');
		}
		return response.json;
	}

	/** Reads the quotes that are already highlighted in an article. */
	async quotes(id: string): Promise<string[]> {
		const response = await this.get(`/api/annotations/${id}.json`);
		if (response.status !== 200) throw new ApiError(`Wallabag returned error ${response.status}`);
		const rows: unknown = isRecord(response.json) ? response.json.rows : null;
		if (!Array.isArray(rows) || !rows.every(isRecord)) {
			throw new ApiError('Wallabag sent an answer this plugin doesn’t understand');
		}
		return rows.map((row) => (typeof row.quote === 'string' ? row.quote : ''));
	}

	/** Adds a highlight to an article. Returns false when Wallabag refuses this highlight. */
	async addHighlight(id: string, quote: string, position: Position): Promise<boolean> {
		const headers = { Authorization: `Bearer ${await this.signIn()}`, 'Content-Type': 'application/json' };
		const body = JSON.stringify({ text: '', quote, ranges: [position] });
		const response = await this.send(`/api/annotations/${id}.json`, headers, body);
		if (response.status === 400) return false;
		if (response.status !== 200) throw new ApiError(`Wallabag returned error ${response.status}`);
		return true;
	}

	private async get(path: string): Promise<HttpResponse> {
		return this.send(path, { Authorization: `Bearer ${await this.signIn()}` });
	}

	private signIn(): Promise<string> {
		return (this.token ??= this.requestToken());
	}

	private async requestToken(): Promise<string> {
		const { clientId, clientSecret, username, password } = this.login;
		const form = new URLSearchParams({
			grant_type: 'password',
			client_id: clientId,
			client_secret: clientSecret,
			username,
			password,
		});
		const response = await this.send(
			'/oauth/v2/token',
			{ 'Content-Type': 'application/x-www-form-urlencoded' },
			form.toString(),
		);
		if (response.status === 400 || response.status === 401) {
			throw new ApiError('Wallabag refused the sign-in. Check the client ID, client secret, username and password');
		}
		const token = isRecord(response.json) ? response.json.access_token : null;
		if (response.status !== 200 || typeof token !== 'string') throw new ApiError('Wallabag couldn’t sign in');
		return token;
	}

	private async send(path: string, headers: Record<string, string>, body?: string): Promise<HttpResponse> {
		const url = normalizeWallabagUrl(this.login.url) + path;
		try {
			return await this.http(url, headers, body);
		} catch {
			// The original error could contain the address or the request, so it isn't shown.
			throw new ApiError('Couldn’t reach Wallabag. Check that Tailscale is on');
		}
	}
}
