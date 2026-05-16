import crypto from 'node:crypto';
import * as rakitan from '../../engines/engine_rakitan.js';
import * as cloudflare from '../../engines/engine_cloudflare.js';
import { getConfig, saveConfig } from '../../utils/config.js';
import { countTokens } from '../../utils/tokenizer.js';

const SELECTED_ENGINE = process.env.ENGINE === 'cloudflare' ? cloudflare : rakitan;

function envelope(jsonStr: string) {
    const body = Buffer.from(jsonStr);
    const header = Buffer.alloc(5);
    header.writeUInt8(0, 0);
    header.writeUInt32BE(body.length, 1);
    return Buffer.concat([header, body]);
}

function extractContent(event: any): string | null {
    if (!event) return null;
    
    // Normalize Kimi specific shapes
    if (event.op === 'add' || event.op === 'append' || event.op === 'replace' || event.op === 'set') {
        if (event.block?.text?.content !== undefined) return event.block.text.content;
        if (event.value?.text?.content !== undefined) return event.value.text.content;
        if (event.text?.content !== undefined) return event.text.content;
        if (typeof event.content === 'string') return event.content;
        
        console.log("⚠️ [DEBUG] Unknown Kimi event shape:", JSON.stringify(event));
    }
    return null;
}

/**
 * OpenAI‑compatible error helper
 */
function openAiError(res: any, status: number, message: string, type = "invalid_request_error", code?: string) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    const err: any = { error: { message, type } };
    if (code) err.error.code = code;
    res.end(JSON.stringify(err));
}

