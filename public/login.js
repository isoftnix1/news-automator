const el = {
  alert: document.getElementById('authAlert'),
  googleLoginBtn: document.getElementById('googleLoginBtn'),
  oauthHint: document.getElementById('oauthHint'),
  tabs: document.querySelectorAll('.auth-tab'),
  authTabsWrap: document.getElementById('authTabs'),

  loginForm: document.getElementById('loginForm'),
  loginEmail: document.getElementById('loginEmail'),
  loginPassword: document.getElementById('loginPassword'),
  loginSubmitBtn: document.getElementById('loginSubmitBtn'),

  registerForm: document.getElementById('registerForm'),
  regName: document.getElementById('regName'),
  regEmail: document.getElementById('regEmail'),
  regPassword: document.getElementById('regPassword'),
  regSubmitBtn: document.getElementById('regSubmitBtn'),

  otpForm: document.getElementById('otpForm'),
  otpEmailLabel: document.getElementById('otpEmailLabel'),
  otpInput: document.getElementById('otpInput'),
  otpSubmitBtn: document.getElementById('otpSubmitBtn'),
  resendOtpBtn: document.getElementById('resendOtpBtn'),
  backToLoginBtn: document.getElementById('backToLoginBtn')
};

let pendingEmail = '';

function showAlert(message, type = 'error') {
  el.alert.textContent = message;
  el.alert.className = `auth-alert ${type}`;
  el.alert.style.display = 'block';
}

function clearAlert() {
  el.alert.style.display = 'none';
}

function switchMode(mode) {
  clearAlert();
  el.tabs.forEach(t => t.classList.toggle('active', t.dataset.mode === mode));
  el.authTabsWrap.style.display = mode === 'otp' ? 'none' : 'flex';
  el.loginForm.style.display = mode === 'login' ? 'flex' : 'none';
  el.registerForm.style.display = mode === 'register' ? 'flex' : 'none';
  el.otpForm.style.display = mode === 'otp' ? 'flex' : 'none';
}

function showOtpScreen(email, infoMessage) {
  pendingEmail = email;
  el.otpEmailLabel.textContent = email;
  el.otpInput.value = '';
  switchMode('otp');
  if (infoMessage) showAlert(infoMessage, 'info');
}

el.tabs.forEach(tab => {
  tab.addEventListener('click', () => switchMode(tab.dataset.mode));
});

el.backToLoginBtn.addEventListener('click', () => switchMode('login'));

el.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert();
  el.loginSubmitBtn.disabled = true;
  el.loginSubmitBtn.textContent = 'Signing in...';

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: el.loginEmail.value.trim(),
        password: el.loginPassword.value
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      window.location.href = '/';
      return;
    }
    if (data.requiresVerification) {
      showOtpScreen(data.email || el.loginEmail.value.trim(), data.error);
      return;
    }
    showAlert(data.error || 'Login failed');
  } catch (err) {
    showAlert('Network error: ' + err.message);
  } finally {
    el.loginSubmitBtn.disabled = false;
    el.loginSubmitBtn.textContent = 'Sign In';
  }
});

el.registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert();
  el.regSubmitBtn.disabled = true;
  el.regSubmitBtn.textContent = 'Sending OTP...';

  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: el.regName.value.trim(),
        email: el.regEmail.value.trim(),
        password: el.regPassword.value
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      const msg = data.devOtp
        ? `${data.message} (Test OTP: ${data.devOtp})`
        : data.message;
      showOtpScreen(data.email, msg);
      return;
    }
    showAlert(data.error || 'Registration failed');
  } catch (err) {
    showAlert('Network error: ' + err.message);
  } finally {
    el.regSubmitBtn.disabled = false;
    el.regSubmitBtn.textContent = 'Send Verification OTP';
  }
});

el.otpForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert();
  el.otpSubmitBtn.disabled = true;
  el.otpSubmitBtn.textContent = 'Verifying...';

  try {
    const res = await fetch('/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: pendingEmail,
        otp: el.otpInput.value.trim()
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      window.location.href = '/';
      return;
    }
    showAlert(data.error || 'Verification failed');
  } catch (err) {
    showAlert('Network error: ' + err.message);
  } finally {
    el.otpSubmitBtn.disabled = false;
    el.otpSubmitBtn.textContent = 'Verify & Open Dashboard';
  }
});

el.resendOtpBtn.addEventListener('click', async () => {
  if (!pendingEmail) return;
  clearAlert();
  el.resendOtpBtn.disabled = true;
  try {
    const res = await fetch('/api/auth/resend-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: pendingEmail })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      const msg = data.devOtp ? `${data.message} (Test OTP: ${data.devOtp})` : data.message;
      showAlert(msg, 'info');
    } else {
      showAlert(data.error || 'Could not resend OTP');
    }
  } catch (err) {
    showAlert('Network error: ' + err.message);
  } finally {
    el.resendOtpBtn.disabled = false;
  }
});

async function init() {
  const params = new URLSearchParams(window.location.search);
  const errParam = params.get('error');
  if (errParam) showAlert(errParam);

  try {
    const meRes = await fetch('/api/auth/me');
    if (meRes.ok) {
      window.location.href = '/';
      return;
    }
  } catch {}

  try {
    const provRes = await fetch('/api/auth/providers');
    const prov = await provRes.json();
    if (!prov.googleOAuthEnabled) {
      el.googleLoginBtn.classList.add('disabled');
      el.oauthHint.style.display = 'block';
      el.oauthHint.textContent = 'Add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env to enable Google Sign-In.';
    }
  } catch {}
}

document.addEventListener('DOMContentLoaded', init);
