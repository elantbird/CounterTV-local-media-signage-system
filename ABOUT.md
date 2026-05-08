# About CounterTV

## Overview

CounterTV is a lightweight Node.js signage application built for a lobby display. It combines a fixed information bar with a locally hosted video playlist and serves both normal browser displays and more fragile signage runtimes.

The current system is designed around local video playback instead of YouTube. That change removes browser-embed instability and gives the display a predictable playlist source.

## What Users See

The display presents two visual layers:

1. An information bar across the top
   - local Pacific time and date
   - welcome text
   - current weather for Vancouver, WA `98665`
2. A large video area underneath
   - loops through the enabled local playlist
   - advances automatically to the next item

## Main Runtime Paths

### `/`

The standard display page is a shell with two iframes:

- `chrome.html` for the top information bar
- `player.html` for the local video player

This split isolates the clock and weather from video playback issues and makes the top bar more stable if the video layer reloads.

### `/magicinfo.html`

This is an alternate display page for runtimes that behave poorly with the extra player iframe. It keeps the same top information bar, but hosts the `<video>` element directly in the top-level page.

### `/admin.html`

This is the operator interface for playlist management. It supports:

- sign-in
- local video upload
- playlist ordering
- per-item enable/disable
- delete

## Backend Architecture

The backend is a single Node.js HTTP server in [server.mjs](/home/serviceteam/countertv/server.mjs). It does not use Express or a database.

Core responsibilities:

- serve static files from `public/`
- expose JSON APIs for weather, playlist, admin session state, and content version
- stream local video files with HTTP byte-range support
- handle uploads and playlist persistence

## Data Model

CounterTV stores state on disk:

- `data/media/`: uploaded video files
- `data/playlist.json`: playlist metadata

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

This approach is meant to keep unattended playback running even on strict browser runtimes.

## Weather and Time

The top bar is implemented separately in `chrome.html` and `chrome.js`.

Weather:

- fetched from Open-Meteo
- cached client-side for 30 minutes
- tied to the configured Vancouver, WA location in `server.mjs`

Clock:

- rendered in Pacific time
- updated every second in the browser

## Deployment Model

The included Apache deploy script installs the app under `/opt/countertv` and proxies Apache traffic to a local Node backend on `127.0.0.1:8080`.

Production pieces:

- application files in `/opt/countertv`
- writable data in `/opt/countertv/data`
- `systemd` service `countertv.service`
- Apache site config from `deploy/apache-countertv.conf.template`

The deploy script now preserves the writable `data/` tree during deployment.

## Why There Are Two Display Pages

Different display runtimes handle autoplay, nested frames, and media playback differently. The project keeps both:

- `/` for standard browser use
- `/magicinfo.html` for runtimes that need a simpler top-level player path

This is intentional. It gives operators a fallback page without changing the rest of the system.
