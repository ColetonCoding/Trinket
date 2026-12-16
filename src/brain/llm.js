// The two ways Trinket uses Claude:
//   say()  - Haiku: quick speech-bubble chatter
//   file() - Sonnet: decides what is worth keeping and where it goes in the stash
const sdk = require('@anthropic-ai/sdk');
const Anthropic = sdk.default || sdk.Anthropic || sdk;

const CHAT_MODEL = 'claude-haiku-5-5';
const FILING_MODEL = 'claude-sonnet-5-5';

const FILING_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['subjects'],
  properties: {
    subjects: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['slug', 'name', 'summary', 'facts', 'is_the_focused_program', 'is_a_favourite_interest'],
        properties: {
          slug: { type: 'string' },
          name: { type: 'string' },
          summary: { type: 'string' },
          facts: { type: 'array', items: { type: 'string' } },
          is_the_focused_program: { type: 'boolean' },
          is_a_favourite_interest: { type: 'boolean' },
        },
      },
    },
  },
};

function textOf(response) {
  return response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
}

// Turns an SDK error into something Trinket can say out loud.
function explain(error) {
  if (error instanceof Anthropic.AuthenticationError) return 'key';
  if (error instanceof Anthropic.PermissionDeniedError) return 'key';
  if (error instanceof Anthropic.RateLimitError) return 'busy';
  if (error instanceof Anthropic.APIConnectionError) return 'offline';
  return 'unknown';
}

function createLlm({ apiKey }) {
  const client = new Anthropic({ apiKey });

  return {
    explain,

    async say({ system, messages }) {
      const r = await client.messages.create({
        model: CHAT_MODEL,
        max_tokens: 2000,
        output_config: { effort: 'low' },
        system,
        messages,
      });
      if (r.stop_reason === 'refusal') return null;
      return textOf(r) || null;
    },

    async file({ system, content }) {
      // If Sonnet declines, the API re-runs the request on a fallback model by itself.
      const r = await client.beta.messages.create({
        model: FILING_MODEL,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: FILING_SCHEMA } },
        system,
        messages: [{ role: 'user', content }],
      });
      if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') return null;
      return JSON.parse(textOf(r));
    },
  };
}

module.exports = { createLlm, CHAT_MODEL, FILING_MODEL };
