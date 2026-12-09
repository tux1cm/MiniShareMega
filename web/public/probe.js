import { Storage, sha256 } from './vendor/mega.js';
import { JOURNAL_KEY, safeMetadata, apiBase, remoteName } from './protocol.js';

const $ = id => document.getElementById(id);
const state = { storage: null, root: null, busy: false, task: null, session: null, reports: [] };
const MAX_BLOB = 64 * 1024 * 1024;
let journal = [];
try {
  const value = JSON.parse(localStorage.getItem(JOURNAL_KEY) || '[]');
  if (Array.isArray(value)) journal = value.filter(x => x && typeof x.id === 'string').slice(0, 500);
} catch { /* Corrupt/unavailable local storage is reported before starting an upload. */ }

function log(message, result = 'INFO') {
  const record = { time: new Date().toISOString(), result, message };
  state.reports.push(record);
  $('log').textContent = state.reports.slice(-60).map(x => `${x.time} [${x.result}] ${x.message}`).join('\n');
}
function failure(error) {
  // Never display raw SDK error strings: they can include SID-bearing URLs.
  if (error?.name === 'AbortError') return 'Đã dừng phía client. Cần đối soát remote trước khi thử lại.';
  if (error?.safeMessage) return error.safeMessage;
  return 'Thao tác chưa thành công. Có thể do mạng/CORS, quyền, session hoặc quota; chưa xác định nguyên nhân. Không tự retry upload.';
}
function safeError(message) { return Object.assign(new Error('POC_OPERATION_FAILED'), { safeMessage: message }); }
function controls() {
  const connected = Boolean(state.storage);
  for (const id of ['restore','logout','bind-root','create-root']) $(id).disabled = !connected || state.busy;
  for (const id of ['file','generate','refresh-files']) $(id).disabled = !state.root || state.busy;
  $('login').disabled = state.busy || connected;
  $('cancel').disabled = !state.task;
  $('retry-metadata').disabled = state.busy;
  for (const id of ['api-url','api-token','root-handle','email','password','mfa','test-size']) $(id).disabled = state.busy;
  document.querySelectorAll('#files button').forEach(b => { b.disabled = state.busy; });
}
async function exclusive(work) {
  if (state.busy) return;
  state.busy = true; controls();
  try { await work(); }
  catch (error) { log(failure(error), 'NOT PASS'); $('transfer-status').textContent = failure(error); }
  finally { state.task = null; state.busy = false; controls(); }
}
function persistJournal() {
  if (journal.length > 500) throw safeError('Journal đã đầy. Dừng trước upload; cần xử lý các nhiệm vụ cũ.');
  // Write BEFORE remote upload; failing storage blocks the operation.
  localStorage.setItem(JOURNAL_KEY, JSON.stringify(journal));
  renderJournal();
}
function renderJournal() {
  $('journal').replaceChildren();
  for (const item of journal.slice(-30).reverse()) {
    const li = document.createElement('li');
    li.textContent = `${item.name || 'File thử'} — ${item.status} — ${item.id}`;
    $('journal').append(li);
  }
}
function rootMatches(item) {
  return state.storage && state.root && item.account_id === state.storage.user && item.root_handle === state.root.nodeId;
}
function sessionInMemory(storage) {
  const { key, sid, name, user } = storage.toJSON();
  // Do not retain SDK options containing email/2FA or any login password.
  delete storage.options.password;
  delete storage.options.secondFactorCode;
  delete storage.options.email;
  return { key, sid, name, user, options: { keepalive: false, userAgent: null, fetch: directFetch } };
}
async function freshStorage() {
  // MEGAJS reload() does not rebuild/delete old entries in its existing node map.
  // A fresh in-memory instance avoids stale externally deleted/moved nodes.
  const candidate = Storage.fromJSON({ ...state.session, options: { keepalive: false, userAgent: null, fetch: directFetch } });
  candidate.on('error', () => {});
  await candidate.ready;
  await candidate.reload();
  if (candidate.user !== state.storage.user) throw safeError('Session khôi phục sai tài khoản.');
  state.storage.api.close(); // Stops local listeners only, NOT remote logout.
  state.storage = candidate;
  state.session = sessionInMemory(candidate);
  return candidate;
}
function directFetch(url, options = {}) {
  // Only the MEGA library receives credentials; requests go straight to MEGA.
  // Require TLS even for already-encrypted bulk transfers. Never log URLs.
  const parsed = new URL(typeof url === 'string' ? url : url.url);
  if (parsed.protocol !== 'https:') throw safeError('Từ chối MEGA endpoint không dùng HTTPS.');
  const timeout = AbortSignal.timeout(180_000);
  const signals = [timeout, options.signal, state.task?.controller.signal].filter(Boolean);
  return fetch(url, { ...options, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.any(signals) });
}
async function request(path, body) {
  const base = apiBase($('api-url').value.trim(), location.origin);
  const token = $('api-token').value;
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw safeError(`Metadata chưa xác nhận (HTTP ${response.status}); journal được giữ để thử lại.`);
  return response.json();
}
async function checkBackend() {
  const base = apiBase($('api-url').value.trim(), location.origin);
  const response = await fetch(base + '/v1/health', { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw safeError('Backend Rust chưa phản hồi thành công.');
  const health = await response.json();
  $('backend-status').textContent = health.mode === 'postgres'
    ? 'Rust đang kết nối PostgreSQL. Chưa đồng nghĩa đã nghiệm thu đồng bộ đa thiết bị.'
    : 'Rust đang chạy PROBE-ONLY: chưa kết nối PostgreSQL/Neon, không giả lập metadata thành công.';
  if (health.mode === 'postgres' && $('api-token').value) {
    const binding = await request('/v1/binding');
    if (state.root && (binding.account_id !== state.storage.user || binding.root_handle !== state.root.nodeId)) {
      throw safeError('Backend và trình duyệt đang dùng khác tài khoản/thư mục MEGA.');
    }
  }
  log(`Backend health: ${health.mode}; file proxy: ${health.file_proxy === false ? 'không có' : 'không xác định'}.`);
}

$('login-form').addEventListener('submit', event => {
  event.preventDefault();
  const email = $('email').value.trim();
  const password = $('password').value;
  const mfa = $('mfa').value.trim();
  $('password').value = ''; $('mfa').value = '';
  exclusive(async () => {
    let storage;
    try {
      storage = new Storage({ email, password, secondFactorCode: mfa || undefined, keepalive: false,
        userAgent: null, fetch: directFetch });
      // SDK errors are consumed without printing secret-bearing error objects.
      storage.on('error', () => {});
      await storage.ready;
      if (!storage.user || !storage.root) throw safeError('Không lấy được tài khoản/root MEGA.');
      state.storage = storage;
      state.session = sessionInMemory(storage); // NEVER serialize this into storage/report/backend.
      $('mega-status').textContent = `Đã liên kết MEGA. Account handle: ${storage.user}. Session chỉ trong bộ nhớ.`;
      $('email').value = '';
      log('MEGA login thành công trong tab hiện tại. Chưa kiểm thử khôi phục dài hạn.', 'OBSERVED');
    } catch (error) {
      // Best-effort cleanup if login established a session but the next step failed.
      if (storage?.sid) { try { await storage.close(); } catch { /* no secret logs */ } }
      throw error;
    }
  });
});
$('restore').addEventListener('click', () => exclusive(async () => {
  const savedRoot = state.root?.nodeId;
  state.root = null;
  try {
    await freshStorage();
    if (savedRoot) bindRoot(savedRoot);
    log('Khôi phục session từ bộ nhớ thành công; CHƯA kiểm thử qua restart/tab đóng.', 'OBSERVED');
  } catch (error) {
    state.storage = null;
    state.session = null;
    $('mega-status').textContent = 'Khôi phục thất bại. Đăng nhập lại; journal metadata vẫn giữ.';
    throw error;
  }
}));
$('logout').addEventListener('click', () => exclusive(async () => {
  const storage = state.storage;
  try {
    await storage.close();
    log('Đã yêu cầu MEGA thu hồi session hiện tại.', 'OBSERVED');
  } finally {
    state.storage = null; state.session = null; state.root = null;
    $('api-token').value = '';
    $('mega-status').textContent = 'Đã quên session cục bộ. Nếu mạng lỗi, hãy thu hồi session trong MEGA chính thức.';
    $('root-status').textContent = 'Chưa chọn thư mục'; $('files').replaceChildren();
  }
}));

function bindRoot(handle) {
  const root = state.storage.files[handle];
  if (!root?.directory || root.nodeId === state.storage.root.nodeId || root.nodeId === state.storage.trash?.nodeId ||
      root.nodeId === state.storage.inbox?.nodeId) {
    throw safeError('Chỉ dùng thư mục con thử nghiệm; không chọn toàn bộ Cloud Drive, Inbox hoặc thùng rác.');
  }
  // Require ancestry inside own Cloud Drive, not shared/contact trees or trash.
  let ancestor = root;
  const seen = new Set();
  while (ancestor && ancestor.nodeId !== state.storage.root.nodeId && !seen.has(ancestor.nodeId)) {
    seen.add(ancestor.nodeId); ancestor = ancestor.parent;
  }
  if (ancestor?.nodeId !== state.storage.root.nodeId) throw safeError('Thư mục không thuộc Cloud Drive của tài khoản này.');
  state.root = root;
  $('root-handle').value = root.nodeId;
  $('root-status').textContent = `Thư mục thử: ${root.name}; handle: ${root.nodeId}`;
}
$('bind-root').addEventListener('click', () => exclusive(async () => {
  await freshStorage();
  bindRoot($('root-handle').value.trim());
  renderFiles(); renderJournal();
  log('Đã chọn folder handle. Dùng đúng account/folder handle này trên thiết bị khác.');
}));
$('create-root').addEventListener('click', () => {
  if (!confirm('Tạo một thư mục thử mới trong MEGA thật? Không thay đổi hoặc xóa file cũ.')) return;
  exclusive(async () => {
    const folder = await state.storage.root.mkdir(`MiniShare-Rust-PoC-${crypto.randomUUID()}`);
    bindRoot(folder.nodeId); renderFiles();
    log('Đã tạo thư mục thử nghiệm trong MEGA.', 'OBSERVED');
  });
});

function renderFiles() {
  $('files').replaceChildren();
  if (!state.root) return;
  for (const node of (state.root.children || []).filter(n => !n.directory && n.name.startsWith('ms-poc-'))) {
    const item = journal.find(j => rootMatches(j) && j.node_handle === node.nodeId);
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = `${item?.name || node.name} — ${(node.size / 1048576).toFixed(2)} MB `;
    const button = document.createElement('button');
    button.textContent = 'Tải trực tiếp + kiểm SHA-256';
    button.addEventListener('click', () => download(node));
    button.disabled = state.busy;
    li.append(text, button); $('files').append(li);
  }
}
async function reloadRoot() {
  const handle = state.root.nodeId;
  await freshStorage();
  bindRoot(handle); renderFiles();
}
$('refresh-files').addEventListener('click', () => exclusive(reloadRoot));

function progress(bytes, total, started, phase) {
  const elapsed = Math.max(0.001, (performance.now() - started) / 1000);
  $('progress').value = total ? Math.min(99, bytes * 100 / total) : 0;
  $('transfer-status').textContent = `${phase}: ${(bytes / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB · ${(bytes / 1048576 / elapsed).toFixed(2)} MB/s`;
}
async function hashSource(source, signal) {
  const hash = sha256.create();
  const started = performance.now();
  for (let offset = 0; offset < source.size; offset += 1024 * 1024) {
    signal.throwIfAborted();
    hash.update(await source.chunk(offset, Math.min(source.size, offset + 1024 * 1024)));
    progress(Math.min(source.size, offset + 1024 * 1024), source.size, started, 'Đọc/hash nguồn, chưa phải tốc độ mạng');
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return hash.digest().reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
}
function abortPromise(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}
async function upload(source) {
  await exclusive(async () => {
    const task = { controller: new AbortController(), stream: null };
    state.task = task; controls();
    const signal = task.controller.signal;
    const cancelled = abortPromise(signal);
    cancelled.catch(() => {});
    const id = crypto.randomUUID();
    const record = { id, account_id: state.storage.user, root_handle: state.root.nodeId,
      name: source.name, size: source.size, mime: source.mime, status: 'hashing' };
    journal.push(record); persistJournal();
    record.sha256 = await hashSource(source, signal);
    record.status = 'uploading'; persistJournal();
    const started = performance.now();
    const stream = state.root.upload({
      name: remoteName(id), size: source.size, forceHttps: true,
      handleRetries: (tries, error, callback) => {
        if (signal.aborted || tries > 3) { callback(signal.aborted ? signal.reason : error); return; }
        setTimeout(() => callback(signal.aborted ? signal.reason : undefined), 500 * 2 ** tries);
      },
    });
    task.stream = stream;
    const completed = new Promise((resolve, reject) => { stream.once('complete', resolve); stream.once('error', reject); });
    // Attach rejection handlers immediately: completion can fail before the source pump ends.
    const completion = Promise.race([completed, cancelled]);
    completion.catch(() => {});
    stream.on('progress', value => progress(value.bytesUploaded || 0, source.size, started, 'Upload MEGA'));
    try {
      for (let offset = 0; offset < source.size; offset += 1024 * 1024) {
        signal.throwIfAborted();
        const chunk = await source.chunk(offset, Math.min(source.size, offset + 1024 * 1024));
        await Promise.race([new Promise((resolve, reject) => stream.write(chunk, err => err ? reject(err) : resolve())), completion.then(() => {}),
          cancelled]);
      }
      stream.end();
      const node = await completion;
      // A completed upload can race with cancellation: preserve its handle BEFORE checking abort.
      record.node_handle = node.nodeId;
      record.status = 'pending_metadata'; persistJournal();
      if (node.size !== source.size) throw safeError('MEGA node size khác nguồn. Không commit metadata.');
      const seconds = (performance.now() - started) / 1000;
      log(`Upload hoàn tất: ${source.size} bytes / ${seconds.toFixed(2)}s. Chưa xác nhận SHA-256 bản tải về.`, 'OBSERVED');
      $('progress').value = 100;
      await commitRecord(record).catch(error => { log(failure(error), 'PENDING METADATA'); });
    } catch (error) {
      record.status = record.node_handle ? 'pending_metadata' : 'needs_reconciliation';
      persistJournal();
      stream.destroy();
      throw error;
    } finally {
      renderFiles();
    }
  });
}
$('file').addEventListener('change', event => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file || file.size <= 0) return;
  upload({ name: file.name, size: file.size, mime: file.type || 'application/octet-stream',
    chunk: async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()) });
});
$('generate').addEventListener('click', () => {
  const mb = Number($('test-size').value);
  if (!Number.isInteger(mb) || mb < 1 || mb > 1024) return;
  if (!confirm(`Upload file thử ${mb} MB lên MEGA thật? File không chứa dữ liệu cá nhân.`)) return;
  const size = mb * 1024 * 1024;
  const seed = crypto.getRandomValues(new Uint8Array(65536));
  upload({ name: `test-${mb}MiB.bin`, size, mime: 'application/octet-stream',
    chunk: async (a, b) => { const out = new Uint8Array(b - a); for (let i = 0; i < out.length; i++) out[i] = seed[(a + i) % seed.length]; return out; } });
});
$('cancel').addEventListener('click', () => {
  state.task?.controller.abort(new DOMException('Cancelled', 'AbortError'));
  state.task?.stream?.destroy();
});

