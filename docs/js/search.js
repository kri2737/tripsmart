
document.getElementById('logoutButton').addEventListener('click', function () {
  window.api.logout();
});

let currentTripData = null;

// Images always come through our own /api/photos proxy.
function resolvePhotoUrl(item) {
  if (item.photoReference) {
    return `${window.API_BASE_URL}/api/photos/${encodeURIComponent(item.photoReference)}`;
  }
  return '';
}

document.getElementById('search').addEventListener('submit', async function (e) {
  e.preventDefault();

  const searchButton = e.target.querySelector('button[type="submit"]');
  const messageEl = document.getElementById('message');
  const resultEl = document.getElementById('result');
  const saveButton = document.getElementById('saveButton');

  const destination = document.getElementById('destination').value;
  const days = Number(document.getElementById('days').value);
  const people = Number(document.getElementById('people').value);
  const budget = Number(document.getElementById('budget').value);

  window.ui.showSpinner(messageEl);
  resultEl.textContent = '';
  saveButton.style.display = 'none';
  saveButton.disabled = true;
  searchButton.disabled = true;

  try {
    const data = await window.api.fetch('/api/trips/search', {
      method: 'POST',
      body: { destination, days, budget, people }
    });

    messageEl.textContent = '';

    currentTripData = {
      ...data,
      hotels: [],
      restaurants: []
    };

    saveButton.style.display = 'block';

    // Hotel recommendations: one selection allowed.
    const hotelsHTML = (data.hotels || []).map((hotel, index) => {
      const photoUrl = resolvePhotoUrl(hotel);

      return `
        <div class="card">
          ${photoUrl ? `<img src="${window.escapeHTML(photoUrl)}" class="cardImage" alt="${window.escapeHTML(hotel.name)}">` : ''}
          <div class="cardBody">
            <h4>${window.escapeHTML(hotel.name)}</h4>
            <p>${window.escapeHTML(hotel.address || 'Address unavailable')}</p>
            <p>⭐ ${window.escapeHTML(hotel.rating || 'N/A')}</p>
            <p>Est. Per Room / Night: ₹${window.escapeHTML(hotel.estimatedPerNight ?? 'N/A')}</p>

            <label>
              <input
                type="radio"
                name="selectedHotel"
                class="hotel-selection"
                value="${index}"
              >
              Select this hotel
            </label>
          </div>
        </div>
      `;
    }).join('');

    // Restaurant recommendations: multiple selections allowed.
    const restaurantsHTML = (data.restaurants || []).map((restaurant, index) => {
      const photoUrl = resolvePhotoUrl(restaurant);

      return `
        <div class="card">
          ${photoUrl ? `<img src="${window.escapeHTML(photoUrl)}" class="cardImage" alt="${window.escapeHTML(restaurant.name)}">` : ''}
          <div class="cardBody">
            <h4>${window.escapeHTML(restaurant.name)}</h4>
            <p>${window.escapeHTML(restaurant.address || 'Address unavailable')}</p>
            <p>⭐ ${window.escapeHTML(restaurant.rating || 'N/A')}</p>
            <p>Est. Per Meal: ₹${window.escapeHTML(restaurant.estimatedPerMeal ?? 'N/A')}</p>

            <label>
              <input
                type="checkbox"
                class="restaurant-selection"
                value="${index}"
              >
              Select this restaurant
            </label>
          </div>
        </div>
      `;
    }).join('');

    const itineraryFormatted = window.escapeHTML(data.itinerary || '')
      .replace(/\n/g, '<br>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');

    resultEl.innerHTML = `
      ${data.destinationImage ? `<img src="${window.escapeHTML(data.destinationImage)}" class="destinationBanner" alt="${window.escapeHTML(data.destination)}">` : ''}

      <h2>Hotels</h2>
      <div class="cardContainer">
        ${hotelsHTML || '<p>No hotels found.</p>'}
      </div>

      <h2>Restaurants</h2>
      <div class="cardContainer">
        ${restaurantsHTML || '<p>No restaurants found.</p>'}
      </div>

      <h2>Itinerary</h2>
      <div class="itinerary">${itineraryFormatted}</div>

      <h2>Estimated Trip Budget</h2>
      <div id="budgetSummary">
        <p>Select one hotel and at least one restaurant to calculate your estimated trip cost.</p>
      </div>
    `;

    // Budget calculation.
    const hotelOptions = data.hotels || [];
    const restaurantOptions = data.restaurants || [];

    const budgetSummary = document.getElementById('budgetSummary');

    function updateBudgetSummary() {
      const selectedHotelIndex = document.querySelector(
        '.hotel-selection:checked'
      )?.value;

      const selectedHotel =
        selectedHotelIndex !== undefined
          ? hotelOptions[Number(selectedHotelIndex)]
          : null;

      const selectedRestaurants = Array.from(
        document.querySelectorAll('.restaurant-selection:checked')
      ).map((input) => restaurantOptions[Number(input.value)]);

      const roomsRequired = Math.ceil(people / 2);
      const nights = Math.max(days - 1, 0);

      const hotelPrice = Number(selectedHotel?.estimatedPerNight);

      const hotelPriceAvailable =
        selectedHotel !== null &&
        selectedHotel.estimatedPerNight !== null &&
        selectedHotel.estimatedPerNight !== undefined &&
        Number.isFinite(hotelPrice) &&
        hotelPrice >= 0;

      const hotelCost = hotelPriceAvailable
        ? hotelPrice * roomsRequired * nights
        : null;

      const restaurantPrices = selectedRestaurants.map(
        (restaurant) => Number(restaurant.estimatedPerMeal)
      );

      const restaurantPricesAvailable =
        selectedRestaurants.length > 0 &&
        restaurantPrices.every(
          (price) => Number.isFinite(price) && price >= 0
        );

      const averageMealCost = restaurantPricesAvailable
        ? restaurantPrices.reduce((sum, price) => sum + price, 0) /
          restaurantPrices.length
        : null;

      const restaurantCost = restaurantPricesAvailable
        ? averageMealCost * 3 * days * people
        : null;

      const activityCost =
        Number(data.budgetBreakdown?.computedActivityCost) || 0;

      const estimatesAvailable =
        hotelCost !== null && restaurantCost !== null;

      const totalCost = estimatesAvailable
        ? hotelCost + restaurantCost + activityCost
        : null;

      const remainingBudget = estimatesAvailable
        ? budget - totalCost
        : null;

      // Save only the customer's selected recommendations.
      currentTripData.hotels = selectedHotel ? [selectedHotel] : [];
      currentTripData.restaurants = selectedRestaurants;

      // Enable saving after both selections are made.
      saveButton.disabled =
        !selectedHotel ||
        selectedRestaurants.length === 0 ||
        !estimatesAvailable ||
        remainingBudget < 0;

      budgetSummary.innerHTML = `
        <p>Selected hotel: ${selectedHotel ? window.escapeHTML(selectedHotel.name) : 'Not selected'}</p>

        <p>Rooms required: ${roomsRequired}</p>

        <p>Hotel cost:
          ${hotelCost !== null
            ? `₹${Math.round(hotelCost).toLocaleString('en-IN')}`
            : 'Estimate unavailable'}
        </p>

        <p>Selected restaurants: ${selectedRestaurants.length}</p>

        <p>Restaurant cost:
          ${restaurantCost !== null
            ? `₹${Math.round(restaurantCost).toLocaleString('en-IN')}`
            : 'Estimate unavailable'}
        </p>

        <p>Activity cost:
          ₹${Math.round(activityCost).toLocaleString('en-IN')}
        </p>

        <hr>

        <h3>Total estimated cost:
          ${totalCost !== null
            ? `₹${Math.round(totalCost).toLocaleString('en-IN')}`
            : 'Incomplete estimate'}
        </h3>

        <p>Remaining budget:
          ${remainingBudget !== null
            ? `₹${Math.round(remainingBudget).toLocaleString('en-IN')}`
            : 'Unavailable'}
        </p>

        <p>
          ${remainingBudget === null
            ? 'Some selected recommendations do not have usable price estimates.'
            : remainingBudget >= 0
              ? 'Within budget'
              : 'Over budget'}
        </p>

        ${!selectedHotel ? '<p>Please select a hotel.</p>' : ''}
        ${!selectedRestaurants.length ? '<p>Please select at least one restaurant.</p>' : ''}
      `;
    }

    document.querySelectorAll('.hotel-selection').forEach((input) => {
      input.addEventListener('change', updateBudgetSummary);
    });

    document.querySelectorAll('.restaurant-selection').forEach((input) => {
      input.addEventListener('change', updateBudgetSummary);
    });

    updateBudgetSummary();

  } catch (error) {
    messageEl.textContent = error.message;

  } finally {
    searchButton.disabled = false;
  }
});

// Save selected hotel and restaurants.
document.getElementById('saveButton').addEventListener('click', async function () {
  const saveButton = this;
  const messageEl = document.getElementById('message');

  if (
    !currentTripData ||
    !currentTripData.hotels?.length ||
    !currentTripData.restaurants?.length
  ) {
    messageEl.textContent = 'Please select one hotel and at least one restaurant.';
    return;
  }

  saveButton.disabled = true;

  try {
    const response = await window.api.fetch('/api/trips/save', {
      method: 'POST',
      body: currentTripData
    });

    console.log('SAVE RESPONSE:', response);

    messageEl.textContent = response.message;

  } catch (error) {
    messageEl.textContent = error.message;

  } finally {
    saveButton.disabled = false;
  }
});
