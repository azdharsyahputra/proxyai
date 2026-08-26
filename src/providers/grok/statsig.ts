import crypto from 'node:crypto';
import { getConfig } from '../../utils/config.ts';

const STATSIG_EPOCH = 1682924400;
const STATSIG_SALT = "obfiowerehiring";
const STATSIG_MARK = 0x03;

const DEFAULT_SEED = "eA1EpBV672UWORCvWcNcMqNxou7WhyCZg22jKYFpzr5gknFojhb9JMTOGUup9JlF";
const DEFAULT_HEX = "8e6a1100ccccccccccccd00ccccccccccccd100";

export async function generateGrokStatsig(pathname: string, method = "POST", nowUnix = Math.floor(Date.now() / 1000)): Promise<string> {
    const config = await getConfig();
    const seedB64 = config?.grok_statsig_seed || DEFAULT_SEED;
    const hex = config?.grok_statsig_hex || DEFAULT_HEX;

    const seed = Buffer.from(seedB64, "base64");
    const number = (nowUnix - STATSIG_EPOCH) >>> 0;
    const input = `${method.toUpperCase()}!${pathname}!${number}${STATSIG_SALT}${hex}`;
    const sha = crypto.createHash("sha256").update(input).digest();

    const key = crypto.randomBytes(1)[0];
    const out = Buffer.alloc(70);
    out[0] = key;
    for (let i = 0; i < 48; i++) {
        out[1 + i] = seed[i] ^ key;
    }
    out[49] = (number & 0xff) ^ key;
    out[50] = ((number >> 8) & 0xff) ^ key;
    out[51] = ((number >> 16) & 0xff) ^ key;
    out[52] = ((number >> 24) & 0xff) ^ key;
    for (let i = 0; i < 16; i++) {
        out[53 + i] = sha[i] ^ key;
    }
    out[69] = STATSIG_MARK ^ key;

    return out.toString("base64").replace(/=+$/, "");
}
