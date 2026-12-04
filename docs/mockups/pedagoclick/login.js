'use strict';

const sampleAccounts = {
  teacher: 'demo.teacher',
  adviser: 'demo.adviser',
  admin: 'demo.admin',
};
const samplePassword = 'PedagoclickDemo';
const form = document.getElementById('login-form');
const username = document.getElementById('username');
const password = document.getElementById('login-password');
const passwordToggle = document.getElementById('password-toggle');
const error = document.getElementById('login-error');
const status = document.getElementById('login-status');
const roleButtons = document.querySelectorAll('[data-demo-role]');

function setPasswordVisible(visible) {
  password.type = visible ? 'text' : 'password';
  passwordToggle.textContent = visible ? 'Hide' : 'Show';
  passwordToggle.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
}

function showError(message = '') {
  error.hidden = !message;
  error.textContent = message;
  for (const field of [username, password]) {
    if (message) {
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', error.id);
    } else {
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-describedby');
    }
  }
}

function highlightAccount(role) {
  roleButtons.forEach(button => button.setAttribute('aria-pressed', button.dataset.demoRole === role));
}

for (const button of roleButtons) {
  button.addEventListener('click', () => {
    const role = button.dataset.demoRole;
    username.value = sampleAccounts[role];
    password.value = samplePassword;
    setPasswordVisible(false);
    showError();
    highlightAccount(role);
    status.textContent = button.textContent + ' sample account is ready. Select Sign in to continue.';
  });
}

passwordToggle.addEventListener('click', () => setPasswordVisible(password.type === 'password'));
form.addEventListener('input', () => {
  showError();
  highlightAccount(null);
  status.textContent = '';
});
form.addEventListener('submit', event => {
  event.preventDefault();
  const login = username.value.trim().toLowerCase();
  const role = Object.keys(sampleAccounts).find(key => sampleAccounts[key] === login);
  if (!role || password.value !== samplePassword) {
    showError('Those details did not match a sample account. Choose a role below to fill in the form.');
    return;
  }

  const destination = new URL('index.html', window.location.href);
  destination.searchParams.set('role', role);
  window.location.assign(destination);
});

window.addEventListener('pageshow', event => {
  if (event.persisted) {
    form.reset();
    setPasswordVisible(false);
    highlightAccount(null);
    showError();
    status.textContent = '';
  }
});
