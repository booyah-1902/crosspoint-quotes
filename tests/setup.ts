// The plugin uses window's timers, as Obsidian asks. Node has the same ones without window.
Object.assign(globalThis, { window: globalThis });
