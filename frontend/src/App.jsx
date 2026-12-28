import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useClientStore } from './clientStore'
import * as api from './services/client'

const NAV = [['overview','Overview','◫'],['kpis','KPI dashboard','∑'],['preview','Data preview','▤'],['cleaning','Data cleaning','✳'],['profile','Data profile','◷'],['eda','Exploration','∿'],['charts','Visualizations','▥'],['intelligence','Intelligence','✧'],['reports','Reports','⇩']]
const PlotChart = lazy(() => import('./components/PlotChart'))
const DEFAULT_CLEAN = { missing_strategy:'keep', remove_duplicates:false, drop_columns_threshold:null, trim_whitespace:false, empty_strings_to_missing:false, case_columns:[], case_strategy:'lower', conversions:{} }
const pretty = value => typeof value === 'number' ? new Intl.NumberFormat(undefined,{maximumFractionDigits:3}).format(value) : value ?? '—'
function chartSelection(dataset, chartType, x, y) {
  const columns = dataset?.profile?.columns || []
  const numbers = (dataset?.profile?.numeric_columns || []).filter(name => !columns.find(column => column.name === name)?.identifier)
  const categories = columns.filter(column => column.kind === 'categorical' && !column.identifier).map(column => column.name)
  const allowedX = chartType === 'histogram' || chartType === 'scatter' ? numbers : columns.map(column => column.name)
  const preferredX = chartType === 'histogram' || chartType === 'scatter' ? numbers[0] : categories[0] || numbers[0] || columns[0]?.name
  const selectedX = allowedX.includes(x) ? x : preferredX
  const measures = numbers.filter(name => name !== selectedX)
  const selectedY = chartType === 'histogram' ? undefined : measures.includes(y) ? y : measures[0]
  return { x: selectedX, y: selectedY, numbers, allowedX }
}
const insightRequests = new Map()
const getInsightsOnce = datasetId => {
  if (insightRequests.has(datasetId)) return insightRequests.get(datasetId)
  const request = api.getInsights(datasetId).finally(() => {
    if (insightRequests.get(datasetId) === request) insightRequests.delete(datasetId)
  })
  insightRequests.set(datasetId, request)
  return request
}

function Upload({ onUpload, busy, error, serverStatus, pendingFile, onRetry }) {
  const [drag, setDrag] = useState(false)
  const handle = file => file && !busy && onUpload(file)
  const statusTitle = busy ? 'Processing your dataset…' : pendingFile ? 'Waiting for the server…' : serverStatus === 'warming' ? 'Waking the analytics server…' : 'Drop your dataset here'
  const statusText = busy ? 'Validating file and calculating its profile' : pendingFile ? `${pendingFile.name} will upload automatically when the server is ready` : serverStatus === 'warming' ? 'Choose a file now and it will upload as soon as the server is ready' : serverStatus === 'failed' ? 'Choose a file to queue it, then retry the server connection' : 'or select a file from your computer'
  return <main className="upload-page"><div className="upload-intro"><span className="eyebrow">NORTHSTAR · DATA WORKSPACE</span><h1>Make better decisions<br/><em>with your data.</em></h1><p>Upload a CSV or Excel file to inspect quality, explore patterns and ask questions grounded in your numbers.</p></div><label className={`upload-box ${drag?'drag':''}`} onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);handle(e.dataTransfer.files?.[0])}}><input type="file" accept=".csv,.xlsx,.xls" disabled={busy} onChange={e=>{handle(e.target.files?.[0]);e.currentTarget.value=''}}/><span className="upload-symbol">↑</span><strong>{statusTitle}</strong><span>{statusText}</span><small>CSV · XLSX · XLS · up to 25 MB</small><b>{busy?'Please wait':pendingFile?'Queued':serverStatus==='warming'?'Starting…':'Choose file'}</b></label>{serverStatus==='failed'&&<button className="upload-retry" onClick={onRetry}>Retry server connection</button>}{error&&<p className="error-banner">{error}</p>}<div className="upload-foot">Private temporary sessions · Pandas-powered analysis · Verified AI explanations</div></main>
}

