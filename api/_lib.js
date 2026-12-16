// api/_lib.js — dùng chung cho các Serverless Function của Đoàn Voice AI.
// File bắt đầu bằng "_" nên Vercel KHÔNG coi là endpoint, chỉ import nội bộ.
export const TRIAL_TOTAL = 10;
export const MAX_CHARS = 5000;
export const HOURLY_LIMIT = 20; // giới hạn mềm 20 lượt/giờ/IP (best-effort, xem api/tts.js)

// Gói Pro theo tháng — GIÁ NHÁP 28/11 (anh chưa chốt giá, đổi 1 số ở đây là xong):
// 99.000đ/tháng, 200.000 ký tự/tháng, tối đa 5.000 ký tự/lần, hạn 30 ngày từ ngày kích hoạt.
export const PRO_PRICE = 99000;
export const PRO_CHARS_MONTH = 200000;
export const PRO_DAYS = 30;

export const env = (k) => process.env[k] || "";
// Tài khoản quản trị: đặt ADMIN_EMAILS trên Vercel (nhiều email cách nhau dấu phẩy);
// chưa đặt thì mặc định email của anh Đoàn. Kiểm phía máy chủ, không tin giao diện.
export function isAdmin(user) {
  if (!user || !user.email) return false;
  const list = (env("ADMIN_EMAILS") || "doan.bxd@gmail.com")
    .split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return list.includes(String(user.email).toLowerCase());
}
export const SUPABASE_URL = () => env("SUPABASE_URL");
export const ANON = () => env("SUPABASE_ANON_KEY");
export const SERVICE = () => env("SUPABASE_SERVICE_ROLE_KEY");

export const json = (res, status, body, extra = {}) => {
  res.status(status);
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.json(body);
};
export const err = (res, status, message, code) => json(res, status, { error: message, code });

// 1. Xác thực JWT Supabase: hỏi trực tiếp Auth server, không tự giải mã token.
export async function verifyUser(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  try {
    const r = await fetch(SUPABASE_URL() + "/auth/v1/user", {
      headers: { apikey: ANON(), Authorization: "Bearer " + token },
    });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.id ? u : null;
  } catch { return null; }
}

// 2a. Đọc số lượt thử còn lại bằng service_role (server-side, không lộ ra client).
async function trialLeftByServiceRole(userId) {
  const r = await fetch(
    `${SUPABASE_URL()}/rest/v1/trial_usage?user_id=eq.${userId}&select=used`,
    { headers: { apikey: SERVICE(), Authorization: "Bearer " + SERVICE() } }
  );
  if (!r.ok) throw new Error("trial_read_failed");
  const rows = await r.json();
  return Math.max(0, TRIAL_TOTAL - (rows[0]?.used || 0));
}
// 2b. Dự phòng khi chưa đặt service_role: gọi hàm trial_left() bằng JWT của user.
async function trialLeftByRpc(token) {
  const r = await fetch(SUPABASE_URL() + "/rest/v1/rpc/trial_left", {
    method: "POST",
    headers: { apikey: ANON(), Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!r.ok) throw new Error("trial_read_failed");
  return Math.max(0, TRIAL_TOTAL - (await r.json()));
}
export async function trialLeft(userId, token) {
  return SERVICE() ? trialLeftByServiceRole(userId) : trialLeftByRpc(token);
}

// 3. CHỈ GỌI SAU KHI TẠO AUDIO THÀNH CÔNG. Trả số lượt còn lại.
export async function trialUse(userId, token, leftBefore) {
  if (SERVICE()) {
    const used = TRIAL_TOTAL - leftBefore + 1;
    await fetch(SUPABASE_URL() + "/rest/v1/trial_usage", {
      method: "POST",
      headers: {
        apikey: SERVICE(), Authorization: "Bearer " + SERVICE(),
        "Content-Type": "application/json", Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify({ user_id: userId, used, updated_at: new Date().toISOString() }),
    });
    return Math.max(0, TRIAL_TOTAL - used);
  }
  const r = await fetch(SUPABASE_URL() + "/rest/v1/rpc/trial_use", {
    method: "POST",
    headers: { apikey: ANON(), Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!r.ok) throw new Error("trial_use_failed");
  return Math.max(0, await r.json());
}

// 4. Gói Pro theo tháng (bảng public.subscriptions, xem supabase/schema-goi-thang.sql).
//    Chỉ service_role đọc/ghi bảng này; chưa đặt service_role thì coi như không có gói Pro.
export async function getSub(userId) {
  if (!SERVICE()) return null;
  const r = await fetch(
    `${SUPABASE_URL()}/rest/v1/subscriptions?user_id=eq.${userId}&select=plan,expires_at,chars_used,chars_limit,period_start`,
    { headers: { apikey: SERVICE(), Authorization: "Bearer " + SERVICE() } }
  );
  if (!r.ok) return null;
  const rows = await r.json();
  return rows[0] || null;
}
export function subActive(sub) {
  return !!sub && sub.plan === "pro" && new Date(sub.expires_at).getTime() > Date.now();
}
// Số ký tự đã dùng trong chu kỳ hiện tại: tự reset mỗi 30 ngày nếu gói còn hạn nhiều tháng.
export function subUsedNow(sub) {
  const start = new Date(sub.period_start || 0).getTime();
  if (Date.now() - start >= PRO_DAYS * 86400_000) return 0;
  return sub.chars_used || 0;
}
// Cộng ký tự sau khi tạo audio thành công. Trả số ký tự còn lại trong tháng.
export async function subUse(userId, sub, addChars) {
  const reset = Date.now() - new Date(sub.period_start || 0).getTime() >= PRO_DAYS * 86400_000;
  const used = (reset ? 0 : (sub.chars_used || 0)) + addChars;
  await fetch(`${SUPABASE_URL()}/rest/v1/subscriptions?user_id=eq.${userId}`, {
    method: "PATCH",
    headers: {
      apikey: SERVICE(), Authorization: "Bearer " + SERVICE(),
      "Content-Type": "application/json", Prefer: "return=minimal",
    },
    body: JSON.stringify({
      chars_used: used,
      period_start: reset ? new Date().toISOString() : sub.period_start,
      updated_at: new Date().toISOString(),
    }),
  });
  return (sub.chars_limit || PRO_CHARS_MONTH) - used;
}
