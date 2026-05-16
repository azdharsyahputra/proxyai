# 🦊 Kimi Proxy (OpenAI-Compatible AI Gateway)

Kimi Proxy adalah jembatan (adapter) yang ringan dan sangat efisien untuk menghubungkan **Kimi AI** (Moonshot) dengan aplikasi pihak ketiga yang menggunakan standar format API OpenAI.

Proyek ini memungkinkan Anda menggunakan Kimi AI seolah-olah itu adalah ChatGPT, mendukung secara penuh **real-time streaming**, penghitungan token lokal, IP Shielding, dan persistensi memori percakapan Kimi.

---

## ✨ Fitur Utama

- **100% OpenAI Compatible**: Bisa langsung dipasang pada Router AI, LobeChat, NextChat, LibreChat, atau program agen AI mana pun yang mendukung OpenAI API.
- **Flawless SSE Streaming**: Mengurai _framed binary protocol_ Kimi secara presisi tanpa lag, memastikan tidak ada token (bahkan karakter pertama) yang terpotong.
- **Smart IP Shielding**: Terintegrasi otomatis dengan Cloudflare WARP (SOCKS5 proxy) via Docker Compose untuk menghindari _rate-limit_ atau IP ban.
- **Offline Tokenizer**: Menggunakan `@dqbd/tiktoken` untuk kalkulasi _prompt_ dan _completion token_ lokal super cepat.
- **Persistent Context**: Otomatis menyimpan `parent_id` ke dalam `config.json` agar memori obrolan agen AI dengan Kimi tetap bersambung mulus.

---

## 🏗️ Arsitektur & Alur Kerja (Flow Diagram)

```mermaid
sequenceDiagram
    participant User as Client App (OpenAI Format)
    participant Proxy as Kimi Proxy (Port 18766)
    participant WARP as Cloudflare WARP Shield
    participant Kimi as Kimi AI Server

    User->>Proxy: POST /v1/chat/completions (OpenAI JSON)
    activate Proxy
    Note right of Proxy: Cek & Validasi Bearer Token (API_KEY)
    Note right of Proxy: Ambil 'parent_id' dari config.json
    Proxy->>WARP: Forward request (via SOCKS5)
    WARP->>Kimi: Connect-Web gRPC Request
    
    Note right of Kimi: Kimi membalas dengan Framed Binary Stream
    Kimi-->>WARP: Stream Chunks (flag, len, payload)
    WARP-->>Proxy: Forward Chunks
    
    loop Parsing Real-time
        Note right of Proxy: Ekstrak "op: set/add/append"<br>dari raw binary frames
        Proxy-->>User: Emisi SSE (data: {"choices": [{"delta": ...}]})
    end
    
    Note right of Proxy: Hitung total tokens lokal (cl100k_base)
    Note right of Proxy: Update 'parent_id' di config.json
    Proxy-->>User: data: [DONE]
    deactivate Proxy
```

---

## 🚀 Cara Instalasi & Penggunaan

### 1. Persiapan Environment
Posisikan terminal Anda di direktori project, lalu buat konfigurasi environment dari template yang sudah disediakan:
```bash
cp .env.example .env
```

Buka file `.env` dan atur `API_KEY` sesuka hati. Ini adalah kunci "bohongan" yang nantinya Anda masukkan ke klien aplikasi AI agar bisa mengakses proxy ini.

### 2. Menjalankan Server
Proxy ini dirancang berjalan di dalam container Docker beserta sistem tameng jaringannya.

Jalankan perintah berikut:
```bash
docker compose up -d --build
```

Server kini berjalan pada alamat lokal: `http://localhost:18766`

### 3. Konfigurasi Klien OpenAI
Di aplikasi klien Anda (seperti Cursor, LobeChat, dsb.), konfigurasikan:
- **Base URL / Endpoint**: `http://localhost:18766/v1`
- **API Key**: `Kunci-rahasia-yang-anda-taruh-di-file-.env`
- **Model**: `kimi-k2.6-instant` (atau model apapun, proxy ini hanya peduli data stream).

