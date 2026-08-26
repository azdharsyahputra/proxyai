import * as readline from 'node:readline';
import { getConfig } from './utils/config.ts';
import { fetchAndSolvePow } from './providers/deepseek/pow.ts';
import { createDeepSeekChatSession } from './providers/deepseek/index.ts';

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const askQuestion = (query: string): Promise<string> => {
    return new Promise((resolve) => rl.question(query, resolve));
};

async function startDeepSeekTerminal() {
    console.log("==========================================");
    console.log("       🌟 DEEPSEEK TERMINAL CLI           ");
    console.log("==========================================");

    const config = await getConfig();
    const token = config?.deepseek_token || config?.access_token;
    const cookie = config?.deepseek_cookie || "";

    if (!token) {
        console.error("❌ DeepSeek token tidak ditemukan di config.json!");
        process.exit(1);
    }

    // Ask user mode
    console.log("Pilih Mode Model DeepSeek:");
    console.log("1. DeepSeek-Chat (V3) - Chat cepat, direct answer");
    console.log("2. DeepSeek-Reasoner (R1) - Thinking / Deep Reasoning");
    const choice = await askQuestion("Pilihan [1/2] (default: 2): ");
    const isReasoner = choice.trim() !== "1";
    const modelName = isReasoner ? "DeepSeek-R1 (Reasoner)" : "DeepSeek-V3 (Chat)";
    console.log(`\n🚀 Menggunakan model: \x1b[36m${modelName}\x1b[0m\n`);

    // Create session
    console.log("⏳ Menghubungkan ke sesi DeepSeek...");
    let sessionId = config?.deepseek_session_id;
    if (!sessionId) {
        sessionId = await createDeepSeekChatSession(token, cookie);
    }
    if (!sessionId) {
        sessionId = "f1a17e85-345a-4e72-a900-9ac55125dfcf";
    }
    console.log(`📋 Session ID: ${sessionId}`);
    console.log("Ketik pesan Anda di bawah. Ketik 'exit' untuk keluar.\n");

    while (true) {
        const userInput = await askQuestion("\x1b[32mAnda > \x1b[0m");
        if (!userInput.trim()) continue;
        if (userInput.trim().toLowerCase() === 'exit') {
            console.log("👋 Sampai jumpa!");
            rl.close();
            break;
        }

        process.stdout.write("\x1b[33m⏳ Menyelesaikan PoW challenge...\x1b[0m\r");
        const powHeader = await fetchAndSolvePow(token, cookie);
        if (!powHeader) {
            console.log("\n❌ Gagal menyelesaikan PoW challenge.");
            continue;
        }

        process.stdout.write("                                          \r");
        process.stdout.write(`\x1b[34m${isReasoner ? 'DeepSeek R1' : 'DeepSeek'} > \x1b[0m`);

        try {
            const compResp = await fetch("https://chat.deepseek.com/api/v0/chat/completion", {
                method: "POST",
                headers: {
                    "authorization": token.startsWith("Bearer ") ? token : `Bearer ${token}`,
                    "content-type": "application/json",
                    "cookie": cookie,
                    "origin": "https://chat.deepseek.com",
                    "referer": `https://chat.deepseek.com/a/chat/s/${sessionId}`,
                    "user-agent": "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36",
                    "x-client-platform": "web",
                    "x-ds-pow-response": powHeader
                },
                body: JSON.stringify({
                    chat_session_id: sessionId,
                    parent_message_id: null,
                    prompt: userInput,
                    ref_file_ids: [],
                    thinking_enabled: isReasoner,
                    search_enabled: false
                })
            });

            if (!compResp.ok) {
                const errText = await compResp.text();
                console.log(`\n❌ Error ${compResp.status}: ${errText}`);
                continue;
            }

            const reader = compResp.body!.getReader();
            const decoder = new TextDecoder();
            let inThinking = false;

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value);
                for (const line of chunk.split("\n")) {
                    const trimmed = line.trim();
                    if (!trimmed.startsWith("data:")) continue;
                    const dataStr = trimmed.slice(5).trim();
                    if (!dataStr || dataStr === "[DONE]") continue;

                    try {
                        const obj = JSON.parse(dataStr);
                        if (obj.p === "response/thinking_content" && obj.v) {
                            if (!inThinking) {
                                process.stdout.write("\n\x1b[2m[💭 Thinking Process]:\n");
                                inThinking = true;
                            }
                            process.stdout.write(`\x1b[2m${obj.v}\x1b[0m`);
                        } else if (obj.p === "response/content" && obj.v) {
                            if (inThinking) {
                                process.stdout.write("\x1b[0m\n\n\x1b[34m[Jawaban]:\x1b[0m\n");
                                inThinking = false;
                            }
                            process.stdout.write(obj.v);
                        } else if (typeof obj.v === "string") {
                            process.stdout.write(obj.v);
                        }
                    } catch (e) {}
                }
            }
            console.log("\n");
        } catch (e: any) {
            console.log(`\n❌ Exception: ${e.message}`);
        }
    }
}

startDeepSeekTerminal();
