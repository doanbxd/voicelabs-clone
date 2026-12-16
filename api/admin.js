// api/admin.js — quản trị tối thiểu: kích hoạt / gia hạn gói Pro cho khách theo email.
// Chỉ tài khoản quản trị (ADMIN_EMAILS, mặc định email của anh Đoàn) gọi được;
// kiểm quyền phía máy chủ bằng JWT Supabase trên từng yêu cầu, ẩn nút ở giao
// diện không phải kiểm quyền. Ghi bảng subscriptions bằng service_role.
//
// GET  /api/admin?email=khach@...        → trạng thái gói của khách
// POST /api/admin { email, months }      → kích hoạt/gia hạn (cộng tiếp hạn cũ)
import {
  PRO_CHARS_MONTH, PRO_DAYS, SUPABASE_URL, SERVICE,
  json, err, verifyUser, isAdmin, getSub, subActive,
} from "./_lib.js";

const svcHeaders = () => ({
  apikey: SERVICE(),
  Authorization: "Bearer " + SERVICE(),
  "Content-Type": "application/json",
});

// Tìm user theo email qua Supabase Auth Admin API (chỉ service_role gọi được).
async function findUserByEmail(email) {
  const target = email.trim().toLowerCase();
  for (let page = 1; page <= 20; page++) {
    const r = await fetch(
      `${SUPABASE_URL()}/auth/v1/admin/users?page=${page}&per_page=200`,
      { headers: svcHeaders() }
    );
    if (!r.ok) throw new Error("admin_list_failed_" + r.status);
    const j = await r.json();
    const users = j.users || [];
    const hit = users.find((u) => (u.email || "").toLowerCase() === target);
    if (hit) return hit;
    if (users.length < 200) return null;
  }
  return null;
}

function subView(email, sub) {
  const active = subActive(sub);
  return {
    email,
    plan: active ? "pro" : "free",
    expires_at: sub ? sub.expires_at : null,
    chars_used: sub ? sub.chars_used || 0 : 0,
    chars_limit: sub ? sub.chars_limit || PRO_CHARS_MONTH : PRO_CHARS_MONTH,
  };
}

export default async function handler(req, res) {
  const user = await verifyUser(req);
  if (!user) return err(res, 401, "Bạn cần đăng nhập trước.", "login_required");
  if (!isAdmin(user)) return err(res, 403, "Tài khoản này không có quyền quản trị.", "forbidden");
  if (!SERVICE()) return err(res, 500, "Máy chủ chưa cấu hình khóa quản trị dữ liệu.", "not_configured");

  try {
    if (req.method === "GET") {
      const email = String((req.query && req.query.email) || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return err(res, 400, "Hãy nhập email khách hợp lệ.", "bad_email");
      }
      const target = await findUserByEmail(email);
      if (!target) return err(res, 404, "Không tìm thấy tài khoản với email này. Khách cần đăng ký trước.", "user_not_found");
      return json(res, 200, subView(target.email, await getSub(target.id)));
    }

    if (req.method === "POST") {
      const body = typeof req.body === "object" && req.body !== null ? req.body : {};
      const email = String(body.email || "").trim();
      const months = Math.min(12, Math.max(1, Math.floor(Number(body.months) || 1)));
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return err(res, 400, "Hãy nhập email khách hợp lệ.", "bad_email");
      }
      const target = await findUserByEmail(email);
      if (!target) return err(res, 404, "Không tìm thấy tài khoản với email này. Khách cần đăng ký trước.", "user_not_found");

      const sub = await getSub(target.id);
      const now = Date.now();
      const stillActive = subActive(sub);
      // Gia hạn sớm cộng tiếp từ hạn cũ, hết hạn thì tính từ hôm nay.
      const base = stillActive ? new Date(sub.expires_at).getTime() : now;
      const expires = new Date(base + months * PRO_DAYS * 86400_000).toISOString();
      // Ghi đúng cột của bảng thật: status + period_start/period_end.
      // Chỉ ghi thêm cột ký tự khi bảng đã có các cột đó (sub.has_chars).
      const row = {
        user_id: target.id,
        plan: "pro",
        status: "active",
        period_start: stillActive && sub.period_start ? sub.period_start : new Date(now).toISOString(),
        period_end: expires,
        updated_at: new Date(now).toISOString(),
        ...(sub && sub.has_chars
          ? {
              expires_at: expires,
              chars_used: stillActive ? sub.chars_used || 0 : 0,
              chars_limit: PRO_CHARS_MONTH,
            }
          : {}),
      };
      const r = await fetch(SUPABASE_URL() + "/rest/v1/subscriptions", {
        method: "POST",
        headers: { ...svcHeaders(), Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify(row),
      });
      if (!r.ok) throw new Error("sub_upsert_failed_" + r.status);
      const savedRaw = (await r.json())[0] || row;
      const saved = { ...savedRaw, expires_at: savedRaw.period_end || savedRaw.expires_at || expires };
      console.log("admin activate", user.email, "->", target.email, months, "thang, den", expires);
      return json(res, 200, { ...subView(target.email, saved), months_added: months });
    }

    return err(res, 405, "Chỉ hỗ trợ GET và POST.", "method_not_allowed");
  } catch (e) {
    console.error("admin failed", String(e && e.message || e));
    return err(res, 502, "Hệ thống dữ liệu tạm gián đoạn, thử lại sau ít phút.", "admin_unavailable");
  }
}
