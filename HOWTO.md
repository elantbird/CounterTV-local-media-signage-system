# CounterTV HOWTO

## What This System Does

CounterTV is a local-media lobby signage system. It shows:

- a top information bar with time, date, welcome text, and live weather for `98665`
- a full-screen local video playlist
- an admin page for uploading videos, ordering them, enabling or disabling items, and deleting media

It no longer depends on YouTube. All playlist playback is served from local files under `data/media/`.

## Main URLs

- Display page: `/`
- Alternate top-level player page: `/magicinfo.html`
- Admin page: `/admin.html`
- Health check: `/health`

Use `/` for normal browser-based display playback. Use `/magicinfo.html` when a signage runtime behaves better with a top-level `<video>` element instead of the extra player iframe used by `/`.

## Run Locally

Install Node.js, then start the app from the repository root:

```bash
npm start
```

Development watch mode:

```bash
npm run dev
```

The server listens on `127.0.0.1:8080` by default. Override with:

```bash
HOST=0.0.0.0 PORT=8080 npm start
```

## Admin Login

Default credentials are:

- Username: `admin`
- Password: `countertv-admin`

Override them with environment variables:

```bash
ADMIN_USERNAME=admin
ADMIN_PASSWORD=change-me
```

Do not leave the default password in place on a network-exposed system.

## Upload and Manage Videos

1. Open `/admin.html`
2. Sign in
3. Upload one or more video files
4. Reorder items with the arrow buttons
5. Enable or disable videos
6. Click `Save Playlist`

Supported upload extensions:

- `.mp4`
- `.m4v`
- `.mov`
- `.mpeg`
- `.mpg`
- `.ogg`
- `.ogv`
- `.webm`

The live display pages pull from `/api/playlist`, which returns only enabled items in saved order.

## Change Display Settings

1. Open `/admin.html`
2. Sign in
3. Find `Display Settings`
4. Choose the desired `Display Time Zone`
5. Enable or disable automatic weather refresh
6. Set the weather refresh interval in minutes
7. Click `Save Settings`

The top clock and weather refresh behavior read these settings from `/api/config`. The display refreshes that config automatically, so changes should apply without redeploying the server.

## Storage Layout

- Video files: `data/media/`
- Playlist metadata: `data/playlist.json`
- Display settings: `data/settings.json`

The deploy script also copies this `data/` tree into `/opt/countertv/data` and preserves it there for production.

## Deploy to Apache Production

Deploy from the repository root:

```bash
sudo NODE_BIN=/home/serviceteam/.nvm/versions/node/v24.14.1/bin/node \
  APP_USER=serviceteam \
  APP_GROUP=serviceteam \
  SERVER_NAME=counter.j2b.com \
  APP_PORT=8080 \
  ./deploy/deploy-apache.sh
```

The script:

- copies `public/`, `server.mjs`, and `package.json` into `/opt/countertv`
- creates `/opt/countertv/data` and `/opt/countertv/data/media`
- copies local `data/` into production
- installs the `systemd` service
- writes the Apache vhost
- restarts the backend and Apache

Verify after deploy:

```bash
systemctl status countertv --no-pager
curl -I http://127.0.0.1:8080/health
curl -I http://counter.j2b.com/
```

## Display Behavior Notes

- Playback starts muted for autoplay safety.
- The player may try to enable audio automatically when the runtime allows it.
- If a runtime rejects unmuted autoplay, playback falls back to muted mode instead of stopping.
- Video uses `object-fit: contain`, so the whole frame is shown without edge cropping.
- Weather refresh defaults to every 30 minutes and can be changed in the admin page.

## Troubleshooting

If Apache returns `503 Service Unavailable`:

- check `systemctl status countertv`
- check `journalctl -u countertv -n 80 --no-pager`

If the display page works but the signage runtime does not:

- try `/magicinfo.html`
- reload with a cache-busting URL such as `?v=20260508`

If uploads succeed but nothing plays:

- confirm the item is enabled in `/admin.html`
- confirm `/api/playlist` returns items
- confirm the backend can read `data/media/`

If the app fails after deploy with permission errors:

- make sure `/opt/countertv/data` is owned by the service user
- rerun the deploy script after the latest deploy-script update
