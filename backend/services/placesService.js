const OpenAI = require('openai');
const { z } = require('zod');
const env = require('../config/env');
const { fetchWithRetry } = require('../utils/httpClient');

const groqClient = new OpenAI({
  apiKey: env.GROQ_API_KEY,
  baseURL: 'https://api.groq.com/openai/v1',
  timeout: 12000,
  maxRetries: 1
});

const HOTEL_PRICE_PER_NIGHT = { 0: 800, 1: 1500, 2: 3500, 3: 7000, 4: 15000 };
const MEAL_PRICE_PER_PERSON = { 0: 100, 1: 250, 2: 500, 3: 1000, 4: 2500 };

function estimateHotelPerNight(priceLevel) {
  return HOTEL_PRICE_PER_NIGHT[priceLevel] ?? 2500;
}

function estimateMealPerPerson(priceLevel) {
  return MEAL_PRICE_PER_PERSON[priceLevel] ?? 400;
}

const aiVenuesSchema = z.object({
  hotels: z.array(
    z.object({
      name: z.string().min(1),
      address: z.string().min(1),
      rating: z.coerce.number().min(1).max(5),
      priceLevel: z.coerce.number().int().min(1).max(4)
    })
  ).min(1),
  restaurants: z.array(
    z.object({
      name: z.string().min(1),
      address: z.string().min(1),
      rating: z.coerce.number().min(1).max(5),
      priceLevel: z.coerce.number().int().min(1).max(4)
    })
  ).min(1)
});


async function validateDestination(destination) {
  const cleanDestination = String(destination || '').trim();

  if (!cleanDestination) {
    return { valid: false };
  }

  function normalizePlaceName(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  try {
    const res = await fetchWithRetry(
      {
        method: 'GET',
        url: 'https://nominatim.openstreetmap.org/search',
        params: {
          q: cleanDestination,
          format: 'json',
          addressdetails: 1,
          limit: 5
        },
        timeout: 5000
      },
      1
    );

    const results = res.data;

    if (!Array.isArray(results) || results.length === 0) {
      return { valid: false };
    }

    const enteredName = normalizePlaceName(cleanDestination);

    const exactMatch = results.some((item) => {
      const officialName = normalizePlaceName(item.name);
      const firstDisplayName = normalizePlaceName(
        item.display_name?.split(',')[0]
      );
      const fullDisplayName = normalizePlaceName(item.display_name);

      return (
        enteredName === officialName ||
        enteredName === firstDisplayName ||
        enteredName === fullDisplayName
      );
    });

    if (!exactMatch) {
      return { valid: false };
    }

    return {
      valid: true,
      displayName: results[0].display_name
    };

  } catch (error) {
    console.error('DESTINATION VALIDATION ERROR:', error.message);

    throw new Error('Destination validation service is temporarily unavailable.');
  }
}


async function fetchGooglePlaces(query, type) {
  if (!env.GOOGLE_API_KEY) return null;

  try {
    const res = await fetchWithRetry(
      {
        method: 'GET',
        url: 'https://maps.googleapis.com/maps/api/place/textsearch/json',
        params: { query, key: env.GOOGLE_API_KEY },
        timeout: 4000
      },
      0
    );

    if (res.data.status !== 'OK' || !Array.isArray(res.data.results) || res.data.results.length === 0) {
      return null;
    }

    return res.data.results.slice(0, 5).map((item) => {
      const priceLevelRaw = item.price_level !== undefined ? item.price_level : 2;
      const base = {
        name: item.name,
        address: item.formatted_address || 'Address unavailable',
        rating: item.rating || 4.1,
        priceLevel: priceLevelRaw,
        priceLevelRaw,
        photoReference: item.photos?.[0]?.photo_reference || '',
        source: 'google_places'
      };
      return type === 'hotel'
        ? { ...base, estimatedPerNight: estimateHotelPerNight(priceLevelRaw) }
        : { ...base, estimatedPerMeal: estimateMealPerPerson(priceLevelRaw) };
    });
  } catch {
    return null;
  }
}

async function fetchNominatimVenues(destination, type) {
  try {
    const keyword = type === 'hotel' ? `hotels in ${destination}` : `restaurants in ${destination}`;
    const res = await fetchWithRetry(
      {
        method: 'GET',
        url: 'https://nominatim.openstreetmap.org/search',
        params: {
          q: keyword,
          format: 'json',
          addressdetails: 1,
          limit: 5
        },
        timeout: 3500
      },
      0
    );

    const items = (res.data || []).filter((item) => item.name);
    if (items.length === 0) return null;

    return items.map((item, idx) => {
      const priceLevelRaw = (idx % 3) + 1;
      const addrParts = [
        item.address?.road,
        item.address?.suburb || item.address?.neighbourhood,
        item.address?.city || item.address?.town || destination
      ].filter(Boolean);

      const base = {
        name: item.name,
        address: addrParts.join(', ') || item.display_name || destination,
        rating: Number((4.1 + ((idx * 2) % 7) * 0.1).toFixed(1)),
        priceLevel: priceLevelRaw,
        priceLevelRaw,
        photoReference: '',
        source: 'nominatim_osm'
      };

      return type === 'hotel'
        ? { ...base, estimatedPerNight: estimateHotelPerNight(priceLevelRaw) }
        : { ...base, estimatedPerMeal: estimateMealPerPerson(priceLevelRaw) };
    });
  } catch {
    return null;
  }
}

async function fetchCuratedVenuesViaAI(destination) {
  try {
    const completion = await groqClient.chat.completions.create({
      model: 'openai/gpt-oss-120b',
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'Output strictly valid JSON with real, well-known hotels and restaurants in the requested destination across varied price levels (1=budget, 2=mid-range, 3=upscale, 4=luxury). Schema: {"hotels":[{"name":"...","address":"neighborhood, city","rating":4.3,"priceLevel":2}],"restaurants":[{"name":"...","address":"neighborhood, city","rating":4.4,"priceLevel":2}]}. Provide exactly 5 hotels and 5 restaurants.'
        },
        {
          role: 'user',
          content: `List 5 real hotels and 5 real restaurants in ${destination}.`
        }
      ]
    });

    const parsed = aiVenuesSchema.parse(JSON.parse(completion.choices[0].message.content));

    const hotels = parsed.hotels.slice(0, 5).map((h) => ({
      name: h.name,
      address: h.address,
      rating: h.rating,
      priceLevel: h.priceLevel,
      priceLevelRaw: h.priceLevel,
      photoReference: '',
      source: 'curated_directory',
      estimatedPerNight: estimateHotelPerNight(h.priceLevel)
    }));

    const restaurants = parsed.restaurants.slice(0, 5).map((r) => ({
      name: r.name,
      address: r.address,
      rating: r.rating,
      priceLevel: r.priceLevel,
      priceLevelRaw: r.priceLevel,
      photoReference: '',
      source: 'curated_directory',
      estimatedPerMeal: estimateMealPerPerson(r.priceLevel)
    }));

    return { hotels, restaurants };
  } catch (err) {
    console.error('Curated venue fallback failed:', err.message);
    return { hotels: [], restaurants: [] };
  }
}

