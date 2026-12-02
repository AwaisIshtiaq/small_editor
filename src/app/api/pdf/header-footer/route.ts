// src/app/api/pdf/header-footer/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingRaw } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const POSITION_MAP: Record<string, number> = {
  topLeft: 1, topCenter: 2, topRight: 3,
  middleLeft: 4, middleCenter: 5, middleRight: 6,
  bottomLeft: 7, bottomCenter: 8, bottomRight: 9,
};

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

    const pattern = String(form.get('pattern') ?? '').trim();
    if (!pattern) {
      return NextResponse.json({ error: 'Header/footer text is required' }, { status: 400 });
    }

    // positions is sent as a JSON array string from the frontend
    let positions: string[] = [];
    try {
      const raw = String(form.get('positions') ?? '[]');
      positions = JSON.parse(raw);
      if (!Array.isArray(positions)) positions = [];
    } catch {
      positions = [];
    }

    // Determine header vs footer from selected positions
    const topKeys = ['topLeft', 'topCenter', 'topRight', 'middleLeft', 'middleCenter', 'middleRight'];
    const bottomKeys = ['bottomLeft', 'bottomCenter', 'bottomRight'];

    const isHeader = positions.some((p) => topKeys.includes(p));
    const isFooter = positions.some((p) => bottomKeys.includes(p));

    if (!isHeader && !isFooter) {
      // default to footer if no valid position selected
      positions = ['bottomCenter'];
    }

    const firstPos = positions[0] ?? 'bottomCenter';
    const position = POSITION_MAP[firstPos] ?? 8; // default bottomCenter

    const fontSize = Number(form.get('fontSize') ?? 12) || 12;
    const marginNum = Number(form.get('margin') ?? 20);
    const pagesToNumber = String(form.get('pages') ?? 'all').trim() || 'all';
    const fontType = String(form.get('font') ?? 'helvetica').toLowerCase();
    const startingNumber = Number(form.get('startAt') ?? 1) || 1;

    const base = file.name.replace(/\.pdf$/i, '');
    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);
    stirlingForm.append('position', String(position));
    stirlingForm.append('fontSize', String(fontSize));
    stirlingForm.append('fontType', fontType);
    stirlingForm.append('fontColor', String(form.get('color') ?? '#000000'));
    stirlingForm.append('customMargin', marginToSize(marginNum));
    stirlingForm.append('pagesToNumber', pagesToNumber);
    stirlingForm.append('startingNumber', String(startingNumber));

    if (isHeader) {
      stirlingForm.append('headerText', pattern);
    }
    if (isFooter) {
      stirlingForm.append('footerText', pattern);
    }

    const stirlingResponse = await callStirlingRaw('misc/add-header-footer', stirlingForm);

    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${base}_header-footer.pdf"`,
          'Content-Length': String(buffer.byteLength),
        },
      });
    }

    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: 'Stirling-PDF header-footer failed',
        status: stirlingResponse.status,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: 'Header/footer failed', details: message }, { status: 500 });
  }
}