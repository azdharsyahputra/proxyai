import crypto from 'node:crypto';
import { getConfig, saveConfig } from '../../utils/config.ts';
import { generateGrokStatsig } from './statsig.ts';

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

// 🛡️ Helper untuk memperbarui cookies dari response Set-Cookie secara dinamis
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

export async function handleGrokChatCompletion(req: any, res: any, userReq: any) {
    const config = await getConfig();
    const cookie = config?.grok_cookie || "";

    if (!cookie) {
        return openAiError(res, 401, "Grok cookie is missing in config.json.");
    }

    const modelName = userReq.model || "grok-fast";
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

    console.log(`🤖 [GROK] ${modelName} | Prompt: "${prompt.slice(0, 50)}..."`);

    const path = "/rest/app-chat/conversations/new";
    const statsigId = await generateGrokStatsig(path, "POST");

    // 🛡️ BROWSER EMULATION HEADERS (100% REAL BROWSER FINGERPRINT)
    const traceId = crypto.randomBytes(16).toString('hex');
    const spanId = crypto.randomBytes(8).toString('hex');

    const headers: Record<string, string> = {
        "accept": "*/*",
        "accept-encoding": "gzip, deflate, br, zstd",
        "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        "baggage": `sentry-environment=production,sentry-release=grok-web%40899eedb26edea634fccf26696035a5231cc23bc0,sentry-public_key=b311e0f2690c81f25e2c4cf6d4f7ce1c,sentry-trace_id=${traceId},sentry-org_id=4508179396558848,sentry-sampled=false,sentry-sample_rand=${Math.random().toFixed(16)},sentry-sample_rate=0`,
        "content-type": "application/json",
        "cookie": cookie,
        "origin": "https://grok.com",
        "priority": "u=1, i",
        "referer": "https://grok.com/",
        "sec-ch-ua": '"Not=A?Brand";v="99", "Google Chrome";v="151", "Chromium";v="151"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-origin",
        "sentry-trace": `${traceId}-${spanId}-0`,
        "traceparent": `00-${traceId}-${spanId}-00`,
        "user-agent": "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36",
        "x-statsig-id": statsigId,
        "x-xai-request-id": crypto.randomUUID()
    };

    const payload = {
        message: prompt,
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
    };

    try {
        const grokResp = await fetch(`https://grok.com${path}`, {
            method: "POST",
            headers,
            body: JSON.stringify(payload)
        });

        // 🛡️ Auto-preservation: perbarui cookie jika Cloudflare memberi clearance / bm baru
        const setCookie = grokResp.headers.get('set-cookie');
        if (setCookie) {
            const updatedCookie = mergeCookies(cookie, setCookie);
            if (updatedCookie !== cookie) {
                config.grok_cookie = updatedCookie;
                saveConfig(config).catch(() => {});
            }
        }

        if (!grokResp.ok) {
            const errText = await grokResp.text();
            console.error("🔴 [GROK] Completion failed:", grokResp.status, errText);
            return openAiError(res, grokResp.status, `Grok upstream error: ${errText}`);
        }

        if (isStream) {
            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no'
            });

            // Initial chunk
            const roleChunk = {
                id: responseId,
                object: 'chat.completion.chunk',
                created: createdTimestamp,
                model: modelName,
                choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }]
            };
            res.write(`data: ${JSON.stringify(roleChunk)}\n\n`);

            const reader = grokResp.body!.getReader();
            const decoder = new TextDecoder();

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
                            const chunkData = {
                                id: responseId,
                                object: 'chat.completion.chunk',
                                created: createdTimestamp,
                                model: modelName,
                                choices: [{
                                    index: 0,
                                    delta: isThinking ? { reasoning_content: token } : { content: token },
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

            const reader = grokResp.body!.getReader();
            const decoder = new TextDecoder();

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
                            if (isThinking) finalReasoning += token;
                            else finalContent += token;
                        } else if (obj.result?.response?.modelResponse?.message && !finalContent) {
                            finalContent = obj.result.response.modelResponse.message;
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
        console.error("🔴 [GROK] Request exception:", e.message);
        openAiError(res, 500, `Internal proxy exception: ${e.message}`);
    }
}
