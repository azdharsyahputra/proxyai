# Ajaib WebSocket Go Proxy v2.0

Proxy server berkinerja tinggi berbasis **Go (Golang)** untuk menjembatani koneksi WebSocket lokal Anda ke hulu WebSocket Ajaib Sekuritas (`wss://trade.ajaib.co.id/ws/stock/order-book-custom`).

**v2.0**: Tidak memerlukan Google Chrome di server. Token dikelola melalui push otomatis dari browser via Tampermonkey.

---

## Fitur Utama

1. **Tanpa Chrome di Server** — Tidak perlu memasang browser di VPS. Token dikirim dari browser PC Anda secara otomatis.
2. **Bypass Cloudflare WAF** — Menggunakan request priming berbasis `curl` dengan sidik jari header browser asli.
3. **Token Monitoring** — Memantau masa berlaku token secara real-time dengan countdown.
4. **Telegram Alerting** — Notifikasi otomatis ke Telegram jika token akan/sudah expire.
5. **Push Token via API** — Endpoint REST untuk menerima update token dari Tampermonkey atau tools lain.
6. **Health Check** — Endpoint `/v1/health` untuk monitoring status server dan token.

---

## Arsitektur

```
┌─────────────────────────────────────────────────┐
│                  VPS SERVER                      │
│                                                  │
│  ┌──────────────────────────────────────────┐   │
│  │         Go Proxy Server (port 18766)      │   │
│  │                                           │   │
│  │  1. Token Store (config.json)             │   │
│  │  2. Token Expiry Monitor (30s interval)   │   │
│  │  3. WebSocket Proxy (ws://host:18766/ws)  │   │
│  │  4. REST API:                             │   │
│  │     - POST /v1/update-config              │   │
│  │     - GET  /v1/health                     │   │
│  │     - GET  /v1/force-refresh              │   │
│  └──────────────────────────────────────────┘   │
│                    ▲                             │
└────────────────────┼─────────────────────────────┘
                     │ Push token setiap 2 menit
          ┌──────────┴──────────┐
          │  Browser PC Anda    │
          │  + Tampermonkey     │
          │  (Chrome/Firefox)   │
          └─────────────────────┘
```

---

## API Endpoints

| Endpoint | Method | Deskripsi |
|---|---|---|
| `/ws` | WebSocket | Koneksi WebSocket proxy ke Ajaib |
| `/v1/health` | GET | Cek status server, token, expiry |
| `/v1/update-config` | POST | Push token/cookie baru |
| `/v1/force-refresh` | GET | Reload config dari disk |
| `/status` | GET | Status sederhana (legacy) |

### Contoh Response `/v1/health`

```json
{
  "status": "online",
  "engine": "golang-proxy-v2",
  "version": "2.0.0",
  "has_access_token": true,
  "has_refresh_token": true,
  "token_status": "HEALTHY",
  "token_expires_in_human": "12.5 minutes",
  "token_expires_in_seconds": 750,
  "last_token_push": "2026-06-04T17:05:39+07:00",
  "telegram_configured": true
}
```

---

## Panduan Penggunaan

### Langkah 1: Kompilasi & Jalankan

```bash
cd go-proxy
go build -o ajaib-proxy-server main.go
./ajaib-proxy-server
```

Server akan berjalan di `http://0.0.0.0:18766`.

### Langkah 2: Pasang Tampermonkey di Browser

