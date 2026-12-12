(function () {
  const TOKEN_KEY = 'token';

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
  }
  function setToken(token) {
    try { localStorage.setItem(TOKEN_KEY, token); } catch (e) { /* storage blocked */ }
  }
  function clearToken() {
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* storage blocked */ }
  }
  function goToLogin() {
    window.location.href = 'login.html';
  }
  function logout() {
    clearToken();
    goToLogin();
  }

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  }

  // One place for every backend call: base URL, token header, JSON, errors, expired sessions.
  async function apiFetch(path, options = {}) {
    const { method = 'GET', body, auth = true } = options;
    const headers = {};

    if (body !== undefined) headers['Content-Type'] = 'application/json';

    if (auth) {
      const token = getToken();
      if (!token) {
        goToLogin();
        throw new ApiError('Please log in first.', 401);
      }
      headers.Authorization = 'Bearer ' + token;
    }

    let response;
    try {
      response = await fetch(window.API_BASE_URL + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      throw new ApiError('Cannot reach the server. It may be waking up, so please wait a moment and try again.', 0);
    }

    let data = null;
    try { data = await response.json(); } catch (e) { /* response had no JSON body */ }

    if (response.status === 401 && auth) {
      clearToken();
      goToLogin();
      throw new ApiError('Your session expired. Please log in again.', 401);
    }

    if (!response.ok) {
      throw new ApiError((data && data.message) || 'Something went wrong. Please try again.', response.status);
    }

    return data;
  }

  function showSpinner(element) {
    element.textContent = '';
    const spinner = document.createElement('div');
    spinner.className = 'spinner';
    element.appendChild(spinner);
  }

  window.api = { fetch: apiFetch, getToken, setToken, clearToken, logout, ApiError };
  window.ui = { showSpinner };
})();