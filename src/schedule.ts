export const CHECK_EVERY_MS = 60_000;
const IMPORT_EVERY_MS = 15 * 60_000;
const QUIET_MS = 30_000;

/** True when an automatic import may start: 15 minutes after the last one, and not while you're typing. */
export function isDue(now: number, lastImport: number | null, lastTyped: number | null): boolean {
	// A clock that was set back must not stop imports.
	const passed = (since: number | null, wait: number) => since === null || now < since || now - since >= wait;
	return passed(lastImport, IMPORT_EVERY_MS) && passed(lastTyped, QUIET_MS);
}
