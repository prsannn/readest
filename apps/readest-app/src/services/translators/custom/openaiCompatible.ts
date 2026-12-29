import type { LanguageModel } from 'ai';
import { getAIFetch } from '@/services/ai/utils/httpFetch';
import { getPromptTemplate } from '@/store/customTranslatorStore';
import { md5Fingerprint } from '@/utils/md5';
import type { CustomTranslator } from '@/types/translation';
import type { OnDeviceLLMFormat } from '@/utils/bridge';
import { eventDispatcher } from '@/utils/event';
import { stubTranslation as _ } from '@/utils/misc';
import { noteAborted, noteResponse } from '@/store/aiUsageStore';
import { AnswerError, isDailyLimit, isTurnedAway, toPlainError } from './aiErrors';
import { isGemini, SMALL_GEMINI_MODEL } from './gemini';
import { ErrorCodes, TranslationContext, TranslationProvider } from '../types';
import { renderPrompt } from './prompts';
import { CUSTOM_TRANSLATOR_PREFIX } from './constants';
import {
  generateOnDeviceText,
  onDeviceInputChars,
  prepareOnDevice,
  splitForOnDevice,
} from './onDevice';

const BATCH_DELAY_MS = 50;
const MAX_BATCH_ITEMS = 4;
const MAX_BATCH_CHARS = 3000;
const MAX_INFLIGHT_BATCHES = 4;
const REQUEST_TIMEOUT_MS = 60_000;

const SINGLE_RULES =
  "Output only the translation of the user's text, without explanations, notes or quotation marks.";
const batchRules = (n: number) =>
  `The user's text contains ${n} numbered blocks, each starting with a marker line like [n]. ` +
  `Translate every block and output exactly ${n} blocks in the same order, each starting with its original [n] marker line. ` +
  'Output only the translations, without explanations or notes.';

interface Item {
  text: string;
  resolve: (text: string) => void;
  reject: (err: unknown) => void;
  cancelled?: boolean;
}

interface PendingBatch {
  system: string;
  items: Item[];
  chars: number;
  timer?: ReturnType<typeof setTimeout>;
}

// Only a leading reasoning block: a book may legitimately quote `</think>`.
// The AI SDK is loaded on first use: it pulls in Node-only modules at import
// time, and the reader imports this file whether or not an LLM is configured.
let sdk: Promise<[typeof import('ai'), typeof import('@ai-sdk/openai-compatible')]> | undefined;
export const loadSDK = () =>
  (sdk ??= Promise.all([import('ai'), import('@ai-sdk/openai-compatible')]));

export const stripReasoning = (text: string) =>
  text.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim();

const onDomain = (host: string, domains: string[]) =>
  domains.some((d) => host === d || host.endsWith(`.${d}`));

/** The request fields that turn thinking off, in the dialect of the service's host. */
const thinkingOffParams = (baseUrl: string): Record<string, unknown> => {
  let host = '';
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    // An unparsable URL fails on the request itself.
  }
  if (onDomain(host, ['openrouter.ai'])) return { reasoning: { effort: 'none' } };
  if (onDomain(host, ['deepseek.com', 'bigmodel.cn', 'z.ai', 'volces.com'])) {
    return { thinking: { type: 'disabled' } };
  }
  if (onDomain(host, ['siliconflow.cn', 'siliconflow.com', 'aliyuncs.com'])) {
    return { enable_thinking: false };
  }
  // OpenAI's field, which Gemini and Ollama also read.
  return { reasoning_effort: 'none' };
};

/** Counts the requests that have a limit per day. */
const fetchFor = (config: CustomTranslator): typeof fetch => {
  const send = getAIFetch();
  if (!isGemini(config)) return send;
  return async (input, init) => {
    let response: Response;
    try {
      response = await send(input, init);
    } catch (err) {
      if (init?.signal?.aborted) noteAborted(config);
      throw err;
    }
    // Counting must not cost the answer.
    await noteResponse(config, response).catch(() => {});
    return response;
  };
};

