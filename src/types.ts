/** What we know about a book on the reader. */
export interface Book {
	title: string;
	filename: string;
}

/** One highlight. `id` is opaque text: its length and format can change. */
export interface Highlight {
	document: string;
	id: string;
	text: string;
	/** The note written on the highlight in CrossPoint. Often empty. */
	note: string;
	createdAt: number;
}

export interface Settings {
	serverUrl: string;
	username: string;
	/** The name of the secret in Obsidian's SecretStorage, not the password. */
	passwordSecret: string;
	/** Only notes in this folder can match a book. */
	booksFolder: string;
	/** New article notes are created in this folder. */
	articlesFolder: string;
	wallabagUrl: string;
	wallabagClientId: string;
	wallabagUsername: string;
	/** Names of secrets, like passwordSecret. */
	wallabagClientSecretSecret: string;
	wallabagPasswordSecret: string;
}

/** A note in the vault. `wallabagId` is null when it isn't an article note. */
export interface NoteInfo {
	path: string;
	wallabagId: string | null;
}

/** What has been imported so far. */
export interface ImportState {
	/** True once imported.json was read, or the user chose to start without it. */
	historyRead: boolean;
	/** "document:id" of every highlight already handled. IDs are only ever added. */
	imported: string[];
	/** "document:id" of article highlights that still have to be sent to Wallabag. */
	wallabagQueue: string[];
	/** Which note belongs to which document. */
	notes: Record<string, string>;
}

/** Everything in data.json, which can end up on GitHub. No secrets here. */
export type PluginData = Settings & ImportState & { sendToWallabag: boolean };