function Table({ rows, columns }) { if (!rows?.length) return <div className="empty">No rows to show.</div>; const keys=columns||Object.keys(rows[0]); return <div className="table-wrap"><table><thead><tr>{keys.map(key=><th key={key}>{key}</th>)}</tr></thead><tbody>{rows.map((row,index)=><tr key={index}>{keys.map(key=><td key={key}>{pretty(row[key])}</td>)}</tr>)}</tbody></table></div> }

function Cleaning({ dataset, store }) {
  const [options, setOptions] = useState(DEFAULT_CLEAN)
  const preview = store.cleaningPreview
  const update = change => setOptions(current => ({ ...current, ...change }))
  const isCurrentPreview = JSON.stringify(preview?.options) === JSON.stringify(options)
  const toggleCaseColumn = (column, enabled) => {
    const caseColumns = enabled
      ? [...new Set([...options.case_columns, column])]
      : options.case_columns.filter(value => value !== column)
    update({ case_columns: caseColumns })
  }

  return <div className="clean-grid">
    <section className="panel">
      <h2>Review cleaning operations</h2>
      <p>Preview changes on a copy. The original upload stays available.</p>
      <label>Missing values
        <select value={options.missing_strategy} onChange={event => update({ missing_strategy: event.target.value })}>
          <option value="keep">Keep as-is</option>
          <option value="drop_rows">Drop rows with missing values</option>
          <option value="fill_numeric_mean">Fill numerical columns with mean</option>
          <option value="fill_numeric_median">Fill numerical columns with median</option>
          <option value="fill_numeric_mode">Fill numerical columns with mode</option>
          <option value="fill_categorical_mode">Fill categorical columns with mode</option>
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={options.remove_duplicates} onChange={event => update({ remove_duplicates: event.target.checked })} />Remove duplicate rows</label>
      <label className="check"><input type="checkbox" checked={options.trim_whitespace} onChange={event => update({ trim_whitespace: event.target.checked })} />Trim text whitespace</label>
      <label className="check"><input type="checkbox" checked={options.empty_strings_to_missing} onChange={event => update({ empty_strings_to_missing: event.target.checked })} />Treat blank text as missing</label>
      <label>Drop columns when missing rate exceeds
        <select value={options.drop_columns_threshold ?? ''} onChange={event => update({ drop_columns_threshold: event.target.value === '' ? null : Number(event.target.value) })}>
          <option value="">Keep all columns</option>{[25, 50, 75, 90].map(value => <option key={value} value={value}>{value}%</option>)}
        </select>
      </label>
      <details>
        <summary>Normalize text casing</summary>
        <label>Case style
          <select value={options.case_strategy} onChange={event => update({ case_strategy: event.target.value })}>
            <option value="lower">lowercase</option><option value="upper">UPPERCASE</option><option value="title">Title Case</option>
          </select>
        </label>
        {dataset.profile.categorical_columns.map(column => <label className="check" key={column}>
          <input type="checkbox" checked={options.case_columns.includes(column)} onChange={event => toggleCaseColumn(column, event.target.checked)} />{column}
        </label>)}
      </details>
      <details>
        <summary>Column type conversions</summary>
        {dataset.profile.columns.map(column => <label key={column.name}>{column.name} · {column.dtype}
          {column.type_warning && <small>{column.type_warning.message}</small>}
          <select value={options.conversions[column.name] || ''} onChange={event => {
            const conversions = { ...options.conversions }
            if (event.target.value) conversions[column.name] = event.target.value
            else delete conversions[column.name]
            update({ conversions })
          }}>
            <option value="">Keep original</option><option value="integer">Integer</option><option value="float">Float</option><option value="string">String</option><option value="datetime">Date/time</option>
          </select>
        </label>)}
      </details>
      <div className="actions">
        <button className="primary" disabled={store.busy} onClick={() => store.preview(options)}>{store.busy ? 'Preparing preview…' : 'Preview changes'}</button>
        <button disabled={!dataset.is_cleaned || store.busy} onClick={() => { setOptions(DEFAULT_CLEAN); store.reset() }}>Reset to original</button>
      </div>
      {dataset.cleaning_summary && <div className="applied-summary">
        <h3>Last applied cleaning</h3>
        <p>{dataset.cleaning_summary.rows_removed} rows removed · {dataset.cleaning_summary.duplicates_removed} duplicates removed · {dataset.cleaning_summary.missing_values_filled} missing values filled</p>
        {!!dataset.cleaning_summary.columns_modified.length && <p>Columns modified: {dataset.cleaning_summary.columns_modified.join(', ')}</p>}
        {!!dataset.cleaning_summary.failed_conversions.length && <ConversionFailures failures={dataset.cleaning_summary.failed_conversions} />}
      </div>}
    </section>

    <section className="panel">
      <h2>Duplicate rows</h2>
      <p>{dataset.profile.duplicate_rows} duplicate row(s); preview shows matching rows and keeps the first copy if removal is applied.</p>
      {dataset.duplicate_preview?.length ? <Table rows={dataset.duplicate_preview} /> : <div className="empty">No duplicate rows detected.</div>}
      {preview && <>
        <h2>Proposed changes</h2>
        <div className="metric-row">
          <Metric label="Rows removed" value={preview.summary.rows_removed} />
          <Metric label="Duplicates removed" value={preview.summary.duplicates_removed} />
          <Metric label="Missing values filled" value={preview.summary.missing_values_filled} />
        </div>
        <p>Rows {preview.before.rows} → {preview.after.rows}; columns {preview.summary.columns_before} → {preview.summary.columns_after}; missing cells {preview.before.missing_values} → {preview.after.missing_values}.</p>
        {!!preview.summary.columns_modified.length && <p>Columns modified: {preview.summary.columns_modified.join(', ')}</p>}
        {!!preview.summary.columns_removed.length && <p>Columns removed: {preview.summary.columns_removed.join(', ')}</p>}
        {!!preview.summary.unfilled_columns.length && <p className="warning">No non-empty values were available to fill: {preview.summary.unfilled_columns.join(', ')}.</p>}
        {!!preview.summary.failed_conversions.length && <ConversionFailures failures={preview.summary.failed_conversions} />}
        <h3>Preview of cleaned data</h3>
        <Table rows={preview.preview} />
        <button className="primary" disabled={!isCurrentPreview || store.busy} onClick={() => store.apply(preview.options)}>Apply reviewed changes</button>
        {!isCurrentPreview && <small className="warning">Settings changed; preview again before applying.</small>}
      </>}
    </section>
  </div>
}

