import dotenv from 'dotenv'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
dotenv.config({ path: path.join(backendDir, '.env') })
try {
  const rootEnv = dotenv.parse(readFileSync(path.resolve(backendDir, '..', '.env')))
  for (const key of ['GROQ_API_KEY', 'GROQ_MODEL', 'GROQ_TIMEOUT_SECONDS']) {
    if (process.env[key] === undefined && rootEnv[key] !== undefined) process.env[key] = rootEnv[key]
  }
} catch {}
