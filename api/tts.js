// api/tts.js — Vercel Serverless Function: văn bản → giọng đọc.
// POST /api/tts  { text, voice, rate, pitch, volume, style }
// Headers: Authorization: Bearer <Supabase JWT>, x-gemini-key (chỉ khi giọng Gemini)
// Thứ tự: đăng nhập → gói Pro còn hạn? → (Pro: còn ký tự tháng; Free: còn lượt thử)
// → giới hạn giờ → tạo audio → CHỈ TRỪ LƯỢT/KÝ TỰ SAU KHI THÀNH CÔNG.
//
// Giọng Edge qua node-edge-tts: máy chủ cũ speech.platform.bing.com đã bị
// Microsoft chặn 403 từ 10/2026; gói này dùng máy chủ mới
// api.msedgeservices.com + khóa Sec-MS-GEC v2 (kiểm thật 17/12/2026).
import { EdgeTTS } from "node-edge-tts";
import {
  TRIAL_TOTAL, MAX_CHARS, HOURLY_LIMIT, PRO_CHARS_MONTH,
  SUPABASE_URL, ANON, SERVICE, json, err,
  verifyUser, trialLeft, trialUse, getSub, subActive, subUsedNow, subUse, isAdmin,
} from "./_lib.js";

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

  // Gói Pro theo tháng: còn hạn thì dùng ký tự tháng, không trừ lượt thử.
  // Hết hạn thì tự về gói Miễn phí.
  const admin = isAdmin(user);
  let sub = null;
  try { sub = await getSub(user.id); } catch { sub = null; }
  const pro = admin || subActive(sub);
  let left = null, usedNow = 0, charsLimit = PRO_CHARS_MONTH;
  if (admin) {
    // Quản trị dùng không trừ lượt/ký tự.
  } else if (pro) {
    usedNow = subUsedNow(sub);
    charsLimit = sub.chars_limit || PRO_CHARS_MONTH;
    if (usedNow + text.length > charsLimit) {
      return err(res, 402, `Bạn đã dùng hết ${charsLimit.toLocaleString("vi-VN")} ký tự của gói Pro tháng này. Gói tự làm mới vào chu kỳ sau, hoặc liên hệ để gia hạn sớm.`, "chars_used");
    }
  } else {
    try { left = await trialLeft(user.id, token); }
    catch { return err(res, 500, "Không kiểm tra được lượt thử, thử lại sau.", "trial_check_failed"); }
    if (left <= 0) return err(res, 402, "Bạn đã dùng hết 10 lượt thử miễn phí. Nâng cấp gói Pro 99.000đ/tháng để dùng tiếp không giới hạn lượt.", "trial_used");
  }

  const voice = String(body.voice || "HoaiMy");
  const GEMINI_VOICES = new Set(["Charon","Kore","Puck","Zephyr","Fenrir","Leda","Orus","Aoede","Callirrhoe","Autonoe","Enceladus","Iapetus","Umbriel","Algieba","Despina","Erinome","Algenib","Rasalgethi","Laomedeia","Achernar","Alnilam","Schedar","Gacrux","Pulcherrima","Achird","Zubenelgenubi","Vindemiatrix","Sadachbia","Sadaltager","Sulafat"]);
  if (voice.startsWith("gemini:") ? !GEMINI_VOICES.has(voice.slice(7)) : !(voice in EDGE_VOICES)) {
    return err(res, 400, "Giọng đọc không hợp lệ, hãy chọn lại giọng.", "bad_voice");
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
  const rate = clamp(body.rate, -50, 100), pitch = clamp(body.pitch, -50, 50), volume = clamp(body.volume, -50, 50);
  const style = String(body.style || "").trim().slice(0, 300);

  let audio;
  try {
    if (voice.startsWith("gemini:")) {
      const key = req.headers["x-gemini-key"];
      if (!key) return err(res, 400, "Giọng Gemini cần khóa API miễn phí của bạn.", "missing_gemini_key");
      audio = await geminiTts({ text, voiceName: voice.slice(7), style, geminiKey: key });
    } else {
      const edgeVoice = EDGE_VOICES[voice];
      // Edge TTS qua WebSocket đôi khi lỗi thoáng qua (đặc biệt trên serverless):
      // thử lại 1 lần trước khi báo lỗi, để không mất lượt vì lỗi mạng nhất thời.
      const makeEdge = async () => {
        const engine = new EdgeTTS({
          voice: edgeVoice, lang: "vi-VN",
          rate: pct(rate), pitch: pitch ? hz(pitch) : "default", volume: pct(volume),
          timeout: 60000,
        });
        const chunks = [];
        for await (const chunk of engine.streamAudio(text)) {
          if (Buffer.isBuffer(chunk)) chunks.push(chunk);
        }
        const buf = Buffer.concat(chunks);
        if (!buf.length) throw new Error("Edge TTS không trả audio.");
        return buf;
      };
      let buf;
      try {
        buf = await makeEdge();
      } catch (e1) {
        console.error("tts edge retrying", edgeVoice, String(e1?.message || e1));
        buf = await makeEdge();
      }
      audio = { buffer: buf, type: "audio/mpeg", ext: "mp3" };
    }
  } catch (e) {
    const m = String(e?.message || e);
    console.error("tts failed", voice, m);
    // Chỉ giọng Gemini mới báo lỗi khóa; giọng Edge báo đúng lỗi thật.
    if (voice.startsWith("gemini:") && /khóa|key|API key|401|403/i.test(m)) {
      return err(res, 400, "Khóa Gemini chưa đúng. Kiểm tra lại khóa rồi thử lại.", "bad_gemini_key");
    }
    if (voice.startsWith("gemini:")) {
      return err(res, 502, "Giọng Gemini tạm lỗi, bạn thử lại sau ít phút.", "gemini_unavailable");
    }
    return err(res, 502, "Giọng đọc chuẩn tạm không dùng được. Thử lại hoặc chuyển sang giọng Gemini.", "edge_unavailable");
  }

  // Thành công mới trừ lượt (Free) hoặc cộng ký tự (Pro).
  let extra = { "x-plan": pro ? "pro" : "free" };
  if (admin) {
    // không trừ gì
  } else if (pro) {
    try {
      const charsLeft = await subUse(user.id, sub, text.length);
      extra["x-chars-remaining"] = String(charsLeft);
    } catch { console.error("sub_use failed for", user.id); }
  } else {
    try {
      const remaining = await trialUse(user.id, token, left);
      extra["x-trial-remaining"] = String(remaining);
    } catch { console.error("trial_use failed for", user.id); }
  }

  res.status(200);
  res.setHeader("Content-Type", audio.type);
  res.setHeader("Content-Disposition", `attachment; filename="doan-voice-ai.${audio.ext}"`);
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  res.setHeader("Cache-Control", "no-store");
  res.send(audio.buffer);
}
