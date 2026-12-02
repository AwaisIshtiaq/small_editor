// src/app/api/pdf/async/[tool]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { callStirlingAsync } from '@/lib/stirling-pdf/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Map UI slug → Stirling endpoint path
const ENDPOINTS: Record<string, string> = {
  'pdf-to-word': 'convert/pdf/word',
  'pdf-to-ppt': 'convert/pdf/presentation',
  'pdf-to-excel': 'convert/pdf/csv',
  ocr: 'misc/ocr-pdf',
};

// Required default params per tool (server won't accept empty)
const DEFAULTS: Record<string, Record<string, string>> = {
  'pdf-to-word': { outputFormat: 'docx' },
  'pdf-to-ppt': { outputFormat: 'pptx' },
  'pdf-to-excel': { outputFormat: 'csv' },
  ocr: { languages: 'eng', ocrType: 'skip-text', sidecar: 'false' },
};

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ tool: string }> }
) {
  try {
    const { tool } = await params;
    const endpoint = ENDPOINTS[tool];
    if (!endpoint) {
      return NextResponse.json(
        { error: `Unknown async tool: ${tool}` },
        { status: 404 }
      );
    }

    const form = await req.formData();
    const file = form.get('fileInput');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Missing fileInput' }, { status: 400 });
    }

    const stirlingForm = new FormData();
    stirlingForm.append('fileInput', file, file.name);

    // 1. Apply required defaults first
    const defaults = DEFAULTS[tool] ?? {};
    for (const [k, v] of Object.entries(defaults)) {
      stirlingForm.append(k, v);
    }

    // 2. Override with any client-supplied scalar fields
    for (const [k, v] of form.entries()) {
      if (k === 'fileInput') continue;
      if (typeof v === 'string') {
        stirlingForm.set(k, v);
      }
    }

    const { jobId } = await callStirlingAsync(endpoint, stirlingForm);
    return NextResponse.json({ jobId, tool }, { status: 202 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { error: 'Async job creation failed', details: message },
      { status: 502 }
    );
  }
}