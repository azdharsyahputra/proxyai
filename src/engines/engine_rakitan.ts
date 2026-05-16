import https from 'node:https';

/**
 * ENGINE RAKITAN (Direct IP)
 * Jalur murni tanpa proxy, langsung tembak ke Kimi.
 */
export function getKimiRequest(options: { url: string, headers: any, callback: (res: any) => void }) {
    console.log("⚡ [ENGINE] Menggunakan Jalur Rakitan (Direct)");
    return https.request(options.url, {
        method: 'POST',
        headers: options.headers,
        timeout: 30000
    }, options.callback);
}