async function fetchDestinationImage(destination) {
  if (!env.UNSPLASH_ACCESS_KEY) return '';
  try {
    const res = await fetchWithRetry(
      {
        method: 'GET',
        url: 'https://api.unsplash.com/search/photos',
        params: { query: destination, per_page: 1 },
        headers: { Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}` },
        timeout: 4000
      },
      1
    );
    return res.data.results?.[0]?.urls?.regular || '';
  } catch (err) {
    console.warn('Unsplash fetch failed:', err.message);
    return '';
  }
}

async function getTripResources(destination) {
  const validation = await validateDestination(destination);

  if (!validation.valid) {
    const error = new Error('Destination not recognised. Please enter a valid city, town, or country.');
    error.statusCode = 400;
    throw error;
  }
  const [googleHotels, googleRestaurants, destinationImage] = await Promise.all([
    fetchGooglePlaces(`hotels in ${destination}`, 'hotel'),
    fetchGooglePlaces(`restaurants in ${destination}`, 'restaurant'),
    fetchDestinationImage(destination)
  ]);

  let hotels = googleHotels;
  let restaurants = googleRestaurants;

  if (!hotels || !restaurants) {
    const [nomHotels, nomRestaurants] = await Promise.all([
      hotels ? Promise.resolve(hotels) : fetchNominatimVenues(destination, 'hotel'),
      restaurants ? Promise.resolve(restaurants) : fetchNominatimVenues(destination, 'restaurant')
    ]);
    hotels = nomHotels;
    restaurants = nomRestaurants;
  }

  if (!hotels?.length || !restaurants?.length) {
    const curated = await fetchCuratedVenuesViaAI(destination);
    if (!hotels?.length) hotels = curated.hotels;
    if (!restaurants?.length) restaurants = curated.restaurants;
  }

  return { hotels, restaurants, destinationImage };
}

module.exports = { getTripResources };
