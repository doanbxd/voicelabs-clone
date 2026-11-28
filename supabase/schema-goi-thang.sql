-- schema-goi-thang.sql — Gói Pro theo tháng của Đoàn Voice AI (Supabase / Postgres).
-- Chạy trong Supabase Dashboard → SQL Editor → New query, dán toàn bộ file rồi Run.
-- Chỉ cần chạy 1 lần (sau khi đã chạy schema.sql). Bảng chỉ server đọc/ghi bằng
-- service_role (api/tts.js, api/plan.js); không có policy cho user đọc trực tiếp.
--
-- Gói Pro (GIÁ NHÁP 28/11, anh chưa chốt): 99.000đ/tháng, 200.000 ký tự/tháng,
-- tối đa 5.000 ký tự/lần, hạn 30 ngày từ ngày kích hoạt. Hết hạn tự về gói Miễn phí.

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users on delete cascade,
  plan text not null default 'pro',
  expires_at timestamptz not null,
  chars_used int not null default 0,
  chars_limit int not null default 200000,
  period_start timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.subscriptions enable row level security;
-- Không tạo policy: không ai đọc/ghi bảng trực tiếp, chỉ server qua service_role.

-- ── Tìm user_id của khách theo email (để kích hoạt) ──────────────────────────
-- select id, email from auth.users where email = 'khach@example.com';

-- ── Kích hoạt / gia hạn Pro 30 ngày cho 1 khách (anh chạy sau khi khách chuyển khoản) ──
-- insert into public.subscriptions(user_id, plan, expires_at, chars_used, chars_limit, period_start)
-- values ('<user_id của khách>', 'pro', now() + interval '30 days', 0, 200000, now())
-- on conflict (user_id) do update set plan = 'pro',
--   expires_at = greatest(public.subscriptions.expires_at, now()) + interval '30 days',
--   chars_used = 0, chars_limit = 200000, period_start = now(), updated_at = now();
-- (Ghi chú: khách còn hạn thì cộng thêm 30 ngày từ ngày hết hạn cũ; khách hết hạn thì tính từ hôm nay.)
