# Ajaib WebSocket Go Proxy

Proxy server berkinerja tinggi berbasis **Go (Golang)** untuk menjembatani koneksi WebSocket lokal Anda ke hulu WebSocket Ajaib Sekuritas (`wss://trade.ajaib.co.id/ws/stock/order-book-custom`). Proyek ini dilengkapi dengan bypass proteksi Cloudflare WAF menggunakan internal `curl` dan fitur perputaran cookie otomatis (*auto-rotate*).

---

## Fitur Utama

1. **Bypass Cloudflare WAF**: Menggunakan request priming berbasis internal `curl` dengan sidik jari header browser asli untuk melewati blokir `403 Forbidden` Cloudflare.
2. **Auto-Rotate Cookies**: *Background worker* terintegrasi yang secara otomatis mengambil cookie sesi dan token teranyar dari browser Chrome Anda via CDP (Chrome DevTools Protocol) setiap 30 detik.
3. **Penyimpanan Sesi Dinamis**: Memperbarui berkas `config.json` dan memori secara dinamis (*thread-safe* menggunakan `sync.RWMutex`).
4. **Relai Pesan Dua Arah**: Merelai pesan WebSocket antara bot lokal Anda dan Ajaib secara transparan dan cepat.

---

## Prasyarat

* **Go 1.26** atau yang lebih baru.
* **Google Chrome** diinstal di PC lokal Anda.

---

## Panduan Penggunaan (PC Lokal)

### Langkah 1: Jalankan Chrome dengan Port Debugging

Sebelum membuka Ajaib Sekuritas, jalankan browser Google Chrome Anda dari terminal dengan parameter `--remote-debugging-port=9222` agar Go Proxy dapat membaca cookie sesi secara otomatis:

* **macOS**:
  ```bash
  /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=9222
  ```
* **Windows** (via Command Prompt / Run):
  ```cmd
  chrome.exe --remote-debugging-port=9222
  ```
* **Linux**:
  ```bash
  google-chrome --remote-debugging-port=9222
  ```

*Setelah Chrome terbuka, silakan masuk dan log in ke akun Ajaib Sekuritas Anda di https://trade.ajaib.co.id.*

---

### Langkah 2: Kompilasi & Jalankan Proxy Server

1. Buka terminal di dalam folder `go-proxy/` lalu jalankan perintah kompilasi:
   ```bash
   go build -o ajaib-proxy-server main.go
   ```
2. Jalankan server proxy:
   ```bash
   ./ajaib-proxy-server
   ```
   Server secara otomatis akan berjalan di `http://localhost:18766` dengan endpoint WebSocket lokal di `ws://localhost:18766/ws`.

---

### Langkah 3: Jalankan Uji Coba Klien (Streaming Terminal)

Untuk memverifikasi data streaming orderbook mengalir dengan lancar dari Ajaib ke terminal Anda, jalankan program debug client:

* **Dari root direktori proyek:**
  ```bash
  go run go-proxy/debug/debug_ws.go
  ```
* **Dari dalam folder `go-proxy/`:**
  ```bash
  go run debug/debug_ws.go
  ```

Klien akan otomatis mengirimkan subscription frame untuk saham **BBCA** dan mencetak log streaming orderbook real-time di layar terminal Anda.

---

## Panduan Deployment di VPS (Tanpa Chrome di VPS)

Jika Anda ingin mendeploy Go Proxy ini di server awan (VPS) yang tidak memiliki Google Chrome, Anda dapat mengaktifkan fitur **Push Token** otomatis dari browser Chrome PC lokal Anda ke VPS menggunakan ekstensi **Tampermonkey**:

### 1. Pasang Tampermonkey
Pasang ekstensi browser [Tampermonkey](https://www.tampermonkey.net/) di browser Chrome PC Anda.

### 2. Buat Skrip Baru
Buat userscript baru di Tampermonkey dan salin kode JavaScript berikut (sesuaikan `<IP_VPS_ANDA>` dengan IP server VPS Anda):

```javascript
// ==UserScript==
// @name         Ajaib Cookie Auto-Push to Go Proxy
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  Mengirim cookie sesi aktif Ajaib ke VPS Go Proxy secara otomatis setiap kali halaman dimuat/diperbarui.
// @author       Antigravity
// @match        https://trade.ajaib.co.id/*
// @grant        GM_xmlhttpRequest
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    // Konfigurasi alamat VPS Anda
    const PROXY_SERVER_URL = "http://<IP_VPS_ANDA>:18766/v1/update-config";

    function pushCookies() {
        const cookies = document.cookie;
        if (!cookies.includes("trade_access_token")) {
            console.log("⚠️ Token akses Ajaib belum ditemukan di cookies.");
            return;
        }

        const payload = {
            cookies: cookies
        };

        console.log("🚀 Mengirim pembaruan cookie ke VPS...");
        GM_xmlhttpRequest({
            method: "POST",
            url: PROXY_SERVER_URL,
            headers: {
                "Content-Type": "application/json"
            },
            data: JSON.stringify(payload),
            onload: function(response) {
                if (response.status === 200) {
                    console.log("🟢 Cookies sukses diperbarui di VPS!");
                } else {
                    console.error("🔴 Gagal memperbarui cookies di VPS:", response.responseText);
                }
            },
            onerror: function(err) {
                console.error("🔴 Koneksi ke VPS Go Proxy gagal:", err);
            }
        });
    }

    // Jalankan pengiriman saat halaman dimuat
    setTimeout(pushCookies, 5000);

    // Kirim ulang berkala setiap 5 menit untuk memastikan token access tetap fresh
    setInterval(pushCookies, 5 * 60 * 1000);
})();
```

Dengan skrip ini aktif di Chrome PC lokal Anda, VPS akan selalu menerima token access Ajaib yang fresh secara otomatis tanpa perlu menginstal Chrome di server VPS Anda.
