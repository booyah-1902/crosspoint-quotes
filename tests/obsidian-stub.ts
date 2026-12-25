/** A small stand-in for the parts of Obsidian the plugin uses. */
export const notices: string[] = [];
export const modals: Modal[] = [];
/** Messages that stay until the plugin hides them, and the texts of the status bar, in the order they changed. */
export const activity: string[] = [];
export const network = { handler: (_: { url: string; headers: Record<string, string>; body?: string }): unknown => null };

export class Notice {
	constructor(
		private readonly message: string,
		duration?: number,
	) {
		if (duration === 0) activity.push(`show: ${message}`);
		else {
			activity.push(message);
			notices.push(message);
		}
	}
	hide(): void {
		activity.push(`hide: ${this.message}`);
	}
}

/** Collects the text a modal shows, and its buttons. */
class FakeElement {
	lines: string[] = [];
	buttons = new Map<string, () => void>();
	createEl(_tag: string, options: { text?: string } = {}): FakeElement {
		if (options.text) this.lines.push(options.text);
		const child = new FakeElement();
		child.lines = this.lines;
		return child;
	}
	empty(): void {}
}

export class Modal {
	contentEl = new FakeElement();
	constructor(public app: unknown) {}
	setTitle(): this {
		return this;
	}
	onOpen(): void {}
	onClose(): void {}
	open(): void {
		modals.push(this);
		this.onOpen();
	}
	close(): void {
		this.onClose();
	}
}

class FakeButton {
	text = '';
	constructor(private readonly el: FakeElement) {}
	setButtonText(text: string): this {
		this.text = text;
		return this;
	}
	onClick(callback: () => void): this {
		this.el.buttons.set(this.text, callback);
		return this;
	}
}

export class Setting {
	constructor(private readonly el: FakeElement) {}
	addButton(build: (button: FakeButton) => void): this {
		build(new FakeButton(this.el));
		return this;
	}
}

export class Plugin {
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
	addCommand(): void {}
	addSettingTab(): void {}
	addStatusBarItem() {
		return { setText: (text: string) => void activity.push(`status: ${text}`), toggle: (): void => {} };
	}
	registerEvent(): void {}
	registerInterval(id: number): void {
		clearInterval(id);
	}
}

export class MarkdownView {
	saves = 0;
	constructor(
		public file: { path: string },
		private readonly write: () => void,
	) {}
	async save(): Promise<void> {
		this.saves++;
		this.write();
	}
}

export class PluginSettingTab {
	containerEl = { isConnected: true };
	hide(): void {}
}
export class SecretComponent {}
export const normalizePath = (path: string) => path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
export const requestUrl = async (request: { url: string; headers: Record<string, string>; body?: string }) => network.handler(request);
