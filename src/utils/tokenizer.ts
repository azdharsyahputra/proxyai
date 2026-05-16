import { get_encoding } from '@dqbd/tiktoken';

// Choose a tokenizer compatible with OpenAI-like models.
// This does NOT require any external API – the encoding data lives within @dqbd/tiktoken.
// You can override the encoding via the TOKENIZER_MODEL env var (default: 'cl100k_base').
const modelName = process.env.TOKENIZER_MODEL || 'cl100k_base';
const encoder = get_encoding(modelName as any);


/**
 * Count tokens in a given text using the selected encoder.
 * @param text The string to tokenise.
 * @returns Number of tokens.
 */
export function countTokens(text: string): number {
  // The encoder returns an Uint32Array of token ids
  const tokens = encoder.encode(text);
  return tokens.length;
}
