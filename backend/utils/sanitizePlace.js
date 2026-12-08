const PHOTO_REF_REGEX = /^[A-Za-z0-9_-]{10,500}$/;

const PLACE_FIELDS = [
  'name', 'address', 'rating', 'priceLevel', 'priceLevelRaw',
  'estimatedPerNight', 'estimatedPerMeal'
];

function sanitizePlace(place) {
  if (!place || typeof place !== 'object') return null;
  const clean = {};
  for (const field of PLACE_FIELDS) {
    if (place[field] !== undefined) clean[field] = place[field];
  }
  clean.photoReference =
    typeof place.photoReference === 'string' && PHOTO_REF_REGEX.test(place.photoReference)
      ? place.photoReference
      : '';
  return clean;
}

function sanitizePlaces(places) {
  return (Array.isArray(places) ? places : []).map(sanitizePlace).filter(Boolean);
}

module.exports = { PHOTO_REF_REGEX, sanitizePlace, sanitizePlaces };