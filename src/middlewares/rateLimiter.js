const rateLimit = require('express-rate-limit');

// Applies to every request in production - a coarse, cheap first line of defense against
// abusive traffic on top of whatever sits in front of this service (LB/WAF).
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  skipSuccessfulRequests: false,
  message: { success: false, message: 'Too many requests, please try again later.' },
});

module.exports = { globalLimiter };
