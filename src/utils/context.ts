import { countTokens } from './tokenizer.js';

interface Message {
    role: string;
    content: string;
}

/**
 * 🛠️ Role Sanitizer
 * Menyamakan role OpenAI ke format yang dimengerti Kimi (User/Assistant).
 */
export function sanitizeMessages(messages: Message[]): Message[] {
    return messages.map(m => {
        let role = m.role.toLowerCase();
        if (role === 'system' || role === 'tool' || role === 'function') {
            role = 'user'; // Map system/tools ke user context jika perlu
        }
        return { role, content: m.content || "" };
    });
}

/**
 * 🧠 Context Builder (Smart Stacking)
 * Menyusun history dalam format Markdown agar Kimi tetap stabil.
 */
export function buildContextPrompt(
    messages: Message[], 
    memory: any, 
    maxTokens: number = 5000
): string {
    const sanitized = sanitizeMessages(messages);
    const lastMsg = sanitized.pop()?.content || "";
    
    // 1. Build Memory Block
    let memoryBlock = "";
    if (Object.keys(memory).length > 0) {
        memoryBlock = "# Persistent Context (Importance Memory)\n";
        for (const [key, value] of Object.entries(memory)) {
            memoryBlock += `- ${key}: ${value}\n`;
        }
        memoryBlock += "\n";
    }

    // 2. Build Recent History (Sliding Window)
    let historyBlock = "# Previous Conversation History\n\n";
    let currentTokens = countTokens(memoryBlock + historyBlock + lastMsg);
    
    const recentTurns: string[] = [];
    // Ambil dari belakang sampai limit token atau max 12 turns
    for (let i = sanitized.length - 1; i >= 0; i--) {
        const msg = sanitized[i];
        const turn = `## ${msg.role === 'user' ? 'User' : 'Assistant'}\n${msg.content}\n\n`;
        const turnTokens = countTokens(turn);
        
        if (currentTokens + turnTokens > maxTokens || recentTurns.length >= 12) break;
        
        recentTurns.unshift(turn);
        currentTokens += turnTokens;
    }

    // 3. Assemble Final Prompt
    return `${memoryBlock}${historyBlock}${recentTurns.join("")}# Current User Message\n${lastMsg}`;
}

/**
 * 🔍 Importance Extraction (Basic)
 * Mencari fakta penting untuk disimpan di Redis.
 */
export function extractFacts(text: string): any {
    const facts: any = {};
    const lowerText = text.toLowerCase();

    // Contoh ekstraksi sederhana (bisa diperluas dengan LLM nantinya)
    if (lowerText.includes("pakai bahasa") || lowerText.includes("using language")) {
        const match = text.match(/(?:bahasa|language)\s+([a-zA-Z0-9]+)/i);
        if (match) facts['programming_language'] = match[1];
    }
    
    if (lowerText.includes("nama project") || lowerText.includes("project name")) {
        const match = text.match(/(?:project|proyek)\s+([a-zA-Z0-9_-]+)/i);
        if (match) facts['project_name'] = match[1];
    }

    return facts;
}