const createChatModel = async (
  config: CustomTranslator,
  fields: Record<string, unknown>,
): Promise<LanguageModel> => {
  const [, { createOpenAICompatible }] = await loadSDK();
  return createOpenAICompatible({
    name: 'custom',
    baseURL: (config.baseUrl ?? '').replace(/\/+$/, ''),
    apiKey: config.apiKey || undefined,
    fetch: fetchFor(config),
    transformRequestBody: (body: Record<string, unknown>) => ({ ...body, ...fields }),
  }).chatModel(config.model ?? '');
};

// Models that answered 400 to a request field, by field, base URL and model:
// the thinking switch (a model that always thinks, or one with no such switch)
// or JSON mode (LM Studio takes only a JSON schema).
const rejected = new Set<string>();

/** Runs `run` with a field on, then off for good once the model answers 400 to it. */
const withFallback = async (key: string, run: (on: boolean) => Promise<string>) => {
  if (rejected.has(key)) return run(false);
  try {
    return await run(true);
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode !== 400) throw err;
    const text = await run(false);
    rejected.add(key);
    return text;
  }
};

interface ChatOptions {
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  maxRetries: number;
  abortSignal: AbortSignal;
  /** Asks for a JSON object (`response_format`) where the server allows it. */
  json?: boolean;
  /** Refuses an answer that was cut off, stopped or empty. */
  isWhole?: boolean;
  /** How hard Gemini is to think, for as long as it is not told not to. */
  effort?: 'low' | 'medium';
  /** False when another model's answer is no help, and the refusal should be thrown. */
  backup?: boolean;
  /** The shape Apple Intelligence generates its reply in (guided generation). */
  format?: OnDeviceLLMFormat;
  /** When provided, request SSE and publish the accumulated answer. */
  onText?: (text: string) => void | Promise<void>;
  /** Called with the type of each part streamed back. */
  onProgress?: (type: string) => void;
}

const requestChatText = async (config: CustomTranslator, options: ChatOptions): Promise<string> => {
  if (config.type === 'apple-intelligence') return generateOnDeviceText(config, options);
  const [{ generateText, streamText }] = await loadSDK();
  const {
    json,
    isWhole,
    effort,
    backup: _backup,
    format: _format,
    onText,
    onProgress,
    ...settings
  } = options;
  const checkWhole = (text: string, finishReason?: string) => {
    if (!isWhole) return;
    if (finishReason === 'length') {
      throw new AnswerError(_('The answer was cut off: it ran out of room.'));
    }
    if (finishReason === 'content-filter') {
      throw new AnswerError(_('The AI service’s own filter stopped the answer.'));
    }
    if (!text.trim()) throw new AnswerError(_('The answer came back empty.'));
  };
  const run = async (thinkingOff: boolean, jsonMode: boolean) => {
    const model = await createChatModel(config, {
      ...(effort && isGemini(config) && { reasoning_effort: effort }),
      ...(thinkingOff && thinkingOffParams(config.baseUrl ?? '')),
      ...(jsonMode && { response_format: { type: 'json_object' } }),
    });
    const args = { ...settings, model, temperature: config.temperature };
    if (!onText) {
      const { text, finishReason } = await generateText(args);
      checkWhole(text, finishReason);
      return text;
    }
    let text = '';
    let finishReason: string | undefined;
    // textStream omits error events, including a rejected thinking parameter.
    for await (const part of streamText(args).fullStream) {
      if (part.type === 'error') {
        const error = part.error;
        if (
          !(error instanceof Error) &&
          typeof error === 'object' &&
          error !== null &&
          'message' in error &&
          typeof error.message === 'string'
        ) {
          throw new Error(error.message);
        }
        throw error;
      }
      settings.abortSignal.throwIfAborted();
      if (part.type === 'abort') throw new DOMException('Aborted', 'AbortError');
      if (part.type === 'finish') finishReason = part.finishReason;
      onProgress?.(part.type);
      if (part.type === 'text-delta') {
        text += part.text;
        await onText(text);
      }
    }
    settings.abortSignal.throwIfAborted();
    checkWhole(text, finishReason);
    return text;
  };
  const key = `${config.baseUrl}\n${config.model}`;
  const ask = (jsonMode: boolean) =>
    config.thinking === 'off'
      ? withFallback(`thinking\n${key}`, (off) => run(off, jsonMode))
      : run(false, jsonMode);
  return json ? withFallback(`json\n${key}`, ask) : ask(false);
};

