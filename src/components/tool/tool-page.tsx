'use client'

// Tool page — port of the reference prototype's tools.html view, wired to
// this app's REAL server pipeline (upload-check -> /api/upload -> /api/tasks).
// Flow mirrors the prototype: upload zone -> options -> progress -> result,
// with the how-to guides, offline band and CTA band underneath.

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { zipSync } from 'fflate'
import { ToolOptions } from '@/components/tool-options'
import { PageGrid } from '@/components/page-grid'
import { EditorCanvas } from '@/components/editor-canvas'
import { WorkflowBuilder } from '@/components/workflow-builder'
import { DownloadPanel, fmtSize, type OutputItem } from '@/components/download-panel'
import { pageCount, renderPageJpeg } from '@/lib/pdfjs-client'
import type { ToolDef } from '@/lib/pdf-tools/registry'
import { GuideView } from './guide-view'
import type { ToolInfo } from './guide-types'

type UploadedFile = { id: string; name: string; size: number; pages: number; mime: string }
type Phase = 'zone' | 'opt' | 'prog' | 'done'

// These tools edit the PDF itself and need the raw bytes in the browser.
const NEEDS_PDF_BYTES = new Set(['sign', 'pdf-editor', 'pdf-forms', 'organize'])

const BG_LAYERS = [
  { src: '/assets/toolbg-layer0.webp', depth: 10 },
  { src: '/assets/toolbg-layer1.webp', depth: 26 },
  { src: '/assets/toolbg-layer2.webp', depth: 46 },
]

// Upload-button label per accepted input, like the prototype.
function uploadLabel(tool: ToolDef): string {
  const a = `${tool.accept}`
  if (/jpeg|png|image/.test(a)) return 'Upload JPG images'
  if (/docx?/.test(a)) return 'Upload Word files'
  if (/html/.test(a)) return 'Upload HTML files'
  return 'Upload PDF files'
}

async function apiError(res: Response): Promise<string> {
  try {
    const j = await res.json()
    if (j?.error?.message) return String(j.error.message)
  } catch {
    // not JSON
  }
  return `Request failed (${res.status})`
}

// Expand "all" | "1-3, 5" into 1-based page numbers.
function parseSelection(spec: string, total: number): number[] {
  const s = spec.trim().toLowerCase()
  if (!s || s === 'all') return Array.from({ length: total }, (_, i) => i + 1)
  const out: number[] = []
  for (const part of s.split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!m) continue
    const a = Number(m[1])
    const b = m[2] ? Number(m[2]) : a
    for (let p = Math.min(a, b); p <= Math.max(a, b); p++) {
      if (p >= 1 && p <= total) out.push(p)
    }
  }
  return [...new Set(out)].sort((x, y) => x - y)
}

