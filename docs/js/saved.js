document.getElementById('logoutButton').addEventListener('click', function () {
  window.api.logout();
});

let allTrips = [];

function formatSearchDate(dateValue) {
  if (!dateValue) return 'Search date unavailable';

  const date = new Date(dateValue);

  if (Number.isNaN(date.getTime())) {
    return 'Search date unavailable';
  }

  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

async function loadSavedTrips() {
  const messageEl = document.getElementById('message');
  messageEl.textContent = '';

  try {
    const data = await window.api.fetch('/api/trips/saved');
    allTrips = data.trips || [];

    if (allTrips.length === 0) {
      document.getElementById('tripsList').textContent = 'No saved trips yet.';
      return;
    }

    const tripsHTML = allTrips.map((trip) => `
      <div class="tripCard" data-id="${window.escapeHTML(trip._id)}">
       <div class="tripHeader">
         <h3>${window.escapeHTML(trip.destination)}</h3>
         <span class="tripDate">
           ${window.escapeHTML(formatSearchDate(trip.searchedAt || trip.createdAt))}
         </span>
       </div>

       <p>${window.escapeHTML(trip.days)} days • ₹${window.escapeHTML(trip.budget)} • ${window.escapeHTML(trip.people)} people</p>
        <div class="tripDetails" style="display:none;"></div>
      </div>
    `).join('');

    document.getElementById('tripsList').innerHTML = tripsHTML;
    addCardClickListeners();
  } catch (error) {
    messageEl.textContent = error.message;
  }
}

function addCardClickListeners() {
  document.querySelectorAll('.tripCard').forEach((card) => {
    card.addEventListener('click', function (e) {
      if (e.target.classList.contains('deleteButton')) return;

      const tripId = this.getAttribute('data-id');
      const trip = allTrips.find((t) => t._id === tripId);
      const detailsDiv = this.querySelector('.tripDetails');

      if (detailsDiv.style.display === 'none') {
        const hotelNames = (trip.hotels || []).map((h) => window.escapeHTML(h.name)).join(', ') || 'None';
        const restaurantNames = (trip.restaurants || []).map((r) => window.escapeHTML(r.name)).join(', ') || 'None';
        const formattedItinerary = window.escapeHTML(trip.itinerary || '')
          .replace(/\n/g, '<br>')
          .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');

        detailsDiv.innerHTML = `
          <h4>Selected Hotel</h4>
          <p>${hotelNames}</p>
          <h4>Selected Restaurants</h4>
          <p>${restaurantNames}</p>
          <h4>Itinerary</h4>
          <div>${formattedItinerary}</div>
          <button class="deleteButton" data-id="${window.escapeHTML(trip._id)}">Delete Trip</button>
        `;
        detailsDiv.style.display = 'block';
      } else {
        detailsDiv.style.display = 'none';
      }
    });
  });
}

document.getElementById('tripsList').addEventListener('click', async function (e) {
  if (!e.target.classList.contains('deleteButton')) return;

  e.stopPropagation();
  const button = e.target;
  const tripId = button.getAttribute('data-id');
  button.disabled = true;

  try {
    await window.api.fetch(`/api/trips/${encodeURIComponent(tripId)}`, { method: 'DELETE' });
    loadSavedTrips();
  } catch (error) {
    document.getElementById('message').textContent = error.message;
    button.disabled = false;
  }
});

loadSavedTrips();