import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Delta, PageHeader, StatTile, StatusBadge } from './ui';

const words = { up: 'Up', down: 'Down', flat: 'No change' };

describe('Delta', () => {
  it('renders arrow, word and number, and marks a bad rise as bad', () => {
    const html = renderToStaticMarkup(<Delta value={14} previous={10} better="down" words={words} />);
    expect(html).toContain('qa-delta-bad');
    expect(html).toContain('Up 40%');
    expect(html).toContain('aria-hidden="true">▲');
  });
});

describe('StatusBadge', () => {
  it('shows an icon and the label, not colour alone', () => {
    const html = renderToStaticMarkup(<StatusBadge tone="bad">Failed</StatusBadge>);
    expect(html).toContain('✕');
    expect(html).toContain('Failed');
    expect(html).toContain('qa-badge-bad');
  });
});

describe('StatTile', () => {
  it('shows label, value, unit, change and note', () => {
    const html = renderToStaticMarkup(<StatTile label="Response time" value="380" unit="ms" delta={<span>d</span>} note="faster" />);
    expect(html).toContain('Response time');
    expect(html).toContain('380');
    expect(html).toContain('ms');
    expect(html).toContain('faster');
  });

  it('leaves out the change row when there is no change to show', () => {
    expect(renderToStaticMarkup(<StatTile label="A" value="1" />)).not.toContain('qa-tile-change');
  });
});

describe('PageHeader', () => {
  it('puts the title in the one h1 and leaves out what it is not given', () => {
    const html = renderToStaticMarkup(<PageHeader title="Overview" />);
    expect(html).toContain('<h1>Overview</h1>');
    expect(html).not.toContain('qa-crumb');
    expect(html).not.toContain('qa-actions');
  });
});
