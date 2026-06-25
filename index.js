const express = require('express');
const jwt = require('jsonwebtoken');
const { Resend } = require('resend');

const app = express();
const TOKEN_ISSUER = 'church-link-cloud-run';
const TOKEN_AUDIENCE = 'email-verification';

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '16kb' }));

function getRequiredEnv(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) {
    throw new Error(`${name} is not configured.`);
  }

  return value;
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function buildVerificationLink(req, token) {
  const configuredBaseUrl = String(process.env.VERIFICATION_BASE_URL || '').trim();
  const baseUrl = configuredBaseUrl || `${req.protocol}://${req.get('host')}`;

  let verificationUrl;
  try {
    verificationUrl = new URL('/verify', baseUrl);
  } catch (_error) {
    throw new Error('VERIFICATION_BASE_URL must be a valid absolute URL.');
  }

  verificationUrl.searchParams.set('token', token);
  return verificationUrl.toString();
}

function buildVerificationEmailHtml(verificationLink) {
  return `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #111827;">
      <h2>Verify your email</h2>
      <p>Use the button below to verify your email address. This link expires in 1 hour.</p>
      <p>
        <a href="${verificationLink}" style="display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;">Verify Email</a>
      </p>
      <p>If the button does not work, copy and paste this link into your browser:</p>
      <p><a href="${verificationLink}">${verificationLink}</a></p>
    </div>
  `;
}

function buildVerificationEmailText(verificationLink) {
  return [
    'Verify your email address.',
    'This link expires in 1 hour.',
    '',
    verificationLink,
  ].join('\n');
}

app.post('/send-verification', async (req, res) => {
  const email = normalizeEmail(req.body && req.body.email);

  if (!email) {
    return res.status(400).json({ error: 'Email is required.' });
  }

  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }

  try {
    const token = jwt.sign(
      { email },
      getRequiredEnv('JWT_SECRET'),
      {
        expiresIn: '1h',
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
        subject: email,
      },
    );
    const verificationLink = buildVerificationLink(req, token);
    const resend = new Resend(getRequiredEnv('RESEND_API_KEY'));
    const { error } = await resend.emails.send({
      from: getRequiredEnv('RESEND_FROM_EMAIL'),
      to: email,
      subject: 'Verify your email',
      html: buildVerificationEmailHtml(verificationLink),
      text: buildVerificationEmailText(verificationLink),
    });

    if (error) {
      throw new Error(error.message || 'Resend failed to send the verification email.');
    }

    return res.status(202).json({ message: 'Verification email sent.' });
  } catch (error) {
    console.error('send-verification failed', error);
    return res.status(500).json({ error: 'Failed to send verification email.' });
  }
});

app.get('/verify', (req, res) => {
  const token = String(req.query.token || '').trim();

  if (!token) {
    return res.status(400).json({ error: 'token query parameter is required.' });
  }

  try {
    const decoded = jwt.verify(token, getRequiredEnv('JWT_SECRET'), {
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });

    if (!decoded || typeof decoded !== 'object' || !decoded.email) {
      return res.status(400).json({ error: 'Invalid verification token.' });
    }

    return res.status(200).send('Email verified successfully');
  } catch (error) {
    console.error('verify failed', error);
    return res.status(400).json({ error: 'Invalid or expired verification token.' });
  }
});

app.use((error, _req, res, next) => {
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'Request body must be valid JSON.' });
  }

  return next(error);
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });
}

module.exports = app;