async function commitRecord(record) {
  if (!rootMatches(record)) throw safeError('Journal không thuộc account/root đang chọn; không commit.');
  const metadata = safeMetadata(Object.fromEntries(['id','account_id','root_handle','node_handle','name','size','mime','sha256'].map(k => [k, record[k]])));
  const binding = await request('/v1/binding');
  if (binding.account_id !== record.account_id || binding.root_handle !== record.root_handle) {
    throw safeError('Backend binding khác MEGA account/root; không gửi metadata.');
  }
  await request('/v1/files/commit', metadata);
  record.status = 'committed'; persistJournal();
  log('Backend xác nhận metadata theo UUID idempotent. Chưa phải test đồng bộ đa thiết bị.', 'OBSERVED');
}
$('retry-metadata').addEventListener('click', () => exclusive(async () => {
  if (!state.root) throw safeError('Cần đăng nhập và chọn đúng thư mục trước khi đối soát.');
  await reloadRoot();
  for (const record of journal.filter(rootMatches)) {
    if (record.status === 'committed') continue;
    if (!record.node_handle) {
      const matches = state.root.children.filter(n => !n.directory && n.name === remoteName(record.id) && n.size === record.size);
      if (matches.length !== 1 || !record.sha256) {
        log('Chưa xác định được một node duy nhất cho nhiệm vụ. Không tự upload lại hoặc xóa remote.', 'NOT PASS');
        continue;
      }
      record.node_handle = matches[0].nodeId;
      record.status = 'pending_metadata'; persistJournal();
    }
    // Confirm node still exists in bound folder before metadata commit.
    if (!state.root.children.some(n => n.nodeId === record.node_handle && n.size === record.size)) {
      throw safeError('Remote node đã mất/di chuyển/thay đổi; không commit.');
    }
    await commitRecord(record);
  }
}));

