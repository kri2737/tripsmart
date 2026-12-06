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
  description: z.string().min(1).max(300),
  estimatedCost: z.coerce.number().min(0).max(1_000_000)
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

function formatItineraryMarkdown(structuredDays, totalActivityCost, totalTripCost) {
  const dayBlocks = structuredDays.map((d) => {
    const lines = d.activities.map(
      (a) => `- ${a.timeOfDay}: ${a.description} - Approx cost: Rs.${Math.round(a.estimatedCost)}`
    );
    return `**Day ${d.day}**\n${lines.join('\n')}`;
  });

  return `${dayBlocks.join('\n\n')}\n\n**Total Activity Cost: Rs.${Math.round(totalActivityCost)}**\n**Total Trip Cost (Hotel + Food + Activities): Rs.${Math.round(totalTripCost)}**`;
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

exports.searchTrip = async (req, res) => {
  const startTime = Date.now();
  try {
    const { destination, days, budget, people } = req.body;
    const numDays = Number(days);
    const numPeople = Number(people);
    const numBudget = Number(budget);
    const roomsRequired = Math.max(1, Math.ceil(numPeople / 2));

    const { hotels, restaurants, destinationImage } = await getTripResources(destination);

    const lodgingAndFoodCeiling = numBudget * 0.7;

    const calcHotelCost = (h) => (h ? h.estimatedPerNight * roomsRequired * numDays : 0);
    const calcFoodCost = (r) => (r ? r.estimatedPerMeal * MEALS_PER_DAY * numDays * numPeople : 0);

    const hotelsByRating = [...hotels].sort((a, b) => (b.rating || 0) - (a.rating || 0));
    const restaurantsByRating = [...restaurants].sort((a, b) => (b.rating || 0) - (a.rating || 0));

    let chosenHotel = hotelsByRating[0] || null;
    let chosenRestaurant = restaurantsByRating[0] || null;

    if (calcHotelCost(chosenHotel) + calcFoodCost(chosenRestaurant) > lodgingAndFoodCeiling) {
      const affordableHotels = hotelsByRating.filter(
        (h) => calcHotelCost(h) <= lodgingAndFoodCeiling * 0.5
      );
      const affordableRestaurants = restaurantsByRating.filter(
        (r) => calcFoodCost(r) <= lodgingAndFoodCeiling * 0.5
      );

      chosenHotel =
        affordableHotels[0] ||
        [...hotels].sort((a, b) => a.estimatedPerNight - b.estimatedPerNight)[0] ||
        null;
      chosenRestaurant =
        affordableRestaurants[0] ||
        [...restaurants].sort((a, b) => a.estimatedPerMeal - b.estimatedPerMeal)[0] ||
        null;
    }

    const hotelCost = calcHotelCost(chosenHotel);
    const foodCost = calcFoodCost(chosenRestaurant);
    const committedCost = hotelCost + foodCost;
    const activityBudget = Math.max(numBudget - committedCost, 0);

    const completion = await openai.chat.completions.create({
      model: 'openai/gpt-oss-120b',
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are a travel itinerary planner. Output strictly valid JSON matching this exact schema: {"days":[{"day":1,"activities":[{"timeOfDay":"Morning","description":"...","estimatedCost":500},{"timeOfDay":"Afternoon","description":"...","estimatedCost":600},{"timeOfDay":"Evening","description":"...","estimatedCost":700}]}]}. Keep each description concise (max 15 words). Do not include markdown or extra keys.'
        },
        {
          role: 'user',
          content: `Plan a ${numDays}-day itinerary for ${destination} for ${numPeople} people.
Hotel: "${chosenHotel?.name || 'Local Boutique Hotel'}" (${roomsRequired} room(s), Rs.${hotelCost} total).
Primary Restaurant: "${chosenRestaurant?.name || 'Local Cuisine Spot'}" (Rs.${foodCost} total for meals).
Remaining activity budget across all ${numDays} days: Rs.${activityBudget}.
Keep the sum of all activity estimatedCost values close to but <= Rs.${activityBudget}. Mention the hotel and restaurant naturally in the schedule.`
        }
      ]
    });

    const rawJson = JSON.parse(completion.choices[0].message.content);
    const validatedItinerary = aiItinerarySchema.parse(rawJson);

    const computedActivityCost = validatedItinerary.days.reduce(
      (sum, d) => sum + d.activities.reduce((daySum, act) => daySum + act.estimatedCost, 0),
      0
    );
    const totalTripCost = committedCost + computedActivityCost;
    const remainingBudget = numBudget - totalTripCost;
    const isOverBudget = totalTripCost > numBudget;

    const itinerary = formatItineraryMarkdown(
      validatedItinerary.days,
      computedActivityCost,
      totalTripCost
    );

    const latencyMs = Date.now() - startTime;

    return res.status(200).json({
      destination,
      days: numDays,
      people: numPeople,
      roomsRequired,
      budget: numBudget,
      hotels,
      restaurants,
      chosenHotel,
      chosenRestaurant,
      itineraryDays: validatedItinerary.days,
      itinerary,
      destinationImage,
      budgetBreakdown: {
        roomsRequired,
        hotelCost,
        foodCost,
        activityBudget,
        computedActivityCost,
        estimatedCommitted: committedCost,
        totalTripCost,
        remainingBudget,
        total: numBudget,
        status: isOverBudget ? 'over_budget' : 'within_budget'
      },
      meta: {
        latencyMs,
        venueSource: hotels[0]?.source || 'none'
      }
    });
  } catch (error) {
    console.error('SEARCH ERROR:', error);
    return res.status(500).json({ message: 'Failed to search trip' });
  }
};

exports.saveTrip = async (req, res) => {
  try {
    const { destination, days, budget, people, hotels, restaurants, itinerary } = req.body;
    const trip = await Trip.create({
      userId: req.userId,
      destination,
      days,
      budget,
      people,
      hotels: sanitizePlaces(hotels),
      restaurants: sanitizePlaces(restaurants),
      itinerary
    });
    return res.status(201).json({
      message: 'Trip saved successfully',
      trip: { ...trip.toObject(), hotels: sanitizePlaces(trip.hotels), restaurants: sanitizePlaces(trip.restaurants) }
    });
  } catch (error) {
    console.error('SAVE TRIP ERROR:', error);
    return res.status(500).json({ message: 'Failed to save trip' });
  }
};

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