export function ToolPage({ tool, info }: { tool: ToolDef; info?: ToolInfo }) {
  const [phase, setPhase] = useState<Phase>('zone')
  const [files, setFiles] = useState<UploadedFile[]>([])
  const [busy, setBusy] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [asyncJobId, setAsyncJobId] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [outputs, setOutputs] = useState<OutputItem[]>([])
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null)
  const [order, setOrder] = useState<number[] | null>(null)
  const [direct, setDirect] = useState<{ name: string; url: string; size: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [ddm, setDdm] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const moreRef = useRef<HTMLInputElement>(null)
  const theroRef = useRef<HTMLDivElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const showToast = useCallback((m: string) => {
    setToast(m)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3200)
  }, [])

  // Mouse parallax on the hero layers (same contract as the prototype).
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !theroRef.current) return
    const r = theroRef.current.getBoundingClientRect()
    theroRef.current.style.setProperty('--mx', String(((e.clientX - r.left) / r.width - 0.5) * 2))
    theroRef.current.style.setProperty('--my', String(((e.clientY - r.top) / r.height - 0.5) * 2))
  }
  const onLeave = () => {
    theroRef.current?.style.setProperty('--mx', '0')
    theroRef.current?.style.setProperty('--my', '0')
  }

  const pick = useCallback(
    async (list: File[]) => {
      list = [...list]
      if (!list.length) return
      const room = tool.multiple ? tool.maxFiles - files.length : 1
      if (room <= 0) {
        showToast(`${tool.name} accepts at most ${tool.maxFiles} file(s).`)
        return
      }
      const good = list.slice(0, room)
      const totalSize =
        good.reduce((n, f) => n + f.size, 0) + files.reduce((n, f) => n + f.size, 0)
      setBusy(true)
      try {
        const check = await fetch('/api/upload-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: tool.slug, size: totalSize, pages: 0 }),
        })
        if (!check.ok) throw new Error(await apiError(check))
        const verdict = (await check.json()) as { ok: boolean; reasons?: string[] }
        if (!verdict.ok) throw new Error((verdict.reasons ?? ['File not accepted.']).join(' '))

        const fd = new FormData()
        for (const f of good) fd.append('files', f)
        const up = await fetch('/api/upload', { method: 'POST', body: fd })
        if (!up.ok) throw new Error(await apiError(up))
        const data = (await up.json()) as { files: UploadedFile[] }

        const merged = tool.multiple
          ? [...files, ...data.files]
          : data.files.slice(0, 1)
        setFiles(merged)
        if (tool.multiple || merged.length >= tool.minFiles) setPhase('opt')
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Upload failed.')
      } finally {
        setBusy(false)
      }
    },
    [files, showToast, tool.maxFiles, tool.minFiles, tool.multiple, tool.name, tool.slug],
  )

  // Load raw PDF bytes for the tools that edit in the browser.
  useEffect(() => {
    if (phase !== 'opt' || files.length === 0) return
    if (!NEEDS_PDF_BYTES.has(tool.slug) || pdfBytes) return
    let stopped = false
    void (async () => {
      try {
        const res = await fetch(`/api/files/${files[0].id}`)
        if (!res.ok) throw new Error(await apiError(res))
        const bytes = new Uint8Array(await res.arrayBuffer())
        if (!stopped) setPdfBytes(bytes)
      } catch (e) {
        if (!stopped) {
          showToast(e instanceof Error ? e.message : 'Could not load the PDF for editing.')
          setPhase('zone')
        }
      }
    })()
    return () => {
      stopped = true
    }
  }, [phase, files, pdfBytes, showToast, tool.slug])

  const startTask = useCallback(
    async (params: Record<string, unknown>) => {
      if (files.length < tool.minFiles) {
        showToast(`Add at least ${tool.minFiles} files to continue`)
        return
      }
      setBusy(true)
      try {
        // ─── COMPRESS: route through Stirling-PDF via /api/pdf/compress ───
        if (tool.slug === 'compress') {
          // Map UI quality → Stirling-PDF optimizeLevel (1=lossless, 9=smallest)
          const QUALITY_TO_LEVEL: Record<string, number> = {
            lossless: 1,
            great: 2,
            good: 3,
            recommended: 5,
            extremely: 9,
          }
          const quality = String(params.quality ?? 'recommended')
          let optimizeLevel = QUALITY_TO_LEVEL[quality] ?? 5

          // "Also recompress images" checkbox → push one level stronger (max 9)
          if (params.compressImages === true && optimizeLevel < 9) {
            optimizeLevel = Math.min(9, optimizeLevel + 1)
          }

          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append(
            'fileInput',
            new File([origBlob], files[0].name, { type: 'application/pdf' }),
          )
          fd.append('optimizeLevel', String(optimizeLevel))

          const res = await fetch('/api/pdf/compress', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName =
            match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_compressed.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }

                // ─── MERGE: multiple PDFs in order → Stirling-PDF ───
        if (tool.slug === 'merge') {
          if (files.length < 2) {
            throw new Error('Need at least 2 files to merge')
          }

          const fd = new FormData()
          for (const f of files) {
            const r = await fetch(`/api/files/${f.id}`)
            if (!r.ok) throw new Error(await apiError(r))
            const blob = await r.blob()
            fd.append(
              'fileInput',
              new File([blob], f.name, { type: 'application/pdf' }),
            )
          }

          const res = await fetch('/api/pdf/merge', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? 'merged.pdf'

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }

                // ─── SPLIT: page ranges or fixed-step groups → Stirling-PDF ───
                // ─── SPLIT FAMILY: 5 slugs → Stirling-PDF ───
        if (
          tool.slug === 'split' ||
          tool.slug === 'split-size' ||
          tool.slug === 'split-bookmarks' ||
          tool.slug === 'split-middle'
        ) {
          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append(
            'fileInput',
            new File([origBlob], files[0].name, { type: 'application/pdf' }),
          )

          // ── split (ranges / every-N-pages) ──
          if (tool.slug === 'split') {
            const mode = String(params.mode ?? 'ranges')
            const ranges = String(params.ranges ?? '').trim()
            const step = Number(params.step ?? 1)

            let pageNumbers = ''
            if (mode === 'ranges') {
              if (!ranges) throw new Error('Enter at least one page range.')
              pageNumbers = ranges
            } else {
              if (!Number.isFinite(step) || step < 1) {
                throw new Error('Step must be a positive number.')
              }
              const bytes = new Uint8Array(await origBlob.arrayBuffer())
              const total = await pageCount(bytes)
              if (total < 1) throw new Error('Could not determine page count.')
              const parts: string[] = []
              for (let s = 1; s <= total; s += step) {
                const e = Math.min(s + step - 1, total)
                parts.push(s === e ? String(s) : `${s}-${e}`)
              }
              pageNumbers = parts.join(',')
            }
            fd.append('mode', 'ranges')
            fd.append('pageNumbers', pageNumbers)
          }

          // ── split-size: { size, sizeUnit } → "10MB" ──
          else if (tool.slug === 'split-size') {
            const size = Number(params.size ?? 10)
            const unit = String(params.sizeUnit ?? 'MB')
            if (!Number.isFinite(size) || size <= 0) {
              throw new Error('Enter a positive size.')
            }
            fd.append('mode', 'size')
            fd.append('value', `${size}${unit}`)
          }

          // ── split-bookmarks: { level } → bookmarkLevel ──
          else if (tool.slug === 'split-bookmarks') {
            const level = Number(params.level ?? 1)
            if (!Number.isFinite(level) || level < 1) {
              throw new Error('Bookmark level must be 1 or higher.')
            }
            if (String(params.expression ?? '').trim()) {
              throw new Error('Title filter is not supported by the engine yet.')
            }
            fd.append('mode', 'bookmark')
            fd.append('bookmarkLevel', String(level))
          }

          // ── split-middle: { mode } → 2 equal divisions ──
          else if (tool.slug === 'split-middle') {
            const orient = String(params.mode ?? 'vertical') // 'vertical' = left/right
            const ratio = Number(params.ratio ?? 50)
            if (Math.abs(ratio - 50) > 0.5) {
              throw new Error('Only a 50/50 split is supported right now.')
            }
            fd.append('mode', 'sections')
            if (orient === 'vertical') {
              fd.append('horizontalDivisions', '2')
              fd.append('verticalDivisions', '1')
            } else {
              fd.append('horizontalDivisions', '1')
              fd.append('verticalDivisions', '2')
            }
          }

          const res = await fetch('/api/pdf/split', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? 'split-output.pdf'
          const outMime = outBlob.type || 'application/octet-stream'

          if (outMime === 'application/zip' || outName.endsWith('.zip')) {
            const url = URL.createObjectURL(new Blob([outBlob], { type: 'application/zip' }))
            setDirect({ name: outName, url, size: outBlob.size })
            setPhase('done')
            return
          }

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }

        // ─── SPLIT-TEXT: no Stirling endpoint exists ───
        if (tool.slug === 'split-text') {
          throw new Error('Split by text is not available yet.')
        }

                // ─── ROTATE: all pages by fixed angle → Stirling-PDF ───
        if (tool.slug === 'rotate') {
          const angle = Number(params.angle ?? 90)
          if (![90, 180, 270].includes(angle)) {
            throw new Error('Choose 90°, 180°, or 270°.')
          }

          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append(
            'fileInput',
            new File([origBlob], files[0].name, { type: 'application/pdf' }),
          )
          fd.append('angle', String(angle))

          const res = await fetch('/api/pdf/rotate', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_rotated.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }

                // ─── WATERMARK (text) → Stirling-PDF ───
        if (tool.slug === 'watermark') {
          const text = String(params.text ?? params.watermarkText ?? '').trim()
          if (!text) throw new Error('Enter watermark text.')

          const fontSize = Number(params.fontSize ?? 30)
          const rotation = Number(params.rotation ?? 45)
          const opacityRaw = Number(params.opacity ?? 0.5)
          const color = String(params.customColor ?? params.color ?? '#d3d3d3')

          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append(
            'fileInput',
            new File([origBlob], files[0].name, { type: 'application/pdf' }),
          )
          fd.append('watermarkText', text)
          fd.append('fontSize', String(fontSize))
          fd.append('rotation', String(rotation))
          fd.append('opacity', String(opacityRaw))
          fd.append('customColor', color)

          const res = await fetch('/api/pdf/watermark', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName =
            match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_watermarked.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }
                // ─── PROTECT: add password → Stirling-PDF ───
        if (tool.slug === 'protect') {
          const userPassword = String(params.userPassword ?? '').trim()
          if (!userPassword) throw new Error('Set a user password.')

          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append('fileInput', new File([origBlob], files[0].name, { type: 'application/pdf' }))
          fd.append('userPassword', userPassword)
          fd.append('ownerPassword', String(params.ownerPassword ?? userPassword))
          fd.append('keyLength', String(params.keyLength ?? '128'))

          const res = await fetch('/api/pdf/protect', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_protected.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }
                // ─── UNLOCK: remove password → Stirling-PDF ───
        if (tool.slug === 'unlock') {
          const password = String(params.password ?? '').trim()
          if (!password) throw new Error('Enter the PDF password.')

          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append('fileInput', new File([origBlob], files[0].name, { type: 'application/pdf' }))
          fd.append('password', password)

          const res = await fetch('/api/pdf/unlock', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_unlocked.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }
                // ─── PAGE NUMBERS → Stirling-PDF ───
        if (tool.slug === 'page-numbers') {
          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append('fileInput', new File([origBlob], files[0].name, { type: 'application/pdf' }))
          fd.append('position', String(params.position ?? 'bottomCenter'))
          fd.append('startAt', String(params.startAt ?? 1))
          fd.append('fontSize', String(params.fontSize ?? 12))
          fd.append('margin', String(params.margin ?? 20))
          fd.append('pages', String(params.pages ?? 'all'))
          fd.append('font', String(params.font ?? 'helvetica'))
          fd.append('pattern', String(params.pattern ?? ''))

          const res = await fetch('/api/pdf/page-numbers', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_numbered.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }
                // ─── HEADER/FOOTER → Stirling-PDF ───
        if (tool.slug === 'header-footer') {
          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append('fileInput', new File([origBlob], files[0].name, { type: 'application/pdf' }))
          fd.append('pattern', String(params.pattern ?? ''))
          fd.append('positions', JSON.stringify(params.positions ?? ['bottomCenter']))
          fd.append('font', String(params.font ?? 'helvetica'))
          fd.append('fontSize', String(params.fontSize ?? 12))
          fd.append('color', String(params.color ?? '#000000'))
          fd.append('margin', String(params.margin ?? 20))
          fd.append('pages', String(params.pages ?? 'all'))
          fd.append('startAt', String(params.startAt ?? 1))

          const res = await fetch('/api/pdf/header-footer', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_header-footer.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }
                // ─── GRAYSCALE → compress-pdf with grayscale=true ───
        if (tool.slug === 'grayscale') {
          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append('fileInput', new File([origBlob], files[0].name, { type: 'application/pdf' }))

          const res = await fetch('/api/pdf/grayscale', { method: 'POST', body: fd })
          if (!res.ok) throw new Error(await apiError(res))

          const outBlob = await res.blob()
          const disposition = res.headers.get('content-disposition') ?? ''
          const match = disposition.match(/filename="([^"]+)"/)
          const outName = match?.[1] ?? `${files[0].name.replace(/\.pdf$/i, '')}_grayscale.pdf`

          const upFd = new FormData()
          upFd.append('files', new File([outBlob], outName, { type: 'application/pdf' }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setPhase('done')
          return
        }


                // ─── ASYNC TOOLS: pdf-to-word, pdf-to-ppt, pdf-to-excel, ocr ───
        if (['pdf-to-word', 'pdf-to-ppt', 'pdf-to-excel', 'ocr'].includes(tool.slug)) {
          const origRes = await fetch(`/api/files/${files[0].id}`)
          if (!origRes.ok) throw new Error(await apiError(origRes))
          const origBlob = await origRes.blob()

          const fd = new FormData()
          fd.append(
            'fileInput',
            new File([origBlob], files[0].name, { type: 'application/pdf' }),
          )
          // Pass through any extra scalar params (ocr languages, etc.)
          for (const [k, v] of Object.entries(params)) {
            if (typeof v === 'string' || typeof v === 'number') {
              fd.append(k, String(v))
            }
          }

          const res = await fetch(`/api/pdf/async/${tool.slug}`, {
            method: 'POST',
            body: fd,
          })
          if (!res.ok) throw new Error(await apiError(res))
          const data = (await res.json()) as { jobId: string }

          setAsyncJobId(data.jobId)
          setProgress(0)
          setPhase('prog')
          return
        }

        // ─── ALL OTHER TOOLS: existing /api/tasks pipeline (unchanged) ───
        const res = await fetch('/api/tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: tool.slug, fileIds: files.map((f) => f.id), params }),
        })
        if (!res.ok) throw new Error(await apiError(res))
        const data = (await res.json()) as { taskId: string }
        setTaskId(data.taskId)
        setProgress(0)
        setPhase('prog')
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Could not start the task.')
      } finally {
        setBusy(false)
      }
    },
    [files, showToast, tool.minFiles, tool.slug],
  )

  // Poll task status while processing.
  useEffect(() => {
    if (phase !== 'prog' || !taskId) return
    let stopped = false
    let t: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      try {
        const res = await fetch(`/api/tasks/${taskId}`)
        if (!res.ok) throw new Error(await apiError(res))
        const data = (await res.json()) as {
          status: 'processing' | 'done' | 'failed'
          progress: number
          outputs?: OutputItem[]
          error?: { code: string; message: string } | null
        }
        if (stopped) return
        setProgress(
          typeof data.progress === 'number' ? Math.min(100, Math.round(data.progress)) : 0,
        )
        if (data.status === 'done') {
          setOutputs(data.outputs ?? [])
          setPhase('done')
          return
        }
        if (data.status === 'failed') {
          showToast(data.error?.message ?? 'Couldn’t process this file — it may be damaged or locked.')
          setPhase('opt')
          return
        }
      } catch {
        // transient network hiccup — keep polling
      }
      if (!stopped) t = setTimeout(tick, 800)
    }
    t = setTimeout(tick, 800)
    return () => {
      stopped = true
      if (t) clearTimeout(t)
    }
  }, [phase, taskId, showToast])
    // Poll async job status (Stirling /api/pdf/job/{id})
  useEffect(() => {
    if (phase !== 'prog' || !asyncJobId) return
    let stopped = false
    let t: ReturnType<typeof setTimeout> | undefined

    const extByTool: Record<string, { ext: string; mime: string }> = {
      'pdf-to-word': {
        ext: 'docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      'pdf-to-ppt': {
        ext: 'pptx',
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      },
      'pdf-to-excel': { ext: 'csv', mime: 'text/csv' },
      ocr: { ext: 'pdf', mime: 'application/pdf' },
    }

    const tick = async () => {
      try {
        const res = await fetch(`/api/pdf/job/${asyncJobId}`)
        if (!res.ok) throw new Error(await apiError(res))
        const data = (await res.json()) as {
          complete: boolean
          error: string | null
          progress?: number
        }
        if (stopped) return

        if (typeof data.progress === 'number') {
          setProgress(Math.min(100, Math.round(data.progress)))
        }

        if (data.complete) {
          if (data.error) {
            showToast(data.error)
            setAsyncJobId(null)
            setPhase('opt')
            return
          }

          // Download result
          const rr = await fetch(`/api/pdf/job/${asyncJobId}/result`)
          if (!rr.ok) throw new Error(await apiError(rr))
          const blob = await rr.blob()

          const meta = extByTool[tool.slug] ?? { ext: 'pdf', mime: 'application/pdf' }
          const origName = files[0]?.name.replace(/\.pdf$/i, '') || 'output'
          const outName = `${origName}.${meta.ext}`

          // Upload renamed + correctly-typed file to TTL store
          const upFd = new FormData()
          upFd.append('files', new File([blob], outName, { type: meta.mime }))
          const upRes = await fetch('/api/upload', { method: 'POST', body: upFd })
          if (!upRes.ok) throw new Error(await apiError(upRes))
          const upData = (await upRes.json()) as { files: UploadedFile[] }

          setOutputs(upData.files as unknown as OutputItem[])
          setAsyncJobId(null)
          setPhase('done')
          return
        }
      } catch (err) {
        if (!stopped) {
          showToast(err instanceof Error ? err.message : 'Job failed')
          setAsyncJobId(null)
          setPhase('opt')
        }
        return
      }
      if (!stopped) t = setTimeout(tick, 2000)
    }
    t = setTimeout(tick, 2000)
    return () => {
      stopped = true
      if (t) clearTimeout(t)
    }
  }, [phase, asyncJobId, tool.slug, files, showToast])

  // pdf-to-jpg client flow: render pages in the browser, zip with fflate.
  const runClientJpg = async (params: Record<string, unknown>) => {
    const p = params as { pages: string; resolution: number; imageFormat: string; grayscale: boolean }
    if (p.imageFormat === 'tiff') {
      await startTask(params)
      return
    }
    setProgress(0)
    setPhase('prog')
    try {
      const res = await fetch(`/api/files/${files[0].id}`)
      if (!res.ok) throw new Error(await apiError(res))
      const bytes = new Uint8Array(await res.arrayBuffer())
      const total = await pageCount(bytes)
      const pages = parseSelection(p.pages, total)
      if (pages.length === 0) throw new Error('No pages selected.')
      const ext = p.imageFormat === 'png' ? 'png' : 'jpg'
      const entries: Record<string, Uint8Array> = {}
      for (let i = 0; i < pages.length; i++) {
        const blob = await renderPageJpeg(bytes, pages[i], p.resolution, {
          grayscale: p.grayscale,
          format: ext === 'png' ? 'png' : 'jpg',
        })
        entries[`page-${String(pages[i]).padStart(3, '0')}.${ext}`] = new Uint8Array(
          await blob.arrayBuffer(),
        )
        setProgress(Math.round(((i + 1) / pages.length) * 100))
      }
      const zipped = zipSync(entries)
      const base = files[0].name.replace(/\.pdf$/i, '') || 'pages'
      const name = `${base}-pages.zip`
      const url = URL.createObjectURL(new Blob([zipped], { type: 'application/zip' }))
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setDirect({ name, url, size: zipped.length })
      setPhase('done')
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Rendering failed.')
      setPhase('opt')
    }
  }

  const reset = () => {
    if (direct) URL.revokeObjectURL(direct.url)
    setFiles([])
    setOutputs([])
    setTaskId(null)
    setAsyncJobId(null)
    setProgress(0)
    setPdfBytes(null)
    setOrder(null)
    setDirect(null)
    setPhase('zone')
  }

  // ------------------------------------------------------------- header
  const title = info?.title ?? tool.name
  const words = title.split(/(PDF)/)
  const pi = words.findIndex((w) => /^PDF$/i.test(w))
  const si = pi >= 0 ? pi : words.length - 1
  const h1 = words.map((w, i) =>
    /^PDF$/i.test(w) || (pi < 0 && i === si && words.length > 1) ? (
      <span key={i} className="serif">
        {w}
      </span>
    ) : (
      <span key={i}>{w}</span>
    ),
  )

  const guides = info?.guides ?? []
  const lastCta = guides[guides.length - 1]?.cta || `Ready to use ${tool.name}?`
  const beforeBytes = files.reduce((n, f) => n + f.size, 0)
  const afterBytes = direct
    ? direct.size
    : outputs.reduce((n, o) => n + o.size, 0)
  const savedPct =
    beforeBytes > 0 && afterBytes > 0 && afterBytes < beforeBytes
      ? Math.round((1 - afterBytes / beforeBytes) * 100)
      : 0

  return (
    <>
      {/* ------------------------- hero + upload ------------------------- */}
      <div className="thero" id="thero" ref={theroRef} onPointerMove={onMove} onPointerLeave={onLeave}>
        <div className="tbg" aria-hidden="true">
          {BG_LAYERS.map((l) => (
             
            <img key={l.src} className="ly" style={{ ['--d' as string]: l.depth }} alt="" src={l.src} />
          ))}
        </div>
        <header className="ch">
          <div className="wrap">
            <h1>
              {h1}
              {info?.badge ? <span className="bdg">{info.badge.toUpperCase()}</span> : null}
            </h1>
            <p>{info?.sub ?? tool.description}</p>
            {(info?.pre ?? []).map((p) => (
              <span key={p} className="pre">
                {p}
              </span>
            ))}
          </div>
        </header>

        <section className={`zone${dragOver ? ' drag' : ''}`} id="zone">
          <div className="wrap">
            {phase === 'zone' ? (
              <div>
                <div className="upw">
                  <div className="upb">
                    <label htmlFor="fi">
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M6 3h8l5 5v13H6zM14 3v5h5" />
                        <path d="M9 15h6M9 18h4" />
                      </svg>
                      {uploadLabel(tool)}
                    </label>
                    <button
                      className="cv"
                      aria-label="More upload sources"
                      aria-expanded={ddm}
                      onClick={(e) => {
                        e.preventDefault()
                        setDdm((v) => !v)
                      }}
                    >
                      <ChevronDown size={14} strokeWidth={2.4} />
                    </button>
                  </div>
                  {ddm ? (
                    <div className="ddm on">
                      <label htmlFor="fi">From this device</label>
                      <button type="button" onClick={() => showToast('Dropbox import is coming soon')}>
                        Dropbox
                      </button>
                      <button type="button" onClick={() => showToast('Google Drive import is coming soon')}>
                        Google Drive
                      </button>
                      <button type="button" onClick={() => showToast('URL import is coming soon')}>
                        Web address (URL)
                      </button>
                    </div>
                  ) : null}
                </div>
                <input
                  ref={inputRef}
                  type="file"
                  id="fi"
                  accept={tool.accept}
                  multiple={tool.multiple}
                  hidden
                  onChange={(e) => {
                    void pick(Array.from(e.target.files ?? []))
                    e.target.value = ''
                  }}
                />
                <p className="fine">
                  {busy ? 'Uploading… ' : 'Select files to continue — drag & drop works too.'}
                  <br />
                  {info?.free ?? 'Free to use — files are deleted automatically after 2 hours.'}
                  <small>
                    <a href="#" onClick={(e) => e.preventDefault()}>Terms of Use</a> and{' '}
                    <a href="#" onClick={(e) => e.preventDefault()}>Privacy Policy</a>
                  </small>
                </p>
              </div>
            ) : null}

            {/* ------------------------- options ------------------------- */}
            {phase === 'opt' ? (
              <div className="opt" id="s1">
                {tool.multiple ? (
                  <>
                    <div className="flist">
                      {files.map((f, i) => (
                        <div key={f.id}>
                          <span>{f.name}</span>
                          <small>{fmtSize(f.size)}</small>
                          {files.length > 1 ? (
                            <>
                              <button
                                type="button"
                                aria-label="Move up"
                                onClick={() => {
                                  if (i === 0) return
                                  const next = [...files]
                                  ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
                                  setFiles(next)
                                }}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                aria-label="Move down"
                                onClick={() => {
                                  if (i === files.length - 1) return
                                  const next = [...files]
                                  ;[next[i + 1], next[i]] = [next[i], next[i + 1]]
                                  setFiles(next)
                                }}
                              >
                                ↓
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            aria-label={`Remove ${f.name}`}
                            onClick={() => {
                              const next = files.filter((x) => x.id !== f.id)
                              setFiles(next)
                              if (!next.length) {
                                setPdfBytes(null)
                                setPhase('zone')
                              }
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                    <p className="sel">
                      <label className="sbtn" htmlFor="fi2" style={{ cursor: 'pointer', display: 'inline-block' }}>
                        + Add more files
                      </label>
                      <input
                        ref={moreRef}
                        type="file"
                        id="fi2"
                        accept={tool.accept}
                        multiple
                        hidden
                        onChange={(e) => {
                          void pick(Array.from(e.target.files ?? []))
                          e.target.value = ''
                        }}
                      />
                    </p>
                  </>
                ) : (
                  <p className="sel">
                    Selected: <b>{files[0]?.name}</b>
                    {files[0] ? ` (${fmtSize(files[0].size)}${files[0].pages ? ` · ${files[0].pages} pages` : ''})` : ''}
                  </p>
                )}

                {tool.slug === 'sign' || tool.slug === 'pdf-editor' || tool.slug === 'pdf-forms' ? (
                  pdfBytes ? (
                    <EditorCanvas
                      slug={tool.slug}
                      bytes={pdfBytes}
                      running={busy}
                      onRun={(params) => void startTask(params)}
                    />
                  ) : (
                    <p className="sel">Loading the document…</p>
                  )
                ) : tool.slug === 'organize' ? (
                  pdfBytes ? (
                    <>
                      <PageGrid bytes={pdfBytes} mode="order" onChange={setOrder} />
                      <div className="acts">
                        <button className="pbtn" disabled={!order || busy} onClick={() => order && void startTask({ order })}>
                          Apply order
                        </button>
                        <button className="sbtn" onClick={reset}>
                          Start over
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="sel">Loading the document…</p>
                  )
                ) : tool.slug === 'workflows' ? (
                  <>
                    <WorkflowBuilder running={busy} onRun={(steps) => void startTask({ steps })} />
                    <div className="acts">
                      <button className="sbtn" onClick={reset}>
                        Start over
                      </button>
                    </div>
                  </>
                ) : (
                  <ToolOptions
                    slug={tool.slug}
                    running={busy}
                    onReset={reset}
                    onRun={(params) =>
                      tool.slug === 'pdf-to-jpg' ? void runClientJpg(params) : void startTask(params)
                    }
                  />
                )}

                {(tool.slug === 'sign' || tool.slug === 'pdf-editor' || tool.slug === 'pdf-forms') ? (
                  <div className="acts">
                    <button className="sbtn" onClick={reset}>
                      Start over
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* ------------------------ progress ------------------------- */}
            {phase === 'prog' ? (
              <div className="prog" role="status">
                <div className="bar">
                  <i style={{ width: `${Math.max(6, progress)}%` }} />
                </div>
                <p>{progress > 0 ? `Working… ${progress}%` : 'Working…'}</p>
              </div>
            ) : null}

            {/* -------------------------- result ------------------------- */}
            {phase === 'done' ? (
              <div className="done">
                <div className="big">
                  <s>{fmtSize(beforeBytes)}</s>
                  <span>→</span>
                  <em>{fmtSize(afterBytes)}</em>
                </div>
                <div className="sv">{savedPct > 0 ? `Saved ${savedPct}%` : 'Done'}</div>
                {direct ? (
                  <>
                    <p>{direct.name}</p>
                    <div className="acts">
                      <a className="pbtn" href={direct.url} download={direct.name}>
                        Download
                      </a>
                      <button className="sbtn" onClick={reset}>
                        Start over
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <DownloadPanel outputs={outputs} />
                    <p>Processed securely — files are deleted automatically after two hours.</p>
                    <div className="acts">
                      <button className="sbtn" onClick={reset}>
                        Start over
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        </section>

        <div className="off wrap">
          <Link href="/desktop">
            <b>OFFLINE</b>Rather work offline? Try Small Editor Desktop <span>›</span>
          </Link>
        </div>
      </div>

      {/* ---------------------------- guides ----------------------------- */}
      {guides.map((g, i) => (
        <div key={i}>
          {i ? <div className="gsep" /> : null}
          <GuideView guide={g} slug={tool.slug} toolName={tool.name} />
        </div>
      ))}

      {/* ---------------------------- CTA band --------------------------- */}
      <div className="cta2">
        <div className="wrap">
          <h3>{lastCta}</h3>
          <a
            className="upb"
            style={{ display: 'inline-flex' }}
            href="#thero"
            onClick={(e) => {
              e.preventDefault()
              theroRef.current?.scrollIntoView({ behavior: 'smooth' })
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 26px' }}>
              {tool.name} online <span style={{ fontSize: 28, lineHeight: 1 }}>›</span>
            </span>
          </a>
        </div>
      </div>

      <div className={`toast2${toast ? ' on' : ''}`} role="status">
        {toast}
      </div>
    </>
  )
}