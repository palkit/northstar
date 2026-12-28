import axios from 'axios'
import { env } from '../config/env.js'

const client = axios.create({ baseURL: env.analyticsUrl, timeout: 120000, maxBodyLength: Infinity, maxContentLength: Infinity })

export async function analytics(method, path, data, headers = {}) {
  const response = await client.request({ method, url: path, data, headers: { ...(env.analyticsToken ? { 'x-internal-token': env.analyticsToken } : {}), ...headers }, responseType: headers.accept || 'json' })
  return response
}

export async function uploadToAnalytics(file) {
  const body = new FormData()
  body.append('dataset', new Blob([file.buffer], { type: file.mimetype }), file.originalname)
  return (await analytics('post', '/internal/datasets', body)).data
}
