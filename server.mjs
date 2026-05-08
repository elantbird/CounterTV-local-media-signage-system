import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  access,
  mkdir,
  readFile,
  readdir,
  stat,
  unlink,
  writeFile
} from "node:fs/promises";
import { createServer } from "node:http";
import { basename, extname, join, normalize } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

// CounterTV local media server.
const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "public");
const dataDir = join(__dirname, "data");
const mediaDir = join(dataDir, "media");
const libraryFile = join(dataDir, "playlist.json");
const settingsFile = join(dataDir, "settings.json");
const host = process.env.HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.PORT ?? "8080", 10);
const adminUsername = process.env.ADMIN_USERNAME ?? "admin";
const adminPassword = process.env.ADMIN_PASSWORD ?? "countertv-admin";
const ADMIN_COOKIE_NAME = "countertv_admin_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const sessions = new Map();

const displayLocation = {
  label: "Vancouver, WA 98665",
  zip: "98665",
  latitude: 45.63873,
  longitude: -122.66149
};

const timezoneOptions = [
  { label: "Pacific", value: "America/Los_Angeles" },
  { label: "Mountain", value: "America/Denver" },
  { label: "Arizona", value: "America/Phoenix" },
  { label: "Central", value: "America/Chicago" },
  { label: "Eastern", value: "America/New_York" }
];

const defaultDisplaySettings = {
  timezone: "America/Los_Angeles",
  weatherAutoRefreshEnabled: true,
  weatherRefreshMinutes: 30
};

let displaySettings = null;
const timezoneOptionValues = new Set(timezoneOptions.map((option) => option.value));
const minWeatherRefreshMinutes = 5;
const maxWeatherRefreshMinutes = 1440;

const displayConfig = {
  location: {
    ...displayLocation,
    timezone: defaultDisplaySettings.timezone
  }
};

const allowedVideoExtensions = new Set([
  ".m4v",
  ".mov",
  ".mp4",
  ".mpeg",
  ".mpg",
  ".ogg",
  ".ogv",
  ".webm"
]);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".m4v": "video/x-m4v",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".ogg": "video/ogg",
  ".ogv": "video/ogg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webm": "video/webm"
};

await ensureDataStore();
displaySettings = await loadSettings();
displayConfig.location.timezone = displaySettings.timezone;

createServer((request, response) => {
  void handleRequest(request, response);
}).listen(port, host, () => {
  console.log(`CounterTV display server running at http://${host}:${port}`);
});

async function handleRequest(request, response) {
  cleanupExpiredSessions();

  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

  if (url.pathname === "/api/config") {
    return sendJson(response, 200, {
      location: displayConfig.location,
      settings: {
        timezone: displaySettings.timezone,
        weatherAutoRefreshEnabled: displaySettings.weatherAutoRefreshEnabled,
        weatherRefreshMinutes: displaySettings.weatherRefreshMinutes
      },
      playlistMode: "local"
    });
  }

  if (url.pathname === "/api/weather") {
    return handleWeather(response);
  }

  if (url.pathname === "/api/playlist") {
    return handlePlaylist(response);
  }

  if (url.pathname === "/api/version") {
    return handleVersion(response);
  }

  if (url.pathname === "/api/admin/session") {
    return handleAdminSession(request, response);
  }

  if (url.pathname === "/api/admin/login" && request.method === "POST") {
    return handleAdminLogin(request, response);
  }

  if (url.pathname === "/api/admin/logout" && request.method === "POST") {
    return handleAdminLogout(request, response);
  }

  if (url.pathname === "/api/admin/library" && request.method === "GET") {
    return handleAdminLibrary(request, response);
  }

  if (url.pathname === "/api/admin/library" && request.method === "POST") {
    return handleAdminLibraryUpdate(request, response);
  }

  if (url.pathname === "/api/admin/settings" && request.method === "GET") {
    return handleAdminSettings(request, response);
  }

  if (url.pathname === "/api/admin/settings" && request.method === "POST") {
    return handleAdminSettingsUpdate(request, response);
  }

  if (url.pathname === "/api/admin/upload" && request.method === "POST") {
    return handleAdminUpload(request, response);
  }

  if (url.pathname.startsWith("/api/admin/media/") && request.method === "DELETE") {
    return handleAdminDelete(request, response, url.pathname);
  }

  if (url.pathname === "/health") {
    return sendJson(response, 200, { ok: true });
  }

  if (url.pathname.startsWith("/library/")) {
    return serveLibraryMedia(request, response, url.pathname);
  }

  return serveStatic(url.pathname, response);
}

