import https from 'node:https';
import { SocksProxyAgent } from 'socks-proxy-agent';

/**
 * ENGINE CLOUDFLARE (WARP Proxy)
 * Jalur siluman menggunakan Cloudflare WARP SOCKS5.
 */
const PROXY_URL = process.env.PROXY_URL || 'socks5h://warp:1080';
const agent = new SocksProxyAgent(PROXY_URL);

export function getKimiRequest(options: { url: string, headers: any, callback: (res: any) => void }) {
    console.log(`🛡️ [ENGINE] Menggunakan Jalur Cloudflare (${PROXY_URL})`);
    return https.request(options.url, {
        method: 'POST',
        agent: agent,
        headers: options.headers,
        timeout: 30000
    }, options.callback);
}
