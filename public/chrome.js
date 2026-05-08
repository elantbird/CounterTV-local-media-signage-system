(function () {
  var CONFIG_REFRESH_MS = 60 * 1000;
  var DEFAULT_WEATHER_REFRESH_MS = 30 * 60 * 1000;
  var WEATHER_CACHE_KEY = "countertv-weather-cache";
  var state = {
    clockTimezone: "America/Los_Angeles",
    weatherAutoRefreshEnabled: true,
    weatherRefreshMs: DEFAULT_WEATHER_REFRESH_MS,
    weatherTimerId: null
  };

  var elements = {
    clockDate: document.getElementById("clock-date"),
    clockMeridiem: document.getElementById("clock-meridiem"),
    clockTime: document.getElementById("clock-time"),
    weatherCondition: document.getElementById("weather-condition"),
    weatherMeta: document.getElementById("weather-meta"),
    weatherTemp: document.getElementById("weather-temp")
  };

  start();

  function start() {
    loadConfig();
    updateClock();
    hydrateWeatherFromCache();
    loadWeather();

    window.addEventListener("beforeunload", markUnload);
    window.addEventListener("pagehide", markUnload);
    window.setInterval(loadConfig, CONFIG_REFRESH_MS);
    window.setInterval(updateClock, 1000);
    window.setInterval(loadWeather, WEATHER_REFRESH_MS);
  }

  function updateClock() {
    var now = getPacificNow();
    var hours = now.getHours();
    var minutes = padNumber(now.getMinutes());
    var seconds = padNumber(now.getSeconds());
    var meridiem = hours >= 12 ? "PM" : "AM";
    var displayHour = hours % 12;

    if (displayHour === 0) {
      displayHour = 12;
    }

    elements.clockTime.textContent = displayHour + ":" + minutes + ":" + seconds;
    elements.clockMeridiem.textContent = meridiem;
    elements.clockDate.textContent = formatLongDate(now);
  }

  function getPacificNow() {
    try {
      if (window.Intl && Intl.DateTimeFormat) {
        return new Date(
          new Date().toLocaleString("en-US", {
            timeZone: state.clockTimezone
          })
        );
      }
    } catch (error) {
      logError(error);
    }

    return new Date();
  }

  function loadConfig() {
    requestJson("/api/config", function (error, payload) {
      var nextWeatherAutoRefreshEnabled;
      var nextWeatherRefreshMs;
      var shouldReschedule;
      var settings;
      var timezone;

      if (error || !payload || !payload.location) {
        logError(error);
        return;
      }

      timezone = String(payload.location.timezone || "").trim();
      if (timezone) {
        state.clockTimezone = timezone;
        updateClock();
      }

      settings = payload.settings || {};
      nextWeatherAutoRefreshEnabled = settings.weatherAutoRefreshEnabled !== false;
      nextWeatherRefreshMs = normalizeWeatherRefreshMs(settings.weatherRefreshMinutes);
      shouldReschedule =
        nextWeatherAutoRefreshEnabled !== state.weatherAutoRefreshEnabled ||
        nextWeatherRefreshMs !== state.weatherRefreshMs ||
        !state.weatherTimerId;

      state.weatherAutoRefreshEnabled = nextWeatherAutoRefreshEnabled;
      state.weatherRefreshMs = nextWeatherRefreshMs;

      if (shouldReschedule) {
        scheduleWeatherRefresh();
      }
    });
  }

  function formatLongDate(date) {
    var weekdays = [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday"
    ];
    var months = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December"
    ];

    return (
      weekdays[date.getDay()] +
      ", " +
      months[date.getMonth()] +
      " " +
      date.getDate() +
      " " +
      date.getFullYear()
    );
  }

  function padNumber(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function loadWeather(forceRefresh) {
    var cached = readWeatherCache();

    if (!forceRefresh && cached && !isWeatherCacheStale(cached)) {
      renderWeather(cached.payload);
      scheduleWeatherRefresh();
      return;
    }

    requestJson("/api/weather", function (error, payload) {
      if (error || !payload || !payload.current) {
        logError(error);

        if (cached && cached.payload) {
          renderWeather(cached.payload);
          scheduleWeatherRefresh();
          return;
        }

        elements.weatherCondition.textContent = "Weather unavailable";
        elements.weatherMeta.textContent = "Check the network connection to refresh current conditions.";
        scheduleWeatherRefresh();
        return;
      }

      writeWeatherCache(payload);
      renderWeather(payload);
      scheduleWeatherRefresh();
    });
  }

  function hydrateWeatherFromCache() {
    var cached = readWeatherCache();

    if (!cached || !cached.payload) {
      return;
    }

    renderWeather(cached.payload);
  }

  function renderWeather(payload) {
    var current;

    if (!payload || !payload.current) {
      return;
    }

    current = payload.current;
    elements.weatherTemp.textContent = Math.round(current.temperature_2m) + "°";
    elements.weatherCondition.textContent = weatherCodeToLabel(current.weather_code);
    elements.weatherMeta.textContent =
      "Feels " +
      Math.round(current.apparent_temperature) +
      "°  |  " +
      current.relative_humidity_2m +
      "% humidity  |  Wind " +
      Math.round(current.wind_speed_10m) +
      " mph";
  }

  function readWeatherCache() {
    var raw;
    var parsed;
    var storage = getCacheStorage();

    if (!storage) {
      return null;
    }

    try {
      raw = storage.getItem(WEATHER_CACHE_KEY);
      if (!raw) {
        return null;
      }

      parsed = JSON.parse(raw);
      if (!parsed || !parsed.payload || !parsed.savedAt) {
        return null;
      }

      return parsed;
    } catch (error) {
      logError(error);
      return null;
    }
  }

  function writeWeatherCache(payload) {
    var storage = getCacheStorage();

    if (!storage) {
      return;
    }

    try {
      storage.setItem(
        WEATHER_CACHE_KEY,
        JSON.stringify({
          payload: payload,
          savedAt: Date.now()
        })
      );
    } catch (error) {
      logError(error);
    }
  }

  function isWeatherCacheStale(entry) {
    if (!entry || !entry.savedAt) {
      return true;
    }

    return Date.now() - Number(entry.savedAt) >= state.weatherRefreshMs;
  }

  function scheduleWeatherRefresh() {
    clearWeatherTimer();

    if (!state.weatherAutoRefreshEnabled) {
      return;
    }

    state.weatherTimerId = window.setTimeout(function () {
      state.weatherTimerId = null;
      loadWeather(true);
    }, state.weatherRefreshMs);
  }

  function clearWeatherTimer() {
    if (!state.weatherTimerId) {
      return;
    }

    window.clearTimeout(state.weatherTimerId);
    state.weatherTimerId = null;
  }

  function normalizeWeatherRefreshMs(value) {
    var minutes = Number.parseInt(String(value || ""), 10);

    if (!Number.isFinite(minutes) || minutes < 5) {
      minutes = 30;
    }

    if (minutes > 1440) {
      minutes = 1440;
    }

    return minutes * 60 * 1000;
  }

  function getCacheStorage() {
    try {
      if (window.sessionStorage) {
        return window.sessionStorage;
      }
    } catch (error) {
      logError(error);
    }

    try {
      if (window.localStorage) {
        return window.localStorage;
      }
    } catch (error) {
      logError(error);
    }

    return null;
  }

  function markUnload() {
    try {
      window.sessionStorage.setItem("countertv-chrome-last-unload", "clock-weather-live");
    } catch (error) {
      logError(error);
    }
  }

  function requestJson(url, callback) {
    var xhr = new XMLHttpRequest();

    xhr.open("GET", url, true);
    xhr.setRequestHeader("Cache-Control", "no-store");
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) {
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        callback(new Error("Request failed: " + xhr.status));
        return;
      }

      try {
        callback(null, JSON.parse(xhr.responseText));
      } catch (error) {
        callback(error);
      }
    };
    xhr.onerror = function () {
      callback(new Error("Network error"));
    };
    xhr.send();
  }

  function weatherCodeToLabel(code) {
    var value = Number(code);

    if (value === 0) return "Clear sky";
    if (value === 1) return "Mostly clear";
    if (value === 2) return "Partly cloudy";
    if (value === 3) return "Overcast";
    if (value === 45 || value === 48) return "Fog";
    if (value === 51 || value === 53 || value === 55 || value === 56 || value === 57) return "Drizzle";
    if (value === 61 || value === 63 || value === 65 || value === 66 || value === 67) return "Rain";
    if (value === 71 || value === 73 || value === 75 || value === 77) return "Snow";
    if (value === 80 || value === 81 || value === 82) return "Rain showers";
    if (value === 85 || value === 86) return "Snow showers";
    if (value === 95) return "Thunderstorm";
    if (value === 96 || value === 99) return "Severe storm";
    return "Current conditions";
  }

  function logError(error) {
    if (window.console && typeof window.console.error === "function" && error) {
      window.console.error(error);
    }
  }
}());
