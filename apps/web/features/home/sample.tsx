import katex from 'katex';
import type { Messages } from '../../i18n/messages';

/** MathML only, rendered on the server: the home page needs no KaTeX stylesheet or fonts. */
function Maths({ tex }: { tex: string }) {
  return <span dangerouslySetInnerHTML={{ __html: katex.renderToString(tex, { output: 'mathml', throwOnError: false }) }} />;
}

/** A picture of a solved exercise, not a working one: one label for screen readers, nothing to operate. */
export function SampleExercise({ m }: { m: Messages['home']['sample'] }) {
  return (
    <div className="qm-card qm-sample" role="img" aria-label={m.label}>
      <p className="qm-sample-heading">{m.heading}</p>
      <p>
        {m.task} <Maths tex="\lim\limits_{x \to 2} (3x + 1)" />
      </p>
      <svg viewBox="0 0 320 160" fill="none">
        <path className="qm-sample-grid" d="M0 28H320M0 60H320M0 92H320M0 124H320M80 0V140M130 0V140M180 0V140M230 0V140M280 0V140" />
        <path className="qm-sample-axes" d="M0 140H320M30 0V156" />
        <path className="qm-sample-guides" d="M30 42H180V140" />
        <path className="qm-sample-line" d="M30 126L255 0" />
        <circle cx="180" cy="42" r="4" />
        <text x="12" y="47">7</text>
        <text x="176" y="156">2</text>
        <text x="190" y="56">f(2) = 7</text>
      </svg>
      <p className="qm-sample-verdict">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <circle cx="10" cy="10" r="9.2" />
          <path d="M5.8 10.3l2.9 2.9 5.6-6" />
        </svg>
        {m.correct}
      </p>
      <div className="qm-sample-solution">
        <p>{m.solution}</p>
        <Maths tex="3 \cdot 2 + 1 = 7" />
      </div>
    </div>
  );
}
