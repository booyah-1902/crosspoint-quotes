import { MarkdownView, normalizePath, Notice, Plugin, requestUrl } from 'obsidian';
import { ApiError, fetchHighlights, type Http } from './api';
import { newArticleNote, readWallabagId } from './article-note';
import { addIds, parseHistory } from './history';
import { followRename, planImport, runImport, type BookPlan } from './importer';
import { NoHistoryModal, ReportModal } from './modals';
import { importReport, LIMIT_WARNING, previewReport } from './report';
import { QuotesSettingTab, readData } from './settings';
import type { NoteInfo, PluginData } from './types';
import { Wallabag } from './wallabag';

/** Something the user has to fix first. The message is shown as it is. */
class SetupError extends Error {}

const TIMEOUT_MS = 30_000;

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
	private busy = false;

	async onload(): Promise<void> {
		this.data = readData(await this.loadData());
		this.addSettingTab(new QuotesSettingTab(this.app, this));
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
	}

	async save(): Promise<void> {
		await this.saveData(this.data);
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

			const { plans, limitReached } = await this.plan(password);
			if (!historyFound) {
				this.data.historyRead = true;
				await this.save();
			}
			if (plans.length === 0) {
				new Notice('No new highlights.');
				if (limitReached) new Notice(LIMIT_WARNING);
				return;
			}
			const wallabag = new Wallabag(this.wallabagLogin(), http);
			const report = await runImport(plans, this.data, {
				newArticle: async (article, highlightedAt) => {
					this.checkWallabagSettings();
					return newArticleNote(article, await wallabag.entry(article.id), highlightedAt);
				},
				create: (path, text) => this.createNote(path, text),
				process: (path, change) => this.changeNote(path, change),
				save: () => this.save(),
			});
			new ReportModal(this.app, importReport(report, limitReached)).open();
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

	private async plan(password: string): Promise<{ plans: BookPlan[]; limitReached: boolean }> {
		const { books, highlights, limitReached } = await fetchHighlights(this.data, password, http, sleep);
		return { plans: planImport(books, highlights, this.data, this.data, await this.listNotes()), limitReached };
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

	private async createNote(path: string, text: string): Promise<void> {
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
		await this.app.vault.process(file, change);
	}
}
