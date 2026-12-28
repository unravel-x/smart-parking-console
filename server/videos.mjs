import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const VIDEO_EXTS = new Set(['.mp4', '.avi', '.mkv', '.mov', '.webm', '.m4v', '.ts', '.flv', '.wmv', '.mpg', '.mpeg'])
const PLAYABLE_CODECS = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1'])
const MIME = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/x-m4v',
  '.ts': 'video/mp2t',
}

export function videoRootFromEnv(env = process.env) {
  const dir = env.EDGE_VIDEO_DIR?.trim()
  return dir && dir.length ? dir : null
}

function parseRecordedAt(name) {
  // 形如 20261228193049149.mp4 → 2026-12-28 19:30:49(本地时间)
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(name)
  if (!m) return null
  const [, y, mo, d, h, mi, s] = m
  return new Date(+y, +mo - 1, +d, +h, +mi, +s).toISOString()
}

function walk(dir, root, out) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, root, out)
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase()
      if (!VIDEO_EXTS.has(ext)) continue
      let stat
      try { stat = fs.statSync(full) } catch { continue }
      const relPath = path.relative(root, full).split(path.sep).join('/')
      const segments = relPath.split('/')
      out.push({
        name: entry.name,
        relPath,
        entrance: segments[0] || '',
        direction: segments[1] === 'in' || segments[1] === 'out' ? segments[1] : '',
        size: stat.size,
        mtime: stat.mtime.toISOString(),
        recordedAt: parseRecordedAt(entry.name),
      })
    }
  }
}

export function listVideos(rootDir) {
  const videos = []
  if (!rootDir) return videos
  walk(rootDir, rootDir, videos)
  return videos
}

export function resolveVideo(rootDir, relPath) {
  if (!rootDir || typeof relPath !== 'string' || !relPath) return null
  if (relPath.includes('..') || relPath.includes('\\')) return null
  const ext = path.extname(relPath).toLowerCase()
  if (!VIDEO_EXTS.has(ext)) return null
  const root = path.resolve(rootDir)
  const full = path.resolve(root, relPath)
  if (full !== root && !full.startsWith(root + path.sep)) return null
  try {
    if (!fs.statSync(full).isFile()) return null
  } catch { return null }
  return full
}

export function videoMime(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}

export function streamVideo(req, res, filePath) {
  let stat
  try { stat = fs.statSync(filePath) } catch { return res.status(404).json({ code: 'VIDEO_NOT_FOUND', message: '视频不存在或已被移除' }) }
  const type = videoMime(filePath)
  const range = req.headers.range
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    const start = m && m[1] !== '' ? parseInt(m[1], 10) : 0
    const end = m && m[2] !== '' ? parseInt(m[2], 10) : stat.size - 1
    const safeStart = Math.max(0, Math.min(start, stat.size - 1))
    const safeEnd = Math.max(safeStart, Math.min(end, stat.size - 1))
    res.writeHead(206, {
      'Content-Range': `bytes ${safeStart}-${safeEnd}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': safeEnd - safeStart + 1,
      'Content-Type': type,
    })
    fs.createReadStream(filePath, { start: safeStart, end: safeEnd }).pipe(res)
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
    })
    fs.createReadStream(filePath).pipe(res)
  }
}

export function downloadVideo(res, filePath, downloadDir = path.join(process.cwd(), 'downloads')) {
  try {
    fs.mkdirSync(downloadDir, { recursive: true })
    const name = path.basename(filePath)
    const dest = path.join(downloadDir, name)
    fs.copyFileSync(filePath, dest)
    res.download(dest, name, (error) => {
      if (error && !res.headersSent) res.status(500).json({ code: 'DOWNLOAD_FAILED', message: '视频下载失败，请重试' })
    })
  } catch (error) {
    if (!res.headersSent) res.status(500).json({ code: 'DOWNLOAD_FAILED', message: '视频下载失败，请重试' })
  }
}

function probeCodec(filePath) {
  return new Promise((resolve) => {
    const proc = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'default=noprint_wrappers=1:nokey=1', filePath])
    let out = ''
    proc.stdout.on('data', chunk => { out += chunk })
    proc.on('error', () => resolve(null))
    proc.on('close', () => resolve(out.trim() || null))
  })
}

function transcodeToH264(srcPath, destPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-y', '-v', 'error', '-i', srcPath, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', destPath])
    proc.on('error', reject)
    proc.on('close', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg 退出码 ${code}`))))
  })
}

const transcodeJobs = new Map()
function transcodeCached(srcPath, destPath) {
  if (transcodeJobs.has(destPath)) return transcodeJobs.get(destPath)
  const job = transcodeToH264(srcPath, destPath).finally(() => transcodeJobs.delete(destPath))
  transcodeJobs.set(destPath, job)
  return job
}

export async function streamPlayable(req, res, filePath) {
  const codec = await probeCodec(filePath)
  if (codec && PLAYABLE_CODECS.has(codec)) {
    streamVideo(req, res, filePath)
    return
  }
  const cacheDir = path.join(os.tmpdir(), 'smart-parking-video-cache')
  fs.mkdirSync(cacheDir, { recursive: true })
  const destPath = path.join(cacheDir, `${path.basename(filePath)}.h264.mp4`)
  try {
    if (!fs.existsSync(destPath)) await transcodeCached(filePath, destPath)
  } catch (error) {
    if (!res.headersSent) res.status(500).json({ code: 'TRANSCODE_FAILED', message: '视频转码失败，请稍后重试' })
    return
  }
  streamVideo(req, res, destPath)
}
