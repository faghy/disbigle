import type { Account, MediaAttachment, Mention, Status } from '@disbigle/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import {
  createContext,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { findCachedStatus, shownStatus, socialKeys, updateStatusEverywhere } from '../api/cache.ts';
import { ApiError } from '../api/client.ts';
import { errorMessage } from '../api/errors.ts';
import { type ToggleKind, useDeleteStatus, useToggleStatus } from '../api/mutations.ts';
import { useCurrentUser, useInstance } from '../api/queries.ts';
import { social } from '../api/social.ts';
import { useAspects, useHidePost, useHideTag, useUnhideTag } from '../api/socialQueries.ts';
import { useDismiss } from '../lib/dismiss.ts';
import { fullDateTime, relativeTime } from '../lib/time.ts';
import { audienceIcons, audienceOf, canReshare } from '../lib/visibility.tsx';
import { firstYouTubeLink } from '../lib/youtube.ts';
import { Avatar } from './Avatar.tsx';
import { Composer } from './Composer.tsx';
import { ConfirmDialog } from './Dialog.tsx';
import { EditStatusForm } from './EditStatusForm.tsx';
import { type InteractionKind, InteractionsDialog } from './Interactions.tsx';
import {
  BookmarkIcon,
  EyeOffIcon,
  GroupIcon,
  HeartIcon,
  HugIcon,
  MoreIcon,
  PinIcon,
  ReplyIcon,
  ReshareIcon,
  WarningIcon,
} from './icons.tsx';
import { Lightbox } from './Lightbox.tsx';
import { LinkCard } from './LinkCard.tsx';
import { LongText } from './LongText.tsx';
import { PollView } from './PollView.tsx';
import { ReportDialog } from './ReportDialog.tsx';
import { ShareToGroupDialog } from './ShareToGroupDialog.tsx';
import { Alert, cx } from './ui.tsx';
import { YouTubePreview } from './YouTubePreview.tsx';

/** Path of a post page inside the app. */
export const statusPath = (status: Status) => ({
  to: '/@{$username}/$statusId' as const,
  params: { username: status.account.acct, statusId: status.id },
});

/** Path of a profile page inside the app; remote accounts use their full `user@domain`. */
export const profilePath = (account: Pick<Account, 'acct'>) => ({
  to: '/@{$username}' as const,
  params: { username: account.acct },
});

/** Links to a profile inside the app, for local and remote accounts alike. */
export function AccountLink({
  account,
  className,
  children,
  onClick,
  title,
}: {
  account: Account;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
  title?: string;
}) {
  return (
    <Link {...profilePath(account)} className={className} onClick={onClick} title={title}>
      {children}
    </Link>
  );
}

export const displayName = (account: Account) => account.displayName || account.username;

const INTERNAL_PATH = /^\/(@[A-Za-z0-9_]{1,30}(\/[0-9a-f-]{36})?|tags\/[^/?#]+)\/?$/;

/** Normalises a URL for comparison (no trailing slash, no fragment). */
const sameUrl = (a: string, b: string) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '');
  } catch {
    return false;
  }
};

/**
 * Post HTML, sanitised by the server. Links to profiles, posts and tags of this server
 * open inside the app, and so do mentions of remote people (their profile page here).
 */
