'use client';

import { usePathname } from 'next/navigation';

export function ConsoleNav({ label, items }: { label: string; items: { href: string; text: string }[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="qa-nav">
      <ul>
        {items.map(({ href, text }) => (
          <li key={href}>
            <a href={href} aria-current={pathname === href || pathname.startsWith(`${href}/`) ? 'page' : undefined}>
              {text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
