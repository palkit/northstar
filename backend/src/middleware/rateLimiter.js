import rateLimit from 'express-rate-limit'

export const uploadLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { detail: 'Upload limit reached. Try again later.' } })
export const insightsLimit = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false, message: { detail: 'AI insights rate limit reached.' } })
export const askLimit = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { detail: 'Ask Your Data rate limit reached.' } })
export const reportLimit = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { detail: 'Report rate limit reached.' } })
