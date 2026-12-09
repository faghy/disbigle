import { schema } from '@disbigle/db';
import { type InstanceSettings, type Locale, supportedLocales } from '@disbigle/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { CoreContext } from './context.ts';
import { logAdminAction } from './moderation.ts';

export type { InstanceSettings };

/** Donation pages an instance can list (e.g. Liberapay and PayPal). */
export const MAX_DONATION_LINKS = 4;

/** Accounts the admins can suggest to newcomers. */
export const MAX_SUGGESTED_ACCOUNTS = 50;

export const instanceSettingsPatchSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(2000).optional(),
  registrationMode: z.enum(['open', 'approval', 'invite', 'closed']).optional(),
  rules: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
  contactEmail: z.union([z.email().max(320), z.literal('')]).optional(),
  donationLinks: z
    .array(z.url({ protocol: /^https$/ }).max(500))
    .max(MAX_DONATION_LINKS)
    .optional(),
  suggestedAccounts: z
    .array(
      z.object({
        acct: z
          .string()
          .trim()
          .max(200)
          .regex(/^@?[A-Za-z0-9_.-]+(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})?$/),
        languages: z.array(z.enum(supportedLocales)).max(supportedLocales.length),
      }),
    )
    .max(MAX_SUGGESTED_ACCOUNTS)
    .optional(),
  welcomeAccount: z
    .string()
    .trim()
    .max(30)
    .regex(/^[A-Za-z0-9_]*$/)
    .optional(),
  welcomeAspect: z.string().trim().max(100).optional(),
  welcomeMessage: z.string().trim().max(5000).optional(),
  welcomeFollowBack: z.boolean().optional(),
  welcomeMessages: z
    .partialRecord(z.enum(supportedLocales), z.string().trim().max(5000))
    .optional(),
});
export type InstanceSettingsPatch = z.infer<typeof instanceSettingsPatchSchema>;

/** Current settings: what the admins saved, falling back to the environment configuration. */
export async function getInstanceSettings(ctx: CoreContext): Promise<InstanceSettings> {
  const [row] = await ctx.db
    .select()
    .from(schema.instanceSettings)
    .where(eq(schema.instanceSettings.id, 'instance'));
  const data = row?.data ?? {};
  return {
    title: data.title ?? ctx.config.INSTANCE_TITLE,
    description: data.description ?? ctx.config.INSTANCE_DESCRIPTION,
    registrationMode: data.registrationMode ?? ctx.config.REGISTRATION_MODE,
    rules: data.rules ?? [],
    contactEmail: data.contactEmail ?? '',
    donationLinks: data.donationLinks ?? [],
    suggestedAccounts: (data.suggestedAccounts ?? []).map((s) => ({
      acct: s.acct,
      languages: s.languages.filter((l): l is Locale =>
        (supportedLocales as readonly string[]).includes(l),
      ),
    })),
    welcomeAccount: data.welcomeAccount ?? '',
    welcomeAspect: data.welcomeAspect ?? '',
    welcomeMessage: data.welcomeMessage ?? '',
    welcomeFollowBack: data.welcomeFollowBack ?? true,
    welcomeMessages: data.welcomeMessages ?? {},
  };
}

export async function updateInstanceSettings(
  ctx: CoreContext,
  adminUserId: string,
  patch: InstanceSettingsPatch,
): Promise<InstanceSettings> {
  const input = instanceSettingsPatchSchema.parse(patch);
  const [row] = await ctx.db
    .select()
    .from(schema.instanceSettings)
    .where(eq(schema.instanceSettings.id, 'instance'));
  const data = {
    ...(row?.data ?? {}),
    ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
  };
  await ctx.db
    .insert(schema.instanceSettings)
    .values({ id: 'instance', data })
    .onConflictDoUpdate({
      target: schema.instanceSettings.id,
      set: { data, updatedAt: new Date() },
    });
  await logAdminAction(
    ctx,
    adminUserId,
    'update_settings',
    { type: 'instance', id: 'instance' },
    input,
  );
  return getInstanceSettings(ctx);
}
