import { renderMarkdown } from '@qmath/render';
import { describe, expect, it } from 'vitest';
import { matrixMarkdown } from './answer-rules';

describe('matrixMarkdown', () => {
  it('draws the cells that it can read as maths, and shows the others as typed', () => {
    expect(matrixMarkdown('-1/2; 2*sqrt(3) | x^2; 1,5')).toBe('$$\\begin{pmatrix}-\\frac{1}{2} & 2\\cdot \\sqrt{3} \\\\ x^{2} & 1{,}5\\end{pmatrix}$$');
    expect(matrixMarkdown('sin(x)+1|pi')).toBe('$$\\begin{pmatrix}\\texttt{sin(x)+1} \\\\ \\pi \\end{pmatrix}$$');
  });

  it.each(['1;2|3;4', '1;2|3', '', 'e^(2x);{a}|50%;$3', 'a\\b~c#d&e_f|1', '<b>x</b>|$$', 'pi^2;x²|2pi;xy'])('gives no error and no markup for %s', (key) => {
    const html = renderMarkdown(matrixMarkdown(key));
    expect(html).toContain('<mtable');
    expect(html).not.toMatch(/katex-error|<b>/);
  });
});
