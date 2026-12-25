# CrossPoint Quotes

An Obsidian plugin that adds highlights from a CrossPoint reader to your own notes. It never edits, renames or removes what you wrote.

**So far:** it adds book quotes when you run a command. Wallabag articles and automatic imports come later.

## Set up

Needs Obsidian 1.11.4 or later, on a computer.

1. On the reader, turn on **Sync Clippings** and **Send Document Metadata** in the CrossPoint Sync settings.
2. In the plugin's settings, enter your CrossPoint Sync username.
3. Next to **Password**, create or choose a secret that holds your CrossPoint Sync password.
4. Enter the folder that holds your book notes.
5. If you used the `highlights.py` script, copy its `imported.json` into the plugin's folder. It is read once.
6. Run **Preview new highlights** to see which note each quote would go to.
7. Run **Import new highlights** to add them.

## What it does to a note

- It adds quotes at the end of the `Highlights` section, as `4. "Quote"`. A note without that heading gets one at the end.
- If the highlight has a note in CrossPoint Sync, it goes on an indented line under the quote. This happens only when the quote is added. Later changes to that note are ignored.
- It fills the empty numbers at the very end of the section.
- It changes nothing else, and never creates, renames or deletes a book note.
- A book is skipped when no note, or more than one, matches its title.
- A quote you delete from a note isn't added again.

## What it contacts

Only the CrossPoint Sync server in the settings. It sends your username and the MD5 of your password, which is how CrossPoint Sync signs in. It sends nothing from your vault.

Your password stays in Obsidian's secret storage. The plugin's `data.json` holds your settings, the secret's name, the IDs of imported highlights and the paths of their notes.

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
