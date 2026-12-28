// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n/messages';
import { TryQuestion } from './try-question';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = getMessages('en').home.sample;
let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<TryQuestion m={m} question="Q" solution="S" signUpHref="/en/sign-up" />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const pick = (value: string) =>
  act(() => {
    host.querySelector<HTMLInputElement>(`input[value="${value}"]`)?.click();
  });
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name);
const press = (name: string) => act(() => void button(name)?.click());

describe('TryQuestion', () => {
  it('cannot be checked before an answer is chosen', () => {
    expect(button(m.check)?.getAttribute('aria-disabled')).toBe('true');
  });

  it('says why and keeps the solution closed after a wrong answer, and does not offer sign-up', () => {
    pick('6');
    press(m.check);
    expect(host.textContent).toContain(m.wrongTitle);
    expect(host.textContent).not.toContain(m.solution + ':');
    expect(host.querySelector('a')).toBeNull();
    press(m.showSolution);
    expect(host.textContent).toContain(m.solution + ':');
  });

  it('keeps the focus on the button after a wrong answer', () => {
    pick('6');
    act(() => button(m.check)?.focus());
    press(m.check);
    expect(document.activeElement).toBe(button(m.check));
  });

  it('asks for a different answer before checking again', () => {
    pick('6');
    press(m.check);
    expect(button(m.check)?.getAttribute('aria-disabled')).toBe('true');
  });

  it('lets a wrong answer be changed and checked again', () => {
    pick('6');
    press(m.check);
    pick('7');
    expect(host.textContent).not.toContain(m.wrongTitle);
    press(m.check);
    expect(host.textContent).toContain(m.correctTitle);
  });

  it('offers sign-up after the right answer, with the solution', () => {
    pick('7');
    press(m.check);
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/en/sign-up');
    expect(host.textContent).toContain(m.solution + ':');
  });
});
