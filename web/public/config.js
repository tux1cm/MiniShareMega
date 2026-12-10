// Public routing only. Never put passwords, API tokens or MEGA sessions here.
// The packaged Desktop uses the shared Neon Functions API; the Pages build
// replaces this file with the public backend URL supplied by the repository.
export const API_BASE = location.protocol==='http:'||location.protocol==='https:'
  ? (location.hostname.endsWith('tauri.localhost')
    ? 'https://br-cool-cloud-bihcb3r4-miniapi.compute.c-5.ap-southeast-1.aws.neon.tech'
    : location.origin)
  : 'http://localhost:8788';
