# VoiceLabs Clone — Hướng dẫn deploy

Bản clone viết mới hoàn toàn, giống tính năng + bố cục bản gốc: landing 8 khối, login Supabase, app tạo giọng (2 giọng Edge + 30 giọng Gemini BYOK), 10 lượt thử miễn phí/tài khoản.

## Bước 1 — Tạo project Supabase

1. Vào [supabase.com](https://supabase.com) → New project, đặt tên, chờ tạo xong.
2. Dashboard → **SQL Editor** → New query → dán toàn bộ file `supabase/schema.sql` → Run. (Tạo bảng `trial_usage` + 2 hàm `trial_left()` / `trial_use()`.)
3. **Authentication → Providers → Email**: bật Email, tắt "Confirm email" nếu muốn đăng ký xong vào luôn (để bật thì khách phải bấm link xác nhận trong mail).
4. **Authentication → URL Configuration**: Site URL = domain Vercel của anh (ví dụ `https://voicelabs-clone.vercel.app`), thêm Redirect URL `https://voicelabs-clone.vercel.app/app.html`.
5. **Settings → API**: copy **Project URL**, **anon public key**, **service_role key** (service_role chỉ dùng ở server, không đưa lên client).

Muốn nút "Tiếp tục với Google": **Authentication → Providers → Google** → bật, điền Client ID/Secret từ Google Cloud Console, thêm redirect `https://YOUR-PROJECT.supabase.co/auth/v1/callback` vào Google Cloud.

## Bước 2 — Điền cấu hình

- `config.js`: thay `https://YOUR-PROJECT.supabase.co` và `YOUR-ANON-KEY` bằng Project URL + anon key ở Bước 1. (File `config.example.js` là mẫu để đối chiếu.)
- Vercel → Project → **Settings → Environment Variables**, thêm 3 biến:
  - `SUPABASE_URL` = Project URL
  - `SUPABASE_ANON_KEY` = anon key
  - `SUPABASE_SERVICE_ROLE_KEY` = service_role key
- Local: copy `.env.example` thành `.env` và điền 3 biến trên (file `.env` đã có trong `.gitignore`, không commit).

## Bước 3 — Deploy Vercel + kiểm tra

Cách A (khuyên dùng): đẩy thư mục này lên GitHub → Vercel → Add New Project → Import repo → Deploy.
Cách B (CLI): `npm i -g vercel && vercel` rồi `vercel --prod`.

Kiểm tra lại, theo thứ tự:
1. Mở `/` — landing hiện đủ 8 khối, bấm ▶ nghe thử giọng mẫu.
2. Mở `/login.html` — đăng ký bằng email, xác nhận mail (nếu bật), đăng nhập được.
3. Mở `/app.html` — dán văn bản, chọn HoaiMy, bấm **Tạo lời nói**, nghe + tải mp3 về. Header hiện "Còn 9/10 lượt thử".
4. Chọn giọng Gemini (vd Charon), dán khóa Gemini miễn phí lấy tại `aistudio.google.com/apikey`, bấm tạo — tải file wav về.

## Lưu ý

- Lượt thử chỉ trừ **sau khi tạo audio thành công** (xem `api/tts.js`).
- Khóa Gemini của khách chỉ lưu trong localStorage máy khách (`voicelabs_gemini_key`), server không lưu.
- Giới hạn 20 lượt/giờ/IP trong `api/tts.js` là giới hạn mềm lưu trong bộ nhớ tiến trình (best-effort trên serverless); lượt chính thức đếm trong database.
- Chưa có thanh toán: hết 10 lượt thì app chỉ báo hết lượt. Muốn bán thêm lượt thì thêm gói + VietQR/SePay sau.
