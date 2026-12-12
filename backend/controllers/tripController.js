const mongoose = require('mongoose');
const { z } = require('zod');
const OpenAI = require('openai');
const Trip = require('../models/Trip');
const env = require('../config/env');
const { httpClient } = require('../utils/httpClient');
const { getTripResources } = require('../services/placesService');
const { PHOTO_REF_REGEX, sanitizePlaces } = require('../utils/sanitizePlace');

const openai = new OpenAI({
  apiKey: env.GROQ_API_KEY,
  baseURL: 'https://api.groq.com/openai/v1',
  timeout: 15000,
  maxRetries: 2
});

const MEALS_PER_DAY = 3;


const activitySchema = z.object({
  timeOfDay: z.enum(['Morning', 'Afternoon', 'Evening']),
  description: z.string().trim().min(1).max(300).refine(
    (value) => value.split(/\s+/).length <= 25,
    'Activity description must not exceed 25 words.'
  ),
  estimatedCost: z.coerce.number().int().min(0).max(1_000_000)
});


const aiItinerarySchema = z.object({
  days: z
    .array(
      z.object({
        day: z.coerce.number().int().min(1),
        activities: z.array(activitySchema).min(1).max(6)
      })
    )
    .min(1)
});

function formatItineraryMarkdown(structuredDays, totalActivityCost) {
  const dayBlocks = structuredDays.map((d) => {
    const lines = d.activities.map(
      (a) => `- ${a.timeOfDay}: ${a.description} - Approx cost: Rs.${Math.round(a.estimatedCost)}`
    );

    return `**Day ${d.day}**\n${lines.join('\n')}`;
  });

  return `${dayBlocks.join('\n\n')}\n\n**Estimated Activity Cost: Rs.${Math.round(totalActivityCost)}**`;
}

exports.proxyPhoto = async (req, res) => {
  const { ref } = req.params;
  if (!PHOTO_REF_REGEX.test(ref || '')) {
    return res.status(400).json({ message: 'Invalid photo reference' });
  }
  if (!env.GOOGLE_API_KEY) {
    return res.status(404).json({ message: 'Image unavailable' });
  }

  try {
    const googleRes = await httpClient.get('https://maps.googleapis.com/maps/api/place/photo', {
      params: {
        maxwidth: 400,
        photo_reference: ref,
        key: env.GOOGLE_API_KEY
      },
      responseType: 'stream'
    });

    const contentType = googleRes.headers['content-type'] || '';
    if (!contentType.startsWith('image/')) {
      googleRes.data.destroy();
      return res.status(502).json({ message: 'Unable to load image' });
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    googleRes.data.on('error', () => res.destroy());
    return googleRes.data.pipe(res);
  } catch (error) {
    // Log the message only: the full axios error carries the request URL, which includes the key.
    console.error('PHOTO PROXY ERROR:', error.message);
    return res.status(502).json({ message: 'Unable to load image' });
  }
};

// SearchTrip
exports.searchTrip = async (req, res) => {
  const startTime = Date.now();

  try {
    const { destination, days, budget, people } = req.body;

    const numDays = Number(days);
    const numPeople = Number(people);
    const numBudget = Number(budget);

    const { hotels, restaurants, destinationImage } =
      await getTripResources(destination);

    // The itinerary is generated independently of hotel and restaurant choices.
    const activityBudget = numBudget;

    const completion = await openai.chat.completions.create({
      model: 'openai/gpt-oss-120b',
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are a professional travel itinerary planner. Create practical, realistic and destination-specific travel itineraries. Follow these rules strictly: ' +
            '1. Return exactly the number of days requested, numbered consecutively starting from Day 1. ' +
            '2. Include exactly three activities per day: Morning, Afternoon and Evening, in that order. ' +
            '3. Recommend well-known attractions, landmarks, cultural experiences and activities genuinely associated with the destination. ' +
            '4. Do not recommend or mention any specific hotel or restaurant business. ' +
            '5. Avoid repeating the same attraction or activity across different days. ' +
            '6. Arrange activities in a sensible order, considering approximate geographical proximity and realistic travel time. ' +
            '7. Keep schedules practical. Do not overload a day with distant attractions. ' +
            '8. Respect the supplied activity budget. The sum of all estimatedCost values must not exceed the activity budget. ' +
            '9. estimatedCost must be a non-negative integer in Indian Rupees for the entire group, not per person. ' +
            '10. Keep each activity description concise, with a maximum of 25 words. ' +
            '11. Do not claim that prices, opening hours or availability are verified live. ' +
            '12. Output strictly valid JSON matching this exact schema: {"days":[{"day":1,"activities":[{"timeOfDay":"Morning","description":"...","estimatedCost":500},{"timeOfDay":"Afternoon","description":"...","estimatedCost":600},{"timeOfDay":"Evening","description":"...","estimatedCost":700}]}]}. ' +
            'Do not include markdown, explanations or extra keys.'
        },
        {
          role: 'user',
          content: `Plan a ${numDays}-day itinerary for ${destination} for ${numPeople} people.
Activity budget for the entire group: Rs.${activityBudget}.
Include only attractions, sightseeing and activities.
Do not include hotels, restaurants or accommodation recommendations.
Keep the sum of all activity estimatedCost values within Rs.${activityBudget}.`
        }
      ]
    });

    const rawJson = JSON.parse(completion.choices[0].message.content);
    const validatedItinerary = aiItinerarySchema.parse(rawJson);

    if (validatedItinerary.days.length !== numDays) {
      throw new Error('AI returned an incorrect number of itinerary days.');
    }

    const dayNumbers = validatedItinerary.days.map((day) => day.day);

    const expectedDayNumbers = Array.from(
      { length: numDays },
      (_, index) => index + 1
    );

    if (JSON.stringify(dayNumbers) !== JSON.stringify(expectedDayNumbers)) {
      throw new Error('AI returned invalid itinerary day numbers.');
    }

    const computedActivityCost = validatedItinerary.days.reduce(
      (sum, d) =>
        sum + d.activities.reduce(
          (daySum, act) => daySum + act.estimatedCost,
          0
        ),
      0
    );

    if (computedActivityCost > activityBudget) {
      throw new Error('AI generated activities exceeding the available budget.');
    }

    const remainingBudget = numBudget - computedActivityCost;

    const itinerary = formatItineraryMarkdown(
      validatedItinerary.days,
      computedActivityCost
    );

    const latencyMs = Date.now() - startTime;

    return res.status(200).json({
      destination,
      searchedAt: new Date(startTime),
      days: numDays,
      people: numPeople,
      budget: numBudget,
      hotels,
      restaurants,
      itineraryDays: validatedItinerary.days,
      itinerary,
      destinationImage,
      budgetBreakdown: {
        activityBudget,
        computedActivityCost,
        remainingBudget,
        total: numBudget,
        status: 'activity_estimate_only'
      },
      meta: {
        latencyMs,
        venueSource: hotels[0]?.source || 'none'
      }
    });

  } catch (error) {
    console.error('SEARCH ERROR:', error);

    return res.status(error.statusCode || 500).json({
      message: error.statusCode === 400
        ? error.message
        : 'Failed to search trip'
    });
  }
};


