(function () {
  var WEATHER_REFRESH_MS = 30 * 60 * 1000;
  var WEATHER_CACHE_KEY = "countertv-weather-cache";
  var CLOCK_TIMEZONE = "America/Los_Angeles";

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
    updateClock();
    hydrateWeatherFromCache();
    loadWeather();

    window.addEventListener("beforeunload", markUnload);
    window.addEventListener("pagehide", markUnload);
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
            timeZone: CLOCK_TIMEZONE
          })
        );
      }
    } catch (error) {
      logError(error);
    }

    return new Date();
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

  function loadWeather() {
    var cached = readWeatherCache();

    if (cached && !isWeatherCacheStale(cached)) {
      renderWeather(cached.payload);
      return;
    }

    requestJson("/api/weather", function (error, payload) {
      if (error || !payload || !payload.current) {
        logError(error);

        if (cached && cached.payload) {
          renderWeather(cached.payload);
          return;
        }

        elements.weatherCondition.textContent = "Weather unavailable";
        elements.weatherMeta.textContent = "Check the network connection to refresh current conditions.";
        return;
      }

      writeWeatherCache(payload);
      renderWeather(payload);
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

    return Date.now() - Number(entry.savedAt) >= WEATHER_REFRESH_MS;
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
