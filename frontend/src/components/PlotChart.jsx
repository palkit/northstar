import createPlotlyComponent from 'react-plotly.js/factory'
import Plotly from 'plotly.js-basic-dist'
import { useClientStore } from '../clientStore'

const Plot = createPlotlyComponent(Plotly)

export default function PlotChart({ figure }) {
  const theme = useClientStore(state => state.theme)
  if (!figure) return <div className="empty">Choose fields to build a chart.</div>
  const dark = theme === 'dark'
  const text = dark ? '#e3ebf4' : '#182638'
  const grid = dark ? '#344457' : '#dce4ee'
  const axis = value => ({ ...value, color: text, gridcolor: grid, linecolor: grid, zerolinecolor: grid, tickfont: { ...value?.tickfont, color: text }, titlefont: { ...value?.titlefont, color: text } })
  const data = figure.data.map(trace => ({ ...trace, textfont: { ...trace.textfont, color: text } }))
  const layout = {
    ...figure.layout,
    autosize: true,
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: { ...figure.layout?.font, color: text },
    xaxis: axis(figure.layout?.xaxis || {}),
    yaxis: axis(figure.layout?.yaxis || {}),
    legend: { ...figure.layout?.legend, font: { ...figure.layout?.legend?.font, color: text } },
    hoverlabel: { ...figure.layout?.hoverlabel, bgcolor: dark ? '#1d2d3e' : '#ffffff', font: { color: text } },
  }
  return <Plot data={data} layout={layout} useResizeHandler style={{ width: '100%', height: 480 }} config={{ responsive: true, displaylogo: false }} />
}
