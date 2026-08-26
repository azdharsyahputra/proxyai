import Redis from 'ioredis';
import crypto from 'node:crypto';

// In-Memory Fallback Store
const memoryStore = new Map<string, { value: string; expireAt?: number }>();

function memGet(key: string): string | null {
    const item = memoryStore.get(key);
    if (!item) return null;
    if (item.expireAt && Date.now() > item.expireAt) {
        memoryStore.delete(key);
        return null;
    }
    return item.value;
}

function memSet(key: string, value: string, ttlSec?: number) {
    const expireAt = ttlSec ? Date.now() + ttlSec * 1000 : undefined;
    memoryStore.set(key, { value, expireAt });
}

function memDel(key: string) {
    memoryStore.delete(key);
}

let redisClient: Redis | null = null;
let isRedisAvailable = false;

if (process.env.REDIS_URL) {
    try {
        redisClient = new Redis(process.env.REDIS_URL, {
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
            retryStrategy: () => null // don't retry if dead
        });
        redisClient.on('connect', () => {
            isRedisAvailable = true;
            console.log('🟢 [REDIS] Connected to Redis');
        });
        redisClient.on('error', () => {
            isRedisAvailable = false;
        });
    } catch {
        redisClient = null;
    }
}

export default redisClient;

/**
 * 🔒 Pure Idempotent Lock
 */
export async function acquireLock(userId: string, ttlMs: number = 15000): Promise<boolean> {
    const key = `lock:${userId}`;
    if (isRedisAvailable && redisClient) {
        try {
            const res = await redisClient.set(key, '1', 'PX', ttlMs, 'NX');
            return res === 'OK';
        } catch {
            isRedisAvailable = false;
        }
    }
    if (memGet(key)) return false;
    memSet(key, '1', Math.ceil(ttlMs / 1000));
    return true;
}

export async function safeReleaseLock(userId: string): Promise<void> {
    const key = `lock:${userId}`;
    if (isRedisAvailable && redisClient) {
        try { await redisClient.del(key); } catch {}
    }
    memDel(key);
}

/**
 * 🔄 Session Store
 */
export async function getSession(userId: string) {
    const key = `session:${userId}`;
    if (isRedisAvailable && redisClient) {
        try {
            const data = await redisClient.get(key);
            return data ? JSON.parse(data) : null;
        } catch { isRedisAvailable = false; }
    }
    const memData = memGet(key);
    return memData ? JSON.parse(memData) : null;
}

export async function setSession(userId: string, data: any, ttlSec: number = 600) {
    const key = `session:${userId}`;
    const str = JSON.stringify(data);
    if (isRedisAvailable && redisClient) {
        try {
            await redisClient.set(key, str, 'EX', ttlSec);
            return;
        } catch { isRedisAvailable = false; }
    }
    memSet(key, str, ttlSec);
}

export async function incrementRequestCount(userId: string): Promise<number> {
    const key = `count:${userId}`;
    if (isRedisAvailable && redisClient) {
        try {
            const count = await redisClient.incr(key);
            if (count === 1) await redisClient.expire(key, 600);
            return count;
        } catch { isRedisAvailable = false; }
    }
    const current = parseInt(memGet(key) || '0', 10) + 1;
    memSet(key, current.toString(), 600);
    return current;
}

export async function resetSessionCount(userId: string): Promise<void> {
    const key = `count:${userId}`;
    if (isRedisAvailable && redisClient) {
        try { await redisClient.del(key); } catch {}
    }
    memDel(key);
}

/**
 * ⚡ Circuit Breaker
 */
export async function isCircuitOpen(provider: string): Promise<boolean> {
    const key = `cb:${provider}:open`;
    if (isRedisAvailable && redisClient) {
        try {
            const status = await redisClient.get(key);
            return status === 'true';
        } catch { isRedisAvailable = false; }
    }
    return memGet(key) === 'true';
}

export async function reportFailure(provider: string, threshold: number = 5, cooldownSec: number = 60) {
    const failKey = `cb:${provider}:fails`;
    const openKey = `cb:${provider}:open`;
    const fails = parseInt(memGet(failKey) || '0', 10) + 1;
    memSet(failKey, fails.toString(), 60);

    if (fails >= threshold) {
        console.error(`⚠️ [CIRCUIT] Opening circuit for ${provider} due to ${fails} failures.`);
        memSet(openKey, 'true', cooldownSec);
        memDel(failKey);
    }
}

/**
 * 🧠 Importance Memory
 */
export async function getImportanceMemory(userId: string) {
    const key = `memory:${userId}`;
    if (isRedisAvailable && redisClient) {
        try {
            const data = await redisClient.get(key);
            return data ? JSON.parse(data) : {};
        } catch { isRedisAvailable = false; }
    }
    const memData = memGet(key);
    return memData ? JSON.parse(memData) : {};
}

export async function updateImportanceMemory(userId: string, newFacts: any) {
    const key = `memory:${userId}`;
    const current = await getImportanceMemory(userId);
    const updated = { ...current, ...newFacts };
    const str = JSON.stringify(updated);
    if (isRedisAvailable && redisClient) {
        try {
            await redisClient.set(key, str, 'EX', 86400 * 7);
            return;
        } catch { isRedisAvailable = false; }
    }
    memSet(key, str, 86400 * 7);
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
    const key = 'kimi:cookies';
    if (isRedisAvailable && redisClient) {
        try {
            const c = await redisClient.get(key);
            if (c) return c;
        } catch { isRedisAvailable = false; }
    }
    return memGet(key) || '';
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
    const key = 'kimi:cookies';
    if (isRedisAvailable && redisClient) {
        try { await redisClient.set(key, merged, 'EX', 86400 * 30); } catch {}
    }
    memSet(key, merged, 86400 * 30);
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
    const key = 'kimi:browser_profile';
    if (isRedisAvailable && redisClient) {
        try {
            const data = await redisClient.get(key);
            if (data) return JSON.parse(data);
        } catch { isRedisAvailable = false; }
    }
    const memData = memGet(key);
    if (memData) return JSON.parse(memData);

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
    memSet(key, JSON.stringify(profile));
    return profile;
}
