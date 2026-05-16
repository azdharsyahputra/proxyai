# 🏰 Kimi Proxy: Fortress Architecture (OpenAI-Compatible)

Kimi Proxy adalah **AI Gateway** berkekuatan tinggi yang dirancang untuk menjembatani **Kimi AI (Moonshot)** dengan ekosistem aplikasi OpenAI secara **stateless namun cerdas**. Menggunakan **Arsitektur Fortress**, proxy ini dirancang untuk ketahanan maksimal terhadap deteksi bot melalui peniruan perilaku browser asli secara 1:1.

---

## ✨ Fitur Unggulan (Fortress Edition)

- **🏰 Fortress Stealth Engine**: Peniruan identitas browser Chrome Android (Nexus 5) secara presisi, termasuk header `sec-ch-ua`, `x-msh-*`, dan `x-traffic-id`.
- **🆔 Robust Identity Mapping**: Menggunakan format ID numerik dan *trace-style IDs* yang 1:1 identik dengan hasil *sniff* protokol asli Kimi (bukan UUID standar yang mudah dideteksi).
- **🔒 Idempotent Redis Locking**: Mekanisme penguncian terdistribusi berbasis Redis untuk mencegah tabrakan sesi dan memastikan satu pengguna hanya memiliki satu jalur aktif ke hulu.
- **🧠 Importance Memory (Facts Extraction)**: Proxy secara otomatis mengekstrak fakta penting dari percakapan dan menyimpannya di Redis untuk memperkuat memori konteks Kimi antar sesi.
- **🌪️ Stealth Decompression**: Mendukung `Accept-Encoding: gzip, deflate, br, zstd` secara transparan, memungkinkan proxy menggunakan header kompresi yang paling umum digunakan browser asli.
- **🔄 Session Rotation & TTL**: Manajemen siklus hidup sesi otomatis yang melakukan rotasi identitas setiap 15 request atau 10 menit tidak aktif untuk menghindari *profiling* bot.

---

## 🏗️ Arsitektur Sistem

```mermaid
graph TD
    User((Client App)) -->|OpenAI Format| Proxy[Kimi Proxy Service]
    Proxy <-->|Lock & Memory| Redis[(Redis Store)]
    Proxy <-->|Identity Check| Profile[Browser Profile]
    Proxy -->|SOCKS5| WARP[Cloudflare WARP Shield]
    WARP -->|1:1 Stealth Headers| Kimi[Kimi AI Upstream]
    
    subgraph "Fortress Layer"
    Redis
    Profile
    Proxy
    end
```

### Request Flow (Sequence)
1. **User Request**: Client mengirim pesan dalam format OpenAI.
2. **Idempotent Lock**: Proxy mengunci ID user di Redis untuk mencegah request paralel.
3. **Identity Hydration**: Proxy mengambil profil browser tetap (UA, DeviceID, TrafficID) dari Redis.
4. **Context Injection**: Proxy menggabungkan pesan baru dengan *Importance Memory* yang tersimpan.
5. **Upstream Inference**: Request dikirim ke Kimi melalui WARP dengan header siluman 1:1.
6. **Streaming Parser**: Respon *framed binary* Kimi didekompresi dan dikonversi kembali ke format OpenAI SSE secara real-time.
7. **Unlock**: Kunci dilepaskan di Redis setelah stream benar-benar selesai.

---

## 🚀 Instalasi Cepat

### 1. Konfigurasi Environment
```bash
cp .env.example .env
# Edit .env dan masukkan API_KEY (untuk auth proxy) & akses token Kimi
```

### 2. Jalankan dengan Docker Compose
```bash
docker compose up -d --build
```
Sistem akan otomatis menjalankan:
*   **Kimi Proxy**: Otak utama (Port 18766).
*   **Redis**: Penyimpanan identitas, memori, dan lock.
*   **WARP Shield**: Tameng IP Cloudflare untuk menghindari blokir regional.

---

## 🛠️ Commands Reference

Gunakan perintah berikut (via `npm` atau `bun`) untuk mengoperasikan proxy:

| Perintah | Deskripsi | Lokasi |
| :--- | :--- | :--- |
| `npm run serve` | Menjalankan server proxy utama (Port 18766). | Server |
| `npm run login` | Menangkap token/session dari Chrome (Port 9222). | PC Lokal |
| `npm run push` | Mengirim `config.json` lokal ke server via HTTP. | PC Lokal |
| `npm run chat` | CLI interface untuk chatting langsung dengan Kimi. | Mana saja |

### 🔑 Workflow Sync Token (Local to VPS)
Jika token di server expired, Anda tidak perlu login manual di VPS. Cukup lakukan ini:
1. Jalankan Chrome dengan remote debugging di PC Lokal: `google-chrome --remote-debugging-port=9222`
2. Login di `kimi.ai` dan kirim satu pesan.
3. Jalankan `npm run login` di PC Lokal untuk mengambil token baru.
4. Kirim ke server dengan: `VPS_URL=http://vps-anda:18766 API_KEY=rahasia npm run push`

---

## 📡 API Reference

Proxy ini mengemulasi endpoint OpenAI `/v1/chat/completions`.

### Header Wajib
*   `Authorization`: `Bearer <API_KEY_DARI_ENV>`

### Contoh Request (CURL)
```bash
curl http://localhost:18766/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer my-secret-key" \
  -d '{
    "model": "kimi-k2.6-instant",
    "messages": [{"role": "user", "content": "Halo Kimi!"}],
    "stream": true,
    "user": "unique-user-id-123"
  }'
```
> **Catatan**: Parameter `"user"` sangat disarankan untuk dikirim agar fitur *Importance Memory* dan *Locking* bekerja maksimal per individu pengguna.

### 2. Status Check
**Endpoint**: `/status` (GET)
Mengecek apakah proxy online dan apakah token tersedia.

### 3. Remote Config Update
**Endpoint**: `/v1/update-config` (POST)
Digunakan secara internal oleh `npm run push` untuk memperbarui token dari jarak jauh.

- **Authentication**: `x-signature` (SHA256 dari kredensial Anda)
- **Body**: JSON berisi konten `config.json` yang baru.

---

## 🛠️ Manajemen Sesi (Sync Token)

Jika token Kimi di server kadaluarsa:
1.  Buka Chrome dengan debugging: `google-chrome --remote-debugging-port=9222`
2.  Login di `kimi.ai` dan kirim satu pesan.
3.  Jalankan `npm run login` di lokal untuk mengekstrak token baru.
4.  Kirim ke server: `VPS_URL=http://your-server:18766 API_KEY=secret npm run push`

---

## 📂 Struktur Folder
- `src/providers/kimi/`: Inti dari pemrosesan protokol V1 (Bootstrap) dan V2 (Inference).
- `src/utils/redis.ts`: Manajemen state, lock idempoten, dan persistensi identitas.
- `src/utils/context.ts`: Logika ekstraksi fakta dan pembangunan konteks memori.
- `src/engines/`: Manajemen transport (Direct / Cloudflare WARP).

---
_Built for Maximum Stealth & Resilience. Powered by Fortress Architecture._
