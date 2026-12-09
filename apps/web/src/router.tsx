import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router';
import { isAdmin, isModerator } from './api/admin.ts';
import { meQueryOptions } from './api/queries.ts';
import { RootLayout } from './components/Layout.tsx';
import { fullNavigation, safeRedirect } from './lib/redirect.ts';
import { AboutPage } from './pages/About.tsx';
import { ActivityPage } from './pages/Activity.tsx';
import { AlbumPage } from './pages/Album.tsx';
import { AspectsPage } from './pages/Aspects.tsx';
import { AccountsPage } from './pages/admin/Accounts.tsx';
import { AdminGroupsPage } from './pages/admin/AdminGroups.tsx';
import { AdminLayout } from './pages/admin/AdminLayout.tsx';
import { DashboardPage } from './pages/admin/Dashboard.tsx';
import { DomainBlocksPage } from './pages/admin/DomainBlocks.tsx';
import { FederationPage } from './pages/admin/Federation.tsx';
import { InstanceSettingsPage } from './pages/admin/InstanceSettings.tsx';
import { ModerationLayout } from './pages/admin/ModerationLayout.tsx';
import { PendingPage } from './pages/admin/Pending.tsx';
import { ReportsPage } from './pages/admin/Reports.tsx';
import { UserDetailPage } from './pages/admin/UserDetail.tsx';
import { UsersPage } from './pages/admin/Users.tsx';
import { ChildSafetyPage } from './pages/ChildSafety.tsx';
import { ContactsPage } from './pages/Contacts.tsx';
import { ConversationPage } from './pages/Conversation.tsx';
import { DeleteAccountInfoPage } from './pages/DeleteAccountInfo.tsx';
import { ErrorPage, NotFoundPage } from './pages/ErrorPages.tsx';
import { GroupPage } from './pages/Group.tsx';
import { GroupsPage } from './pages/Groups.tsx';
import { HomePage } from './pages/Home.tsx';
import { LoginPage } from './pages/Login.tsx';
import { MessagesPage } from './pages/Messages.tsx';
import { NotificationsPage } from './pages/Notifications.tsx';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/PasswordReset.tsx';
import { ProfilePage } from './pages/Profile.tsx';
import { RegisterPage } from './pages/Register.tsx';
import { ReportContentPage } from './pages/ReportContent.tsx';
import { ScheduledPage } from './pages/Scheduled.tsx';
import { isSearchType, SearchPage, type SearchType } from './pages/Search.tsx';
import { SharePage } from './pages/Share.tsx';
import { StatusPage } from './pages/StatusPage.tsx';
import { SuggestionsPage } from './pages/Suggestions.tsx';
import { AccountSettingsPage } from './pages/settings/AccountSettings.tsx';
import { AppearanceSettingsPage } from './pages/settings/AppearanceSettings.tsx';
import { AuthorizedAppsPage } from './pages/settings/AuthorizedApps.tsx';
import { InvitesPage } from './pages/settings/Invites.tsx';
import { MoveSettingsPage } from './pages/settings/MoveSettings.tsx';
import { MutedWordsPage } from './pages/settings/MutedWords.tsx';
import { NotificationSettingsPage } from './pages/settings/NotificationSettings.tsx';
import { ProfileSettingsPage } from './pages/settings/ProfileSettings.tsx';
import { SecuritySettingsPage } from './pages/settings/SecuritySettings.tsx';
import { SettingsLayout } from './pages/settings/SettingsLayout.tsx';
import {
  AspectTimelinePage,
  BookmarksPage,
  FederatedTimelinePage,
  LocalTimelinePage,
  TagTimelinePage,
} from './pages/Timelines.tsx';
import { VerifyEmailPage } from './pages/VerifyEmail.tsx';

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
  errorComponent: ErrorPage,
});