const LIMIT_PAUSE_MS = 60_000;
const DAILY_LIMIT_PAUSE_MS = 60 * 60_000;

/** When to ask a model that turned us away again, by API key and model. */
const pausedUntil = new Map<string, number>();

export const __resetBackupModelForTests = () => pausedUntil.clear();

const backupOf = (config: CustomTranslator): CustomTranslator | null =>
  // Gemini counts its limits per model, and this one has the largest free one.
  isGemini(config) && config.model !== SMALL_GEMINI_MODEL
    ? { ...config, model: SMALL_GEMINI_MODEL }
    : null;

/** The model with the largest free limit, for small questions that would eat into the chosen one's. */
export const lightModelOf = (config: CustomTranslator): CustomTranslator =>
  backupOf(config) ?? config;

/**
 * Runs one chat request, honouring the translator's Thinking setting where the
 * model allows it. When Gemini turns the chosen model away, over a limit or
 * overloaded, its backup model answers instead.
 */
export const generateChatText = async (
  config: CustomTranslator,
  options: ChatOptions,
): Promise<string> => {
  const backup =
    config.type === 'apple-intelligence' || options.backup === false ? null : backupOf(config);
  const key = `${config.apiKey}\n${config.model}`;
  try {
    if (!backup) return await requestChatText(config, options);
    if ((pausedUntil.get(key) ?? 0) > Date.now()) return await requestChatText(backup, options);
    try {
      return await requestChatText(config, { ...options, maxRetries: 0 });
    } catch (err) {
      if (!isTurnedAway(err) || options.abortSignal.aborted) throw err;
      let text: string;
      try {
        text = await requestChatText(backup, options);
      } catch (backupErr) {
        // A backup that can't answer at all, say as it was retired, explains nothing.
        throw isTurnedAway(backupErr) ? backupErr : err;
      }
      const isUsedUp = isDailyLimit(err);
      pausedUntil.set(key, Date.now() + (isUsedUp ? DAILY_LIMIT_PAUSE_MS : LIMIT_PAUSE_MS));
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: isUsedUp
          ? _('Your model’s requests for today are used up, so Gemini Flash-Lite answered.')
          : _('Your model is busy, so Gemini Flash-Lite answered. It is not your daily limit.'),
      });
      return text;
    }
  } catch (err) {
    throw toPlainError(err);
  }
};

/** Splits a `[1]\n…\n\n[2]\n…` reply; returns null unless it holds exactly blocks 1..n. */
const splitNumbered = (text: string, n: number): string[] | null => {
  // A marker starts a line; some models continue the translation on that line.
  const parts = text.split(/^[ \t]*\[(\d+)\][ \t]*/m);
  const blocks: string[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    if (Number(parts[i]) !== blocks.length + 1) return null;
    blocks.push(parts[i + 1]!.trim());
  }
  return blocks.length === n ? blocks : null;
};

const toTranslatorError = (err: unknown): Error => {
  const status = (err as { statusCode?: number }).statusCode;
  if (status === 401 || status === 403) return new Error(ErrorCodes.UNAUTHORIZED);
  return err instanceof Error ? err : new Error(String(err));
};

