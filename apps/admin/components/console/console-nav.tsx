'use client';

import { usePathname } from 'next/navigation';

export interface NavGroup {
  key: string;
  label: string;
  items: { href: string; text: string }[];
}

export function ConsoleNav({ label, groups }: { label: string; groups: NavGroup[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="qa-nav">
      {groups.map((group) => (
        <div key={group.key} className="qa-nav-group">
          {group.label === '' ? null : <p className="qa-nav-label">{group.label}</p>}
          <ul>
            {group.items.map(({ href, text }) => (
              <li key={href}>
                <a href={href} aria-current={pathname === href || pathname.startsWith(`${href}/`) ? 'page' : undefined}>
                  {text}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
