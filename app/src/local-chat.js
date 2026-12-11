'use strict';

/**
 * The model this machine runs itself, offered in the picker as one more provider.
 *
 * Nothing new is downloaded: it is the same llama-server and the same GGUF that
 * `llamacpp.js` fetches to look at pictures, answering on the port that process
 * already picked. No key is involved, so nothing here can be billed, and no
 * request leaves 127.0.0.1.
 *
 * shortcut: the provider exists only while that server is running. A row that
 * would answer ECONNREFUSED is never offered, so another install that never
 * switched the model on sees nothing here at all.
 */

const LOCAL_CHAT_PROVIDER = 'local-chat';
const LOCAL_CHAT_MODEL_ID = 'qwen3-vl-8b';
const LOCAL_CHAT_MODEL_NAME = 'Qwen3-VL 8B (this machine)';
/** Matches the `-c 32768` that llamacpp.js starts the server with. */
const CONTEXT_WINDOW = 32768;
const MAX_OUTPUT_TOKENS = 4096;

/** What pi's registerProvider expects. llama-server ignores the model id. */
function localChatProviderConfig({ port, id = LOCAL_CHAT_MODEL_ID, name = LOCAL_CHAT_MODEL_NAME } = {}) {
  return {
    name: 'This machine',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    api: 'openai-completions',
    apiKey: 'local',
    models: [
      {
        id,
        name,
        // No chain of thought to replay, and no developer role to send.
        reasoning: false,
        compat: { supportsDeveloperRole: false },
        input: ['text', 'image'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: CONTEXT_WINDOW,
        maxTokens: MAX_OUTPUT_TOKENS,
      },
    ],
  };
}

/** One row for the picker: free, and honest about where it runs. */
function localChatModelEntries({ id = LOCAL_CHAT_MODEL_ID, name = LOCAL_CHAT_MODEL_NAME } = {}) {
  return [
    {
      provider: LOCAL_CHAT_PROVIDER,
      id,
      name,
      plan: 'free',
      planNote: 'on this machine',
      cost: null,
    },
  ];
}

module.exports = {
  LOCAL_CHAT_PROVIDER,
  LOCAL_CHAT_MODEL_ID,
  LOCAL_CHAT_MODEL_NAME,
  localChatProviderConfig,
  localChatModelEntries,
};
