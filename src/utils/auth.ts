import crypto from 'node:crypto';

// Kredensial Anda (Hashed) - 089639876963azdhar18
const AUTH_HASH = crypto.createHash('sha256').update('089639876963azdhar18').digest('hex');

export function validateSignature(req: any) {
    const sig = req.headers['x-signature'];
    return sig === AUTH_HASH;
}

export function validateApiKey(req: any) {
    const expectedApiKey = process.env.API_KEY;
    const authHeader = req.headers.authorization;
    if (!expectedApiKey) return true; // Local mode: allow all
    return authHeader && authHeader === `Bearer ${expectedApiKey}`;
}