function download(node) {
  // Native picker MUST be invoked before first await, in the user gesture.
  let destination = null;
  if (node.size > MAX_BLOB) {
    if (!window.showSaveFilePicker) {
      log('Browser không có stream-to-disk picker; từ chối buffer file >64 MiB.', 'BLOCKED');
      return;
    }
    const record = journal.find(j => rootMatches(j) && j.node_handle === node.nodeId);
    destination = window.showSaveFilePicker({ suggestedName: record?.name || node.name });
  }
  exclusive(async () => {
    let writable = null;
    const task = { controller: new AbortController(), stream: null };
    state.task = task; controls();
    const signal = task.controller.signal;
    const record = journal.find(j => rootMatches(j) && j.node_handle === node.nodeId);
    try {
      if (destination) writable = await (await destination).createWritable();
      const hash = sha256.create(), parts = [];
      const stream = node.download({ forceHttps: true, maxConnections: 2 });
      task.stream = stream;
      stream.on('error', () => {});
      let bytes = 0;
      const started = performance.now();
      for await (const chunk of stream) {
        signal.throwIfAborted();
        bytes += chunk.length;
        if (bytes > node.size) throw safeError('Download vượt kích thước metadata.');
        hash.update(chunk);
        if (writable) await writable.write(chunk);
        else parts.push(chunk);
        progress(bytes, node.size, started, 'Download + giải mã/hash MEGA');
      }
      if (bytes !== node.size) throw safeError('Download thiếu bytes.');
      const digest = hash.digest().reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
      if (record?.sha256 && digest !== record.sha256) throw safeError('SHA-256 KHÔNG KHỚP. Không công bố file hoàn tất.');
      if (writable) { await writable.close(); writable = null; }
      else {
        const url = URL.createObjectURL(new Blob(parts));
        const anchor = document.createElement('a'); anchor.href = url; anchor.download = record?.name || node.name;
        anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      $('progress').value = 100;
      log(`Download ${bytes} bytes; SHA-256 ${digest}; ${record?.sha256 ? 'khớp nguồn' : 'chưa có hash nguồn để so sánh'}; ${((performance.now()-started)/1000).toFixed(2)}s.`,
        record?.sha256 ? 'OBSERVED HASH MATCH' : 'UNVERIFIED SOURCE');
    } finally {
      if (writable) { try { await writable.abort(); } catch { /* no logs */ } }
    }
  });
}
$('export-report').addEventListener('click', () => {
  const report = { version: 1, created_at: new Date().toISOString(), claims: {
    desktop: 'NOT TESTED', android: 'NOT TESTED', github_pages: 'NOT TESTED',
    long_lived_session: 'NOT TESTED', postgres_multidevice: 'NOT TESTED',
  }, observations: state.reports };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'minishare-poc-report.json'; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('check-backend').addEventListener('click', () => exclusive(checkBackend));
window.addEventListener('beforeunload', event => {
  if (state.busy || state.storage) { event.preventDefault(); event.returnValue = ''; }
});
renderJournal(); controls();
checkBackend().catch(() => { $('backend-status').textContent = 'Không kết nối được backend Rust. Kiểm tra địa chỉ.'; });
