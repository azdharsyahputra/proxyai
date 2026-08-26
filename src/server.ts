import http from 'node:http';
import { getConfig, saveConfig } from './utils/config.ts';
import { validateSignature, validateApiKey } from './utils/auth.ts';
import { handleKimiChatCompletion } from './providers/kimi/index.ts';
import { handleDeepSeekChatCompletion } from './providers/deepseek/index.ts';
import { handleGrokChatCompletion } from './providers/grok/index.ts';

const server = http.createServer(async (req, res) => {
    // CORS Headers untuk API
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-signature');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        return res.end();
    }

    // 🛡️ ENDPOINT: UPDATE CONFIG
    if (req.url === '/v1/update-config' && req.method === 'POST') {
        if (!validateSignature(req)) {
            console.error("🚫 [AUTH] Update Config Ditolak! Signature Salah.");
            res.statusCode = 403;
            return res.end("Forbidden");
        }

        let body = '';
        req.on('data', d => body += d);
        req.on('end', async () => {
            try {
                const newConfig = JSON.parse(body);
                await saveConfig(newConfig);
                console.log("🚀 [CONFIG] Config berhasil diupdate via Remote Push!");
                res.end("Update Success");
            } catch (e) {
                res.statusCode = 400;
                res.end("Invalid JSON");
            }
        });
        return;
    }

    // 🛡️ ENDPOINT: STATUS
    if (req.url === '/status') {
        const config = await getConfig();
        return res.end(JSON.stringify({ 
            status: "online", 
            engine: process.env.ENGINE || 'rakitan',
            has_kimi_token: !!config?.access_token,
            has_deepseek_token: !!config?.deepseek_token,
            has_grok_cookie: !!config?.grok_cookie
        }));
    }

    // 🛡️ ENDPOINT: CHAT COMPLETIONS (OPENAI COMPATIBLE)
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        if (!validateApiKey(req)) {
            console.error(`🚫 [AUTH] Request ditolak! API Key salah atau tidak ada.`);
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({
                error: { message: "Invalid API key provided.", type: "invalid_request_error" }
            }));
        }

        let body = '';
        req.on('data', d => body += d);
        req.on('end', async () => {
            try {
                const userReq = JSON.parse(body);
                const model = (userReq.model || '').toLowerCase();
                console.log(`📥 [REQUEST] ${userReq.model} - ${userReq.user || 'anon'}`);

                // ROUTING PROVIDER
                if (model.includes('deepseek') || model.includes('r1') || model.startsWith('ds-')) {
                    return handleDeepSeekChatCompletion(req, res, userReq);
                }

                if (model.includes('grok') || model.startsWith('xai')) {
                    return handleGrokChatCompletion(req, res, userReq);
                }

                // Default: Kimi Provider
                return handleKimiChatCompletion(req, res, userReq);
            } catch (e) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: { message: "Invalid JSON body" } }));
            }
        });
        return;
    }

    // DEFAULT ROUTE
    res.statusCode = 404;
    res.end("Not Found. Use /v1/chat/completions");
});

server.listen(18766, '0.0.0.0', () => {
    console.log("🚀 Proxy API Gateway up on port 18766");
});