async function handleWeather(response) {
  const { latitude, longitude, timezone, label, zip } = displayConfig.location;
  const weatherUrl = new URL("https://api.open-meteo.com/v1/forecast");

  weatherUrl.searchParams.set("latitude", String(latitude));
  weatherUrl.searchParams.set("longitude", String(longitude));
  weatherUrl.searchParams.set(
    "current",
    "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m"
  );
  weatherUrl.searchParams.set("temperature_unit", "fahrenheit");
  weatherUrl.searchParams.set("wind_speed_unit", "mph");
  weatherUrl.searchParams.set("timezone", timezone);

  const upstream = await fetch(weatherUrl, {
    headers: {
      "User-Agent": "countertv-display/2.0"
    }
  });

  if (!upstream.ok) {
    return sendJson(response, 502, {
      error: "Weather service unavailable"
    });
  }

  const payload = await upstream.json();

  return sendJson(response, 200, {
    location: {
      label,
      zip,
      timezone
    },
    current: payload.current,
    current_units: payload.current_units
  });
}

async function handlePlaylist(response) {
  const library = await loadLibrary();
  const items = getSortedItems(library.items)
    .filter((item) => item.enabled)
    .map((item, index) => ({
      id: item.id,
      index,
      title: item.title,
      mimeType: item.mimeType,
      originalName: item.originalName,
      sizeBytes: item.sizeBytes,
      uploadedAt: item.uploadedAt,
      url: `/library/${encodeURIComponent(item.filename)}`
    }));

  return sendJson(response, 200, {
    author: "CounterTV",
    source: "local",
    title: "Local Playlist",
    items
  });
}

async function handleVersion(response) {
  try {
    const version = await getContentVersion();
    return sendJson(response, 200, { version });
  } catch {
    return sendJson(response, 500, {
      error: "Version check unavailable"
    });
  }
}

function handleAdminSession(request, response) {
  const session = getSessionFromRequest(request);

  if (!session) {
    return sendJson(response, 200, { authenticated: false });
  }

  return sendJson(response, 200, {
    authenticated: true,
    username: session.username
  });
}

async function handleAdminLogin(request, response) {
  const body = await readJsonBody(request);

  if (
    !body ||
    !safeEqualText(String(body.username ?? ""), adminUsername) ||
    !safeEqualText(String(body.password ?? ""), adminPassword)
  ) {
    return sendJson(response, 401, {
      error: "Invalid credentials"
    });
  }

  const sessionId = randomBytes(24).toString("hex");
  sessions.set(sessionId, {
    expiresAt: Date.now() + SESSION_TTL_MS,
    username: adminUsername
  });

  response.setHeader("Set-Cookie", buildSessionCookie(sessionId));

  return sendJson(response, 200, {
    authenticated: true,
    username: adminUsername
  });
}

function handleAdminLogout(request, response) {
  const sessionId = getCookieValue(request, ADMIN_COOKIE_NAME);

  if (sessionId) {
    sessions.delete(sessionId);
  }

  response.setHeader("Set-Cookie", buildSessionCookie("", 0));
  return sendJson(response, 200, { ok: true });
}

async function handleAdminLibrary(request, response) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  const library = await loadLibrary();

  return sendJson(response, 200, {
    items: getSortedItems(library.items).map((item) => ({
      ...item,
      url: `/library/${encodeURIComponent(item.filename)}`
    }))
  });
}

function handleAdminSettings(request, response) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  return sendJson(response, 200, {
    settings: {
      timezone: displaySettings.timezone,
      weatherAutoRefreshEnabled: displaySettings.weatherAutoRefreshEnabled,
      weatherRefreshMinutes: displaySettings.weatherRefreshMinutes
    },
    timezoneOptions
  });
}

async function handleAdminSettingsUpdate(request, response) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  const body = await readJsonBody(request);
  const timezone = normalizeTimezone(body && body.timezone);
  const weatherAutoRefreshEnabled = Boolean(body && body.weatherAutoRefreshEnabled);
  const weatherRefreshMinutes = normalizeWeatherRefreshMinutes(body && body.weatherRefreshMinutes);

  if (!timezone || !weatherRefreshMinutes) {
    return sendJson(response, 400, {
      error: "Invalid display settings"
    });
  }

  displaySettings = {
    ...displaySettings,
    timezone,
    weatherAutoRefreshEnabled,
    weatherRefreshMinutes
  };
  displayConfig.location.timezone = timezone;

  await saveSettings(displaySettings);

  return sendJson(response, 200, {
    settings: {
      timezone: displaySettings.timezone,
      weatherAutoRefreshEnabled: displaySettings.weatherAutoRefreshEnabled,
      weatherRefreshMinutes: displaySettings.weatherRefreshMinutes
    },
    timezoneOptions
  });
}

