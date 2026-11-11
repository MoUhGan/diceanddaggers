import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { sniffImageType, verifyImageUpload } from './verify-upload.js';

const png = (w = 40, h = 30) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#335' } })
    .png()
    .toBuffer();
const jpeg = () =>
  sharp({ create: { width: 20, height: 20, channels: 3, background: '#a00' } })
    .jpeg()
    .toBuffer();
const webp = () =>
  sharp({ create: { width: 20, height: 20, channels: 4, background: '#0a0f' } })
    .webp()
    .toBuffer();
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('upload verification (T2.25)', () => {
  it('accepts real PNG, JPEG and WebP images and reports their true size and dimensions', async () => {
    for (const [make, mime] of [
      [png, 'image/png'],
      [jpeg, 'image/jpeg'],
      [webp, 'image/webp'],
    ] as const) {
      const b = await make();
      const r = await verifyImageUpload(b, {
        mimeType: mime,
        byteSize: b.byteLength,
        sha256: sha(b),
      });
      expect(r, mime).toMatchObject({
        ok: true,
        mimeType: mime,
        byteSize: b.byteLength,
        sha256: sha(b),
      });
    }
    const r = await verifyImageUpload(await png(40, 30), {
      mimeType: 'image/png',
      byteSize: (await png(40, 30)).byteLength,
    });
    expect(r).toMatchObject({ width: 40, height: 30 });
  });

  it('rejects size, checksum and type mismatches', async () => {
    const b = await png();
    expect(
      await verifyImageUpload(b, { mimeType: 'image/png', byteSize: b.byteLength + 1 }),
    ).toMatchObject({ ok: false });
    expect(
      await verifyImageUpload(b, {
        mimeType: 'image/png',
        byteSize: b.byteLength,
        sha256: 'f'.repeat(64),
      }),
    ).toMatchObject({ ok: false });
    expect(
      await verifyImageUpload(b, { mimeType: 'image/jpeg', byteSize: b.byteLength }),
    ).toMatchObject({
      ok: false,
      reason: 'The file type does not match what was declared.',
    });
  });

  it('rejects files pretending to be images: HTML, SVG, scripts, PDFs', async () => {
    for (const text of [
      '<html><script>alert(1)</script></html>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
      '#!/bin/sh\nrm -rf /',
      '%PDF-1.7\n...',
    ]) {
      const b = new TextEncoder().encode(text);
      const r = await verifyImageUpload(b, { mimeType: 'image/png', byteSize: b.byteLength });
      expect(r, text).toEqual({ ok: false, reason: 'The file is not a PNG, JPEG or WebP image.' });
    }
  });

  it('rejects a valid header with damaged image data', async () => {
    const b = await png(200, 200);
    const truncated = b.subarray(0, Math.floor(b.byteLength / 2));
    const r = await verifyImageUpload(truncated, {
      mimeType: 'image/png',
      byteSize: truncated.byteLength,
    });
    expect(r.ok).toBe(false);
  });

  it('rejects images over the side-length cap', async () => {
    const b = await sharp({ create: { width: 8193, height: 2, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    const r = await verifyImageUpload(b, { mimeType: 'image/png', byteSize: b.byteLength });
    expect(r.ok).toBe(false);
  });

  it('sniffs only the real magic bytes', () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'image/png',
    );
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt '))).toBeNull();
    expect(sniffImageType(new Uint8Array([]))).toBeNull();
  });
});
