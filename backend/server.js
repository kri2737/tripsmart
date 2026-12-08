require('dotenv').config();
const env = require('./config/env');
const mongoose = require('mongoose');
const app = require('./app');

mongoose
  .connect(env.MONGO_URI)
  .then(() => {
    console.log('MongoDB Connected');
    app.listen(env.PORT, () => console.log(`Server running on port ${env.PORT}`));
  })
  .catch((err) => {
    console.error('Connection failed', err);
    process.exit(1);
  });