// src/app/api/pdf/rotate/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingRaw } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_ANGLES = [90, 180, 270];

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

    const angle = Number(form.get('angle') ?? 90);
    if (!ALLOWED_ANGLES.includes(angle)) {
      return NextResponse.json(
        { error: `angle must be one of ${ALLOWED_ANGLES.join(', ')}` },
        { status: 400 }
      );
    }

    const baseName = file.name.replace(/\.pdf$/i, '');

    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);
    stirlingForm.append('angle', String(angle));

    const stirlingResponse = await callStirlingRaw('general/rotate-pdf', stirlingForm);

    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${baseName}_rotated.pdf"`,
          'Content-Length': String(buffer.byteLength),
          'X-Rotate-Angle': String(angle),
        },
      });
    }

    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: 'Stirling-PDF rotate failed',
        status: stirlingResponse.status,
        angle,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: 'Rotate failed', details: message }, { status: 500 });
  }
}