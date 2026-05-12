import {
  Virtualizer,
  observeElementOffset,
  observeElementRect,
  elementScroll,
} from '@tanstack/virtual-core';

if (!window.archiveAPI) {
  alert('초기화 오류: preload API(archiveAPI)를 찾을 수 없습니다.');
  throw new Error('archiveAPI is not available on window');
}

// ── 상태 ──────────────────────────────────────────────────────────────────────

const state = {
  archivePath: '',
  entries: [],
  filteredEntries: [],
  selectedEntries: new Set(),
  sortKey: 'name',
  sortDir: 'asc',
};

// ── DOM 참조 ──────────────────────────────────────────────────────────────────

const dom = {
  btnOpen: document.getElementById('btn-open'),
  btnExtractAll: document.getElementById('btn-extract-all'),
  btnNewArchive: document.getElementById('btn-new-archive'),
  btnSettings: document.getElementById('btn-settings'),
  compressLevel: document.getElementById('compress-level'),
  dropOverlay: document.getElementById('drop-overlay'),
  tableWrap: document.getElementById('table-wrap'),
  tableBody: document.getElementById('file-tbody'),
  checkAll: document.getElementById('check-all'),
  progressText: document.getElementById('progress-text'),
  progressPercent: document.getElementById('progress-percent'),
  progressBar: document.getElementById('progress-bar'),
  statusLeft: document.getElementById('status-left'),
  statusCenter: document.getElementById('status-center'),
  statusRight: document.getElementById('status-right'),
  updateBanner: document.getElementById('update-banner'),
};

// ── 유틸 ─────────────────────────────────────────────────────────────────────

