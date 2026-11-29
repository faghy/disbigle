import { readFile } from 'node:fs/promises';
import { type CoreContext, type WebPage, webPostPage, webProfilePage } from '@disbigle/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * The web pages of profiles and posts (`/@name`, `/@name/id`), for the "Internet" audience: the
 * web app's page with the post already inside, plus a title, a description and link preview
 * tags, so search engines and link previews read it without running the app. Everything else
 * gets the same page marked `noindex`: the fediverse's public posts stay out of search engines.
 */

const WEB_INDEX = new URL('../../../web/dist/index.html', import.meta.url);
const FALLBACK_INDEX =
  '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>Disbigle</title></head><body><div id="root"></div></body></html>';

let template: { html: string; at: number } | null = null;

/** The built web app's page, read again at most once a minute (a deploy replaces it). */
async function webIndex(): Promise<string> {
  if (template && Date.now() - template.at < 60_000) return template.html;
  const html = await readFile(WEB_INDEX, 'utf8').catch(() => FALLBACK_INDEX);
  template = { html, at: Date.now() };
  return html;
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

/** The words of some HTML, on one line. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|li|h[1-6]|blockquote)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const excerpt = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

interface Head {
  title: string;
  description: string;
  url: string;
  image: string | null;
  type: 'article' | 'profile';
  published?: Date;
  language?: string | null;
}

function headTags(head: Head, siteName: string): string {
  const tags = [
    `<title>${escapeHtml(head.title)}</title>`,
    `<meta name="description" content="${escapeHtml(head.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(head.url)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(siteName)}" />`,
    `<meta property="og:type" content="${head.type}" />`,
    `<meta property="og:title" content="${escapeHtml(head.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(head.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(head.url)}" />`,
    `<meta name="twitter:card" content="${head.image ? 'summary_large_image' : 'summary'}" />`,
  ];
  if (head.image) tags.push(`<meta property="og:image" content="${escapeHtml(head.image)}" />`);
  if (head.published) {
    tags.push(
      `<meta property="article:published_time" content="${head.published.toISOString()}" />`,
    );
  }
  return tags.join('\n    ');
}

const dateTime = (date: Date) =>
  `<time datetime="${date.toISOString()}">${date.toISOString().slice(0, 10)}</time>`;

function postBody(page: Extract<WebPage, { kind: 'post' }>['post']): string {
  const warning = page.summary ? `<p><strong>${escapeHtml(page.summary)}</strong></p>` : '';
  const images = page.images
    .map((image) => `<img src="${escapeHtml(image.url)}" alt="${escapeHtml(image.description)}" />`)
    .join('');
  const lang = page.language ? ` lang="${escapeHtml(page.language)}"` : '';
  return `<article${lang}>${warning}<div>${page.contentHtml}</div>${images}<p><a href="${escapeHtml(page.url)}">${dateTime(page.createdAt)}</a></p></article>`;
}

/** The page's title, description and content, for search engines and link previews. */
export function renderWebPage(page: WebPage, siteName: string, html: string): string {
  const { author } = page;
  const byline = `${author.displayName} (@${author.username})`;
  let head: Head;
  let body: string;
  if (page.kind === 'post') {
    const text = page.post.summary || htmlToText(page.post.contentHtml);
    head = {
      title: `${byline}: “${excerpt(text, 70)}”`,
      description: excerpt(text, 200),
      url: page.post.url,
      image: page.post.images[0]?.url ?? author.avatarUrl,
      type: 'article',
      published: page.post.createdAt,
      language: page.post.language,
    };
    body = `<main><p><a href="${escapeHtml(author.url)}">${escapeHtml(byline)}</a></p>${postBody(page.post)}</main>`;
  } else {
    const bio = htmlToText(author.summaryHtml);
    head = {
      title: `${byline} – ${siteName}`,
      description: excerpt(bio || `${author.displayName} on ${siteName}`, 200),
      url: author.url,
      image: author.avatarUrl,
      type: 'profile',
    };
    body = `<main><h1>${escapeHtml(byline)}</h1><div>${author.summaryHtml}</div>${page.posts.map(postBody).join('')}</main>`;
  }
  return withHead(html, headTags(head, siteName), head.language ?? null).replace(
    /<div id="root"><\/div>/,
    `<div id="root">${body}</div>`,
  );
}

/** The page with its own head tags in place of the app's generic title and description. */
function withHead(html: string, tags: string, language: string | null): string {
  let out = html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta name="description"[^>]*>\s*/i, '')
    .replace(/<\/head>/i, `    ${tags}\n  </head>`);
  if (language) out = out.replace(/<html lang="[^"]*"/i, `<html lang="${escapeHtml(language)}"`);
  return out;
}

const noIndex = (html: string) =>
  html.replace(/<\/head>/i, '    <meta name="robots" content="noindex" />\n  </head>');

const wantsActivityPub = (request: FastifyRequest) =>
  /application\/(activity|ld)\+json/i.test(request.headers.accept ?? '');

export async function webPageRoutes(app: FastifyInstance, { ctx }: { ctx: CoreContext }) {
  const send = async (reply: FastifyReply, page: WebPage | null) => {
    const html = await webIndex();
    reply.type('text/html; charset=utf-8');
    if (!page) return reply.header('cache-control', 'no-cache').send(noIndex(html));
    return reply
      .header('cache-control', 'public, max-age=60')
      .send(renderWebPage(page, ctx.config.INSTANCE_TITLE, html));
  };

  app.get<{ Params: { handle: string } }>('/@:handle', async (request, reply) => {
    if (wantsActivityPub(request)) return reply.status(404).send();
    const { handle } = request.params;
    // `name@server` is someone of another server: the app shows them, search engines don't.
    const page = handle.includes('@') ? null : await webProfilePage(ctx, handle);
    return send(reply, page);
  });

  app.get<{ Params: { handle: string; id: string } }>('/@:handle/:id', async (request, reply) => {
    if (wantsActivityPub(request)) return reply.status(404).send();
    const { handle, id } = request.params;
    const page = handle.includes('@') ? null : await webPostPage(ctx, handle, id);
    return send(reply, page);
  });
}
