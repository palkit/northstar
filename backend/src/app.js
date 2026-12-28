import express from 'express'
import cors from 'cors'
import api from './routes/api.routes.js'
import { env } from './config/env.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'

export const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(cors({ origin(origin, callback) { if (!origin || env.frontendOrigins.includes(origin)) return callback(null, true); callback(Object.assign(new Error('Origin is not allowed.'), { status: 403 })) }, methods: ['GET','POST','DELETE','OPTIONS'], allowedHeaders: ['Content-Type'] }))
app.use(express.json({ limit: '1mb' }))
app.use('/api', api)
app.use(notFound)
app.use(errorHandler)
