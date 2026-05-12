const path = require('path');
const fs = require('fs');
const os = require('os');
const AdmZip = require('adm-zip');

const { createZipArchive } = require('../src/main/compress');

describe('createZipArchive', () => {
  let tmpDir;
  let inputFile;
  let inputDir;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae_compress_'));
    inputFile = path.join(tmpDir, 'sample.txt');
    inputDir = path.join(tmpDir, 'input_folder');
    fs.writeFileSync(inputFile, '테스트 내용입니다.');
    fs.mkdirSync(inputDir);
    fs.writeFileSync(path.join(inputDir, 'a.txt'), 'A');
    fs.writeFileSync(path.join(inputDir, 'b.txt'), 'B');
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('ZIP 파일 생성', async () => {
    const result = await createZipArchive({
      inputPaths: [inputFile],
      outputDir: tmpDir,
      archiveName: 'test_basic',
    });
    expect(result.success).toBe(true);
    expect(fs.existsSync(result.outputPath)).toBe(true);
  });

  it('출력 파일명 .zip 확장자', async () => {
    const result = await createZipArchive({
      inputPaths: [inputFile],
      outputDir: tmpDir,
      archiveName: 'test_ext',
    });
    expect(result.outputPath.endsWith('.zip')).toBe(true);
  });

  it('압축 레벨 fast 반영', async () => {
    const result = await createZipArchive({
      inputPaths: [inputFile],
      outputDir: tmpDir,
      archiveName: 'test_fast',
      level: 'fast',
    });
    expect(result.level).toBe('빠른 압축');
  });

  it('압축 레벨 max 반영', async () => {
    const result = await createZipArchive({
      inputPaths: [inputFile],
      outputDir: tmpDir,
      archiveName: 'test_max',
      level: 'max',
    });
    expect(result.level).toBe('최대 압축');
  });

  it('ZIP 내부 파일 내용 정상', async () => {
    const result = await createZipArchive({
      inputPaths: [inputFile],
      outputDir: tmpDir,
      archiveName: 'test_content',
    });
    const zip = new AdmZip(result.outputPath);
    const entry = zip.getEntry('sample.txt');
    expect(entry).not.toBeNull();
    expect(entry.getData().toString()).toBe('테스트 내용입니다.');
  });

  it('폴더 압축 — 내부 파일 포함', async () => {
    const result = await createZipArchive({
      inputPaths: [inputDir],
      outputDir: tmpDir,
      archiveName: 'test_folder',
    });
    const zip = new AdmZip(result.outputPath);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names.some((n) => n.includes('a.txt'))).toBe(true);
    expect(names.some((n) => n.includes('b.txt'))).toBe(true);
  });

  it('중복 파일명 자동 번호 부여', async () => {
    const opts = { inputPaths: [inputFile], outputDir: tmpDir, archiveName: 'test_dup' };
    const r1 = await createZipArchive(opts);
    const r2 = await createZipArchive(opts);
    expect(r1.outputPath).not.toBe(r2.outputPath);
    expect(fs.existsSync(r1.outputPath)).toBe(true);
    expect(fs.existsSync(r2.outputPath)).toBe(true);
  });

  it('inputPaths 없으면 에러', async () => {
    await expect(createZipArchive({ inputPaths: [], outputDir: tmpDir }))
      .rejects.toThrow('하나 이상');
  });

  it('outputDir 없으면 에러', async () => {
    await expect(createZipArchive({ inputPaths: [inputFile] }))
      .rejects.toThrow('출력 폴더');
  });

  it('존재하지 않는 inputPath → 에러', async () => {
    await expect(createZipArchive({
      inputPaths: ['/nonexistent/file.txt'],
      outputDir: tmpDir,
    })).rejects.toThrow();
  });
});
