const env = require('./config/env');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/authRoutes');
const tripRoutes = require('./routes/tripRoutes');
const { proxyPhoto } = require('./controllers/tripController');

const app = express();
app.set('trust proxy', 1);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

const allowedOrigins = new Set([
  'https://kri2737.github.io',
  ...env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
]);
if (env.NODE_ENV !== 'production') {
  ['http://localhost:5500', 'http://127.0.0.1:5500', 'http://localhost:3000', 'http://localhost:63342']
    .forEach((o) => allowedOrigins.add(o));
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true
  })
);

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path.startsWith('/photos/'),
  message: { message: 'Too many requests, please try again later.' }
});
app.use('/api', generalLimiter);

const photoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 150,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many image requests, please try again later.' }
});

app.use(express.json({ limit: '50kb' }));

app.use('/api/auth', authRoutes);
app.use('/api/trips', tripRoutes);
app.get('/api/photos/:ref', photoLimiter, proxyPhoto);

app.get('/', (req, res) => res.json({ message: 'Tripsmart API is running' }));

app.use('/api', (req, res) => res.status(404).json({ message: 'Not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.message === 'Not allowed by CORS') return res.status(403).json({ message: 'CORS policy: origin not allowed' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON payload' });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request body too large' });
  console.error('UNHANDLED ERROR:', err);
  return res.status(500).json({ message: 'Internal server error' });
});

module.exports = app;