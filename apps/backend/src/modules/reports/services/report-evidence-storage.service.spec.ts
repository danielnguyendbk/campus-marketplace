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
});
