import type { SuggestedAccountSetting } from '@disbigle/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { admin, adminKeys, type InstanceSettings, type RegistrationMode } from '../../api/admin.ts';
import { errorMessage, type FieldErrors, fieldErrorsFrom } from '../../api/errors.ts';
import { queryKeys } from '../../api/queries.ts';
import { ConfirmDialog } from '../../components/Dialog.tsx';
import { ArrowUpIcon, CloseIcon } from '../../components/icons.tsx';
import {
  Alert,
  Button,
  Card,
  cx,
  LoadingState,
  TextAreaField,
  TextField,
} from '../../components/ui.tsx';
import { useFocusFirstError } from '../../lib/forms.ts';
import { type Language, languages } from '../../lib/i18n.ts';

export const MAX_RULES = 30;
export const MAX_RULE_LENGTH = 500;
const modes: RegistrationMode[] = ['open', 'approval', 'invite', 'closed'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function InstanceSettingsPage() {
  const { t } = useTranslation();
  const settings = useQuery({ queryKey: adminKeys.settings, queryFn: admin.settings });
  if (settings.isPending) return <LoadingState label={t('common.loading')} />;
  if (settings.isError) return <Alert>{errorMessage(settings.error)}</Alert>;
  return (
    <>
      <SettingsForm initial={settings.data} />
      <WelcomeForAll account={settings.data.welcomeAccount} />
    </>
  );
}

/** For people who joined before the welcome account was chosen: they start following it. */
function WelcomeForAll({ account }: { account: string }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const run = useMutation({
    mutationFn: admin.followWelcomeForAll,
    onSuccess: () => setConfirming(false),
  });
  if (!account) return null;
  return (
    <Card className="mt-4 space-y-3">
      <div>
        <h2 className="font-semibold">{t('admin.instance.welcomeForAll')}</h2>
        <p className="text-sm text-fg-muted">
          {t('admin.instance.welcomeForAllHint', { account })}
        </p>
      </div>
      <p role="status" className="text-sm text-success empty:hidden">
        {run.data ? t('admin.instance.welcomeForAllDone', { count: run.data.added, account }) : ''}
      </p>
      <Alert>{run.error ? errorMessage(run.error) : null}</Alert>
      <Button variant="secondary" onClick={() => setConfirming(true)}>
        {t('admin.instance.welcomeForAllButton', { account })}
      </Button>
      {confirming && (
        <ConfirmDialog
          title={t('admin.instance.welcomeForAllTitle', { account })}
          description={t('admin.instance.welcomeForAllDescription', { account })}
          confirmLabel={t('admin.instance.welcomeForAllConfirm')}
          danger={false}
          pending={run.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => run.mutate()}
        />
      )}
    </Card>
  );
}

let ruleKey = 0;
const withKey = (text: string) => {
  ruleKey += 1;
  return { key: ruleKey, text };
};

/** Donation pages the instance can list; the server checks the same. */
const MAX_DONATION_LINKS = 4;
const HTTPS_URL = /^https:\/\/[^\s/]+\.[^\s]+$/i;
const linesOf = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** "Who to follow" suggestions the admins can set; the server checks the same. */
const MAX_SUGGESTED_ACCOUNTS = 50;
const ACCT = /^@?[A-Za-z0-9_.-]+(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})?$/;

/** `alice@mastodon.social it en` → the address and its languages; null when not valid. */
function parseSuggestion(line: string): SuggestedAccountSetting | null {
  const [acct = '', ...rest] = line.split(/[\s,]+/).filter(Boolean);
  if (!ACCT.test(acct)) return null;
  const wanted = rest.map((word) => word.toLowerCase());
  if (wanted.some((word) => !(languages as readonly string[]).includes(word))) return null;
  return { acct: acct.replace(/^@/, ''), languages: [...new Set(wanted)] as Language[] };
}

