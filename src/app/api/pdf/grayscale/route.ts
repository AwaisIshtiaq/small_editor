// src/app/api/pdf/grayscale/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingRaw } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get('fileInput');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Missing fileInput' }, { status: 400 });
    }

    const base = file.name.replace(/\.pdf$/i, '');
    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);
    stirlingForm.append('grayscale', 'true');
    stirlingForm.append('optimizeLevel', '1'); // minimal compression, grayscale only

    const stirlingResponse = await callStirlingRaw('misc/compress-pdf', stirlingForm);

    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${base}_grayscale.pdf"`,
          'Content-Length': String(buffer.byteLength),
        },
      });
    }

    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: 'Stirling-PDF grayscale failed',
        status: stirlingResponse.status,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: 'Grayscale failed', details: message }, { status: 500 });
  }
}