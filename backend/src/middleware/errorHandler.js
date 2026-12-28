export function errorHandler(error, req, res, _next) {
  const unavailable = ['ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT'].includes(error?.code)
  const status = Number(error?.response?.status || error?.status || (error?.code === 'LIMIT_FILE_SIZE' ? 413 : unavailable ? 503 : 500))
  const detail = unavailable
    ? 'An application service is unavailable. Check that the analytics service is running and try again.'
    : error?.response?.data?.detail || error?.response?.data?.message || error.message || 'Internal server error.'
  if (status >= 500) console.error(`${req.method} ${req.path}: ${String(detail).slice(0, 240)}`)
  res.status(status).json({ detail: typeof detail === 'string' ? detail : 'Request failed.' })
}

export function notFound(_req, res) {
  res.status(404).json({ detail: 'API endpoint not found.' })
}
