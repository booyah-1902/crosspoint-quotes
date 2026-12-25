import { MarkdownView, normalizePath, Notice, Plugin, requestUrl } from 'obsidian';
import { ApiError, fetchHighlights, type Http } from './api';
import { newArticleNote, readWallabagId } from './article-note';
import { addIds, parseHistory } from './history';
import { followRename, onlyCertain, planImport, runImport, type BookPlan, type ImportReport, type NoteStore } from './importer';
import { NoHistoryModal, ReportModal } from './modals';
import { addedMessage, count, importReport, LIMIT_WARNING, needsWindow, previewReport, sendLines } from './report';
import { CHECK_EVERY_MS, isDue } from './schedule';
import { mergeData, QuotesSettingTab, readData } from './settings';
import { sendQueued, type SendReport } from './sender';
import type { Book, Highlight, NoteInfo, PluginData } from './types';
import { Wallabag } from './wallabag';

interface Plan {
	plans: BookPlan[];
	limitReached: boolean;
	books: Map<string, Book>;
	highlights: Highlight[];
}

/** Something the user has to fix first. The message is shown as it is. */
class SetupError extends Error {}

/** Kept in this device's local storage, so it never syncs. */
const AUTOMATIC_KEY = 'crosspoint-quotes-automatic';
const TIMEOUT_MS = 30_000;
const SYNCING = 'Syncing highlights...';

/** Gives up after a while, so an unreachable server can't block later imports. */
function withTimeout<T>(work: Promise<T>): Promise<T> {
	let timer = 0;
	const timeout = new Promise<never>((_, reject) => {
		timer = window.setTimeout(() => reject(new Error('Timed out')), TIMEOUT_MS);
	});
	return Promise.race([work, timeout]).finally(() => window.clearTimeout(timer));
}

