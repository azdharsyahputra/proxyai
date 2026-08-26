import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(process.cwd(), 'config.json');

async function saveConfig(access: string, refresh: string, url: string, body: string) {
  // Parse chat_id dan parent_id dari body yang ditangkap
  let chat_id = '';
  let parent_id = '';
  try {
    // Body punya 5 byte prefix gRPC, skip dulu
    const jsonStr = body.replace(/^[\x00-\x04]+/, '').replace(/^\x00[\s\S]{4}/, '');
    const match = jsonStr.match(/\{.*\}/s);
    if (match) {
      const parsed = JSON.parse(match[0]);
      chat_id = parsed.chat_id || '';
      parent_id = parsed.message?.parent_id || '';
    }
  } catch (e) {}

  const config = { 
    access_token: access, 
    refresh_token: refresh, 
    api_url: url,
    chat_id,
    parent_id
  };
  await fs.writeFile(CONFIG_PATH, JSON.stringify(config, null, 2));
}

async function startAutomation() {
  console.log("\n🚀 Menghubungkan ke Google Chrome Asli (Port 9222)...");
  let browser;
  let page;

  try {
    browser = await chromium.connectOverCDP('http://localhost:9222');
    const contexts = browser.contexts();
    if (contexts.length === 0) {
      throw new Error("Tidak ada context browser yang aktif di port 9222.");
    }
    const pages = contexts[0].pages();
    // Cari tab yang sedang membuka kimi.ai atau buat tab baru
    page = pages.find(p => p.url().includes('kimi.ai')) || pages[0] || await contexts[0].newPage();
    console.log("🔗 Terhubung ke Chrome asli: " + (await page.title()));
    if (!page.url().includes('kimi.ai')) {
      console.log("🌐 Mengarahkan tab ke https://kimi.ai...");
      await page.goto('https://kimi.ai/');
    }
  } catch (e: any) {
    console.error("\n❌ Gagal terhubung ke Chrome Asli via Port 9222!");
    console.log("👉 Jalankan Google Chrome asli Anda terlebih dahulu dengan perintah ini di terminal:");
    console.log('\n/Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --remote-debugging-port=9222 --user-data-dir="/tmp/chrome_dev"\n');
    console.log("Setelah Chrome terbuka dan Anda login di https://kimi.ai, jalankan ulang: npm run login\n");
    return;
  }

  try {
    console.log("👉 Silakan login (jika belum) dan kirim SATU PESAN di Kimi sekarang...");

    // Tunggu request chat lewat
    const request = await page.waitForRequest(req => req.url().includes('ChatService/Chat'), { timeout: 120000 });
    
    const url = request.url();
    const body = request.postData() || '';
    
    const tokens = await page.evaluate(() => ({
        access: localStorage.getItem('access_token'),
        refresh: localStorage.getItem('refresh_token')
    }));

    if (tokens.access && tokens.refresh) {
        await saveConfig(tokens.access, tokens.refresh, url, body);
        console.log("\n🎯 STRUKTUR BERHASIL DITANGKAP!");
        console.log(`Data sudah tersimpan di ${CONFIG_PATH}`);
    } else {
        console.warn("⚠️ Token belum ditemukan di localStorage, pastikan sudah login!");
    }

    await browser.close();
  } catch (err: any) {
    console.error("❌ Gagal menangkap pesan Kimi:", err.message);
  }
}

startAutomation();
