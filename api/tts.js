// api/tts.js — Vercel Serverless Function: văn bản → giọng đọc.
// POST /api/tts  { text, voice, rate, pitch, volume, style }
// Headers: Authorization: Bearer <Supabase JWT>, x-gemini-key (chỉ khi giọng Gemini)
// Thứ tự (theo bai-hoc-voicelabs.md §2): đăng nhập → còn lượt → giới hạn giờ
// → tạo audio → CHỈ TRỪ LƯỢT SAU KHI THÀNH CÔNG → trả x-trial-remaining.
//
// Lưu ý: gói edge-tts khai main là index.ts nên import thẳng bản đã biên dịch
// 'edge-tts/out/index.js' (import 'edge-tts' lỗi ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING trên Node 24).
import { tts as edgeTts } from "edge-tts/out/index.js";

const TRIAL_TOTAL = 10;
const MAX_CHARS = 5000;
const HOURLY_LIMIT = 20; // giới hạn mềm 20 lượt/giờ/IP (best-effort, xem dưới)

// Giới hạn giờ lưu trong bộ nhớ tiến trình: trên serverless mỗi phiên chạy
// là một bản sao riêng nên con số này chỉ là best-effort chống bấm liên tục,
// lượt dùng thử chính thức vẫn đếm trong database (bảng trial_usage).
const hits = new Map(); // ip -> [timestamp, ...]
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 3_600_000);
  if (list.length >= HOURLY_LIMIT) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}

const env = (k) => process.env[k] || "";
const SUPABASE_URL = () => env("SUPABASE_URL");
const ANON = () => env("SUPABASE_ANON_KEY");
const SERVICE = () => env("SUPABASE_SERVICE_ROLE_KEY");

const json = (res, status, body, extra = {}) => {
  res.status(status);
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.json(body);
};
const err = (res, status, message, code) => json(res, status, { error: message, code });

// 1. Xác thực JWT Supabase: hỏi trực tiếp Auth server, không tự giải mã token.
async function verifyUser(req) {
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

// 2a. Đọc số lượt còn lại bằng service_role (server-side, không lộ ra client).
//     Dùng service_role để đọc thẳng bảng trial_usage theo user_id.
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
async function trialLeft(userId, token) {
  return SERVICE() ? trialLeftByServiceRole(userId) : trialLeftByRpc(token);
}

// 3. CHỈ GỌI SAU KHI TẠO AUDIO THÀNH CÔNG. Trả số lượt còn lại.
async function trialUse(userId, token, leftBefore) {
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

// Gemini TTS trả PCM thô (24kHz, 16-bit, mono) → bọc thành WAV để trình duyệt phát/tải được.
function pcmToWav(pcm, sampleRate = 24000) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function geminiTts({ text, voiceName, style, geminiKey }) {
  const prompt = style ? `${style}. Đọc đoạn sau: ${text}` : text;
  const r = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=" +
      encodeURIComponent(geminiKey),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
        },
      }),
    }
  );
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.error?.message || "Gemini lỗi " + r.status);
  }
  const j = await r.json();
  const b64 = j?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
  if (!b64) throw new Error("Gemini không trả audio.");
  return { buffer: pcmToWav(Buffer.from(b64, "base64")), type: "audio/wav", ext: "wav" };
}

const EDGE_VOICES = { HoaiMy: "vi-VN-HoaiMyNeural", NamMinh: "vi-VN-NamMinhNeural" };
const pct = (n) => `${n >= 0 ? "+" : ""}${n}%`;
const hz = (n) => `${n >= 0 ? "+" : ""}${n}Hz`;

