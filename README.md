# MiniShareMega

Backend Rust + Web dùng lại bố cục MiniShare Neon + Desktop Rust/Tauri + Android/Tauri.
**Không migration dữ liệu; không sửa hai dự án Neon/Google.**

## Trạng thái: đang hoàn thiện và nghiệm thu

- Ưu tiên hiện tại: hoàn thiện **Desktop + Web**; Android/APK tạm dừng theo yêu cầu.

- Đã kiểm chứng Web local: login MEGA, tạo folder thử, upload 1 MiB trong 2,91s,
  download trong 3,54s và SHA-256 khớp nguồn. Không proxy nội dung qua Rust/Neon.
- Đó là PoC riêng, KHÔNG chứng minh Neon/đa thiết bị/file lớn/Android đã PASS.
- API/catalog mới đang thử bằng SQLite local thật. Màn hình luôn ghi rõ `local-sqlite`.
- Đã nối project Neon mới qua backend local port 8789; chưa deploy host Rust hoặc publish GitHub Pages.
- Xem `docs/VERIFICATION.md` và `docs/SECURITY.md` để biết chính xác phần đã/chưa đạt.
- Triển khai Web: `docs/WEB-DEPLOYMENT.md`. Workflow Pages chờ URL backend HTTPS công khai.

## Cách dùng mục tiêu

| Nền tảng | Mở ứng dụng |
|---|---|
| Desktop | Cấu hình lần đầu; sau đó tự lấy device credential từ Windows Credential Manager |
| Web | Nhập mật khẩu MiniShare; F5 giữ phiên, tab mới cần mở khóa |
| Android | Nhập mật khẩu MiniShare, không cần nhập tài khoản MEGA mỗi lần |

Chủ ứng dụng liên kết MEGA một lần ở `setup.html`. Backend mã hóa session/key, không ghi vào source,
GitHub Pages hoặc log. Sau mở khóa, client nhận grant ở runtime để truyền file trực tiếp.
Đây là mô hình **tin backend và thiết bị đã mở khóa**; MEGA grant có phạm vi tài khoản, không phải
quyền tạm chỉ cho một file. Đọc giới hạn thu hồi quyền trong tài liệu bảo mật.

## Chạy local trên Windows

Yêu cầu Rust MSVC + Visual Studio C++ Build Tools, Node.js/npm; Desktop dùng WebView2.

```powershell
# Trong web/
npm ci --ignore-scripts
npm run build
npm run check

# Trong workspace root
cargo test --release --locked
cargo run --release --locked
```

Mở bằng **trình duyệt nội bộ OpenCode**: `http://localhost:8788`.
Không tự mở trình duyệt ngoài.

Lần đầu:
1. Trang khóa hiện liên kết cấu hình. Chủ mở `http://localhost:8788/setup.html`.
2. Chọn mật khẩu MiniShare ít nhất 6 ký tự, tự nhập MEGA email/password/2FA trong giao diện.
3. Chọn folder thử có sẵn hoặc duyệt tạo folder mới. Không import file cũ.
4. Sau cấu hình, chỉ dùng mật khẩu MiniShare trên Web/Android.

Mặc định dữ liệu local ở `%LOCALAPPDATA%/MiniShareMega/backend`.
Master key nằm trong Windows Credential Manager. Catalog, Chat, vault và event payload trong DB
được mã hóa AES-256-GCM, không phải JSON cleartext. Không mất master key/DB nếu còn muốn đọc dữ liệu.
`MINISHARE_DATA_DIR` cho phép đổi thư mục riêng. Không dùng biến/cấu hình từ hai dự án cũ.

## Build sản phẩm

```powershell
.\build.ps1 -Desktop
```

- `release/MiniShareBackend.exe`: backend độc lập, embed Web static.
- `release/MiniShareMega.exe`: Desktop Rust/Tauri, embed UI; chạy backend local nếu dùng URL local
  và chưa có service nghe trên port 8788. Nếu dùng cloud, cấu hình cùng URL backend cloud.
- Desktop settings có chọn thư mục download, device enrollment, queue nguồn file mã hóa,
  single-instance và tray. Đóng cửa sổ ẩn xuống tray; menu tray có “Thoát hoàn toàn”.
- File download được kiểm hash trước công bố, `.part` không ghi đè file đích có sẵn.
- Backend/data không nằm chung executable; không copy vault/credential sang máy khác.

Desktop tray là host WebView2, không phải port từng lệnh vẽ Win32 C. Bố cục sản phẩm dùng Web Neon;
chưa có bằng chứng Rust/WebView nhẹ RAM hơn bản C cũ.

### Android

Máy build có Android Studio JDK, Android SDK/NDK và target Rust aarch64:

```powershell
rustup target add aarch64-linux-android
# Trong desktop/
npm ci --ignore-scripts
.\android-build.ps1
```

App ID mới: `com.minishare.mega`, không cài đè Neon/Google.
Chọn **cùng backend HTTPS** như Desktop/Web bằng nút “Địa chỉ backend” tại màn hình khóa.
Android không chạy server/database riêng, không ghi nhớ quyền mở tự động như Desktop.

Plugin Android dùng MediaStore `Downloads/MiniShare`, file `IS_PENDING` đến khi hash hợp lệ,
ghi chunk trên executor, không gom toàn bộ file vào RAM. Foreground service có notification khi truyền.
**Engine transfer vẫn thuộc WebView:** chưa phải WorkManager/native durable background engine;
chưa bảo đảm truyền tiếp khi Android đình chỉ WebView, Force Stop hoặc hạn chế pin OEM.
Upload sau đóng app có thể cần chọn lại file. Không gọi đây là resume theo byte.

