import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkTarget, prepareTarget } from '../scripts/target.mjs';

const TAIL = '.obsidian/plugins/crosspoint-quotes';

describe('checkTarget', () => {
	it('accepts the plugin folder in the test vault', () => {
		const dir = `/mnt/c/Users/Someone/Vaults/Plugin-Test/${TAIL}`;
		expect(checkTarget(dir)).toBe(dir);
	});

	it.each([
		undefined,
		'',
		`/mnt/c/Users/Someone/Vaults/Main/${TAIL}`,
		`/mnt/c/Users/Someone/Vaults/Plugin-Test/../Main/${TAIL}`,
		`/mnt/c/Users/Someone/Vaults/Plugin-Test-2/${TAIL}`,
		'/mnt/c/Users/Someone/Vaults/Plugin-Test',
		'/mnt/c/Users/Someone/Vaults/Plugin-Test/.obsidian/plugins/another-plugin',
	])('refuses %j', (dir) => expect(() => checkTarget(dir)).toThrow());
});

describe('prepareTarget', () => {
	let root: string;
	beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'quotes-'))));
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	it('creates the plugin folder in an existing vault', () => {
		mkdirSync(join(root, 'Vaults/Plugin-Test'), { recursive: true });
		expect(prepareTarget(join(root, 'Vaults/Plugin-Test', TAIL))).toMatch(/crosspoint-quotes$/);
	});

	it('does not create a missing vault', () => {
		expect(() => prepareTarget(join(root, 'Vaults/Plugin-Test', TAIL))).toThrow();
	});

	it('refuses a link that leads to another vault', () => {
		mkdirSync(join(root, 'Vaults/Main'), { recursive: true });
		symlinkSync(join(root, 'Vaults/Main'), join(root, 'Vaults/Plugin-Test'));
		expect(() => prepareTarget(join(root, 'Vaults/Plugin-Test', TAIL))).toThrow('Refusing');
	});
});