async function handleAdminLibraryUpdate(request, response) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  const body = await readJsonBody(request);

  if (!body || !Array.isArray(body.items)) {
    return sendJson(response, 400, {
      error: "Invalid playlist payload"
    });
  }

  const library = await loadLibrary();
  const itemMap = new Map(library.items.map((item) => [item.id, item]));
  const updatedItems = [];

  for (const [order, itemUpdate] of body.items.entries()) {
    const existingItem = itemMap.get(String(itemUpdate.id ?? ""));

    if (!existingItem) {
      continue;
    }

    updatedItems.push({
      ...existingItem,
      enabled: Boolean(itemUpdate.enabled),
      order,
      title: normalizeTitle(itemUpdate.title, existingItem.originalName)
    });
    itemMap.delete(existingItem.id);
  }

  for (const remainingItem of itemMap.values()) {
    updatedItems.push({
      ...remainingItem,
      order: updatedItems.length
    });
  }

  await saveLibrary({ items: updatedItems });

  return sendJson(response, 200, {
    items: updatedItems.map((item) => ({
      ...item,
      url: `/library/${encodeURIComponent(item.filename)}`
    }))
  });
}

async function handleAdminUpload(request, response) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  let formData;

  try {
    formData = await parseMultipartForm(request);
  } catch {
    return sendJson(response, 400, {
      error: "Unable to parse upload"
    });
  }

  const uploadedFiles = formData.getAll("files");

  if (!uploadedFiles.length) {
    return sendJson(response, 400, {
      error: "No files received"
    });
  }

  const library = await loadLibrary();
  const items = getSortedItems(library.items);
  let nextOrder = items.length;
  const newItems = [];

  for (const file of uploadedFiles) {
    if (!file || typeof file.arrayBuffer !== "function") {
      continue;
    }

    const originalName = sanitizeOriginalFilename(file.name || "video.mp4");
    const extension = resolveUploadExtension(originalName, file.type);

    if (!extension || !allowedVideoExtensions.has(extension)) {
      continue;
    }

    const safeStem = sanitizeFilenameStem(stripExtension(originalName)) || "video";
    const storedFilename = `${Date.now()}-${randomUUID()}-${safeStem}${extension}`;
    const filePath = join(mediaDir, storedFilename);
    const buffer = Buffer.from(await file.arrayBuffer());

    await writeFile(filePath, buffer);

    newItems.push({
      enabled: true,
      filename: storedFilename,
      id: randomUUID(),
      mimeType: file.type || mimeTypes[extension] || "application/octet-stream",
      order: nextOrder,
      originalName,
      sizeBytes: buffer.length,
      title: normalizeTitle(stripExtension(originalName), originalName),
      uploadedAt: new Date().toISOString()
    });

    nextOrder += 1;
  }

  if (!newItems.length) {
    return sendJson(response, 400, {
      error: "No supported video files were uploaded"
    });
  }

  await saveLibrary({
    items: [...items, ...newItems]
  });

  return sendJson(response, 200, {
    items: [...items, ...newItems].map((item) => ({
      ...item,
      url: `/library/${encodeURIComponent(item.filename)}`
    })),
    uploaded: newItems.length
  });
}

async function handleAdminDelete(request, response, pathname) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  const id = decodeURIComponent(pathname.slice("/api/admin/media/".length));

  if (!id) {
    return sendJson(response, 400, {
      error: "Missing media id"
    });
  }

  const library = await loadLibrary();
  const items = getSortedItems(library.items);
  const itemToDelete = items.find((item) => item.id === id);

  if (!itemToDelete) {
    return sendJson(response, 404, {
      error: "Media item not found"
    });
  }

  try {
    await unlink(join(mediaDir, itemToDelete.filename));
  } catch {}

  const remainingItems = items
    .filter((item) => item.id !== id)
    .map((item, order) => ({
      ...item,
      order
    }));

  await saveLibrary({ items: remainingItems });

  return sendJson(response, 200, {
    items: remainingItems.map((item) => ({
      ...item,
      url: `/library/${encodeURIComponent(item.filename)}`
    }))
  });
}

