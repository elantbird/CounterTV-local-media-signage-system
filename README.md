# CounterTV

## Overview

CounterTV is a lightweight Node.js signage system built for a lobby display. It combines a fixed information bar with a locally hosted video playlist and serves both normal browser displays and more fragile signage runtimes.

The current system uses local video playback instead of YouTube. That removes browser-embed instability and gives the display a predictable playlist source.

## What It Shows

The display has two layers:

1. A top information bar
   - local time and date
   - welcome text
   - current weather for Vancouver, WA `98665`
2. A large video area
   - loops through the enabled local playlist
   - advances automatically to the next item

## Main Pages

### `/`

The standard display page is a shell with two iframes:

- `chrome.html` for the top information bar
- `player.html` for the local video player

This split isolates the clock and weather from video playback issues and keeps the top bar stable if the player layer reloads.

### `/magicinfo.html`

This is an alternate display page originally created for Samsung commercial displays launched through MagicInfo Server and related signage runtimes. Those environments proved less reliable with the standard nested player layout, so `magicinfo.html` keeps the same top information bar but hosts the `<video>` element directly in the top-level page.

Even though the current system may also be used with other players such as UniFi Cast devices, the page still exists as the compatibility-oriented display path for runtimes that perform poorly with the extra player iframe used by `/`.

### `/admin.html`

This is the operator interface. It supports:

- sign-in
- local video upload
- playlist ordering
- per-item enable/disable
- delete
- display timezone selection
- weather auto-refresh toggle
- weather refresh interval control

## Backend Architecture

The backend is a single Node.js HTTP server in [server.mjs](/home/serviceteam/countertv/server.mjs). It does not use Express or a database.

Core responsibilities:

- serve static files from `public/`
- expose JSON APIs for weather, playlist, admin session state, settings, and content version
- stream local video files with HTTP byte-range support
- handle uploads, playlist persistence, and display settings persistence

## Storage Model

CounterTV stores state on disk:

- `data/media/`: uploaded video files
- `data/playlist.json`: playlist metadata
- `data/settings.json`: display settings such as timezone and weather refresh behavior

Each playlist item stores:

- `id`
- `filename`
- `title`
- `enabled`
- `order`
- `mimeType`
- `sizeBytes`
- `originalName`
- `uploadedAt`

There is no external database.

## API Surface

Public APIs:

- `GET /api/config`
- `GET /api/weather`
- `GET /api/playlist`
- `GET /api/version`
- `GET /health`

Admin APIs:

- `GET /api/admin/session`
- `POST /api/admin/login`
- `POST /api/admin/logout`
- `GET /api/admin/library`
- `POST /api/admin/library`
- `GET /api/admin/settings`
- `POST /api/admin/settings`
- `POST /api/admin/upload`
- `DELETE /api/admin/media/:id`

Media streaming:

- `GET /library/<filename>`

The media route supports `Range` requests so browsers and signage players can seek and buffer correctly.

## Playback Strategy

The local player is built around the HTML5 `<video>` element.

Important behavior:

- videos autoplay muted first
- the app may try to enable audio shortly after playback begins
- if the runtime rejects unmuted autoplay, the player falls back to muted playback
- when a video ends, the player advances to the next enabled item
- the playlist is refreshed periodically from the backend

This is designed to keep unattended playback running even on strict browser runtimes.

## Clock, Weather, and Timezone

The top bar is implemented separately in `chrome.html` and `chrome.js`.

Weather:

- fetched from Open-Meteo
- cached client-side for 30 minutes
- tied to the configured Vancouver, WA location in `server.mjs`

Clock:

- rendered from the timezone saved in `data/settings.json`
- refreshed every second in the browser
- reloads config from `/api/config` automatically, so timezone changes made in the admin page can propagate without redeploying

Weather refresh:

- enabled by default
- defaults to 30 minutes
- can be enabled, disabled, or re-timed from the admin page
- is rescheduled in the browser after config changes are picked up from `/api/config`

## Deployment Model

The included Apache deploy script installs the app under `/opt/countertv` and proxies Apache traffic to a local Node backend on `127.0.0.1:8080`.

Production pieces:

- application files in `/opt/countertv`
- writable data in `/opt/countertv/data`
- `systemd` service `countertv.service`
- Apache site config from `deploy/apache-countertv.conf.template`

The deploy script preserves the writable `data/` tree during deployment.

## Why There Are Two Display Pages

Different display runtimes handle autoplay, nested frames, and media playback differently. The project keeps both:

- `/` for standard browser use
- `/magicinfo.html` for runtimes that need a simpler top-level player path

This is intentional. It gives operators a fallback page without changing the rest of the system.

## Operations

See [HOWTO.md](/home/serviceteam/countertv/HOWTO.md) for deployment, login, uploads, playlist management, timezone changes, and troubleshooting.
