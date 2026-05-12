const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const Seven = require('node-7z');
const sevenBin = require('7zip-bin');
const iconv = require('iconv-lite');

const SUPPORTED_ARCHIVES = new Set(['.zip', '.7z', '.rar']);
const EFS_FLAG = 0x800; // ZIP UTF-8 flag (bit 11)

function assertPathExists(targetPath) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`경로가 존재하지 않습니다: ${targetPath}`);
  }
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function formatBytes(size = 0) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Number(size) || 0;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(unitIndex === 0 ? 0 : 2)} ${units[unitIndex]}`;
}

function isSupportedArchive(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return SUPPORTED_ARCHIVES.has(ext);
}

function createUniqueOutputDir(filePath, selectedOutputDir) {
  if (selectedOutputDir) {
    ensureDir(selectedOutputDir);
    return selectedOutputDir;
  }
  const parentDir = path.dirname(filePath);
  const baseName = path.basename(filePath, path.extname(filePath));
  let outputDir = path.join(parentDir, `${baseName}_extracted`);
  let count = 1;
  while (fs.existsSync(outputDir)) {
    outputDir = path.join(parentDir, `${baseName}_extracted_${count}`);
    count += 1;
  }
  ensureDir(outputDir);
  return outputDir;
}

function insertEntryToTree(treeRoot, entry) {
  const cleanPath = entry.path.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = cleanPath.split('/').filter(Boolean);
  let current = treeRoot;
  parts.forEach((part, index) => {
    const isLast = index === parts.length - 1;
    const nodePath = parts.slice(0, index + 1).join('/');
    if (!current.childrenMap.has(part)) {
      current.childrenMap.set(part, {
        name: part,
        path: nodePath,
        isDirectory: !isLast || entry.isDirectory,
        size: isLast ? entry.size || 0 : 0,
        compressedSize: isLast ? entry.compressedSize || 0 : 0,
        modifiedAt: entry.modifiedAt || '',
        ratio: isLast ? entry.ratio || 0 : 0,
        childrenMap: new Map(),
      });
    }
    current = current.childrenMap.get(part);
    if (!isLast) current.isDirectory = true;
  });
}

function mapTreeToArray(node) {
  const children = Array.from(node.childrenMap.values()).map((child) => mapTreeToArray(child));
  children.sort((a, b) => {
    if (a.isDirectory === b.isDirectory) return a.name.localeCompare(b.name, 'ko');
    return a.isDirectory ? -1 : 1;
  });
  return {
    name: node.name,
    path: node.path,
    isDirectory: node.isDirectory,
    size: node.size || 0,
    compressedSize: node.compressedSize || 0,
    modifiedAt: node.modifiedAt || '',
    ratio: node.ratio || 0,
    children,
  };
}

// ZIP 엔트리명 디코딩: EFS 플래그 없으면 CP949(Windows 한국어) 시도
function decodeZipEntryName(entry) {
  const isUtf8 = ((entry.header?.flags ?? 0) & EFS_FLAG) !== 0;
  if (isUtf8) return entry.entryName;

  const rawName = entry.rawEntryName;
  if (Buffer.isBuffer(rawName) && rawName.length > 0) {
    try {
      return iconv.decode(rawName, 'cp949');
    } catch {
      // fall through
    }
  }
  return entry.entryName;
}

// 경로 탈출 공격 방지
function safePath(entryName, outputDir) {
  const normalized = path.normalize(entryName).replace(/^(\.\.[\\/])+/, '');
  const resolved = path.resolve(outputDir, normalized);
  if (!resolved.startsWith(path.resolve(outputDir))) {
    throw new Error(`경로 탈출 시도 감지: ${entryName}`);
  }
  return normalized;
}

function listZip(filePath) {
  const zip = new AdmZip(filePath);
  return zip.getEntries().map((entry) => {
    const decodedPath = decodeZipEntryName(entry);
    const size = entry.header?.size || 0;
    const compressedSize = entry.compressedSize || size || 0;
    const ratio = size > 0 ? Math.max(0, Math.round((1 - compressedSize / size) * 100)) : 0;
    return {
      path: decodedPath,
      isDirectory: entry.isDirectory,
      size,
      compressedSize,
      modifiedAt: entry.header?.time ? new Date(entry.header.time).toISOString() : '',
      ratio,
    };
  });
}

async function list7z(filePath) {
  return new Promise((resolve, reject) => {
    const rows = [];
    let current = {};
    const stream = Seven.list(filePath, { technical: true, $bin: sevenBin.path7za });
    stream.on('data', (line) => {
      const text = String(line || '').trim();
      if (!text) {
        if (Object.keys(current).length > 0) { rows.push(current); current = {}; }
        return;
      }
      const sep = text.indexOf(' = ');
      if (sep > 0) {
        current[text.slice(0, sep).trim()] = text.slice(sep + 3).trim();
      }
    });
    stream.on('end', () => {
      if (Object.keys(current).length > 0) rows.push(current);
      const mapped = rows
        .filter((r) => r.Path && r.Path !== filePath)
        .map((r) => {
          const size = Number(r.Size || 0);
          const compressedSize = Number(r.PackedSize || 0);
          const ratio = size > 0 ? Math.max(0, Math.round((1 - compressedSize / size) * 100)) : 0;
          const attr = r.Attributes || '';
          const isDirectory = attr.includes('D') || r.Folder === '+' || /\/$/.test(r.Path);
          return {
            path: String(r.Path).replace(/\\/g, '/'),
            isDirectory,
            size,
            compressedSize,
            modifiedAt: r.Modified ? new Date(r.Modified).toISOString() : '',
            ratio,
          };
        });
      resolve(mapped);
    });
    stream.on('error', reject);
  });
}

// node-unrar-js (WebAssembly): 선택 해제 정상 지원
async function listRar(filePath) {
  const { createExtractorFromFile } = require('node-unrar-js');
  const extractor = await createExtractorFromFile({ filepath: filePath });
  const list = extractor.getFileList();
  const entries = [];
  for (const header of list.fileHeaders) {
    const size = header.unpSize || 0;
    const compressedSize = header.packSize || 0;
    const ratio = size > 0 ? Math.max(0, Math.round((1 - compressedSize / size) * 100)) : 0;
    entries.push({
      path: String(header.name || '').replace(/\\/g, '/'),
      isDirectory: Boolean(header.flags?.directory),
      size,
      compressedSize,
      modifiedAt: header.time ? new Date(header.time).toISOString() : '',
      ratio,
    });
  }
  return entries;
}

function toTree(entries) {
  const root = { name: 'ROOT', path: '', isDirectory: true, childrenMap: new Map() };
  for (const entry of entries) {
    insertEntryToTree(root, entry);
  }
  return Array.from(root.childrenMap.values()).map((child) => mapTreeToArray(child));
}

async function listArchive(filePath) {
  assertPathExists(filePath);
  if (!isSupportedArchive(filePath)) {
    throw new Error('지원하지 않는 압축 포맷입니다. (ZIP, 7z, RAR 지원)');
  }
  const ext = path.extname(filePath).toLowerCase();
  let entries = [];
  if (ext === '.zip') entries = listZip(filePath);
  else if (ext === '.7z') entries = await list7z(filePath);
  else if (ext === '.rar') entries = await listRar(filePath);

  const filesOnly = entries.filter((e) => !e.isDirectory);
  const totalSize = filesOnly.reduce((acc, cur) => acc + (cur.size || 0), 0);
  const totalCompressed = filesOnly.reduce((acc, cur) => acc + (cur.compressedSize || 0), 0);
  const totalRatio = totalSize > 0 ? Math.max(0, Math.round((1 - totalCompressed / totalSize) * 100)) : 0;
  return {
    success: true,
    archivePath: filePath,
    format: ext.replace('.', '').toUpperCase(),
    entries,
    tree: toTree(entries),
    summary: {
      fileCount: filesOnly.length,
      totalSize,
      totalSizeText: formatBytes(totalSize),
      ratio: totalRatio,
    },
  };
}

async function extractZip(filePath, outputDir, selectedEntries = [], onProgress = () => {}) {
  const zip = new AdmZip(filePath);
  const allEntries = zip.getEntries().filter((e) => !e.isDirectory);

  const decodedMap = new Map();
  for (const entry of allEntries) {
    decodedMap.set(entry, decodeZipEntryName(entry));
  }

  const targets = selectedEntries.length > 0
    ? allEntries.filter((entry) => {
        const decoded = decodedMap.get(entry);
        return selectedEntries.includes(decoded) || selectedEntries.includes(entry.entryName);
      })
    : allEntries;

  const total = targets.length || 1;
  let done = 0;

  for (const entry of targets) {
    const decodedName = decodedMap.get(entry);
    const safe = safePath(decodedName, outputDir);
    const entryDir = path.join(outputDir, path.dirname(safe));
    ensureDir(entryDir);
    fs.writeFileSync(path.join(outputDir, safe), entry.getData());
    done += 1;
    onProgress({ current: done, total, percent: Math.round((done / total) * 100), currentFile: decodedName });
  }
}

async function extract7z(filePath, outputDir, selectedEntries = [], onProgress = () => {}) {
  await new Promise((resolve, reject) => {
    const stream = Seven.extractFull(filePath, outputDir, {
      recursive: true,
      $cherryPick: selectedEntries.length > 0 ? selectedEntries : undefined,
      $bin: sevenBin.path7za,
    });
    stream.on('progress', (progress) => {
      onProgress({
        current: 0,
        total: 0,
        percent: Math.max(0, Math.min(100, Math.round(Number(progress?.percent || 0)))),
        currentFile: '',
      });
    });
    stream.on('end', () => { onProgress({ current: 1, total: 1, percent: 100, currentFile: '' }); resolve(); });
    stream.on('error', reject);
  });
}

// node-unrar-js: 선택 파일 해제 정상 동작
async function extractRar(filePath, outputDir, selectedEntries = [], onProgress = () => {}) {
  const { createExtractorFromFile } = require('node-unrar-js');

  // 전체 파일 수 파악 (진행률 계산용)
  const listExtractor = await createExtractorFromFile({ filepath: filePath });
  const list = listExtractor.getFileList();
  const allFileHeaders = [...list.fileHeaders].filter((h) => !h.flags?.directory);
  const targetHeaders = selectedEntries.length > 0
    ? allFileHeaders.filter((h) => selectedEntries.includes(String(h.name || '').replace(/\\/g, '/')))
    : allFileHeaders;
  const total = targetHeaders.length || 1;

  const extractor = await createExtractorFromFile({ filepath: filePath, targetPath: outputDir });
  const extracted = extractor.extract({
    files: selectedEntries.length > 0 ? selectedEntries : undefined,
  });

  let done = 0;
  for (const file of extracted.files) {
    if (!file.fileHeader.flags?.directory) {
      done += 1;
      onProgress({
        current: done,
        total,
        percent: Math.round((done / total) * 100),
        currentFile: file.fileHeader.name || '',
      });
    }
  }
  onProgress({ current: total, total, percent: 100, currentFile: '' });
}

async function extractArchive(filePath, outputDir, selectedEntries = [], onProgress = () => {}) {
  assertPathExists(filePath);
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_ARCHIVES.has(ext)) {
    throw new Error('지원하지 않는 압축 포맷입니다. (ZIP, 7z, RAR 지원)');
  }
  const finalOutputDir = createUniqueOutputDir(filePath, outputDir);
  if (ext === '.zip') await extractZip(filePath, finalOutputDir, selectedEntries, onProgress);
  else if (ext === '.7z') await extract7z(filePath, finalOutputDir, selectedEntries, onProgress);
  else if (ext === '.rar') await extractRar(filePath, finalOutputDir, selectedEntries, onProgress);
  return {
    success: true,
    status: '완료',
    message: selectedEntries.length > 0 ? '선택 파일 압축 해제가 완료되었습니다.' : '전체 압축 해제가 완료되었습니다.',
    archivePath: filePath,
    outputDir: finalOutputDir,
  };
}

async function extractSingleToTemp(filePath, entryPath) {
  const tempBase = path.join(os.tmpdir(), 'blue-egg-preview');
  ensureDir(tempBase);
  const archiveName = path.basename(filePath, path.extname(filePath));
  const targetDir = path.join(tempBase, `${archiveName}_${Date.now()}`);
  ensureDir(targetDir);
  const normalizedEntry = entryPath.replace(/\\/g, '/');
  await extractArchive(filePath, targetDir, [normalizedEntry]);
  return { success: true, extractedPath: path.join(targetDir, normalizedEntry) };
}

module.exports = {
  listArchive,
  extractArchive,
  extractSingleToTemp,
  isSupportedArchive,
};
