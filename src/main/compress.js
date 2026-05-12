const fs = require('fs');
const path = require('path');
const { zipSync } = require('fflate');

function assertExists(targetPath) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`대상 경로를 찾을 수 없습니다: ${targetPath}`);
  }
}

// fast=1, normal=6, max=9 (fflate 실제 압축 레벨)
const LEVEL_MAP = { fast: 1, normal: 6, max: 9 };

function createOutputZipPath(baseDir, preferredName) {
  const safeName = (preferredName || '새_압축파일').replace(/\.zip$/i, '');
  let outputPath = path.join(baseDir, `${safeName}.zip`);
  let index = 1;
  while (fs.existsSync(outputPath)) {
    outputPath = path.join(baseDir, `${safeName}_${index}.zip`);
    index += 1;
  }
  return outputPath;
}

function collectFiles(targetPath, zipKey, level, result) {
  const stat = fs.statSync(targetPath);
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(targetPath)) {
      collectFiles(
        path.join(targetPath, entry),
        `${zipKey}/${entry}`,
        level,
        result
      );
    }
  } else {
    result[zipKey] = [fs.readFileSync(targetPath), { level }];
  }
}

async function createZipArchive(options) {
  const {
    inputPaths = [],
    outputDir,
    archiveName = '새_압축파일',
    level = 'normal',
  } = options || {};

  if (!Array.isArray(inputPaths) || inputPaths.length === 0) {
    throw new Error('압축할 파일 또는 폴더를 하나 이상 선택해야 합니다.');
  }
  if (!outputDir) {
    throw new Error('출력 폴더가 지정되지 않았습니다.');
  }

  assertExists(outputDir);

  const compressionLevel = LEVEL_MAP[level] ?? 6;
  const outputPath = createOutputZipPath(outputDir, archiveName);
  const files = {};

  for (const targetPath of inputPaths) {
    assertExists(targetPath);
    collectFiles(targetPath, path.basename(targetPath), compressionLevel, files);
  }

  const zipped = zipSync(files);
  fs.writeFileSync(outputPath, zipped);

  const levelLabel = { fast: '빠른 압축', normal: '표준 압축', max: '최대 압축' }[level] || '표준 압축';
  return {
    success: true,
    status: '완료',
    message: 'ZIP 생성이 완료되었습니다.',
    outputPath,
    level: levelLabel,
  };
}

module.exports = { createZipArchive };
