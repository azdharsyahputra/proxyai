import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { handleKimiChatCompletion } from './src/providers/kimi/index.js';
import { fileURLToPath } from 'node:url';

import * as rakitan from './src/engines/engine_rakitan.js';
import * as cloudflare from './src/engines/engine_cloudflare.js';

const CONFIG_PATH = path.join(process.cwd(), 'config.json');
const SELECTED_ENGINE = process.env.ENGINE === 'cloudflare' ? cloudflare : rakitan;

// Kredensial Anda (Hashed) - 089639876963azdhar18
const AUTH_HASH = crypto.createHash('sha256').update('089639876963azdhar18').digest('hex');

async function getConfig() {
    try {
        const data = await fs.readFile(CONFIG_PATH, 'utf8');
        return JSON.parse(data);
    } catch { return null; }
}

function envelope(jsonStr: string) {
    const body = Buffer.from(jsonStr);
    const header = Buffer.alloc(5);
    header.writeUInt8(0, 0);
    header.writeUInt32BE(body.length, 1);
    return Buffer.concat([header, body]);
}

const server = http.createServer(async (req, res) => {
    // 🛡️ ENDPOINT UPDATE CONFIG (Option B)
    if (req.url === '/v1/update-config' && req.method === 'POST') {
        const sig = req.headers['x-signature'];
        if (sig !== AUTH_HASH) {
            console.error("🚫 [AUTH] Update Config Ditolak! Signature Salah.");
            res.statusCode = 403;
            return res.end("Forbidden");
        }

        let body = '';
        req.on('data', d => body += d);
        req.on('end', async () => {
            try {
                const newConfig = JSON.parse(body);
                await fs.writeFile(CONFIG_PATH, JSON.stringify(newConfig, null, 2));
                console.log("🚀 [CONFIG] Config berhasil diupdate via Remote Push!");
                res.end("Update Success");
            } catch (e) {
                res.statusCode = 400;
                res.end("Invalid JSON");
            }
        });
        return;
    }

    if (req.url === '/status') {
        const config = await getConfig();
        return res.end(JSON.stringify({ 
            status: "online", 
            engine: process.env.ENGINE || 'rakitan',
            has_token: !!config?.access_token 
        }));
    }

    if (req.method === 'POST') {
    // 🛡️ Validate API key
    const expectedApiKey = process.env.API_KEY || 'sk-kimi-default';
    const authHeader = req.headers.authorization;
    if (!authHeader || authHeader !== `Bearer ${expectedApiKey}`) {
        console.error(`🚫 [AUTH] Akses Ditolak! API Key salah: ${authHeader}`);
        res.statusCode = 401;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({
            error: { message: "Invalid API key provided.", type: "invalid_request_error" }
        }));
    }

    // Read request body
    let body = '';
    req.on('data', d => body += d);
    req.on('end', async () => {
        try {
            const userReq = JSON.parse(body);
            // Delegate to provider (handles response & errors)
            await handleKimiChatCompletion(req, res, userReq);
        } catch (e) {
            // Malformed JSON
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: { message: 'Invalid JSON in request body', type: 'invalid_request_error' } }));
        }
    });
    // Removed duplicated old POST handling block – now handled by handleKimiChatCompletion above.
    return;
} else {
        res.end("Kimi Proxy Active.");
    }
});

server.listen(18766, '0.0.0.0', () => {
    console.log("🚀 Kimi Proxy Secured up on 18766");
});
