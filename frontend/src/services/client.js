import axios from 'axios'

const client = axios.create({ baseURL: '/api', timeout: 120000 })
const path = (id, suffix = '') => `/datasets/${encodeURIComponent(id)}${suffix}`
export const uploadDataset = async file => { const body = new FormData(); body.append('dataset', file); return (await client.post('/datasets', body)).data }
export const getDataset = async id => (await client.get(path(id))).data
export const previewCleaning = async (id, body) => (await client.post(path(id, '/clean/preview'), body)).data
export const applyCleaning = async (id, body) => (await client.post(path(id, '/clean/apply'), body)).data
export const resetCleaning = async id => (await client.post(path(id, '/clean/reset'))).data
export const createChart = async (id, body) => (await client.post(path(id, '/chart'), body)).data
export const getInsights = async id => (await client.post('/insights', { dataset_id: id })).data
export const askQuestion = async (id, question) => (await client.post('/ask', { dataset_id: id, question })).data
export const downloadDataset = async (id, source = 'current') => download(path(id, `/download?source=${source}`), 'dataset.csv')
export const downloadReport = async id => download(path(id, '/report.pdf'), 'analytics-report.pdf')
async function download(url, fallback) { const response = await client.get(url, { responseType: 'blob' }); const filename = /filename="?([^";]+)"?/i.exec(response.headers['content-disposition'] || '')?.[1] || fallback; const objectUrl = URL.createObjectURL(response.data); const anchor = document.createElement('a'); anchor.href = objectUrl; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(objectUrl) }
export const errorMessage = error => error?.response?.data?.detail || error.message || 'Request failed.'
