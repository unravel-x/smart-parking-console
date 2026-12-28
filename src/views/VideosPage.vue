<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Download, Refresh, Search, VideoCamera, VideoPlay } from '@element-plus/icons-vue'
import { formatTime } from '../domain/parking'
import { fetchVideos, streamUrl, downloadUrl, directionLabel, formatSize, type EdgeVideo } from '../services/videos'

const configured = ref<boolean | null>(null)
const videos = ref<EdgeVideo[]>([])
const loading = ref(false)
const query = ref('')
const sortKey = ref<'time' | 'name' | 'size' | 'entrance'>('time')
const sortAsc = ref(false)
const playing = ref<EdgeVideo | null>(null)
const downloading = ref<string | null>(null)
const dialogVisible = computed({
  get: () => playing.value !== null,
  set: (value) => { if (!value) playing.value = null },
})

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  const list = keyword
    ? videos.value.filter(item => [item.name, item.entrance, item.direction, directionLabel(item.direction)].join(' ').toLowerCase().includes(keyword))
    : [...videos.value]
  const factor = sortAsc.value ? 1 : -1
  return list.sort((a, b) => {
    if (sortKey.value === 'time') return (timeOf(a).localeCompare(timeOf(b))) * factor
    if (sortKey.value === 'name') return a.name.localeCompare(b.name) * factor
    if (sortKey.value === 'size') return (a.size - b.size) * factor
    return a.entrance.localeCompare(b.entrance) * factor
  })
})

function timeOf(video: EdgeVideo): string {
  return video.recordedAt ?? video.mtime
}

async function refresh() {
  loading.value = true
  try {
    const data = await fetchVideos()
    configured.value = data.configured
    videos.value = data.videos
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '获取视频列表失败')
  } finally { loading.value = false }
}

function play(video: EdgeVideo) {
  playing.value = video
}

async function download(video: EdgeVideo) {
  if (downloading.value) return
  downloading.value = video.relPath
  try {
    const response = await fetch(downloadUrl(video))
    if (!response.ok) {
      const text = await response.text()
      let message = `下载失败（HTTP ${response.status}）`
      try { const data = JSON.parse(text); if (data && typeof data.message === 'string') message = data.message } catch { /* 忽略 */ }
      throw new Error(message)
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = video.name
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    ElMessage.success('已保存到程序根目录 downloads 文件夹，并开始浏览器下载')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '视频下载失败')
  } finally { downloading.value = null }
}

onMounted(refresh)
</script>

<template>
  <div class="page-head">
    <div><span class="eyebrow">EDGE STORAGE</span><h1>边端视频</h1><p>浏览边端存储的录像，支持查找、排序、在线播放与下载。</p></div>
    <span v-if="configured === true" class="head-status">共 {{ videos.length }} 个视频</span>
    <span v-else-if="configured === false" class="head-status alert">未配置</span>
  </div>

  <section class="surface-card table-card">
    <el-alert v-if="configured === false" type="info" :closable="false" show-icon class="notice-strip"
      title="未配置边端视频目录：请在项目根目录 .env 填写 EDGE_VIDEO_DIR（本地路径或局域网共享路径，如 \\\\192.168.1.10\\recordings）后重启 npm run dev" />

    <div class="table-toolbar">
      <div>
        <el-input v-model="query" clearable placeholder="搜索文件名、入口、方向"><template #prefix><el-icon><Search /></el-icon></template></el-input>
        <el-select v-model="sortKey" style="width: 130px"><el-option label="按时间" value="time" /><el-option label="按文件名" value="name" /><el-option label="按大小" value="size" /><el-option label="按入口" value="entrance" /></el-select>
        <el-button @click="sortAsc = !sortAsc">{{ sortAsc ? '↑ 升序' : '↓ 降序' }}</el-button>
      </div>
      <el-button :icon="Refresh" :loading="loading" @click="refresh">刷新</el-button>
    </div>

    <el-table v-loading="loading" :data="filtered" stripe empty-text="暂无视频，等待边端设备上传录像">
      <el-table-column label="文件名" prop="name" min-width="200"><template #default="scope"><span class="video-name">{{ scope.row.name }}</span></template></el-table-column>
      <el-table-column label="入口" prop="entrance" min-width="160"><template #default="scope">{{ scope.row.entrance || '—' }}</template></el-table-column>
      <el-table-column label="方向" prop="direction" width="90"><template #default="scope"><span class="status-tag" :class="scope.row.direction === 'in' ? 'success' : scope.row.direction === 'out' ? 'warning' : 'demo'">{{ directionLabel(scope.row.direction) }}</span></template></el-table-column>
      <el-table-column label="时间" prop="recordedAt" sortable min-width="180"><template #default="scope">{{ formatTime(timeOf(scope.row)) }}</template></el-table-column>
      <el-table-column label="大小" prop="size" width="110"><template #default="scope">{{ formatSize(scope.row.size) }}</template></el-table-column>
      <el-table-column label="操作" width="190" fixed="right"><template #default="scope">
        <el-button size="small" type="primary" plain :icon="VideoPlay" @click="play(scope.row)">播放</el-button>
        <el-button size="small" :icon="Download" :loading="downloading === scope.row.relPath" @click="download(scope.row)">下载</el-button>
      </template></el-table-column>
    </el-table>
  </section>

  <el-dialog v-model="dialogVisible" :title="playing?.name" width="860px" destroy-on-close>
    <video v-if="playing" :key="playing.relPath" :src="streamUrl(playing)" controls autoplay class="video-player"></video>
    <div v-if="playing" class="video-meta"><el-icon><VideoCamera /></el-icon> {{ playing.entrance }} · {{ directionLabel(playing.direction) }} · {{ formatTime(timeOf(playing)) }}</div>
    <p v-if="playing" class="transcode-hint">边端视频若为 MPEG-4 等浏览器不支持的编码，系统会自动转码为 H.264 后播放，首次播放请稍候。</p>
  </el-dialog>
</template>

<style scoped>
.video-name{font-weight:600;color:#1c314f}.video-player{width:100%;max-height:520px;background:#000;border-radius:6px}.video-meta{display:flex;align-items:center;gap:6px;margin-top:10px;color:#8493a8;font-size:12px}.transcode-hint{margin:6px 0 0;color:#a3adbc;font-size:11px}
</style>
