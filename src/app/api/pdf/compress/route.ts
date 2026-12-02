// src/app/api/pdf/compress/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingRaw } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clampLevel(n: number): number {
  if (!Number.isFinite(n)) return 5;
  return Math.min(9, Math.max(1, Math.round(n)));
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get('fileInput');

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'Missing "fileInput" file field' },
        { status: 400 }
      );
    }

    const isPdf =
      file.type === 'application/pdf' ||
      file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return NextResponse.json(
        { error: 'Only PDF files are accepted' },
        { status: 415 }
      );
    }

    // Read optimizeLevel from the incoming form (default 5)
    const rawLevel = form.get('optimizeLevel');
    const level = clampLevel(Number(rawLevel ?? 5));

    const baseName = file.name.replace(/\.pdf$/i, '');

    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);
    stirlingForm.append('optimizeLevel', String(level)); // ← the fix

    const stirlingResponse = await callStirlingRaw(
      'misc/compress-pdf',
      stirlingForm
    );

    // CASE 1 — success
    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${baseName}_compressed.pdf"`,
          'Content-Length': String(buffer.byteLength),
          'X-Compression-Status': 'reduced',
          'X-Optimize-Level': String(level),
        },
      });
    }

    // CASE 2 — 409: already optimized at this level. Return original.
    if (stirlingResponse.status === 409) {
      const originalBuffer = await file.arrayBuffer();
      return new NextResponse(originalBuffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${baseName}.pdf"`,
          'Content-Length': String(originalBuffer.byteLength),
          'X-Compression-Status': 'already-optimized',
          'X-Optimize-Level': String(level),
        },
      });
    }

    // CASE 3 — other Stirling errors
    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: 'Stirling-PDF compression failed',
        status: stirlingResponse.status,
        optimizeLevel: level,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { error: 'Compress failed', details: message },
      { status: 500 }
    );
  }
}