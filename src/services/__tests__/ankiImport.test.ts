import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db/database';
import { importAnkiPackage } from '../ankiPackageService';

// 実 Anki エクスポート相当の .apkg フィクスチャ（base64）
// - schema11: collection.anki2（col JSON 形式、media JSON）
// - schema18: collection.anki21b（zstd 圧縮 DB、protobuf media、
//   メディアファイルも zstd 圧縮、fields/templates/decks 等に
//   Anki 独自照合順序 unicase と部分インデックスを含む実 DDL）
// schema18 は修正前、fields テーブルへのクエリで
// sql.js が「no query solution」を投げてインポート全体が失敗していた。
const SCHEMA11_APKG_B64 = [
  'UEsDBBQAAAAIALxcnl1Yy3rSIQQAAABgAAAQAAAAY29sbGVjdGlvbi5hbmtpMu2a32/bVBTH7TRunYyQVn2I+rJdjIQ2iKo608QW',
  'fmhbKaJiEoJ14mHrg7FvQlQ7zmwnNFh5SFepgiHxwI8XeABN8IIYTExIoD7ufeIP4GVRYfCC+AvGvXa2xs31KELTNOn7qXPinGOf',
  'c88515XuTc6+fqYRUFJzPccIyFFpWpJl6SQhkiRNDl93UdgrO/JZlv6dSWm+816B35zXpcevFy4f+CZ/hZ0CAAAAAIBHhZYyVZqb',
  'k/vPBcZbNq17Rof6sZxcfGPp1MoSWTl1+swSiXXkcNtvkkYzoHXqkaYbkGbbtsvEbVgCbdBt0TH1kQ0lG4W8RKOQHu3Ybj2WSiJk',
  'rCOHR3y3vIZjeF2yRrtlYgqDigdIDX98KOU8iWh0bMEttuEHy0JLzTAD1xMl3HAEUVLqcGl1YqpUKslbc1EdTMOz/EhkE1WIVOlF',
  'aAqLYAm1rifQDmvguPsvpjCfMrnYpu30IlsiW0rpUwvs0ZafGsE2Wj4VmIlNa4GoHOIhucLiDWPUbKMuCmEZgUECuh6MzPOnMlF/',
  'N5+J+sv01I/ERKK/kSq9v/U2syQcl4kj7K6wg8Nhp/SR57LHd822xnQ+U6a6Nv22I2rhfyjUsjxVmp2VN7vxg+Da7MgkHwLXvs//',
  'AU/UXfGE9k3BYIeZdKhoyllBd98Php0+OU23WRvro2tRe6zaFjXXxpWi+8f7d4SvzeXClsQOAAAAAAAAAAAPns2OPC1lFUVWVXVm',
  'a7nvzszQs39L8uWbO28P5YGwF2r6swsxOju0Kgm1hsXeEuoy0ZqGQ5laO234DVNjCr4DwxQL7NT0fW6a5/tEYY8b+RKeqc6H9+57',
  '2XObATe5Hne/0CuTcMSpubZr03ur3L/Tsvf4WGT+iT7ihJ1drDkBt4VhFKEXhTfuKblnpuutsniJVCviVCsjqS7a7rt0JFV9N1Vx',
  'jitsHXy/FMnSeuAZ+0n0bmRRniY3VnmsvckmLCxl3t2RNEdSe4nWjLYdaImqVMQToJKcABfaxys1nUnjBK1WL7SPHT12PP6ksYDs',
  'j6//M8W6VLzKBAAAAAAAAAAAAP4PJ69t3/nk9+pjUknJqoVzRVUt8B9qVPjWztqffKsnDE29Wv3t++u93qB/deeDT3e+/Xpn+8NB',
  '/7tXKq8dun3l89s//rD+auTmROxm7s3S0I0eufmDu+Hf8evEaLVsemiw8f5g46NB/2PyfMOpE98zX9Aiy3yrWddejE7j9f9XUvEm',
  'EwAAAAAAAAAAAHh4PMmX/X9ps5KiqFlVVXPqkAJf+Ps/c+n+wpf/T0dXPjG8UmZk5NzulT/tXpnJWAdzN5To9//FWxI7AAAAAAAA',
  'AAAA8MhSurZ957NfSV5S+H5AJpPjewDvfDlxMJ+7UfyCr/+l6Yc9RgAAAAAAAAAAADxI/gFQSwMEFAAAAAgAvFyeXbmbnFQUAAAA',
  'EgAAAAUAAABtZWRpYatWMlCyUlBKLCjISdUryEtXqgUAUEsDBBQAAAAIALxcnl1XSoT/DgAAAAwAAAABAAAAMOsM8HPn5ZLiSkvM',
  'TgUAUEsBAhQDFAAAAAgAvFyeXVjLetIhBAAAAGAAABAAAAAAAAAAAAAAAKCBAAAAAGNvbGxlY3Rpb24uYW5raTJQSwECFAMUAAAA',
  'CAC8XJ5duZucVBQAAAASAAAABQAAAAAAAAAAAAAAgAFPBAAAbWVkaWFQSwECFAMUAAAACAC8XJ5dV0qE/w4AAAAMAAAAAQAAAAAA',
  'AAAAAAAAgAGGBAAAMFBLBQYAAAAAAwADAKAAAACzBAAAAAA=',
].join('');

