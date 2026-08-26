import { getConfig, saveConfig } from '../../utils/config.ts';
import { fetchAndSolvePow } from './pow.ts';

function openAiError(res: any, status: number, message: string, type = "invalid_request_error") {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { message, type } }));
}

function generateTraceId(length = 8) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars[Math.floor(Math.random() * chars.length)];
    }
    return result;
}

// 🛡️ Helper untuk sinkronisasi cookies dinamis (AWS WAF & Cloudflare preservation)
function mergeCookies(currentCookieStr: string, setCookieHeader: string | string[] | null | undefined): string {
    if (!setCookieHeader) return currentCookieStr;
    const cookieMap = new Map<string, string>();
    
    currentCookieStr.split(';').forEach(c => {
        const trimmed = c.trim();
        const idx = trimmed.indexOf('=');
        if (idx > 0) cookieMap.set(trimmed.slice(0, idx), trimmed.slice(idx + 1));
    });

    const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
    list.forEach(header => {
        const firstPart = header.split(';')[0].trim();
        const idx = firstPart.indexOf('=');
        if (idx > 0) cookieMap.set(firstPart.slice(0, idx), firstPart.slice(idx + 1));
    });

    return Array.from(cookieMap.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

export async function createDeepSeekChatSession(token: string, cookie: string): Promise<string | null> {
    try {
        const resp = await fetch("https://chat.deepseek.com/api/v0/chat_session/create", {
            method: "POST",
            headers: {
                "accept": "*/*",
                "accept-encoding": "gzip, deflate, br, zstd",
                "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
                "authorization": token.startsWith("Bearer ") ? token : `Bearer ${token}`,
                "content-type": "application/json",
                "cookie": cookie,
                "origin": "https://chat.deepseek.com",
                "priority": "u=1, i",
                "referer": "https://chat.deepseek.com/",
                "sec-ch-ua": '"Not=A?Brand";v="99", "Google Chrome";v="151", "Chromium";v="151"',
                "sec-ch-ua-mobile": "?1",
                "sec-ch-ua-platform": '"Android"',
                "sec-fetch-dest": "empty",
                "sec-fetch-mode": "cors",
                "sec-fetch-site": "same-origin",
                "user-agent": "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36",
                "x-app-version": "20241129.0",
                "x-client-locale": "id_ID",
                "x-client-platform": "web",
                "x-client-version": "1.0.0-custom"
            },
            body: JSON.stringify({ character_id: null })
        });
        if (!resp.ok) return null;
        const json = await resp.json() as any;
        return json.data?.biz_data?.id || null;
    } catch (e: any) {
        console.error("🔴 [DEEPSEEK] Create Session Error:", e.message);
        return null;
    }
}

export async function handleDeepSeekChatCompletion(req: any, res: any, userReq: any) {
    const config = await getConfig();
    const token = config?.deepseek_token || config?.access_token;
    const cookie = config?.deepseek_cookie || "";

    if (!token) {
        return openAiError(res, 401, "DeepSeek token is missing in config.json.");
    }

    const modelName = userReq.model || "deepseek-chat";
    const isReasoner = modelName.includes("reasoner") || modelName.includes("r1") || modelName.includes("thinking");
    const isStream = userReq.stream !== false;
    const responseId = `chatcmpl-${generateTraceId(12)}`;
    const createdTimestamp = Math.floor(Date.now() / 1000);

    // Build prompt from messages
    let prompt = "";
    if (Array.isArray(userReq.messages)) {
        if (userReq.messages.length === 1) {
            prompt = userReq.messages[0].content;
        } else {
            prompt = userReq.messages.map((m: any) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n");
        }
    } else if (typeof userReq.prompt === "string") {
        prompt = userReq.prompt;
    }

    console.log(`🤖 [DEEPSEEK] ${modelName} | Reasoning: ${isReasoner} | Prompt: "${prompt.slice(0, 50)}..."`);

    // 1. Create or use session
    let sessionId = config?.deepseek_session_id;
    if (!sessionId) {
        sessionId = await createDeepSeekChatSession(token, cookie);
    }
    if (!sessionId) {
        sessionId = "f1a17e85-345a-4e72-a900-9ac55125dfcf"; // fallback default
    }

    // 2. Solve PoW Challenge
    console.log("⏳ [DEEPSEEK] Solving Proof-of-Work Challenge...");
    const powHeader = await fetchAndSolvePow(token, cookie);
    if (!powHeader) {
        return openAiError(res, 500, "Failed to solve DeepSeek Proof-of-Work challenge.");
    }

    // 3. Send Completion Request with 100% REAL BROWSER FINGERPRINT
    const headers: Record<string, string> = {
        "accept": "*/*",
        "accept-encoding": "gzip, deflate, br, zstd",
        "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        "authorization": token.startsWith("Bearer ") ? token : `Bearer ${token}`,
        "content-type": "application/json",
        "cookie": cookie,
        "origin": "https://chat.deepseek.com",
        "priority": "u=1, i",
        "referer": `https://chat.deepseek.com/a/chat/s/${sessionId}`,
        "sec-ch-ua": '"Not=A?Brand";v="99", "Google Chrome";v="151", "Chromium";v="151"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-origin",
        "user-agent": "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36",
        "x-app-version": "20241129.0",
        "x-client-locale": "id_ID",
        "x-client-platform": "web",
        "x-client-version": "1.0.0-custom",
        "x-ds-pow-response": powHeader
    };

    const payload = {
        chat_session_id: sessionId,
        parent_message_id: null,
        prompt: prompt,
        ref_file_ids: [],
        thinking_enabled: isReasoner,
        search_enabled: false
    };

    try {
        const compResp = await fetch("https://chat.deepseek.com/api/v0/chat/completion", {
            method: "POST",
            headers,
            body: JSON.stringify(payload)
        });

        // 🛡️ Auto-preservation: perbarui cookie jika AWS WAF memberi token baru
        const setCookie = compResp.headers.get('set-cookie');
        if (setCookie) {
            const updatedCookie = mergeCookies(cookie, setCookie);
            if (updatedCookie !== cookie) {
                config.deepseek_cookie = updatedCookie;
                saveConfig(config).catch(() => {});
            }
        }

        if (!compResp.ok) {
            const errText = await compResp.text();
            console.error("🔴 [DEEPSEEK] Completion failed:", compResp.status, errText);
            return openAiError(res, compResp.status, `DeepSeek upstream error: ${errText}`);
        }

        if (isStream) {
            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no'
            });

            // Initial chunk (role)
            const roleChunk = {
                id: responseId,
                object: 'chat.completion.chunk',
                created: createdTimestamp,
                model: modelName,
                choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }]
            };
            res.write(`data: ${JSON.stringify(roleChunk)}\n\n`);

            const reader = compResp.body!.getReader();
            const decoder = new TextDecoder();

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

                        // Initial response message object
                        if (obj.v?.response?.content) {
                            const chunkData = {
                                id: responseId,
                                object: 'chat.completion.chunk',
                                created: createdTimestamp,
                                model: modelName,
                                choices: [{
                                    index: 0,
                                    delta: { content: obj.v.response.content },
                                    finish_reason: null
                                }]
                            };
                            res.write(`data: ${JSON.stringify(chunkData)}\n\n`);
                            continue;
                        }

                        if (obj.v === "FINISHED" || obj.p === "response/status") continue;

                        if (obj.p === "response/thinking_content" && obj.v) {
                            const chunkData = {
                                id: responseId,
                                object: 'chat.completion.chunk',
                                created: createdTimestamp,
                                model: modelName,
                                choices: [{
                                    index: 0,
                                    delta: { reasoning_content: obj.v },
                                    finish_reason: null
                                }]
                            };
                            res.write(`data: ${JSON.stringify(chunkData)}\n\n`);
                        } else if (obj.p === "response/content" && obj.v) {
                            const chunkData = {
                                id: responseId,
                                object: 'chat.completion.chunk',
                                created: createdTimestamp,
                                model: modelName,
                                choices: [{
                                    index: 0,
                                    delta: { content: obj.v },
                                    finish_reason: null
                                }]
                            };
                            res.write(`data: ${JSON.stringify(chunkData)}\n\n`);
                        } else if (typeof obj.v === "string" && obj.v !== "FINISHED") {
                            const chunkData = {
                                id: responseId,
                                object: 'chat.completion.chunk',
                                created: createdTimestamp,
                                model: modelName,
                                choices: [{
                                    index: 0,
                                    delta: { content: obj.v },
                                    finish_reason: null
                                }]
                            };
                            res.write(`data: ${JSON.stringify(chunkData)}\n\n`);
                        }
                    } catch (e) {}
                }
            }

            const doneChunk = {
                id: responseId,
                object: 'chat.completion.chunk',
                created: createdTimestamp,
                model: modelName,
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
            };
            res.write(`data: ${JSON.stringify(doneChunk)}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
        } else {
            // Non-stream response
            let finalContent = "";
            let finalReasoning = "";

            const reader = compResp.body!.getReader();
            const decoder = new TextDecoder();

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
                        if (obj.v?.response?.content) {
                            finalContent += obj.v.response.content;
                            continue;
                        }
                        if (obj.v === "FINISHED" || obj.p === "response/status") continue;
                        if (obj.p === "response/thinking_content" && obj.v) {
                            finalReasoning += obj.v;
                        } else if (obj.p === "response/content" && obj.v) {
                            finalContent += obj.v;
                        } else if (typeof obj.v === "string") {
                            finalContent += obj.v;
                        }
                    } catch (e) {}
                }
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                id: responseId,
                object: 'chat.completion',
                created: createdTimestamp,
                model: modelName,
                choices: [{
                    index: 0,
                    message: {
                        role: 'assistant',
                        content: finalContent,
                        ...(finalReasoning ? { reasoning_content: finalReasoning } : {})
                    },
                    finish_reason: 'stop'
                }],
                usage: {
                    prompt_tokens: 0,
                    completion_tokens: 0,
                    total_tokens: 0
                }
            }));
        }
    } catch (e: any) {
        console.error("🔴 [DEEPSEEK] Request exception:", e.message);
        openAiError(res, 500, `Internal proxy exception: ${e.message}`);
    }
}
