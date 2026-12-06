require('dotenv').config();
const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const { sanitizePlaces } = require('../utils/sanitizePlace');

const apply = process.argv.includes('--apply');

async function main() {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set');
  await mongoose.connect(process.env.MONGO_URI);

  const trips = await Trip.collection.find({}, { projection: { hotels: 1, restaurants: 1 } }).toArray();
  const ops = [];
  let withKeyUrl = 0;

  for (const trip of trips) {
    const before = JSON.stringify([trip.hotels, trip.restaurants]);
    if (/[?&]key=/.test(before)) withKeyUrl += 1;
    const hotels = sanitizePlaces(trip.hotels);
    const restaurants = sanitizePlaces(trip.restaurants);
    if (JSON.stringify([hotels, restaurants]) !== before) {
      ops.push({ updateOne: { filter: { _id: trip._id }, update: { $set: { hotels, restaurants } } } });
    }
  }

  console.log(`Trips scanned: ${trips.length}`);
  console.log(`Trips containing a key= URL: ${withKeyUrl}`);
  console.log(`Trips that would be rewritten: ${ops.length}`);

  if (!apply) console.log('Dry run only. Re-run with --apply to write changes.');
  else if (ops.length) console.log(`Updated ${(await Trip.collection.bulkWrite(ops)).modifiedCount} trips.`);

  await mongoose.disconnect();
}

main().catch((err) => { console.error('Scrub failed:', err.message); process.exit(1); });