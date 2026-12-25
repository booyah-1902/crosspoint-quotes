import { Notice, Plugin, requestUrl } from 'obsidian';
import { ApiError, fetchHighlights, type Http } from './api';
import { groupByBook } from './preview';
import { PreviewModal } from './preview-modal';
import { QuotesSettingTab, readSettings } from './settings';
import type { Settings } from './types';

const http: Http = async (url, headers) => {
	const response = await requestUrl({ url, headers, throw: false });
	let json: unknown = null;
	try {
		json = response.json;
	} catch {
		// Not JSON, for example an error page. The caller reports it.
	}
	const lowerCase = Object.entries(response.headers).map(([name, value]) => [name.toLowerCase(), value] as const);
	return { status: response.status, json, headers: Object.fromEntries(lowerCase) };
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export default class CrossPointQuotes extends Plugin {
	settings!: Settings;
	private busy = false;

	async onload(): Promise<void> {
		this.settings = readSettings(await this.loadData());
		this.addSettingTab(new QuotesSettingTab(this.app, this));
		this.addCommand({ id: 'preview', name: 'Preview highlights', callback: () => void this.preview() });
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** Shows the highlights on the server. Reads nothing from the vault and changes nothing in it. */
	async preview(): Promise<void> {
		if (this.busy) {
			new Notice('Already checking for highlights.');
			return;
		}
		const { username, passwordSecret } = this.settings;
		const password = passwordSecret ? this.app.secretStorage.getSecret(passwordSecret) : null;
		if (!username || !password) {
			new Notice('Add your CrossPoint Sync username and password in the plugin’s settings.');
			return;
		}

		this.busy = true;
		try {
			const { books, highlights, limitReached } = await fetchHighlights(this.settings, password, http, sleep);
			new PreviewModal(this.app, groupByBook(books, highlights), limitReached).open();
		} catch (error) {
			new Notice(error instanceof ApiError ? error.message : 'Something went wrong. Nothing was changed.');
		} finally {
			this.busy = false;
		}
	}
}
