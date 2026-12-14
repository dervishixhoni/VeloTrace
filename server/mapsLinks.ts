import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'google.com',
  'www.google.com',
  'maps.google.com',
]);

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('::ffff:127.') ||
      normalized.startsWith('::ffff:10.') ||
      normalized.startsWith('::ffff:169.254.') ||
      normalized.startsWith('::ffff:192.168.')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

function isAllowedGoogleMapsHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (ALLOWED_MAPS_HOSTS.has(lower)) return true;
  // Allow official country Google Maps domains like maps.google.co.uk, www.google.de, etc.
  if (/^(www\.|maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(lower)) {
    return true;
  }
  return false;
}

async function assertSafeGoogleMapsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS Google Maps URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  const host = parsed.hostname;
  if (!isAllowedGoogleMapsHostname(host)) {
    throw new Error('Only official Google Maps links are supported.');
  }

  if (net.isIP(host)) {
    throw new Error('Direct IP hosts are not allowed.');
  }

  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length) {
    throw new Error('Could not resolve host.');
  }
  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Blocked destination address.');
    }
  }

  return parsed;
}

async function resolveGoogleMapsShortlink(startUrl: string): Promise<string> {
  let currentUrl = (await assertSafeGoogleMapsUrl(startUrl)).toString();
  const maxRedirects = 6;

  for (let hop = 0; hop < maxRedirects; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'VeloTrace-Route-Importer/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl).toString();
        const validatedNext = await assertSafeGoogleMapsUrl(nextUrl);
        currentUrl = validatedNext.toString();
        continue;
      }

      // Check for canonical/og:url/meta refresh inside shortlink HTML fallback
      if (
        response.ok &&
        (new URL(currentUrl).hostname.includes('goo.gl') ||
          currentUrl.includes('consent.google.com'))
      ) {
        const html = await response.text();
        const canonicalMatch =
          html.match(
            /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i
          ) ??
          html.match(
            /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i
          );
        if (canonicalMatch?.[1]) {
          const candidate = await assertSafeGoogleMapsUrl(canonicalMatch[1]);
          return candidate.toString();
        }
      }

      return currentUrl;
    } finally {
      clearTimeout(timer);
    }
  }

  return currentUrl;
}

export const mapsLinksRouter = express.Router();

mapsLinksRouter.post('/api/resolve-maps-url', async (req, res) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!rawUrl || rawUrl.length > 2048) {
    res.status(400).json({ error: 'Please provide a valid Google Maps URL.' });
    return;
  }

  try {
    const validated = await assertSafeGoogleMapsUrl(rawUrl);
    const needsExpansion =
      validated.hostname === 'maps.app.goo.gl' ||
      validated.hostname === 'goo.gl' ||
      validated.pathname.startsWith('/maps/d/');

    if (!needsExpansion) {
      res.json({ resolvedUrl: validated.toString() });
      return;
    }

    const resolvedUrl = await resolveGoogleMapsShortlink(validated.toString());
    res.json({ resolvedUrl });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Unable to resolve Google Maps URL.';
    res.status(400).json({ error: message });
  }
});