---

## 📡 API Reference

Kimi Proxy mengemulasi Endpoint `/v1/chat/completions` secara identik.

### Request Body
Kirimkan HTTP `POST` _request_ dengan format standar JSON:

```json
{
  "model": "kimi-k2.6-instant",
  "messages": [
    {
      "role": "system",
      "content": "You are a helpful assistant."
    },
    {
      "role": "user",
      "content": "Halo, siapa presiden indonesia pertama?"
    }
  ],
  "stream": true
}
```

### Response (Streaming `stream: true`)
Sistem akan membalas dengan header `text/event-stream` yang bersih dan utuh:

```text
data: {"id":"chatcmpl-xxxxx","object":"chat.completion.chunk","created":1778888416,"model":"kimi-k2.6-instant","choices":[{"delta":{"role":"assistant"},"index":0,"finish_reason":null}]}

data: {"id":"chatcmpl-xxxxx","object":"chat.completion.chunk","created":1778888416,"model":"kimi-k2.6-instant","choices":[{"delta":{"content":"Pres"},"index":0,"finish_reason":null}]}

data: {"id":"chatcmpl-xxxxx","object":"chat.completion.chunk","created":1778888416,"model":"kimi-k2.6-instant","choices":[{"delta":{"content":"iden"},"index":0,"finish_reason":null}]}

...

data: {"id":"chatcmpl-xxxxx","object":"chat.completion.chunk","created":1778888416,"model":"kimi-k2.6-instant","choices":[{"delta":{},"index":0,"finish_reason":"stop"}]}

data: [DONE]
```

---

## 🛠️ Commands Reference

Gunakan perintah berikut (via `npm` atau `bun`) untuk mengoperasikan proxy:

| Perintah | Deskripsi | Lokasi |
| :--- | :--- | :--- |
| `npm run serve` | Menjalankan server proxy utama (Port 18766). | VPS / Server |
| `npm run login` | Menangkap token/session dari Chrome (Port 9222). | PC Lokal |
| `npm run push` | Mengirim `config.json` lokal ke VPS via HTTP. | PC Lokal |
| `npm run chat` | CLI interface untuk chatting langsung dengan Kimi. | Mana saja |

### 🔑 Workflow Sync Token (Local to VPS)
Jika token di VPS expired, Anda tidak perlu login manual di VPS. Cukup lakukan ini:
1. Jalankan Chrome dengan remote debugging di PC Lokal: `google-chrome --remote-debugging-port=9222`
2. Login di `kimi.ai` dan kirim satu pesan.
3. Jalankan `npm run login` di PC Lokal untuk mengambil token baru.
4. Kirim ke VPS dengan: `VPS_URL=http://vps-anda:18766 API_KEY=rahasia npm run push`

---

## 📡 API Reference

### 1. Chat Completion
**Endpoint**: `/v1/chat/completions` (POST)
Identik dengan standar OpenAI. Lihat contoh di atas.

### 2. Status Check
**Endpoint**: `/status` (GET)
Mengecek apakah proxy online dan apakah token tersedia.

**Response**:
```json
{
  "status": "online",
  "engine": "rakitan",
  "has_token": true
}
```

### 3. Remote Config Update
**Endpoint**: `/v1/update-config` (POST)
Digunakan secara internal oleh `npm run push`.

- **Authentication**: `Bearer <API_KEY>`
- **Body**: JSON `config.json`

---

## 🛠️ Folder Structure
- `src/providers/kimi/index.ts`: Modul utama pengolahan protokol _Framed Binary_ Kimi.
- `src/engines/`: Manajemen _transport_ koneksi, baik _direct_ maupun via Cloudflare WARP proxy.
- `src/utils/tokenizer.ts`: _Offline tokenizer_ untuk menghitung penggunaan.
- `config.json`: File _state_ memori yang otomatis diperbarui (Abaikan file ini dari source control).
- `docker-compose.yml`: Orkestrasi deployment.

---
_Build with ❤️ over hundreds of binary frame extractions._
