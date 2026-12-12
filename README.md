# MyShare

Backend **JS/TS trên Neon Functions (Node 24)** + Web mang thương hiệu MyShare +
Desktop **Rust/Tauri**; Android/APK có bản ARM64 ký thử nghiệm.
**Không migration dữ liệu; không sửa hai dự án Neon/Google.**

MyShare là tên mới của MiniShare. ID Android `com.minishare.mega`, repository,
kho credential/cache và tên gói cập nhật `MiniShareMega.exe/.apk` giữ nguyên để
không mất dữ liệu, đăng nhập hoặc khả năng cập nhật từ các bản đã cài.

## Kiến trúc đã chốt

- GitHub Pages: giao diện Web.
- Neon Functions: đăng nhập, Chat, catalog, cấp MEGA runtime grant.
- Neon PostgreSQL: giữ nguyên schema và dữ liệu MiniShareMega mới.
- MEGA: nội dung file truyền trực tiếp với thiết bị.
- Desktop vẫn Rust/Tauri; gọi cùng API Neon Functions, giữ credential trong Windows Credential Manager.
- **Không cần Render, VPS hoặc Worker.** Source backend Rust cũ giữ để rollback/thử tương thích,
  không phải yêu cầu host của kiến trúc mới.

Backend mới ở `backend/`, policy deploy là `neon.ts`. Crypto tương thích envelope AES-GCM `v1`
và PBKDF2 của bản Rust; không tạo master key mới khi dùng database hiện có.
`npm run check` ở root chạy tests backend bằng PostgreSQL/PGlite; không cần secret để chạy tests.
`start-neon-functions.ps1 -VerifyOnly` đọc thử database hiện có mà không in dữ liệu/secret;
`-VerifyApi -VerifyUrl <https://...>` đối chiếu API cloud với database trong bộ nhớ bằng một
credential thử tạm rồi thu hồi. Quy trình deploy: `docs/WEB-DEPLOYMENT.md`.

## Đã triển khai

| Thành phần | Địa chỉ / trạng thái |
|---|---|
| Web | `https://tux1cm.github.io/MiniShareMega/` |
| Neon Functions API | `https://br-cool-cloud-bihcb3r4-miniapi.compute.c-5.ap-southeast-1.aws.neon.tech` |
| Database | Project **MiniShareMega**, branch `production`, schema/vault hiện có |
| Desktop | Rust/Tauri; mặc định gọi API Functions, credential trong Windows Credential Manager |
| MEGA | Nội dung file đi trực tiếp giữa thiết bị và MEGA |
| Android/APK | MyShare 0.2.7 ARM64; chia sẻ hai chiều, tùy chọn tự mở; nghiệm thu thiết bị thật đang chờ |

Các phần Rust/local bên dưới mô tả công cụ tương thích/rollback, không phải backend public
của Web. Không có Render, VPS hoặc file proxy.

## Trạng thái: đang hoàn thiện và nghiệm thu

- Phiên bản hiện tại: **MyShare 0.2.7** (2026-12-12) cho Web, Desktop và Android;
  cô lập tác vụ truyền tệp theo phiên và chặn đăng nhập thiết bị khi chưa xác nhận
  xóa thông tin đăng nhập. Nếu gặp cảnh báo này, nhập mật khẩu, kiểm tra mục
  Thiết bị và đăng xuất lại khi có mạng.
  Nghiệm thu cài đặt/thiết bị thật và cập nhật qua máy thứ hai vẫn đang chờ.

- API Neon Functions đã deploy và đọc đúng vault + 5 file hiện có; kiểm tra CORS cho
  `https://tux1cm.github.io`, Desktop origin, chặn origin lạ, không có file proxy.
- Test hiện tại: backend 14/14, Web 92/92; kết quả native và giới hạn xem `docs/VERIFICATION.md`.
- Web đã kiểm chứng local: login MEGA, tạo folder thử, upload 1 MiB trong 2,91s,
  download trong 3,54s và SHA-256 khớp nguồn. Không proxy nội dung qua Rust/Neon.
- Đó là PoC riêng; chưa chứng minh file lớn, mạng yếu, Android hoặc mọi đường dẫn đã PASS.
- Desktop mặc định dùng API Functions. Bản cũ còn trỏ `localhost` sẽ chỉ tự chuyển khi
  credential cũ chứng minh được cùng catalog; nếu không, giữ nguyên để tránh mất dữ liệu.
- Xem `docs/VERIFICATION.md`, `docs/SECURITY.md` và `docs/NEON-FUNCTIONS-VERIFICATION.md`.

## Cách dùng mục tiêu

| Nền tảng | Mở ứng dụng |
|---|---|
| Desktop | Cấu hình lần đầu; sau đó tự lấy device credential từ Windows Credential Manager |
| Web | Nhập mật khẩu MyShare; F5 giữ phiên, tab mới cần mở khóa |
| Android | Mật khẩu MyShare, sinh trắc học hoặc tự mở trên thiết bị tin cậy |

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
2. Chọn mật khẩu MyShare ít nhất 6 ký tự, tự nhập MEGA email/password/2FA trong giao diện.
3. Chọn folder thử có sẵn hoặc duyệt tạo folder mới. Không import file cũ.
4. Sau cấu hình, dùng mật khẩu MyShare; Mobile/Desktop có tùy chọn tự mở không hỏi xác thực.

