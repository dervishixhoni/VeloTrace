import { useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import type { ParsedGpxImport, SupportedTravelMode } from '../../types/route';
import { parseGpxXmlString } from '../../utils/gpxImport';
import { parseGoogleMapsUrl } from '../../utils/mapsUrlParser';
import { notifyQuotaExceededIfRelevant } from '../../utils/quota';
import type { WorkbenchTab } from './types';

interface UseRouteImportOptions {
  onImportGpxFile: (parsed: ParsedGpxImport) => void;
  onImportWaypoints: (
    name: string,
    wps: Array<{ label: string; lat: number; lng: number }>,
    mode?: SupportedTravelMode
  ) => void;
  onTabChange: (tab: WorkbenchTab) => void;
}

export function useRouteImport({
  onImportGpxFile,
  onImportWaypoints,
  onTabChange,
}: UseRouteImportOptions) {
  const placesLib = useMapsLibrary('places');

  const [urlInput, setUrlInput] = useState('');
  const [isImportingUrl, setIsImportingUrl] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [gpxUploadError, setGpxUploadError] = useState<string | null>(null);

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    setImportStatus(null);
    setIsImportingUrl(true);

    try {
      const parsed = await parseGoogleMapsUrl(urlInput);
      const resolvedStops: Array<{ label: string; lat: number; lng: number }> =
        [];

      for (const wp of parsed.waypoints) {
        if (
          !wp.needsGeocoding &&
          typeof wp.lat === 'number' &&
          typeof wp.lng === 'number'
        ) {
          resolvedStops.push({ label: wp.label, lat: wp.lat, lng: wp.lng });
          continue;
        }

        if (!placesLib) {
          throw new Error(
            'Places service is still loading. Please retry in a moment.'
          );
        }

        const { places } = await placesLib.Place.searchByText({
          textQuery: wp.label,
          fields: ['displayName', 'location'],
          maxResultCount: 1,
        });

        const match = places?.[0];
        if (match?.location) {
          resolvedStops.push({
            label: match.displayName || wp.label,
            lat: match.location.lat(),
            lng: match.location.lng(),
          });
        }
      }

      if (resolvedStops.length === 0) {
        throw new Error(
          'Could not locate any stops from that URL. Try pasting a Google Maps directions link with addresses or coordinates.'
        );
      }

      const routeTitle =
        resolvedStops.length >= 2
          ? `${resolvedStops[0].label} to ${resolvedStops[resolvedStops.length - 1].label}`
          : resolvedStops[0].label;

      onImportWaypoints(
        routeTitle,
        resolvedStops,
        parsed.travelMode ?? 'WALKING'
      );
      setImportStatus(
        `Imported ${resolvedStops.length} ${resolvedStops.length === 1 ? 'location' : 'stops'}.`
      );
      setUrlInput('');
      onTabChange('builder');
    } catch (err: unknown) {
      notifyQuotaExceededIfRelevant(err);
      setImportError(
        err instanceof Error ? err.message : 'Failed to import Google Maps URL.'
      );
    } finally {
      setIsImportingUrl(false);
    }
  };

  const handleGpxFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setGpxUploadError(null);

    try {
      const text = await file.text();
      const parsed = parseGpxXmlString(text, file.name);
      onImportGpxFile(parsed);
      onTabChange('builder');
    } catch (err: unknown) {
      setGpxUploadError(
        err instanceof Error ? err.message : 'Unable to parse GPX file.'
      );
    } finally {
      e.target.value = '';
    }
  };

  return {
    urlInput,
    setUrlInput,
    isImportingUrl,
    importError,
    importStatus,
    gpxUploadError,
    handleImportUrl,
    handleGpxFileChange,
  };
}
