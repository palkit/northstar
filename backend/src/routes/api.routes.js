import { Router } from 'express'
import multer from 'multer'
import { analytics, uploadToAnalytics } from '../services/analytics.service.js'
import { ask, insights, summarizeInsightEvidence } from '../services/groq.service.js'
import { makeReport } from '../services/report.service.js'
import { askLimit, insightsLimit, reportLimit, uploadLimit } from '../middleware/rateLimiter.js'
import { env } from '../config/env.js'

const router = Router()
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.maxUploadMb * 1024 * 1024, files: 1 } })
const datasetPath = (id, suffix = '') => `/internal/datasets/${encodeURIComponent(id)}${suffix}`
const runTool = async (id, name, args) => (await analytics('post', `${datasetPath(id)}/tools/${name}`, args)).data

router.get('/health', async (_req, res, next) => {
  try { const result = await analytics('get', '/internal/health'); res.json({ status: 'ok', services: { analytics: result.data.status } }) } catch (error) { next(error) }
})
router.post('/datasets', uploadLimit, upload.single('dataset'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ detail: 'Choose a CSV or Excel file.' })
    if (!/\.(csv|xlsx|xls)$/i.test(req.file.originalname)) return res.status(415).json({ detail: 'Upload a CSV or Excel file.' })
    res.json(await uploadToAnalytics(req.file))
  } catch (error) { next(error) }
})
router.get('/datasets/:id', async (req, res, next) => { try { res.json((await analytics('get', datasetPath(req.params.id))).data) } catch (error) { next(error) } })
router.get('/datasets/:id/profile', async (req, res, next) => { try { res.json((await analytics('get', datasetPath(req.params.id, '/profile'))).data) } catch (error) { next(error) } })
router.get('/datasets/:id/eda', async (req, res, next) => { try { res.json((await analytics('get', datasetPath(req.params.id, '/eda'))).data) } catch (error) { next(error) } })
router.get('/datasets/:id/kpis', async (req, res, next) => { try { res.json((await analytics('get', datasetPath(req.params.id, '/kpis'))).data) } catch (error) { next(error) } })
for (const action of ['preview', 'apply']) router.post(`/datasets/:id/clean/${action}`, async (req, res, next) => { try { res.json((await analytics('post', datasetPath(req.params.id, `/clean/${action}`), req.body)).data) } catch (error) { next(error) } })
router.post('/datasets/:id/clean/reset', async (req, res, next) => { try { res.json((await analytics('post', datasetPath(req.params.id, '/clean/reset'), {})).data) } catch (error) { next(error) } })
router.post('/datasets/:id/chart', async (req, res, next) => { try { res.json((await analytics('post', datasetPath(req.params.id, '/chart'), req.body)).data) } catch (error) { next(error) } })
router.get('/datasets/:id/download', async (req, res, next) => {
  try {
    const response = await analytics('get', datasetPath(req.params.id, `/download?source=${req.query.source === 'original' ? 'original' : 'current'}`), undefined, { accept: 'stream' })
    res.set('content-type', response.headers['content-type'] || 'application/octet-stream')
    res.set('content-disposition', response.headers['content-disposition'] || 'attachment; filename="dataset.csv"')
    response.data.pipe(res)
  } catch (error) { next(error) }
})
router.delete('/datasets/:id', async (req, res, next) => { try { res.json((await analytics('delete', datasetPath(req.params.id))).data) } catch (error) { next(error) } })
router.post('/insights', insightsLimit, async (req, res, next) => {
  try {
    if (typeof req.body?.dataset_id !== 'string') return res.status(422).json({ detail: 'dataset_id is required.' })
    const data = (await analytics('get', datasetPath(req.body.dataset_id))).data
    res.json(await insights(summarizeInsightEvidence(data)))
  } catch (error) { next(error) }
})
router.post('/ask', askLimit, async (req, res, next) => {
  try {
    const { dataset_id: id, question } = req.body || {}
    if (typeof id !== 'string' || typeof question !== 'string' || question.trim().length < 3 || question.length > 2000) return res.status(422).json({ detail: 'Provide a dataset ID and a question between 3 and 2000 characters.' })
    await analytics('get', datasetPath(id, '/profile'))
    const result = await ask(id, question.trim(), runTool)
    res.json(result)
  } catch (error) { next(error) }
})
router.get('/datasets/:id/report.pdf', reportLimit, async (req, res, next) => {
  try { const report = await makeReport(req.params.id); res.type('application/pdf').attachment(report.filename).send(report.buffer) } catch (error) { next(error) }
})

export default router
