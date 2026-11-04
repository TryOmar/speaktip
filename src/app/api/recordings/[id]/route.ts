import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import { Readable } from 'stream';
import { sanitizeRecordingId } from '@/lib/audio/format';
import { findRecordingFile, removeRecordingFile } from '@/lib/audio/storage';
import {
  detachRecordingByUrl,
  findSessionIdsByAudioUrl,
  purgeSession,
} from '@/db/recordings';

function isSameOriginRequest(req: NextRequest): boolean {
  const site = req.headers.get('sec-fetch-site');
  if (site === 'cross-site') return false;

  const host =
    req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;

  const origin = req.headers.get('origin');
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  const referer = req.headers.get('referer');
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }

  // No Origin/Referer (e.g. <audio> element same-origin or direct nav).
  return true;
}

/** Parses a single byte range. Returns null when it is malformed or unsatisfiable. */
function parseByteRange(
  rangeHeader: string,
  size: number
): { start: number; end: number } | null {
  if (size <= 0) return null;

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;

  if (rawStart === '') {
    // Suffix range: `bytes=-500` means the last 500 bytes.
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(size - suffix, 0), end: size - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return null;

  const end = rawEnd === '' ? size - 1 : Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return null;

  return { start, end: Math.min(end, size - 1) };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const safeId = sanitizeRecordingId(id);

    if (!safeId) {
      return NextResponse.json({ error: 'Invalid recording id' }, { status: 400 });
    }

    if (!isSameOriginRequest(req)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const recording = findRecordingFile(safeId);
    if (!recording) {
      return NextResponse.json({ error: 'Recording not found' }, { status: 404 });
    }

    const baseHeaders = {
      'Content-Type': recording.contentType,
      'Content-Disposition': `inline; filename="${safeId}.${recording.ext}"`,
      'Cache-Control': 'private, max-age=3600',
      'Accept-Ranges': 'bytes',
    };

    const rangeHeader = req.headers.get('range');
    if (rangeHeader) {
      const range = parseByteRange(rangeHeader, recording.size);

      if (!range) {
        return new NextResponse(null, {
          status: 416,
          headers: {
            'Content-Range': `bytes */${recording.size}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'private, max-age=3600',
          },
        });
      }

      const chunkSize = range.end - range.start + 1;
      const fileStream = fs.createReadStream(recording.filePath, {
        start: range.start,
        end: range.end,
      });
      const webStream = Readable.toWeb(fileStream) as ReadableStream<Uint8Array>;

      return new NextResponse(webStream, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${range.start}-${range.end}/${recording.size}`,
          'Content-Length': chunkSize.toString(),
        },
      });
    }

    const fileStream = fs.createReadStream(recording.filePath);
    const webStream = Readable.toWeb(fileStream) as ReadableStream<Uint8Array>;

    return new NextResponse(webStream, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': recording.size.toString(),
      },
    });
  } catch (error) {
    console.error('API /api/recordings/[id] error:', error);
    const message = error instanceof Error ? error.message : 'Stream error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const safeId = sanitizeRecordingId(id);

    if (!safeId) {
      return NextResponse.json({ error: 'Invalid recording id' }, { status: 400 });
    }

    if (!isSameOriginRequest(req)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const audioUrl = `/api/recordings/${safeId}`;
    const purgedSessions: string[] = [];

    if (new URL(req.url).searchParams.get('purgeSession') === 'true') {
      for (const sessionId of findSessionIdsByAudioUrl(audioUrl)) {
        purgeSession(sessionId);
        purgedSessions.push(sessionId);
      }
    } else {
      detachRecordingByUrl(audioUrl);
    }

    const fileDeleted = removeRecordingFile(safeId);

    return NextResponse.json({
      success: true,
      recordingId: safeId,
      fileDeleted,
      purgedSessions,
    });
  } catch (error) {
    console.error('API /api/recordings/[id] DELETE error:', error);
    const message = error instanceof Error ? error.message : 'Failed to delete recording';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