function ConversionFailures({ failures }) {
  return <div className="warning"><strong>Conversions not applied:</strong><ul>{failures.map(failure => <li key={`${failure.column}-${failure.target}`}>{failure.column}: {failure.message}</li>)}</ul></div>
}

function Metric({label,value,detail}) { return <article className="metric"><span>{label}</span><strong>{pretty(value)}</strong>{detail&&<small>{detail}</small>}</article> }

function EDA({ dataset }) {
  const numerical = Object.entries(dataset.eda.numerical || {})
  const correlations = dataset.eda.correlation_pairs || []
  const outliers = Object.entries(dataset.eda.outliers || {}).map(([column, values]) => ({ column, ...values }))
  const categorical = Object.entries(dataset.eda.categorical || {}).flatMap(([column, values]) => values.slice(0, 5).map(item => ({ column, value: item.value, count: item.count })))
  const trends = Object.entries(dataset.eda.date_trends || {}).flatMap(([dateColumn, measures]) => Object.entries(measures).flatMap(([measure, values]) => values.slice(-12).map(item => ({ date_column: dateColumn, measure, ...item })))).slice(0, 96)
  return <div className="eda-grid">
    <section className="panel"><h2>Numerical analysis</h2><p>Statistics calculated from the active dataset.</p>{numerical.length?<div className="numerical-grid">{numerical.map(([name,stats])=><article className="numerical-card" key={name}><div className="numerical-card-head"><h3>{name}</h3><span>{pretty(stats.count)} values</span></div><dl>{['mean','median','min','q1','q3','max','std','skew','kurtosis'].map(key=><div key={key}><dt>{key==='std'?'Std dev':key.toUpperCase()}</dt><dd>{pretty(stats[key])}</dd></div>)}</dl></article>)}</div>:<div className="empty">No numerical columns were detected.</div>}</section>
    <section className="panel"><h2>Strongest correlations</h2><p>Pairs are ranked by absolute Pearson correlation.</p>{correlations.length?<Table columns={['column_a','column_b','correlation']} rows={correlations}/>:<div className="empty">At least two usable numerical columns are needed.</div>}</section>
    <section className="panel"><h2>Potential outliers</h2><p>IQR rule summaries for non-identifier numerical columns.</p>{outliers.length?<Table columns={['column','count','percentage','lower_bound','upper_bound']} rows={outliers}/>:<div className="empty">No outliers were identified by the IQR rule.</div>}</section>
    <section className="panel"><h2>Category distributions</h2><p>Most frequent observed values in each categorical column.</p>{categorical.length?<Table columns={['column','value','count']} rows={categorical}/>:<div className="empty">No categorical columns were detected.</div>}</section>
    {trends.length>0&&<section className="panel"><h2>Date based trends</h2><p>Monthly aggregates for detected date columns. These describe observed values and are not forecasts.</p><Table columns={['date_column','measure','period','count','sum','mean']} rows={trends}/></section>}
  </div>
}

