export const JOURNAL_KEY = 'minishare-mega.poc.metadata-journal.v1';
export function safeMetadata(value) {
  const keys = ['id','account_id','root_handle','node_handle','name','size','mime','sha256'];
  if (!value || keys.some(k => value[k] === undefined) || Object.keys(value).some(k => !keys.includes(k))) {
    throw new Error('INVALID_METADATA');
  }
  if (!/^[0-9a-f-]{36}$/.test(value.id) || !/^[0-9a-f]{64}$/.test(value.sha256) ||
      !Number.isSafeInteger(value.size) || value.size <= 0) throw new Error('INVALID_METADATA');
  for (const k of ['account_id','root_handle','node_handle']) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(value[k])) throw new Error('INVALID_METADATA');
  }
  return Object.fromEntries(keys.map(k => [k,value[k]]));
}
export function apiBase(input, origin) {
  const url = new URL(input || origin);
  if (url.username || url.password || url.search || url.hash || !['http:','https:'].includes(url.protocol)) throw new Error('INVALID_API');
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('HTTPS_REQUIRED');
  return url.href.replace(/\/$/, '');
}
export function remoteName(id) { return `ms-poc-${id}`; }
