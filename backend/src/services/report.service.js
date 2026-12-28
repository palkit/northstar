import PDFDocument from 'pdfkit'
import { analytics } from './analytics.service.js'
import { insights, summarizeInsightEvidence } from './groq.service.js'

const asciiText = value => String(value ?? '')
  .replace(/[\u2010-\u2015]/g, '-')
  .replace(/\u2212/g, '-')
  .replace(/\u2022/g, '-')
  .replace(/\u00a0/g, ' ')
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201c\u201d]/g, '"')
  .replace(/\u2192/g, ' to ')
  .replace(/\u2248/g, '~')
  .normalize('NFKD')
  .replace(/[^\x20-\x7e\r\n\t]/g, '?')
const formatReportText = value => asciiText(value)
  .replace(/^\s*[-*]\s+/gm, '- ')
  .replace(/\*\*/g, '')
  .replace(/^#{1,6}\s*/gm, '')
  .replace(/[ \t]+/g, ' ')
  .trim()

export async function buildReportPdf(data, ai) {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${asciiText(data.filename)} analytics report` } })
  const chunks = []
  doc.on('data', chunk => chunks.push(chunk))
  const complete = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject) })
  doc.fontSize(21).fillColor('#17365d').text('Analytics report')
  doc.moveDown(0.3).fontSize(11).fillColor('#536273').text(asciiText(data.filename))
  doc.moveDown().fontSize(15).fillColor('#142033').text('Dataset overview')
  doc.fontSize(10).text(`Records: ${data.profile.rows}    Columns: ${data.profile.columns_count}    Missing cells: ${data.profile.missing_values}    Duplicate rows: ${data.profile.duplicate_rows}`)
  if (data.cleaning_summary) {
    const summary = data.cleaning_summary
    doc.moveDown(0.5).fontSize(12).text('Applied cleaning')
    doc.fontSize(10).text(`Rows removed: ${summary.rows_removed}; duplicates removed: ${summary.duplicates_removed}; missing values filled: ${summary.missing_values_filled}`)
    if (summary.columns_modified?.length) doc.text(`Columns modified: ${asciiText(summary.columns_modified.join(', '))}`)
    if (summary.columns_removed?.length) doc.text(`Columns removed: ${asciiText(summary.columns_removed.join(', '))}`)
  }
  doc.moveDown().fontSize(15).text('KPIs')
  data.kpis.forEach(kpi => doc.fontSize(10).text(asciiText(`${kpi.label}: ${kpi.value}`)))
  doc.moveDown().fontSize(15).text('Numerical summaries')
  for (const [name, item] of Object.entries(data.eda.numerical)) doc.fontSize(9).text(asciiText(`${name}: mean ${item.mean}; median ${item.median}; min ${item.min}; Q1 ${item.q1}; Q3 ${item.q3}; max ${item.max}; standard deviation ${item.std}; skew ${item.skew}; kurtosis ${item.kurtosis}`))
  const correlations = data.eda.correlation_pairs || []
  if (correlations.length) {
    doc.moveDown().fontSize(15).text('Strongest correlations')
    correlations.slice(0, 8).forEach(item => doc.fontSize(9).text(asciiText(`${item.column_a} and ${item.column_b}: ${item.correlation}`)))
  }
  const [categoryName, categoryValues] = Object.entries(data.eda.categorical)[0] || []
  if (categoryName && categoryValues?.length) {
    doc.moveDown().fontSize(15).text(asciiText(`Leading categories - ${categoryName}`))
    categoryValues.slice(0, 8).forEach(item => doc.fontSize(9).text(asciiText(`${item.value}  ${'#'.repeat(Math.min(24, Math.max(1, Math.round(item.count / categoryValues[0].count * 24))))}  ${item.count}`)))
  }
  doc.moveDown().fontSize(15).text('AI insights')
  if (ai.sections?.length) {
    ai.sections.forEach(section => {
      doc.moveDown(0.35).fontSize(11).fillColor('#17365d').text(asciiText(section.title))
      doc.fontSize(9).fillColor('#142033').text(formatReportText(section.text), { lineGap: 2 })
    })
  } else {
    doc.fontSize(10).fillColor('#142033').text(formatReportText(ai.text || 'AI insights were unavailable when this report was generated.'))
  }
  doc.end()
  await complete
  return Buffer.concat(chunks)
}

export { formatReportText }

export async function makeReport(datasetId) {
  const data = (await analytics('get', `/internal/datasets/${encodeURIComponent(datasetId)}`)).data
  const facts = summarizeInsightEvidence(data)
  let ai = { available: false, text: 'AI insights were not available when this report was generated.' }
  try { ai = await insights(facts) } catch {}
  return {
    buffer: await buildReportPdf(data, ai),
    filename: `${data.filename.replace(/\.[^.]+$/, '')}-analytics-report.pdf`,
  }
}
