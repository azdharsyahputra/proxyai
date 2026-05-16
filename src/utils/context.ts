import { countTokens } from './tokenizer.js';

interface Message {
    role: string;
    content: string;
}

/**
 * 🛠️ Role Sanitizer
 */
export function sanitizeMessages(messages: Message[]): Message[] {
    return messages.map(m => {
        let role = m.role.toLowerCase();
        if (role === 'system' || role === 'tool' || role === 'function') {
            role = 'user';
        }
        return { role, content: m.content || "" };
    });
}

/**
 * 🧠 Clean Context Builder (Sniff-Friendly)
 * Hanya mengirim pesan terakhir karena Kimi sudah mengelola history via chat_id.
 */
export function buildContextPrompt(
    messages: Message[], 
    memory: any
): string {
    const lastMsg = messages[messages.length - 1]?.content || "";
    
    // Jika tidak ada memori, kirim pesan apa adanya (1:1 Browser)
    if (!memory || Object.keys(memory).length === 0) {
        return lastMsg;
    }

    // Jika ada memori, sisipkan sebagai "Context Hint" yang sangat singkat di awal
    // Ini membantu Kimi ingat fakta penting tanpa merusak tampilan UI secara ekstrem
    let hints = "[Context: ";
    const hintParts = [];
    for (const [key, value] of Object.entries(memory)) {
        hintParts.push(`${key}=${value}`);
    }
    hints += hintParts.join(", ") + "] ";

    return `${hints}${lastMsg}`;
}

/**
 * 🔍 Importance Extraction
 */
export function extractFacts(text: string): any {
    const facts: any = {};
    const lowerText = text.toLowerCase();

    if (lowerText.includes("pakai bahasa") || lowerText.includes("using language")) {
        const match = text.match(/(?:bahasa|language)\s+([a-zA-Z0-9]+)/i);
        if (match) facts['lang'] = match[1];
    }
    
    if (lowerText.includes("nama project") || lowerText.includes("project name")) {
        const match = text.match(/(?:project|proyek)\s+([a-zA-Z0-9_-]+)/i);
        if (match) facts['proj'] = match[1];
    }

    return facts;
}
