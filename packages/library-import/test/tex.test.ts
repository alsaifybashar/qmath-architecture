import { expect, it } from 'vitest';
import { checkTex, macrosOf, readable } from '../src/tex.js';

it('turns the macro block of a page into KaTeX macros', () => {
  const macros = macrosOf(
    '\\newcommand{\\two}[2]{\\left[\\begin{array}{r}#1 \\\\ #2\n\\end{array}\\right]}\n\\newcommand{\\row}{\\text{Row}}\\renewcommand{\\row}{\\text{R}}\\newcommand{\\gray}[1]{\\color{gray}{#1}}\n\\newcommand{\\lt}{<}\\definecolor{fillinmathshade}{gray}{0.9}\n\\newcommand{\\fillinmath}[1]{\\colorbox{x}{#1}}',
  );
  expect(macros).toEqual({ '\\two': '\\left[\\begin{array}{r}#1 \\\\ #2 \\end{array}\\right]', '\\row': '\\text{R}', '\\gray': '\\textcolor{gray}{#1}', '\\lt': '<' });
  expect(() => checkTex('\\two{\\gray{1}}{2} \\lt \\row', true, macros)).not.toThrow();
});

it('reads the macros of a book written in LaTeX', () => {
  const macros = macrosOf('\\require{cancel}\\newcommand{\\unit}[2][\\!\\!]{#1 \\mathrm{#2}}\\newcommand{\\noalign}[1]{}', { '\\noalign': '\\@secondoftwo{#1}{}' });
  expect(macros).toEqual({ '\\unit': '\\!\\! \\mathrm{#1}', '\\noalign': '\\@secondoftwo{#1}{}' });
  expect(() => checkTex('\\unit{m} \\noalign{x}', false, macros)).not.toThrow();
});

it.each(['\\newcommand{\\x}[2]{#1}', '\\newcommand{\\x}{', '\\let\\x=y'])('refuses the macro %s', (block) => {
  expect(() => macrosOf(block)).toThrow();
});

it('reads a formula of a title as text, or stops', () => {
  expect([readable('2\\times2'), readable('\\real^3'), readable('W^\\perp'), readable('YC_bC_r')]).toEqual(['2×2', 'ℝ³', 'W⊥', 'YCbCr']);
  expect(
    ['\\vvec=\\twovec32\\text{.}', 'h(x) = -\\frac13 x\\text{.}', '\\len{\\bvec-A\\xhat}^2', '\\coords{\\xvec_k}{\\bcal}', '\\laspan{\\evec_1,\\evec_2}\\text{.}', '|\\lambda_1|\\gt 1 \\gt |\\lambda_2|', 'a\\pm bi', '-45^\\circ', 'A=QDQ^T', '\\dtil_j', '\\lambda\\vvec', 'x = \\frac12\\text{.}', '\\frac12\\lambda'].map(readable),
  ).toEqual(['v=(3, 2).', 'h(x) = −(1/3)x.', '|b−Ax\u0302|²', '{xk}B', 'Span{e₁,e₂}.', '|λ₁| > 1 > |λ₂|', 'a ± bi', '−45°', 'A=QDQᵀ', 'd\u0303j', 'λv', 'x = 1/2.', '(1/2)λ']);
  expect(['x^{10}', 'x_{12}', '\\frac{1}{2}', 'P(t) = 212-148e^{-0.05t}\\text{.}', '\\int_0^1 (1-x^2) \\ dx', 'm = \\frac{s(b)-s(a)}{b-a}\\text{.}', 'b \\to \\infty'].map(readable)).toEqual(['x^(10)', 'x₁₂', '1/2', 'P(t) = 212−148e^(−0.05t).', '∫₀^1 (1−x²) dx', 'm = (s(b)−s(a))/(b−a).', 'b → ∞']);
  for (const tex of ['{\\xvec}', '\\mathbf{x}', 'x_{i,j}']) expect(() => readable(tex)).toThrow('No readable text');
  expect(readable('\\frac{dx}{dt} + x = 2 \\cos t')).toBe('dx/dt + x = 2 cos t');
});
