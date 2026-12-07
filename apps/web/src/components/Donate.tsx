import { useTranslation } from 'react-i18next';
import { HeartIcon } from './icons.tsx';
import { buttonClass, cx } from './ui.tsx';

/** Names of the donation services people know, by their address. */
const SERVICES: [RegExp, string][] = [
  [/(^|\.)liberapay\.com$/i, 'Liberapay'],
  [/(^|\.)paypal\.(com|me)$/i, 'PayPal'],
  [/(^|\.)ko-fi\.com$/i, 'Ko-fi'],
  [/(^|\.)opencollective\.com$/i, 'Open Collective'],
  [/(^|\.)patreon\.com$/i, 'Patreon'],
  [/(^|\.)buymeacoffee\.com$/i, 'Buy Me a Coffee'],
  [/^github\.com$/i, 'GitHub Sponsors'],
];

/** "Liberapay", "PayPal"…, or the site's address for others. */
export function donationServiceName(link: string): string {
  let host: string;
  try {
    host = new URL(link).hostname;
  } catch {
    return link;
  }
  return SERVICES.find(([pattern]) => pattern.test(host))?.[1] ?? host.replace(/^www\./, '');
}

/** A button for each donation page of the server; nothing when it has none. */
export function DonateButtons({
  links,
  className,
  small = false,
}: {
  links: string[] | undefined;
  className?: string;
  small?: boolean;
}) {
  const { t } = useTranslation();
  if (!links || links.length === 0) return null;
  return (
    <div className={cx('flex flex-wrap gap-2', className)}>
      {links.map((link) => {
        const service = donationServiceName(link);
        return (
          <a
            key={link}
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass(
              'secondary',
              cx('gap-1.5', small && 'min-h-9 px-3 py-1 text-sm'),
            )}
          >
            <HeartIcon size={small ? 16 : 18} className="text-accent" />
            {links.length === 1 ? t('donate.button') : t('donate.with', { service })}
          </a>
        );
      })}
    </div>
  );
}
