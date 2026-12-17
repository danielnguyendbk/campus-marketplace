import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  REPORT_EVIDENCE_MAX_BYTES,
  ReportEvidenceStorageService,
} from './report-evidence-storage.service';

const MAGIC_PREFIXES: Record<string, number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/webp': [
    ...Buffer.from('RIFF', 'ascii'),
    0x00,
    0x00,
    0x00,
    0x00,
    ...Buffer.from('WEBP', 'ascii'),
  ],
  'application/pdf': [...Buffer.from('%PDF-', 'ascii')],
};

const makeFile = (
  originalname: string,
  mimetype: string,
  size: number,
  buffer?: Buffer,
): Express.Multer.File => {
  const prefix = MAGIC_PREFIXES[mimetype] ?? [];
  const resolvedBuffer =
    buffer ?? Buffer.alloc(Math.max(size, prefix.length), 1);
  if (!buffer) {
    Buffer.from(prefix).copy(resolvedBuffer, 0);
  }

  return {
    originalname,
    mimetype,
    size,
    buffer: resolvedBuffer,
  } as Express.Multer.File;
};

describe('ReportEvidenceStorageService', () => {
  let service: ReportEvidenceStorageService;

  beforeEach(() => {
    service = new ReportEvidenceStorageService();
  });

  it('accepts up to 5 valid JPEG/PNG/WebP/PDF files <= 5 MB and stores keys under report-evidences/{reportId}/', async () => {
    const files = [
      makeFile('proof-1.jpg', 'image/jpeg', 1024),
      makeFile('proof-2.png', 'image/png', 2048),
      makeFile('proof-3.webp', 'image/webp', 512),
      makeFile('receipt.pdf', 'application/pdf', REPORT_EVIDENCE_MAX_BYTES),
    ];

    expect(() => service.validateFiles(files)).not.toThrow();

    const keys = await service.saveEvidences('report-123', files);
    expect(keys).toHaveLength(4);
    expect(keys.every((k) => k.startsWith('report-evidences/report-123/'))).toBe(
      true,
    );
  });

  it('rejects > 5 files (400), unsupported MIME types (415), and > 5 MB files (413)', () => {
    const tooMany = Array.from({ length: 6 }, (_, i) =>
      makeFile(`img-${i}.jpg`, 'image/jpeg', 1024),
    );
    expect(() => service.validateFiles(tooMany)).toThrow(BadRequestException);

    expect(() =>
      service.validateFiles([
        makeFile('archive.zip', 'application/zip', 1024),
      ]),
    ).toThrow(UnsupportedMediaTypeException);

    expect(() =>
      service.validateFiles([
        makeFile('huge.jpg', 'image/jpeg', REPORT_EVIDENCE_MAX_BYTES + 1),
      ]),
    ).toThrow(PayloadTooLargeException);
  });

  it('rejects empty (0 byte) files with 400 VALIDATION_FAILED instead of 413', () => {
    let caught: unknown;
    try {
      service.validateFiles([makeFile('empty.jpg', 'image/jpeg', 0)]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getStatus()).toBe(400);
    expect((caught as BadRequestException).getResponse()).toEqual(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }),
    );

    expect(() =>
      service.validateFiles([makeFile('empty.pdf', 'application/pdf', 0)]),
    ).toThrow(BadRequestException);
  });

  it('rejects MIME spoofing where the buffer content does not match the declared type', () => {
    const spoofedPng = makeFile(
      'evil.png',
      'image/png',
      21,
      Buffer.from('<script>alert(1)</script>', 'utf8'),
    );

    let caught: unknown;
    try {
      service.validateFiles([spoofedPng]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(UnsupportedMediaTypeException);
    expect((caught as UnsupportedMediaTypeException).getStatus()).toBe(415);
    expect((caught as UnsupportedMediaTypeException).getResponse()).toEqual(
      expect.objectContaining({ code: 'UNSUPPORTED_MEDIA_TYPE' }),
    );

    const spoofedJpeg = makeFile(
      'evil.jpg',
      'image/jpeg',
      5,
      Buffer.from('hello', 'utf8'),
    );
    expect(() => service.validateFiles([spoofedJpeg])).toThrow(
      UnsupportedMediaTypeException,
    );

    const spoofedPdf = makeFile(
      'evil.pdf',
      'application/pdf',
      8,
      Buffer.from('PK\x03\x04fake', 'binary'),
    );
    expect(() => service.validateFiles([spoofedPdf])).toThrow(
      UnsupportedMediaTypeException,
    );
  });

  it('deleteEvidence allows report-evidences/ keys and blocks attachments/, posts/, evidences/, and traversal keys', async () => {
    await expect(
      service.deleteEvidence('report-evidences/report-1/abc_proof.pdf'),
    ).resolves.toBe(true);

    await expect(
      service.deleteEvidence('attachments/conv-1/chat.pdf'),
    ).resolves.toBe(false);
    await expect(service.deleteEvidence('posts/post-1/0.jpg')).resolves.toBe(
      false,
    );
    await expect(
      service.deleteEvidence('evidences/user-1/card.jpg'),
    ).resolves.toBe(false);
    await expect(
      service.deleteEvidence('student-cards/user-1/card.jpg'),
    ).resolves.toBe(false);
    await expect(
      service.deleteEvidence('report-evidences/../attachments/x.pdf'),
    ).resolves.toBe(false);
  });

  it('extractEvidenceMetadata exposes safe filenames, MIME types, and admin download URLs without leaking storage keys', () => {
    const metadata = service.extractEvidenceMetadata('rep-123', [
      'report-evidences/rep-123/11111111-2222-4333-8444-555555555555_proof-1.png',
      'report-evidences/rep-123/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_receipt.pdf',
      'report-evidences/rep-123/photo.JPG',
    ]);

    expect(metadata).toEqual([
      {
        index: 0,
        fileName: 'proof-1.png',
        mimeType: 'image/png',
        downloadUrl: '/api/v1/admin/reports/rep-123/evidences/0',
      },
      {
        index: 1,
        fileName: 'receipt.pdf',
        mimeType: 'application/pdf',
        downloadUrl: '/api/v1/admin/reports/rep-123/evidences/1',
      },
      {
        index: 2,
        fileName: 'photo.JPG',
        mimeType: 'image/jpeg',
        downloadUrl: '/api/v1/admin/reports/rep-123/evidences/2',
      },
    ]);
  });

  it('readEvidence blocks cross-report keys and path traversal attempts', async () => {
    await expect(
      service.readEvidence('rep-1', 'report-evidences/rep-2/proof.png'),
    ).resolves.toBeNull();
    await expect(
      service.readEvidence('rep-1', 'report-evidences/rep-1/../rep-2/proof.png'),
    ).resolves.toBeNull();
    await expect(
      service.readEvidence('rep-1', 'attachments/conv-1/chat.pdf'),
    ).resolves.toBeNull();
  });

  it('readEvidence downloads from Supabase private bucket when STORAGE_DRIVER=supabase', async () => {
    const prevDriver = process.env.STORAGE_DRIVER;
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevBucket = process.env.SUPABASE_PRIVATE_BUCKET;
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      }),
    );

    try {
      process.env.STORAGE_DRIVER = 'supabase';
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
      process.env.SUPABASE_PRIVATE_BUCKET = 'campus-private';

      const result = await service.readEvidence(
        'rep-1',
        'report-evidences/rep-1/11111111-2222-4333-8444-555555555555_proof.png',
        0,
      );

      expect(result).toEqual({
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        fileName: 'proof.png',
        mimeType: 'image/png',
      });
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://example.supabase.co/storage/v1/object/campus-private/report-evidences/rep-1/11111111-2222-4333-8444-555555555555_proof.png',
        expect.objectContaining({ method: 'GET' }),
      );
    } finally {
      fetchSpy.mockRestore();
      if (prevDriver === undefined) delete process.env.STORAGE_DRIVER;
      else process.env.STORAGE_DRIVER = prevDriver;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      if (prevBucket === undefined) delete process.env.SUPABASE_PRIVATE_BUCKET;
      else process.env.SUPABASE_PRIVATE_BUCKET = prevBucket;
    }
  });
});
