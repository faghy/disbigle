import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../api/errors.ts';
import { useCurrentUser } from '../api/queries.ts';
import { social } from '../api/social.ts';
import { useRelationships } from '../api/socialQueries.ts';
import { AccountRow } from './AccountList.tsx';
import { FollowButton } from './FollowButton.tsx';
import { CloseIcon } from './icons.tsx';
import { Alert, Card, LoadingState } from './ui.tsx';

/** How many suggestions the Home card shows before "Show more". */
const CARD_SIZE = 5;
const DISMISSED_KEY = 'disbigle-who-to-follow-dismissed';

export const suggestionsQueryKey = ['suggestions'] as const;

function useSuggestions() {
  const user = useCurrentUser();
  return useQuery({
    queryKey: suggestionsQueryKey,
    queryFn: () => social.followSuggestions(20),
    enabled: Boolean(user),
    // Following someone keeps them in the list (with "Following") until the next visit.
    staleTime: Number.POSITIVE_INFINITY,
  });
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/** The suggested accounts, each with a follow button. */
export function SuggestionList({ limit }: { limit?: number }) {
  const { t } = useTranslation();
  const suggestions = useSuggestions();
  const shown = (suggestions.data ?? []).slice(0, limit);
  useRelationships(shown.map((s) => s.account.id));
  if (suggestions.isPending) return <LoadingState label={t('common.loading')} />;
  if (suggestions.isError) return <Alert>{errorMessage(suggestions.error)}</Alert>;
  if (shown.length === 0)
    return <p className="px-2 py-6 text-center text-sm text-fg-muted">{t('suggestions.empty')}</p>;
  return (
    <ul aria-label={t('suggestions.title')}>
      {shown.map(({ account }) => (
        <li key={account.id}>
          <AccountRow
            account={account}
            actions={<FollowButton account={account} compact fetch={false} />}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * "Who to follow" on Home, so a new account doesn't start from an empty timeline. It can be
 * closed for good (on this browser); the full list stays on /suggestions.
 */
export function WhoToFollowCard() {
  const { t } = useTranslation();
  const suggestions = useSuggestions();
  const [dismissed, setDismissed] = useState(readDismissed);
  if (dismissed || !suggestions.data || suggestions.data.length === 0) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Private mode: closed for this page only.
    }
    setDismissed(true);
  };
  return (
    <Card aria-labelledby="who-to-follow" className="p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="who-to-follow" className="text-lg font-semibold">
            {t('suggestions.title')}
          </h2>
          <p className="mt-0.5 text-sm text-fg-muted">{t('suggestions.intro')}</p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t('suggestions.dismiss')}
          title={t('suggestions.dismiss')}
          className="-m-1 rounded-full p-1.5 text-fg-muted hover:bg-surface-muted hover:text-fg focus-ring"
        >
          <CloseIcon size={18} />
        </button>
      </div>
      <div className="-mx-2 mt-2">
        <SuggestionList limit={CARD_SIZE} />
      </div>
      {suggestions.data.length > CARD_SIZE && (
        <Link
          to="/suggestions"
          className="mt-2 inline-block rounded text-sm font-medium text-accent hover:underline focus-ring"
        >
          {t('suggestions.more')}
        </Link>
      )}
    </Card>
  );
}