export function StatusContent({
  html,
  mentions = [],
  className,
}: {
  html: string;
  mentions?: Mention[];
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const mentionsRef = useRef(mentions);
  mentionsRef.current = mentions;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest('a');
      if (!anchor) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      const mention = anchor.classList.contains('mention')
        ? mentionsRef.current.find((m) => m.url && sameUrl(m.url, url.href))
        : undefined;
      if (mention) {
        event.preventDefault();
        router.history.push(`/@${mention.acct}`);
        return;
      }
      if (url.origin !== window.location.origin) {
        // Links to other sites open in a new tab, also in posts stored before they said so.
        if (anchor.target !== '_blank' && /^https?:$/.test(url.protocol)) {
          event.preventDefault();
          window.open(url.href, '_blank', 'noopener,noreferrer');
        }
        return;
      }
      if (!INTERNAL_PATH.test(url.pathname)) return;
      event.preventDefault();
      router.history.push(url.pathname);
    };
    element.addEventListener('click', onClick);
    return () => element.removeEventListener('click', onClick);
  }, [router]);

  return (
    <div
      ref={ref}
      className={cx('status-content break-words', className)}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: post HTML is sanitised by the server
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** The group whose page is open: its posts don't need to say where they are. */
export const CurrentGroupContext = createContext<string | null>(null);

/** "In <group>", linking to the group a post was written in. */
function GroupContext({ status }: { status: Status }) {
  const { t } = useTranslation();
  const current = useContext(CurrentGroupContext);
  if (!status.group || status.group.id === current) return null;
  return (
    <p className="mt-1 flex min-w-0 items-center gap-1 text-sm text-fg-muted">
      <GroupIcon size={14} className="shrink-0" />
      <Link
        to="/groups/$handle"
        params={{ handle: status.group.handle }}
        className="truncate rounded hover:text-accent hover:underline focus-ring"
      >
        {t('status.inGroup', { name: status.group.name })}
      </Link>
    </p>
  );
}

function VisibilityBadge({ status, isAuthor }: { status: Status; isAuthor: boolean }) {
  const { t } = useTranslation();
  const aspects = useAspects();
  // A group decides who reads its posts; the group line says which.
  if (status.group) return null;
  const audience = audienceOf(status);
  const Icon = audienceIcons[audience];
  const label = t(`visibility.${audience}.label`);
  let detail: string | null = null;
  if (status.visibility === 'limited') {
    const names =
      isAuthor && status.aspectIds && aspects.data
        ? aspects.data.filter((a) => status.aspectIds?.includes(a.id)).map((a) => a.name)
        : [];
    detail = names.length > 0 ? names.join(', ') : t('status.sharedWithAspects');
  }
  return (
    <span
      className={cx(
        'inline-flex min-w-0 items-center gap-1 text-xs',
        status.visibility === 'limited' ? 'text-accent' : 'text-fg-muted',
      )}
      title={detail ?? label}
    >
      <Icon size={14} />
      {detail ? (
        <span className="truncate">{detail}</span>
      ) : (
        <span className="sr-only">{label}</span>
      )}
    </span>
  );
}

/** Local previews are at most this many pixels on their longest side (see core/media/upload.ts). */
const PREVIEW_SIDE = 640;

function singleImageSrcSet(item: MediaAttachment): string | undefined {
  if (!item.previewUrl || item.previewUrl === item.url || !item.width || !item.height) return;
  const scale = Math.min(1, PREVIEW_SIDE / Math.max(item.width, item.height));
  return `${item.previewUrl} ${Math.round(item.width * scale)}w, ${item.url} ${item.width}w`;
}

export function MediaGrid({ media, sensitive }: { media: MediaAttachment[]; sensitive: boolean }) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(!sensitive);
  const [viewing, setViewing] = useState<number | null>(null);
  const images = media.filter((m) => m.type === 'image');
  const others = media.filter((m) => m.type !== 'image');

  return (
    <div className="relative mt-3">
      {!revealed && (
        <button
          type="button"
          onClick={() => setRevealed(true)}
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-xl bg-surface-muted/95 text-sm font-medium backdrop-blur-xl focus-ring"
        >
          <WarningIcon />
          <span>{t('status.media.sensitive')}</span>
          <span className="text-xs text-fg-muted">{t('status.media.reveal')}</span>
        </button>
      )}
      {images.length > 0 && (
        <div
          className={cx(
            'grid gap-1 overflow-hidden rounded-xl',
            images.length > 1 ? 'grid-cols-2' : 'grid-cols-1',
          )}
          aria-hidden={!revealed || undefined}
        >
          {images.map((item, index) => (
            <button
              key={item.id}
              type="button"
              tabIndex={revealed ? 0 : -1}
              className={cx(
                'relative block overflow-hidden bg-surface-muted focus-ring',
                images.length === 1 ? 'w-full' : 'aspect-video',
                images.length === 3 && index === 0 && 'row-span-2 aspect-auto',
              )}
              onClick={() => setViewing(index)}
              aria-label={
                item.description
                  ? t('status.media.openWithAlt', { alt: item.description })
                  : t('status.media.open')
              }
            >
              <img
                src={item.previewUrl ?? item.url}
                // A single image is shown whole and wide: the full file where the preview is too small.
                srcSet={images.length === 1 ? singleImageSrcSet(item) : undefined}
                sizes={images.length === 1 ? '(min-width: 64rem) 66vw, 100vw' : undefined}
                alt={item.description}
                loading="lazy"
                width={item.width ?? undefined}
                height={item.height ?? undefined}
                className={
                  images.length === 1
                    ? 'max-h-[32rem] w-full object-contain'
                    : 'size-full object-cover'
                }
              />
              {item.description && (
                <span className="absolute bottom-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  ALT
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {others.map((item) =>
        item.type === 'video' ? (
          // biome-ignore lint/a11y/useMediaCaption: user uploads have no caption tracks yet
          <video
            key={item.id}
            src={item.url}
            controls
            preload="metadata"
            aria-label={item.description || undefined}
            className="mt-1 max-h-[28rem] w-full rounded-xl bg-black"
          />
        ) : item.type === 'audio' ? (
          // biome-ignore lint/a11y/useMediaCaption: user uploads have no caption tracks yet
          <audio
            key={item.id}
            src={item.url}
            controls
            preload="metadata"
            aria-label={item.description || undefined}
            className="mt-1 w-full"
          />
        ) : (
          <a key={item.id} href={item.url} className="mt-1 block text-sm text-accent underline">
            {item.description || item.url}
          </a>
        ),
      )}
      {viewing !== null && (
        <Lightbox media={images} startIndex={viewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

function ActionButton({
  label,
  count,
  countLabel,
  active,
  activeClass,
  disabled,
  onClick,
  children,
  pressed,
  onCount,
}: {
  label: string;
  count?: number;
  /** Spoken with the count, e.g. "3 likes". */
  countLabel?: string;
  /** Makes the count a button of its own, e.g. to see who liked the post. */
  onCount?: () => void;
  active?: boolean;
  activeClass?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  pressed?: boolean;
}) {
  const { i18n } = useTranslation();
  const shown = count !== undefined && count > 0;
  // Room is short on phones: 1290 reads 1.3K (the spoken label keeps the exact number).
  const short = new Intl.NumberFormat(i18n.language, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(count ?? 0);
  const separate = shown && onCount !== undefined;
  const button = (
    <button
      type="button"
      aria-label={shown && countLabel && !separate ? `${label}, ${countLabel}` : label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex min-h-9 min-w-8 items-center justify-center gap-1 rounded-full px-1.5 text-sm transition-colors focus-ring sm:min-w-9 sm:gap-1.5 sm:px-2',
        'hover:bg-surface-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent',
        active && activeClass ? activeClass : 'text-fg-muted',
        separate && 'pr-1 sm:pr-1',
      )}
    >
      {children}
      {shown && !separate && (
        <span aria-hidden="true" className="min-w-3 text-left text-xs font-medium tabular-nums">
          {short}
        </span>
      )}
    </button>
  );
  if (!separate) return button;
  return (
    <span className="inline-flex items-center">
      {button}
      <button
        type="button"
        aria-haspopup="dialog"
        title={countLabel}
        onClick={onCount}
        className={cx(
          '-ml-1 inline-flex min-h-9 min-w-6 items-center justify-center rounded-full px-1 text-xs sm:min-w-7 sm:px-1.5 font-medium tabular-nums transition-colors focus-ring',
          'hover:bg-surface-muted hover:text-fg hover:underline underline-offset-2',
          active && activeClass ? activeClass : 'text-fg-muted',
        )}
      >
        <span className="sr-only">{countLabel}</span>
        <span aria-hidden="true">{short}</span>
      </button>
    </span>
  );
}

/**
 * Pin/unpin for your own public posts. The pinned list is fetched when the menu opens,
 * because timeline posts do not say whether they are pinned.
 */
function usePinToggle(status: Status, enabled: boolean) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const user = useCurrentUser();
  const accountId = status.account.id;
  const available =
    user?.account.id === accountId && status.account.local && canReshare(status.visibility);
  const pinnedList = useQuery({
    queryKey: socialKeys.pinned(accountId),
    queryFn: () => social.pinnedStatuses(accountId),
    enabled: enabled && available,
    staleTime: 60_000,
  });
  const pinned =
    Boolean(status.pinned) || Boolean(pinnedList.data?.some((s) => s.id === status.id));
  const change = useMutation({
    mutationFn: (pin: boolean) => social.statusAction(status.id, pin ? 'pin' : 'unpin'),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: socialKeys.pinned(accountId) });
      // Clear the marker on cards in the pinned list right away.
      if (pinned) updateStatusEverywhere(queryClient, status.id, (s) => ({ ...s, pinned: false }));
    },
  });
  const error = change.error
    ? change.error instanceof ApiError && change.error.code === 'bad_request'
      ? t('status.pinLimit')
      : errorMessage(change.error)
    : null;
  return {
    available,
    pinned,
    loading: change.isPending || (enabled && pinnedList.isPending),
    toggle: () => change.mutate(!pinned),
    error,
  };
}

/** What was just hidden from a card, shown in its place with "Undo". */
type HiddenNote = { kind: 'post' } | { kind: 'tag'; id: string; name: string };

function MoreMenu({
  status,
  isAuthor,
  signedIn,
  onEdit,
  onHidden,
}: {
  status: Status;
  isAuthor: boolean;
  signedIn: boolean;
  onEdit: () => void;
  onHidden: (note: HiddenNote) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const pin = usePinToggle(status, isAuthor && open);
  // Public posts, outside closed groups, can be shared into your groups.
  const shareable =
    signedIn &&
    canReshare(status.visibility) &&
    (!status.group || status.group.privacy === 'public');
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const router = useRouter();
  const remove = useDeleteStatus();
  const hidePost = useHidePost();
  const hideTag = useHideTag();
  const hideError = hidePost.error ?? hideTag.error;
  const me = useCurrentUser();
  // As on diaspora*, you may remove the replies others leave on your posts.
  const onYourPost = !isAuthor && !!me && status.inReplyToAccountId === me.account.id;
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, containerRef, buttonRef);

  const link = status.url ?? `${window.location.origin}/@${status.account.acct}/${status.id}`;
  const itemClass =
    'block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-surface-muted focus-ring';

  return (
    <div ref={containerRef} className="relative ml-auto">
      <button
        ref={buttonRef}
        type="button"
        aria-label={t('status.more')}
        title={t('status.more')}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex size-9 items-center justify-center rounded-full text-fg-muted hover:bg-surface-muted hover:text-fg focus-ring"
      >
        <MoreIcon />
      </button>
      <div
        id={menuId}
        hidden={!open}
        className="absolute right-0 bottom-full z-20 mb-1 w-52 sticker rounded-2xl bg-surface p-1.5"
      >
        <button
          type="button"
          className={itemClass}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? t('status.linkCopied') : t('status.copyLink')}
        </button>
        {!status.account.local && status.url && (
          <a href={status.url} target="_blank" rel="noopener noreferrer" className={itemClass}>
            {t('status.openOriginal')}
          </a>
        )}
        {shareable && (
          <button
            type="button"
            className={itemClass}
            onClick={() => {
              setOpen(false);
              setSharing(true);
            }}
          >
            {t('shareToGroup.menu')}
          </button>
        )}
        {isAuthor && status.account.local && (
          <button
            type="button"
            className={itemClass}
            onClick={() => {
              setOpen(false);
              onEdit();
            }}
          >
            {t('status.edit')}
          </button>
        )}
        {pin.available && (
          <button
            type="button"
            className={itemClass}
            disabled={pin.loading}
            onClick={() => {
              setOpen(false);
              pin.toggle();
            }}
          >
            {pin.pinned ? t('status.unpin') : t('status.pin')}
          </button>
        )}
        {(isAuthor || onYourPost) && (
          <button
            type="button"
            className={cx(itemClass, 'text-danger')}
            onClick={() => {
              setOpen(false);
              setConfirming(true);
            }}
          >
            {onYourPost ? t('status.removeReply') : t('status.delete')}
          </button>
        )}
        {signedIn && !isAuthor && (
          <button
            type="button"
            className={itemClass}
            onClick={() => {
              setOpen(false);
              hidePost.mutate(
                { statusId: status.id, hide: true },
                { onSuccess: () => onHidden({ kind: 'post' }) },
              );
            }}
          >
            {t('status.hide')}
          </button>
        )}
        {signedIn &&
          !isAuthor &&
          status.tags.slice(0, 3).map((tag) => (
            <button
              key={tag.name}
              type="button"
              className={itemClass}
              onClick={() => {
                setOpen(false);
                hideTag.mutate(
                  { name: tag.name, accountId: status.account.id, fromPost: true },
                  {
                    onSuccess: (hidden) =>
                      onHidden({ kind: 'tag', id: hidden.id, name: hidden.name }),
                  },
                );
              }}
            >
              {t('status.hideTagFrom', { tag: tag.name, name: displayName(status.account) })}
            </button>
          ))}
        {signedIn && !isAuthor && (
          <button
            type="button"
            className={cx(itemClass, 'text-danger')}
            onClick={() => {
              setOpen(false);
              setReporting(true);
            }}
          >
            {t('status.report', { acct: status.account.acct })}
          </button>
        )}
      </div>
      {hideError && (
        <p
          role="alert"
          className="absolute right-0 bottom-full mb-1 w-60 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger shadow"
        >
          {errorMessage(hideError)}
        </p>
      )}
      {pin.error && (
        <p
          role="alert"
          className="absolute right-0 bottom-full mb-1 w-60 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger shadow"
        >
          {pin.error}
        </p>
      )}
      {sharing && (
        <ShareToGroupDialog
          status={status}
          onClose={() => {
            setSharing(false);
            buttonRef.current?.focus();
          }}
        />
      )}
      {reporting && (
        <ReportDialog
          account={status.account}
          status={status}
          onClose={() => {
            setReporting(false);
            buttonRef.current?.focus();
          }}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title={onYourPost ? t('status.removeReplyTitle') : t('status.deleteTitle')}
          description={
            remove.error ? (
              <span className="text-danger">{errorMessage(remove.error)}</span>
            ) : onYourPost ? (
              t('status.removeReplyDescription')
            ) : (
              t('status.deleteDescription')
            )
          }
          confirmLabel={onYourPost ? t('status.removeReply') : t('status.delete')}
          pending={remove.isPending}
          onCancel={() => {
            setConfirming(false);
            remove.reset();
          }}
          onConfirm={() =>
            remove.mutate(status, {
              onSuccess: () => {
                setConfirming(false);
                // Leave the page of a post that no longer exists.
                if (router.state.location.pathname.endsWith(`/${status.id}`))
                  router.history.push('/');
              },
            })
          }
        />
      )}
    </div>
  );
}

/** "Replying to @user", linking to the post this one answers. */
function ReplyContext({ status }: { status: Status }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  if (!status.inReplyToId) return null;
  // The parent's author: the poster themselves, someone they mention, or a post we already
  // have in the cache (replies do not always mention whom they answer).
  const parentAuthor =
    status.inReplyToAccountId === status.account.id
      ? status.account
      : status.inReplyToAccountAcct
        ? { acct: status.inReplyToAccountAcct }
        : (status.mentions.find((mention) => mention.id === status.inReplyToAccountId) ??
          findCachedStatus(queryClient, status.inReplyToId)?.account);
  return (
    <p className="mt-1 flex min-w-0 items-center gap-1 text-sm text-fg-muted">
      <ReplyIcon size={14} className="shrink-0" />
      <Link
        to="/@{$username}/$statusId"
        params={{
          username: parentAuthor?.acct ?? status.account.acct,
          statusId: status.inReplyToId,
        }}
        className="truncate rounded hover:text-accent hover:underline focus-ring"
      >
        {parentAuthor
          ? t('status.replyingTo', { acct: parentAuthor.acct })
          : t('status.replyingToPost')}
      </Link>
    </p>
  );
}

export interface StatusCardProps {
  status: Status;
  /** The post a thread page is about: larger text and the full date. */
  highlighted?: boolean;
  /** Overrides the reply button (the post page focuses its own composer). */
  onReply?: () => void;
  position?: number;
  /** A line above the post saying why it is listed (My activity: "You liked · 2h"). */
  note?: ReactNode;
}

/** `it` for `it-IT`. */
const baseLanguage = (tag: string) => tag.toLowerCase().split(/[-_]/)[0] ?? tag;

/** "Spanish" for `es`, in the reader's language. */
function languageName(code: string, locale: string) {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * "Translate" under a post written in a language other than the reader's, when the server
 * has a translation service. The translation replaces the text until "Show original".
 */
export function useStatusTranslation(status: Status, isAuthor: boolean) {
  const { i18n } = useTranslation();
  const instance = useInstance();
  const signedIn = Boolean(useCurrentUser());
  const [shown, setShown] = useState(false);
  const mutation = useMutation({
    mutationFn: () => social.translateStatus(status.id, i18n.language),
    onSuccess: () => setShown(true),
  });
  const offered =
    Boolean(instance.data?.translation) &&
    signedIn &&
    !isAuthor &&
    status.language !== null &&
    baseLanguage(status.language) !== baseLanguage(i18n.language) &&
    // Only languages the server's translation service has models for (all, if it didn't say).
    (instance.data?.translationLanguages?.[baseLanguage(status.language)]?.includes(
      baseLanguage(i18n.language),
    ) ??
      !instance.data?.translationLanguages) &&
    Boolean(status.content || status.summary);
  return {
    offered,
    translation:
      shown && mutation.data?.language === baseLanguage(i18n.language) ? mutation.data : null,
    pending: mutation.isPending,
    error: shown ? null : mutation.error,
    show: () => (mutation.data ? setShown(true) : mutation.mutate()),
    hide: () => setShown(false),
  };
}

export function TranslationControl({
  translation,
}: {
  translation: ReturnType<typeof useStatusTranslation>;
}) {
  const { t, i18n } = useTranslation();
  const linkClass = 'rounded font-medium hover:text-accent hover:underline focus-ring';
  return (
    <>
      <p className="mt-1 text-sm text-fg-muted">
        {translation.translation ? (
          <>
            {t('status.translatedFrom', {
              language: languageName(translation.translation.sourceLanguage, i18n.language),
            })}
            {' · '}
            <button type="button" className={linkClass} onClick={translation.hide}>
              {t('status.showOriginal')}
            </button>
          </>
        ) : (
          <button
            type="button"
            className={linkClass}
            disabled={translation.pending}
            onClick={translation.show}
          >
            {translation.pending ? t('status.translating') : t('status.translate')}
          </button>
        )}
      </p>
      {translation.error && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {errorMessage(translation.error)}
        </p>
      )}
    </>
  );
}

export function StatusCard({
  status: item,
  highlighted = false,
  onReply,
  position,
  note,
}: StatusCardProps) {
  const { t, i18n } = useTranslation();
  const user = useCurrentUser();
  const status = shownStatus(item);
  const { account } = status;
  // A post shared into a group says which one, except on that group's own page.
  const currentGroup = useContext(CurrentGroupContext);
  const sharedIn = item.reblog && item.group?.id !== currentGroup ? item.group : null;
  const isAuthor = user?.account.id === account.id;
  const [expanded, setExpanded] = useState(false);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [interactions, setInteractions] = useState<InteractionKind | null>(null);
  const toggle = useToggleStatus();
  const contentId = useId();
  const textId = useId();
  const headingId = useId();
  const hasWarning = status.summary.length > 0;
  const signedIn = Boolean(user);
  const translation = useStatusTranslation(status, isAuthor);
  const shown = translation.translation;
  // Like Mastodon's link cards: only on posts without photos or a poll.
  const youtube = useMemo(
    () => (status.media.length === 0 && !status.poll ? firstYouTubeLink(status.content) : null),
    [status.media.length, status.poll, status.content],
  );

  const act = (kind: ToggleKind, value: boolean) => toggle.mutate({ status, kind, value });
  const navigate = useNavigate();
  const router = useRouter();
  const openFromText = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('a, button, input, textarea, select, summary, label, [role="button"]'))
      return;
    if (window.getSelection()?.toString()) return;
    const path = statusPath(status);
    if (event.metaKey || event.ctrlKey) {
      const href = router.buildLocation(path).href;
      window.open(href, '_blank', 'noopener');
      return;
    }
    void navigate(path);
  };
  // Bumped on each new like: the heart pops then, not for posts already liked on load.
  const [likePops, setLikePops] = useState(0);
  const [hugPops, setHugPops] = useState(0);
  // Hugs are likes for the other servers: here each has its own button.
  const hearted = status.liked && !status.hugged;
  const heartsCount = status.likesCount - status.hugsCount;
  const [hidden, setHidden] = useState<HiddenNote | null>(null);

  if (hidden)
    return <HiddenStatus note={hidden} status={status} onUndone={() => setHidden(null)} />;

  return (
    <article
      aria-labelledby={headingId}
      aria-posinset={position}
      aria-setsize={position !== undefined ? -1 : undefined}
      className={cx('border-b border-border px-4 py-4 sm:px-5', highlighted && 'bg-accent-soft/30')}
    >
      {note && <p className="mb-2 flex items-center gap-2 pl-6 text-sm text-fg-muted">{note}</p>}
      {item.pinned && !item.reblog && (
        <p className="mb-2 flex items-center gap-2 pl-6 text-sm font-medium text-fg-muted">
          <PinIcon size={16} />
          {t('status.pinned')}
        </p>
      )}
      {item.reblog && (
        <p className="mb-2 flex items-center gap-2 pl-6 text-sm text-fg-muted">
          <ReshareIcon size={16} />
          <AccountLink account={item.account} className="truncate font-medium hover:underline">
            {sharedIn
              ? t('status.sharedInGroup', { name: displayName(item.account) })
              : t('status.reshared', { name: displayName(item.account) })}
          </AccountLink>
          {sharedIn && (
            <Link
              to="/groups/$handle"
              params={{ handle: sharedIn.handle }}
              className="-ml-1 truncate rounded font-medium hover:text-accent hover:underline focus-ring"
            >
              {sharedIn.name}
            </Link>
          )}
        </p>
      )}

      <div className="flex gap-3">
        <AccountLink account={account} className="shrink-0 rounded-full focus-ring">
          <Avatar account={account} size="md" />
          <span className="sr-only">{displayName(account)}</span>
        </AccountLink>

        <div className="min-w-0 flex-1">
          <header className="flex items-start gap-2">
            <h3 id={headingId} className="min-w-0 flex-1 leading-tight">
              <AccountLink account={account} className="group block min-w-0 rounded focus-ring">
                <span className="block truncate font-semibold group-hover:underline">
                  {displayName(account)}
                </span>
                <span className="block truncate text-sm text-fg-muted">@{account.acct}</span>
              </AccountLink>
            </h3>
            <div className="flex shrink-0 flex-col items-end gap-0.5">
              <Link
                {...statusPath(status)}
                className="rounded text-sm text-fg-muted hover:underline focus-ring"
                title={fullDateTime(status.createdAt, i18n.language)}
              >
                <time dateTime={status.createdAt}>
                  {relativeTime(status.createdAt, i18n.language)}
                </time>
              </Link>
              {status.editedAt && (
                <span
                  className="text-xs text-fg-muted"
                  title={t('status.editedAt', {
                    date: fullDateTime(status.editedAt, i18n.language),
                  })}
                >
                  {t('status.edited')}
                </span>
              )}
              <VisibilityBadge status={status} isAuthor={isAuthor} />
            </div>
          </header>

          {status.inReplyToId && <ReplyContext status={status} />}
          <GroupContext status={status} />
          {status.pendingApproval && (
            <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
              {t('status.pendingApproval')}
            </p>
          )}

          {hasWarning && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2">
              <WarningIcon size={16} className="text-fg-muted" />
              <p className="min-w-0 flex-1 text-sm font-medium">
                {shown?.summary || status.summary}
              </p>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={contentId}
                onClick={() => setExpanded((value) => !value)}
                className="rounded-full border border-border-strong px-3 py-0.5 text-xs font-medium hover:bg-surface focus-ring"
              >
                {expanded ? t('status.showLess') : t('status.showMore')}
              </button>
            </div>
          )}

          {editing && <EditStatusForm status={status} onDone={() => setEditing(false)} />}
          <div id={contentId} hidden={editing || (hasWarning && !expanded)}>
            {status.content && (
              // A click on the text opens the post with its replies, as on Mastodon and
              // diaspora*; links, mentions, buttons and selecting text keep working. Keyboard
              // users reach the same page through the time link above.
              // biome-ignore lint/a11y/noStaticElementInteractions: mouse shortcut, the time link is the accessible one
              // biome-ignore lint/a11y/useKeyWithClickEvents: same
              <div
                className={highlighted ? undefined : 'cursor-pointer'}
                onClick={highlighted ? undefined : openFromText}
              >
                {highlighted ? (
                  <StatusContent
                    html={shown?.content ?? status.content}
                    mentions={status.mentions}
                    className="mt-2 text-lg"
                  />
                ) : (
                  <LongText id={textId}>
                    <StatusContent
                      html={shown?.content ?? status.content}
                      mentions={status.mentions}
                      className="mt-2 text-[0.95rem]"
                    />
                  </LongText>
                )}
              </div>
            )}
            {translation.offered && <TranslationControl translation={translation} />}
            {status.poll && <PollView status={status} poll={status.poll} />}
            {status.media.length > 0 && (
              <MediaGrid media={status.media} sensitive={status.sensitive && !hasWarning} />
            )}
            {youtube && <YouTubePreview link={youtube} />}
            {status.card && !youtube && status.media.length === 0 && !status.poll && (
              <LinkCard card={status.card} />
            )}
          </div>

          {highlighted && (
            <p className="mt-3 text-sm text-fg-muted">
              <time dateTime={status.createdAt}>
                {fullDateTime(status.createdAt, i18n.language)}
              </time>
              {status.editedAt && (
                <>
                  {' · '}
                  {t('status.editedAt', { date: fullDateTime(status.editedAt, i18n.language) })}
                </>
              )}
            </p>
          )}
          <div className="-mx-2 mt-2 flex flex-wrap items-center sm:mr-0 sm:gap-x-3">
            <ActionButton
              label={t('status.reply')}
              count={status.repliesCount}
              countLabel={t('status.counts.replies', { count: status.repliesCount })}
              disabled={!signedIn}
              onClick={() => (onReply ? onReply() : setReplying((value) => !value))}
            >
              <ReplyIcon size={18} />
            </ActionButton>
            <ActionButton
              label={
                canReshare(status.visibility) ? t('status.reshare') : t('status.reshareUnavailable')
              }
              count={status.reblogsCount}
              countLabel={t('status.counts.reshares', { count: status.reblogsCount })}
              active={status.reblogged}
              pressed={status.reblogged}
              activeClass="text-success"
              onCount={isAuthor ? () => setInteractions('reshares') : undefined}
              disabled={!signedIn || !canReshare(status.visibility)}
              onClick={() => act('reblog', !status.reblogged)}
            >
              <ReshareIcon size={18} />
            </ActionButton>
            <ActionButton
              label={t('status.like')}
              count={heartsCount}
              countLabel={t('status.counts.likes', { count: heartsCount })}
              active={hearted}
              pressed={hearted}
              activeClass="text-accent"
              onCount={isAuthor ? () => setInteractions('likes') : undefined}
              disabled={!signedIn}
              onClick={() => {
                if (!hearted) setLikePops((n) => n + 1);
                act('like', !hearted);
              }}
            >
              <span key={likePops} className={cx('inline-flex', likePops > 0 && 'like-pop')}>
                <HeartIcon size={18} filled={hearted} />
              </span>
            </ActionButton>
            <ActionButton
              label={t('status.hug')}
              count={status.hugsCount}
              countLabel={t('status.counts.hugs', { count: status.hugsCount })}
              active={status.hugged}
              pressed={status.hugged}
              activeClass="text-accent"
              onCount={isAuthor ? () => setInteractions('hugs') : undefined}
              disabled={!signedIn}
              onClick={() => {
                if (!status.hugged) setHugPops((n) => n + 1);
                act('hug', !status.hugged);
              }}
            >
              <span key={hugPops} className={cx('inline-flex', hugPops > 0 && 'like-pop')}>
                <HugIcon size={18} filled={status.hugged} />
              </span>
            </ActionButton>
            <ActionButton
              label={t('status.bookmark')}
              active={status.bookmarked}
              pressed={status.bookmarked}
              activeClass="text-accent"
              disabled={!signedIn}
              onClick={() => act('bookmark', !status.bookmarked)}
            >
              <BookmarkIcon size={18} filled={status.bookmarked} />
            </ActionButton>
            <MoreMenu
              status={status}
              isAuthor={isAuthor}
              signedIn={signedIn}
              onEdit={() => setEditing(true)}
              onHidden={setHidden}
            />
          </div>
          {toggle.error && <Alert className="mt-2">{errorMessage(toggle.error)}</Alert>}
          {interactions && (
            <InteractionsDialog
              status={status}
              initial={interactions}
              onClose={() => setInteractions(null)}
            />
          )}

          {replying && (
            <div className="mt-3">
              <Composer
                replyTo={status}
                autoFocus
                compact
                onPosted={() => setReplying(false)}
                onCancel={() => setReplying(false)}
              />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

/** In place of a post just hidden: what was hidden, and "Undo". */
function HiddenStatus({
  note,
  status,
  onUndone,
}: {
  note: HiddenNote;
  status: Status;
  onUndone: () => void;
}) {
  const { t } = useTranslation();
  const showPost = useHidePost();
  const showTag = useUnhideTag();
  const error = showPost.error ?? showTag.error;
  const undo = () =>
    note.kind === 'post'
      ? showPost.mutate({ statusId: status.id, hide: false }, { onSuccess: onUndone })
      : showTag.mutate({ id: note.id, fromPost: true }, { onSuccess: onUndone });
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-3 text-sm text-fg-muted sm:px-5"
    >
      <EyeOffIcon size={16} />
      <span className="min-w-0 flex-1">
        {note.kind === 'post'
          ? t('status.hidden.post')
          : t('status.hidden.tag', { tag: note.name, name: displayName(status.account) })}
      </span>
      <button
        type="button"
        onClick={undo}
        disabled={showPost.isPending || showTag.isPending}
        className="rounded font-medium text-accent hover:underline focus-ring disabled:opacity-50"
      >
        {t('status.hidden.undo')}
      </button>
      {error && (
        <span role="alert" className="w-full text-danger">
          {errorMessage(error)}
        </span>
      )}
    </div>
  );
}
