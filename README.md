# 🚀 ProxyAI: Multi-Provider Stealth AI Gateway (OpenAI-Compatible)

**ProxyAI** adalah AI Gateway berkecepatan tinggi yang mengubah akun web/sesi browser dari **Grok (xAI)**, **DeepSeek (V3 & R1)**, dan **Kimi AI (Moonshot)** menjadi API standar **OpenAI (`/v1/chat/completions`)**.

Dirancang menggunakan **Arsitektur Stealth & Anti-Ban**, proxy ini meniru sidik jari browser asli 1:1, memecahkan *Proof-of-Work (PoW)* dan kalkulasi *Statsig Signature* secara native di TypeScript tanpa butuh browser berat seperti Puppeteer.

---

## 🌟 Tabel Model & Provider

| Provider | Nama Model di Request | Fitur & Keunggulan | Status |
| :--- | :--- | :--- | :---: |
| **Grok (xAI)** | `grok`, `grok-fast` | Super cepat, natural, web search, real-time thinking | ✅ Aktif |
| **DeepSeek** | `deepseek-chat` | DeepSeek-V3, cepat dan hemat token | ✅ Aktif |
| **DeepSeek** | `deepseek-reasoner`, `deepseek-r1` | DeepSeek-R1 full Chain-of-Thought reasoning streaming | ✅ Aktif |
| **Kimi AI** | `kimi` | Moonshot K2.6, penalaran teks & dokumen panjang | ✅ Aktif |

---

## 🛡️ Arsitektur Stealth & Anti-Ban

1. **Native Anti-Bot Solvers**:
   - **Grok**: Generator `x-statsig-id` berbasis SHA-256 SVG-fingerprint calculation langsung di memori.
   - **DeepSeek**: Solver `DeepSeekHashV1` (Keccak-23 custom PoW) otomatis sebelum setiap inferensi.
   - **Kimi**: Arsitektur Fortress dengan generator ID & session fingerprint 1:1.
2. **100% Matching Browser Headers**: Peniruan *Client Hints* (`sec-ch-ua`, `sec-fetch-*`, `priority`, `accept-encoding: gzip, deflate, br, zstd`).
3. **Telemetry & Sentry Emulation**: Otomatis menghasilkan `sentry-trace`, `baggage`, dan W3C `traceparent` acak di setiap request.
4. **Auto Cookie Preservation**: Otomatis menyerap dan memperbarui token Cloudflare (`__cf_bm`, `cf_clearance`) dan AWS WAF saat server upstream merotasinya.
5. **In-Memory + Redis Fallback**: Dapat berjalan lancar tanpa Redis (menggunakan cache internal) atau dengan Redis terdistribusi.

---

## ⚡ Quick Start & Instalasi

### 1. Prasyarat
- **Node.js**: v20+ atau v24+ (disarankan Node.js v24 yang mendukung eksekusi `.ts` native).
- **NPM** atau **Bun**.

### 2. Clone & Install Dependency
```bash
git clone <repo-url> proxyai
cd proxyai
npm install
```

### 3. Konfigurasi `config.json`
Salin template konfigurasi dan isi kredensial akun Anda:
```json
{
  "access_token": "<TOKEN_KIMI_JIKA_ADA>",
  "deepseek_token": "Bearer <TOKEN_DEEPSEEK>",
  "deepseek_cookie": "<COOKIE_DEEPSEEK>",
  "deepseek_session_id": "<SESSION_ID_DEEPSEEK>",
  "grok_cookie": "<COOKIE_LENGKAP_GROK>",
  "grok_statsig_seed": "<SEED_GROK>",
  "grok_statsig_hex": "<HEX_GROK>"
}
```

---

## 📖 Tutorial Setup Akun per Provider

### 1. Setup Grok (xAI)

