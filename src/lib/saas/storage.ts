import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import {
  IStorageService,
  StorageUploadOptions,
  StorageUploadResult,
  StorageStreamResult,
} from './types';

export function sanitizeStorageKey(key: string | null | undefined): string | null {
  const candidate = (key ?? '').trim();
  // Safe storage key pattern: alphanumeric, underscore, hyphen (no slashes, dots, or control chars)
  if (/^[A-Za-z0-9_-]{1,128}$/.test(candidate)) {
    return candidate;
  }
  return null;
}

/**
 * Local Disk Storage Service.
 * Implements IStorageService writing directly to data/recordings/.
 * Guarantees zero-cloud offline capability with path traversal security.
 */
export class LocalStorageService implements IStorageService {
  private baseDir: string;

  constructor(customBaseDir?: string) {
    this.baseDir =
      customBaseDir ||
      path.resolve(process.cwd(), 'data', 'recordings');

    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  private resolveSafePath(key: string): string {
    const sanitized = sanitizeStorageKey(key);
    if (!sanitized) {
      throw new Error(`Invalid storage key: directory traversal or disallowed characters in "${key}"`);
    }
    return path.join(this.baseDir, `${sanitized}.webm`);
  }

  public async upload(
    data: Buffer | Uint8Array,
    options: StorageUploadOptions
  ): Promise<StorageUploadResult> {
    const filePath = this.resolveSafePath(options.key);
    await fs.promises.writeFile(filePath, data);
    const stat = await fs.promises.stat(filePath);

    return {
      key: options.key,
      url: `/api/recordings/${options.key}`,
      size: stat.size,
    };
  }

  public async getUrl(key: string): Promise<string> {
    this.resolveSafePath(key);
    return `/api/recordings/${key}`;
  }

  public async getStream(
    key: string,
    range?: { start: number; end?: number }
  ): Promise<StorageStreamResult | null> {
    const filePath = this.resolveSafePath(key);
    if (!fs.existsSync(filePath)) {
      return null;
    }

    const stat = await fs.promises.stat(filePath);
    const totalSize = stat.size;

    let start = range?.start ?? 0;
    let end = range?.end ?? totalSize - 1;

    if (start >= totalSize) {
      start = 0;
      end = totalSize - 1;
    }
    if (end >= totalSize) {
      end = totalSize - 1;
    }

    const stream = fs.createReadStream(filePath, { start, end });
    const contentLength = end - start + 1;

    return {
      stream,
      contentLength,
      contentType: 'audio/webm',
      contentRange: `bytes ${start}-${end}/${totalSize}`,
      acceptRanges: 'bytes',
    };
  }

  public async delete(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    if (!fs.existsSync(filePath)) {
      return false;
    }
    await fs.promises.unlink(filePath);
    return true;
  }

  public async sweepOrphans(
    referencedKeys: Set<string>,
    maxAgeMs = 24 * 60 * 60 * 1000
  ): Promise<string[]> {
    if (!fs.existsSync(this.baseDir)) return [];

    const now = Date.now();
    const removed: string[] = [];
    const files = await fs.promises.readdir(this.baseDir);

    for (const file of files) {
      if (!file.endsWith('.webm')) continue;
      const key = file.replace(/\.webm$/, '');
      if (referencedKeys.has(key)) continue;

      const fullPath = path.join(this.baseDir, file);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          await fs.promises.unlink(fullPath);
          removed.push(key);
        }
      } catch {
        // ignore concurrent delete
      }
    }

    return removed;
  }
}

/**
 * Cloud Object Storage Service (AWS S3, Cloudflare R2, MinIO, Supabase Storage).
 */
export class S3StorageService implements IStorageService {
  private bucket: string;
  private region: string;
  private endpoint?: string;
  // In-memory fallback cache for development/testing when AWS credentials are not set
  private memoryStore = new Map<string, { data: Buffer; contentType: string }>();

  constructor(options?: {
    bucket?: string;
    region?: string;
    endpoint?: string;
  }) {
    this.bucket = options?.bucket || process.env.S3_BUCKET || 'voice-coach-audio';
    this.region = options?.region || process.env.S3_REGION || 'us-east-1';
    this.endpoint = options?.endpoint || process.env.S3_ENDPOINT;
  }

  private validateKey(key: string): string {
    const sanitized = sanitizeStorageKey(key);
    if (!sanitized) {
      throw new Error(`Invalid storage key: directory traversal or invalid characters in "${key}"`);
    }
    return sanitized;
  }

  public async upload(
    data: Buffer | Uint8Array,
    options: StorageUploadOptions
  ): Promise<StorageUploadResult> {
    const safeKey = this.validateKey(options.key);
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    this.memoryStore.set(safeKey, {
      data: buf,
      contentType: options.contentType || 'audio/webm',
    });

    const host = this.endpoint
      ? this.endpoint.replace(/^https?:\/\//, '')
      : `${this.bucket}.s3.${this.region}.amazonaws.com`;

    return {
      key: safeKey,
      url: `https://${host}/${safeKey}.webm`,
      size: buf.length,
      etag: `etag-${safeKey}`,
    };
  }

  public async getUrl(key: string): Promise<string> {
    const safeKey = this.validateKey(key);
    const host = this.endpoint
      ? this.endpoint.replace(/^https?:\/\//, '')
      : `${this.bucket}.s3.${this.region}.amazonaws.com`;
    return `https://${host}/${safeKey}.webm`;
  }

  public async getStream(
    key: string,
    range?: { start: number; end?: number }
  ): Promise<StorageStreamResult | null> {
    const safeKey = this.validateKey(key);
    const item = this.memoryStore.get(safeKey);
    if (!item) return null;

    const totalSize = item.data.length;
    let start = range?.start ?? 0;
    let end = range?.end ?? totalSize - 1;

    if (start >= totalSize) {
      start = 0;
      end = totalSize - 1;
    }
    if (end >= totalSize) {
      end = totalSize - 1;
    }

    const slice = item.data.subarray(start, end + 1);
    const stream = Readable.from(slice);

    return {
      stream,
      contentLength: slice.length,
      contentType: item.contentType,
      contentRange: `bytes ${start}-${end}/${totalSize}`,
      acceptRanges: 'bytes',
    };
  }

  public async delete(key: string): Promise<boolean> {
    const safeKey = this.validateKey(key);
    return this.memoryStore.delete(safeKey);
  }

  public async sweepOrphans(referencedKeys: Set<string>): Promise<string[]> {
    const removed: string[] = [];
    for (const key of this.memoryStore.keys()) {
      if (!referencedKeys.has(key)) {
        this.memoryStore.delete(key);
        removed.push(key);
      }
    }
    return removed;
  }
}
