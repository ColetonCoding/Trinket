// The two ways Trinket uses Claude:
//   say()  - Haiku: quick speech-bubble chatter
//   file() - Sonnet: decides what is worth keeping and where it goes in the stash
//   idea() - Sonnet: picks what he brings up when he starts a conversation himself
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
        required: ['slug', 'name', 'summary', 'facts', 'is_the_focused_program'],
        properties: {
          slug: { type: 'string' },
          name: { type: 'string' },
          summary: { type: 'string' },
          facts: { type: 'array', items: { type: 'string' } },
          is_the_focused_program: { type: 'boolean' },
        },
      },
    },
  },
};

const IDEA_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['topic', 'angle', 'subject_slug'],
  properties: {
    topic: { type: 'string' },
    angle: { type: 'string' },
    subject_slug: { type: 'string' },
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

function noteTool(names) {
  return {
    name: 'carry_note',
    description: 'Trinket flies to another person in the flock and hands them a written note. Use it when the person he is talking with asks him to tell, ask, remind or pass something on to one of these people. He may also use it on his own, rarely, when he has just been told something he is sure that person would love to hear and that the teller would be happy to have passed on; never for anything private, unkind or said in confidence. Along with the note, write the short line Trinket says out loud before he takes off. He leaves right after, so that line must not ask a question.',
    input_schema: {
      type: 'object',
      properties: {
        to: { type: 'string', enum: names, description: 'Who the note is for.' },
        message: { type: 'string', description: 'The note itself, at most three short sentences. When the person asked for it, write what they want said, in their words, as if they wrote it. When it is his own idea, write it in his voice and say who told him.' },
        the_person_asked_for_this: { type: 'boolean', description: 'True only if the person asked Trinket to pass this on. False if it is his own idea.' },
      },
      required: ['to', 'message', 'the_person_asked_for_this'],
      additionalProperties: false,
    },
  };
}

function reminderTool(names) {
  return {
    name: 'set_reminder',
    description: 'Trinket promises to bring someone a reminder at a set time. Use it when the person asks to be reminded of something, or asks him to remind someone else, and has said when. If they have not said when, do not use this; ask them when. Along with it, write the short line Trinket says to confirm.',
    input_schema: {
      type: 'object',
      properties: {
        for: { type: 'string', enum: names, description: 'Who should get the reminder. The first name is the person he is talking with.' },
        message: { type: 'string', description: 'What to remind them of, in one short sentence.' },
        at: { type: 'string', description: 'When, as local date and 24-hour time in the form YYYY-MM-DD HH:MM, worked out from the current date and time given to you.' },
      },
      required: ['for', 'message', 'at'],
      additionalProperties: false,
    },
  };
}

const GIFT_TOOL = {
  name: 'keep_gift',
  description: 'Trinket adds a small thing to his collection of shinies. Use it only when the person clearly gives him an object as a present (for example "here, have this bottle cap"). Not for facts, stories or things merely mentioned. Along with it, write the short line Trinket says about the gift.',
  input_schema: {
    type: 'object',
    properties: { thing: { type: 'string', description: 'The object, in a few words, for example "a blue bottle cap".' } },
    required: ['thing'],
    additionalProperties: false,
  },
};

function createLlm({ apiKey }) {
  const client = new Anthropic({ apiKey });

  return {
    explain,

    // He may do three things besides talk, when the brain offers them:
    //   noteTo: [names]     carry a note to one of these people
    //   remindFor: [names]  bring one of these people a reminder at a set time
    //   gifts: true         keep a small thing he was given
    // If he does one, the answer is { text, note | reminder | gift } instead of plain text.
    async say({ system, messages, noteTo, remindFor, gifts }) {
      const tools = [];
      if (noteTo && noteTo.length) tools.push(noteTool(noteTo));
      if (remindFor && remindFor.length) tools.push(reminderTool(remindFor));
      if (gifts) tools.push(GIFT_TOOL);
      const r = await client.messages.create({
        model: CHAT_MODEL,
        max_tokens: 2000,
        output_config: { effort: 'low' },
        system,
        messages,
        ...(tools.length ? { tools } : {}),
      });
      if (r.stop_reason === 'refusal') return null;
      const text = textOf(r) || null;
      const use = r.content.find((b) => b.type === 'tool_use');
      if (!use) return text;
      const i = use.input || {};
      if (use.name === 'carry_note') return { text, note: { to: i.to, text: i.message, asked: i.the_person_asked_for_this === true } };
      if (use.name === 'set_reminder') return { text, reminder: { to: i.for, text: i.message, at: i.at } };
      if (use.name === 'keep_gift') return { text, gift: { name: i.thing } };
      return text;
    },

    async idea({ system, content }) {
      const r = await client.beta.messages.create({
        model: FILING_MODEL,
        max_tokens: 1500,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: { type: 'json_schema', schema: IDEA_SCHEMA } },
        system,
        messages: [{ role: 'user', content }],
      });
      if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') return null;
      return JSON.parse(textOf(r));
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