export async function handleKimiChatCompletion(req: any, res: any, userReq: any) {
    const config = await getConfig();
    if (!config?.access_token) {
        return openAiError(res, 401, "Proxy is not logged into Kimi (No Token)", "authentication_error", "invalid_api_key");
    }

    // ------- model handling ---------------------------------------------------
    const reqModel = userReq.model || "kimi-k2.6-instant";
    const ALLOWED_MODELS = ["kimi-k2.6-instant", "kimi-k2.6-pro"];
    if (!ALLOWED_MODELS.includes(reqModel)) {
        return openAiError(
            res,
            404,
            `Model '${reqModel}' is not supported by Kimi Proxy. Allowed models: ${ALLOWED_MODELS.join(', ')}`,
            "invalid_request_error",
            "model_not_found"
        );
    }

    // Map to Kimi scenario based on model name
    let targetScenario = "SCENARIO_K2D5"; // default instant
    if (reqModel.toLowerCase().includes('pro')) {
        targetScenario = "SCENARIO_K2_PRO";
    }

    const userMsg = userReq.messages?.[userReq.messages.length - 1]?.content || "";

    // parent_id handling
    let pId = config.parent_id;
    if (!pId || pId === "1" || pId.length < 10) pId = "";

    const isStream = userReq.stream !== false;
    const responseId = `chatcmpl-${crypto.randomBytes(4).toString('hex')}`;
    const createdTime = Math.floor(Date.now() / 1000);

    // ---------- token usage (prompt) ---------------------------------------
    const promptTokens = Array.isArray(userReq.messages)
        ? userReq.messages.reduce((sum: number, m: any) => sum + countTokens(m.content || ""), 0)
        : 0;

    const kimiPayload = envelope(JSON.stringify({
        chat_id: config.chat_id,
        scenario: targetScenario,
        tools: [{ type: "TOOL_TYPE_SEARCH", search: {} }],
        message: {
            parent_id: pId,
            role: "user",
            blocks: [{ message_id: "", text: { content: userMsg } }],
            scenario: targetScenario
        },
        options: { thinking: false }
    }));

    const kimiReq = SELECTED_ENGINE.getKimiRequest({
        url: 'https://www.kimi.com/apiv2/kimi.gateway.chat.v1.ChatService/Chat',
        headers: {
            'Authorization': `Bearer ${config.access_token}`,
            'Content-Type': 'application/connect+json',
            'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
            'Connect-Protocol-Version': '1',
            'Origin': 'https://www.kimi.com',
            'Referer': 'https://www.kimi.com/'
        },
        callback: (kimiRes: any) => {
            if (isStream) {
                res.setHeader('Content-Type', 'text/event-stream');
            }
            let streamBuffer = Buffer.alloc(0);
            let lastMsgId = '';
            let fullContent = '';
            let isFirstChunk = true;

            kimiRes.on('data', (chunk: Buffer) => {
                streamBuffer = Buffer.concat([streamBuffer, chunk]);

                while (streamBuffer.length >= 5) {
                    const flag = streamBuffer.readUInt8(0);
                    const len = streamBuffer.readUInt32BE(1);
                    if (streamBuffer.length < 5 + len) break;
                    const frame = streamBuffer.slice(5, 5 + len);
                    streamBuffer = streamBuffer.slice(5 + len);

                    const frameStr = frame.toString();

                    // Debug log as requested by user
                    console.log("FLAG =", flag);
                    console.log("RAW =", frameStr.length > 200 ? frameStr.substring(0, 200) + '...' : frameStr);

                    // Try to parse JSON on ALL flags if it contains '{'
                    try {
                        if (frameStr.includes('{')) {
                            const event = JSON.parse(frameStr);
                            const extracted = extractContent(event);
                            
                            if (extracted !== null) {
                                fullContent += extracted;
                                
                                if (isStream) {
                                    if (isFirstChunk) {
                                        // Emit initial assistant role chunk without content
                                        const initObj = {
                                            id: responseId,
                                            object: "chat.completion.chunk",
                                            created: createdTime,
                                            model: reqModel,
                                            choices: [{ delta: { role: "assistant" }, index: 0, finish_reason: null }]
                                        };
                                        res.write(`data: ${JSON.stringify(initObj)}\n\n`);
                                        isFirstChunk = false;
                                    }

                                    const chunkObj = {
                                        id: responseId,
                                        object: "chat.completion.chunk",
                                        created: createdTime,
                                        model: reqModel,
                                        choices: [{ delta: { content: extracted }, index: 0, finish_reason: null }]
                                    };
                                    res.write(`data: ${JSON.stringify(chunkObj)}\n\n`);
                                }
                            }
                            if (event.block?.id) lastMsgId = event.block.id;
                        }
                    } catch (e) { 
                        if (flag === 0) {
                            console.error("❌ [DEBUG] Failed to parse flag 0 frame JSON:", e);
                            console.error("Frame string:", frameStr);
                        }
                    }

                    if (flag === 2) {
                        if (frameStr.includes("parent_id")) config.parent_id = "";
                    }
                }
            });

            kimiRes.on('end', async () => {
                if (lastMsgId) {
                    config.parent_id = lastMsgId;
                    await saveConfig(config);
                }

                // ---------- token usage (completion) -----------------------
                const completionTokens = countTokens(fullContent);
                const totalTokens = promptTokens + completionTokens;

                if (isStream) {
                    // Send final finish_reason chunk
                    const stopObj = {
                        id: responseId,
                        object: "chat.completion.chunk",
                        created: createdTime,
                        model: reqModel,
                        choices: [{ delta: {}, index: 0, finish_reason: "stop" }]
                    };
                    res.write(`data: ${JSON.stringify(stopObj)}\n\n`);
                    res.write('data: [DONE]\n\n');
                    res.end();
                } else {
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify({
                        id: responseId,
                        object: "chat.completion",
                        created: createdTime,
                        model: reqModel,
                        choices: [{
                            index: 0,
                            message: { role: "assistant", content: fullContent },
                            finish_reason: "stop"
                        }],
                        usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens }
                    }));
                }
            });
        }
    });

    kimiReq.on('error', () => {
        return openAiError(res, 502, "Bad Gateway to Kimi API", "api_error");
    });
    kimiReq.write(kimiPayload);
    kimiReq.end();
}
