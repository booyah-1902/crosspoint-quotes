/** A small stand-in for the parts of Obsidian the plugin uses. */
export const notices: string[] = [];
export const modals: Modal[] = [];
export const network = { handler: (_: { url: string; headers: Record<string, string> }): unknown => null };

export class Notice {
	constructor(message: string) {
		notices.push(message);
	}
}

/** Collects the text a modal shows. */
class FakeElement {
	lines: string[] = [];
	createEl(_tag: string, options: { text?: string } = {}): FakeElement {
		if (options.text) this.lines.push(options.text);
		const child = new FakeElement();
		child.lines = this.lines;
		return child;
	}
	empty(): void {
		this.lines = [];
	}
}

export class Modal {
	contentEl = new FakeElement();
	constructor(public app: unknown) {}
	setTitle(): this {
		return this;
	}
	onOpen(): void {}
	open(): void {
		modals.push(this);
		this.onOpen();
	}
}

export class Plugin {
	commands: { id: string; callback: () => void }[] = [];
	saved: unknown = null;
	constructor(
		public app: unknown,
		public manifest: unknown,
	) {}
	async loadData(): Promise<unknown> {
		return this.saved;
	}
	async saveData(data: unknown): Promise<void> {
		this.saved = JSON.parse(JSON.stringify(data));
	}
	addCommand(command: { id: string; callback: () => void }): void {
		this.commands.push(command);
	}
	addSettingTab(): void {}
}

export class PluginSettingTab {}
export class SecretComponent {}
export class Setting {}

export const requestUrl = async (request: { url: string; headers: Record<string, string> }) =>
	network.handler(request);
