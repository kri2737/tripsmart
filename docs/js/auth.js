const messageEl = document.getElementById('message');

function wireAuthForm(formId, path, buildBody, successMessage) {
  const form = document.getElementById(formId);
  if (!form) return;

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    window.ui.showSpinner(messageEl);

    try {
      const data = await window.api.fetch(path, { method: 'POST', body: buildBody(), auth: false });
      window.api.setToken(data.token);
      messageEl.textContent = successMessage;
      window.location.href = 'search.html';
    } catch (error) {
      messageEl.textContent = error.message;
      button.disabled = false;
    }
  });
}

wireAuthForm(
  'loginForm',
  '/api/auth/login',
  () => ({
    email: document.getElementById('email').value,
    password: document.getElementById('password').value
  }),
  'Login successful!'
);

wireAuthForm(
  'signUpForm',
  '/api/auth/register',
  () => ({
    name: document.getElementById('name').value,
    email: document.getElementById('email').value,
    password: document.getElementById('password').value
  }),
  'Registration successful!'
);