Mặc định dữ liệu local ở `%LOCALAPPDATA%/MiniShareMega/backend`.
Master key nằm trong Windows Credential Manager. Catalog, Chat, vault và event payload trong DB
được mã hóa AES-256-GCM, không phải JSON cleartext. Không mất master key/DB nếu còn muốn đọc dữ liệu.
`MINISHARE_DATA_DIR` cho phép đổi thư mục riêng. Không dùng biến/cấu hình từ hai dự án cũ.

## Build sản phẩm

```powershell
.\build.ps1 -Desktop
```

- `release/MiniShareBackend.exe`: backend độc lập, embed Web static.
- `release/MiniShareMega.exe`: Desktop Rust/Tauri, embed UI; mặc định gọi Neon Functions.
  Chỉ chạy backend local khi `settings.json` được chủ động đặt `http://localhost:8788` và
  chưa có service nghe trên port đó.
- Desktop settings có chọn thư mục download, device enrollment, queue nguồn file mã hóa,
  single-instance, ghi chú lưu trên máy và tùy chọn “Thu xuống khay khi bấm X”.
  Menu tray có “Mở MyShare” và “Thoát hoàn toàn”; địa chỉ backend không hiện trong UI.
- Logo mới “Route M” dùng chung Web/Desktop; nguồn vector ở `design/minishare-logo.svg`,
  Web xuất PNG 512 px + ICO nhiều kích thước, Desktop nhúng cùng ICO.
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
Bản Android dùng **cùng backend HTTPS** như Desktop/Web; endpoint nằm trong cấu hình build, không hiện địa chỉ ở màn hình khóa.
Android không chạy server/database riêng, không ghi nhớ quyền mở tự động như Desktop.

Plugin Android dùng MediaStore `Downloads/MyShare`, file `IS_PENDING` đến khi hash hợp lệ,
ghi chunk trên executor, không gom toàn bộ file vào RAM. Foreground service có notification khi truyền.
**Engine transfer vẫn thuộc WebView:** chưa phải WorkManager/native durable background engine;
chưa bảo đảm truyền tiếp khi Android đình chỉ WebView, Force Stop hoặc hạn chế pin OEM.
Upload sau đóng app có thể cần chọn lại file. Không gọi đây là resume theo byte.

## Kiến trúc

```text
Desktop Rust/Tauri / GitHub Pages Web
    ├── JSON metadata + Chat + lock session → Neon Functions (Node 24) → Neon PostgreSQL
    └── file content mã hóa, truyền trực tiếp ↔ MEGA
```

Backend Rust/local còn trong repo để tương thích/rollback và chạy nghiệm thu offline.
Local mode thay Neon bằng SQLite; KHÔNG phải backend public của kiến trúc mới.
Backend Rust dùng `sqlx::Any` với schema SQL tương thích hai engine, UUID typed, payload allowlist,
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

- File MyShare mới có metadata khôi phục trong **thuộc tính node được MEGA mã hóa**:
  UUID, tên gốc, thư mục logic, MIME, kích thước và SHA-256. Không chứa Chat/session/key.
- Khi mở khóa hoặc bấm Làm mới, client tự nhận các record còn thiếu vào backend đang dùng.
  Không upload lại nội dung, không tải toàn bộ file để lập danh sách.
- Catalog hiện có vẫn là nguồn quyết định tên/thư mục; không tự ghi đè record có sẵn,
  không vượt tombstone/delete-intent hay tự chọn khi UUID trùng.
- File của bản thử trước khi có metadata này cần mở **bản local của dự án mới** đã cập nhật
  một lần để bổ sung thuộc tính. Không đọc/migration hai dự án Neon/Google cũ.
- Chỉ nhận file MyShare có metadata hợp lệ trong đúng thư mục đã liên kết; không tự nhập
  mọi file ngoài MyShare trong tài khoản. Chat vẫn ở database, không khôi phục từ MEGA.
- Khôi phục danh sách chưa phải kiểm chứng lại toàn bộ bytes; download vẫn kiểm SHA-256.

`web/public/storage.js` độc lập UI/SQL. Adapter MEGAJS 1.3.10 **không chính thức**.
Rust vẫn ở Desktop/native host/IO; backend public là JS/TS trên Neon Functions.
Không gọi adapter JavaScript là SDK Rust chính thức.

## Neon Functions + GitHub Pages

Thiết kế đã chọn đã được triển khai; không cần Render, VPS hoặc host Rust cho Web.

1. Chỉ dùng project **MiniShareMega**. Không migration, không đổi storage của hai dự án Neon/Google cũ.
2. Neon Functions chạy `backend/index.mjs`; schema, vault và dữ liệu hiện có được giữ nguyên.
3. `MINISHARE_MASTER_KEY` là khóa 32 byte **đã có** của vault; không tạo khóa thay thế.
4. `MINISHARE_ALLOWED_ORIGINS` là origin chính xác `https://tux1cm.github.io`, không wildcard.
5. Web Pages được build với repository variable `MINISHARE_BACKEND_URL`; bundle không chứa
   mật khẩu, MEGA session, connection string hay master key.
6. Mọi thay đổi deploy được thực hiện bằng `deploy-neon-functions.ps1`; secret chỉ nằm trong
   process memory hoặc Windows Credential Manager/DPAPI.
7. Transfers vẫn đi trực tiếp client ↔ MEGA. Neon Functions chỉ xử lý metadata, Chat và grant.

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
