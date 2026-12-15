import { useCallback, useEffect, useState } from 'react';
import type { RouteConfig, Waypoint } from '../types/route';
import {
  type DecodedShareRoute,
  decodeShareRouteToken,
  encodeShareRouteToken,
} from '../utils/shareLink';

interface UseShareLinkOptions {
  routeName: string;
  waypoints: Waypoint[];
  config: RouteConfig;
  showToast: (msg: string) => void;
  onLoadSharedRoute: (decoded: DecodedShareRoute) => void;
}

export function useShareLink({
  routeName,
  waypoints,
  config,
  showToast,
  onLoadSharedRoute,
}: UseShareLinkOptions) {
  const [isSharingLink, setIsSharingLink] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareToken = params.get('r');
    if (!shareToken) return;

    let cancelled = false;
    void decodeShareRouteToken(shareToken).then((decoded) => {
      if (cancelled) return;
      if (!decoded) {
        showToast('Shared route link is invalid or corrupted.');
        return;
      }
      onLoadSharedRoute(decoded);
      showToast(
        `Loaded shared route "${decoded.routeName}" (${decoded.waypoints.length} stops)`
      );

      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    });

    return () => {
      cancelled = true;
    };
  }, [showToast, onLoadSharedRoute]);

  const handleShareRoute = useCallback(async () => {
    if (waypoints.length < 2 || isSharingLink) return;
    setIsSharingLink(true);
    try {
      const token = await encodeShareRouteToken({
        routeName,
        waypoints,
        travelMode: config.travelMode,
        loopToStart: config.loopToStart,
      });
      const shareUrl = `${window.location.origin}${window.location.pathname}?r=${token}`;

      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await Promise.race([
            navigator.clipboard.writeText(shareUrl).then(() => {
              copied = true;
            }),
            new Promise<void>((_, reject) => {
              window.setTimeout(() => reject(new Error('Clipboard timeout')), 1200);
            }),
          ]);
        } catch {
          copied = false;
        }
      }

      if (!copied) {
        try {
          const textarea = document.createElement('textarea');
          textarea.value = shareUrl;
          textarea.setAttribute('readonly', '');
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          copied = document.execCommand('copy');
          document.body.removeChild(textarea);
        } catch {
          copied = false;
        }
      }

      if (copied) {
        showToast('Shareable route link copied to clipboard.');
      } else if (typeof navigator.share === 'function') {
        setIsSharingLink(false);
        await navigator.share({
          title: routeName.trim() || 'VeloTrace Route',
          url: shareUrl,
        });
        showToast('Route link shared.');
      } else {
        showToast('Unable to copy link automatically.');
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      showToast(
        err instanceof Error
          ? err.message
          : 'Unable to generate a shareable route link.'
      );
    } finally {
      setIsSharingLink(false);
    }
  }, [
    waypoints,
    isSharingLink,
    routeName,
    config.travelMode,
    config.loopToStart,
    showToast,
  ]);

  return { isSharingLink, handleShareRoute };
}