function InsightBody({ text }) {
  const inline = value => value.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => part.startsWith('**') && part.endsWith('**')
    ? <strong key={index}>{part.slice(2, -2)}</strong>
    : part.startsWith('`') && part.endsWith('`')
      ? <code key={index}>{part.slice(1, -1)}</code>
      : <span key={index}>{part}</span>)
  const lines = String(text || '').replace(/^\s*```[^\n]*$/gm, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const blocks = []
  let bullets = []
  const flushBullets = () => { if (bullets.length) blocks.push(<ul key={`list-${blocks.length}`}>{bullets.map((line, index) => <li key={index}>{inline(line.replace(/^[-*]\s+/, ''))}</li>)}</ul>); bullets = [] }
  const isTableRow = line => /^\|.*\|$/.test(line)
  const cells = line => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
  const isTableSeparator = line => isTableRow(line) && cells(line).every(cell => /^:?-{3,}:?$/.test(cell))
  for (let index = 0; index < lines.length;) {
    const line = lines[index]
    if (isTableRow(line) && isTableSeparator(lines[index + 1] || '')) {
      flushBullets()
      const header = cells(line)
      index += 2
      const rows = []
      while (index < lines.length && isTableRow(lines[index]) && !isTableSeparator(lines[index])) rows.push(cells(lines[index++]))
      blocks.push(<div className="markdown-table-wrap" key={`table-${blocks.length}`}><table className="markdown-table"><thead><tr>{header.map((cell, cellIndex) => <th key={cellIndex}>{inline(cell)}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{header.map((_, cellIndex) => <td key={cellIndex}>{inline(row[cellIndex] || '')}</td>)}</tr>)}</tbody></table></div>)
    } else if (/^[-*]\s+/.test(line)) {
      bullets.push(line)
      index += 1
    } else {
      flushBullets()
      const heading = line.match(/^(#{1,4})\s+(.*)$/)
      blocks.push(heading
        ? <h3 key={`heading-${blocks.length}`}>{inline(heading[2])}</h3>
        : <p key={`line-${blocks.length}`}>{inline(line)}</p>)
      index += 1
    }
  }
  flushBullets()
  return <div className="insight-copy">{blocks}</div>
}

function Intelligence({ dataset, store }) {
  const [insight,setInsight]=useState(null)
  const [loading,setLoading]=useState(false)
  const [question,setQuestion]=useState('')
  useEffect(()=>{
    let active=true
    const load=async()=>{
      setLoading(true)
      try { const result=await getInsightsOnce(dataset.dataset_id); if(active)setInsight(result) }
      catch(error) { if(active)setInsight({available:false,message:api.errorMessage(error)}) }
      finally { if(active)setLoading(false) }
    }
    load()
    return()=>{active=false}
  },[dataset.dataset_id])
  const refreshInsights=async()=>{
    setLoading(true)
    try { setInsight(await api.getInsights(dataset.dataset_id)) }
    catch(error) { setInsight({available:false,message:api.errorMessage(error)}) }
    finally { setLoading(false) }
  }
  return <div className="intel-grid">
    <section className="panel insight-panel">
      <span className="eyebrow">VERIFIED DATA ANALYSIS</span>
      <h2>Business intelligence</h2>
      <p>Calculated evidence is supplied by the analytics service; AI explains the patterns.</p>
      <div className="insight-scroll" aria-live="polite">
        {loading?<div className="loading-state"><span className="loading-dot"/>Analyzing verified dataset results…</div>:insight?.available?
          <div className="insight-sections">{insight.sections?.length ? insight.sections.map(section=><article className="insight-section" key={section.title}><h3>{section.title}</h3><InsightBody text={section.text}/></article>) : <div className="prose"><InsightBody text={insight.text||'No insight summary was returned.'}/></div>}</div>
          :<div className="warning">{insight?.message||'AI analysis is unavailable.'}</div>}
      </div>
      {insight?.available&&<small className="model-note">Generated with {insight.model||'the configured Groq model'} · Based on verified backend calculations</small>}
      <button onClick={refreshInsights} disabled={loading}>{loading?'Refreshing…':'Refresh insights'}</button>
    </section>
    <section className="panel ask-panel">
      <span className="eyebrow">ASK YOUR DATA</span>
      <h2>Explore a question</h2>
      <p>Ask follow-ups and inspect the calculations behind each answer.</p>
      {!store.messages.length&&<div className="suggestions">{['What are the key findings?','Which groups have the highest total?','Which numerical columns are most correlated?'].map(text=><button key={text} onClick={()=>setQuestion(text)}>{text}<span aria-hidden="true">↗</span></button>)}</div>}
      <div className="messages" aria-live="polite">{store.messages.length ? store.messages.map((message,i)=><article key={i} className={`message ${message.role}`}><b>{message.role==='user'?'You':'Northstar AI'}</b><InsightBody text={message.text}/>{message.toolResults?.length>0&&<details><summary>Verified calculations</summary><pre>{JSON.stringify(message.toolResults,null,2)}</pre></details>}</article>) : <div className="conversation-empty"><span aria-hidden="true">✧</span><p>Pick a starter or ask your own question to explore this dataset.</p></div>}</div>
      <form onSubmit={event=>{event.preventDefault();if(question.trim()&&!store.busy){store.ask(question.trim());setQuestion('')}}}><input value={question} onChange={event=>setQuestion(event.target.value)} placeholder="Ask a question about your data" aria-label="Ask a question about your data"/><button className="primary" disabled={store.busy||!question.trim()}>{store.busy?'Asking…':'Ask'} <span aria-hidden="true">↑</span></button></form>
    </section>
  </div>
}

function RestoreScreen({ serverStatus, onRetry }) {
  return <div className="restore-layout" aria-busy="true" aria-live="polite">
    <aside className="restore-sidebar"><div className="brand"><b>n</b><span>northstar<small>DATA WORKSPACE</small></span></div><div className="restore-nav-placeholder"><i/><i/><i/><i/><i/><i/></div></aside>
    <main className="main"><header className="topbar"><span>Workspace</span><span className="restore-status"><i/>{serverStatus==='failed'?'Server connection needs a retry':'Waking server and restoring your dataset'}</span></header><div className="content"><div className="page-heading"><div><span className="eyebrow">DATA WORKSPACE</span><h1>{serverStatus==='failed'?'Server is still starting':'Restoring your workspace'}</h1><p>{serverStatus==='failed'?'The dataset session will restore after the server is ready.':'Connecting to your temporary dataset session…'}</p></div>{serverStatus==='failed'&&<button onClick={onRetry}>Retry connection</button>}</div><div className="restore-metrics"><i/><i/><i/><i/></div><section className="panel restore-preview"><i/><i/><i/><i/></section></div></main>
  </div>
}

function App() {
  const store=useClientStore(); const [section,setSection]=useState('overview'); const [chartType,setChartType]=useState('bar'); const [x,setX]=useState(''); const [y,setY]=useState(''); const [figure,setFigure]=useState(null)
  const [serverStatus,setServerStatus]=useState('warming'); const [warmupRun,setWarmupRun]=useState(0); const [pendingFile,setPendingFile]=useState(null); const [uploading,setUploading]=useState(false)
  const pendingFileRef=useRef(null)
  useEffect(()=>{
    let active=true
    setServerStatus('warming')
    api.ensureServerReady().then(()=>{if(active)setServerStatus('ready')}).catch(()=>{if(active)setServerStatus('failed')})
    return()=>{active=false}
  },[warmupRun])
  const dataset=store.dataset
  const chart=chartSelection(dataset,chartType,x,y)
  const title=useMemo(()=>NAV.find(item=>item[0]===section)?.[1]||'Overview',[section])
  const retryServer=()=>setWarmupRun(current=>current+1)
  const upload= file=>{
    if(!file||store.busy||uploading)return
    pendingFileRef.current=file
    setPendingFile(file)
    setServerStatus('warming')
    setWarmupRun(current=>current+1)
  }
  const uploadWhenReady=async file=>{
    setUploading(true)
    try{await store.upload(file);setSection('overview')}catch{}finally{setUploading(false)}
  }
  useEffect(()=>{
    if(serverStatus!=='ready')return
    const file=pendingFileRef.current
    if(!file)return
    pendingFileRef.current=null
    setPendingFile(null)
    void uploadWhenReady(file)
  },[serverStatus])
  useEffect(()=>{
    if(serverStatus==='ready'&&store.datasetId&&!store.dataset)void store.restore()
  },[serverStatus,store.datasetId,store.dataset])
  useEffect(()=>{if(section!=='charts'||!dataset||!chart.x)return;let active=true;setFigure(null);(async()=>{try{const result=await api.createChart(dataset.dataset_id,{chart_type:chartType,x:chart.x,y:chart.y});if(active){setFigure(result.figure);useClientStore.setState({error:''})}}catch(error){if(active)useClientStore.setState({error:api.errorMessage(error)})}})();return()=>{active=false}},[section,chartType,chart.x,chart.y,dataset?.dataset_id])
  if(!dataset)return store.restoring?<RestoreScreen serverStatus={serverStatus} onRetry={retryServer}/>:<Upload onUpload={upload} busy={store.busy||uploading} error={store.error} serverStatus={serverStatus} pendingFile={pendingFile} onRetry={retryServer}/>
  const columns=dataset.profile.columns
  const body=()=>{
    if(section==='preview')return <section className="panel"><h2>Dataset preview</h2><Table rows={dataset.preview}/></section>
    if(section==='cleaning')return <Cleaning dataset={dataset} store={store}/>
    if(section==='profile')return <section className="panel"><h2>Column profile</h2><Table columns={['name','dtype','kind','identifier','missing','unique','most_common','mean','min','max']} rows={columns.map(col=>({...col,mean:col.statistics?.mean,min:col.statistics?.min,max:col.statistics?.max}))}/></section>
    if(section==='eda')return <EDA dataset={dataset}/>
    if(section==='charts')return <section className="panel"><h2>Interactive chart</h2><p>Columns and measures are selected using the active dataset's types.</p><div className="chart-controls"><label>Chart<select value={chartType} onChange={e=>setChartType(e.target.value)}>{['bar','line','pie','scatter','histogram'].map(t=><option key={t}>{t}</option>)}</select></label><label>X / category<select value={chart.x||''} onChange={e=>setX(e.target.value)}>{chart.allowedX.map(name=><option key={name} value={name}>{name}</option>)}</select></label>{chartType!=='histogram'&&<label>Y / measure<select value={chart.numbers.includes(y)&&y!==chart.x?y:''} onChange={e=>setY(e.target.value)}><option value="">Automatic — {chart.y||'category counts'}</option>{chart.numbers.filter(name=>name!==chart.x).map(name=><option key={name} value={name}>{name}</option>)}</select></label>}</div>{chartType==='scatter'&&chart.numbers.filter(name=>name!==chart.x).length===0&&<p className="warning">A scatter plot needs two distinct numerical columns.</p>}<Suspense fallback={<div className="empty">Loading chart engine…</div>}><PlotChart figure={figure}/></Suspense></section>
    if(section==='intelligence')return <Intelligence dataset={dataset} store={store}/>
    if(section==='reports')return <div className="report-grid"><section className="panel"><h2>Analytics PDF report</h2><p>Dataset overview, data quality, KPIs, numerical summaries and available AI interpretation.</p><div className="report-actions"><button className="primary" onClick={()=>api.downloadReport(dataset.dataset_id)}>Download PDF report</button></div></section><section className="panel"><h2>Dataset download</h2><p>Download the cleaned active view or original upload.</p><div className="report-actions"><button onClick={()=>api.downloadDataset(dataset.dataset_id,'current')}>Download active data</button><button onClick={()=>api.downloadDataset(dataset.dataset_id,'original')}>Download original</button></div></section></div>
    if(section==='kpis')return <section className="metric-grid">{dataset.kpis.map(kpi=><Metric key={kpi.label} label={kpi.label} value={kpi.value} detail={kpi.detail}/>)}</section>
    return <><section className="metric-grid"><Metric label="Records" value={dataset.profile.rows}/><Metric label="Columns" value={dataset.profile.columns_count}/><Metric label="Missing cells" value={dataset.profile.missing_values}/><Metric label="Duplicate rows" value={dataset.profile.duplicate_rows}/></section><section className="panel"><div className="section-head"><div><h2>Dataset preview</h2><p>First rows of {dataset.filename}</p></div><button onClick={()=>setSection('preview')}>View all</button></div><Table rows={dataset.preview.slice(0,8)}/></section><section className="metric-grid">{dataset.kpis.slice(1,5).map(kpi=><Metric key={kpi.label} label={kpi.label} value={kpi.value}/>)}</section></>
  }
  return <div className={`app-shell${section==='intelligence'?' intelligence-shell':''}`}><aside className="sidebar"><div className="brand"><b>n</b><span>northstar<small>DATA WORKSPACE</small></span></div><div className="workspace-chip">▦ &nbsp; Analytics workspace<br/><small>Personal workspace</small></div><nav>{NAV.map(([id,label,icon])=><button key={id} className={section===id?'active':''} onClick={()=>setSection(id)}><span>{icon}</span>{label}{id==='intelligence'&&<small>AI</small>}</button>)}</nav><div className="side-file"><b>{dataset.filename}</b><small>{dataset.rows.toLocaleString()} rows · {dataset.columns_count} columns</small></div><label className="side-upload">＋ Upload another dataset<input type="file" accept=".csv,.xlsx,.xls" disabled={store.busy||uploading} onChange={e=>{upload(e.target.files?.[0]);e.currentTarget.value=''}}/></label></aside><main className="main"><header className="topbar"><div>{title}</div><div className="top-actions"><span className="dataset-chip">● {dataset.filename}</span><button onClick={()=>api.downloadReport(dataset.dataset_id)}>⇩ Export report</button><button onClick={()=>store.setTheme(store.theme==='dark'?'light':'dark')}>{store.theme==='dark'?'☼ Light mode':'☾ Dark mode'}</button></div></header><div className={`content${section==='intelligence'?' intelligence-content':''}`}><div className="page-heading"><div><span className="eyebrow">DATA WORKSPACE</span><h1>{title}</h1><p>Explore your dataset with backend-verified calculations.</p></div><button onClick={store.refresh}>↻ Refresh</button></div><div className="session-banner">Temporary Session — Your uploaded dataset is stored temporarily in memory and is not permanently saved. It may be lost if the backend restarts or the session expires.</div>{pendingFile&&<div className="server-status-banner" role="status"><span>{serverStatus==='failed'?`Server is still waking. ${pendingFile.name} is queued.`:`Waking the server; ${pendingFile.name} will upload automatically when ready.`}</span>{serverStatus==='failed'&&<button onClick={retryServer}>Retry connection</button>}</div>}{uploading&&<div className="server-status-banner" role="status">Uploading and analyzing your dataset…</div>}{store.error&&<div className="error-banner">{store.error}<button onClick={()=>useClientStore.setState({error:''})}>Dismiss</button></div>}{body()}</div></main></div>
}

export default App
