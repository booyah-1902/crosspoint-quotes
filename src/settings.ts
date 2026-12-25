import { App, PluginSettingTab, SecretComponent, Setting } from 'obsidian';
import type CrossPointQuotes from './main';
import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
	serverUrl: 'https://sync.crosspointreader.com',
	username: '',
	passwordSecret: '',
};

/** Keeps only the settings we know, so nothing unexpected is saved back to data.json. */
export function readSettings(data: unknown): Settings {
	const saved = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
	const text = (key: keyof Settings): string => {
		const value = saved[key];
		return typeof value === 'string' ? value : DEFAULT_SETTINGS[key];
	};
	return { serverUrl: text('serverUrl'), username: text('username'), passwordSecret: text('passwordSecret') };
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
		const { settings } = this.plugin;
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
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Username')
			.setDesc('Your CrossPoint Sync username.')
			.addText((text) =>
				text.setValue(settings.username).onChange(async (value) => {
					settings.username = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Password')
			.setDesc('Choose or create a secret that holds your CrossPoint Sync password. It stays on this device.')
			.addComponent((el) =>
				new SecretComponent(this.app, el).setValue(settings.passwordSecret).onChange(async (name) => {
					settings.passwordSecret = name ?? '';
					await this.plugin.saveSettings();
				}),
			);
	}
}
