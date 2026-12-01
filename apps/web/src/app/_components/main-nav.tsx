'use client';

import { Icon } from '../../features/ui/icon';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** Header tabs; the current section is highlighted (aria-current). */
const SIGNED_IN = [
  { href: '/campaigns', label: 'Campaigns', icon: 'swords' },
  { href: '/characters', label: 'Characters', icon: 'shield' },
  { href: '/profile', label: 'Account', icon: 'settings' },
] as const;
const SIGNED_OUT = [
  { href: '/login', label: 'Sign in', icon: '' },
  { href: '/register', label: 'Create account', icon: '' },
] as const;

export function MainNav({ signedIn }: { signedIn: boolean }) {
  const path = usePathname() ?? '/';
  const links = signedIn ? SIGNED_IN : SIGNED_OUT;
  // A campaign's own pages (its characters too) count as "Campaigns".
  const isActive = (href: string) => path === href || path.startsWith(`${href}/`);
  return (
    <ul className="nav-tabs">
      {links.map((l) => (
        <li key={l.href}>
          <Link
            href={l.href}
            className={`nav-tab${l.href === '/register' ? ' nav-tab-primary' : ''}`}
            aria-current={isActive(l.href) ? 'page' : undefined}
          >
            {l.icon && (
              <span className="nav-icon" aria-hidden="true">
                <Icon name={l.icon} />
              </span>
            )}
            {l.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