/** Pages for visitors only: signed-in users go to the home page. */
async function guestOnly({
  context,
  search,
}: {
  context: RouterContext;
  search: { redirect?: string | undefined };
}) {
  const me = await context.queryClient.ensureQueryData(meQueryOptions);
  if (!me) return;
  if (search.redirect) {
    // Already signed in: continue to the requested page (served by the server, e.g. OAuth).
    fullNavigation.assign(search.redirect);
    // Stay pending while the browser leaves the app.
    await new Promise<never>(() => {});
  }
  throw redirect({ to: '/' });
}

/** Pages for signed-in users only. */
async function signedInOnly({ context }: { context: RouterContext }) {
  const me = await context.queryClient.ensureQueryData(meQueryOptions);
  if (!me) throw redirect({ to: '/login' });
}

/** The moderation area: moderators and administrators only. */
async function moderatorsOnly({ context }: { context: RouterContext }) {
  const me = await context.queryClient.ensureQueryData(meQueryOptions);
  if (!me) throw redirect({ to: '/login' });
  if (!isModerator(me)) throw redirect({ to: '/' });
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomePage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (
    search: Record<string, unknown>,
  ): { reset?: 'done' | undefined; redirect?: string | undefined } => ({
    reset: search.reset === 'done' ? 'done' : undefined,
    redirect: safeRedirect(search.redirect),
  }),
  beforeLoad: guestOnly,
  component: LoginPage,
});

const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/register',
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    invite?: string | undefined;
    redirect?: string | undefined;
    move?: boolean | undefined;
  } => ({
    // `?move=1`: someone bringing an account from another server ("Bring your account").
    move: search.move === 1 || search.move === '1' || search.move === true ? true : undefined,
    invite:
      typeof search.invite === 'string' && search.invite.trim()
        ? search.invite.trim().slice(0, 64)
        : undefined,
    redirect: safeRedirect(search.redirect),
  }),
  beforeLoad: guestOnly,
  component: RegisterPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  beforeLoad: signedInOnly,
  component: SettingsLayout,
});

const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/settings/profile' });
  },
});

const settingsProfileRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/profile',
  component: ProfileSettingsPage,
});

const settingsAccountRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/account',
  component: AccountSettingsPage,
});

const settingsAppsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/apps',
  component: AuthorizedAppsPage,
});

const settingsMutedWordsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/muted-words',
  component: MutedWordsPage,
});

const settingsInvitesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/invites',
  component: InvitesPage,
});

const settingsNotificationsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/notifications',
  component: NotificationSettingsPage,
});

const settingsAppearanceRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/appearance',
  component: AppearanceSettingsPage,
});

const settingsMoveRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/move',
  component: MoveSettingsPage,
});

const settingsSecurityRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/security',
  component: SecuritySettingsPage,
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/@{$username}',
  component: ProfilePage,
});

const albumRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/albums/$albumId',
  component: AlbumPage,
});

const statusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/@{$username}/$statusId',
  component: StatusPage,
});

const localRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/local',
  component: LocalTimelinePage,
});

const federatedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public',
  component: FederatedTimelinePage,
});

const tagRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tags/$tag',
  component: TagTimelinePage,
});

/** `/share?text=…`: other sites' "share on Disbigle" links open the composer with their text. */
const shareRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/share',
  validateSearch: (search: Record<string, unknown>): { text?: string | undefined } => ({
    text: typeof search.text === 'string' ? search.text.slice(0, 2000) : undefined,
  }),
  beforeLoad: async ({ context, search }) => {
    const me = await context.queryClient.ensureQueryData(meQueryOptions);
    if (!me) {
      const back = `/share${search.text ? `?text=${encodeURIComponent(search.text)}` : ''}`;
      throw redirect({ to: '/login', search: { redirect: safeRedirect(back) } });
    }
  },
  component: SharePage,
});

const activityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activity',
  beforeLoad: signedInOnly,
  component: ActivityPage,
});

const suggestionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/suggestions',
  beforeLoad: signedInOnly,
  component: SuggestionsPage,
});

const bookmarksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/bookmarks',
  beforeLoad: signedInOnly,
  component: BookmarksPage,
});

const scheduledRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/scheduled',
  beforeLoad: signedInOnly,
  component: ScheduledPage,
});

const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  beforeLoad: signedInOnly,
  component: NotificationsPage,
});

const groupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/groups',
  component: GroupsPage,
});

const groupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/groups/$handle',
  component: GroupPage,
});

const aspectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/aspects',
  beforeLoad: signedInOnly,
  component: AspectsPage,
});

const contactsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/contacts',
  beforeLoad: signedInOnly,
  // `?aspect=<id>` shows one aspect, `?only=followers` those who follow you only.
  validateSearch: (
    search: Record<string, unknown>,
  ): { aspect?: string | undefined; only?: 'followers' | undefined } => ({
    aspect: typeof search.aspect === 'string' ? search.aspect : undefined,
    only: search.only === 'followers' ? 'followers' : undefined,
  }),
  component: ContactsPage,
});

const aspectTimelineRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/aspects/$aspectId',
  beforeLoad: signedInOnly,
  component: AspectTimelinePage,
});

const messagesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/messages',
  // `?to=user@server` opens a new message to that person (the profile's "Message" button).
  validateSearch: (search: Record<string, unknown>): { to?: string | undefined } => ({
    to:
      typeof search.to === 'string' && /^@?[\w.-]+(@[\w.:-]+)?$/.test(search.to)
        ? search.to.replace(/^@/, '')
        : undefined,
  }),
  beforeLoad: signedInOnly,
  component: MessagesPage,
});

const conversationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/messages/$conversationId',
  beforeLoad: signedInOnly,
  component: ConversationPage,
});

const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/about',
  component: AboutPage,
});

const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/search',
  validateSearch: (
    search: Record<string, unknown>,
  ): { q?: string | undefined; type?: SearchType | undefined } => ({
    q: typeof search.q === 'string' && search.q.trim() ? search.q.slice(0, 500) : undefined,
    type: isSearchType(search.type) && search.type !== 'accounts' ? search.type : undefined,
  }),
  component: SearchPage,
});

async function adminsOnly({ context }: { context: RouterContext }) {
  const me = await context.queryClient.ensureQueryData(meQueryOptions);
  if (!me) throw redirect({ to: '/login' });
  if (!isAdmin(me)) throw redirect({ to: isModerator(me) ? '/moderation' : '/' });
}

/** Moderation: registrations, reports, accounts and federation (moderators and administrators). */
const moderationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/moderation',
  beforeLoad: moderatorsOnly,
  component: ModerationLayout,
});

const moderationIndexRoute = createRoute({
  getParentRoute: () => moderationRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/moderation/pending' });
  },
});

const moderationPendingRoute = createRoute({
  getParentRoute: () => moderationRoute,
  path: '/pending',
  component: PendingPage,
});

const moderationReportsRoute = createRoute({
  getParentRoute: () => moderationRoute,
  path: '/reports',
  component: ReportsPage,
});

const moderationAccountsRoute = createRoute({
  getParentRoute: () => moderationRoute,
  path: '/accounts',
  component: AccountsPage,
});

const moderationFederationRoute = createRoute({
  getParentRoute: () => moderationRoute,
  path: '/federation',
  component: FederationPage,
});

const domainSearch = (search: Record<string, unknown>): { domain?: string | undefined } => ({
  domain: typeof search.domain === 'string' ? search.domain.slice(0, 253) : undefined,
});

const moderationDomainsRoute = createRoute({
  getParentRoute: () => moderationRoute,
  path: '/domains',
  validateSearch: domainSearch,
  component: DomainBlocksPage,
});

/** Administration: the server, its people and its groups (administrators only). */
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  beforeLoad: adminsOnly,
  component: AdminLayout,
});