Pasang ekstensi [Tampermonkey](https://www.tampermonkey.net/) di browser Chrome/Firefox PC Anda, lalu buat userscript baru dengan kode berikut:

```javascript
// ==UserScript==
// @name         Ajaib Token Auto-Push to Go Proxy
// @namespace    http://tampermonkey.net/
// @version      2.0
// @description  Push token Ajaib ke VPS Go Proxy setiap 2 menit secara otomatis.
// @author       Antigravity
// @match        https://trade.ajaib.co.id/*
// @grant        GM_xmlhttpRequest
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    // ============================================
    // KONFIGURASI: Ganti dengan IP VPS Anda
    // ============================================
    const PROXY_SERVER_URL = "http://<IP_VPS_ANDA>:18766/v1/update-config";

    let pushCount = 0;
    let lastStatus = "";

    function pushTokens() {
        const cookies = document.cookie;
        if (!cookies.includes("trade_access_token")) {
            console.log("⚠️ [Ajaib Push] Token belum ditemukan di cookies.");
            return;
        }

        pushCount++;
        const payload = { cookies: cookies };

        console.log(`🚀 [Ajaib Push #${pushCount}] Mengirim token ke VPS...`);

        GM_xmlhttpRequest({
            method: "POST",
            url: PROXY_SERVER_URL,
            headers: { "Content-Type": "application/json" },
            data: JSON.stringify(payload),
            onload: function(response) {
                if (response.status === 200) {
                    try {
                        const result = JSON.parse(response.responseText);
                        const changed = result.token_changed ? "🔄 TOKEN BARU!" : "♻️ Sama";
                        lastStatus = `✅ Push #${pushCount} OK - ${changed}`;
                        console.log(`🟢 [Ajaib Push] ${lastStatus}`);
                    } catch(e) {
                        lastStatus = `✅ Push #${pushCount} OK`;
                        console.log(`🟢 [Ajaib Push] ${lastStatus}`);
                    }
                } else {
                    lastStatus = `❌ Push #${pushCount} GAGAL (${response.status})`;
                    console.error(`🔴 [Ajaib Push] ${lastStatus}: ${response.responseText}`);
                }
            },
            onerror: function(err) {
                lastStatus = `❌ Push #${pushCount} ERROR`;
                console.error("🔴 [Ajaib Push] Koneksi ke VPS gagal:", err);
            }
        });
    }

    // Push pertama 5 detik setelah halaman dimuat
    setTimeout(pushTokens, 5000);

    // Push berkala setiap 2 menit (token expire 15 menit, jadi ada banyak window)
    setInterval(pushTokens, 2 * 60 * 1000);

    console.log("🤖 [Ajaib Push] Script aktif. Push setiap 2 menit ke " + PROXY_SERVER_URL);
})();
```

> **PENTING**: Ganti `<IP_VPS_ANDA>` dengan IP publik VPS Anda.

### Langkah 3: Login ke Ajaib

1. Buka https://trade.ajaib.co.id di browser Anda
2. Login seperti biasa
3. Tampermonkey akan otomatis mulai push token ke VPS setiap 2 menit

### Langkah 4: Verifikasi

Cek apakah token sudah diterima oleh server:

```bash
curl http://<IP_VPS>:18766/v1/health
```

---

## Telegram Alerting (Opsional)

Agar mendapat notifikasi otomatis jika token akan expire:

### 1. Buat Telegram Bot

1. Chat [@BotFather](https://t.me/BotFather) di Telegram
2. Ketik `/newbot` → ikuti instruksi → catat **Bot Token**
3. Chat bot Anda, lalu buka `https://api.telegram.org/bot<BOT_TOKEN>/getUpdates`
4. Catat **Chat ID** dari response

### 2. Konfigurasi

```bash
curl -X POST http://localhost:18766/v1/update-config \
  -H "Content-Type: application/json" \
  -d '{
    "telegram_bot": "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11",
    "telegram_chat": "987654321"
  }'
```

Atau tambahkan langsung di `config.json`:

```json
{
  "upstream_url": "wss://trade.ajaib.co.id/ws/stock/order-book-custom",
  "origin": "https://trade.ajaib.co.id",
  "user_agent": "...",
  "cookies": "...",
  "telegram_bot": "YOUR_BOT_TOKEN",
  "telegram_chat": "YOUR_CHAT_ID"
}
```

### Alert yang Dikirim

| Kondisi | Alert |
|---|---|
| Token expire dalam < 5 menit | ⏰ Warning |
| Token sudah expired | ⚠️ Expired |

---

## Struktur File

```
go-proxy/
├── main.go              # Server proxy utama
├── config.json           # Konfigurasi & token storage
├── go.mod                # Dependencies (hanya gorilla/websocket)
├── go.sum                # Checksum dependencies
├── ajaib-proxy-server    # Binary yang sudah dikompilasi
├── discover_refresh.go   # Script utilitas untuk scan endpoint
├── debug/
│   └── debug_ws.go       # Client test untuk streaming orderbook
└── README.md             # Dokumentasi ini
```

---

## Deploy di VPS

### Systemd Service (Linux)

```bash
sudo tee /etc/systemd/system/ajaib-proxy.service > /dev/null << 'EOF'
[Unit]
Description=Ajaib WebSocket Proxy
After=network.target

[Service]
Type=simple
User=your_username
WorkingDirectory=/path/to/go-proxy
ExecStart=/path/to/go-proxy/ajaib-proxy-server
Restart=always
RestartSec=5
Environment=PORT=18766

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable ajaib-proxy
sudo systemctl start ajaib-proxy
```

### Cek Status

```bash
sudo systemctl status ajaib-proxy
journalctl -u ajaib-proxy -f  # Live log
```

---

## FAQ

**Q: Bagaimana jika saya menutup browser?**
A: Token terakhir yang di-push akan tetap tersimpan di `config.json`. Token access expire dalam 15 menit, tapi refresh token berlaku 30 hari. Server akan memberikan alert via Telegram jika token expire.

**Q: Apakah aman mengekspos port 18766 ke internet?**
A: Untuk production, gunakan firewall dan hanya izinkan IP tertentu. Atau gunakan Nginx reverse proxy dengan HTTPS.

**Q: Apakah butuh Chrome di VPS?**
A: **Tidak.** v2.0 tidak membutuhkan Chrome. Token dikirim dari browser PC Anda via Tampermonkey.
