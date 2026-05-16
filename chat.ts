import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(__dirname, 'config.json');

async function getConfig() {
    try {
        return JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
    } catch { return null; }
}

async function saveConfig(config: any) {
    await fs.writeFile(CONFIG_PATH, JSON.stringify(config, null, 2));
}

async function refreshToken(config: any): Promise<boolean> {
    process.stdout.write("\n🔄 Memperbarui sesi...");
    return new Promise((resolve) => {
        const req = https.request('https://www.kimi.com/api/user/refresh_token', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${config.refresh_token}`,
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
        }, (res) => {
            let body = '';
            res.on('data', d => body += d);
            res.on('end', async () => {
                try {
                    const data = JSON.parse(body);
                    if (data.access_token) {
                        config.access_token = data.access_token;
                        await saveConfig(config);
                        process.stdout.write(" ✅\n");
                        resolve(true);
                        return;
                    }
                } catch (e) {}
                resolve(false);
            });
        });
        req.on('error', () => resolve(false));
        req.end();
    });
}

function envelope(jsonStr: string) {
    const body = Buffer.from(jsonStr);
    const header = Buffer.alloc(5);
    header.writeUInt8(0, 0);
    header.writeUInt32BE(body.length, 1);
    return Buffer.concat([header, body]);
}

async function chat(config: any, chatId: string, parentId: string, message: string, retryCount = 0): Promise<void> {
    const kimiRequest = {
        chat_id: chatId,
        scenario: "SCENARIO_K2D5",
        tools: [{ type: "TOOL_TYPE_SEARCH", search: {} }],
        message: {
            parent_id: parentId,
            role: "user",
            blocks: [{ message_id: "", text: { content: message } }],
            scenario: "SCENARIO_K2D5"
        },
        options: { thinking: false }
    };

    const jsonStr = JSON.stringify(kimiRequest);
    const payload = envelope(jsonStr);

    return new Promise((resolve) => {
        const req = https.request(config.api_url, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${config.access_token}`,
                'Content-Type': 'application/connect+json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'x-msh-platform': 'web',
                'Connect-Protocol-Version': '1',
                'Origin': 'https://www.kimi.com',
                'Referer': 'https://www.kimi.com/'
            }
        }, (res) => {
            // Safety Net: Auto refresh on 401
            if (res.statusCode === 401 && retryCount < 1) {
                refreshToken(config).then(ok => {
                    if (ok) chat(config, chatId, parentId, message, 1).then(() => resolve());
                    else { console.error("\n❌ Gagal refresh."); resolve(); }
                });
                return;
            }

            if (res.statusCode !== 200) {
                console.error(`\n❌ Error ${res.statusCode}`);
                let body = '';
                res.on('data', d => body += d);
                res.on('end', () => { console.log("Detail:", body.substring(0, 200)); resolve(); });
                return;
            }

            process.stdout.write('Kimi > ');
            let buffer = Buffer.alloc(0);

            res.on('data', (chunk) => {
                buffer = Buffer.concat([buffer, chunk]);
                while (buffer.length >= 5) {
                    const len = buffer.readUInt32BE(1);
                    if (buffer.length < 5 + len) break;
                    const frame = buffer.slice(5, 5 + len);
                    buffer = buffer.slice(5 + len);
                    try {
                        const event = JSON.parse(frame.toString());
                        if (event.op === 'append' && event.block?.text?.content) {
                            process.stdout.write(event.block.text.content);
                        }
                    } catch (e) {}
                }
            });

            res.on('end', () => {
                process.stdout.write('\n');
                resolve();
            });
        });

        req.on('error', (e) => {
            console.error("\n❌ Gagal:", e.message);
            resolve();
        });
        req.write(payload);
        req.end();
    });
}

async function main() {
    console.log("\n--- KIMI TERMINAL (SESSION-BASED) ---");
    let config = await getConfig();
    if (!config || !config.access_token) {
        console.error("❌ Token tidak ditemukan. Jalankan 'npm run login' dulu.");
        process.exit(1);
    }

    if (!config.chat_id || !config.parent_id) {
        console.error("❌ chat_id/parent_id tidak ada. Jalankan 'npm run login' dan kirim satu pesan di browser.");
        process.exit(1);
    }

    console.log(`📋 Menyambung ke chat: ${config.chat_id}\n`);

    const chatId = config.chat_id;
    let parentId = config.parent_id;

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'Anda > ' });
    rl.prompt();

    rl.on('line', async (line) => {
        const text = line.trim();
        if (text.toLowerCase() === 'exit') process.exit(0);
        if (text !== '') {
            await chat(config, chatId, parentId, text);
            // Update parent_id agar pesan selanjutnya tersambung dalam thread yang sama
            parentId = crypto.randomUUID();
        }
        rl.prompt();
    });
}

main();
