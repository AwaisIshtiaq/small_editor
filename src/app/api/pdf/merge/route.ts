// src/app/api/pdf/merge/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingRaw } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const rawFiles = form.getAll('fileInput');
    const files = rawFiles.filter((f): f is File => f instanceof File);

    if (files.length < 2) {
      return NextResponse.json(
        { error: 'At least 2 PDF files are required to merge' },
        { status: 400 }
      );
    }

    for (const f of files) {
      const isPdf =
        f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
      if (!isPdf) {
        return NextResponse.json(
          { error: `Not a PDF: ${f.name}` },
          { status: 415 }
        );
      }
    }

    const stirlingForm = new FormData();
    // Preserve order — files arrive in the order the frontend appended them
    for (const f of files) {
      stirlingForm.append('fileInput', f, f.name);
    }
    stirlingForm.append('sortType', 'orderProvided');
    stirlingForm.append('removeCertSign', 'false');

    const stirlingResponse = await callStirlingRaw(
      'general/merge-pdfs',
      stirlingForm
    );

    if (stirlingResponse.ok) {
      const buffer = await stirlingResponse.arrayBuffer();
      const firstBase = files[0].name.replace(/\.pdf$/i, '') || 'merged';
      const outName = `${firstBase}_merged.pdf`;

      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${outName}"`,
          'Content-Length': String(buffer.byteLength),
          'X-Merge-Count': String(files.length),
        },
      });
    }

    const errorText = await stirlingResponse.text().catch(() => '');
    return NextResponse.json(
      {
        error: 'Stirling-PDF merge failed',
        status: stirlingResponse.status,
        details: errorText || stirlingResponse.statusText,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { error: 'Merge failed', details: message },
      { status: 500 }
    );
  }
}