## Kiến trúc

```text
Desktop / Web / Android
    ├── JSON metadata + Chat + lock session → Rust Axum → Neon PostgreSQL
    └── encrypted upload/download trực tiếp ↔ MEGA
```

Local mode thay Neon bằng SQLite để chạy/nghiệm thu trước, KHÔNG phải cloud sync hoàn chỉnh.
Backend dùng `sqlx::Any` với schema SQL tương thích hai engine, UUID typed, payload allowlist,
JSON cap 16 KiB và exact-origin CORS. Không có route proxy binary hoặc public download link.

- Chat trang gần nhất 50 tin; tải cũ theo cursor. Không reload toàn lịch sử mỗi thao tác.
- Catalog snapshot ban đầu + revision change log/tombstone tăng dần.
- Counter cập nhật trong transaction có lock, không dùng sequence cấp trước commit.
- Không polling định kỳ giữ Neon compute thức. Manual refresh/visibility refresh.
- File UUID độc lập node handle; upload retry tìm node UUID và kiểm hash trước reuse.
- Metadata commit thất bại giữ journal mã hóa; retry không upload lại file đã xác định.
- Xóa tin giữ file; xóa file dùng intent → MEGA delete → metadata finalize + cascade/tombstone.
- Rename/move là **tên/thư mục logic trong catalog**, node MEGA giữ tên UUID ổn định. Tránh
  transaction phân tán cho đổi tên/move. Không tự đồng bộ thao tác từ ứng dụng MEGA ngoài vào catalog.
- Chỉ xóa folder rỗng, không tự đệ quy dọn file.

### Tự nhận lại file khi liên kết MEGA

- File MiniShare mới có metadata khôi phục trong **thuộc tính node được MEGA mã hóa**:
  UUID, tên gốc, thư mục logic, MIME, kích thước và SHA-256. Không chứa Chat/session/key.
- Khi mở khóa hoặc bấm Làm mới, client tự nhận các record còn thiếu vào backend đang dùng.
  Không upload lại nội dung, không tải toàn bộ file để lập danh sách.
- Catalog hiện có vẫn là nguồn quyết định tên/thư mục; không tự ghi đè record có sẵn,
  không vượt tombstone/delete-intent hay tự chọn khi UUID trùng.
- File của bản thử trước khi có metadata này cần mở **bản local của dự án mới** đã cập nhật
  một lần để bổ sung thuộc tính. Không đọc/migration hai dự án Neon/Google cũ.
- Chỉ nhận file MiniShare có metadata hợp lệ trong đúng thư mục đã liên kết; không tự nhập
  mọi file ngoài MiniShare trong tài khoản. Chat vẫn ở database, không khôi phục từ MEGA.
- Khôi phục danh sách chưa phải kiểm chứng lại toàn bộ bytes; download vẫn kiểm SHA-256.

`web/public/storage.js` độc lập UI/SQL. Adapter MEGAJS 1.3.10 **không chính thức**.
Rust ở backend và native host/IO; không gọi adapter JavaScript là SDK Rust chính thức.

## Neon + host Rust + GitHub Pages

Chưa chọn/cấp quyền các tài nguyên này, nên chưa thể dùng cùng dữ liệu từ các máy/điện thoại khác.

1. Tạo **database mới** được chủ phê duyệt. Không dùng connection của source Neon cũ.
2. Set `MINISHARE_DATABASE_URL` với `sslmode=verify-full`.
3. Review `db/schema.sql`, hoặc chủ chạy backend với `--init-new-db` trên đúng DB mới.
4. Host Linux/cloud phải cung cấp `MINISHARE_MASTER_KEY` (random 32 bytes, base64) qua secret manager.
5. Cấu hình MEGA/password từ host console riêng hoặc bootstrap bảo mật; setup public bị vô hiệu trong Docker.
   **Chưa có wizard chuyển cấu hình local lên host; không tự copy session qua chat.**
6. TLS ở reverse proxy/host; set exact `MINISHARE_ALLOWED_ORIGINS`, không mở wildcard.
7. Build Web static bằng `web/build-pages.ps1 -BackendUrl https://your-backend`.
   Bundle ở `release/web`, không chứa mật khẩu/MEGA session. Lệnh không publish hoặc push.

Dockerfile là phương án đóng gói, không phải bằng chứng một host Rust miễn phí đã được chọn/hoạt động.
Không bật billing, subscription MEGA, hoặc thay đổi dịch vụ thật một cách tự động.

## Kiểm thử / giới hạn

```powershell
cargo test --release --locked
cargo clippy --all-targets -- -D warnings
# Trong web/
npm run check
npm audit --omit=dev
```

Tests SQLite thật/crypto/HTTP/mock adapter không thay thế thử Neon/MEGA/Android thật.
File 10/100/500/1024 MiB, VPN, quota, crash races và thu hồi session còn phải nghiệm thu.
Web >64 MiB cần File System Access API; browser không hỗ trợ thì chặn, không cố buffer 1 GB.
Preview hiện giới hạn 36 MiB và các định dạng an toàn; video lớn/seek và DOCX chưa nghiệm thu.
Đóng tab không bảo đảm truyền tiếp; Desktop upload phục hồi dùng journal + nguồn được cấp quyền,
chưa có MEGA multipart checkpoint/resume byte xuyên restart.

Không commit/push, không migration hoặc xóa storage cũ trong các bước trên.