export const createOpenAICompatibleTranslator = (config: CustomTranslator): TranslationProvider => {
  const pending = new Map<string, PendingBatch>();
  const queue: PendingBatch[] = [];
  let inflight = 0;
  // Apple's on-device model shares a small window between input and reply.
  let maxBatchChars = MAX_BATCH_CHARS;

  const renderSystem = (sourceLang: string, targetLang: string, context?: TranslationContext) =>
    renderPrompt(getPromptTemplate(context?.promptId), {
      sourceLang,
      targetLang,
      bookTitle: context?.bookTitle,
      bookAuthor: context?.bookAuthor,
    });

  const callModel = async (system: string, prompt: string): Promise<string> => {
    // Not AbortSignal.timeout: tauriFetch cancels from the signal's abort
    // listener without handling the result, so a timer that fires after the
    // reply leaves an unhandled "resource id is invalid" rejection.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const text = await generateChatText(config, {
        system,
        prompt,
        maxRetries: 2,
        abortSignal: controller.signal,
      });
      return stripReasoning(text);
    } catch (err) {
      if (controller.signal.aborted) throw new Error(_('The AI took too long to answer.'));
      throw toTranslatorError(err);
    } finally {
      clearTimeout(timer);
    }
  };

  const translateBatch = async (system: string, items: Item[]) => {
    if (items.length === 1) {
      items[0]!.resolve(await callModel(`${system}\n\n${SINGLE_RULES}`, items[0]!.text));
      return;
    }
    const prompt = items.map((item, i) => `[${i + 1}]\n${item.text}`).join('\n\n');
    const reply = await callModel(`${system}\n\n${batchRules(items.length)}`, prompt);
    const blocks = splitNumbered(reply, items.length);
    if (blocks) {
      items.forEach((item, i) => item.resolve(blocks[i]!));
      return;
    }
    // The model merged or dropped blocks; translate one by one instead.
    await Promise.all(
      items.map(async (item) => {
        try {
          item.resolve(await callModel(`${system}\n\n${SINGLE_RULES}`, item.text));
        } catch (err) {
          item.reject(err);
        }
      }),
    );
  };

  const pump = () => {
    while (inflight < MAX_INFLIGHT_BATCHES && queue.length > 0) {
      const batch = queue.shift()!;
      const items = batch.items.filter((item) => !item.cancelled);
      if (items.length === 0) continue;
      inflight++;
      translateBatch(batch.system, items)
        .catch((err) => items.forEach((item) => item.reject(err)))
        .finally(() => {
          inflight--;
          pump();
        });
    }
  };

  const flush = (system: string) => {
    const batch = pending.get(system);
    if (!batch) return;
    clearTimeout(batch.timer);
    pending.delete(system);
    queue.push(batch);
    pump();
  };

  const enqueue = (system: string, item: Item) => {
    const batch = pending.get(system);
    if (
      batch &&
      (batch.items.length >= MAX_BATCH_ITEMS || batch.chars + item.text.length > maxBatchChars)
    ) {
      flush(system);
    }
    let current = pending.get(system);
    if (!current) {
      current = { system, items: [], chars: 0 };
      current.timer = setTimeout(() => flush(system), BATCH_DELAY_MS);
      pending.set(system, current);
    }
    current.items.push(item);
    current.chars += item.text.length;
  };

  return {
    name: `${CUSTOM_TRANSLATOR_PREFIX}${config.id}`,
    label: config.name,
    concurrency: 16,
    getCacheKey: (sourceLang, targetLang, context) =>
      `${CUSTOM_TRANSLATOR_PREFIX}${config.id}#${md5Fingerprint(
        `${config.model}\n${renderSystem(sourceLang, targetLang, context)}`,
      )}`,
    translate: async (texts, sourceLang, targetLang, _token, _useCache, signal, context) => {
      signal?.throwIfAborted();
      const onDevice = config.type === 'apple-intelligence';
      if (onDevice) {
        maxBatchChars = onDeviceInputChars((await prepareOnDevice(targetLang)).contextSize);
        signal?.throwIfAborted();
      }
      const system = renderSystem(sourceLang, targetLang, context);
      const items: Item[] = [];
      const queueText = (text: string) =>
        new Promise<string>((resolve, reject) => {
          const item: Item = { text, resolve, reject };
          items.push(item);
          enqueue(system, item);
        });
      // Chinese and Japanese run sentences together; other languages space them.
      const joiner = /^(zh|ja)\b/i.test(targetLang) ? '' : ' ';
      const results = texts.map((text) => {
        if (!text?.trim()) return Promise.resolve(text);
        // Apple's small window can't take a long paragraph whole.
        if (onDevice && text.length > maxBatchChars) {
          return Promise.all(splitForOnDevice(text, maxBatchChars).map(queueText)).then((parts) =>
            parts.join(joiner),
          );
        }
        return queueText(text);
      });
      const all = Promise.all(results);
      if (!signal) return all;
      return new Promise<string[]>((resolve, reject) => {
        const onAbort = () => {
          items.forEach((item) => (item.cancelled = true));
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        all.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
      });
    },
  };
};
