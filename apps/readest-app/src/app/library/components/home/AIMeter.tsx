import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PiCheck } from 'react-icons/pi';
import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { getContextTranslator } from '@/services/dictionaries/providers/contextProvider';
import {
  GEMINI_MODELS,
  isGemini,
  modelName,
  nextGeminiReset,
  SMALL_GEMINI_MODEL,
} from '@/services/translators/custom/gemini';
import { troubleOf, usageOf, useAIUsageStore } from '@/store/aiUsageStore';
import {
  ensureCustomTranslatorsLoaded,
  useCustomTranslatorStore,
} from '@/store/customTranslatorStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import type { CustomTranslator } from '@/types/translation';
import { getSignedInToken, isCustomTranslatorAllowed } from '@/utils/access';

const TICKS = 20;

/** What is left as a ruler: a full tick for each twentieth, a stub for each that is gone. */
const Ticks: React.FC<{ left: number; limit: number }> = ({ left, limit }) => {
  const lit = limit ? Math.ceil((left / limit) * TICKS) : 0;
  return (
    <span aria-hidden='true' className='flex h-2.5 items-end gap-0.75'>
      {Array.from({ length: TICKS }, (_tick, i) => (
        <span
          key={i}
          data-left={i < lit || undefined}
          className={clsx(
            'w-0.5 rounded-full transition-[height] duration-500',
            i < lit ? 'bg-base-content h-2.5' : 'bg-base-content/35 eink:bg-base-content h-0.75',
          )}
        />
      ))}
    </span>
  );
};

const timeOf = (at: Date | number) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const ModelSheet: React.FC<{ translator: CustomTranslator; onClose: () => void }> = ({
  translator,
  onClose,
}) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const usage = useAIUsageStore((s) => s.usage);
  const known: string[] = GEMINI_MODELS.map(({ model }) => model);
  const chosen = translator.model ?? '';
  const models = known.includes(chosen) ? known : [chosen, ...known];
  const choose = (model: string) => {
    const { updateTranslator, saveCustomTranslators } = useCustomTranslatorStore.getState();
    updateTranslator(translator.id, { model });
    void saveCustomTranslators(envConfig);
  };
  return (
    <Dialog
      isOpen
      title={_('Your AI')}
      onClose={onClose}
      boxClassName='sm:h-auto! sm:w-[440px]!'
      contentClassName='px-6! pb-8'
    >
      <div role='radiogroup' aria-label={_('Model')}>
        {models.map((model) => {
          const { left, limit } = usageOf(usage, { ...translator, model });
          const trouble = troubleOf(usage, { ...translator, model });
          const isChosen = model === chosen;
          return (
            <button
              key={model}
              type='button'
              role='radio'
              aria-checked={isChosen}
              className='press border-base-content/15 eink:border-base-content flex w-full items-center gap-4 border-b py-4 text-start'
              onClick={() => choose(model)}
            >
              <span className='min-w-0 grow'>
                <span className='text-display block truncate text-[1.625rem]'>
                  {modelName(model)}
                </span>
                {limit !== undefined && (
                  <span className='text-label text-base-content/75 mt-2.5 flex items-center gap-3'>
                    <Ticks left={left!} limit={limit} />
                    {_('{{left}} of {{limit}} left', { left: left!, limit })}
                  </span>
                )}
                {trouble && (
                  <span className='text-base-content/75 mt-2 block text-sm'>
                    {trouble.kind === 'busy'
                      ? _('Busy when last asked, at {{time}}', { time: timeOf(trouble.at) })
                      : _('Slow when last asked, at {{time}}', { time: timeOf(trouble.at) })}
                  </span>
                )}
                {model === SMALL_GEMINI_MODEL && (
                  <span className='text-base-content/75 mt-2 block text-sm'>
                    {_('Smaller: quick answers, but rougher guides.')}
                  </span>
                )}
              </span>
              <PiCheck
                aria-hidden='true'
                className={clsx('size-6 shrink-0', !isChosen && 'invisible')}
              />
            </button>
          );
        })}
      </div>
      <p className='text-base-content/75 mt-5 text-sm leading-normal'>
        {_(
          'Requests left today, as counted on this device. All come back at {{time}}. A guide usually takes 2, and a question 1.',
          { time: timeOf(nextGeminiReset()) },
        )}
      </p>
    </Dialog>
  );
};

/** The AI in use and what is left of its day, in one line; it opens the choice of models. */
const AIMeter: React.FC = () => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const [isOpen, setIsOpen] = useState(false);
  const usage = useAIUsageStore((s) => s.usage);
  // What the translator in use is found by.
  useCustomTranslatorStore((s) => s.translators);
  useCustomDictionaryStore((s) => s.settings.contextTranslatorId);
  useEffect(() => ensureCustomTranslatorsLoaded(envConfig), [envConfig]);

  const translator = isCustomTranslatorAllowed(getSignedInToken())
    ? getContextTranslator()
    : undefined;
  if (!translator || !isGemini(translator)) return null;
  const name = modelName(translator.model ?? '');
  const { left, limit } = usageOf(usage, translator);
  return (
    <>
      <button
        type='button'
        className='press text-label text-base-content/80 relative z-1 mx-5 -mb-5 flex min-h-11 items-center gap-3'
        aria-label={
          limit === undefined
            ? _('AI: {{name}}. Change the model', { name })
            : _('AI: {{name}}, {{left}} of {{limit}} requests left today. Change the model', {
                name,
                left: left!,
                limit,
              })
        }
        onClick={() => setIsOpen(true)}
      >
        <span>{name}</span>
        {limit !== undefined && (
          <>
            <Ticks left={left!} limit={limit} />
            <span>{_('{{left}} left', { left: left! })}</span>
          </>
        )}
      </button>
      {/* Out of the screen it is on, which lies under the bar at the foot. */}
      {isOpen &&
        createPortal(
          <ModelSheet translator={translator} onClose={() => setIsOpen(false)} />,
          document.body,
        )}
    </>
  );
};

export default AIMeter;
