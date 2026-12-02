// src/app/api/pdf/page-numbers/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingRaw } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// UI string → Stirling int (1-9)
const POSITION_MAP: Record<string, number> = {
  topLeft: 1, topCenter: 2, topRight: 3,
  middleLeft: 4, middleCenter: 5, middleRight: 6,
  leftMiddle: 4, centerMiddle: 5, rightMiddle: 6,
  bottomLeft: 7, bottomCenter: 8, bottomRight: 9,
};

// UI margin number → Stirling string
function marginToSize(n: number): string {
  if (!Number.isFinite(n)) return 'medium';
  if (n <= 15) return 'small';
  if (n <= 25) return 'medium';
  if (n <= 40) return 'large';
  return 'x-large';
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get('fileInput');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Missing fileInput' }, { status: 400 });
    }

    const rawPos = String(form.get('position') ?? 'bottomCenter');
    const position = POSITION_MAP[rawPos];
    if (!position) {
      return NextResponse.json(
        { error: `Invalid position: ${rawPos}. Use topLeft…bottomRight.` },
        { status: 400 }
      );
    }

    const startAt = Number(form.get('startAt') ?? 1) || 1;
    const fontSize = Number(form.get('fontSize') ?? 12) || 12;
    const marginNum = Number(form.get('margin') ?? 20);
    const pagesToNumber = String(form.get('pages') ?? 'all').trim() || 'all';
    const fontType = String(form.get('font') ?? 'helvetica').toLowerCase();
    const pattern = String(form.get('pattern') ?? '').trim();

    const base = file.name.replace(/\.pdf$/i, '');
    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);
    stirlingForm.append('position', String(position));          // int as string — Spring converts
    stirlingForm.append('startingNumber', String(startAt));
    stirlingForm.append('pagesToNumber', pagesToNumber);
    stirlingForm.append('customMargin', marginToSize(marginNum)); // small|medium|large
    stirlingForm.append('fontSize', String(fontSize));
    stirlingForm.append('fontType', fontType);

    // customText is optional; Stirling defaults to "{n}"
    if (pattern) {
      stirlingForm.append('customText', pattern);
    }

    const stirlingResponse = await callStirlingRaw('misc/add-page-numbers', stirlingForm);

    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${base}_numbered.pdf"`,
          'Content-Length': String(buffer.byteLength),
        },
      });
    }

    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: 'Stirling-PDF page-numbers failed',
        status: stirlingResponse.status,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: 'Page numbers failed', details: message }, { status: 500 });
  }
}