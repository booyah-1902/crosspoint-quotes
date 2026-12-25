import { App, Modal, Setting } from 'obsidian';
import type { Report } from './report';

/** Shows a report. It has no buttons that change anything. */
export class ReportModal extends Modal {
	constructor(
		app: App,
		private readonly report: Report,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, report } = this;
		this.setTitle(report.title);
		for (const text of report.intro) contentEl.createEl('p', { text });
		for (const section of report.sections) {
			contentEl.createEl('h4', { text: section.heading });
			contentEl.createEl('p', { text: section.detail });
			if (section.quotes.length === 0) continue;
			const list = contentEl.createEl('ol');
			for (const text of section.quotes) list.createEl('li', { text });
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Asks what to do when imported.json is missing. Closing the window means cancel. */
export class NoHistoryModal extends Modal {
	private importAll = false;

	constructor(
		app: App,
		private readonly done: (importAll: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('No import history found');
		this.contentEl.createEl('p', {
			text: 'There is no imported.json in the plugin’s folder. If you used the highlights.py script before, cancel and copy that file there first.',
		});
		this.contentEl.createEl('p', {
			text: 'Without it, every highlight on the server counts as new. Quotes you deleted from your notes would come back.',
		});
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText('Cancel').onClick(() => this.close()))
			.addButton((button) =>
				button.setButtonText('Import everything as new').onClick(() => {
					this.importAll = true;
					this.close();
				}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
		this.done(this.importAll);
	}
}