#### A. Mengambil Cookie Grok:
1. Buka [grok.com](https://grok.com) dan pastikan Anda sudah login.
2. Buka DevTools (`F12` $\rightarrow$ tab **Network**).
3. Kirim 1 pesan atau refresh halaman, klik salah satu request ke `grok.com`.
4. Copy isi header **`Cookie`** dan masukkan ke `"grok_cookie"` di `config.json`.

#### B. Mengambil Pasangan `SEED` & `HEX` (Statsig):
Grok memvalidasi tanda tangan anti-bot dengan kunci SVG fingerprint. Untuk mengambilnya:
1. Buka tab **Console** di DevTools [grok.com](https://grok.com).
2. Paste script 1 baris berikut lalu tekan **Enter**:
   ```javascript
   (function(){var o=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=function(a,d){try{var s=new TextDecoder().decode(new Uint8Array(d.buffer||d)),i=s.indexOf("obfiowerehiring");if(i>=0){var m=document.querySelector('meta[name*="verification"]'),seed=m?m.content:"",hex=s.substring(i+15);prompt("Copy SEED & HEX:","SEED="+seed+"\nHEX="+hex);}}catch(e){}return o(a,d);};console.log("✅ Hook aktif! Kirim 1 pesan sekarang.");})();
   ```
3. Kirim 1 chat apa saja di Grok.
4. Popup akan muncul menampilkan nilai **SEED** dan **HEX**.
5. Masukkan ke `"grok_statsig_seed"` dan `"grok_statsig_hex"` di `config.json`.

---

### 2. Setup DeepSeek (V3 / R1)

1. Buka [chat.deepseek.com](https://chat.deepseek.com) dan login.
2. Buka DevTools (`F12` $\rightarrow$ tab **Network**).
3. Kirim 1 pesan di chat DeepSeek.
4. Cari request bernama `completion` atau `create_pow_challenge`.
5. Ambil data berikut:
   - **`authorization`** (contoh: `Bearer vGpoSym...`) $\rightarrow$ masukkan ke `"deepseek_token"`
   - **`cookie`** (berisi `aws-waf-token=...; ds_session_id=...`) $\rightarrow$ masukkan ke `"deepseek_cookie"`
   - Ambil ID sesi dari URL `chat.deepseek.com/a/chat/s/<session-id>` $\rightarrow$ masukkan ke `"deepseek_session_id"`.

> *Catatan: Tantangan Proof-of-Work (PoW) diselesaikan otomatis secara real-time oleh `src/providers/deepseek/pow.ts` tanpa perlu konfigurasi tambahan.*

---

### 3. Setup Kimi AI (Moonshot)

1. Jalankan Chrome dengan port debugging terbuka:
   ```bash
   google-chrome --remote-debugging-port=9222
   ```
2. Login di [kimi.ai](https://www.kimi.ai) dan kirim satu pesan.
3. Jalankan command otomatis:
   ```bash
   npm run login
   ```
   Token akan otomatis tersimpan ke `config.json`.

---

## 💻 Cara Menjalankan

### A. Menjalankan Gateway Server (Port 18766)
```bash
npm run serve
```
Server akan aktif di `http://localhost:18766`. Cek status gateway dengan:
```bash
curl http://localhost:18766/status
```

### B. Chat Interaktif via Terminal (CLI)

Gunakan CLI interaktif untuk chatting langsung dengan model pilihan Anda:

- **Grok (xAI)**:
  ```bash
  npm run chat-grok
  ```
- **DeepSeek (V3 / R1)**:
  ```bash
  npm run chat-deepseek
  ```
- **Kimi AI**:
  ```bash
  npm run chat
  ```

---

## 🔌 Integrasi ke Aplikasi Eksternal

Proxy ini kompatibel 100% dengan spesifikasi OpenAI API. Anda dapat menghubungkannya ke berbagai AI Client:

### 1. Cursor / Cline / Roo-Code / Continue
- **Base URL**: `http://localhost:18766/v1`
- **API Key**: Bebas (misal: `sk-local`)
- **Model ID**:
  - `grok` atau `grok-fast`
  - `deepseek-chat`
  - `deepseek-reasoner`
  - `kimi`

---

### 2. NextChat / LibreChat / OpenWebUI
- **Endpoint URL**: `http://localhost:18766`
- **API Key**: `sk-local`
- **Custom Models**: `grok,deepseek-chat,deepseek-reasoner,kimi`

---

### 3. Contoh Request cURL (Streaming)

#### Request ke Grok:
```bash
curl -N http://localhost:18766/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer sk-local" \
  -d '{
    "model": "grok",
    "messages": [
      {"role": "user", "content": "Halo Grok! Siapa penciptamu?"}
    ],
    "stream": true
  }'
```

#### Request ke DeepSeek R1 (Thinking Stream):
```bash
curl -N http://localhost:18766/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer sk-local" \
  -d '{
    "model": "deepseek-reasoner",
    "messages": [
      {"role": "user", "content": "Berapa huruf r dalam kata strawberry? Jelaskan logikanya."}
    ],
    "stream": true
  }'
```

---

## 📁 Struktur Kode

```
proxyai/
├── src/
│   ├── providers/
│   │   ├── grok/             # Provider Grok (Statsig signer & stream parser)
│   │   │   ├── index.ts
│   │   │   └── statsig.ts
│   │   ├── deepseek/         # Provider DeepSeek (Keccak-23 PoW & completion)
│   │   │   ├── index.ts
│   │   │   └── pow.ts
│   │   └── kimi/             # Provider Kimi (Fortress protocol handler)
│   │       ├── index.ts
│   │       └── ...
│   ├── utils/
│   │   ├── auth.ts           # Validasi Signature & API Key
│   │   ├── config.ts         # Reader / Writer config.json
│   │   └── redis.ts          # In-Memory cache + Redis fallback
│   ├── server.ts             # Gateway HTTP Server & Multi-Model Router
│   ├── chat-grok.ts          # CLI Terminal untuk Grok
│   ├── chat-deepseek.ts      # CLI Terminal untuk DeepSeek
│   └── login.ts              # Script penangkap token otomatis
├── config.json               # File penyimpanan token & cookie aktif
├── package.json
└── README.md
```

---

## ⚖️ Lisensi & Disclaimer
Proyek ini dibuat untuk keperluan edukasi, riset interoperabilitas API, dan penggunaan personal. Pastikan Anda mematuhi ketentuan layanan (*Terms of Service*) dari masing-masing penyedia layanan.
