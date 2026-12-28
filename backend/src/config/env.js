const integer = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback
const analyticsAddress = (process.env.ANALYTICS_SERVICE_URL || 'http://localhost:8001').replace(/\/$/, '')

export const env = {
  port: integer(process.env.PORT, 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendOrigins: (process.env.FRONTEND_URL || 'http://localhost:5173').split(',').map(x => x.trim()).filter(Boolean),
  analyticsUrl: `${/^https?:\/\//i.test(analyticsAddress) ? '' : 'http://'}${analyticsAddress}`,
  analyticsToken: process.env.ANALYTICS_SERVICE_TOKEN || '',
  groqKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  groqTimeoutMs: integer(process.env.GROQ_TIMEOUT_SECONDS, 30) * 1000,
  maxUploadMb: integer(process.env.MAX_UPLOAD_MB, 25),
}
