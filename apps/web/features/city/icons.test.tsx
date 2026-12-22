import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BUILDING_TYPES } from './api';
import { BuildingIcon } from './icons';

it('draws a different icon for every building type, and a fallback for an unknown one', () => {
  const drawn = [...BUILDING_TYPES, 'observatory'].map((type) => renderToStaticMarkup(<BuildingIcon type={type} />));
  expect(new Set(drawn).size).toBe(BUILDING_TYPES.length + 1);
  for (const svg of drawn) expect(svg).toMatch(/aria-hidden="true".*<path d="M/);
});