const http: Http = async (url, headers, body) => {
	const { 'Content-Type': contentType, ...others } = headers;
	const post = body === undefined ? {} : { method: 'POST', body, contentType };
	const response = await withTimeout(requestUrl({ url, headers: others, ...post, throw: false }));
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
	data!: PluginData;
	private settingTab!: QuotesSettingTab;
	private statusBar!: HTMLElement;
	private busy = false;
	private unloaded = false;
	private saving: Promise<void> = Promise.resolve();
	private lastImport: number | null = null;
	private lastTyped: number | null = null;
	/** The last automatic problem shown, so the same one isn't shown every 15 minutes. */
	private lastProblem = '';

	async onload(): Promise<void> {
		this.data = readData(await this.loadData());
		this.settingTab = new QuotesSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.statusBar = this.addStatusBarItem();
		this.setStatus('');
		this.addCommand({ id: 'preview', name: 'Preview new highlights', callback: () => void this.preview() });
		this.addCommand({ id: 'import', name: 'Import new highlights', callback: () => void this.import() });
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				const notes = followRename(this.data.notes, oldPath, file.path);
				if (!notes) return;
				this.data.notes = notes;
				void this.save();
			}),
		);
		this.registerEvent(this.app.workspace.on('editor-change', () => (this.lastTyped = Date.now())));
		this.registerInterval(window.setInterval(() => void this.tick(), CHECK_EVERY_MS));
		this.app.workspace.onLayoutReady(() => void this.tick());
	}

	onunload(): void {
		this.unloaded = true;
	}

	/** Shows a text in the status bar. An empty text takes no space. */
	private setStatus(text: string): void {
		this.statusBar.setText(text);
		this.statusBar.toggle(text !== '');
	}

	/** Saves one at a time, so an older save can't finish last. */
	save(): Promise<void> {
		this.saving = this.saving.catch(() => {}).then(async () => {
			// After a reload, the new copy of the plugin may have saved already. Add to its file, don't replace it.
			if (this.unloaded) this.merge(await this.loadData());
			await this.saveData(this.data);
		});
		return this.saving;
	}

	/** Another device or program changed data.json. */
	async onExternalSettingsChange(): Promise<void> {
		const disk = this.merge(await this.loadData());
		if (!disk) return;
		// Save only when the file misses something, or two devices would keep rewriting it.
		const saved = new Set(disk.imported);
		if (this.data.imported.some((id) => !saved.has(id))) await this.save();
	}

	/** Takes over a newer data.json. Returns what was in it, or null when it can't be used, for example during a sync. */
	private merge(loaded: unknown): PluginData | null {
		if (typeof loaded !== 'object' || loaded === null) return null;
		const disk = readData(loaded);
		Object.assign(
			this.data,
			mergeData(this.data, disk, (path) => this.app.vault.getFileByPath(path) !== null),
		);
		return disk;
	}

	isAutomatic(): boolean {
		return this.app.loadLocalStorage(AUTOMATIC_KEY) === true;
	}

	setAutomatic(on: boolean): void {
		this.app.saveLocalStorage(AUTOMATIC_KEY, on ? true : null);
	}

	/** Turning it off also forgets what was waiting, so nothing old is sent when it's turned on again. */
	async setSendToWallabag(on: boolean): Promise<void> {
		this.data.sendToWallabag = on;
		if (!on) this.data.wallabagQueue = [];
		await this.save();
	}

	/** Runs every minute. Starts an automatic import when one is due. */
	async tick(): Promise<void> {
		if (this.unloaded || this.busy || !this.isAutomatic() || this.settingTab.isOpen()) return;
		if (!isDue(Date.now(), this.lastImport, this.lastTyped)) return;
		this.busy = true;
		this.lastImport = Date.now();
		this.setStatus(SYNCING);
		try {
			const problem = await this.importQuietly().finally(() => this.setStatus(''));
			this.showProblemOnce(problem);
		} catch (error) {
			const known = error instanceof ApiError || error instanceof SetupError;
			this.showProblemOnce(known ? error.message : 'The automatic import went wrong. Run a preview to see what is left.');
		} finally {
			this.busy = false;
		}
	}

	/** Imports without windows. Returns a problem to show, or an empty text. */
	private async importQuietly(): Promise<string> {
		const password = this.checkSettings();
		// Starting without the history could bring back old quotes, so a person has to do it.
		if (!this.data.historyRead) throw new SetupError('Automatic import is waiting. Run a preview or an import yourself first.');
		const plan = await this.plan(password);
		const report = await this.runPlans(onlyCertain(plan.plans));
		const show = (message: string) => {
			if (message && !this.unloaded) new Notice(message);
		};
		show(addedMessage(report));
		if (report.stopped) return 'The automatic import stopped, because its list of highlights couldn’t be saved.';
		const skipped = report.results.filter((result) => result.problem).length;
		const problems = skipped > 0 ? [`${count(skipped, 'book or article was', 'books and articles were')} skipped. Run a preview to see why.`] : [];
		const send = await this.sendHighlights(plan);
		if (send) problems.push(...sendLines({ ...send, sent: 0 }));
		if (plan.limitReached) problems.push(LIMIT_WARNING);
		return problems.join(' ');
	}

	private showProblemOnce(problem: string): void {
		if (problem && problem !== this.lastProblem && !this.unloaded) new Notice(problem);
		this.lastProblem = problem;
	}

	/** Shows what an import would do. Changes no notes. */
	preview(): Promise<void> {
		return this.exclusively(async () => {
			const password = this.checkSettings();
			const historyFound = await this.readHistory();
			const { plans, limitReached } = await this.plan(password);
			new ReportModal(this.app, previewReport(plans, limitReached, !historyFound)).open();
		});
	}

	/** Adds new quotes to existing notes. */
	import(): Promise<void> {
		return this.exclusively(async () => {
			const password = this.checkSettings();
			const historyFound = await this.readHistory();
			if (!historyFound && !(await this.askToImportEverything())) return;

			const syncing = new Notice(SYNCING, 0);
			const { report, limitReached, send } = await this.importAll(password, historyFound).finally(() => syncing.hide());
			if (this.unloaded) return;
			const done = [addedMessage(report), ...sendLines(send && { ...send, skipped: [], problem: '' })].filter(Boolean).join(' ');
			const explain = needsWindow(report, limitReached, send);
			if (done || !explain) new Notice(done || 'No new highlights.');
			if (explain) new ReportModal(this.app, importReport(report, limitReached, send)).open();
		});
	}

	private async importAll(password: string, historyFound: boolean) {
		const plan = await this.plan(password);
		if (!historyFound) {
			this.data.historyRead = true;
			await this.save();
		}
		const report = await this.runPlans(plan.plans);
		const send = report.stopped ? null : await this.sendHighlights(plan);
		return { report, limitReached: plan.limitReached, send };
	}

	private runPlans(plans: BookPlan[]): Promise<ImportReport> {
		const wallabag = this.connectWallabag();
		const store: NoteStore = {
			newArticle: async (article, highlightedAt) => {
				this.checkWallabagSettings();
				return newArticleNote(article, await wallabag.entry(article.id), highlightedAt);
			},
			create: (path, text) => this.createNote(path, text),
			process: (path, change) => this.changeNote(path, change),
			save: () => this.save(),
		};
		return runImport(plans, this.data, store, () => this.data.sendToWallabag);
	}

	/** Sends waiting article highlights, when the switch is on. Runs after the notes are done and saved. */
	private async sendHighlights({ books, highlights }: Plan): Promise<SendReport | null> {
		if (!this.data.sendToWallabag || this.data.wallabagQueue.length === 0) return null;
		try {
			this.checkWallabagSettings();
		} catch (error) {
			return { sent: 0, skipped: [], problem: error instanceof ApiError ? error.message : '' };
		}
		return sendQueued(books, highlights, this.data, this.connectWallabag(), () => this.save());
	}

	private connectWallabag(): Wallabag {
		return new Wallabag(this.wallabagLogin(), async (url, headers, body) => {
			this.stopIfUnloaded();
			return http(url, headers, body);
		});
	}

	/** Checks the Wallabag address and sign-in, and shows the result. */
	async checkWallabag(): Promise<void> {
		try {
			this.checkWallabagSettings();
			const version = await new Wallabag(this.wallabagLogin(), http).check();
			new Notice(`Connected to Wallabag ${version}. Signed in.`);
		} catch (error) {
			new Notice(error instanceof ApiError ? error.message : 'Something went wrong. Nothing was changed.');
		}
	}

	private wallabagLogin() {
		const secret = (name: string) => (name ? (this.app.secretStorage.getSecret(name) ?? '') : '');
		return {
			url: this.data.wallabagUrl,
			clientId: this.data.wallabagClientId,
			clientSecret: secret(this.data.wallabagClientSecretSecret),
			username: this.data.wallabagUsername,
			password: secret(this.data.wallabagPasswordSecret),
		};
	}

	private checkWallabagSettings(): void {
		if (Object.values(this.wallabagLogin()).some((value) => !value)) {
			throw new ApiError('Fill in all the Wallabag settings of this plugin first');
		}
	}

	/** Runs one job at a time and turns errors into messages. */
	private async exclusively(job: () => Promise<void>): Promise<void> {
		if (this.busy) {
			new Notice('Already checking for highlights.');
			return;
		}
		this.busy = true;
		try {
			await job();
		} catch (error) {
			if (this.unloaded) return;
			const known = error instanceof ApiError || error instanceof SetupError;
			new Notice(known ? error.message : 'Something went wrong. Run a preview to see what is left to import.');
		} finally {
			this.busy = false;
		}
	}

	/** Returns the password, or explains which setting is missing. */
	private checkSettings(): string {
		const { username, passwordSecret, booksFolder } = this.data;
		const password = passwordSecret ? this.app.secretStorage.getSecret(passwordSecret) : null;
		if (!username || !password) {
			throw new SetupError('Add your CrossPoint Sync username and password in the plugin’s settings.');
		}
		if (!booksFolder) throw new SetupError('Add your books folder in the plugin’s settings.');
		if (!this.app.vault.getFolderByPath(booksFolder)) {
			throw new SetupError(`There is no folder called “${booksFolder}” in this vault. Check the plugin’s settings.`);
		}
		return password;
	}

	/** Reads imported.json, once. Returns false when there is no such file. */
	private async readHistory(): Promise<boolean> {
		if (this.data.historyRead) return true;
		const folder = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		const path = normalizePath(`${folder}/imported.json`);
		if (!(await this.app.vault.adapter.exists(path))) return false;

		const ids = parseHistory(await this.app.vault.adapter.read(path));
		if (!ids) {
			throw new SetupError('The file imported.json is damaged. Copy it from the script’s folder again. Nothing was changed.');
		}
		this.data.imported = addIds(this.data.imported, ids);
		this.data.historyRead = true;
		await this.save();
		return true;
	}

	private askToImportEverything(): Promise<boolean> {
		return new Promise((resolve) => new NoHistoryModal(this.app, resolve).open());
	}

	private async plan(password: string): Promise<Plan> {
		const { books, highlights, limitReached } = await fetchHighlights(this.data, password, http, sleep);
		const plans = planImport(books, highlights, this.data, this.data, await this.listNotes());
		return { plans, limitReached, books, highlights };
	}

	private listNotes(): Promise<NoteInfo[]> {
		return Promise.all(
			this.app.vault.getMarkdownFiles().map(async (file) => {
				const cache = this.app.metadataCache.getFileCache(file);
				// Obsidian may still be indexing. Missing an ID here could create a note twice.
				if (!cache) return { path: file.path, wallabagId: readWallabagId(await this.app.vault.cachedRead(file)) };
				const id: unknown = cache.frontmatter?.wallabag_id;
				const known = typeof id === 'number' || typeof id === 'string' ? String(id).trim() : '';
				return { path: file.path, wallabagId: known || null };
			}),
		);
	}

	/** After a reload, the new copy of the plugin takes over. This one must not write any more notes. */
	private stopIfUnloaded(): void {
		if (this.unloaded) throw new Error('The plugin was turned off');
	}

	private async createNote(path: string, text: string): Promise<void> {
		this.stopIfUnloaded();
		const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')));
		if (folder && !this.app.vault.getFolderByPath(folder)) await this.app.vault.createFolder(folder);
		await this.app.vault.create(path, text);
	}

	private async changeNote(path: string, change: (text: string) => string): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (!file) throw new Error('The note is gone');
		// Save open copies first, so typing that isn't on disk yet is included.
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) await leaf.view.save();
		}
		this.stopIfUnloaded();
		await this.app.vault.process(file, change);
	}
}
