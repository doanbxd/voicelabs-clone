-- schema.sql — đếm lượt dùng thử Đoàn Voice AI (Supabase / Postgres).
-- Chạy trong Supabase Dashboard → SQL Editor → New query, dán toàn bộ file rồi Run.
-- Nguồn logic: quy-trinh-vibe-coding, references/bai-hoc-voicelabs.md §2.
-- Nguyên tắc: kiểm tra đăng nhập → còn lượt → giới hạn giờ → làm việc chính
-- → CHỈ TRỪ LƯỢT SAU KHI TẠO AUDIO THÀNH CÔNG (xem api/tts.js).

create table if not exists public.trial_usage (
  user_id uuid primary key references auth.users on delete cascade,
  used int not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.trial_usage enable row level security;
-- Không tạo policy: không ai đọc/ghi bảng trực tiếp, chỉ qua 2 hàm dưới
-- (hàm chạy bằng service_role từ api/tts.js, và hàm trial_left() gọi bằng JWT user).

create or replace function public.trial_left() returns int
language sql security definer set search_path = public as $$
  select greatest(0, 10 - coalesce((select used from trial_usage where user_id = auth.uid()), 0));
$$;

create or replace function public.trial_use() returns int
language plpgsql security definer set search_path = public as $$
declare u int;
begin
  if auth.uid() is null then raise exception 'chua dang nhap'; end if;
  insert into trial_usage(user_id, used) values (auth.uid(), 1)
  on conflict (user_id) do update set used = trial_usage.used + 1, updated_at = now()
  returning used into u;
  return greatest(0, 10 - u);
end $$;

revoke execute on function public.trial_left(), public.trial_use() from public, anon;
grant execute on function public.trial_left(), public.trial_use() to authenticated;
