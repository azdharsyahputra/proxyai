import fs from 'node:fs/promises';
import path from 'node:path';

// Kita asumsikan config selalu ada di root project (di atas folder src)
const CONFIG_PATH = path.join(process.cwd(), 'config.json');

export async function getConfig() {
    try {
        const data = await fs.readFile(CONFIG_PATH, 'utf8');
        return JSON.parse(data);
    } catch { 
        return null; 
    }
}

export async function saveConfig(newConfig: any) {
    await fs.writeFile(CONFIG_PATH, JSON.stringify(newConfig, null, 2));
}
