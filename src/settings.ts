import { App, normalizePath, PluginSettingTab, SecretComponent, Setting } from 'obsidian';
import type CrossPointQuotes from './main';
import type { PluginData, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
	serverUrl: 'https://sync.crosspointreader.com',
	username: '',
	passwordSecret: '',
	booksFolder: '',
};

/** Keeps only the fields we know, so nothing unexpected is saved back to data.json. */
export function readData(data: unknown): PluginData {
	const saved = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
	const text = (key: keyof Settings): string => {
		const value = saved[key];
		return typeof value === 'string' ? value : DEFAULT_SETTINGS[key];
	};
	const imported = Array.isArray(saved.imported) ? saved.imported.filter((id) => typeof id === 'string') : null;
	const notes = typeof saved.notes === 'object' && saved.notes !== null ? Object.entries(saved.notes) : [];
	return {
		serverUrl: text('serverUrl'),
		username: text('username'),
		passwordSecret: text('passwordSecret'),
		booksFolder: text('booksFolder'),
		// Without a usable list, the history has to be read again.
		historyRead: saved.historyRead === true && imported !== null,
		imported: imported ?? [],
		notes: Object.fromEntries(notes.filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
	};
}

export class QuotesSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: CrossPointQuotes,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const settings = this.plugin.data;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Server')
			.setDesc('Change this only if you run your own CrossPoint Sync server.')
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SETTINGS.serverUrl)
					.setValue(settings.serverUrl)
					.onChange(async (value) => {
						settings.serverUrl = value.trim() || DEFAULT_SETTINGS.serverUrl;
						await this.plugin.save();
					}),
			);

		new Setting(containerEl)
			.setName('Username')
			.setDesc('Your CrossPoint Sync username.')
			.addText((text) =>
				text.setValue(settings.username).onChange(async (value) => {
					settings.username = value.trim();
					await this.plugin.save();
				}),
			);

		new Setting(containerEl)
			.setName('Password')
			.setDesc('Choose or create a secret that holds your CrossPoint Sync password. It stays on this device.')
			.addComponent((el) =>
				new SecretComponent(this.app, el).setValue(settings.passwordSecret).onChange(async (name) => {
					settings.passwordSecret = name ?? '';
					await this.plugin.save();
				}),
			);

		new Setting(containerEl)
			.setName('Books folder')
			.setDesc('The folder with your book notes. Quotes are only added to notes that already exist.')
			.addText((text) =>
				text
					.setPlaceholder('Goodreads')
					.setValue(settings.booksFolder)
					.onChange(async (value) => {
						settings.booksFolder = value.trim() ? normalizePath(value.trim()) : '';
						await this.plugin.save();
					}),
			);
	}
}
