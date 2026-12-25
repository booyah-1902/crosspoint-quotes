import { App, normalizePath, PluginSettingTab, SecretComponent, Setting } from 'obsidian';
import { addIds } from './history';
import type CrossPointQuotes from './main';
import type { PluginData, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
	serverUrl: 'https://sync.crosspointreader.com',
	username: '',
	passwordSecret: '',
	booksFolder: '',
	articlesFolder: '',
	wallabagUrl: '',
	wallabagClientId: '',
	wallabagUsername: '',
	wallabagClientSecretSecret: '',
	wallabagPasswordSecret: '',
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
		articlesFolder: text('articlesFolder'),
		wallabagUrl: text('wallabagUrl'),
		wallabagClientId: text('wallabagClientId'),
		wallabagUsername: text('wallabagUsername'),
		wallabagClientSecretSecret: text('wallabagClientSecretSecret'),
		wallabagPasswordSecret: text('wallabagPasswordSecret'),
		// Without a usable list, the history has to be read again.
		historyRead: saved.historyRead === true && imported !== null,
		imported: imported ?? [],
		sendToWallabag: saved.sendToWallabag === true,
		wallabagQueue: Array.isArray(saved.wallabagQueue)
			? saved.wallabagQueue.filter((id): id is string => typeof id === 'string')
			: [],
		notes: Object.fromEntries(notes.filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
	};
}

/**
 * Combines this copy's data with a newer data.json. Settings come from the file.
 * No imported highlight is forgotten, and nothing this copy dealt with is queued again.
 */
export function mergeData(mine: PluginData, disk: PluginData, exists: (path: string) => boolean): PluginData {
	const known = new Set(mine.imported);
	const notes = { ...mine.notes, ...disk.notes };
	for (const [document, path] of Object.entries(mine.notes)) {
		// An old file can hold a note's old name.
		if (exists(path)) notes[document] = path;
	}
	const queue = addIds(
		mine.wallabagQueue,
		disk.wallabagQueue.filter((key) => !known.has(key)),
	);
	return {
		...disk,
		historyRead: mine.historyRead || disk.historyRead,
		imported: addIds(mine.imported, disk.imported),
		notes,
		wallabagQueue: disk.sendToWallabag ? queue : [],
	};
}

const cleanFolder = (value: string) => (value ? normalizePath(value) : '');

export class QuotesSettingTab extends PluginSettingTab {
	private shown = false;

	constructor(
		app: App,
		private readonly plugin: CrossPointQuotes,
	) {
		super(app, plugin);
	}

	/** Automatic imports wait while this is true, so a half-typed address or folder is never used. */
	isOpen(): boolean {
		return this.shown && this.containerEl.isConnected;
	}

	hide(): void {
		this.shown = false;
		super.hide();
	}

	display(): void {
		this.shown = true;
		const { containerEl } = this;
		containerEl.empty();

		this.addText('serverUrl', 'Server', 'Change this only if you run your own CrossPoint Sync server.', {
			placeholder: DEFAULT_SETTINGS.serverUrl,
			clean: (value) => value || DEFAULT_SETTINGS.serverUrl,
		});
		this.addText('username', 'Username', 'Your CrossPoint Sync username.');
		this.addSecret('passwordSecret', 'Password', 'your CrossPoint Sync password');
		this.addText('booksFolder', 'Books folder', 'Your book notes. Quotes are only added to notes that already exist.', {
			placeholder: 'Goodreads',
			clean: cleanFolder,
		});

		new Setting(containerEl)
			.setName('Import automatically on this device')
			.setDesc(
				'Checks when Obsidian starts, and then every 15 minutes. It waits while these settings are open. Turn this on for one device only. Two devices adding to the same note can create conflict copies.',
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.isAutomatic()).onChange((on) => this.plugin.setAutomatic(on)),
			);

		new Setting(containerEl).setName('Wallabag articles').setHeading();
		this.addText('articlesFolder', 'Articles folder', 'New article notes are created here.', {
			placeholder: 'Wallabag',
			clean: cleanFolder,
		});
		this.addText('wallabagUrl', 'Address', 'Use the server’s Tailscale address, including the port.', {
			placeholder: 'http://server:8082',
		});
		this.addText('wallabagClientId', 'Client ID', 'In Wallabag, open API clients management.');
		this.addSecret('wallabagClientSecretSecret', 'Client secret', 'the client secret');
		this.addText('wallabagUsername', 'Username', 'Your Wallabag username.');
		this.addSecret('wallabagPasswordSecret', 'Password', 'your Wallabag password');
		new Setting(containerEl)
			.setName('Send highlights to Wallabag')
			.setDesc(
				'Marks the words you highlight on the reader in the article on Wallabag too. Only highlights imported from now on are sent. Nothing in Wallabag is changed or deleted.',
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.data.sendToWallabag).onChange((on) => this.plugin.setSendToWallabag(on)),
			);
		new Setting(containerEl)
			.setName('Connection')
			.setDesc('Reads the server’s version and signs in. Changes nothing.')
			.addButton((button) =>
				button.setButtonText('Check connection').onClick(async () => {
					button.setDisabled(true);
					await this.plugin.checkWallabag();
					button.setDisabled(false);
				}),
			);
	}

	private addText(
		key: keyof Settings,
		name: string,
		desc: string,
		options: { placeholder?: string; clean?: (value: string) => string } = {},
	): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addText((text) =>
				text
					.setPlaceholder(options.placeholder ?? '')
					.setValue(this.plugin.data[key])
					.onChange(async (value) => {
						this.plugin.data[key] = options.clean ? options.clean(value.trim()) : value.trim();
						await this.plugin.save();
					}),
			);
	}

	/** Saves only the secret's name. The secret itself stays in Obsidian's SecretStorage. */
	private addSecret(key: keyof Settings, name: string, what: string): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(`Choose or create a secret that holds ${what}. It stays on this device.`)
			.addComponent((el) =>
				new SecretComponent(this.app, el).setValue(this.plugin.data[key]).onChange(async (secret) => {
					this.plugin.data[key] = secret ?? '';
					await this.plugin.save();
				}),
			);
	}
}
