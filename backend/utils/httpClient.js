const axios = require('axios');

const httpClient = axios.create({
  timeout: 8000,
  headers: {
    'User-Agent': 'TripSmart/2.0 (Travel Planner Portfolio App)'
  }
});

async function fetchWithRetry(config, retries = 2, baseDelayMs = 300) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await httpClient(config);
    } catch (err) {
      lastError = err;
      const status = err.response?.status;
      const isRetryable =
        !status || status === 429 || (status >= 500 && status <= 599);

      if (!isRetryable || attempt === retries) {
        break;
      }

      const delay = baseDelayMs * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

module.exports = { httpClient, fetchWithRetry };
