// api/plan.js — GET /api/plan: gói hiện tại của tài khoản đang đăng nhập.
// Trả { plan: "free"|"pro", price, trials_left, chars_used, chars_limit, expires_at }.
// App gọi endpoint này khi mở trang để hiện đúng trạng thái gói + nút Nâng cấp.
import {
  PRO_PRICE, PRO_CHARS_MONTH, json, err,
  verifyUser, trialLeft, getSub, subActive, subUsedNow, isAdmin,
} from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return err(res, 405, "Chỉ hỗ trợ GET.", "method_not_allowed");
  const user = await verifyUser(req);
  if (!user) return err(res, 401, "Bạn cần đăng nhập trước.", "login_required");
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");

  let sub = null;
  try { sub = await getSub(user.id); } catch { sub = null; }
  const pro = subActive(sub);

  let trials = null;
  try { trials = await trialLeft(user.id, token); } catch { /* gói Pro không cần lượt thử */ }

  if (isAdmin(user)) {
    return json(res, 200, {
      plan: "pro", is_admin: true, email: user.email, price: PRO_PRICE,
      trials_left: null, chars_used: 0, chars_limit: 0, expires_at: null,
    });
  }
  json(res, 200, {
    plan: pro ? "pro" : "free", is_admin: false, email: user.email,
    price: PRO_PRICE,
    trials_left: trials,
    chars_used: pro ? subUsedNow(sub) : 0,
    chars_limit: pro ? (sub.chars_limit || PRO_CHARS_MONTH) : 0,
    expires_at: pro ? sub.expires_at : null,
  });
}
