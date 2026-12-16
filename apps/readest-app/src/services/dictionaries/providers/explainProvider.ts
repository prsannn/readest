/**
 * The Explain tool: what the selection means in simple words, with no
 * spoilers. It asks only the Explain tool's own lookup, never the dictionary
 * list, and offers to keep the answer as a note on the selection.
 */
import i18n from '@/i18n/i18n';
import { eventDispatcher } from '@/utils/event';
import { getTargetLang } from '@/utils/misc';
import { explainInContext, type ExplainLevel } from '@/services/explain/explain';
import type { DictionaryProvider } from '../types';
import { getAITranslator, isAICallsUsedUp } from './contextProvider';

const _ = (key: string, options?: Record<string, string>) =>
  i18n.t(key, { defaultValue: key, ...options });

/** What an added note starts with, so an AI answer is never mistaken for the reader's own words. */
export const EXPLAIN_NOTE_PREFIX = 'AI explanation: ';

export const explainProvider: DictionaryProvider = {
  id: 'builtin:explain',
  kind: 'builtin',
  label: 'Explain',
  async lookup(word, ctx) {
    const translator = await getAITranslator('dictionary');
    if (!translator) return { ok: false, reason: 'unsupported' };
    const { selection, container } = ctx;

    const answer = document.createElement('p');
    answer.className = 'mt-2 whitespace-pre-line';
    const actions = document.createElement('div');
    actions.className = 'mt-3 flex flex-wrap gap-2';
    container.replaceChildren(answer, actions);

    let explanation = '';
    const addButton = (
      label: string,
      className: string,
      onClick: (button: HTMLButtonElement) => void,
    ) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn btn-sm ${className}`;
      button.textContent = label;
      button.addEventListener('click', () => onClick(button));
      actions.append(button);
      return button;
    };

    const run = async (level: ExplainLevel) => {
      actions.querySelectorAll('button').forEach((button) => (button.disabled = true));
      answer.className = 'mt-2 whitespace-pre-line';
      answer.textContent = '';
      addNote.textContent = _('Add as note');
      try {
        explanation = await explainInContext(
          translator,
          {
            text: word,
            before: selection?.before ?? '',
            targetLang: selection?.targetLang || getTargetLang(),
            level,
          },
          ctx.signal,
          (partial) => {
            answer.textContent = partial;
            ctx.onUpdate?.();
          },
        );
        if (ctx.signal.aborted) return;
        answer.textContent = explanation;
        actions.querySelectorAll('button').forEach((button) => (button.disabled = false));
      } catch (err) {
        if (ctx.signal.aborted) return;
        explanation = '';
        answer.className = 'mt-2 text-sm text-error';
        answer.textContent = isAICallsUsedUp(translator, err)
          ? _("You have used this week's AI credits.")
          : _('Explain failed: {{message}}', {
              message: _(err instanceof Error ? err.message : String(err)),
            });
        // Another try is still worth offering after a failure.
        actions.querySelectorAll('button').forEach((button) => (button.disabled = false));
      }
      ctx.onUpdate?.();
    };

    const addNote = addButton(_('Add as note'), 'btn-contrast', (button) => {
      if (!explanation) return;
      eventDispatcher.dispatch('explain-add-note', {
        bookKey: selection?.bookKey,
        text: `${EXPLAIN_NOTE_PREFIX}${explanation}`,
      });
      button.disabled = true;
      button.textContent = _('Added');
    });
    addButton(_('Copy'), 'btn-ghost eink-bordered', () => {
      if (explanation) void navigator.clipboard?.writeText(explanation);
    });
    addButton(_('Simpler'), 'btn-ghost eink-bordered', () => void run('simpler'));
    addButton(_('More detail'), 'btn-ghost eink-bordered', () => void run('detail'));

    await run('simple');
    return { ok: true, headword: word, sourceLabel: translator.name };
  },
};
