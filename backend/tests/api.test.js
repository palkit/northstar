import test from 'node:test'
import assert from 'node:assert/strict'
import { app } from '../src/app.js'
import { ask, insights, parseInsightSections, summarizeInsightEvidence, tools } from '../src/services/groq.service.js'
import { buildReportPdf, formatReportText } from '../src/services/report.service.js'

const mockedGroq = (...messages) => ({ chat: { completions: { create: async () => ({ choices: [{ message: messages.shift() }] }) } } })

test('unknown public API routes return a JSON 404', async () => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/no-such-route`)
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { detail: 'API endpoint not found.' })
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

test('public API permits the configured local frontend origin', async () => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/no-such-route`, { headers: { origin: 'http://localhost:5173' } })
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173')
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

test('upload route rejects file types outside CSV and Excel', async () => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  try {
    const form = new FormData()
    form.append('dataset', new Blob(['name\nNorthstar'], { type: 'text/plain' }), 'notes.txt')
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/datasets`, { method: 'POST', body: form })
    assert.equal(response.status, 415)
    assert.match((await response.json()).detail, /CSV or Excel/)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

test('Ask Your Data exposes the six fixed analytical tools only', () => {
  assert.deepEqual(tools.map(tool => tool.function.name), [
    'dataset_overview', 'column_summary', 'aggregate', 'top_categories', 'correlation', 'trend_summary',
  ])
  for (const tool of tools) assert.equal(tool.function.parameters.additionalProperties, false)
})

test('AI requests fail with a clear service error when the Groq key is missing', async () => {
  await assert.rejects(() => ask('dataset-id', 'question', async () => ({})), error => error.status === 503 && /GROQ_API_KEY/.test(error.message))
})

test('Ask Your Data executes a predefined tool and explains its verified result', async () => {
  const calls = []
  const result = await ask('dataset-1', 'Which region has highest sales?', async (...args) => {
    calls.push(args)
    return { groups: [{ value: 'North', value_result: 25 }] }
  }, mockedGroq(
    { role: 'assistant', tool_calls: [{ id: 'call-1', function: { name: 'aggregate', arguments: JSON.stringify({ column: 'Sales', operation: 'sum', group_by: 'Region' }) } }] },
    { role: 'assistant', content: 'North has the highest total sales at 25.' },
  ))
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], ['dataset-1', 'aggregate', { column: 'Sales', operation: 'sum', group_by: 'Region' }])
  assert.equal(result.answer, 'North has the highest total sales at 25.')
  assert.equal(result.tool_results[0].result.groups[0].value_result, 25)
})

test('Ask Your Data rejects tool arguments outside the declared schema', async () => {
  let executed = false
  const groq = mockedGroq({ role: 'assistant', tool_calls: [{ id: 'call-1', function: { name: 'aggregate', arguments: JSON.stringify({ column: 'Sales', operation: 'sum', code: 'print(1)' }) } }] })
  await assert.rejects(() => ask('dataset-1', 'total sales?', async () => { executed = true }, groq), error => error.status === 422)
  assert.equal(executed, false)
})

test('Ask Your Data rejects missing required tool arguments before execution', async () => {
  let executed = false
  const groq = mockedGroq({ role: 'assistant', tool_calls: [{ id: 'call-1', function: { name: 'column_summary', arguments: '{}' } }] })
  await assert.rejects(() => ask('dataset-1', 'summarize a column', async () => { executed = true }, groq), error => error.status === 422)
  assert.equal(executed, false)
})

test('AI Insights sends supplied verified results to the configured model', async () => {
  let request
  const groq = { chat: { completions: { create: async value => { request = value; return { choices: [{ message: { content: 'Sales total is 42 in the supplied results.' } }] } } } } }
  const facts = { kpis: [{ label: 'Sales total', value: 42 }] }
  const result = await insights(facts, groq)
  assert.equal(request.model, 'openai/gpt-oss-120b')
  assert.deepEqual(JSON.parse(request.messages[1].content), facts)
  assert.equal(result.text, 'Sales total is 42 in the supplied results.')
})

test('AI Insights parses its requested section headings into displayable sections', () => {
  const sections = parseInsightSections('## 1. Executive Summary\nA short summary.\n\n**Key Findings**  \n- Sales total is 42.')
  assert.deepEqual(sections, [
    { title: 'Executive Summary', text: 'A short summary.' },
    { title: 'Key Findings', text: '- Sales total is 42.' },
  ])
})

test('AI evidence is compact and excludes preview rows while retaining backend summaries', () => {
  const evidence = summarizeInsightEvidence({
    filename: 'sales.csv', profile: { rows: 2, columns_count: 1, missing_values: 0, duplicate_rows: 0, columns: [{ name: 'Sales', dtype: 'int64', kind: 'numeric', missing: 0, unique: 2, statistics: { mean: 21 } }] },
    kpis: [{ label: 'Sales total', value: 42 }],
    eda: { numerical: { Sales: { mean: 21 } }, correlation_pairs: [{ column_a: 'Sales', column_b: 'Profit', correlation: 0.5 }], categorical: {}, outliers: {}, date_trends: {} },
    preview: [{ Sales: 10 }, { Sales: 32 }],
  })
  assert.equal(evidence.dataset.rows, 2)
  assert.deepEqual(evidence.strongest_correlations[0], { column_a: 'Sales', column_b: 'Profit', correlation: 0.5 })
  assert.equal('preview' in evidence, false)
})

test('Ask Your Data rate limit blocks requests after the configured allowance', async () => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/ask`
    const responses = []
    for (let index = 0; index < 21; index++) responses.push(await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }))
    assert.equal(responses[19].status, 422)
    assert.equal(responses[20].status, 429)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

test('PDF report generation returns a valid PDF and sanitizes unsupported text glyphs', async () => {
  const report = await buildReportPdf({
    filename: 'Quarterly ■ sales.csv',
    profile: { rows: 2, columns_count: 2, missing_values: 0, duplicate_rows: 0 },
    kpis: [{ label: 'Sales total', value: 42 }],
    eda: { numerical: { Sales: { mean: 21, median: 21, min: 10, max: 32, std: 15 } }, categorical: { Region: [{ value: 'München ■', count: 2 }] } },
  }, { available: true, text: 'Observed result ≈ 42 → stable' })
  assert.equal(report.subarray(0, 5).toString(), '%PDF-')
  assert.ok(report.length > 1000)
  assert.equal(report.includes(Buffer.from('■')), false)
  assert.equal(formatReportText('**Key observations**\n* **Sales** rose ≈ 42 → 50.'), 'Key observations\n- Sales rose ~ 42 to 50.')
  assert.equal(formatReportText('Profit changed by −6,599.978\n• A finding'), 'Profit changed by -6,599.978\n- A finding')
})
