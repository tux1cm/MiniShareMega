# Security model

## Lock screen is backed by authorization

Không chỉ che DOM. Mọi endpoint catalog, Chat, vault/grant, mutation và device enrollment yêu cầu bearer
session hợp lệ. Password PBKDF2-SHA256 600.000 vòng + salt ngẫu nhiên; token 32 bytes ngẫu nhiên,
server chỉ lưu SHA-256, Web 12 giờ, Desktop device credential cho đến khi bị thu hồi.
Rate limiting trong process là best-effort, không đủ cho public multi-instance hardening.

## MEGA trust boundary — important

Để Web/Android chỉ nhập mật khẩu MiniShare mà vẫn truyền file trực tiếp, backend giữ session MEGA
được mã hóa và phát grant sau mở khóa. Grant chứa account master key + SID: **quyền tài khoản**,
không phải presigned URL giới hạn từng file như S3. Folder guard của client chống thao tác nhầm,
không giới hạn một người đã trích xuất credential và tự gọi API MEGA.

Chỉ dùng một chủ trên thiết bị tin cậy. Không phát grant cho người khác. XSS/malware hoặc người có
quyền debug tab đã mở khóa có thể lấy grant. Không claim end-to-end zero-knowledge đối với backend.

Khóa/đăng xuất:
- Xóa token/runtime state khỏi tab, ẩn/inert UI và revoke MiniShare session.
- Không tự revoke SID MEGA dùng chung vì sẽ làm gián đoạn các thiết bị khác.
- Không thu hồi được grant mà người đã mở khóa từng sao chép. Muốn thu hồi tận gốc, dùng MEGA
  chính thức thu hồi session rồi liên kết lại backend. Đây là giới hạn rõ ràng của mô hình.
- Browser session restore/duplicate-tab có thể giữ sessionStorage tùy trình duyệt; đóng tab không
  phải cơ chế mật mã thu hồi tức thời. Token server vẫn hết hạn sau 12 giờ.

## At rest

- Backend master key: Windows Credential Manager, hoặc host secret manager qua env trên Linux.
- Vault/catalog/messages/events: AES-GCM + nonce ngẫu nhiên + AAD theo loại record/UUID/revision.
- Device credential Desktop: Windows Credential Manager, bound theo backend URL.
- Desktop source journal: AES-GCM; source handle không cho JS tự đọc arbitrary path.
- Web journal: IndexedDB AES-GCM, CryptoKey non-extractable; không lưu MEGA session/key/password.
  CryptoKey này không chống XSS cùng origin, chỉ tránh lưu plaintext metadata.
- Android pending MediaStore URIs: private app preferences; không chứa MEGA/session key.
- DB/volume backup phải đi cùng master key bảo mật; mất key có thể mất khả năng đọc metadata.

Không in secret, raw SDK error, SQL error hoặc SID-bearing URL. Không thu heap/network bodies sau login.
Không đưa vault, master key, token, private config vào static bundle, log, GitHub hoặc chat.

## Deployment not yet approved

Default loopback. Public deployment cần HTTPS, origin allowlist, disable setup, rate-limit bền vững,
trusted proxy configuration, backup/restore kiểm chứng và MEGA developer/API terms approval.
Docker không tự tạo tài khoản/DB, không bật billing. Public host secrets bootstrap cần cấu hình riêng.

## Deletion and integrity

File delete server tin receipt từ client đã xác thực, không tự kiểm tra MEGA khi không có SDK server.
No file bytes in API/DB. Download size + SHA-256 trước publish; MEGAJS kiểm MAC của transfer đầy đủ.
Retry uncertain upload xác định bằng UUID + size + full hash trước reuse. Không auto-delete orphan.
Xóa Chat scrub historical body trong change log rồi emit tombstone; PostgreSQL MVCC/backups vẫn có
thể chứa bản cũ theo retention. Không claim forensic secure erase.

Backend local SQLite tests không chứng minh Postgres isolation/network hoặc tính ổn định SDK thật.
