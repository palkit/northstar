import './config/loadEnv.js'
import { app } from './app.js'
import { env } from './config/env.js'

const server = app.listen(env.port, '0.0.0.0', () => console.log(`Northstar Node API listening on ${env.port}`))
const shutdown = () => server.close(() => process.exit(0))
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