function formatBytes(size = 0) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Number(size) || 0;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) { value /= 1024; idx++; }
  return `${value.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString('ko-KR');
}

function sortEntries(entries) {
  const copied = [...entries];
  const dir = state.sortDir === 'asc' ? 1 : -1;
  copied.sort((a, b) => {
    const aVal = a[state.sortKey];
    const bVal = b[state.sortKey];
    if (state.sortKey === 'size' || state.sortKey === 'ratio') {
      return ((Number(aVal) || 0) - (Number(bVal) || 0)) * dir;
    }
    return String(aVal || '').localeCompare(String(bVal || ''), 'ko') * dir;
  });
  return copied;
}

function fileEntries(entries) {
  return entries.filter((e) => !e.isDirectory);
}

// ── 진행률 / 상태바 ───────────────────────────────────────────────────────────

function setProgress({ text = '대기중', percent = 0 }) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  dom.progressText.textContent = text;
  dom.progressPercent.textContent = `${clamped}%`;
  dom.progressBar.style.width = `${clamped}%`;
}

function updateStatus(summary) {
  dom.statusLeft.textContent = `파일 수: ${summary.fileCount || 0}`;
  dom.statusCenter.textContent = `전체 크기: ${summary.totalSizeText || '0 B'}`;
  dom.statusRight.textContent = `압축률: ${summary.ratio || 0}%`;
}

// ── 가상 스크롤 테이블 ────────────────────────────────────────────────────────

let virtualizer = null;
let virtualizerCleanup = null;

function createRow(entry) {
  const checked = state.selectedEntries.has(entry.path);

  const tr = document.createElement('tr');
  tr.className = 'row-file';
  tr.dataset.path = entry.path;

  const tdCheck = document.createElement('td');
  tdCheck.className = 'col-check';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'row-check';
  checkbox.dataset.path = entry.path;
  checkbox.checked = checked;
  tdCheck.appendChild(checkbox);

  const tdName = document.createElement('td');
  tdName.className = 'name-cell';
  tdName.textContent = entry.path;

  const tdSize = document.createElement('td');
  tdSize.textContent = formatBytes(entry.size);

  const tdDate = document.createElement('td');
  tdDate.textContent = formatDate(entry.modifiedAt);

  const tdRatio = document.createElement('td');
  tdRatio.textContent = `${entry.ratio || 0}%`;

  tr.append(tdCheck, tdName, tdSize, tdDate, tdRatio);
  return tr;
}

function createEmptyRow(text = '표시할 파일이 없습니다.') {
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = 5;
  td.className = 'empty';
  td.textContent = text;
  tr.appendChild(td);
  return tr;
}

function renderVirtualRows(rows) {
  if (!virtualizer) return;

  const items = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  dom.tableBody.replaceChildren();

  if (items.length === 0) {
    dom.tableBody.appendChild(createEmptyRow());
    return;
  }

  const topPad = items[0].start;
  const bottomPad = totalSize - items[items.length - 1].end;
  const fragment = document.createDocumentFragment();

  if (topPad > 0) {
    const spacer = document.createElement('tr');
    spacer.style.height = `${topPad}px`;
    fragment.appendChild(spacer);
  }

  for (const item of items) {
    fragment.appendChild(createRow(rows[item.index]));
  }

  if (bottomPad > 0) {
    const spacer = document.createElement('tr');
    spacer.style.height = `${bottomPad}px`;
    fragment.appendChild(spacer);
  }

  dom.tableBody.appendChild(fragment);
}

function renderTable() {
  const rows = sortEntries(fileEntries(state.entries));
  state.filteredEntries = rows;

  // 스크롤 위치 보존 (정렬 변경 시)
  const savedScrollTop = dom.tableWrap.scrollTop;

  // 이전 virtualizer 정리
  if (virtualizerCleanup) { virtualizerCleanup(); virtualizerCleanup = null; }
  virtualizer = null;

  if (rows.length === 0) {
    dom.tableBody.replaceChildren(createEmptyRow());
    return;
  }

  virtualizer = new Virtualizer({
    count: rows.length,
    getScrollElement: () => dom.tableWrap,
    estimateSize: () => 37,
    overscan: 5,
    observeElementOffset,
    observeElementRect,
    scrollToFn: elementScroll,
    onChange: () => renderVirtualRows(rows),
  });

  virtualizerCleanup = virtualizer._didMount();
  virtualizer._willUpdate();

  // 스크롤 위치 복원
  requestAnimationFrame(() => { dom.tableWrap.scrollTop = savedScrollTop; });
}

// ── 업데이트 배너 ─────────────────────────────────────────────────────────────

function showUpdateBanner(message, onConfirm) {
  dom.updateBanner.classList.remove('hidden');
  dom.updateBanner.replaceChildren();

  const text = document.createElement('span');
  text.textContent = message;

  const btn = document.createElement('button');
  btn.className = 'update-btn';
  btn.textContent = '지금 설치';
  btn.addEventListener('click', onConfirm);

  dom.updateBanner.append(text, btn);
}

// ── 압축 목록 로드 ────────────────────────────────────────────────────────────

function applyArchiveData(data) {
  state.archivePath = data.archivePath;
  state.entries = Array.isArray(data.entries) ? data.entries : [];
  state.selectedEntries.clear();
  dom.checkAll.checked = false;
  renderTable();
  updateStatus(data.summary || {});
  setProgress({ text: '대기중', percent: 0 });
}

function toggleAllRows(checked) {
  state.selectedEntries.clear();
  if (checked) {
    for (const entry of state.filteredEntries) state.selectedEntries.add(entry.path);
  }
  renderTable();
}

// ── 이벤트 핸들러 ────────────────────────────────────────────────────────────

async function onOpenArchive() {
  const response = await window.archiveAPI.openArchiveDialog();
  if (!response?.success) return;
  applyArchiveData(response.data);
}

async function onExtract() {
  if (!state.archivePath) { alert('먼저 압축 파일을 열어주세요.'); return; }

  const dirRes = await window.archiveAPI.selectOutputDir();
  if (!dirRes?.success || dirRes.canceled) return;

  setProgress({ text: '처리중', percent: 0 });
  const result = await window.archiveAPI.extractArchive({
    archivePath: state.archivePath,
    outputDir: dirRes.outputDir,
    selectedEntries: Array.from(state.selectedEntries),
  });

  if (result?.success) {
    setProgress({ text: '완료', percent: 100 });
    alert(`압축 해제 완료\n출력 폴더: ${result.outputDir}`);
  } else {
    setProgress({ text: '실패', percent: 0 });
    alert(`압축 해제 실패: ${result?.message || '알 수 없는 오류'}`);
  }
}

async function onCreateArchive(inputPathsFromDrop = null) {
  let inputPaths = inputPathsFromDrop;
  if (!Array.isArray(inputPaths) || inputPaths.length === 0) {
    const selected = await window.archiveAPI.selectInputs();
    if (!selected?.success || selected.canceled) return;
    inputPaths = selected.inputPaths;
  }

  const outDirRes = await window.archiveAPI.selectOutputDir();
  if (!outDirRes?.success || outDirRes.canceled) return;

  const archiveName = prompt('생성할 ZIP 파일 이름을 입력하세요 (확장자 제외).', '새_압축파일');
  if (archiveName === null) return;

  setProgress({ text: '처리중', percent: 25 });
  const result = await window.archiveAPI.createZip({
    inputPaths,
    outputDir: outDirRes.outputDir,
    archiveName: archiveName || '새_압축파일',
    level: dom.compressLevel.value,
  });

  if (result?.success) {
    setProgress({ text: '완료', percent: 100 });
    alert(`압축 생성 완료\n파일: ${result.outputPath}`);
  } else {
    setProgress({ text: '실패', percent: 0 });
    alert(`압축 생성 실패: ${result?.message || '알 수 없는 오류'}`);
  }
}

function onSettings() {
  alert('설정 기능은 추후 업데이트에서 제공됩니다.');
}

function onSortHeader(event) {
  const th = event.target.closest('th[data-sort]');
  if (!th) return;
  const key = th.dataset.sort;
  if (state.sortKey === key) {
    state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    state.sortKey = key;
    state.sortDir = 'asc';
  }
  renderTable();
}

async function onTableClick(event) {
  const checkbox = event.target.closest('.row-check');
  if (checkbox) {
    const filePath = checkbox.dataset.path;
    if (checkbox.checked) state.selectedEntries.add(filePath);
    else state.selectedEntries.delete(filePath);
    return;
  }

  if (event.detail === 2) {
    const row = event.target.closest('tr[data-path]');
    if (!row) return;
    const result = await window.archiveAPI.openEntry({
      archivePath: state.archivePath,
      entryPath: row.dataset.path,
    });
    if (!result?.success) alert(`파일 열기 실패: ${result?.message || '알 수 없는 오류'}`);
  }
}

// ── 드래그 앤 드롭 ────────────────────────────────────────────────────────────

function setupDragAndDrop() {
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    dom.dropOverlay.classList.remove('hidden');
  });

  window.addEventListener('dragleave', (event) => {
    if (event.relatedTarget === null) dom.dropOverlay.classList.add('hidden');
  });

  window.addEventListener('drop', async (event) => {
    event.preventDefault();
    dom.dropOverlay.classList.add('hidden');

    const files = Array.from(event.dataTransfer?.files || []);
    const droppedPaths = files.map((f) => f.path).filter(Boolean);
    if (droppedPaths.length === 0) return;

    const response = await window.archiveAPI.handleDrop(droppedPaths);
    if (!response?.success) { alert(response?.message || '드롭 처리에 실패했습니다.'); return; }

    if (response.mode === 'open') { applyArchiveData(response.data); return; }
    if (response.mode === 'compress') await onCreateArchive(response.data?.inputPaths || []);
  });
}

// ── 이벤트 바인딩 ─────────────────────────────────────────────────────────────

function bindEvents() {
  dom.btnOpen.addEventListener('click', onOpenArchive);
  dom.btnExtractAll.addEventListener('click', onExtract);
  dom.btnNewArchive.addEventListener('click', () => onCreateArchive());
  dom.btnSettings.addEventListener('click', onSettings);
  document.querySelector('#file-table thead').addEventListener('click', onSortHeader);
  dom.tableBody.addEventListener('click', onTableClick);
  dom.checkAll.addEventListener('change', (e) => toggleAllRows(e.target.checked));
}

function bindIpcEvents() {
  window.archiveAPI.onProgress((progress) => {
    const percent = Number(progress?.percent || 0);
    const fileText = progress?.currentFile ? ` (${progress.currentFile})` : '';
    setProgress({ text: `처리중${fileText}`, percent });
  });

  window.archiveAPI.onResult((result) => {
    if (!result || result.success) return;
    console.warn('[renderer] 작업 실패:', result.message);
  });

  window.archiveAPI.onUpdateAvailable((version) => {
    console.log('[renderer] 새 버전 발견:', version);
  });

  window.archiveAPI.onUpdateDownloaded((version) => {
    showUpdateBanner(
      `새 버전 ${version}이 준비되었습니다.`,
      () => window.archiveAPI.installUpdate()
    );
  });
}

// ── 초기화 ────────────────────────────────────────────────────────────────────

function init() {
  try {
    bindEvents();
    bindIpcEvents();
    setupDragAndDrop();
    setProgress({ text: '대기중', percent: 0 });
    console.log('[renderer] 초기화 완료');
  } catch (error) {
    console.error('[renderer] 초기화 실패:', error);
    alert(`초기화 실패: ${error.message}`);
  }
}

init();
