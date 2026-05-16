import crypto from 'node:crypto';

// Kredensial Anda (Hashed) - 089639876963azdhar18
const AUTH_HASH = crypto.createHash('sha256').update('089639876963azdhar18').digest('hex');

export function validateSignature(req: any) {
    const sig = req.headers['x-signature'];
    return sig === AUTH_HASH;
}

export function validateApiKey(req: any) {
    const expectedApiKey = process.env.API_KEY || 'sk-kimi-default';
    const authHeader = req.headers.authorization;
    return authHeader && authHeader === `Bearer ${expectedApiKey}`;
}
