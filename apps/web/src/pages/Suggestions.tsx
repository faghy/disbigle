import { useTranslation } from 'react-i18next';
import { FeedHeader, FeedSection } from '../components/FeedSection.tsx';
import { UserPlusIcon } from '../components/icons.tsx';
import { SuggestionList } from '../components/WhoToFollow.tsx';

/** "Who to follow": every suggestion, with a follow button each. */
export function SuggestionsPage() {
  const { t } = useTranslation();
  return (
    <>
      <FeedHeader
        title={t('suggestions.title')}
        description={t('suggestions.intro')}
        icon={UserPlusIcon}
      />
      <FeedSection>
        <div className="p-2">
          <SuggestionList />
        </div>
      </FeedSection>
    </>
  );
}
