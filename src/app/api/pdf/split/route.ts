// src/app/api/pdf/split/route.ts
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
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return NextResponse.json({ error: 'Only PDF files are accepted' }, { status: 415 });
    }

    const mode = String(form.get('mode') ?? 'ranges').toLowerCase();
    const base = file.name.replace(/\.pdf$/i, '');

    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);

    let endpoint = 'general/split-pages';

    if (mode === 'ranges' || mode === 'steps') {
      const pageNumbers = String(form.get('pageNumbers') ?? '').trim();
      if (!pageNumbers) {
        return NextResponse.json({ error: 'Missing pageNumbers' }, { status: 400 });
      }
      endpoint = 'general/split-pages';
      stirlingForm.append('pageNumbers', pageNumbers);
    } else if (mode === 'size') {
      const value = String(form.get('value') ?? '').trim();
      if (!value) {
        return NextResponse.json({ error: 'Missing size value' }, { status: 400 });
      }
      endpoint = 'general/split-by-size-or-count';
      stirlingForm.append('type', '0');
      stirlingForm.append('value', value);
    } else if (mode === 'page-count') {
      const value = String(form.get('value') ?? '').trim();
      if (!value) {
        return NextResponse.json({ error: 'Missing page count' }, { status: 400 });
      }
      endpoint = 'general/split-by-size-or-count';
      stirlingForm.append('type', '1');
      stirlingForm.append('value', value);
    } else if (mode === 'doc-count') {
      const value = String(form.get('value') ?? '').trim();
      if (!value) {
        return NextResponse.json({ error: 'Missing document count' }, { status: 400 });
      }
      endpoint = 'general/split-by-size-or-count';
      stirlingForm.append('type', '2');
      stirlingForm.append('value', value);
    } else if (mode === 'bookmark' || mode === 'chapters') {
      endpoint = 'general/split-pdf-by-chapters';
      stirlingForm.append('bookmarkLevel', String(form.get('bookmarkLevel') ?? '0'));
      stirlingForm.append('includeMetadata', 'false');
      stirlingForm.append('allowDuplicates', 'false');
    } else if (mode === 'sections' || mode === 'half') {
      endpoint = 'general/split-pdf-by-sections';
      stirlingForm.append('horizontalDivisions', String(form.get('horizontalDivisions') ?? '2'));
      stirlingForm.append('verticalDivisions', String(form.get('verticalDivisions') ?? '2'));
      stirlingForm.append('merge', 'false');
    } else {
      return NextResponse.json({ error: `Unknown split mode: ${mode}` }, { status: 400 });
    }

    const stirlingResponse = await callStirlingRaw(endpoint, stirlingForm);

    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      const header = new Uint8Array(buffer.slice(0, 4));
      const isZip = header[0] === 0x50 && header[1] === 0x4b;
      const outName = isZip ? `${base}_split.zip` : `${base}_split.pdf`;

      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': isZip ? 'application/zip' : 'application/pdf',
          'Content-Disposition': `attachment; filename="${outName}"`,
          'Content-Length': String(buffer.byteLength),
          'X-Split-Mode': mode,
        },
      });
    }

    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: `Stirling-PDF split failed (mode=${mode})`,
        status: stirlingResponse.status,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: 'Split failed', details: message }, { status: 500 });
  }
}