const SCHEMA18_ANKI21B_APKG_B64 = [
  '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',
  'SwUGAAAAAAQABADRAAAAmwoAAAAA',
].join('');

function fixture(name: string, b64: string) {
  const buf = Buffer.from(b64, 'base64');
  return {
    name,
    arrayBuffer: async () =>
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
  };
}

async function clearAll() {
  await Promise.all([
    db.decks.clear(),
    db.notes.clear(),
    db.cards.clear(),
    db.revlogs.clear(),
    db.media.clear(),
    db.backups.clear(),
  ]);
}

describe('実 Anki 形式 .apkg インポート', () => {
  beforeEach(clearAll);

  it('schema11（collection.anki2）が取り込める', async () => {
    const s = await importAnkiPackage(fixture('schema11.apkg', SCHEMA11_APKG_B64));
    expect(s.notesCreated).toBe(2);
    expect(s.cardsCreated).toBe(2);
    expect(s.mediaImported).toBe(1);
    expect(s.failures).toHaveLength(0);
  });

  it('schema18（collection.anki21b / unicase 照合）が「no query solution」にならず取り込める', async () => {
    const s = await importAnkiPackage(
      fixture('schema18-anki21b.apkg', SCHEMA18_ANKI21B_APKG_B64),
    );
    expect(s.notesCreated).toBe(2);
    expect(s.cardsCreated).toBe(3);
    expect(s.mediaImported).toBe(2);
    expect(s.revlogsImported).toBe(1);
    expect(s.fsrsDirectlyImported).toBe(1);
    expect(s.failures).toHaveLength(0);

    // zstd 圧縮メディアが展開されて保存されている
    const png = await db.media.where('filename').equals('apple.png').first();
    expect(png).toBeDefined();
    expect(png!.size).toBe(21);
    const pngBytes = new Uint8Array(await png!.blob.arrayBuffer());
    expect(Array.from(pngBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // 双方向ノートタイプが判定されている
    const notes = await db.notes.toArray();
    expect(notes.some((n) => n.noteType === 'bidirectional')).toBe(true);
  });

  it('.colpkg でも同じ内容が取り込める', async () => {
    const s = await importAnkiPackage(
      fixture('schema18.colpkg', SCHEMA18_ANKI21B_APKG_B64),
    );
    expect(s.format).toBe('colpkg');
    expect(s.notesCreated).toBe(2);
  });

  it('壊れたファイルでは日本語のエラーになる', async () => {
    await expect(
      importAnkiPackage({
        name: 'broken.apkg',
        arrayBuffer: async () => new TextEncoder().encode('not a zip').buffer as ArrayBuffer,
      }),
    ).rejects.toThrow(/ZIP/);
  });
});
