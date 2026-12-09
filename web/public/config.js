// Public routing only. Never put passwords, API tokens or MEGA sessions here.
export const API_BASE = location.protocol==='http:'||location.protocol==='https:'
  ? (location.hostname.endsWith('tauri.localhost')?'http://localhost:8788':location.origin)
  : 'http://localhost:8788';