async function serveLibraryMedia(request, response, pathname) {
  const requestedName = decodeURIComponent(pathname.slice("/library/".length));
  const fileName = basename(requestedName);
  const filePath = join(mediaDir, fileName);

  if (!fileName || fileName !== requestedName) {
    return sendText(response, 400, "Invalid media path");
  }

  try {
    const fileStat = await stat(filePath);
    const totalSize = fileStat.size;
    const fileType = mimeTypes[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    const rangeHeader = request.headers.range;

    if (rangeHeader) {
      const range = parseByteRange(rangeHeader, totalSize);

      if (!range) {
        response.writeHead(416, {
          "Content-Range": `bytes */${totalSize}`
        });
        response.end();
        return;
      }

      response.writeHead(206, {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-cache",
        "Content-Length": range.end - range.start + 1,
        "Content-Range": `bytes ${range.start}-${range.end}/${totalSize}`,
        "Content-Type": fileType
      });

      if (request.method === "HEAD") {
        response.end();
        return;
      }

      createReadStream(filePath, {
        end: range.end,
        start: range.start
      }).pipe(response);
      return;
    }

    response.writeHead(200, {
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
      "Content-Length": totalSize,
      "Content-Type": fileType
    });

    if (request.method === "HEAD") {
      response.end();
      return;
    }

    createReadStream(filePath).pipe(response);
  } catch {
    sendText(response, 404, "Not found");
  }
}

async function serveStatic(pathname, response) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const safePath = normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(publicDir, safePath);

  try {
    const file = await readFile(filePath);
    const fileType = mimeTypes[extname(filePath).toLowerCase()] ?? "application/octet-stream";

    response.writeHead(200, {
      "Cache-Control": "no-cache",
      "Content-Type": fileType
    });
    response.end(file);
  } catch {
    sendText(response, 404, "Not found");
  }
}

async function ensureDataStore() {
  await mkdir(mediaDir, { recursive: true });

  try {
    await access(libraryFile);
  } catch {
    await saveLibrary({ items: [] });
  }

  try {
    await access(settingsFile);
  } catch {
    await saveSettings(defaultDisplaySettings);
  }
}

async function loadLibrary() {
  try {
    const content = await readFile(libraryFile, "utf8");
    const parsed = JSON.parse(content);

    if (!parsed || !Array.isArray(parsed.items)) {
      return { items: [] };
    }

    return {
      items: parsed.items.map(normalizeLibraryItem)
    };
  } catch {
    return { items: [] };
  }
}

