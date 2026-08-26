import crypto from 'node:crypto';
import https from 'node:https';
import zlib from 'node:zlib';
import * as rakitan from '../../engines/engine_rakitan.ts';
import * as cloudflare from '../../engines/engine_cloudflare.ts';
import { getConfig } from '../../utils/config.ts';
import * as redis from '../../utils/redis.ts';
import { buildContextPrompt, extractFacts } from '../../utils/context.ts';

const SELECTED_ENGINE = process.env.ENGINE === 'cloudflare' ? cloudflare : rakitan;

/**
 * 🚀 SESSION BOOTSTRAP (Mimicking V1 Initialization)
 * DO NOT CHANGE ENDPOINT OR CORE LOGIC
 */
async function createKimiChat(accessToken: string): Promise<string | null> {
    const profile = await redis.getBrowserProfile();
    const cookies = await redis.getCookies();
    
    return new Promise((resolve) => {
        const req = https.request('https://www.kimi.ai/api/chat', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                'User-Agent': profile.ua,
                'Cookie': cookies,
                'Accept': 'application/json, text/plain, */*',
                'Accept-Language': profile.language,
                'X-Language': profile.x_language,
                'Sec-Ch-Ua': profile.ch_ua,
                'Sec-Ch-Ua-Mobile': profile.ch_mobile,
                'Sec-Ch-Ua-Platform': profile.ch_platform,
                'X-Msh-Device-Id': profile.deviceId,
                'X-Msh-Platform': profile.platform,
                'X-Msh-Version': profile.version,
                'R-Timezone': 'Asia/Jakarta',
                'Priority': 'u=1, i',
                'Origin': 'https://www.kimi.ai',
                'Referer': 'https://www.kimi.ai/',
                'Sec-Fetch-Dest': 'empty',
                'Sec-Fetch-Mode': 'cors',
                'Sec-Fetch-Site': 'same-origin'
            }
        }, (res) => {
            redis.updateCookies(res.headers['set-cookie'] as string[]);
            let body = '';
            res.on('data', d => body += d);
            res.on('end', () => {
                try {
                    const data = JSON.parse(body);
                    resolve(data.id || null);
                } catch { resolve(null); }
            });
        });
        req.on('error', (e) => {
            console.error("🔴 [KIMI] Create Chat Error:", e.message);
            resolve(null);
        });
        req.write(JSON.stringify({ name: "New Chat", is_pro: false }));
        req.end();
    });
}

/**
 * 🧠 UTILS
 */
function envelope(jsonStr: string) {
    const body = Buffer.from(jsonStr);
    const header = Buffer.alloc(5);
    header.writeUInt8(0, 0);
    header.writeUInt32BE(body.length, 1);
    return Buffer.concat([header, body]);
}

function extractContent(event: any): string | null {
    if (!event) return null;
    if (event.op === 'add' || event.op === 'append' || event.op === 'replace' || event.op === 'set') {
        if (event.block?.text?.content !== undefined) return event.block.text.content;
        if (event.value?.text?.content !== undefined) return event.value.text.content;
        if (event.text?.content !== undefined) return event.text.content;
        if (typeof event.content === 'string') return event.content;
    }
    return null;
}

function openAiError(res: any, status: number, message: string, type = "invalid_request_error") {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { message, type } }));
}

/**
 * 🏰 THE FORTRESS ENGINE (Main Orchestrator)
 */
export async function handleKimiChatCompletion(req: any, res: any, userReq: any) {
    const userId = userReq.user || 'default_user';
    console.log(`🏰 [FORTRESS] Request for ${userId}`);

    let retryCount = 0;
    const maxRetries = 1;

    while (retryCount <= maxRetries) {
        const result = await performKimiInference(req, res, userReq, userId, retryCount);
        if (result === 'SUCCESS' || result === 'ERROR_SENT') return;
        retryCount++;
    }
}

/**
 * 🔮 CHAT INFERENCE (V2 PROTOCOL)
 */
