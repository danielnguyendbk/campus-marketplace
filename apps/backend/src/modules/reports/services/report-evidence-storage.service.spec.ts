import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  REPORT_EVIDENCE_MAX_BYTES,
  ReportEvidenceStorageService,
} from './report-evidence-storage.service';

const makeFile = (
  originalname: string,
  mimetype: string,
  size: number,
): Express.Multer.File =>
  ({
    originalname,
    mimetype,
    size,
    buffer: Buffer.alloc(Math.min(size, 64), 1),
  }) as Express.Multer.File;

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

  it('rejects > 5 files (400), unsupported MIME types (415), and > 5 MB or empty files (413)', () => {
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

    expect(() =>
      service.validateFiles([makeFile('empty.pdf', 'application/pdf', 0)]),
    ).toThrow(PayloadTooLargeException);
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
