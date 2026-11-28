# Kiểm thử — Đoàn Voice AI

Ngày kiểm: 28/11/2026 (local trên VM, chưa có Supabase/Vercel thật).
Cách chạy: `python3 -m http.server 8129` trong thư mục dự án + harness Node import trực tiếp `api/tts.js`.

## 1. Trang tĩnh mở được (curl)

| URL | Kết quả |
|---|---|
| `/` (index.html) | 200, 16.797 B |
| `/login.html` | 200, 17.985 B |
| `/app.html` | 200, 21.743 B |
| `/config.js`, `/auth.js` | 200 |
| `/vendor/supabase.min.js` | 200, 221.709 B (supabase-js 2.119.2 từ jsDelivr) |
| `/logo.png` | 200, 5.175 B, PNG 512×512 |
| `/supabase/schema.sql` | 200 |

## 2. Cú pháp JavaScript — PASS

- `node --check` cho `auth.js`, `config.js`, `config.example.js`: OK.
- Script inline trong `index.html`, `login.html`, `app.html` (tách ra check riêng): OK cả 3.
- `node --check api/tts.js` + `import('./api/tts.js')`: module load được, `handler` là function.
- `npm install` trong thư mục dự án: OK (edge-tts 1.0.1 + ws; typescript kéo theo làm peer dep).

## 3. API `/api/tts` (harness Node, chưa có Supabase thật)

| Test | Kết quả |
|---|---|
| GET, chưa đặt env | 405 `{code: "method_not_allowed"}` |
| POST `{}`, chưa đặt env | 500 `{code: "not_configured"}` — đúng, máy chủ chưa cấu hình thì báo rõ |
| POST `{}`, có env giả | 400 `{error: "Chưa có văn bản.", code: "empty_text"}` |
| POST có text, không auth | 401 `{error: "Bạn cần đăng nhập trước.", code: "login_required"}` |
| POST có text, Bearer giả | 401 `login_required` (xác thực JWT gọi Auth server thật, token giả bị từ chối) |
| POST text 5.001 ký tự | 400 `Văn bản tối đa 5.000 ký tự.` |
| GET, có env | 405 `method_not_allowed` |

## 4. Kiểm tra nội dung (grep)

- `login.html` chứa cảnh báo "Chưa cấu hình Supabase" (3 chỗ: banner + 2 nhánh JS) — PASS.
- `app.html` chứa gate `location.replace("/login.html")` (4 chỗ: gate + SIGNED_OUT + login_required) — PASS.
- `app.html`: đúng 30 giọng Gemini trong mảng `GEMINI`, `maxlength="5000"`, `TRIAL = 10`, khóa lưu `localStorage` key `doanvoiceai_gemini_key` — PASS.
- `config.js` + `config.example.js` còn placeholder `YOUR-PROJECT` (đúng như thiết kế, chờ anh điền) — PASS.
- Không có khóa thật nào trong code: grep `service_role` chỉ xuất hiện trong `api/tts.js` (đọc từ `process.env`) và `README_DEPLOY.md` — PASS.
- Không copy-paste file gốc: 3 file HTML viết mới, kích thước khác hẳn bản gốc đã đo 27/11 (gốc: index 35.024 B / login 19.290 B / app 20.845 B; clone: 16.797 / 17.985 / 21.743 B). Thư mục `/tmp/voicelabs` chứa bản gốc đã bị xóa khi VM dọn `/tmp` nên không so byte trực tiếp được, nhưng nội dung/CSS/JS đều viết lại từ đầu theo spec.

## 5. CHƯA kiểm được ở local — cần làm sau khi có tài khoản thật

1. **Đăng nhập thật**: cần project Supabase + chạy `schema.sql` + điền `config.js`. Chưa kiểm được luồng đăng ký → xác nhận email → đăng nhập → `vl_trial_left` → "Còn 9/10 lượt".
2. **Tạo giọng Edge thật (HoaiMy/NamMinh)**: code theo đúng README của gói `edge-tts` (`tts(text, {voice, rate, pitch, volume})` → Buffer mp3), nhưng VM không nối được tới `speech.platform.bing.com` (lỗi `EPROTO` khi thử trực tiếp) nên chưa kiểm được tiếng thật. Cần kiểm lại sau khi deploy Vercel.
3. **Tạo giọng Gemini thật**: cần khóa Gemini của khách, chưa có khóa để thử.
4. **Deploy Vercel**: chưa deploy (không có tài khoản nối sẵn trong task này). Xem `README_DEPLOY.md` Bước 3.
5. **Nút Google**: code đã có nhánh kiểm tra `providers()` và báo "sắp có" khi chưa bật; chỉ kiểm được thật sau khi bật Google provider trong Supabase.
6. **Trừ lượt sau thành công**: logic đã viết đúng thứ tự trong `api/tts.js` (tạo audio → `trialUse()` → trả header `x-trial-remaining`), nhưng chưa kiểm end-to-end vì thiếu Supabase thật.

## 6. Lưu ý kỹ thuật ghi lại khi làm

- Gói `edge-tts` khai `main` là `index.ts` nên `import 'edge-tts'` lỗi `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` trên Node 24 — `api/tts.js` import thẳng `'edge-tts/out/index.js'` (bản đã biên dịch).
- `trial_left`/`trial_use` trong SQL dùng `auth.uid()` nên server KHÔNG gọi 2 hàm này bằng service_role (uid sẽ null); `api/tts.js` đọc/trừ lượt bằng service_role truy vấn thẳng bảng `trial_usage` theo `user_id`, và chỉ dùng RPC-as-user làm dự phòng khi chưa đặt service_role. Xem comment trong `api/tts.js` §2–3.
