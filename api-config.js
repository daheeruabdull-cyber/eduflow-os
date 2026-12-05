/**
 * Eduflow OS - Dynamic Cloud API Base URL Configuration Engine
 * File: api-config.js
 */
const API_BASE_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ? 'http://localhost:5000/api'
  : '/api';

window.API_BASE_URL = API_BASE_URL;

// Attach the stored JWT to every /api/* request. Server routes now
// require authentication and derive the tenant from the token, so
// dashboard fetches that previously sent no token would otherwise 401.
(function () {
  if (typeof window === 'undefined' || !window.fetch) return;
  const originalFetch = window.fetch.bind(window);
  window.fetch = function (resource, init) {
    const url = typeof resource === 'string' ? resource : (resource && resource.url) || '';
    if (url.includes('/api/') && !url.includes('/api/auth/login') && !url.includes('/api/login')) {
      const token = localStorage.getItem('eduflow_jwt_token') || localStorage.getItem('authToken');
      if (token) {
        init = init || {};
        init.headers = new Headers(init.headers || {});
        if (!init.headers.has('Authorization')) init.headers.set('Authorization', 'Bearer ' + token);
      }
    }
    return originalFetch(resource, init);
  };
})();