const suggestionLine = (s: SuggestedAccountSetting) => [s.acct, ...s.languages].join(' ');

function SettingsForm({ initial }: { initial: InstanceSettings }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const ids = { mode: useId(), rules: useId() };
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [registrationMode, setMode] = useState<RegistrationMode>(initial.registrationMode);
  const [rules, setRules] = useState(() => initial.rules.map(withKey));
  const [contactEmail, setContactEmail] = useState(initial.contactEmail);
  const [donationLinks, setDonationLinks] = useState((initial.donationLinks ?? []).join('\n'));
  const [suggestedAccounts, setSuggestedAccounts] = useState(
    (initial.suggestedAccounts ?? []).map(suggestionLine).join('\n'),
  );
  const [welcomeAccount, setWelcomeAccount] = useState(initial.welcomeAccount ?? '');
  const [welcomeAspect, setWelcomeAspect] = useState(initial.welcomeAspect ?? '');
  const [welcomeMessage, setWelcomeMessage] = useState(initial.welcomeMessage ?? '');
  const [welcomeFollowBack, setWelcomeFollowBack] = useState(initial.welcomeFollowBack ?? true);
  const [welcomeMessages, setWelcomeMessages] = useState<Partial<Record<Language, string>>>(
    initial.welcomeMessages ?? {},
  );
  // Which version of the welcome message is being edited: '' is the one for every language.
  const [messageLanguage, setMessageLanguage] = useState<Language | ''>('');
  const messageLanguageId = useId();
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  useFocusFirstError(formRef, clientErrors);

  const save = useMutation({
    mutationFn: admin.updateSettings,
    onSuccess: (saved) => {
      queryClient.setQueryData(adminKeys.settings, saved);
      setRules(saved.rules.map(withKey));
      // Registration page, landing and about read the public instance info.
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance });
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found: FieldErrors = {};
    if (!title.trim()) found.title = t('validation.required');
    if (contactEmail.trim() && !EMAIL.test(contactEmail.trim()))
      found.contactEmail = t('validation.fields.email');
    const links = linesOf(donationLinks);
    if (links.length > MAX_DONATION_LINKS)
      found.donationLinks = t('admin.instance.donationLinksTooMany', { max: MAX_DONATION_LINKS });
    else if (links.some((link) => !HTTPS_URL.test(link)))
      found.donationLinks = t('admin.instance.donationLinksInvalid');
    const suggestions = linesOf(suggestedAccounts).map(parseSuggestion);
    if (suggestions.length > MAX_SUGGESTED_ACCOUNTS)
      found.suggestedAccounts = t('admin.instance.suggestedAccountsTooMany');
    else if (suggestions.some((s) => s === null))
      found.suggestedAccounts = t('admin.instance.suggestedAccountsInvalid');
    setClientErrors(found);
    if (Object.keys(found).length > 0) {
      save.reset();
      return;
    }
    save.mutate({
      title: title.trim(),
      description: description.trim(),
      registrationMode,
      // Empty rules are dropped rather than rejected.
      rules: rules.map((rule) => rule.text.trim()).filter(Boolean),
      contactEmail: contactEmail.trim(),
      donationLinks: linesOf(donationLinks),
      suggestedAccounts: suggestions.filter((s) => s !== null),
      welcomeAccount: welcomeAccount.trim().replace(/^@/, ''),
      welcomeAspect: welcomeAspect.trim(),
      welcomeMessage: welcomeMessage.trim(),
      welcomeFollowBack,
      welcomeMessages: Object.fromEntries(
        Object.entries(welcomeMessages)
          .map(([language, text]) => [language, (text ?? '').trim()])
          .filter(([, text]) => text),
      ),
    });
  };

  const errors = { ...fieldErrorsFrom(save.error), ...clientErrors };
  const move = (index: number, delta: number) =>
    setRules((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      if (item) next.splice(index + delta, 0, item);
      return next;
    });
  const iconButton =
    'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-fg-muted hover:bg-surface-muted hover:text-fg focus-ring disabled:invisible';

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-4">
      <Card className="space-y-4">
        <TextField
          label={t('admin.instance.title')}
          maxLength={100}
          required
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          error={errors.title}
        />
        <TextAreaField
          label={t('admin.instance.description')}
          hint={t('admin.instance.descriptionHint')}
          rows={3}
          maxLength={2000}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          error={errors.description}
        />
        <TextField
          label={t('admin.instance.contactEmail')}
          hint={t('admin.instance.contactHint')}
          type="email"
          autoComplete="email"
          value={contactEmail}
          onChange={(event) => setContactEmail(event.target.value)}
          error={errors.contactEmail}
        />
        <TextAreaField
          label={t('admin.instance.donationLinks')}
          hint={t('admin.instance.donationLinksHint', { max: MAX_DONATION_LINKS })}
          rows={2}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://liberapay.com/…"
          value={donationLinks}
          onChange={(event) => setDonationLinks(event.target.value)}
          error={errors.donationLinks}
        />
      </Card>

      <Card>
        <fieldset className="space-y-2">
          <legend className="mb-2 font-semibold">{t('admin.instance.registration')}</legend>
          {modes.map((mode) => (
            <label
              key={mode}
              className={cx(
                'flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5',
                registrationMode === mode ? 'border-accent/60 bg-accent-soft/50' : 'border-border',
              )}
            >
              <input
                type="radio"
                name={ids.mode}
                value={mode}
                checked={registrationMode === mode}
                onChange={() => setMode(mode)}
                className="mt-1 size-4 accent-accent"
              />
              <span>
                <span className="block text-sm font-medium">
                  {t(`admin.instance.modes.${mode}.label`)}
                </span>
                <span className="block text-xs text-fg-muted">
                  {t(`admin.instance.modes.${mode}.description`)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      </Card>

      <Card className="space-y-4">
        <div>
          <h2 className="font-semibold">{t('admin.instance.welcome')}</h2>
          <p className="text-sm text-fg-muted">{t('admin.instance.welcomeHint')}</p>
        </div>
        <TextField
          label={t('admin.instance.welcomeAccount')}
          hint={t('admin.instance.welcomeAccountHint')}
          maxLength={30}
          autoCapitalize="none"
          spellCheck={false}
          value={welcomeAccount}
          onChange={(event) => setWelcomeAccount(event.target.value)}
          error={errors.welcomeAccount}
        />
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-accent"
            checked={welcomeFollowBack}
            onChange={(event) => setWelcomeFollowBack(event.target.checked)}
          />
          <span>
            <span className="font-medium">{t('admin.instance.welcomeFollowBack')}</span>
            <span className="block text-fg-muted">{t('admin.instance.welcomeFollowBackHint')}</span>
          </span>
        </label>
        {welcomeFollowBack && (
          <TextField
            label={t('admin.instance.welcomeAspect')}
            hint={t('admin.instance.welcomeAspectHint')}
            maxLength={100}
            value={welcomeAspect}
            onChange={(event) => setWelcomeAspect(event.target.value)}
            error={errors.welcomeAspect}
          />
        )}
        <div className="space-y-1">
          <label htmlFor={messageLanguageId} className="block text-sm font-medium">
            {t('admin.instance.welcomeMessageLanguage')}
          </label>
          <select
            id={messageLanguageId}
            className="input-base"
            value={messageLanguage}
            onChange={(event) => setMessageLanguage(event.target.value as Language | '')}
          >
            <option value="">{t('admin.instance.welcomeMessageEvery')}</option>
            {languages.map((language) => (
              <option key={language} value={language}>
                {t(`languages.${language}`)}
                {welcomeMessages[language]?.trim() ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </div>
        <TextAreaField
          label={
            messageLanguage
              ? t('admin.instance.welcomeMessageIn', {
                  language: t(`languages.${messageLanguage}`),
                })
              : t('admin.instance.welcomeMessage')
          }
          hint={
            messageLanguage
              ? t('admin.instance.welcomeMessageInHint')
              : t('admin.instance.welcomeMessageHint')
          }
          rows={8}
          maxLength={5000}
          value={messageLanguage ? (welcomeMessages[messageLanguage] ?? '') : welcomeMessage}
          onChange={(event) => {
            const text = event.target.value;
            if (messageLanguage)
              setWelcomeMessages((current) => ({ ...current, [messageLanguage]: text }));
            else setWelcomeMessage(text);
          }}
          error={errors.welcomeMessage}
        />
        <TextAreaField
          label={t('admin.instance.suggestedAccounts')}
          hint={t('admin.instance.suggestedAccountsHint')}
          rows={4}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="alice@mastodon.social it en"
          value={suggestedAccounts}
          onChange={(event) => setSuggestedAccounts(event.target.value)}
          error={errors.suggestedAccounts}
        />
      </Card>

      <Card aria-labelledby={ids.rules} className="space-y-3">
        <div>
          <h2 id={ids.rules} className="font-semibold">
            {t('admin.instance.rules')}
          </h2>
          <p className="text-sm text-fg-muted">
            {t('admin.instance.rulesHint', { max: MAX_RULES })}
          </p>
        </div>
        {rules.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('admin.instance.noRules')}</p>
        ) : (
          <ol className="space-y-2">
            {rules.map((rule, index) => {
              const id = `${ids.rules}-${rule.key}`;
              const error = errors[`rules.${index}`];
              return (
                <li key={rule.key} className="flex items-start gap-2">
                  <span className="mt-2.5 w-6 shrink-0 text-right text-sm font-semibold text-fg-muted">
                    {index + 1}.
                  </span>
                  <div className="min-w-0 flex-1">
                    <label htmlFor={id} className="sr-only">
                      {t('admin.instance.rule', { number: index + 1 })}
                    </label>
                    <textarea
                      id={id}
                      rows={2}
                      maxLength={MAX_RULE_LENGTH}
                      value={rule.text}
                      aria-invalid={error ? true : undefined}
                      onChange={(event) =>
                        setRules((list) =>
                          list.map((r) =>
                            r.key === rule.key ? { ...r, text: event.target.value } : r,
                          ),
                        )
                      }
                      className="input-base resize-y"
                    />
                    {error && <p className="mt-1 text-sm text-danger">{error}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col">
                    <button
                      type="button"
                      className={iconButton}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={t('admin.instance.moveUp', { number: index + 1 })}
                    >
                      <ArrowUpIcon size={16} />
                    </button>
                    <button
                      type="button"
                      className={iconButton}
                      disabled={index === rules.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={t('admin.instance.moveDown', { number: index + 1 })}
                    >
                      <ArrowUpIcon size={16} className="rotate-180" />
                    </button>
                  </div>
                  <button
                    type="button"
                    className={iconButton}
                    onClick={() => setRules((list) => list.filter((r) => r.key !== rule.key))}
                    aria-label={t('admin.instance.removeRule', { number: index + 1 })}
                  >
                    <CloseIcon size={16} />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        <Button
          variant="secondary"
          disabled={rules.length >= MAX_RULES}
          onClick={() => setRules((list) => [...list, withKey('')])}
        >
          {t('admin.instance.addRule')}
        </Button>
      </Card>

      <div className="space-y-3">
        <Alert>
          {save.error && Object.keys(fieldErrorsFrom(save.error)).length === 0
            ? errorMessage(save.error)
            : null}
        </Alert>
        <Alert tone="success">{save.isSuccess ? t('settings.saved') : null}</Alert>
        <Button type="submit" loading={save.isPending}>
          {t('settings.save')}
        </Button>
      </div>
    </form>
  );
}
