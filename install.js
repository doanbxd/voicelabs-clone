// install.js — nút cài ra màn hình điện thoại kiểu A Đại + thanh tự mời cài.
// Dùng chung 3 trang: đặt <span data-install-slot></span> nơi muốn hiện nút.
(() => {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const installed = () => {
    try { return standalone || localStorage.getItem("dva_installed") === "1"; } catch { return standalone; }
  };
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }
  if (installed()) return;

  const ua = navigator.userAgent || "";
  const inApp = /Zalo|FBAN|FBAV|Instagram|Messenger/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua);
  let promptEvent = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); promptEvent = e; });
  window.addEventListener("appinstalled", () => {
    try { localStorage.setItem("dva_installed", "1"); } catch {}
    document.querySelectorAll(".dva-install-btn,.dva-install-bar").forEach((el) => el.remove());
  });

  const css = document.createElement("style");
  css.textContent = `
    .dva-install-btn{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;border:1px solid #769826;background:#fff;color:#233009;
      border-radius:12px;padding:10px 16px;font:inherit;font-weight:700;font-size:14.5px;cursor:pointer;min-height:44px}
    .dva-install-bar{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:60;
      background:#233009;color:#F4F8E6;border-radius:16px;padding:14px 16px;display:flex;gap:12px;align-items:center;
      box-shadow:0 16px 44px rgba(0,0,0,.35);font:15px/1.45 "Be Vietnam Pro",system-ui,sans-serif}
    .dva-install-bar b{display:block;font-size:15.5px}
    .dva-install-bar span{color:#D5DDBA;font-size:13.5px}
    .dva-install-bar .grow{flex:1;min-width:0}
    .dva-install-bar button{font:inherit;cursor:pointer;border-radius:11px;min-height:44px}
    .dva-install-go{background:#A1CB35;color:#1E2907;border:0;font-weight:800;padding:10px 18px;white-space:nowrap}
    .dva-install-later{background:transparent;color:#D5DDBA;border:1px solid rgba(255,255,255,.35);padding:10px 12px;white-space:nowrap}
    .dva-install-modal{position:fixed;inset:0;background:rgba(21,24,14,.55);display:grid;place-items:center;z-index:70;padding:16px}
    .dva-install-modal .box{background:#FFFDF5;color:#233009;border-radius:18px;padding:24px;width:min(440px,94vw);
      font:15px/1.6 "Be Vietnam Pro",system-ui,sans-serif;border-top:6px solid #A1CB35}
    .dva-install-modal h3{margin:0 0 10px;font-size:19px}
    .dva-install-modal ol{padding-left:20px;margin:0 0 16px}
    .dva-install-modal button{background:#3B4D12;color:#fff;border:0;border-radius:11px;padding:11px 22px;
      font:inherit;font-weight:700;cursor:pointer;min-height:44px}
    @media(max-width:560px){.dva-install-bar{flex-wrap:wrap}.dva-install-bar .grow{flex:1 1 100%}.dva-install-go{flex:1}}`;
  document.head.appendChild(css);

  function guide() {
    const steps = inApp
      ? ["Bấm nút <b>⋯</b> hoặc biểu tượng chia sẻ ở góc màn hình.",
         "Chọn <b>Mở bằng trình duyệt</b> (Chrome trên Android, Safari trên iPhone).",
         "Trong trình duyệt, bấm nút <b>Cài vào điện thoại</b> trên trang này."]
      : ios
        ? ["Bấm nút <b>Chia sẻ</b> (hình vuông có mũi tên lên) ở thanh dưới Safari.",
           "Kéo xuống, chọn <b>Thêm vào màn hình chính</b>.",
           "Bấm <b>Thêm</b> — biểu tượng Đoàn Voice AI sẽ hiện ngoài màn hình."]
        : ["Bấm nút <b>⋮</b> ở góc trên trình duyệt Chrome.",
           "Chọn <b>Cài đặt ứng dụng</b> hoặc <b>Thêm vào màn hình chính</b>.",
           "Bấm <b>Cài đặt</b> — biểu tượng Đoàn Voice AI sẽ hiện ngoài màn hình."];
    const m = document.createElement("div");
    m.className = "dva-install-modal";
    m.innerHTML = `<div class="box"><h3>Cài Đoàn Voice AI vào điện thoại</h3>
      <ol>${steps.map((s) => `<li>${s}</li>`).join("")}</ol>
      <button type="button">Đã hiểu</button></div>`;
    m.querySelector("button").onclick = () => m.remove();
    m.onclick = (e) => { if (e.target === m) m.remove(); };
    document.body.appendChild(m);
  }

  async function install() {
    if (promptEvent) {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => null);
      promptEvent = null;
      if (choice && choice.outcome === "accepted") {
        try { localStorage.setItem("dva_installed", "1"); } catch {}
        document.querySelectorAll(".dva-install-btn,.dva-install-bar").forEach((el) => el.remove());
      }
      return;
    }
    guide();
  }

  document.querySelectorAll("[data-install-slot]").forEach((slot) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "dva-install-btn"; b.textContent = "📱 Cài app"; b.title = "Cài Đoàn Voice AI vào điện thoại";
    b.onclick = install;
    slot.appendChild(b);
  });

  let dismissed = false;
  try { dismissed = localStorage.getItem("dva_install_later") === "1"; } catch {}
  if (!dismissed) {
    setTimeout(() => {
      if (installed() || document.querySelector(".dva-install-bar")) return;
      const bar = document.createElement("div");
      bar.className = "dva-install-bar";
      bar.innerHTML = `<div class="grow"><b>Cài Đoàn Voice AI ra màn hình chính</b>
        <span>Mở nhanh như ứng dụng, không cần nhớ địa chỉ web.</span></div>
        <button type="button" class="dva-install-go">Cài ngay</button>
        <button type="button" class="dva-install-later">Để sau</button>`;
      bar.querySelector(".dva-install-go").onclick = () => { bar.remove(); install(); };
      bar.querySelector(".dva-install-later").onclick = () => {
        try { localStorage.setItem("dva_install_later", "1"); } catch {}
        bar.remove();
      };
      document.body.appendChild(bar);
    }, 2500);
  }
})();
