import Redis from 'ioredis';
import crypto from 'node:crypto';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const redis = new Redis(REDIS_URL, {
    maxRetriesPerRequest: 3,
    retryStrategy: (times) => Math.min(times * 50, 2000)
});

redis.on('error', (err) => console.error('🔴 [REDIS] Error:', err));
redis.on('connect', () => console.log('🟢 [REDIS] Connected to Redis'));

export default redis;

/**
 * 🔒 Pure Redis Idempotent Lock
 */
export async function acquireLock(userId: string, ttlMs: number = 15000): Promise<boolean> {
    const key = `lock:${userId}`;
    const result = await redis.set(key, '1', 'PX', ttlMs, 'NX');
    return result === 'OK';
}

export async function safeReleaseLock(userId: string): Promise<void> {
    const key = `lock:${userId}`;
    await redis.del(key); // Redis DEL is inherently idempotent and safe across restarts
}

/**
 * 🔄 Session Store
 */
export async function getSession(userId: string) {
    const data = await redis.get(`session:${userId}`);
    return data ? JSON.parse(data) : null;
}

export async function setSession(userId: string, data: any, ttlSec: number = 600) {
    await redis.set(`session:${userId}`, JSON.stringify(data), 'EX', ttlSec);
}

export async function incrementRequestCount(userId: string): Promise<number> {
    const key = `count:${userId}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 600);
    return count;
}

export async function resetSessionCount(userId: string): Promise<void> {
    await redis.del(`count:${userId}`);
}

/**
 * ⚡ Circuit Breaker
 */
export async function isCircuitOpen(provider: string): Promise<boolean> {
    const status = await redis.get(`cb:${provider}:open`);
    return status === 'true';
}

export async function reportFailure(provider: string, threshold: number = 5, cooldownSec: number = 60) {
    const failKey = `cb:${provider}:fails`;
    const fails = await redis.incr(failKey);
    if (fails === 1) await redis.expire(failKey, 60);

    if (fails >= threshold) {
        console.error(`⚠️ [CIRCUIT] Opening circuit for ${provider} due to ${fails} failures.`);
        await redis.set(`cb:${provider}:open`, 'true', 'EX', cooldownSec);
        await redis.del(failKey);
    }
}

/**
 * 🧠 Importance Memory
 */
export async function getImportanceMemory(userId: string) {
    const data = await redis.get(`memory:${userId}`);
    return data ? JSON.parse(data) : {};
}

export async function updateImportanceMemory(userId: string, newFacts: any) {
    const current = await getImportanceMemory(userId);
    const updated = { ...current, ...newFacts };
    await redis.set(`memory:${userId}`, JSON.stringify(updated), 'EX', 86400 * 7);
}

/**
 * 🍪 Cookie Management Helper
 */
export function parseCookieString(cookieStr: string): Map<string, string> {
    const map = new Map();
    if (!cookieStr) return map;
    cookieStr.split(';').forEach(c => {
        const trimmed = c.trim();
        const idx = trimmed.indexOf('=');
        if (idx > 0) map.set(trimmed.slice(0, idx), trimmed.slice(idx + 1));
    });
    return map;
}

export async function getCookies(): Promise<string> {
    return await redis.get('kimi:cookies') || '';
}

export async function updateCookies(setCookieHeaders: string[] | undefined) {
    if (!setCookieHeaders) return;
    
    const currentMap = parseCookieString(await getCookies());
    
    setCookieHeaders.forEach(header => {
        const firstPart = header.split(';')[0].trim();
        const idx = firstPart.indexOf('=');
        if (idx > 0) currentMap.set(firstPart.slice(0, idx), firstPart.slice(idx + 1));
    });
    
    const merged = Array.from(currentMap.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    
    await redis.set('kimi:cookies', merged, 'EX', 86400 * 30);
}

/**
 * 📱 Browser Profile & Trace ID Generators
 */
export function generateTraceId(len: number = 16): string {
    return crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);
}

function generateNumericId(len: number): string {
    let res = '';
    for (let i = 0; i < len; i++) res += Math.floor(Math.random() * 10).toString();
    return res;
}

export async function getBrowserProfile() {
    const data = await redis.get('kimi:browser_profile');
    if (data) return JSON.parse(data);
    
    const profile = {
        ua: 'Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36',
        ch_ua: '"Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"',
        ch_mobile: '?1',
        ch_platform: '"Android"',
        language: 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        x_language: 'en-US',
        platform: 'web',
        version: '1.0.0',
        deviceId: generateNumericId(19),
        mshSessionId: generateNumericId(19),
        trafficId: generateTraceId(20)
    };
    await redis.set('kimi:browser_profile', JSON.stringify(profile));
    return profile;
}
