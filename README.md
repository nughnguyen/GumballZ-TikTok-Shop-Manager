# GumballZ TikTok Shop Manager

Standalone desktop app for creator-authorized TikTok Shop shoppable video management. This project is separate from Muse AI Studio and uses its own GumballZ license signing key.

## Activation and donation

The app accepts only machine-bound `GumballZ-TT-` keys signed by this app's separate Ed25519 private key. Keys beginning `GumballZ-` from the Muse AI Studio `clean-source` are rejected, and this app's keys are rejected by Muse AI Studio. The app embeds only its unique public key. Use `license-issuer/Issue-Key.cmd` to issue a key for the displayed Machine ID. Keep `license-issuer/private-key.pem` private and backed up; it is excluded from installer contents and ignored by Git.

The activation window shows a fixed-price OCB VietQR at the top: exactly **299.000đ** for a permanent key. The transfer content is a random code (for example `GZTT-XXXXXX`) generated once on that machine and stored in `purchase-code.json` under the app's userData folder, so closing and reopening the app keeps the same code for the admin to match the bill. The user transfers exactly 299.000đ with that code, screenshots the successful bill, and sends it to Zalo Admin **0388205003** together with the displayed Machine ID to receive a permanent `GumballZ-TT-` key.

After activation, the any-amount OCB donate QR sits at the very bottom of the main window, together with support contacts (Zalo Admin 0388205003, Discord, Telegram).

Trial keys: run `license-issuer/Issue-Trial-Key.cmd` — no Machine ID needed; the key works on any machine for 2 hours, then expires by itself. The activation screen has a "Nhận key dùng thử ngay" button that opens Zalo Admin so users can ask for a trial key. The app shows the remaining trial time at the top right of the main window and locks itself back to the activation screen when the trial expires (the posting schedule stops too). Entering a new key resumes normal use. For testing the trial flow quickly, `license-issuer/Issue-Test-Key.cmd` creates a machine-free key valid for 10 minutes. The same issuer also supports other day/hour/minute limits: `node license-issuer/issue-key.cjs <MachineID> "Customer" 0 2` (days, hours, minutes — use only one; use `*` instead of a Machine ID for a machine-free trial/test key).

## Updates