async function saveLibrary(library) {
  const normalizedItems = getSortedItems(library.items).map((item, order) => ({
    ...normalizeLibraryItem(item),
    order
  }));

  await writeFile(
    libraryFile,
    JSON.stringify(
      {
        items: normalizedItems
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
}

async function loadSettings() {
  try {
    const content = await readFile(settingsFile, "utf8");
    return normalizeDisplaySettings(JSON.parse(content));
  } catch {
    return { ...defaultDisplaySettings };
  }
}

async function saveSettings(settings) {
  const normalizedSettings = normalizeDisplaySettings(settings);

  await writeFile(
    settingsFile,
    JSON.stringify(normalizedSettings, null, 2) + "\n",
    "utf8"
  );
}

function normalizeLibraryItem(item) {
  return {
    enabled: item.enabled !== false,
    filename: String(item.filename ?? ""),
    id: String(item.id ?? randomUUID()),
    mimeType: String(item.mimeType ?? "application/octet-stream"),
    order: Number.isFinite(Number(item.order)) ? Number(item.order) : 0,
    originalName: String(item.originalName ?? item.filename ?? "video.mp4"),
    sizeBytes: Number(item.sizeBytes ?? 0),
    title: normalizeTitle(item.title, item.originalName ?? item.filename ?? "video.mp4"),
    uploadedAt: String(item.uploadedAt ?? new Date().toISOString())
  };
}

function getSortedItems(items) {
  return [...items].sort((left, right) => {
    if (left.order !== right.order) {
      return left.order - right.order;
    }

    return String(left.uploadedAt).localeCompare(String(right.uploadedAt));
  });
}

function normalizeTitle(value, fallbackName) {
  const normalizedValue = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

  if (normalizedValue) {
    return normalizedValue;
  }

  return stripExtension(String(fallbackName ?? "Video"))
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeOriginalFilename(name) {
  return basename(String(name || "video.mp4")).replace(/[^\w.\- ]+/g, "_");
}

function sanitizeFilenameStem(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function stripExtension(filename) {
  const extension = extname(filename);
  return extension ? filename.slice(0, -extension.length) : filename;
}

function resolveUploadExtension(originalName, mimeType) {
  const originalExtension = extname(originalName).toLowerCase();

  if (allowedVideoExtensions.has(originalExtension)) {
    return originalExtension;
  }

  for (const [extension, type] of Object.entries(mimeTypes)) {
    if (type === mimeType && allowedVideoExtensions.has(extension)) {
      return extension;
    }
  }

  return "";
}

function normalizeDisplaySettings(settings) {
  return {
    timezone: normalizeTimezone(settings && settings.timezone) || defaultDisplaySettings.timezone,
    weatherAutoRefreshEnabled:
      settings && typeof settings.weatherAutoRefreshEnabled === "boolean"
        ? settings.weatherAutoRefreshEnabled
        : defaultDisplaySettings.weatherAutoRefreshEnabled,
    weatherRefreshMinutes:
      normalizeWeatherRefreshMinutes(settings && settings.weatherRefreshMinutes) ||
      defaultDisplaySettings.weatherRefreshMinutes
  };
}

function normalizeTimezone(value) {
  const timezone = String(value ?? "").trim();
  return timezoneOptionValues.has(timezone) ? timezone : "";
}

function normalizeWeatherRefreshMinutes(value) {
  const minutes = Number.parseInt(String(value ?? ""), 10);

  if (!Number.isFinite(minutes)) {
    return 0;
  }

  return Math.min(Math.max(minutes, minWeatherRefreshMinutes), maxWeatherRefreshMinutes);
}

function parseByteRange(rangeHeader, totalSize) {
  const match = String(rangeHeader).match(/bytes=(\d*)-(\d*)/i);

  if (!match) {
    return null;
  }

  let start = match[1] ? Number.parseInt(match[1], 10) : null;
  let end = match[2] ? Number.parseInt(match[2], 10) : null;

  if (start === null && end === null) {
    return null;
  }

  if (start === null) {
    start = Math.max(totalSize - end, 0);
    end = totalSize - 1;
  } else if (end === null || end >= totalSize) {
    end = totalSize - 1;
  }

  if (start < 0 || start >= totalSize || end < start) {
    return null;
  }

  return { start, end };
}

function requireAdminSession(request, response) {
  const session = getSessionFromRequest(request);

  if (!session) {
    sendJson(response, 401, {
      error: "Authentication required"
    });
    return null;
  }

  return session;
}

function getSessionFromRequest(request) {
  const sessionId = getCookieValue(request, ADMIN_COOKIE_NAME);

  if (!sessionId) {
    return null;
  }

  const session = sessions.get(sessionId);

  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(sessionId);
    return null;
  }

  return session;
}

function cleanupExpiredSessions() {
  const now = Date.now();

  for (const [sessionId, session] of sessions.entries()) {
    if (session.expiresAt < now) {
      sessions.delete(sessionId);
    }
  }
}

function getCookieValue(request, name) {
  const rawCookie = request.headers.cookie;

  if (!rawCookie) {
    return "";
  }

  const cookies = rawCookie.split(";");

  for (const cookie of cookies) {
    const [cookieName, ...rest] = cookie.trim().split("=");

    if (cookieName === name) {
      return decodeURIComponent(rest.join("="));
    }
  }

  return "";
}

function buildSessionCookie(sessionId, maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)) {
  const attributes = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`
  ];

  return attributes.join("; ");
}

function safeEqualText(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return timingSafeEqual(leftBuffer, rightBuffer);
}

async function parseMultipartForm(request) {
  const headers = new Headers();

  for (const [key, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }

  const webRequest = new Request("http://local/upload", {
    body: Readable.toWeb(request),
    duplex: "half",
    headers,
    method: request.method
  });

  return webRequest.formData();
}

async function readJsonBody(request) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (!chunks.length) {
    return null;
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": mimeTypes[".json"]
  });
  response.end(JSON.stringify(body));
}

function sendText(response, statusCode, body) {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": "text/plain; charset=utf-8"
  });
  response.end(body);
}

async function getContentVersion() {
  const trackedFiles = [join(__dirname, "server.mjs"), ...(await collectFiles(publicDir))];

  try {
    trackedFiles.push(...(await collectFiles(dataDir)));
  } catch {}

  const stats = await Promise.all(trackedFiles.map((filePath) => stat(filePath)));
  const latestMtime = stats.reduce((latest, fileStat) => Math.max(latest, fileStat.mtimeMs), 0);

  return String(Math.floor(latestMtime));
}

async function collectFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const resolvedPath = join(directory, entry.name);

      if (entry.isDirectory()) {
        return collectFiles(resolvedPath);
      }

      return [resolvedPath];
    })
  );

  return files.flat();
}
