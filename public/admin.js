(function () {
  var state = {
    items: [],
    toastTimerId: null,
    username: ""
  };

  var elements = {
    appPanel: document.getElementById("app-panel"),
    authPanel: document.getElementById("auth-panel"),
    emptyState: document.getElementById("empty-state"),
    loginForm: document.getElementById("login-form"),
    logoutButton: document.getElementById("logout-button"),
    mediaList: document.getElementById("media-list"),
    refreshButton: document.getElementById("refresh-button"),
    saveButton: document.getElementById("save-button"),
    sessionLabel: document.getElementById("session-label"),
    toast: document.getElementById("toast"),
    uploadFiles: document.getElementById("upload-files"),
    uploadForm: document.getElementById("upload-form")
  };

  elements.loginForm.addEventListener("submit", handleLoginSubmit);
  elements.logoutButton.addEventListener("click", handleLogout);
  elements.refreshButton.addEventListener("click", function () {
    void loadLibrary();
  });
  elements.saveButton.addEventListener("click", function () {
    void saveLibrary();
  });
  elements.uploadForm.addEventListener("submit", handleUploadSubmit);

  void initialize();

  async function initialize() {
    var session = await requestJson("GET", "/api/admin/session");

    if (session && session.authenticated) {
      state.username = session.username || "admin";
      showApp();
      await loadLibrary();
      return;
    }

    showLogin();
  }

  async function handleLoginSubmit(event) {
    var payload;
    var result;

    event.preventDefault();
    payload = {
      password: document.getElementById("password").value,
      username: document.getElementById("username").value
    };

    result = await requestJson("POST", "/api/admin/login", payload);

    if (!result || !result.authenticated) {
      showToast((result && result.error) || "Login failed");
      return;
    }

    state.username = result.username || payload.username;
    showApp();
    await loadLibrary();
    elements.loginForm.reset();
    showToast("Signed in");
  }

  async function handleLogout() {
    await requestJson("POST", "/api/admin/logout", {});
    state.items = [];
    state.username = "";
    elements.mediaList.innerHTML = "";
    showLogin();
    showToast("Signed out");
  }

  async function handleUploadSubmit(event) {
    var files;
    var formData;
    var index;
    var result;

    event.preventDefault();
    files = elements.uploadFiles.files;

    if (!files || !files.length) {
      showToast("Choose one or more video files first");
      return;
    }

    formData = new FormData();
    for (index = 0; index < files.length; index += 1) {
      formData.append("files", files[index]);
    }

    result = await requestMultipart("/api/admin/upload", formData);

    if (!result || !Array.isArray(result.items)) {
      showToast((result && result.error) || "Upload failed");
      return;
    }

    elements.uploadForm.reset();
    state.items = normalizeItems(result.items);
    renderLibrary();
    showToast("Uploaded " + result.uploaded + " file" + (result.uploaded === 1 ? "" : "s"));
  }

  async function loadLibrary() {
    var result = await requestJson("GET", "/api/admin/library");

    if (!result || !Array.isArray(result.items)) {
      showToast((result && result.error) || "Unable to load library");
      return;
    }

    state.items = normalizeItems(result.items);
    renderLibrary();
  }

  async function saveLibrary() {
    var payload = {
      items: state.items.map(function (item, index) {
        return {
          enabled: item.enabled,
          id: item.id,
          order: index,
          title: item.title
        };
      })
    };
    var result = await requestJson("POST", "/api/admin/library", payload);

    if (!result || !Array.isArray(result.items)) {
      showToast((result && result.error) || "Unable to save playlist");
      return;
    }

    state.items = normalizeItems(result.items);
    renderLibrary();
    showToast("Playlist saved");
  }

  async function deleteItem(id) {
    var result;

    if (!window.confirm("Delete this video from the local library?")) {
      return;
    }

    result = await requestJson("DELETE", "/api/admin/media/" + encodeURIComponent(id));

    if (!result || !Array.isArray(result.items)) {
      showToast((result && result.error) || "Unable to delete video");
      return;
    }

    state.items = normalizeItems(result.items);
    renderLibrary();
    showToast("Video deleted");
  }

  function showLogin() {
    elements.authPanel.className = "panel auth-panel";
    elements.appPanel.className = "panel app-panel hidden";
  }

  function showApp() {
    elements.sessionLabel.textContent = "Signed in as " + state.username;
    elements.authPanel.className = "panel auth-panel hidden";
    elements.appPanel.className = "panel app-panel";
  }

  function renderLibrary() {
    var fragment = document.createDocumentFragment();

    elements.mediaList.innerHTML = "";
    elements.emptyState.className = state.items.length ? "empty hidden" : "empty";

    state.items.forEach(function (item, index) {
      fragment.appendChild(renderItem(item, index));
    });

    elements.mediaList.appendChild(fragment);
  }

  function renderItem(item, index) {
    var article = document.createElement("article");
    var order = document.createElement("div");
    var main = document.createElement("div");
    var controls = document.createElement("div");
    var upButton = document.createElement("button");
    var downButton = document.createElement("button");
    var titleInput = document.createElement("input");
    var meta = document.createElement("div");
    var enabledLabel = document.createElement("label");
    var enabledInput = document.createElement("input");
    var deleteButton = document.createElement("button");

    article.className = "media-item";

    order.className = "media-order";
    upButton.className = "button ghost order-button";
    upButton.textContent = "↑";
    upButton.disabled = index === 0;
    upButton.addEventListener("click", function () {
      moveItem(index, index - 1);
    });

    downButton.className = "button ghost order-button";
    downButton.textContent = "↓";
    downButton.disabled = index === state.items.length - 1;
    downButton.addEventListener("click", function () {
      moveItem(index, index + 1);
    });

    order.appendChild(upButton);
    order.appendChild(downButton);

    main.className = "media-main";
    titleInput.className = "media-title";
    titleInput.value = item.title;
    titleInput.addEventListener("input", function (event) {
      state.items[index].title = event.target.value;
    });

    meta.className = "media-meta";
    meta.innerHTML =
      "<span>" +
      escapeHtml(item.originalName) +
      "</span><span>" +
      formatBytes(item.sizeBytes) +
      "</span><span>" +
      escapeHtml(item.mimeType) +
      "</span>";

    main.appendChild(titleInput);
    main.appendChild(meta);

    controls.className = "media-controls";
    enabledLabel.className = "toggle";
    enabledInput.type = "checkbox";
    enabledInput.checked = item.enabled;
    enabledInput.addEventListener("change", function (event) {
      state.items[index].enabled = event.target.checked;
    });
    enabledLabel.appendChild(enabledInput);
    enabledLabel.appendChild(document.createTextNode("Active"));

    deleteButton.className = "button ghost";
    deleteButton.textContent = "Delete";
    deleteButton.addEventListener("click", function () {
      void deleteItem(item.id);
    });

    controls.appendChild(enabledLabel);
    controls.appendChild(deleteButton);

    article.appendChild(order);
    article.appendChild(main);
    article.appendChild(controls);

    return article;
  }

  function moveItem(fromIndex, toIndex) {
    var movedItem;

    if (toIndex < 0 || toIndex >= state.items.length) {
      return;
    }

    movedItem = state.items.splice(fromIndex, 1)[0];
    state.items.splice(toIndex, 0, movedItem);
    renderLibrary();
  }

  function normalizeItems(items) {
    return items
      .slice()
      .sort(function (left, right) {
        return Number(left.order || 0) - Number(right.order || 0);
      })
      .map(function (item) {
        return {
          enabled: item.enabled !== false,
          id: item.id,
          mimeType: item.mimeType || "video/mp4",
          order: Number(item.order || 0),
          originalName: item.originalName || item.filename || "video.mp4",
          sizeBytes: Number(item.sizeBytes || 0),
          title: item.title || item.originalName || "Video",
          url: item.url || ""
        };
      });
  }

  function requestJson(method, url, body) {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();

      xhr.open(method, url, true);
      xhr.setRequestHeader("Cache-Control", "no-store");
      if (body && !(body instanceof FormData)) {
        xhr.setRequestHeader("Content-Type", "application/json; charset=utf-8");
      }

      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) {
          return;
        }

        if (!xhr.responseText) {
          resolve(xhr.status >= 200 && xhr.status < 300 ? {} : null);
          return;
        }

        try {
          resolve(JSON.parse(xhr.responseText));
        } catch (error) {
          resolve(null);
        }
      };

      xhr.onerror = function () {
        resolve(null);
      };

      xhr.send(body && !(body instanceof FormData) ? JSON.stringify(body) : body || null);
    });
  }

  function requestMultipart(url, formData) {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();

      xhr.open("POST", url, true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) {
          return;
        }

        try {
          resolve(JSON.parse(xhr.responseText));
        } catch (error) {
          resolve(null);
        }
      };
      xhr.onerror = function () {
        resolve(null);
      };
      xhr.send(formData);
    });
  }

  function formatBytes(bytes) {
    var units = ["B", "KB", "MB", "GB"];
    var size = Number(bytes || 0);
    var unitIndex = 0;

    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024;
      unitIndex += 1;
    }

    return size.toFixed(unitIndex === 0 ? 0 : 1) + " " + units[unitIndex];
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(messageText) {
    if (state.toastTimerId) {
      window.clearTimeout(state.toastTimerId);
      state.toastTimerId = null;
    }

    elements.toast.textContent = messageText;
    elements.toast.className = "toast visible";
    state.toastTimerId = window.setTimeout(function () {
      elements.toast.className = "toast";
      state.toastTimerId = null;
    }, 2800);
  }
}());
