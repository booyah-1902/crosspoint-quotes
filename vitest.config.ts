import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The obsidian package has types only, so tests use a small stand-in.
export default defineConfig({
	resolve: { alias: { obsidian: fileURLToPath(new URL('./tests/obsidian-stub.ts', import.meta.url)) } },
	test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'] },
});
