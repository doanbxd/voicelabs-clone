// auth.js — wrapper đăng nhập dùng chung cho mọi trang (Supabase Auth).
// Cần nạp trước: /vendor/supabase.min.js rồi /config.js rồi file này.
// Khóa anon là khóa công khai, được phép để trong trình duyệt.
window.VL_AUTH = (() => {
  const cfg = window.DVA_CONFIG || {};
  const URL = cfg.SUPABASE_URL || "";
  const KEY = cfg.SUPABASE_ANON_KEY || "";
  const PLACEHOLDER = !URL || !KEY || URL.includes("YOUR-PROJECT") || KEY.includes("YOUR-ANON-KEY");

  function store(kind) {
    try { return kind === "session" ? window.sessionStorage : window.localStorage; }
    catch { return null; }
  }
  const get = (k) => { try { return store("local").getItem(k); } catch { return null; } };
  const set = (k, v) => { try { if (v == null) store("local").removeItem(k); else store("local").setItem(k, v); } catch {} };

  // "Nhớ tài khoản trên máy này": bỏ chọn thì phiên chỉ lưu đến khi đóng trình duyệt.
  const remember = () => get("vl_remember") !== "0";

  let cached = null, cachedFor = null;
  function client() {
    if (PLACEHOLDER || !window.supabase) return null;
    const r = remember();
    if (cached && cachedFor === r) return cached;
    cachedFor = r;
    const s = store(r ? "local" : "session");
    cached = window.supabase.createClient(URL, KEY, {
      auth: {
        storage: s || undefined,
        persistSession: !!s,
        detectSessionInUrl: true,
        flowType: "implicit",
        // Bỏ khóa liên-tab của trình duyệt: có trình duyệt bị treo ở bước này làm trang không mở được.
        lock: (_name, _timeout, fn) => fn(),
      },
    });
    return cached;
  }

  return {
    URL, KEY,
    isConfigured() { return !PLACEHOLDER && !!window.supabase; },
    client,
    setRemember(v) { set("vl_remember", v ? "1" : "0"); },
    remember,
    isGuest() { return get("vl_guest") === "1"; },
    setGuest(v) { set("vl_guest", v ? "1" : null); },
    // Các nút Google/Facebook/GitHub chỉ bật khi đã cấu hình trong Supabase.
    async providers() {
      if (PLACEHOLDER) return {};
      try {
        const r = await fetch(URL + "/auth/v1/settings", { headers: { apikey: KEY } });
        return (await r.json()).external || {};
      } catch { return {}; }
    },
  };
})();