Every push to `main` builds the Windows installer in GitHub Actions (`.github/workflows/build-exe.yml`) and publishes it as a GitHub Release tagged `v0.1.<build number>`; the installer is also kept as a workflow artifact for 30 days. On startup the app checks the latest release: if a newer version exists it shows an in-app update dialog with the app logo, the current and new version numbers, and the release notes, with buttons to update now, skip that version, or ask later (a skipped version is stored in `update-skip.json` under the app's userData folder and is not asked about again; if the window is hidden in the system tray, the system dialog is used instead). Choosing update opens a save dialog to pick where the installer file goes, downloads it there — no need to visit the repository — shows progress on the Windows taskbar, then offers to install silently right away (the app quits and the installer runs with `/S`). Use **Kiểm tra cập nhật** at the bottom of the main window to check manually.

Note: the repository is public, so the anonymous GitHub Releases check works for all users. If GitHub ever rate-limits anonymous checks (60 per hour per network), the app says so and tells the user when to retry.

## Running in the background

Logging in happens in Chrome: connecting a creator opens TikTok Shop's authorization page in Chrome, where the user logs in if needed, and the app saves only the OAuth token (encrypted with Windows credential encryption). No TikTok password is stored.

After that, scheduled posts do not need the window open: closing the window hides the app in the system tray, it starts with Windows by default, and its local scheduler publishes due videos on time. The computer must be on and online at the scheduled time — a switched-off computer cannot post, as there is no server component.
## Current status

The source tree is being built around TikTok Shop Partner APIs, not browser automation. The recovered Muse source has a TikTok Studio DOM-automation flow; this app does not use it. Live use requires your own TikTok Shop Partner Center app with Creator authorization and approved video/product scopes. Do not paste `app_secret` or access tokens into chat or source files.

The app's scheduler is local: the app must be running and online at the scheduled time. It keeps running in the Windows system tray when the window is closed and starts with Windows by default (toggle in **Thiết lập TikTok Shop**), so scheduled videos post without opening the window. Closing the window hides it to the tray; quit from the tray menu to stop it completely. A notification appears when a video publishes or fails. Publishing uses the Shop shoppable-video flow (upload -> precheck -> publish -> status). Per-account jobs are serialized, global concurrency is bounded, and TikTok quotas/errors stop retry loops. Every scheduled job records the user's explicit publish consent.

## Setup

1. Create/approve a TikTok Shop Partner Center app for Creator authorization and Shoppable Video APIs in the account's market.
2. Configure the app's creator redirect URL to `http://127.0.0.1:42879/oauth/callback`.
3. Install Node.js 22+, then run `npm install` and `npm start`.
4. Enter the Partner Center App Key and App Secret in the app's settings. The desktop stores secrets encrypted with Electron safeStorage on this Windows user profile.
5. Connect each creator account using TikTok Shop's authorization page. The app checks `user_type` and granted scopes before enabling video features.

## Optional proxy

In **Thiết lập TikTok Shop**, enter an HTTP or HTTPS proxy URL such as `http://user:password@proxy.example:8080`, then save. Proxy credentials are encrypted with the App Secret using Electron `safeStorage`. Leave the field empty to keep the saved proxy; use **Gỡ proxy** to switch back to direct API connections. API calls, token exchange, and token refresh use this proxy. The Chrome authorization tab uses Chrome/Windows' own proxy settings. SOCKS proxies are not supported by this UI.

## Bố cục mới: mỗi tab 1 chức năng

App chia thành 6 tab, mỗi tab làm 1 việc:

| Tab | Chức năng |
| --- | --- |
| ① Tài khoản TikTok | Quản lý tài khoản creator: bấm vào 1 kênh để chọn, **Mở Chrome** đúng tài khoản đó, ngắt kết nối, kết nối nhiều kênh, xem loại tài khoản gắn được giỏ hàng. |
| ② Thêm video & Lịch đăng | Chọn kênh đang làm việc, thêm video cho kênh đó (mỗi video 1 thẻ riêng: caption, sản phẩm, giờ đăng), viết caption bằng AI, chọn sản phẩm Showcase + tên giỏ hàng, đặt giờ bắt đầu + giãn cách rồi xếp video vào lịch. |
| ③ Tiến trình & Lịch đã xếp | Số video đang chờ / đang xử lý / đã đăng / lỗi + thanh tiến trình; bảng video với bộ lọc theo trạng thái, tìm kiếm, tick chọn nhiều video để AI viết caption loạt hoặc xóa loạt; video đang chờ lịch sửa trực tiếp caption/sản phẩm/giờ đăng rồi bấm **Lưu**. |
| ④ Nhập loạt CSV | Nhập nhiều video 1 lúc từ file CSV (xem bảng cột bên dưới). |
| ⑤ Cài đặt | App Key/Secret của Partner Center, proxy, tự mở cùng Windows. |
| ⑥ Hỗ trợ | QR ủng hộ tùy tâm + Zalo/Discord/Telegram. |

## Đăng nhập nhiều kênh bằng Chrome

Bấm **＋ Kết nối nhiều kênh** ở tab ① và nhập số tab Chrome cần mở (tối đa 10 tab/lần). Mỗi tab mở 1 cửa sổ Chrome **nhỏ** với 1 hồ sơ riêng (slot-1, slot-2, …), các cửa sổ tự xếp gọn thành lưới vừa màn hình để đăng nhập nhiều tài khoản TikTok cùng lúc mà phiên không lẫn nhau. Về sau, nếu các cửa sổ bị xê dịch, bấm nút **⊞ Sắp xếp lại các cửa sổ Chrome** ở tab ① để app xếp lại toàn bộ cửa sổ Chrome của nó (hồ sơ đang chờ ủy quyền + hồ sơ của các tài khoản đã kết nối) thành lưới gọn.

**Chưa lưu App Key/Secret thì app không báo lỗi chặn nữa**: bấm kết nối vẫn mở các tab Chrome vào đúng trang đăng nhập TikTok (`tiktok.com/login`) để đăng nhập từng tài khoản trước; các hồ sơ này được lưu lại chờ ủy quyền. Sau đó lưu App Key/Secret ở tab ⑤ Cài đặt rồi bấm **Hoàn tất ủy quyền** (hiện ở tab ① khi có hồ sơ chờ) — app mở trang ủy quyền TikTok Shop ngay trên các hồ sơ đã đăng nhập nên chỉ cần bấm đồng ý, tài khoản tự lưu vào app kèm hồ sơ Chrome của nó. Về sau bấm **Mở Chrome** ở kênh nào là Chrome mở lên đã đăng nhập đúng tài khoản đó. Bấm **Hoàn tất ủy quyền** khi chưa lưu key thì app tự chuyển sang tab ⑤ Cài đặt và chỉ chỗ nhập key, không báo lỗi đỏ nữa. Tab ⑤ có sẵn hướng dẫn lấy App Key/Secret (tạo app ở TikTok Shop Partner Center, cấu hình Redirect URL `http://127.0.0.1:42879/oauth/callback`, xin phê duyệt quyền Creator authorization + video shoppable) — không có key thì TikTok không cho ủy quyền lấy token, app không tự tạo key được.

**Trình duyệt mở cửa sổ đăng nhập**: app tìm Google Chrome theo thứ tự — đường dẫn cài đặt thường gặp → `where chrome` → registry App Paths — nếu máy không có Chrome thì dùng **Cốc Cốc** (cũng là Chromium, mở được hồ sơ riêng như Chrome). Tab ① hiện rõ trình duyệt nào đã tìm thấy và đường dẫn của nó để dễ chẩn đoán. Khi mở trình duyệt, app chờ ~1,2 giây để chắc cửa sổ còn sống: nếu trình duyệt thoát ngay thì báo lỗi thật kèm mã thoát và đường dẫn, thay vì báo "đã mở" giả. App chỉ chạy 1 bản cùng lúc (mở thêm thì bản cũ hiện lên) để không tranh cổng ủy quyền `127.0.0.1:42879`; nếu cổng này bị chiếm thì tab ① hiện cảnh báo đỏ và ủy quyền sẽ không nhận callback cho tới khi tắt bản app kia.

**Chrome riêng từng tài khoản, rút từ GumballZ Muse Studio**: mỗi hồ sơ Chrome (slot-N) chạy 1 tiến trình riêng với 1 cổng CDP riêng (slot-1 → 9350, slot-2 → 9351...). Trước khi mở, app xóa file khóa cũ (SingletonLock/SingletonSocket/SingletonCookie) để không dính "Profile error occurred", rồi chờ cổng CDP trả lời tối đa ~15 giây mới tính là mở được. App có bộ theo dõi đăng nhập: quét cổng CDP mỗi 3 giây (tối đa ~3 phút), đọc cookie phiên TikTok + tên kênh, thấy user đăng nhập xong thì hộp chờ hiện "✓ đã đăng nhập @handle" và báo toast; bấm **“Kiểm tra đăng nhập”** để kiểm tra ngay không cần chờ. Tài khoản TikTok lưu trong app theo 2 lớp: phiên đăng nhập nằm trong hồ sơ Chrome riêng của nó, còn token ủy quyền API (lấy qua OAuth callback) lưu mã hóa trong `manager-data.json`.

**Hồ sơ Chrome lỗi**: Chrome báo "Profile error occurred" hoặc mở lên không hiện tab thường do hồ sơ slot bị hỏng/kẹt khóa (đóng cửa sổ đột ngột, bấm kết nối nhiều lần tích cả chục slot). Bấm **“Dọn dẹp hồ sơ Chrome lỗi”** ở tab ① (tắt hết cửa sổ Chrome trước) để xóa các hồ sơ chờ lỗi và file khóa cũ, rồi kết nối lại với 1–2 tab. Bấm “Kết nối nhiều kênh” khi đã có hồ sơ chờ thì app mở lại các hồ sơ đó thay vì cấp slot mới.

Tài khoản kết nối 1 kênh kiểu cũ (dùng Chrome mặc định) chưa gắn hồ sơ riêng nên nút Mở Chrome sẽ mở TikTok trên trình duyệt mặc định.

## AI viết caption

Ở tab ②, mục **Giỏ hàng & AI**, chọn 1 trong 2 cách:
- **Gemini — miễn phí**: lấy key miễn phí tại Google AI Studio (aistudio.google.com), dán vào ô API key, model mặc định `gemini-2.0-flash`.
- **OpenAI-compatible**: dùng key của bạn (OpenAI hoặc bất kỳ API nào tương thích), nhập thêm Base URL nếu không phải `https://api.openai.com/v1`.

Bấm **Lưu cấu hình AI** — key chỉ lưu mã hóa bằng Windows credential encryption trên máy này. Sau đó bấm **✦ AI viết caption** ở từng video, hoặc viết loạt cho các video chưa có caption, hoặc tick chọn video trong bảng rồi bấm **✦ AI viết cho chọn**. AI viết caption tiếng Việt từ tên sản phẩm + phong cách đã chọn + hashtag mặc định, không bịa giá hay công dụng. Caption do AI viết được đánh dấu và job sẽ ghi `aiGenerated` khi đăng.

## Features in this initial source

- Multi-creator account list using TikTok Shop authorization, with disconnect support and per-account Chrome profiles.
- Per-account video workspace: add videos per channel, each video with its own caption, product and schedule.
- Inline editing of scheduled videos (caption, product, schedule) plus bulk select, bulk AI caption and bulk delete.
- Progress overview: counts by status and a published/total progress bar.
- AI caption writing with a free Gemini model or the user's own OpenAI-compatible API key.
- Local video job queue and schedule controls.
- Eligible product selection per creator from the authorized creator's showcase.
- Bulk CSV import: one video per row (video, account, caption, product, anchor title, schedule) with per-row error reporting.
- Shoppable video upload, precheck, publish, and result polling through documented Shop APIs.
- Bounded cross-account workers and one active job per account.

## Nhập loạt bằng CSV

For many satellite channels, use **Nhập loạt bằng CSV** in tab ④ (or **Tải file mẫu CSV** to download a starter file). Each row is one video job:

| Cột | Bắt buộc | Ghi chú |
| --- | --- | --- |
| `video` | Có | Đường dẫn file video. Đường dẫn tương đối tính từ thư mục chứa file CSV, ví dụ `videos/video1.mp4`. File phải tồn tại và không quá 100 MB. |
| `account` | Có | Tài khoản creator: tên hiển thị trong app, Open ID, hoặc id nội bộ. |
| `title` | Có | Caption của video. |
| `product` | Có | Sản phẩm trong Showcase của tài khoản đó: mã sản phẩm (product id) hoặc tên sản phẩm. |
| `anchor` | Có | Tên giỏ hàng, tối đa 29 ký tự, chỉ chữ, số và khoảng trắng. |
| `schedule` | Không | Giờ đăng, dạng `2026-12-03 09:00` hoặc chỉ ngày `2026-12-03` (mặc định 09:00). Để trống thì đăng sau 1 phút. |
| `ai` | Không | `1` nếu nội dung do AI tạo, mặc định `0`. |

Header names accept Vietnamese aliases too (ví dụ `Tài khoản`, `Sản phẩm`, `Tên giỏ hàng`, `Giờ đăng`). Rows with errors are listed in the app with their line number and reason, while the valid rows are still created. The publish-consent checkbox must be ticked before importing, same as manual scheduling.

## Loại tài khoản gắn được giỏ hàng

The app connects accounts through TikTok's creator authorization, so it works with every account type that can attach a product to a video — not only Affiliate creators. Link the account to the shop in Seller Center first, then connect it here with **Kết nối tài khoản TikTok Shop**; products come from that account's Showcase (for linked accounts, the Showcase holds the shop's products).

| Loại tài khoản | Follow tối thiểu | Giới hạn | Gắn được sản phẩm nào |
| --- | --- | --- | --- |
| Tài khoản chính thức của shop (Official) | 0 | 1 tài khoản/shop | Chỉ sản phẩm của shop đã liên kết |
| Tài khoản tiếp thị của shop (Marketing) | 0 | Tối đa 4 tài khoản/shop | Chỉ sản phẩm của shop đã liên kết |
| Creator Affiliate | 1.000 | Không giới hạn | Sản phẩm của nhiều shop + Product Marketplace, hưởng hoa hồng |
| Tài khoản chỉ chia sẻ link (Link-only) | 0 | Không giới hạn | Không gắn được giỏ hàng vào video/LIVE — chỉ chia sẻ link ngoài TikTok, không hưởng hoa hồng video/LIVE |

For a satellite-channel setup (many channels promoting one main shop): the first 4 zero-follower channels can be Shop Marketing accounts, and 1 more can be the Shop Official account; any further channels need to be Affiliate accounts with at least 1,000 followers each.

## API references

- [TikTok Shop Shoppable Video integration](https://partner.tiktokshop.com/docv2/page/ng0l9170)
- [Creator authorization and scopes](https://partner.tiktokshop.com/docv2/page/creator-authorization-guide)
- [TikTok Shop common API parameters](https://partner.tiktokshop.com/docv2/page/common-parameters)

## Important limits

TikTok controls which apps/scopes/markets are approved. The app cannot grant itself API access. The Partner Center API schema/version can change; current source pins documented endpoint versions and should be checked against the app's approved API reference before production. Shoppable-video quotas and eligibility are enforced by TikTok. The app will not use login passwords, scrape private endpoints, solve CAPTCHA, or try to evade quotas.
## Source-only repository notes

This export includes the app source, static assets, package manifests, run/build scripts, and license issuer code. It excludes `.exe` installers, `node_modules`, `dist/`, and signing `.pem` files.

Requires Windows and Node.js 22 or newer. Run `Run-Manager.cmd` to install dependencies and start the app, or `Build-Manager.cmd` to create an installer in `dist/`.

The app icon comes from `src/assets/gumballz-ai-logo.png`: `npm run dist` first generates `src/assets/icon.ico` from it (`scripts/build-icon.cjs`, `png-to-ico` devDependency) and uses it for the installer and the installed `.exe`; the same PNG is the window and tray icon. The `.ico` is generated at build time and is not committed.

The existing `private-key.pem` is deliberately not included. Restore it from your secure backup to `license-issuer/private-key.pem` when issuing keys for this embedded public key. Do not run `license-issuer/init-keys.cjs` for an app already in use: it replaces the embedded public key and breaks compatibility with existing keys unless the server and every app build are updated together. Never commit `.pem` files.