export default async function handler(req, res) {
  if (req.method !== "POST") return err(res, 405, "Chỉ hỗ trợ POST.", "method_not_allowed");
  if (!SUPABASE_URL() || !ANON()) return err(res, 500, "Máy chủ chưa cấu hình Supabase.", "not_configured");

  const body = typeof req.body === "object" && req.body !== null ? req.body : {};
  const text = String(body.text || "").trim();
  if (!text) return err(res, 400, "Chưa có văn bản.", "empty_text");
  if (text.length > MAX_CHARS) return err(res, 400, `Văn bản tối đa ${MAX_CHARS.toLocaleString("vi-VN")} ký tự.`, "too_long");

  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  const user = await verifyUser(req);
  if (!user) return err(res, 401, "Bạn cần đăng nhập trước.", "login_required");

  const ip = (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").toString().split(",")[0].trim();
  if (rateLimited(ip)) return err(res, 429, "Bạn đã tạo quá nhiều lượt. Vui lòng thử lại sau ít phút.", "rate_limited");

  let left;
  try { left = await trialLeft(user.id, token); }
  catch { return err(res, 500, "Không kiểm tra được lượt thử, thử lại sau.", "trial_check_failed"); }
  if (left <= 0) return err(res, 402, "Bạn đã dùng hết 10 lượt thử miễn phí. Cảm ơn bạn đã trải nghiệm Đoàn Voice AI!", "trial_used");

  const voice = String(body.voice || "HoaiMy");
  const rate = Number(body.rate) || 0, pitch = Number(body.pitch) || 0, volume = Number(body.volume) || 0;
  const style = String(body.style || "").trim();

  let audio;
  try {
    if (voice.startsWith("gemini:")) {
      const key = req.headers["x-gemini-key"];
      if (!key) return err(res, 400, "Giọng Gemini cần khóa API miễn phí của bạn.", "missing_gemini_key");
      audio = await geminiTts({ text, voiceName: voice.slice(7), style, geminiKey: key });
    } else {
      const edgeVoice = EDGE_VOICES[voice] || voice;
      // Edge TTS qua WebSocket đôi khi lỗi thoáng qua (đặc biệt trên serverless):
      // thử lại 1 lần trước khi báo lỗi, để không mất lượt vì lỗi mạng nhất thời.
      let buf;
      try {
        buf = await edgeTts(text, { voice: edgeVoice, rate: pct(rate), pitch: hz(pitch), volume: pct(volume) });
      } catch (e1) {
        console.error("tts edge retrying", edgeVoice, String(e1?.message || e1));
        buf = await edgeTts(text, { voice: edgeVoice, rate: pct(rate), pitch: hz(pitch), volume: pct(volume) });
      }
      audio = { buffer: Buffer.from(buf), type: "audio/mpeg", ext: "mp3" };
    }
  } catch (e) {
    const m = String(e?.message || e);
    console.error("tts failed", voice, m);
    // LỖI BÁO SAI ĐÃ SỬA 28/11: trước đây mọi lỗi chứa "key"/401/403 đều bị
    // báo thành "Khóa Gemini chưa đúng", kể cả khi anh chọn HoaiMy/NamMinh
    // (không cần khóa Gemini). Giờ chỉ giọng Gemini mới báo lỗi khóa;
    // giọng Edge báo đúng là giọng chuẩn tạm lỗi, kèm lý do thật để kiểm tra.
    if (voice.startsWith("gemini:") && /khóa|key|API key|401|403/i.test(m)) {
      return err(res, 400, "Khóa Gemini chưa đúng. Kiểm tra lại khóa rồi thử lại.", "bad_gemini_key");
    }
    if (voice.startsWith("gemini:")) {
      return err(res, 502, "Giọng Gemini tạm lỗi: " + m.slice(0, 120), "gemini_unavailable");
    }
    return err(res, 502, "Giọng đọc chuẩn tạm không dùng được (" + m.slice(0, 120) + "). Thử lại hoặc chuyển sang giọng Gemini.", "edge_unavailable");
  }

  // Thành công mới trừ lượt.
  let remaining = left - 1;
  try { remaining = await trialUse(user.id, token, left); } catch { /* trừ lượt lỗi thì vẫn trả audio, lượt sẽ lệch 1 — ghi log server */ console.error("trial_use failed for", user.id); }

  res.status(200);
  res.setHeader("Content-Type", audio.type);
  res.setHeader("Content-Disposition", `attachment; filename="doan-voice-ai.${audio.ext}"`);
  res.setHeader("x-trial-remaining", String(remaining));
  res.setHeader("Cache-Control", "no-store");
  res.send(audio.buffer);
}
