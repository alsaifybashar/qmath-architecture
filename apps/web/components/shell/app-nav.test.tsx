// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig, type ModuleStatuses } from './client-config';
import { shellMessages } from './messages';
import { ModuleStatusContext } from './module-status';

let pathname = '/en/courses';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('./unread', () => ({ watchUnread: (report: (n: number) => void) => (report(3), () => undefined) }));
vi.mock('../../features/island/focus/dock', () => ({ FocusDock: () => null }));
const { AppNav } = await import('./app-nav');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  pathname = '/en/courses';
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (statuses: ModuleStatuses = {}) =>
  act(() => root.render(<ModuleStatusContext value={{ statuses, settled: true }}><AppNav locale="en" messages={shellMessages('en')} /></ModuleStatusContext>));
const hrefs = (list: string) => [...host.querySelectorAll(`${list} a`)].map((a) => a.getAttribute('href')?.slice('/en/'.length));
const more = () => host.querySelector('button');

describe('AppNav', () => {
  it('has four tabs, with every other section and the account behind More', () => {
    render();
    expect(hrefs('.qm-nav-tabs')).toEqual(['dashboard', 'courses', 'library', 'exams']);
    expect(hrefs('#qm-nav-rest')).toEqual(['island', 'planner', 'tutor', 'inbox', 'account']);
    expect(more()?.getAttribute('popovertarget')).toBe('qm-nav-rest');
    expect(host.querySelector('#qm-nav-rest')?.getAttribute('popover')).toBe('auto');
  });

  it.each(['/en/library', '/en/library/b', '/en/library/b/s'])('marks the library as current on %s', (at) => {
    pathname = at;
    render();
    expect([...host.querySelectorAll('a[aria-current]')].map((a) => a.getAttribute('href'))).toEqual(['/en/library']);
  });

  it('fills the tabs with the next sections when one is off', () => {
    render({ exams: { available: false, off: true }, gamification: { available: false, off: true } });
    expect(hrefs('.qm-nav-tabs')).toEqual(['dashboard', 'courses', 'library', 'planner']);
    expect(hrefs('#qm-nav-rest')).toEqual(['tutor', 'inbox', 'account']);
  });

  it.each([{ enabled: false }, { maintenance: true }])('keeps a plain dashboard entry when adaptive is %o', (adaptive) => {
    render(parseClientConfig({ modules: { adaptive } }));
    expect(hrefs('.qm-nav-tabs')).toEqual(['dashboard', 'courses', 'library', 'exams']);
    expect(host.querySelector('.qm-badge')).toBeNull();
  });

  it('shows the unread count on More only while the notifications are behind it', () => {
    render();
    expect(more()?.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('unread: 3');
    const off = { available: false, off: true } as const;
    render({ gamification: off, exams: off, planner: off, tutor: off });
    expect(hrefs('.qm-nav-tabs')).toContain('inbox');
    expect(more()?.querySelector('[role=img]')).toBeNull();
  });

  it('marks More as current on the pages behind it', () => {
    render();
    expect(more()?.hasAttribute('aria-current')).toBe(false);
    pathname = '/en/account';
    render();
    expect(more()?.getAttribute('aria-current')).toBe('true');
    expect(host.querySelectorAll('a[aria-current]')).toHaveLength(1);
  });

  it('has links that work in a browser without popover', () => {
    render();
    const list = host.querySelector('#qm-nav-rest') as HTMLElement;
    Object.defineProperty(list, 'hidePopover', { value: undefined });
    const error = vi.fn();
    window.addEventListener('error', error);
    list.addEventListener('click', (e) => e.preventDefault());
    act(() => list.querySelector('a')?.click());
    window.removeEventListener('error', error);
    expect(error).not.toHaveBeenCalled();
  });

  it('closes the panel when the focus moves on to the page, not between More and its items', () => {
    render();
    const list = host.querySelector('#qm-nav-rest') as HTMLElement;
    list.hidePopover = vi.fn();
    const [first, last] = [list.querySelector('a'), [...list.querySelectorAll('a')].at(-1)];
    act(() => (more()?.focus(), first?.focus(), last?.focus(), more()?.focus(), first?.focus()));
    expect(list.hidePopover).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLElement>('.qm-nav-tabs a')?.focus());
    expect(list.hidePopover).toHaveBeenCalled();
  });

  it('closes the panel when a link in it is followed', () => {
    render();
    const list = host.querySelector('#qm-nav-rest') as HTMLElement;
    list.hidePopover = vi.fn();
    list.addEventListener('click', (e) => e.preventDefault());
    act(() => list.querySelector('a')?.click());
    expect(list.hidePopover).toHaveBeenCalled();
  });

  it('closes the panel at the width where the sidebar starts in shell.css', () => {
    const asked = vi.spyOn(window, 'matchMedia');
    render();
    const css = readFileSync(`${import.meta.dirname}/shell.css`, 'utf8');
    const sidebar = /@media (\(min-width: [\d.]+rem\)) \{[^@]*--qm-rail:/.exec(css)?.[1];
    expect(sidebar).toBeDefined();
    expect(asked.mock.calls).toEqual([[sidebar]]);
    asked.mockRestore();
  });
});
