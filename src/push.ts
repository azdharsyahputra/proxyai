import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import http from 'node:http';

/**
 * SKRIP PUSH CONFIG
 * Jalankan ini di PC Lokal untuk kirim token baru ke VPS.
 * Penggunaan: VPS_URL=http://your-vps-ip:18766 npm run push
 */

const VPS_URL = process.env.VPS_URL;
const NO_HP = "089639876963";
const SANDI = "azdhar18";

async function push() {
    if (!VPS_URL) {
        console.error("❌ VPS_URL belum diset! Contoh: VPS_URL=http://1.2.3.4:18766 npm run push");
        return;
    }

    try {
        const configData = await fs.readFile('./config.json', 'utf8');
        const signature = crypto.createHash('sha256').update(NO_HP + SANDI).digest('hex');

        console.log(`📤 Mengirim config ke ${VPS_URL}...`);

        const url = new URL('/v1/update-config', VPS_URL);
        const req = http.request(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Signature': signature
            }
        }, (res) => {
            if (res.statusCode === 200) {
                console.log("✅ BERHASIL! VPS Anda sekarang sudah pakai token terbaru.");
            } else {
                console.error(`❌ GAGAL! Status: ${res.statusCode}`);
            }
        });

        req.on('error', (e) => console.error("❌ Error Koneksi:", e.message));
        req.write(configData);
        req.end();

    } catch (e) {
        console.error("❌ File config.json tidak ditemukan di lokal!");
    }
}

push();
