
export const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

const store = {
  get access() { return sessionStorage.getItem("access_token"); },
  get refresh() { return sessionStorage.getItem("refresh_token"); },
  set(tokens) {
    sessionStorage.setItem("access_token", tokens.access_token);
    sessionStorage.setItem("refresh_token", tokens.refresh_token);
  },
  clear() {
    ["access_token", "refresh_token", "user"].forEach((k) => sessionStorage.removeItem(k));
  },
};

export function forceLogout() {
  store.clear();
  window.location.reload();
}

let refreshing = null; // so many requests share ONE refresh call

async function refreshTokens() {
  if (!store.refresh) return false;
  if (!refreshing) {
    refreshing = fetch(`${API_URL}/api/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: store.refresh }),
    })
      .then(async (r) => {
        if (!r.ok) return false;
        store.set(await r.json());
        return true;
      })
      .catch(() => false)
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function raw(path, options = {}, retry = true) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (store.access) headers.Authorization = `Bearer ${store.access}`;

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers });
  } catch {
    throw new Error("Cannot connect to the server. Is the backend running?");
  }

  if (res.status === 401 && retry) {
    if (await refreshTokens()) return raw(path, options, false);
    forceLogout();
    throw new Error("Session expired. Please log in again.");
  }
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data.detail === "string") detail = data.detail;
      else if (Array.isArray(data.detail)) detail = data.detail.map((d) => d.msg).join(", ");
    } catch { /* not JSON */ }
    throw new Error(detail);
  }
  return res;
}

const json = async (path, options) => (await raw(path, options)).json();

export const api = {
  get: (path) => json(path),
  post: (path, body) => json(path, { method: "POST", body: JSON.stringify(body ?? {}) }),
  put: (path, body) => json(path, { method: "PUT", body: JSON.stringify(body ?? {}) }),
  // file download (CSV / Excel) with the login header
  async download(path, filename) {
    const blob = await (await raw(path)).blob();
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  async logout() {
    try {
      await fetch(`${API_URL}/api/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: store.refresh }),
      });
    } catch { /* offline: still log out locally */ }
    forceLogout();
  },
};
