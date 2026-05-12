const path = require('path');
const fs = require('fs');
const os = require('os');
const { zipSync } = require('fflate');

const { listArchive, extractArchive, isSupportedArchive } = require('../src/main/extract');

// ─── isSupportedArchive ──────────────────────────────────────────────────────

describe('isSupportedArchive', () => {
  it.each([
    ['/file.zip', true],
    ['/file.ZIP', true],
    ['/file.7z', true],
    ['/file.rar', true],
    ['/file.exe', false],
    ['/file.tar', false],
    ['/file.tar.gz', false],
    ['/file', false],
  ])('%s → %s', (input, expected) => {
    expect(isSupportedArchive(input)).toBe(expected);
  });
});

// ─── listArchive (ZIP) ───────────────────────────────────────────────────────

describe('listArchive — ZIP', () => {
  let fixturePath;

  beforeAll(() => {
    fixturePath = path.join(os.tmpdir(), `archive_test_${Date.now()}.zip`);
    const zipped = zipSync({
      'hello.txt': Buffer.from('Hello World'),
      'folder/nested.txt': Buffer.from('Nested content'),
    });
    fs.writeFileSync(fixturePath, zipped);
  });

  afterAll(() => {
    if (fs.existsSync(fixturePath)) fs.unlinkSync(fixturePath);
  });

  it('success: true 반환', async () => {
    const result = await listArchive(fixturePath);
    expect(result.success).toBe(true);
  });

  it('format이 ZIP', async () => {
    const result = await listArchive(fixturePath);
    expect(result.format).toBe('ZIP');
  });

  it('파일 수 2개', async () => {
    const result = await listArchive(fixturePath);
    expect(result.summary.fileCount).toBe(2);
  });

  it('entries 배열 반환', async () => {
    const result = await listArchive(fixturePath);
    expect(Array.isArray(result.entries)).toBe(true);
    expect(result.entries.length).toBeGreaterThan(0);
  });

  it('tree 구조 생성', async () => {
    const result = await listArchive(fixturePath);
    expect(Array.isArray(result.tree)).toBe(true);
  });

  it('archivePath 포함', async () => {
    const result = await listArchive(fixturePath);
    expect(result.archivePath).toBe(fixturePath);
  });
});

// ─── listArchive 에러 처리 ───────────────────────────────────────────────────

describe('listArchive — 에러 처리', () => {
  it('존재하지 않는 파일 → 에러', async () => {
    await expect(listArchive('/nonexistent/path/file.zip')).rejects.toThrow();
  });

  it('미지원 형식 → 에러', async () => {
    const tmpPath = path.join(os.tmpdir(), `unsupported_${Date.now()}.exe`);
    fs.writeFileSync(tmpPath, 'dummy');
    try {
      await expect(listArchive(tmpPath)).rejects.toThrow('지원하지 않는');
    } finally {
      fs.unlinkSync(tmpPath);
    }
  });
});

// ─── extractArchive (ZIP) ────────────────────────────────────────────────────

describe('extractArchive — ZIP', () => {
  let fixturePath;
  let outputDir;

  beforeAll(() => {
    fixturePath = path.join(os.tmpdir(), `extract_test_${Date.now()}.zip`);
    outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae_extract_'));

    const zipped = zipSync({
      'file_a.txt': Buffer.from('Content A'),
      'sub/file_b.txt': Buffer.from('Content B'),
    });
    fs.writeFileSync(fixturePath, zipped);
  });

  afterAll(() => {
    if (fs.existsSync(fixturePath)) fs.unlinkSync(fixturePath);
    if (fs.existsSync(outputDir)) fs.rmSync(outputDir, { recursive: true, force: true });
  });

  it('전체 해제 성공', async () => {
    const result = await extractArchive(fixturePath, outputDir, []);
    expect(result.success).toBe(true);
    expect(result.status).toBe('완료');
  });

  it('해제된 파일 실제 존재', async () => {
    const result = await extractArchive(fixturePath, outputDir, []);
    expect(fs.existsSync(path.join(result.outputDir, 'file_a.txt'))).toBe(true);
    expect(fs.existsSync(path.join(result.outputDir, 'sub', 'file_b.txt'))).toBe(true);
  });

  it('선택 파일만 해제', async () => {
    const selectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae_select_'));
    try {
      const result = await extractArchive(fixturePath, selectDir, ['file_a.txt']);
      expect(fs.existsSync(path.join(result.outputDir, 'file_a.txt'))).toBe(true);
      expect(fs.existsSync(path.join(result.outputDir, 'sub', 'file_b.txt'))).toBe(false);
    } finally {
      fs.rmSync(selectDir, { recursive: true, force: true });
    }
  });

  it('progress 콜백 호출', async () => {
    const progressCalls = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae_prog_'));
    try {
      await extractArchive(fixturePath, dir, [], (p) => progressCalls.push(p));
      expect(progressCalls.length).toBeGreaterThan(0);
      expect(progressCalls[progressCalls.length - 1].percent).toBe(100);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
