// src/app/api/pdf/watermark/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingRaw } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function num(v: FormDataEntryValue | null, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get('fileInput');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Missing fileInput' }, { status: 400 });
    }
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return NextResponse.json({ error: 'Only PDF files are accepted' }, { status: 415 });
    }

    // Accept both naming conventions from the UI
    const text = String(form.get('watermarkText') ?? form.get('text') ?? '').trim();
    if (!text) {
      return NextResponse.json({ error: 'Watermark text is required' }, { status: 400 });
    }

    const fontSize = clamp(num(form.get('fontSize'), 30), 8, 200);
    const rotation = clamp(num(form.get('rotation'), 45), -180, 180);
    const rawOpacity = num(form.get('opacity'), 0.5);
    // Some UIs send 0-100, others 0-1. Normalise to 0-1.
    const opacity = clamp(rawOpacity > 1 ? rawOpacity / 100 : rawOpacity, 0.05, 1);
    const widthSpacer = clamp(num(form.get('widthSpacer'), 50), 10, 500);
    const heightSpacer = clamp(num(form.get('heightSpacer'), 50), 10, 500);
    const color =
      String(form.get('customColor') ?? form.get('color') ?? '#d3d3d3').trim() || '#d3d3d3';

    const baseName = file.name.replace(/\.pdf$/i, '');

    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);
    stirlingForm.append('watermarkType', 'text');
    stirlingForm.append('watermarkText', text);
    stirlingForm.append('fontSize', String(fontSize));
    stirlingForm.append('rotation', String(rotation));
    stirlingForm.append('opacity', String(opacity));
    stirlingForm.append('widthSpacer', String(widthSpacer));
    stirlingForm.append('heightSpacer', String(heightSpacer));
    stirlingForm.append('customColor', color);

    const stirlingResponse = await callStirlingRaw(
      'security/add-watermark',
      stirlingForm
    );

    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${baseName}_watermarked.pdf"`,
          'Content-Length': String(buffer.byteLength),
          'X-Watermark-Text': text,
        },
      });
    }

    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: 'Stirling-PDF watermark failed',
        status: stirlingResponse.status,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: 'Watermark failed', details: message }, { status: 500 });
  }
}