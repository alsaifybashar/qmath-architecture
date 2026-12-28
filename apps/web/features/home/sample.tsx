import katex from 'katex';
import type { Messages } from '../../i18n/messages';
import { TryQuestion } from './try-question';

/** MathML only, rendered on the server: the home page needs no KaTeX stylesheet or fonts. */
function Maths({ tex }: { tex: string }) {
  return <span dangerouslySetInnerHTML={{ __html: katex.renderToString(tex, { output: 'mathml', throwOnError: false }) }} />;
}

export function SampleExercise({ m, signUpHref }: { m: Messages['home']['sample']; signUpHref?: string | undefined }) {
  return <TryQuestion m={m} signUpHref={signUpHref} question={<Maths tex="\lim\limits_{x \to 2} (3x + 1)" />} solution={<Maths tex="3 \cdot 2 + 1 = 7" />} />;
}
