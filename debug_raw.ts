import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function captureRawResponse() {
    console.log("\n🔬 Menghubungkan ke Chrome untuk capture raw response...\n");
    
    const browser = await chromium.connectOverCDP('http://localhost:9222');
    const context = browser.contexts()[0];
    const page = context.pages()[0];

    console.log("✅ Terhubung ke: " + await page.title());
    console.log("📡 Mengaktifkan CDP Network intercept...\n");

    // Aktifkan CDP Network domain untuk intercept response body
    const client = await page.context().newCDPSession(page);
    await client.send('Network.enable');
    
    let captured = false;

    client.on('Network.responseReceived', async (event) => {
        if (event.response.url.includes('ChatService/Chat') && !captured) {
            console.log("🎯 ChatService request terdeteksi!");
            console.log("Status:", event.response.status);
            console.log("Headers:", JSON.stringify(event.response.headers, null, 2));
        }
    });

    client.on('Network.dataReceived', async (event) => {
        // Ambil raw bytes dari setiap chunk yang diterima
        try {
            const result = await client.send('Network.getResponseBody', {
                requestId: event.requestId
            });
            
            if (!captured) {
                captured = true;
                console.log("\n=== RAW RESPONSE BODY ===");
                console.log("Base64:", result.base64Encoded);
                console.log("Body (first 500 chars):", result.body.substring(0, 500));
            }
        } catch(e) {}
    });

    console.log("⏳ Silakan kirim SATU PESAN di Kimi sekarang...");
    console.log("(Script ini akan menangkap raw responsenya)\n");

    // Tunggu 30 detik
    await new Promise(resolve => setTimeout(resolve, 30000));
    await browser.close();
}

captureRawResponse();
