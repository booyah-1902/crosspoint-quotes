# CrossPoint Quotes

An Obsidian plugin that adds highlights from a CrossPoint reader to your own notes. It never edits, renames or removes what you wrote.

**So far:** it signs in and shows a preview. It doesn't write to notes yet.

## Set up

Needs Obsidian 1.11.4 or later, on a computer.

1. On the reader, turn on **Sync Clippings** and **Send Document Metadata** in the CrossPoint Sync settings.
2. In the plugin's settings, enter your CrossPoint Sync username.
3. Next to **Password**, create or choose a secret that holds your CrossPoint Sync password.
4. Run the command **Preview highlights**.

## What it contacts

Only the CrossPoint Sync server in the settings. It sends your username and the MD5 of your password, which is how CrossPoint Sync signs in. It sends nothing from your vault.

Your password stays in Obsidian's secret storage. The plugin's `data.json` holds only the server, the username and the secret's name.

## Limit

The server returns at most your newest 5000 highlights. The plugin warns you when it reaches that number.

## Development

Put the plugin folder of a **test vault** in `.env.local`:

```
OBSIDIAN_PLUGIN_DIR=/path/to/Vaults/Plugin-Test/.obsidian/plugins/crosspoint-quotes
```

```bash
npm ci
npm run dev        # rebuild into the test vault on every save
npm run dev:once   # build into the test vault once
npm test
npm run lint
npm run build
```

The build refuses to write anywhere except a vault called `Plugin-Test`.

## Licence

MIT. See `THIRD_PARTY_NOTICES.md` for the code it builds on.
