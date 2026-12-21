import rateLimit from 'express-rate-limit';

export function createEndpointRateLimiter(options: {
  windowMs: number;
  max: number;
  message: string;
}) {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: options.message,
      },
    },
  });
}

export const authRateLimiter = createEndpointRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: 'Too many authentication requests. Please try again later.',
});

export const authSensitiveRateLimiter = createEndpointRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many login or password reset attempts. Please try again in 15 minutes.',
});

export const webhookRateLimiter = createEndpointRateLimiter({
  windowMs: 60 * 1000,
  max: 600,
  message: 'Too many webhook requests. Please slow down.',
});

export const templateGenerateRateLimiter = createEndpointRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many template generation requests. Please try again later.',
});

export const emailValidationRateLimiter = createEndpointRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many email validation requests. Please try again later.',
});

export const unsubscribeRateLimiter = createEndpointRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many unsubscribe requests. Please try again later.',
});
