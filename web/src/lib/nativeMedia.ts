import { Capacitor, registerPlugin } from '@capacitor/core'
import type { RenderedRecapCard } from './recapCard/model'

interface SaveImageResult {
  saved: boolean
  reason?: string
}

interface ShareImageResult {
  shared: boolean
  reason?: string
}

interface NativeMediaPlugin {
  saveImage(options: { base64: string; filename: string }): Promise<SaveImageResult>
  shareImage(options: { base64: string; filename: string; title?: string }): Promise<ShareImageResult>
}

const NativeMedia = registerPlugin<NativeMediaPlugin>('NativeMedia')

export interface MediaActionOutcome {
  ok: boolean
  reason: string
  message: string
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function triggerWebDownload(card: RenderedRecapCard): void {
  const url = URL.createObjectURL(card.blob)
  const link = document.createElement('a')
  link.href = url
  link.download = card.filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export async function saveRecapCardToAlbum(card: RenderedRecapCard): Promise<MediaActionOutcome> {
  if (Capacitor.isNativePlatform()) {
    try {
      const base64 = await blobToBase64(card.blob)
      const res = await NativeMedia.saveImage({ base64, filename: card.filename })
      if (res?.saved) {
        return { ok: true, reason: res.reason || 'saved', message: '已保存到手机相册' }
      }
      if (res?.reason === 'permission_denied') {
        const isIOS = Capacitor.getPlatform() === 'ios'
        return {
          ok: false,
          reason: 'permission_denied',
          message: isIOS
            ? '未获得相册写入权限，请在系统「设置 → 隐私与安全性 → 照片」中允许 EasySpeak 添加照片'
            : '未获得存储权限，请在系统设置中允许 EasySpeak 保存图片到相册',
        }
      }
      return { ok: false, reason: res?.reason || 'save_failed', message: '保存图片失败，请重试或改用分享' }
    } catch {
      triggerWebDownload(card)
      return { ok: true, reason: 'web_download_fallback', message: '已导出图片文件' }
    }
  }
  triggerWebDownload(card)
  return { ok: true, reason: 'web_download', message: '已下载复盘卡图片' }
}

export async function shareRecapCard(card: RenderedRecapCard): Promise<MediaActionOutcome> {
  if (Capacitor.isNativePlatform()) {
    try {
      const base64 = await blobToBase64(card.blob)
      const res = await NativeMedia.shareImage({
        base64,
        filename: card.filename,
        title: 'EasySpeak 今日复盘卡',
      })
      if (res?.shared) {
        return { ok: true, reason: res.reason || 'shared', message: '已调起系统分享' }
      }
      if (res?.reason === 'cancelled') {
        return { ok: true, reason: 'cancelled', message: '已取消分享' }
      }
      return { ok: false, reason: res?.reason || 'share_failed', message: '系统分享调起失败，可先保存到相册' }
    } catch {
      /* fallback to web share / download */
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([card.blob], card.filename, { type: 'image/png' })
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'EasySpeak 今日复盘卡' })
        return { ok: true, reason: 'web_share', message: '已完成分享' }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return { ok: true, reason: 'cancelled', message: '已取消分享' }
      }
    }
  }
  triggerWebDownload(card)
  return { ok: true, reason: 'web_download_fallback', message: '当前浏览器暂不支持文件分享，已为你下载图片' }
}
