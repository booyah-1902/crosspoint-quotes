import { expect, it } from 'vitest';
import { isDue } from '../src/schedule';

const MINUTE = 60_000;
it.each([
	['at start-up', 0, null, null, true],
	['too soon after the last import', 14 * MINUTE, 0, null, false],
	['15 minutes after the last import', 15 * MINUTE, 0, null, true],
	['while typing', 20 * MINUTE, 0, 20 * MINUTE - 5000, false],
	['half a minute after typing', 20 * MINUTE, 0, 20 * MINUTE - 30_000, true],
	['when the clock was set back', 0, 60 * MINUTE, 60 * MINUTE, true],
])('%s', (_name, now, lastImport, lastTyped, expected) => expect(isDue(now, lastImport, lastTyped)).toBe(expected));
