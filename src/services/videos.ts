export interface EdgeVideo {
  name: string
  relPath: string
  entrance: string
  direction: 'in' | 'out' | ''
  size: number
  mtime: string
  recordedAt: string | null
}

export interface VideosResponse {
  configured: boolean
  videos: EdgeVideo[]
}

export async function fetchVideos(): Promise<VideosResponse> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch('/api/videos', { signal: controller.signal })
    const responseText = await response.text()
    let data: unknown
    try { data = JSON.parse(responseText) }
    catch { throw new Error(`本地 OCR 代理返回异常（HTTP ${response.status}）。请确认只运行一套 npm run dev，并使用 http://127.0.0.1:5173`) }
    if (!response.ok) {
      const message = data && typeof data === 'object' && 'message' in data && typeof data.message === 'string' ? data.message : `视频服务返回 ${response.status}`
      throw new Error(message)
    }
    const object = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
    const videos = Array.isArray(object.videos) ? object.videos.filter((item): item is EdgeVideo => Boolean(item) && typeof item === 'object' && typeof (item as EdgeVideo).relPath === 'string') : []
    return { configured: typeof object.configured === 'boolean' ? object.configured : false, videos }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('获取视频列表超时')
    if (error instanceof TypeError) throw new Error('无法连接本地 OCR 服务。请确认只运行一套 npm run dev，并使用 http://127.0.0.1:5173')
    throw error
  } finally { clearTimeout(timeout) }
}

export function streamUrl(video: EdgeVideo): string {
  return `/api/videos/stream?path=${encodeURIComponent(video.relPath)}`
}

export function downloadUrl(video: EdgeVideo): string {
  return `/api/videos/download?path=${encodeURIComponent(video.relPath)}`
}

export function directionLabel(direction: EdgeVideo['direction']): string {
  return direction === 'in' ? '入口' : direction === 'out' ? '出口' : '未知'
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}