// SaveTrip
exports.saveTrip = async (req, res) => {
  try {
    const {
      destination,
      days,
      budget,
      people,
      hotels,
      restaurants,
      itinerary,
      searchedAt
    } = req.body;


    const tripSearchDate = searchedAt
      ? new Date(searchedAt)
      : new Date();

    // Sanitize the customer's selected hotel and restaurants.
    const selectedHotels = sanitizePlaces(
      Array.isArray(hotels) ? hotels : []
    );

    const selectedRestaurants = sanitizePlaces(
      Array.isArray(restaurants) ? restaurants : []
    );

    // Require exactly one hotel and at least one restaurant.
    if (
      selectedHotels.length !== 1 ||
      selectedRestaurants.length === 0
    ) {
      return res.status(400).json({
        message: 'Please select one hotel and at least one restaurant.'
      });
    }

    // Create a consistent identity for selected places.
    const getSelectionIdentity = (places) =>
      places
        .map((place) =>
          `${String(place.name || '').trim().toLowerCase()}|${String(place.address || '').trim().toLowerCase()}`
        )
        .sort();

    // Find trips with the same basic itinerary details.
    const existingTrips = await Trip.find({
      userId: req.userId,
      destination,
      days,
      budget,
      people,
      itinerary
    });

    // Compare the actual customer selections too.
    const selectedHotelIdentity = JSON.stringify(
      getSelectionIdentity(selectedHotels)
    );

    const selectedRestaurantIdentity = JSON.stringify(
      getSelectionIdentity(selectedRestaurants)
    );

    const existingTrip = existingTrips.find((trip) => {
      const existingHotelIdentity = JSON.stringify(
        getSelectionIdentity(sanitizePlaces(trip.hotels))
      );

      const existingRestaurantIdentity = JSON.stringify(
        getSelectionIdentity(sanitizePlaces(trip.restaurants))
      );

      return (
        existingHotelIdentity === selectedHotelIdentity &&
        existingRestaurantIdentity === selectedRestaurantIdentity
      );
    });

    if (existingTrip) {
      return res.status(200).json({
        message: 'This trip is already saved!',
        alreadySaved: true,
        trip: {
          ...existingTrip.toObject(),
          hotels: sanitizePlaces(existingTrip.hotels),
          restaurants: sanitizePlaces(existingTrip.restaurants)
        }
      });
    }

    // Save only the customer's selected places.
    const trip = await Trip.create({
      userId: req.userId,
      destination,
      days,
      budget,
      people,
      hotels: selectedHotels,
      restaurants: selectedRestaurants,
      itinerary,
      searchedAt: tripSearchDate
    });

    return res.status(201).json({
      message: 'Trip saved successfully',
      alreadySaved: false,
      trip: {
        ...trip.toObject(),
        hotels: sanitizePlaces(trip.hotels),
        restaurants: sanitizePlaces(trip.restaurants)
      }
    });

  } catch (error) {
    console.error('SAVE TRIP ERROR:', error);

    return res.status(500).json({
      message: 'Failed to save trip'
    });
  }
};

// getSaved Trips
exports.getSavedTrips = async (req, res) => {
  try {
    const rawTrips = await Trip.find({ userId: req.userId }).sort({ createdAt: -1 }).lean();
    // Trips saved before the key-leak fix still hold `image` URLs containing the Google key
    // in MongoDB; never return those fields to the client.
    const trips = rawTrips.map((t) => ({
      ...t,
      hotels: sanitizePlaces(t.hotels),
      restaurants: sanitizePlaces(t.restaurants)
    }));
    return res.status(200).json({
      count: trips.length,
      trips
    });
  } catch (error) {
    console.error('GET TRIPS ERROR:', error);
    return res.status(500).json({ message: 'Failed to load saved trips' });
  }
};

exports.deleteTrip = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid trip ID' });
    }

    const trip = await Trip.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!trip) {
      return res.status(404).json({ message: 'Trip not found' });
    }

    return res.status(200).json({ message: 'Trip deleted successfully' });
  } catch (error) {
    console.error('DELETE TRIP ERROR:', error);
    return res.status(500).json({ message: 'Failed to delete trip' });
  }
};