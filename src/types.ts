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
	createdAt: number;
}

/** Saved in data.json, which can end up on GitHub. No secrets here. */
export interface Settings {
	serverUrl: string;
	username: string;
	/** The name of the secret in Obsidian's SecretStorage, not the password. */
	passwordSecret: string;
}
