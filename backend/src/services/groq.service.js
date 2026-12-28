import Groq from 'groq-sdk'
import { env } from '../config/env.js'

const client = () => {
  if (!env.groqKey) throw Object.assign(new Error('AI is unavailable. Set GROQ_API_KEY on the Node backend.'), { status: 503 })
  return new Groq({ apiKey: env.groqKey, timeout: env.groqTimeoutMs, maxRetries: 1 })
}

export const insightHeadings = [
  'Executive Summary',
  'Key Findings',
  'Performance Analysis',
  'Trends and Patterns',
  'Correlation Analysis',
  'Outliers and Anomalies',
  'Data Quality Observations',
  'Actionable Recommendations',
]

export function parseInsightSections(text = '') {
  const sections = []
  let active = null
  for (const line of String(text).split(/\r?\n/)) {
    const heading = line.trim()
      .replace(/^#{1,6}\s*/, '')
      .replace(/[*_`]/g, '')
      .replace(/^\d+\s*[.)]\s*/, '')
      .replace(/[\s:：]+$/, '')
      .trim()
    const title = insightHeadings.find(value => value.toLowerCase() === heading.toLowerCase())
    if (title) {
      active = { title, text: '' }
      sections.push(active)
    } else if (active) {
      active.text = `${active.text}${active.text ? '\n' : ''}${line}`
    }
  }
  return sections.map(section => ({ ...section, text: section.text.trim() })).filter(section => section.text)
}

export function summarizeInsightEvidence(data) {
  const profile = data.profile || {}
  const eda = data.eda || {}
  const dateTrends = Object.fromEntries(Object.entries(eda.date_trends || {}).slice(0, 4).map(([dateColumn, measures]) => [
    dateColumn,
    Object.fromEntries(Object.entries(measures).slice(0, 4).map(([measure, points]) => [
      measure,
      points.length <= 6 ? points : [...points.slice(0, 3), ...points.slice(-3)],
    ])),
  ]))
  return {
    dataset: { filename: data.filename, rows: profile.rows, columns: profile.columns_count },
    data_quality: {
      missing_values: profile.missing_values,
      duplicate_rows: profile.duplicate_rows,
      cleaning_summary: data.cleaning_summary || null,
    },
    columns: (profile.columns || []).slice(0, 40).map(({ name, dtype, kind, identifier, missing, unique, statistics, most_common, type_warning }) => ({
      name, dtype, kind, identifier, missing, unique, statistics, most_common, type_warning,
    })),
    kpis: (data.kpis || []).slice(0, 12),
    numerical_summaries: Object.fromEntries(Object.entries(eda.numerical || {}).slice(0, 20)),
    categorical_distributions: Object.fromEntries(Object.entries(eda.categorical || {}).slice(0, 8).map(([name, values]) => [name, values.slice(0, 5)])),
    strongest_correlations: (eda.correlation_pairs || []).slice(0, 10),
    outliers: Object.fromEntries(Object.entries(eda.outliers || {}).slice(0, 15)),
    date_trends: dateTrends,
  }
}

export const tools = [
  { type: 'function', function: { name: 'dataset_overview', description: 'Get rows, columns, missing cells and duplicate counts.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'column_summary', description: 'Summarize one dataset column.', parameters: { type: 'object', properties: { column: { type: 'string' } }, required: ['column'], additionalProperties: false } } },
  { type: 'function', function: { name: 'aggregate', description: 'Calculate a supported aggregate for a numeric column, optionally grouped.', parameters: { type: 'object', properties: { column: { type: 'string' }, operation: { type: 'string', enum: ['sum','mean','median','min','max','count'] }, group_by: { type: 'string' } }, required: ['column','operation'], additionalProperties: false } } },
  { type: 'function', function: { name: 'top_categories', description: 'Count the most common values in a column.', parameters: { type: 'object', properties: { column: { type: 'string' } }, required: ['column'], additionalProperties: false } } },
  { type: 'function', function: { name: 'correlation', description: 'Calculate the correlation of two numerical columns.', parameters: { type: 'object', properties: { column_a: { type: 'string' }, column_b: { type: 'string' } }, required: ['column_a','column_b'], additionalProperties: false } } },
  { type: 'function', function: { name: 'trend_summary', description: 'Summarize observed values in order; do not forecast.', parameters: { type: 'object', properties: { column: { type: 'string' }, group_by: { type: 'string' } }, required: ['column','group_by'], additionalProperties: false } } },
]

export async function insights(verified, groqClient = client()) {
  const response = await groqClient.chat.completions.create({ model: env.groqModel, temperature: 0.2, max_tokens: 1400, messages: [
    { role: 'system', content: `Write a concise business analysis using ONLY the verified evidence in the user JSON. Do not calculate, estimate, or invent any numerical result, column name, category, or business purpose. If a requested section has no supporting evidence, say that evidence is unavailable. Label interpretations as interpretations. Do not claim causality, predict future values, or recommend machine learning. Return all eight sections in this exact order, using each exact heading on its own line and 1–3 concise paragraphs or bullets below it: ${insightHeadings.map((heading, index) => `${index + 1}. ${heading}`).join('; ')}.` },
    { role: 'user', content: JSON.stringify(verified) },
  ] })
  const text = response.choices[0]?.message?.content || ''
  return { available: true, model: env.groqModel, text, sections: parseInsightSections(text), facts: verified }
}

export async function ask(datasetId, question, executeTool, groqClient = client()) {
  const messages = [
    { role: 'system', content: 'Answer about the current dataset only. Use the provided tools for all numerical facts. Never run code or SQL. Explain only tool results; say when unsupported. At most three tool rounds.' },
    { role: 'user', content: question },
  ]
  const verified = []
  for (let round = 0; round < 3; round++) {
    const response = await groqClient.chat.completions.create({ model: env.groqModel, temperature: 0.1, max_tokens: 1000, messages, tools, tool_choice: 'auto' })
    const message = response.choices[0]?.message
    if (!message) throw new Error('AI returned an empty response.')
    messages.push(message)
    if (!message.tool_calls?.length) return { available: true, model: env.groqModel, answer: message.content || 'I could not find a supported answer.', tool_results: verified }
    for (const call of message.tool_calls) {
      const name = call.function?.name
      const definition = tools.find(tool => tool.function.name === name)
      if (!definition) throw Object.assign(new Error('Unsupported analytical tool.'), { status: 422 })
      let args
      try { args = JSON.parse(call.function.arguments || '{}') } catch { throw Object.assign(new Error('AI returned invalid tool arguments.'), { status: 422 }) }
      const allowed = Object.keys(definition.function.parameters.properties)
      const required = definition.function.parameters.required || []
      if (!args || typeof args !== 'object' || Array.isArray(args)
        || Object.keys(args).some(key => !allowed.includes(key))
        || required.some(key => typeof args[key] !== 'string' || !args[key].trim())
        || Object.values(args).some(value => typeof value !== 'string')) {
        throw Object.assign(new Error('AI returned invalid tool arguments.'), { status: 422 })
      }
      const result = await executeTool(datasetId, name, args)
      verified.push({ tool: name, arguments: args, result })
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) })
    }
  }
  throw Object.assign(new Error('AI tool round limit reached.'), { status: 422 })
}