async function performKimiInference(req: any, res: any, userReq: any, userId: string, attempt: number): Promise<'SUCCESS' | 'RETRY' | 'ERROR_SENT'> {
    const config = await getConfig();
    if (!config?.access_token) {
        openAiError(res, 401, "Proxy not logged in.");
        return 'ERROR_SENT';
    }

    if (await redis.isCircuitOpen('kimi')) {
        openAiError(res, 503, "Kimi service cooldown.");
        return 'ERROR_SENT';
    }

    const locked = await redis.acquireLock(userId, 15000);
    if (!locked) {
        openAiError(res, 429, "Too many parallel requests.");
        return 'ERROR_SENT';
    }

    try {
        let session = await redis.getSession(userId);
        const reqCount = await redis.incrementRequestCount(userId);
        
        const now = Date.now();
        const isExpired = session && (now - session.lastUsedAt > 600000);
        const needsRotation = !session || reqCount > 15 || isExpired;

        if (needsRotation) {
            let newId = await createKimiChat(config.access_token);
            if (!newId && config.chat_id) newId = config.chat_id;
            if (!newId) throw new Error("Bootstrap failed");
            session = { chatId: newId, lastUsedAt: now };
            await redis.setSession(userId, session);
            await redis.resetSessionCount(userId);
        }

        // Facts extraction (background)
        const currentMsg = userReq.messages?.[userReq.messages.length - 1]?.content || "";
        const facts = extractFacts(currentMsg);
        if (Object.keys(facts).length > 0) await redis.updateImportanceMemory(userId, facts);

        const memory = await redis.getImportanceMemory(userId);
        const finalPrompt = buildContextPrompt(userReq.messages, memory);
        const profile = await redis.getBrowserProfile();
        const cookies = await redis.getCookies();

        const isStream = userReq.stream !== false;
        const responseId = `chatcmpl-${redis.generateTraceId(8)}`;
        
        const kimiPayload = envelope(JSON.stringify({
            chat_id: session.chatId,
            scenario: userReq.model?.includes('pro') ? "SCENARIO_K2_PRO" : "SCENARIO_CHAT",
            tools: [],
            message: {
                parent_id: "", 
                role: "user",
                blocks: [{ message_id: "", text: { content: finalPrompt } }],
                scenario: userReq.model?.includes('pro') ? "SCENARIO_K2_PRO" : "SCENARIO_CHAT"
            },
            options: { thinking: !!userReq.model?.includes('thinking') }
        }));

        return new Promise((resolve) => {
            const kimiReq = SELECTED_ENGINE.getKimiRequest({
                url: 'https://www.kimi.ai/apiv2/kimi.gateway.chat.v1.ChatService/Chat',
                headers: {
                    'Accept': '*/*',
                    'Accept-Encoding': 'gzip, deflate, br, zstd',
                    'Accept-Language': profile.language,
                    'Authorization': `Bearer ${config.access_token}`,
                    'Connect-Protocol-Version': '1',
                    'Content-Type': 'application/connect+json',
                    'Cookie': cookies,
                    'Origin': 'https://www.kimi.ai',
                    'Priority': 'u=1, i',
                    'R-Timezone': 'Asia/Jakarta',
                    'Referer': `https://www.kimi.ai/chat/${session.chatId}?chat_enter_method=history`,
                    'Sec-Ch-Ua': profile.ch_ua,
                    'Sec-Ch-Ua-Mobile': profile.ch_mobile,
                    'Sec-Ch-Ua-Platform': profile.ch_platform,
                    'Sec-Fetch-Dest': 'empty',
                    'Sec-Fetch-Mode': 'cors',
                    'Sec-Fetch-Site': 'same-origin',
                    'User-Agent': profile.ua,
                    'X-Language': profile.x_language,
                    'X-Msh-Device-Id': profile.deviceId,
                    'X-Msh-Platform': profile.platform,
                    'X-Msh-Session-Id': profile.mshSessionId,
                    'X-Msh-Version': profile.version,
                    'X-Traffic-Id': profile.trafficId,
                    'X-Request-Id': redis.generateTraceId(20) // Trace-style ID
                },
                callback: (kimiRes: any) => {
                    redis.updateCookies(kimiRes.headers['set-cookie'] as string[]);
                    const encoding = (kimiRes.headers['content-encoding'] || '').toLowerCase();
                    
                    if (kimiRes.statusCode !== 200) {
                        console.error("🔴 [KIMI] Upstream HTTP Error Status:", kimiRes.statusCode);
                        redis.reportFailure('kimi');
                        redis.safeReleaseLock(userId);
                        if (attempt < 1) return resolve('RETRY');
                        openAiError(res, 502, "Kimi Upstream Error");
                        return resolve('ERROR_SENT');
                    }

                    if (isStream) res.setHeader('Content-Type', 'text/event-stream');
                    let fullContent = '';
                    let isFirstChunk = true;
                    let streamBuffer = Buffer.alloc(0);

                    let decompressor: any;
                    if (encoding === 'gzip') decompressor = zlib.createGunzip();
                    else if (encoding === 'deflate') decompressor = zlib.createInflate();
                    else if (encoding === 'br') decompressor = zlib.createBrotliDecompress();
                    
                    const onData = (chunk: Buffer) => {
                        streamBuffer = Buffer.concat([streamBuffer, chunk]);
                        while (streamBuffer.length >= 5) {
                            const len = streamBuffer.readUInt32BE(1);
                            if (streamBuffer.length < 5 + len) break;
                            const frame = streamBuffer.slice(5, 5 + len);
                            streamBuffer = streamBuffer.slice(5 + len);
                            try {
                                const event = JSON.parse(frame.toString());
                                const extracted = extractContent(event);
                                if (extracted !== null) {
                                    fullContent += extracted;
                                    if (isStream) {
                                        if (isFirstChunk) {
                                            res.write(`data: ${JSON.stringify({ id: responseId, object: "chat.completion.chunk", model: userReq.model, choices: [{ delta: { role: "assistant" }, index: 0 }] })}\n\n`);
                                            isFirstChunk = false;
                                        }
                                        res.write(`data: ${JSON.stringify({ id: responseId, object: "chat.completion.chunk", model: userReq.model, choices: [{ delta: { content: extracted }, index: 0 }] })}\n\n`);
                                    }
                                }
                            } catch (e) {}
                        }
                    };

                    const onEnd = async () => {
                        await redis.setSession(userId, { ...session, lastUsedAt: Date.now() });
                        if (isStream) {
                            res.write(`data: ${JSON.stringify({ id: responseId, object: "chat.completion.chunk", choices: [{ delta: {}, index: 0, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
                            res.end();
                        } else {
                            res.setHeader('Content-Type', 'application/json');
                            res.end(JSON.stringify({ id: responseId, object: "chat.completion", created: Math.floor(now/1000), model: userReq.model, choices: [{ message: { role: "assistant", content: fullContent }, finish_reason: "stop", index: 0 }] }));
                        }
                        await redis.safeReleaseLock(userId);
                        resolve('SUCCESS');
                    };

                    if (decompressor) {
                        kimiRes.pipe(decompressor);
                        decompressor.on('data', onData);
                        decompressor.on('end', onEnd);
                        decompressor.on('error', () => { redis.safeReleaseLock(userId); resolve('RETRY'); });
                    } else {
                        kimiRes.on('data', onData);
                        kimiRes.on('end', onEnd);
                    }
                    kimiRes.on('close', () => redis.safeReleaseLock(userId));
                }
            });

            kimiReq.on('error', () => {
                redis.safeReleaseLock(userId);
                resolve(attempt < 1 ? 'RETRY' : 'ERROR_SENT');
            });
            kimiReq.write(kimiPayload);
            kimiReq.end();
        });

    } catch (e: any) {
        console.error("🔴 [KIMI] Critical Error:", e.message);
        await redis.safeReleaseLock(userId);
        if (!res.writableEnded) openAiError(res, 500, "Internal Proxy Error");
        return 'ERROR_SENT';
    }
}
