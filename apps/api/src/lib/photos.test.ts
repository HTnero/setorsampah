import { describe, expect, it } from 'vitest';
import { memoryPhotoStore, signRequest } from './photos';

describe('S3 request signing (AWS Signature Version 4)', () => {
  it("matches AWS's published example for GET /test.txt", () => {
    const headers = signRequest({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { range: 'bytes=0-9' },
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      accessKey: 'AKIAIOSFODNN7EXAMPLE',
      secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });
});

describe('memory photo store', () => {
  it('returns what was stored', async () => {
    const store = memoryPhotoStore();
    await store.put('a/b.jpg', Buffer.from('x'), 'image/jpeg');
    expect(await store.get('a/b.jpg')).toEqual({
      body: Buffer.from('x'),
      contentType: 'image/jpeg',
    });
    expect(await store.get('missing')).toBeNull();
  });
});
