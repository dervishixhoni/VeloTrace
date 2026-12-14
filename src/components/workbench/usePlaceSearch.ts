import { useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { useAutocompleteSuggestions } from '../../hooks/useAutocompleteSuggestions';
import type { Waypoint } from '../../types/route';
import { notifyQuotaExceededIfRelevant } from '../../utils/quota';

export function usePlaceSearch({
  onAddWaypoint,
}: {
  onAddWaypoint: (wp: Omit<Waypoint, 'id'>) => void;
}) {
  const placesLib = useMapsLibrary('places');

  const [searchQuery, setSearchQuery] = useState('');
  const {
    suggestions,
    isLoading: isSearching,
    error: searchError,
    retry: retrySearch,
    resetSession,
  } = useAutocompleteSuggestions(searchQuery);

  const handleSelectSuggestion = async (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => {
    if (!placesLib || !suggestion.placePrediction) return;
    const place = suggestion.placePrediction.toPlace();
    try {
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      if (!place.location) return;
      onAddWaypoint({
        label:
          place.displayName ||
          place.formattedAddress ||
          suggestion.placePrediction.text.text,
        lat: place.location.lat(),
        lng: place.location.lng(),
        placeId: place.id,
        source: 'search',
        segmentMode: 'routed',
      });
      setSearchQuery('');
      resetSession();
    } catch (err: unknown) {
      notifyQuotaExceededIfRelevant(err);
      console.error('Place fetchFields failed:', err);
    }
  };

  return {
    searchQuery,
    setSearchQuery,
    suggestions,
    isSearching,
    searchError,
    retrySearch,
    handleSelectSuggestion,
  };
}
