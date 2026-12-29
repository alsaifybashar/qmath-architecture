import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { POSES, Pip } from './pip';

describe('Pip', () => {
  it('has no list without keys, which React warns about', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const pose of POSES) renderToStaticMarkup(<Pip pose={pose} />);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it.each(POSES)('draws the %s pose as decoration', (pose) => {
    const html = renderToStaticMarkup(<Pip pose={pose} />);
    expect(html).toContain(`data-pose="${pose}"`);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('<title');
  });

  it('keeps the proportions of the drawing', () => {
    expect(renderToStaticMarkup(<Pip size={240} />)).toContain('height="264"');
  });
});
