import { countTokens } from './tokenizer.ts';

interface Message {
    role: string;
    content: any; // Bisa string atau array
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
        
        // Handle content jika berupa Array (OpenAI SDK style)
        let content = m.content;
        if (Array.isArray(content)) {
            content = content.map(item => item.text || "").join("\n");
        }
        
        return { role, content: content || "" };
    });
}

/**
 * 🧠 Clean Context Builder
 */
export function buildContextPrompt(
    messages: Message[], 
    memory: any
): string {
    const sanitized = sanitizeMessages(messages);
    const lastMsg = sanitized[sanitized.length - 1]?.content || "";
    
    if (!memory || Object.keys(memory).length === 0) {
        return lastMsg;
    }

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
    if (typeof text !== 'string') return {}; // Safety check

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
