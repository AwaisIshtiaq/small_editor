// src/app/api/pdf/job/[id]/result/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getJobResult } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MIME_BY_EXT: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  pdf: 'application/pdf',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  txt: 'text/plain',
};

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const stirlingRes = await getJobResult(id);

    const buffer = await stirlingRes.arrayBuffer();
    const upstreamType = stirlingRes.headers.get('content-type') ?? 'application/octet-stream';
    const upstreamDisp = stirlingRes.headers.get('content-disposition') ?? '';

    // Extract extension from the upstream filename (Stirling names result "uuid.docx" etc.)
    const extMatch = upstreamDisp.match(/filename="[^"]*\.([a-z0-9]+)"/i);
    const ext = extMatch?.[1]?.toLowerCase() ?? '';

    const contentType = MIME_BY_EXT[ext] ?? upstreamType;

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': upstreamDisp || 'attachment; filename="result"',
        'Content-Length': String(buffer.byteLength),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { error: 'Job result failed', details: message },
      { status: 502 }
    );
  }
}