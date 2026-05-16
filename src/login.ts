import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(__dirname, 'config.json');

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
  console.log("\n🚀 Menghubungkan ke Chrome (Port 9222) untuk tangkap struktur...");
  
  try {
    const browser = await chromium.connectOverCDP('http://localhost:9222');
    const context = browser.contexts()[0];
    const page = context.pages()[0];

    console.log("🔗 Terhubung ke: " + await page.title());
    console.log("👉 Silakan kirim SATU PESAN di Kimi sekarang...");

    // Tunggu request chat lewat
    const request = await page.waitForRequest(req => req.url().includes('ChatService/Chat'));
    
    const url = request.url();
    const auth = request.headers()['authorization'];
    const body = request.postData() || '';
    
    const tokens = await page.evaluate(() => ({
        access: localStorage.getItem('access_token'),
        refresh: localStorage.getItem('refresh_token')
    }));

    if (tokens.access && tokens.refresh) {
        await saveConfig(tokens.access, tokens.refresh, url, body);
        console.log("\n🎯 STRUKTUR BERHASIL DITANGKAP!");
        console.log("Data sudah tersimpan di config.json.");
    }

    await browser.close();
  } catch (err) {
    console.error("❌ Gagal: Pastikan Chrome port 9222 aktif dan Anda kirim pesan.");
  }
}

startAutomation();
