import { mkdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const ALLOWED = /\/Vaults\/Plugin-Test\/\.obsidian\/plugins\/crosspoint-quotes$/;

/**
 * Checks that a build may write to this folder, and returns its full path.
 * @param {string | undefined} dir
 * @returns {string}
 */
export function checkTarget(dir) {
	if (!dir) throw new Error('Set OBSIDIAN_PLUGIN_DIR in .env.local. See README.md.');
	const full = resolve(dir);
	if (!ALLOWED.test(full)) throw new Error(`Refusing to write outside the Plugin-Test vault: ${full}`);
	return full;
}

/**
 * Creates the folder, then checks again in case a link leads somewhere else.
 * The vault itself must already exist.
 * @param {string | undefined} dir
 * @returns {string}
 */
export function prepareTarget(dir) {
	const full = checkTarget(dir);
	checkTarget(realpathSync(resolve(full, '../../..')) + '/.obsidian/plugins/crosspoint-quotes');
	mkdirSync(full, { recursive: true });
	return checkTarget(realpathSync(full));
}
