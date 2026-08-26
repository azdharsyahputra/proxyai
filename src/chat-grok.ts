import * as readline from 'node:readline';
import crypto from 'node:crypto';
import { getConfig } from './utils/config.ts';
import { generateGrokStatsig } from './providers/grok/statsig.ts';

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const askQuestion = (query: string): Promise<string> => {
    return new Promise((resolve) => rl.question(query, resolve));
};

async function startGrokTerminal() {
    console.log("==========================================");
    console.log("          ⚡ GROK TERMINAL CLI            ");
    console.log("==========================================");

    const config = await getConfig();
    const cookie = config?.grok_cookie || "";

    if (!cookie) {
        console.error("❌ Grok cookie tidak ditemukan di config.json!");
        process.exit(1);
    }

    console.log("🚀 Menggunakan engine: \x1b[36mGrok Fast (xAI)\x1b[0m\n");
    console.log("Ketik pesan Anda di bawah. Ketik 'exit' untuk keluar.\n");

    while (true) {
        const userInput = await askQuestion("\x1b[32mAnda > \x1b[0m");
        if (!userInput.trim()) continue;
        if (userInput.trim().toLowerCase() === 'exit') {
            console.log("👋 Sampai jumpa!");
            rl.close();
            break;
        }

        process.stdout.write("\x1b[33m⏳ Menghitung tanda tangan anti-bot Statsig...\x1b[0m\r");
        const path = "/rest/app-chat/conversations/new";
        const statsigId = await generateGrokStatsig(path, "POST");

        process.stdout.write("                                                \r");
        process.stdout.write("\x1b[35mGrok > \x1b[0m");

        try {
            const resp = await fetch(`https://grok.com${path}`, {
                method: "POST",
                headers: {
                    "accept": "*/*",
                    "content-type": "application/json",
                    "cookie": cookie,
                    "origin": "https://grok.com",
                    "referer": "https://grok.com/",
                    "user-agent": "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36",
                    "x-statsig-id": statsigId,
                    "x-xai-request-id": crypto.randomUUID()
                },
                body: JSON.stringify({
                    message: userInput,
                    modeId: "fast",
                    temporary: true,
                    fileAttachments: [],
                    imageAttachments: [],
                    disableMemory: true,
                    disableSearch: false,
                    enableImageGeneration: false,
                    enableImageStreaming: false,
                    enableSideBySide: false,
                    forceConcise: false,
                    forceSideBySide: false,
                    imageGenerationCount: 1,
                    isAsyncChat: false,
                    responseMetadata: {},
                    returnImageBytes: false,
                    returnRawGrokInXaiRequest: false,
                    searchAllConnectors: false,
                    sendFinalMetadata: true,
                    toolOverrides: {
                        gmailSearch: false,
                        googleCalendarSearch: false,
                        outlookSearch: false,
                        outlookCalendarSearch: false,
                        googleDriveSearch: false
                    },
                    collectionIds: [],
                    disabledConnectorIds: [],
                    deviceEnvInfo: {
                        darkModeEnabled: false,
                        devicePixelRatio: 1,
                        screenHeight: 1080,
                        screenWidth: 1920,
                        viewportHeight: 945,
                        viewportWidth: 1920
                    }
                })
            });

            if (!resp.ok) {
                const errText = await resp.text();
                console.log(`\n❌ Error ${resp.status}: ${errText}`);
                continue;
            }

            const reader = resp.body!.getReader();
            const decoder = new TextDecoder();
            let inThinking = false;

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value);
                for (const line of chunk.split("\n")) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;

                    try {
                        const obj = JSON.parse(trimmed);
                        const token = obj.result?.response?.token;
                        const isThinking = obj.result?.response?.isThinking;

                        if (token) {
                            if (isThinking) {
                                if (!inThinking) {
                                    process.stdout.write("\n\x1b[2m[💭 Thinking]: ");
                                    inThinking = true;
                                }
                                process.stdout.write(`\x1b[2m${token}\x1b[0m`);
                            } else {
                                if (inThinking) {
                                    process.stdout.write("\x1b[0m\n\x1b[35m[Jawaban]:\x1b[0m\n");
                                    inThinking = false;
                                }
                                process.stdout.write(token);
                            }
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

startGrokTerminal();
