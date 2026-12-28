import { create } from 'zustand'
import * as api from './services/client'

const restoreRequests = new Map()
const initialDatasetId = sessionStorage.getItem('northstar-dataset-id') || ''
const readTheme = () => localStorage.getItem('northstar-theme') === 'light' ? 'light' : 'dark'
const applyTheme = theme => {
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = theme === 'dark' ? '#101720' : '#f4f7fb'
}
const initialTheme = readTheme()
applyTheme(initialTheme)

export const useClientStore = create((set, get) => ({
  dataset: null,
  datasetId: initialDatasetId,
  restoring: Boolean(initialDatasetId),
  theme: initialTheme,
  busy: false,
  error: '',
  cleaningPreview: null,
  messages: [],
  async restore() {
    const id = get().datasetId
    if (!id) { set({ restoring: false }); return }
    if (restoreRequests.has(id)) return restoreRequests.get(id)
    const request = (async () => {
      try {
        const dataset = await api.getDataset(id)
        if (get().datasetId === id) set({ dataset })
      } catch {
        if (get().datasetId !== id) return
        sessionStorage.removeItem('northstar-dataset-id')
        set({ datasetId: '', dataset: null, restoring: false })
      } finally {
        if (get().datasetId === id) set({ restoring: false })
      }
    })()
    restoreRequests.set(id, request)
    try { await request }
    finally { if (restoreRequests.get(id) === request) restoreRequests.delete(id) }
  },
  async upload(file) {
    set({ busy: true, error: '' })
    try { const dataset = await api.uploadDataset(file); sessionStorage.setItem('northstar-dataset-id', dataset.dataset_id); set({ dataset, datasetId: dataset.dataset_id, restoring: false, messages: [], cleaningPreview: null }); return dataset }
    catch (error) { set({ error: api.errorMessage(error) }); throw error }
    finally { set({ busy: false }) }
  },
  async refresh() { if (get().datasetId) try { set({ dataset: await api.getDataset(get().datasetId) }) } catch (error) { set({ error: api.errorMessage(error) }) } },
  async preview(options) { set({ busy: true, error: '' }); try { set({ cleaningPreview: await api.previewCleaning(get().datasetId, options) }) } catch (error) { set({ error: api.errorMessage(error) }) } finally { set({ busy: false }) } },
  async apply(options) { set({ busy: true, error: '' }); try { set({ dataset: await api.applyCleaning(get().datasetId, options), cleaningPreview: null }) } catch (error) { set({ error: api.errorMessage(error) }) } finally { set({ busy: false }) } },
  async reset() { set({ busy: true }); try { set({ dataset: await api.resetCleaning(get().datasetId), cleaningPreview: null }) } catch (error) { set({ error: api.errorMessage(error) }) } finally { set({ busy: false }) } },
  setTheme(theme) { localStorage.setItem('northstar-theme', theme); applyTheme(theme); set({ theme }) },
  async ask(question) { set(s => ({ messages: [...s.messages, { role: 'user', text: question }], busy: true, error: '' })); try { const result = await api.askQuestion(get().datasetId, question); set(s => ({ messages: [...s.messages, { role: 'assistant', text: result.answer, toolResults: result.tool_results || [] }] })) } catch (error) { set({ error: api.errorMessage(error) }) } finally { set({ busy: false }) } },
}))