const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/admin/dashboard' });
  },
});

const adminDashboardRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/dashboard',
  component: DashboardPage,
});

const adminGroupsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/groups',
  component: AdminGroupsPage,
});

const adminUsersRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/users',
  component: UsersPage,
});

const adminUserRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/users/$userId',
  component: UserDetailPage,
});

const adminInstanceRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/instance',
  component: InstanceSettingsPage,
});

/** Moderation pages used to live under /admin: old links and bookmarks still work. */
const movedModerationRoutes = (['pending', 'reports', 'accounts', 'federation'] as const).map(
  (page) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: `/admin/${page}`,
      beforeLoad: () => {
        throw redirect({ to: `/moderation/${page}` });
      },
    }),
);

const movedDomainsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/domains',
  validateSearch: domainSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/moderation/domains', search });
  },
});

const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  beforeLoad: ({ context }) => guestOnly({ context, search: {} }),
  component: ForgotPasswordPage,
});

/** Published child safety standards (CSAE), for the app stores. */
const childSafetyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/child-safety',
  component: ChildSafetyPage,
});

/** How to delete the account, readable without signing in (linked from the app stores). */
const deleteAccountInfoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/delete-account',
  component: DeleteAccountInfoPage,
});

/** Notice of illegal content, open to anyone (DSA art. 16); `?url=` fills in the address. */
const reportContentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/report-content',
  validateSearch: (search: Record<string, unknown>): { url?: string | undefined } => ({
    url: typeof search.url === 'string' ? search.url.slice(0, 2000) : undefined,
  }),
  component: ReportContentPage,
});

const verifyEmailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/verify-email',
  validateSearch: (search: Record<string, unknown>): { token?: string | undefined } => ({
    token: typeof search.token === 'string' ? search.token.slice(0, 200) : undefined,
  }),
  component: VerifyEmailPage,
});

const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  validateSearch: (search: Record<string, unknown>): { token?: string | undefined } => ({
    token: typeof search.token === 'string' ? search.token.slice(0, 200) : undefined,
  }),
  component: ResetPasswordPage,
});

export const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  registerRoute,
  settingsRoute.addChildren([
    settingsIndexRoute,
    settingsProfileRoute,
    settingsAccountRoute,
    settingsAppearanceRoute,
    settingsMoveRoute,
    settingsSecurityRoute,
    settingsNotificationsRoute,
    settingsInvitesRoute,
    settingsMutedWordsRoute,
    settingsAppsRoute,
  ]),
  profileRoute,
  albumRoute,
  statusRoute,
  localRoute,
  federatedRoute,
  tagRoute,
  activityRoute,
  shareRoute,
  bookmarksRoute,
  suggestionsRoute,
  scheduledRoute,
  notificationsRoute,
  groupsRoute,
  groupRoute,
  aspectsRoute,
  contactsRoute,
  aspectTimelineRoute,
  searchRoute,
  aboutRoute,
  messagesRoute,
  conversationRoute,
  forgotPasswordRoute,
  verifyEmailRoute,
  reportContentRoute,
  deleteAccountInfoRoute,
  childSafetyRoute,
  resetPasswordRoute,
  moderationRoute.addChildren([
    moderationIndexRoute,
    moderationPendingRoute,
    moderationReportsRoute,
    moderationAccountsRoute,
    moderationFederationRoute,
    moderationDomainsRoute,
  ]),
  adminRoute.addChildren([
    adminIndexRoute,
    adminDashboardRoute,
    adminUsersRoute,
    adminUserRoute,
    adminGroupsRoute,
    adminInstanceRoute,
  ]),
  ...movedModerationRoutes,
  movedDomainsRoute,
]);

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    // Remote handles keep their `@` in the address bar: /@carol@mastodon.example
    pathParamsAllowedCharacters: ['@'],
    ...(history ? { history } : {}),
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
