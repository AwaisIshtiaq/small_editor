// src/app/api/pdf/job/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getJobStatus } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const status = await getJobStatus(id);
    return NextResponse.json(status);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { error: 'Job status failed', details: message },
      { status: 502 }
    );
  }
}