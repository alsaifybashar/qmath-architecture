export type RenderLocale = 'en' | 'sv';

const MESSAGES = {
  en: {
    loading: 'Loading the visualization…',
    unavailable: 'This visualization could not be shown.',
    graphOf: (fn: string) => `Graph of y = ${fn}`,
    surfaceOf: (fn: string) => `Surface z = ${fn}`,
    rotate: 'Rotation',
    play: 'Play',
    pause: 'Pause',
    nextStep: 'Next step',
    showAll: 'Show all steps',
    reset: 'Start over',
    stepOf: (n: number, total: number) => `Step ${n} of ${total}`,
  },
  sv: {
    loading: 'Laddar visualiseringen…',
    unavailable: 'Visualiseringen kunde inte visas.',
    graphOf: (fn: string) => `Graf för y = ${fn}`,
    surfaceOf: (fn: string) => `Yta z = ${fn}`,
    rotate: 'Rotation',
    play: 'Spela',
    pause: 'Pausa',
    nextStep: 'Nästa steg',
    showAll: 'Visa alla steg',
    reset: 'Börja om',
    stepOf: (n: number, total: number) => `Steg ${n} av ${total}`,
  },
} satisfies Record<RenderLocale, unknown>;

export type RenderMessages = (typeof MESSAGES)['en'];

export function renderMessages(locale: RenderLocale): RenderMessages {
  return MESSAGES[locale];
}
