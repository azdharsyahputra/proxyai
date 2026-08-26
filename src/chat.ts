import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';

const CONFIG_PATH = path.join(process.cwd(), 'config.json');

async function getConfig() {
    try {
        return JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
    } catch { return null; }
}

async function saveConfig(config: any) {
    await fs.writeFile(CONFIG_PATH, JSON.stringify(config, null, 2));
}

async function createNewChat(accessToken: string): Promise<string | null> {
    return new Promise((resolve) => {
        const req = https.request('https://www.kimi.ai/api/chat', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                'Origin': 'https://www.kimi.ai',
                'Referer': 'https://www.kimi.ai/'
            }
        }, (res) => {
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    resolve(parsed.id || null);
                } catch {
                    resolve(null);
                }
            });
        });
        req.on('error', () => resolve(null));
        req.write(JSON.stringify({ name: "CLI Chat", is_pro: false }));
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

let currentParentId = "";

async function chat(config: any, chatId: string, message: string): Promise<{ success: boolean; newChatId?: string }> {
    const kimiRequest = {
        chat_id: chatId,
        scenario: "SCENARIO_CHAT",
        tools: [],
        message: {
            parent_id: currentParentId,
            role: "user",
            blocks: [{ message_id: "", text: { content: message } }],
            scenario: "SCENARIO_CHAT"
        },
        options: { thinking: false }
    };

    const payload = envelope(JSON.stringify(kimiRequest));

    return new Promise((resolve) => {
        const req = https.request('https://www.kimi.ai/apiv2/kimi.gateway.chat.v1.ChatService/Chat', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${config.access_token}`,
                'Content-Type': 'application/connect+json',
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                'x-msh-platform': 'web',
                'Connect-Protocol-Version': '1',
                'Origin': 'https://www.kimi.ai',
                'Referer': `https://www.kimi.ai/chat/${chatId}`
            }
        }, (res) => {
            if (res.statusCode !== 200) {
                console.error(`\n❌ HTTP Error ${res.statusCode}`);
                let body = '';
                res.on('data', d => body += d);
                res.on('end', () => {
                    console.log("Detail:", body.substring(0, 200));
                    resolve({ success: false });
                });
                return;
            }

            process.stdout.write('Kimi > ');
            let buffer = Buffer.alloc(0);
            let hasError = false;

            res.on('data', (chunk) => {
                buffer = Buffer.concat([buffer, chunk]);
                while (buffer.length >= 5) {
                    const len = buffer.readUInt32BE(1);
                    if (buffer.length < 5 + len) break;
                    const frame = buffer.slice(5, 5 + len);
                    buffer = buffer.slice(5 + len);
                    try {
                        const event = JSON.parse(frame.toString());
                        
                        // Tangkap ID assistant message untuk multi-turn
                        if (event.message?.id && event.message?.role === 'assistant') {
                            currentParentId = event.message.id;
                        }

                        // Tangkap text stream
                        if (event.op === 'append' && event.block?.text?.content) {
                            process.stdout.write(event.block.text.content);
                        }

                        // Tangkap jika terjadi exception / overload
                        if (event.block?.exception?.error) {
                            hasError = true;
                            const errMsg = event.block.exception.error.localizedMessage?.message || event.block.exception.error.reason;
                            console.log(`\n⚠️ [KIMI STATUS]: ${errMsg}`);
                        }
                    } catch (e) {}
                }
            });

            res.on('end', () => {
                process.stdout.write('\n');
                resolve({ success: !hasError });
            });
        });

        req.on('error', (e) => {
            console.error("\n❌ Network Error:", e.message);
            resolve({ success: false });
        });

        req.write(payload);
        req.end();
    });
}

async function main() {
    console.log("\n=========================================");
    console.log("   🏰 KIMI AI CLI TERMINAL (FORTRESS)   ");
    console.log("=========================================");
    
    let config = await getConfig();
    if (!config || !config.access_token) {
        console.error("❌ Token tidak ditemukan di config.json.");
        process.exit(1);
    }

    // Pastikan chat session ada
    let chatId = config.chat_id;
    if (!chatId) {
        console.log("🔄 Membuat sesi chat baru di Kimi...");
        chatId = await createNewChat(config.access_token);
        if (!chatId) {
            console.error("❌ Gagal membuat sesi chat di Kimi. Token mungkin expired.");
            process.exit(1);
        }
        config.chat_id = chatId;
        await saveConfig(config);
    }

    console.log(`📋 Chat Session ID: ${chatId}`);
    console.log("💬 Ketik pesan Anda di bawah (atau ketik 'new' untuk chat baru, 'exit' untuk keluar):\n");

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'Anda > ' });
    rl.prompt();

    rl.on('line', async (line) => {
        const text = line.trim();
        if (text.toLowerCase() === 'exit') {
            console.log("👋 Sampai jumpa!");
            process.exit(0);
        }

        if (text.toLowerCase() === 'new') {
            console.log("\n🔄 Membuka sesi baru...");
            const newId = await createNewChat(config.access_token);
            if (newId) {
                chatId = newId;
                currentParentId = "";
                config.chat_id = newId;
                await saveConfig(config);
                console.log(`✅ Sesi baru: ${chatId}\n`);
            } else {
                console.log("❌ Gagal membuat sesi baru.\n");
            }
            rl.prompt();
            return;
        }

        if (text !== '') {
            const res = await chat(config, chatId, text);
            // Jika sesi sebelumnya error/busy, buat sesi baru otomatis
            if (!res.success) {
                console.log("🔄 Mencoba beralih ke sesi chat baru...");
                const freshId = await createNewChat(config.access_token);
                if (freshId) {
                    chatId = freshId;
                    currentParentId = "";
                    config.chat_id = freshId;
                    await saveConfig(config);
                    await chat(config, chatId, text);
                }
            }
        }
        rl.prompt();
    });
}

main();
