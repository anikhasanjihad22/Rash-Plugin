# Rash Plugin

A plugin (provider) repo **plus a website** for it. Built on the Vega providers format, so the same
plugins work in both places:

- the website in this repo (`npm start`), and
- any Vega-style app that can read a plugin repo (`manifest.json` + `dist/`).

Included plugins: NASA Video Archive, Jellyfin / Emby, Plex, WebDAV / Local Share, Internet Archive.

## Run it (localhost)

```sh
npm install
npm start
```

Open http://localhost:3001

| URL | What it is |
| --- | --- |
| `/` | Rash Plugin website (browse, search, play) |
| `/manifest.json` | plugin list, use this as the repo URL in an app |
| `/dist/<plugin>/<file>.js` | built plugin files |
| `/assets/...` | plugin icons and the logo |
| `/proxy?url=...` | video proxy used by the player (headers, seeking, HLS) |
| `/api/...` | JSON API the website uses |

Everything runs on **your own computer / network**: the server calls the plugins, so requests go out
from your connection, and no paid proxy is needed.

To open it on your phone (same Wi-Fi): `HOST=0.0.0.0 npm start`, then open `http://YOUR-PC-IP:3001`.
Only do this on a network you trust, the video proxy is open to whoever can reach the port.
Change the port with `PORT=4000 npm start`.

## Settings

Jellyfin, Plex, WebDAV and the other plugins need your own server address and key. On the website click
**Settings** on the plugin card. Values are saved in `data/settings.json` on your machine only
(it is in `.gitignore`, so your keys never get pushed to GitHub).

## Logo

The site logo is `assets/logo.png` (your C+N play logo). Replace that file to change it;
the browser tab icon is `assets/favicon.png`.

## Add or edit a plugin

1. Create `providers/<name>/` with `catalog.ts`, `posts.ts`, `meta.ts`, `stream.ts`
   (optional: `episodes.ts`, `settings.ts`). See `AGENTS.md` and the old guide below.
2. Add an entry to `manifest.json` (`value` must equal the folder name).
3. `npm run build` (writes `dist/`), then restart `npm start`.

Bump `version` in `manifest.json` after changing a plugin so apps update it.

## After you have a domain

Nothing in the code is tied to localhost. Run `npm start` on a server (or behind a reverse proxy),
and the website and `manifest.json` work from your domain. Icons in `manifest.json` currently point to
`https://cdn.jsdelivr.net/gh/anikhasanjihad22/Rash-Plugin@main/assets/...`; the local server swaps those for
its own address automatically. Change that prefix if you move the repo.

---

## Plugin format reference (from the Vega providers template)

Each plugin lives in `providers/<name>/`:

- `catalog.ts` exports `catalog` (and optional `genres`): `{ title, filter }` list. `filter` is passed to `getPosts`.
- `posts.ts` exports `getPosts({ filter, page, providerValue, signal, providerContext })` and optional `getSearchPosts({ searchQuery, page, ... })`. Returns `{ title, link, image }[]`.
- `meta.ts` exports `getMeta({ link, providerContext })`. Returns title, synopsis, image, type (`movie` or `series`), `linkList`.
- `stream.ts` exports `getStream({ link, type, signal, providerContext, isDownload })`. Returns `{ server, link, type, quality }[]`. Always return all servers.
- `episodes.ts` (optional) exports `getEpisodes({ url, providerContext })`, used when `linkList` entries have `episodesLink`.
- `settings.ts` (optional) exports `getSettingsSchema({ providerContext })`; set `"hasSettings": true` in the manifest.

`providerContext` gives plugins `axios`, `cheerio`, `commonHeaders`, `openWebView` (app only, not available on the website) and `kvStore` (per-plugin saved settings).
