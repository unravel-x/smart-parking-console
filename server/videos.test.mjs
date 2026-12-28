import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listVideos, resolveVideo, videoRootFromEnv } from './videos.mjs'
import { createApp } from './app.mjs'

function makeTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'videos-'))
  const inDir = path.join(root, '入口A', 'in', '2026-12-28-19')
  fs.mkdirSync(inDir, { recursive: true })
  fs.writeFileSync(path.join(inDir, '20261228193049149.mp4'), 'fake-video')
  fs.writeFileSync(path.join(inDir, 'notes.txt'), 'ignore-me')
  const outDir = path.join(root, '入口A', 'out')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, '20261228200000000.mp4'), 'fake')
  return root
}

function withServer(app, run) {
  return new Promise(async (resolve, reject) => {
    const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
    try { await run(`http://127.0.0.1:${server.address().port}`) }
    finally { await new Promise(r => server.close(r)) }
    resolve()
  })
}

describe('边端视频模块', () => {
  it('递归列出视频并解析入口、方向与时间', () => {
    const root = makeTree()
    const videos = listVideos(root)
    expect(videos).toHaveLength(2)
    const v = videos.find(x => x.name === '20261228193049149.mp4')
    expect(v.entrance).toBe('入口A')
    expect(v.direction).toBe('in')
    expect(v.relPath).toBe('入口A/in/2026-12-28-19/20261228193049149.mp4')
    expect(v.recordedAt).toBeTruthy()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('resolveVideo 阻止路径穿越、非法扩展名与不存在的文件', () => {
    const root = makeTree()
    expect(resolveVideo(root, '入口A/in/2026-12-28-19/20261228193049149.mp4')).toBeTruthy()
    expect(resolveVideo(root, '../secret.txt')).toBeNull()
    expect(resolveVideo(root, '入口A/in/2026-12-28-19/notes.txt')).toBeNull()
    expect(resolveVideo(root, '入口A/in/2026-12-28-19/missing.mp4')).toBeNull()
    expect(resolveVideo(root, null)).toBeNull()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('videoRootFromEnv 从环境变量读取并去除首尾空白', () => {
    expect(videoRootFromEnv({})).toBeNull()
    expect(videoRootFromEnv({ EDGE_VIDEO_DIR: '  C:/videos  ' })).toBe('C:/videos')
  })
})

describe('边端视频接口', () => {
  it('未配置目录时返回 configured:false', async () => {
    const app = createApp({ videoRoot: null, ftpPoller: null, recognize: async () => { throw new Error('不应调用') } })
    await withServer(app, async base => {
      const res = await fetch(`${base}/api/videos`)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ configured: false, videos: [] })
    })
  })

  it('返回视频列表', async () => {
    const root = makeTree()
    const app = createApp({ videoRoot: root, ftpPoller: null, recognize: async () => { throw new Error('不应调用') } })
    await withServer(app, async base => {
      const body = await (await fetch(`${base}/api/videos`)).json()
      expect(body.configured).toBe(true)
      expect(body.videos).toHaveLength(2)
    })
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('非法路径与不存在视频返回 404', async () => {
    const root = makeTree()
    const app = createApp({ videoRoot: root, ftpPoller: null, recognize: async () => { throw new Error('不应调用') } })
    await withServer(app, async base => {
      const res = await fetch(`${base}/api/videos/stream?path=${encodeURIComponent('../etc/passwd')}`)
      expect(res.status).toBe(404)
      const missing = await fetch(`${base}/api/videos/download?path=${encodeURIComponent('x/missing.mp4')}`)
      expect(missing.status).toBe(404)
    })
    fs.rmSync(root, { recursive: true, force: true })
  })
})
