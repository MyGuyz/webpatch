import { applyPatch } from '../patcher/index.js';
import { streamApplyPPF } from '../patcher/stream-ppf.js';
import { sha1HexOfBlob } from '../patcher/sha1.js';
import { BigBuffer } from '../patcher/big-buffer.js';
import { pickRandomShopeeLink } from '../lib/shopee-links.js';
import { supportsStreamingSave, createSaveStream } from '../lib/save-file-stream.js';
import { supportsFolderSave, pickSaveFolder, createFolderSaveStream, finishFolderSave } from '../lib/save-folder-stream.js';
import { supportsOpfsPatch, opfsHasRoomFor, clearOpfsOutput, patchIntoOpfs } from '../patcher/opfs-patch.js';
import { sfxConfirm, sfxSuccess, sfxSelect, sfxTick, sfxError, sfxCancel } from '../lib/sfx.js';
import { matchesGame } from '../lib/game-filter.js';
import { gameDiscs, findDiscBySha1 } from '../lib/game-discs.js';

const el = (id) => document.getElementById(id);

/** ไฟล์ที่ใหญ่กว่านี้เสี่ยงแรมไม่พอบนมือถือ จึงเตือนก่อน */
const BIG_FILE_BYTES = 300 * 1024 * 1024;

/**
 * ไฟล์ที่ใหญ่กว่านี้ (ระดับแผ่น PS2 ขึ้นไป) ต้องถือทั้งไฟล์ต้นฉบับ + ไฟล์ผลลัพธ์ไว้ใน
 * หน่วยความจำพร้อมกัน — เตือนเรื่องแรมให้ชัดกว่าข้อความไฟล์ใหญ่ทั่วไป (ดู ADR-016)
 *
 * ใช้ค่าเดียวกันนี้เป็นจุดตัดสินใจ "ต้องใช้ทางสตรีมไหม" ด้วย (ดู useStreamingFor ด้านล่าง)
 * เพราะนอกจากกินแรมเยอะแล้ว ดาวน์โหลดผ่าน Blob URL ปกติ (`URL.createObjectURL` + คลิกลิงก์)
 * ยังเสี่ยงพังตรงๆ ที่ขนาดระดับนี้ด้วย — เจอจริงบน**คอมพิวเตอร์** (ไม่ใช่แค่มือถือ) กับไฟล์ RE4
 * 4.4GB: กดดาวน์โหลด เลือกที่เก็บไฟล์เสร็จ ระบบขึ้น error คล้ายปัญหาเน็ตทันที ทั้งที่ไม่เกี่ยวกับ
 * เน็ตเลย เพราะ Chrome เช็คล่วงหน้าว่าไฟล์ใหญ่เกินจะรองรับดาวน์โหลดผ่าน Blob ได้ไหมแล้วปฏิเสธ
 * ทันทีถ้าไม่ไหว (พังลักษณะนี้เกิดขึ้นกับผู้ใช้หลายคนตรงกัน ไม่ใช่ปัญหาเน็ตของใครคนใดคนหนึ่ง —
 * ดู ADR-018) ทางแก้คือใช้ทางเขียนไฟล์ลงดิสก์ตรงๆ แบบเดียวกับที่ทำให้ Android (ADR-017) แทน
 * ไม่ว่าจะเป็นมือถือหรือคอมพิวเตอร์ก็ตาม ถ้าเบราว์เซอร์รองรับ
 */
const VERY_BIG_FILE_BYTES = 1.5 * 1024 * 1024 * 1024;

/**
 * มือถือส่วนใหญ่มีแรมไม่พอสำหรับไฟล์ใหญ่กว่านี้ (ต้องใช้ ~2 เท่าของขนาดไฟล์ระหว่างแปะ —
 * ดู ADR-016) เจอจริงบน iPhone 13 Pro: พอแรมพุ่งกลางคัน Safari ปิดแท็บทิ้งแล้วเปิดหน้าเว็บ
 * ใหม่ให้เองเงียบๆ (ดูเหมือนเว็บพัง/รีเซ็ตเอง) โดยไม่มีข้อความ error ใดๆ ให้เห็นเลย
 * จึงกันไว้ก่อนด้วยการเตือนชัดๆ แทนที่จะปล่อยให้ไปเจอเองแบบงงๆ — ยังกดลองต่อได้ถ้าอยากเสี่ยง
 * (เผื่อกรณีมือถือ/แท็บเล็ตรุ่นแรงจริงๆ ที่อาจรอดได้)
 */
const MOBILE_UNSAFE_BYTES = 1024 * 1024 * 1024;

/**
 * URL ของไฟล์ผลลัพธ์ (blob) อยู่นอก init() เพราะเว็บนี้เปลี่ยนหน้าแบบ SPA
 * (ดู astro:page-load ด้านล่าง) เอกสารเดิมไม่ได้ถูกทิ้งตอนเปลี่ยนหน้า
 * ถ้าไม่ปล่อยตรงนี้ตอนกลับมาหน้านี้ใหม่ blob เก่าจะค้างกินแรมไปตลอด session
 */
let resultUrl = null;

document.addEventListener('astro:page-load', init);

function init() {
  const picker = el('game-picker');
  if (!picker) return; // หน้านี้ยังไม่มีเกมพร้อมให้แปะ เลยไม่มีฟอร์มให้ผูก

  // อ่านจาก JSON data island แทน window global ตัวแปรธรรมดา — เพราะเว็บนี้เปลี่ยนหน้า
  // แบบ SPA และ window.__GAMES__ ถูกใช้ชื่อซ้ำกันหลายหน้าโดยรูปร่างข้อมูลไม่เหมือนกัน
  // (เช่นหน้านี้ console เป็น object แต่หน้าแจ้งบั๊กเป็น string) ถ้าตั้งค่าผ่าน
  // <script> ธรรมดา บางจังหวะเบราว์เซอร์จะข้ามไม่รันสคริปต์ซ้ำ (เนื้อหาเหมือนที่เคยรันไปแล้ว
  // ในเซสชันนี้) ทำให้ข้อมูลจากอีกหน้าค้างอยู่ — data island เป็นแค่ข้อมูลในหน้า
  // ไม่ใช่สคริปต์ที่ต้อง "รัน" จึงไม่มีปัญหานี้ อ่านค่าปัจจุบันตรงๆ ได้เสมอ
  const data = JSON.parse(el('patch-data')?.textContent ?? '{}');
  const games = data.games ?? [];
  const preselectId = data.preselectId;

  const qInput = picker.querySelector('[data-filter-q]');
  const chips = [...picker.querySelectorAll('[data-filter-console]')];
  const pickItems = [...picker.querySelectorAll('#game-list > [data-game-id]')];
  const pickEmpty = el('game-list-empty');
  const changeBtn = el('game-change');
  const pickFilters = picker.querySelector('[data-filters]');
  const gameInfo = el('game-info');
  const infoCoverImg = el('info-cover-img');
  const infoCoverArt = gameInfo.querySelector('.info__cover-art');
  const stepFile = el('step-file');
  const fileInput = el('source-file');
  const fileSummary = el('file-summary');
  const fileMsgbox = el('file-msgbox');
  const msgboxRetry = el('msgbox-retry');
  const msgboxClose = el('msgbox-close');
  const fileMsgboxZip = el('file-msgbox-zip');
  const msgboxZipRetry = el('msgbox-zip-retry');
  const msgboxZipClose = el('msgbox-zip-close');
  const fileMsgboxMobile = el('file-msgbox-mobile');
  const msgboxMobileSize = el('msgbox-mobile-size');
  const msgboxMobileRetry = el('msgbox-mobile-retry');
  const msgboxMobileClose = el('msgbox-mobile-close');
  const msgboxMobileProceed = el('msgbox-mobile-proceed');
  const fileMsgboxOk = el('file-msgbox-ok');
  const msgboxOkClose = el('msgbox-ok-close');
  const bigFileNote = el('patch-big-file-note');
  const runError = el('patch-run-error');
  const applyBtn = el('apply-btn');
  const progressBox = el('patch-progress');
  const progressLabel = el('patch-progress-label');
  const progressBar = el('patch-progress-bar');
  const progressFill = el('patch-progress-fill');
  const fileCheckProgressBox = el('file-check-progress');
  const fileCheckProgressLabel = el('file-check-progress-label');
  const fileCheckProgressBar = el('file-check-progress-bar');
  const fileCheckProgressFill = el('file-check-progress-fill');
  const patchDoneModal = el('patch-done-modal');
  const patchDoneClose = el('patch-done-close');
  const patchDoneSupportBtn = el('patch-done-support-btn');
  const patchDoneCoverImg = el('patch-done-cover-img');
  const patchDoneCoverArt = patchDoneModal.querySelector('.patch-done__cover-art');
  const patchDoneTitle = el('patch-done-title');
  const patchDoneFilename = el('patch-done-filename');
  const patchDoneStage1Text = el('patch-done-stage1-text');
  const stage1TextDefault = patchDoneStage1Text.textContent;
  const stage1TextStreamed = 'ไฟล์นี้ถูกบันทึกไปยังตำแหน่งที่คุณเลือกไว้ตอนกดแปะแล้วโดยตรง';
  const infoSpecLabel = el('info-spec-label');
  const infoSpec = el('info-spec');
  const infoDiscs = el('info-discs');
  const msgboxErrorTitle = el('msgbox-error-title');
  const msgboxOkDisc = el('msgbox-ok-disc');
  const patchDoneNext = el('patch-done-next');

  if (resultUrl) {
    URL.revokeObjectURL(resultUrl);
    resultUrl = null;
  }

  let selectedGame = null;
  // เกมหลายแผ่น (ADR-021): รายการแผ่นของเกมที่เลือก, แผ่นที่ไฟล์ที่เลือกตรงกับ (รู้จาก SHA1)
  // และแผ่นที่แปะเสร็จแล้วในรอบนี้ (ไว้ติ๊กถูกและชวนแปะแผ่นถัดไป)
  let discs = [];
  let selectedDisc = null;
  const doneDiscs = new Set();
  let sourceFile = null;
  let sourceName = '';
  let resultFilename = '';
  let resultInOpfs = false;

  // ── เลือกเกม ──────────────────────────────────────────────

  // รายชื่อเกมแบบมีปก + ช่องค้นหา + ปุ่มเครื่อง (แทน dropdown 2 ตัวเดิม)
  // เลือกเกมแล้วรายการยุบเหลือเกมที่เลือกใบเดียว + ปุ่ม "เปลี่ยนเกม" ขั้นตอนถัดไปจะได้ขึ้นมาใกล้ๆ
  const filterState = { q: '', console: '' };
  let pickerOpen = true;

  function renderPicker() {
    for (const chip of chips) {
      chip.setAttribute('aria-pressed', String(chip.dataset.filterConsole === filterState.console));
    }
    let shown = 0;
    for (const item of pickItems) {
      const isSelected = String(selectedGame?.id) === item.dataset.gameId;
      item.querySelector('[data-pick]').setAttribute('aria-pressed', String(isSelected));
      const game = games.find((g) => String(g.id) === item.dataset.gameId);
      const show = pickerOpen ? Boolean(game) && matchesGame(game, filterState) : isSelected;
      item.hidden = !show;
      if (show) shown += 1;
    }
    if (pickFilters) pickFilters.hidden = !pickerOpen;
    pickEmpty.hidden = !pickerOpen || shown > 0;
    changeBtn.hidden = pickerOpen || !selectedGame;
  }

  function pickGame(game) {
    showGame(game);
    pickerOpen = !game;
    renderPicker();

    // ใส่เกมที่เลือกลงลิงก์ (/patch?game=13) แบบเดียวกับตัวกรองหน้าแรก คัดลอกลิงก์ไปแชร์
    // หรือกดรีเฟรชแล้วยังอยู่ที่เกมเดิม — replaceState ไม่เพิ่มประวัติ กดย้อนกลับจะไม่วนอยู่หน้านี้
    const url = new URL(location.href);
    if (game) url.searchParams.set('game', String(game.id));
    else url.searchParams.delete('game');
    history.replaceState(history.state, '', url);
  }

  function showGame(game) {
    selectedGame = game;
    discs = game ? gameDiscs(game) : [];
    doneDiscs.clear();
    resetFileState();

    if (game) sfxSelect();

    if (!game) {
      gameInfo.hidden = true;
      stepFile.hidden = true;
      return;
    }

    const isBeta = game.status === 'beta';
    el('info-status').className = `tag ${isBeta ? 'tag--beta' : 'tag--ready'}`;
    el('info-status').textContent = isBeta ? '★ BETA' : '★ READY';
    el('info-console').textContent = game.console?.name ?? '—';
    if (game.cover_url) {
      infoCoverImg.src = game.cover_url;
      infoCoverImg.alt = `ปกเกม ${game.title}`;
      infoCoverImg.hidden = false;
      // ภาพแทนปกยังอยู่ใต้รูป — โหลดช้าหรือโหลดไม่ขึ้นก็เห็นตลับเกมพิกเซลแทนไอคอนรูปแตก
      infoCoverArt.hidden = false;
    } else {
      infoCoverImg.hidden = true;
      infoCoverArt.hidden = false;
    }
    el('info-cover-dl').hidden = !game.cover_url;
    if (game.cover_url) el('info-cover-dl').href = game.cover_url;
    el('info-title').textContent = game.title;
    el('info-desc').textContent = game.description ?? '';

    const parts = [];
    if (game.patch_version) parts.push(`แพตช์ ${game.patch_version}`);
    if (game.patch_format) parts.push(`.${game.patch_format}`);
    if (game.patch_updated_at) parts.push(`อัปเดต ${game.patch_updated_at}`);
    if (game.download_count) parts.push(`📥 แปะไปแล้ว ${game.download_count.toLocaleString('th-TH')} ครั้ง`);
    el('info-version').textContent = parts.join(' · ');

    renderDiscs();

    renderChangelog(game.changelog ?? []);

    gameInfo.hidden = false;
    stepFile.hidden = false;
  }

  /** ไฟล์ต้นฉบับที่ต้องใช้ — เกมแผ่นเดียวโชว์บรรทัดเดียวแบบเดิม เกมหลายแผ่นโชว์เป็นรายการแผ่น */
  function renderDiscs() {
    const multi = discs.length > 1;
    infoSpec.hidden = multi;
    infoDiscs.hidden = !multi;

    if (!multi) {
      infoSpecLabel.textContent = 'ไฟล์เกมต้นฉบับที่ต้องใช้';
      infoSpec.textContent = discs[0]?.source_spec ?? 'ไม่ได้ระบุ';
      return;
    }

    infoSpecLabel.textContent = `เกมนี้มี ${discs.length} แผ่น — แปะทีละแผ่น เลือกไฟล์แผ่นไหนก่อนก็ได้ ระบบรู้เองว่าเป็นแผ่นไหน`;
    infoDiscs.innerHTML = '';
    for (const disc of discs) {
      const done = doneDiscs.has(disc.number);
      const item = document.createElement('li');
      if (done) item.dataset.done = '';

      const mark = document.createElement('span');
      mark.className = 'discs__mark';
      mark.textContent = done ? '✓' : `${disc.number}.`;

      const label = document.createElement('span');
      label.className = 'discs__label';
      label.textContent = done ? `${disc.label} — แปะเสร็จแล้ว` : disc.label;

      const spec = document.createElement('span');
      spec.className = 'discs__spec';
      spec.textContent = disc.source_spec ?? 'ไม่ได้ระบุ';

      item.append(mark, label, spec);
      infoDiscs.appendChild(item);
    }
  }

  function renderChangelog(entries) {
    const box = el('info-changelog');
    const list = el('info-changelog-list');

    if (entries.length === 0) {
      box.hidden = true;
      return;
    }

    list.innerHTML = '';
    for (const entry of entries) {
      const item = document.createElement('div');
      item.className = 'changelog-entry';

      const head = document.createElement('p');
      head.className = 'changelog-entry__head';
      head.textContent = entry.released_at ? `${entry.version} · ${entry.released_at}` : entry.version;

      const body = document.createElement('p');
      body.className = 'changelog-entry__body';
      body.textContent = entry.body;

      item.append(head, body);
      list.appendChild(item);
    }

    box.hidden = false;
  }

  function resetFileState() {
    sourceFile = null;
    selectedDisc = null;
    sourceName = '';
    fileInput.value = '';
    fileSummary.textContent = '';
    showFileStatus('none');
    setApplyPhase('patch');
    bigFileNote.hidden = true;
    runError.hidden = true;
    hideProgress();
    fileCheckProgress.hide();
    closePatchDoneModal();
  }

  /** สลับป๊อปอัปสถานะไฟล์ 4 แบบ (error/zip/mobile-toobig/ok) — โชว์ทีละอันตามผลตรวจไฟล์ล่าสุด */
  function showFileStatus(kind) {
    fileMsgbox.classList.toggle('open', kind === 'error');
    fileMsgboxZip.classList.toggle('open', kind === 'zip');
    fileMsgboxMobile.classList.toggle('open', kind === 'mobile-toobig');
    fileMsgboxOk.classList.toggle('open', kind === 'ok');
  }

  /** ปุ่มเดียวในป๊อปอัป "ไฟล์นี้ใช้ได้" ทำหน้าที่ 2 อย่างสลับกัน:
     ก่อนแปะ = ปุ่มแปะ, แปะเสร็จ = ปุ่มดาวน์โหลด — ไม่ต้องมี 2 ปุ่มค้างพร้อมกัน */
  function setApplyPhase(phase) {
    applyBtn.dataset.phase = phase;
    if (phase === 'patch') {
      applyBtn.textContent = '✨ แปะแพตช์ภาษาไทย';
      applyBtn.disabled = false;
    } else if (phase === 'running') {
      applyBtn.textContent = '⏳ กำลังแปะ...';
      applyBtn.disabled = true;
    } else if (phase === 'download') {
      applyBtn.textContent = '↓ ดาวน์โหลดไฟล์ภาษาไทย';
      applyBtn.disabled = false;
    }
  }

  function closePatchDoneModal() {
    patchDoneModal.classList.remove('open');
    // ผลลัพธ์ใน OPFS อยู่บนดิสก์ ไม่กินแรม — ไม่ revoke ตอนปิดป๊อปอัป เพราะ Chrome ที่ถามที่บันทึก
    // อาจยังรอผู้ใช้เลือกที่เก็บ/ยังอ่านไฟล์อยู่ (จะถูกแทนที่เองตอนแปะรอบถัดไป)
    if (resultUrl && !resultInOpfs) {
      URL.revokeObjectURL(resultUrl);
      resultUrl = null;
    }
  }

  // ── ตรวจไฟล์ต้นฉบับ ────────────────────────────────────────

  async function handleFileChosen() {
    closePatchDoneModal();
    showFileStatus('none');
    setApplyPhase('patch');
    runError.hidden = true;

    const file = fileInput.files?.[0];
    if (!file) {
      resetFileState();
      return;
    }

    sourceName = file.name;
    fileSummary.textContent = `${file.name} · ${formatSize(file.size)}`;

    // เช็คว่าเป็นไฟล์บีบอัดไหมด้วย magic bytes 4 ไบต์แรกพอ — ไม่ต้องอ่านทั้งไฟล์
    // (เดิมอ่านทั้งไฟล์เป็น ArrayBuffer เดียวตรงนี้เลย ซึ่งพังทันทีถ้าไฟล์ใหญ่กว่า ~2GB
    // ก่อนจะทันได้ตรวจอะไรเลยด้วยซ้ำ — ดู ADR-016)
    let header;
    try {
      header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    } catch {
      sfxError();
      alert('อ่านไฟล์ไม่สำเร็จ — ลองปิดแท็บ/โปรแกรมอื่นเพื่อเคลียร์แรมแล้วลองใหม่');
      return;
    }

    if (isZipFile(header, file.name)) {
      sfxError();
      showFileStatus('zip');
      return;
    }

    // เช็คก่อนเสียเวลาแฮช SHA1 ไฟล์หลาย GB บนเครื่องที่ไม่มีทางแปะสำเร็จอยู่แล้ว —
    // ยกเว้นกรณีที่ใช้ทางสตรีมได้ (Android Chrome/Edge + แพตช์ฟอร์แมต PPF — ดู ADR-017)
    // เพราะทางนั้นไม่ต้องถือทั้งไฟล์ไว้ในแรมเลย ไม่เจอปัญหาแรมไม่พอแบบทางเดิม
    if (isMobileDevice() && file.size > MOBILE_UNSAFE_BYTES && !canUseStreamingSave()) {
      sfxError();
      msgboxMobileSize.textContent = formatSize(file.size);
      showFileStatus('mobile-toobig');
      return;
    }

    await validateAndAcceptFile(file);
  }

  /** ตรวจ SHA1 (ถ้าเกมกำหนดไว้) แล้วเข้าสถานะ "ไฟล์นี้ใช้ได้" — แยกออกมาเพราะเรียกได้
     2 ทาง คือไหลต่อจาก handleFileChosen ปกติ หรือกดยืนยันจากป๊อปอัปเตือนเรื่องมือถือ */
  async function validateAndAcceptFile(file) {
    const multi = discs.length > 1;
    msgboxErrorTitle.textContent = multi ? 'ไฟล์นี้ไม่ตรงกับแผ่นไหนของเกมนี้เลย' : 'ไฟล์นี้ไม่ตรงกับที่แพตช์รองรับ';
    let disc = discs[0] ?? null;

    if (discs.some((d) => d.source_sha1)) {
      fileSummary.textContent = `${file.name} · ${formatSize(file.size)} · กำลังตรวจไฟล์...`;
      fileCheckProgress.show('กำลังตรวจไฟล์ต้นฉบับ...', 0);
      await acquireWakeLock(); // ไฟล์ใหญ่แฮชนานหลายนาทีได้ — กันจอดับกลางทางจนหน้าเว็บค้าง

      let actual;
      try {
        actual = await sha1HexOfBlob(file, (loaded, total) => {
          if (loaded < total) {
            const percent = Math.round((loaded / total) * 100);
            fileSummary.textContent = `${file.name} · ${formatSize(file.size)} · กำลังตรวจไฟล์... ${percent}%`;
          }
          fileCheckProgress.update('กำลังตรวจไฟล์ต้นฉบับ...', total ? loaded / total : null);
        });
      } catch {
        sfxError();
        alert('อ่านไฟล์ไม่สำเร็จ — ลองปิดแท็บ/โปรแกรมอื่นเพื่อเคลียร์แรมแล้วลองใหม่');
        fileSummary.textContent = `${file.name} · ${formatSize(file.size)}`;
        return;
      } finally {
        await releaseWakeLock();
        fileCheckProgress.hide();
      }

      fileSummary.textContent = `${file.name} · ${formatSize(file.size)}`;

      // เกมหลายแผ่น: SHA1 บอกเองว่าไฟล์นี้คือแผ่นไหน ผู้เล่นไม่ต้องเลือกแผ่นเอง
      disc = findDiscBySha1(discs, actual);
      if (!disc) {
        sfxError();
        showFileStatus('error');
        return;
      }
    }

    selectedDisc = disc;
    msgboxOkDisc.hidden = !multi;
    msgboxOkDisc.textContent = multi
      ? `ไฟล์นี้คือ ${disc.label}${doneDiscs.has(disc.number) ? ' (แผ่นนี้แปะไปแล้วรอบนี้ แปะซ้ำได้)' : ''}`
      : '';

    sourceFile = file;
    bigFileNote.hidden = file.size <= BIG_FILE_BYTES;
    bigFileNote.textContent = bigFileNoteText(file.size);
    sfxConfirm();
    showFileStatus('ok');
  }

  /** ตัวเลือกทางสตรีม (ADR-017) ใช้ได้ก็ต่อเมื่อเบราว์เซอร์รองรับ File System Access API
     และแพตช์เกมนี้เป็น PPF เท่านั้น (IPS/BPS ยังไม่ได้เขียนทางสตรีมให้ — ไม่จำเป็นเพราะ
     ใช้กับ ROM เล็กเสมอ ไม่เจอปัญหาแรมไม่พอ) */
  function canUseStreamingSave() {
    return selectedGame?.patch_format === 'ppf' && supportsStreamingSave();
  }

  /**
   * ต้องใช้ทางสตรีม (เขียนไฟล์ลงดิสก์ตรงๆ) แทนทาง Blob URL ปกติไหม — มี 2 เหตุผลแยกกัน
   * ที่นำไปสู่ทางเดียวกัน (ดู ADR-017/ADR-018):
   *   1. มือถือ + ไฟล์ใหญ่กว่า MOBILE_UNSAFE_BYTES — กันแรมมือถือไม่พอ (ธรณีประตูต่ำกว่า
   *      เพราะมือถือมีแรมน้อยกว่าคอมพิวเตอร์มาก)
   *   2. อุปกรณ์ไหนก็ได้ + ไฟล์ใหญ่กว่า VERY_BIG_FILE_BYTES — กัน Blob URL ดาวน์โหลดพัง
   *      (เจอจริงบนคอมพิวเตอร์กับไฟล์ 4GB+ — ธรณีประตูสูงกว่าเพราะเป็นเพดานของเบราว์เซอร์เอง
   *      ไม่ใช่เพดานแรมเครื่อง)
   * ไม่ว่าจะเข้าเงื่อนไขไหน ถ้าเบราว์เซอร์ไม่รองรับ (canUseStreamingSave() เป็น false) ก็ใช้
   * ทางเดิมต่อไปเสมอ — ไม่มีทางเลือกอื่น
   */
  function useStreamingFor(fileSize) {
    if (!canUseStreamingSave()) return false;
    if (isMobileDevice() && fileSize > MOBILE_UNSAFE_BYTES) return true;
    return fileSize > VERY_BIG_FILE_BYTES;
  }

  /**
   * คอมพิวเตอร์ (Chrome/Edge) + ไฟล์ใหญ่มาก → เลือกโฟลเดอร์ที่จะเก็บก่อน แล้วแปะเขียนลงไฟล์ใน
   * โฟลเดอร์นั้นตรงๆ (ADR-020) — ทั้งกล่อง Save As แบบไฟล์เดียวและการดาวน์โหลดปกติ ทดสอบแล้วว่า
   * Chrome บันทึกขั้นสุดท้ายพังกับไฟล์หลาย GB มีแต่ทางนี้ที่หน้าเว็บแก้ชื่อไฟล์ซ้ำเองได้
   */
  function useFolderSaveFor(fileSize) {
    return (
      selectedGame?.patch_format === 'ppf' &&
      !isMobileDevice() &&
      fileSize > VERY_BIG_FILE_BYTES &&
      supportsFolderSave()
    );
  }

  /**
   * คอมพิวเตอร์ที่ไม่มี showDirectoryPicker (เช่น Firefox/Safari) + ไฟล์ใหญ่มาก → แปะลง OPFS ให้
   * เสร็จก่อน แล้วค่อยกดดาวน์โหลดแบบปกติ (ADR-019)
   * มือถือยังใช้ทาง showSaveFilePicker() ตาม ADR-017 เหมือนเดิม
   */
  function useOpfsFor(fileSize) {
    return (
      selectedGame?.patch_format === 'ppf' &&
      !isMobileDevice() &&
      fileSize > VERY_BIG_FILE_BYTES &&
      !supportsFolderSave() &&
      supportsOpfsPatch()
    );
  }

  function bigFileNoteText(fileSize) {
    if (useFolderSaveFor(fileSize)) {
      return 'ไฟล์นี้ใหญ่มาก — กดแปะแล้วจะมีกล่องให้เลือกโฟลเดอร์ที่จะเก็บไฟล์ก่อน (เลือกโฟลเดอร์ย่อย เช่น G:\\Games ' +
        'Chrome ไม่ให้เลือกรากไดรฟ์หรือ Downloads/Desktop ตรงๆ) แล้วกด "อนุญาต" ให้เว็บบันทึกไฟล์ลงโฟลเดอร์นั้น ' +
        'ขั้นสุดท้าย Chrome จะตรวจไฟล์อีกรอบ อาจใช้เวลาหลายนาที อย่าเพิ่งปิดแท็บจนขึ้นว่าแปะเสร็จนะครับ';
    }
    if (useOpfsFor(fileSize)) {
      return 'ไฟล์นี้ใหญ่มาก — ระหว่างแปะไม่ต้องพึ่งแรมเยอะ แต่ต้องมีที่ว่างในไดรฟ์ C: อย่างน้อยเท่าขนาดไฟล์เกม ' +
        'แปะเสร็จแล้วกดปุ่มดาวน์โหลดเพื่อเลือกที่เก็บไฟล์ อย่าเพิ่งปิดแท็บจนกว่าจะดาวน์โหลดเสร็จนะครับ';
    }
    if (useStreamingFor(fileSize)) {
      return 'ไฟล์นี้ใหญ่มาก — เบราว์เซอร์รุ่นนี้รองรับการเขียนไฟล์ลงดิสก์ตรงๆ ระหว่างแปะ ไม่ต้องพึ่งแรมเยอะเหมือนปกติ ' +
        'พอกดแปะจะมีกล่องให้เลือกที่เก็บไฟล์ก่อนเริ่ม (คล้าย "Save As") เลือกแล้วรอจนเสร็จได้เลย';
    }
    if (fileSize > VERY_BIG_FILE_BYTES) {
      return 'ไฟล์นี้ใหญ่มาก (ระดับแผ่น PS2 ขึ้นไป) ต้องใช้แรมค่อนข้างเยอะระหว่างแปะ แนะนำปิดแท็บ/โปรแกรมอื่นก่อน และใช้คอมพิวเตอร์ (ไม่ใช่มือถือ) อย่าเพิ่งปิดแท็บระหว่างแปะนะครับ';
    }
    return 'ไฟล์นี้ค่อนข้างใหญ่ อาจใช้เวลาสักพัก อย่าเพิ่งปิดแท็บระหว่างแปะนะครับ';
  }

  // ── แปะแพตช์ ──────────────────────────────────────────────

  async function runPatch() {
    if (!selectedGame || !sourceFile) return;

    sfxConfirm();
    runError.hidden = true;

    // ทาง OPFS ต้องมีที่ว่างพอใส่ไฟล์ผลลัพธ์ทั้งไฟล์ ไม่พอก็ถอยไปทางกล่อง Save As แทน
    // (ลบผลลัพธ์รอบก่อนทิ้งก่อนนับที่ว่าง — ผู้ใช้เริ่มแปะรอบใหม่แล้ว)
    let useOpfs = false;
    if (useOpfsFor(sourceFile.size)) {
      await clearOpfsOutput();
      useOpfs = await opfsHasRoomFor(sourceFile.size);
    }

    // ทางกล่อง Save As: เปิดกล่องก่อนเริ่มทำอะไรทั้งนั้น (ต้องเรียกตอนยังอยู่ในจังหวะ user gesture
    // จากการคลิกปุ่มโดยตรง เรียกทีหลังหลัง await เครือข่ายไปแล้วบางเบราว์เซอร์จะปฏิเสธ) — ผู้ใช้
    // กดยกเลิกได้ ไม่ใช่ error จริง แค่กลับไปหน้าเดิมเงียบๆ
    let folderStream = null;
    if (useFolderSaveFor(sourceFile.size)) {
      try {
        const dir = await pickSaveFolder();
        folderStream = await createFolderSaveStream(dir, thaiFileName(sourceName));
      } catch (error) {
        if (error?.name === 'AbortError') return;
        sfxError();
        runError.hidden = false;
        runError.textContent = `เลือกโฟลเดอร์ที่เก็บไฟล์ไม่สำเร็จ: ${error.message}`;
        return;
      }
    }

    let stream = null;
    if (!folderStream && !useOpfs && useStreamingFor(sourceFile.size)) {
      try {
        stream = await createSaveStream(thaiFileName(sourceName));
      } catch (error) {
        if (error?.name === 'AbortError') return;
        sfxError();
        runError.hidden = false;
        runError.textContent = `เปิดกล่องเลือกที่เก็บไฟล์ไม่สำเร็จ: ${error.message}`;
        return;
      }
    }

    setApplyPhase('running');
    showProgress('กำลังโหลดไฟล์แพตช์...', 0);
    await acquireWakeLock(); // ขั้นตอนนี้ยาวได้หลายนาที — กันจอดับกลางทางจนหน้าเว็บค้าง

    try {
      const discQuery = discs.length > 1 ? `?disc=${selectedDisc?.number ?? 1}` : '';
      const response = await fetch(`/api/patch-file/${selectedGame.id}${discQuery}`);

      if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || `โหลดแพตช์ไม่สำเร็จ (${response.status})`);
      }

      const patchBytes = await readResponseWithProgress(response, (loaded, total) => {
        updateProgress('กำลังโหลดไฟล์แพตช์...', total ? loaded / total : null);
      });

      if (folderStream) {
        // อ่านไฟล์ต้นฉบับทีละก้อนแล้วเขียนผลลัพธ์ลงไฟล์ในโฟลเดอร์ที่เลือกไว้ทันที — ดู ADR-020
        await streamApplyPPF(sourceFile, patchBytes, folderStream.writable, (written, total) => {
          updateProgress('กำลังแปะและบันทึกไฟล์...', total ? written / total : null);
        });
        updateProgress('Chrome กำลังตรวจไฟล์ก่อนบันทึกขั้นสุดท้าย... (ไฟล์ใหญ่อาจใช้เวลาหลายนาที)', null);
        try {
          resultFilename = await finishFolderSave(folderStream, sourceFile.size, (kind, attempt) => {
            updateProgress(
              kind === 'rename'
                ? `กำลังเปลี่ยนชื่อไฟล์เป็น ${folderStream.finalName} (Chrome ตรวจไฟล์อีกรอบ อาจใช้เวลาหลายนาที)...`
                : `Chrome ตั้งชื่อไฟล์ไม่สำเร็จ กำลังลองใหม่ให้อัตโนมัติ (ครั้งที่ ${attempt})...`,
              null,
            );
          });
        } catch (error) {
          error.userMessage = swapRenameFailedMessage(folderStream.writeName);
          throw error;
        }

        hideProgress();
        sfxSuccess();
        setApplyPhase('patch');
        showPatchDoneGuide({ streamed: true });
        if (resultFilename !== folderStream.finalName) {
          patchDoneStage1Text.textContent +=
            ' (Chrome ไม่ยอมตั้งชื่อนามสกุล .iso ให้ — ไฟล์ .bin นี้เนื้อไฟล์เหมือนกันทุกไบต์ PCSX2 นับ .bin กับ .iso เป็นไฟล์ชนิดเดียวกัน เปิดเล่นได้เลย หรือจะเปลี่ยนชื่อเป็น .iso เองก็ได้)';
        }
        return;
      }

      if (useOpfs) {
        // แปะลงไฟล์ใน OPFS ทีละก้อน (ไม่ต้องรวมทั้งไฟล์ไว้ในแรม) ให้เสร็จทั้งไฟล์ก่อน แล้วค่อยให้
        // ผู้ใช้กดดาวน์โหลดไฟล์ที่เสร็จแล้วแบบปกติ — ดู ADR-019
        const result = await patchIntoOpfs(sourceFile, patchBytes, (written, total) => {
          updateProgress('กำลังแปะแพตช์...', total ? written / total : null);
        });
        // เจอจริงในโหมดไม่ระบุตัวตน: OPFS อยู่ในแรมและเล็ก เขียนไม่ครบโดยไม่มี error — ห้ามปล่อย
        // ไฟล์ไม่ครบให้ผู้ใช้ดาวน์โหลดไปเด็ดขาด (PPF ไม่เปลี่ยนขนาดไฟล์ ผลลัพธ์ต้องเท่าต้นฉบับ)
        if (result.size !== sourceFile.size) {
          const error = new Error('opfs size mismatch');
          error.userMessage =
            'เบราว์เซอร์เก็บไฟล์ที่แปะได้ไม่ครบ — ถ้าเปิดหน้าเว็บในโหมดไม่ระบุตัวตน (Incognito) ให้เปิดหน้าต่างปกติแล้วแปะใหม่ ' +
            'หรือถ้าที่ว่างในไดรฟ์ C: เหลือน้อย ลองลบไฟล์ที่ไม่ใช้แล้วกดแปะอีกครั้ง';
          throw error;
        }

        if (resultUrl) URL.revokeObjectURL(resultUrl);
        resultUrl = URL.createObjectURL(result);
        resultFilename = thaiFileName(sourceName);
        resultInOpfs = true;

        hideProgress();
        sfxSuccess();
        setApplyPhase('download');
        return;
      }

      if (stream) {
        // อ่านไฟล์ต้นฉบับทีละก้อนแล้วเขียนผลลัพธ์ลงไฟล์ที่เลือกไว้ทันที ไม่ต้องรวมทั้งไฟล์
        // ไว้ในแรมเลยสักครั้งเดียว (ต่างจากทาง BigBuffer ด้านล่าง) — ดู ADR-017
        await streamApplyPPF(sourceFile, patchBytes, stream.writable, (written, total) => {
          updateProgress('กำลังแปะและบันทึกไฟล์...', total ? written / total : null);
        });

        // เบราว์เซอร์เขียนข้อมูลลงดิสก์จริงตอน close() นี้เอง (ตอน write() ก่อนหน้าแค่คิว
        // ไว้เฉยๆ) — บนมือถือ Android ขั้นนี้ช้าได้หลายวินาทีถึงเป็นนาทีสำหรับไฟล์ใหญ่มาก
        // ถ้าไม่โชว์อะไรเลยจะดูเหมือนค้างที่ 100% ทั้งที่กำลังทำงานอยู่จริง
        updateProgress('กำลังบันทึกไฟล์ลงเครื่อง... (ขั้นตอนนี้อาจใช้เวลาอีกสักครู่)', null);
        try {
          await stream.writable.close();
        } catch (error) {
          // Chrome เขียนผลลัพธ์ลงไฟล์ชั่วคราว "<ชื่อ>.crswap" แล้วค่อยเปลี่ยนชื่อทับไฟล์จริงตอน close()
          // ไฟล์ใหญ่ระดับ 8GB เจอจริงว่าขั้นเปลี่ยนชื่อนี้พัง (InvalidStateError — น่าจะเพราะโปรแกรม
          // สแกนไวรัสยังถือไฟล์อยู่) ทั้งที่เนื้อไฟล์ .crswap ถูกต้องครบแล้ว และ Chrome ไม่ลบทิ้งให้
          // จึงบอกวิธีกู้ไฟล์แทนข้อความ error ภาษาอังกฤษที่ผู้ใช้อ่านไม่รู้เรื่อง
          error.userMessage = swapRenameFailedMessage(stream.handle.name);
          throw error;
        }

        resultFilename = stream.handle.name;
        hideProgress();
        sfxSuccess();
        setApplyPhase('patch'); // บันทึกเสร็จแล้วในตัว ไม่ต้องกดดาวน์โหลดซ้ำ พร้อมแปะไฟล์ถัดไปได้เลย
        showPatchDoneGuide({ streamed: true });
        return;
      }

      // อ่านไฟล์ต้นฉบับทีละก้อนเข้า BigBuffer แทนที่จะอ่านทั้งไฟล์เป็น ArrayBuffer เดียว
      // (ตัวแปะแพตช์ทั้ง 3 รูปแบบรับ BigBuffer ตั้งแต่รองรับไฟล์เกิน ~2GB — ดู ADR-016)
      const sourceBig = await BigBuffer.fromBlob(sourceFile, undefined, (loaded, total) => {
        updateProgress('กำลังเตรียมไฟล์เกมต้นฉบับ...', total ? loaded / total : null);
      });

      // ขั้นตอนคำนวณแปะแพตช์เป็นการคำนวณก้อนเดียวจบในเบราว์เซอร์ ไม่มีจุดให้รายงาน %
      // ระหว่างทางได้ (ต่างจากขั้นโหลดไฟล์ที่รู้ความคืบหน้าจาก stream) จึงโชว์เป็นแถบวิ่งแทน
      updateProgress('กำลังแปะแพตช์...', null);
      await nextFrame();

      const result = applyPatch(sourceBig, patchBytes, selectedGame.patch_format);

      updateProgress('กำลังเตรียมไฟล์ให้ดาวน์โหลด...', null);
      await nextFrame();

      if (resultUrl) URL.revokeObjectURL(resultUrl);
      resultUrl = URL.createObjectURL(result.toBlob());
      resultFilename = thaiFileName(sourceName);
      resultInOpfs = false;

      hideProgress();
      sfxSuccess();
      setApplyPhase('download');
    } catch (error) {
      hideProgress();
      // abort ไม่ใช่ close — ทิ้งไฟล์ครึ่งๆ กลางๆ แทนที่จะบันทึกไฟล์ที่ไม่ครบไว้ให้ผู้ใช้เข้าใจผิด
      if (stream) await stream.writable.abort(error).catch(() => {});
      // ปิดไปแล้วกรณีบันทึกขั้นสุดท้ายพัง abort จะ error เฉยๆ ไม่ลบไฟล์ .crswap ที่ครบแล้ว
      if (folderStream) {
        await folderStream.writable.abort(error).catch(() => {});
        await removeIfEmpty(folderStream.dir, folderStream.writeName);
      }
      if (useOpfs) await clearOpfsOutput();
      if (error?.name === 'QuotaExceededError') {
        error.userMessage =
          'ที่ว่างในเครื่องไม่พอสำหรับแปะไฟล์นี้ — ต้องมีที่ว่างในไดรฟ์ C: อย่างน้อยเท่าขนาดไฟล์เกม ลองลบไฟล์ที่ไม่ใช้แล้วกดแปะใหม่';
      }
      sfxError();
      runError.hidden = false;
      runError.textContent =
        error?.userMessage ??
        `${error?.message ?? 'แปะแพตช์ไม่สำเร็จ'} — ถ้าติดปัญหาซ้ำๆ ช่วยแจ้งบั๊กมาได้ที่หน้าแจ้งบั๊กนะ`;
      setApplyPhase('patch');
    } finally {
      await releaseWakeLock();
    }
  }

  // ── แถบความคืบหน้า ────────────────────────────────────────
  // ใช้ตัวควบคุมเดียวกัน 2 ชุด — ชุดหนึ่งอยู่ในป๊อปอัป "ไฟล์นี้ใช้ได้" (โชว์ตอนกำลังแปะ)
  // อีกชุดอยู่ใต้ช่องเลือกไฟล์เลย (โชว์ตอนกำลังตรวจ SHA1 ก่อนป๊อปอัปนั้นจะเปิดด้วยซ้ำ)

  const patchProgress = makeProgressController(progressBox, progressLabel, progressBar, progressFill);
  const fileCheckProgress = makeProgressController(
    fileCheckProgressBox,
    fileCheckProgressLabel,
    fileCheckProgressBar,
    fileCheckProgressFill
  );

  function showProgress(label, ratio) {
    patchProgress.show(label, ratio);
  }

  function updateProgress(label, ratio) {
    patchProgress.update(label, ratio);
  }

  function hideProgress() {
    patchProgress.hide();
  }

  /**
   * อ่านไฟล์แพตช์จาก response ทีละก้อนพร้อมรายงานความคืบหน้า แทนการรอ response.arrayBuffer()
   * เฉยๆ ที่ไม่มีจุดให้รู้ % ระหว่างทางเลย — เบราว์เซอร์ที่ไม่รองรับ streaming body (หายากมาก)
   * จะได้ผลลัพธ์เหมือนเดิมแค่ไม่มี % ระหว่างทาง
   */
  async function readResponseWithProgress(response, onProgress) {
    const total = Number(response.headers.get('content-length')) || 0;

    if (!response.body) {
      const buffer = await response.arrayBuffer();
      onProgress(buffer.byteLength, total || buffer.byteLength);
      return new Uint8Array(buffer);
    }

    const reader = response.body.getReader();
    const chunks = [];
    let loaded = 0;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(loaded, total);
    }

    const result = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result;
  }

  /** ดาวน์โหลดไฟล์ผลลัพธ์ (ทางเดิม — ยังไม่ได้บันทึกไฟล์ไว้ที่ไหนจนกว่าจะกดปุ่มนี้)
     แล้วเด้งป๊อปอัปคู่มือเปิดเล่นต่อทันที */
  function downloadAndShowGuide() {
    if (!resultUrl || !selectedGame) return;
    sfxTick();

    const link = document.createElement('a');
    link.href = resultUrl;
    link.download = resultFilename;
    link.click();

    showPatchDoneGuide({ streamed: false });
  }

  /**
   * เด้งป๊อปอัปคู่มือเปิดเล่นต่อ — ใช้ร่วมกัน 2 ทาง: ทางเดิม (ดาวน์โหลดผ่านปุ่มแล้วเรียกต่อ)
   * และทางสตรีม (บันทึกเสร็จไปแล้วระหว่างแปะ ไม่มีปุ่มดาวน์โหลดแยก) — ข้อความ STAGE 1
   * ต่างกันตามทางที่ใช้ เพราะทางสตรีมไม่ได้ไปโผล่ที่โฟลเดอร์ Downloads เสมอไป (อยู่ตรงที่
   * ผู้ใช้เลือกไว้เองตอนกดแปะ)
   */
  function showPatchDoneGuide({ streamed }) {
    showFileStatus('none');

    // เกมหลายแผ่น: ติ๊กถูกแผ่นนี้ แล้วบอกว่ายังเหลือแผ่นไหน
    if (selectedDisc && discs.length > 1) {
      doneDiscs.add(selectedDisc.number);
      renderDiscs();
      const left = discs.filter((d) => !doneDiscs.has(d.number));
      patchDoneNext.hidden = false;
      patchDoneNext.textContent = left.length
        ? `✓ ${selectedDisc.label} เสร็จแล้ว — ยังเหลือ ${left.map((d) => d.label).join(', ')} ปิดหน้าต่างนี้แล้วกดเลือกไฟล์แผ่นถัดไปได้เลย`
        : `✓ ครบทั้ง ${discs.length} แผ่นแล้ว! เล่นได้ทั้งเกม`;
    } else {
      patchDoneNext.hidden = true;
    }

    patchDoneStage1Text.textContent = streamed ? stage1TextStreamed : stage1TextDefault;
    patchDoneTitle.textContent =
      selectedDisc && discs.length > 1 ? `${selectedGame.title} — ${selectedDisc.label}` : selectedGame.title;
    patchDoneFilename.textContent = resultFilename;
    if (selectedGame.cover_url) {
      patchDoneCoverImg.src = selectedGame.cover_url;
      patchDoneCoverImg.alt = `ปกเกม ${selectedGame.title}`;
      patchDoneCoverImg.hidden = false;
      patchDoneCoverArt.hidden = false;
    } else {
      patchDoneCoverImg.hidden = true;
      patchDoneCoverArt.hidden = false;
    }

    // ปุ่ม "คลิก = สนับสนุน" สุ่มลิงก์ Shopee ใหม่ทุกครั้งที่แปะแพตช์เสร็จ (แบบเดียวกับ
    // ป๊อปอัปสนับสนุนหลัก — ดู donate.js)
    const shopeeLink = pickRandomShopeeLink();
    if (shopeeLink) patchDoneSupportBtn.href = shopeeLink.url;

    patchDoneModal.classList.add('open');
  }

  // ── เริ่มทำงาน ────────────────────────────────────────────

  // ผลลัพธ์ไฟล์ใหญ่รอบก่อนที่ค้างอยู่ใน OPFS (ไฟล์ละหลาย GB) — ลบเฉพาะที่เก่าแล้ว
  // เผื่อผู้ใช้ยังดาวน์โหลดรอบก่อนไม่เสร็จแล้วเปิดหน้านี้ซ้ำ
  if (supportsOpfsPatch()) clearOpfsOutput({ onlyIfStale: true });

  // รูปปกโหลดไม่ขึ้น (เช่น Supabase ล่ม) → ซ่อนรูปทิ้ง เหลือภาพแทนปกที่อยู่ข้างใต้
  // แทนที่จะโชว์ไอคอนรูปแตกกับข้อความ alt ล้นกรอบ
  for (const img of [infoCoverImg, patchDoneCoverImg]) {
    img.addEventListener('error', () => {
      img.hidden = true;
    });
  }

  qInput?.addEventListener('input', () => {
    filterState.q = qInput.value;
    renderPicker();
  });

  for (const chip of chips) {
    chip.addEventListener('click', () => {
      filterState.console = chip.dataset.filterConsole ?? '';
      renderPicker();
    });
  }

  for (const item of pickItems) {
    item.querySelector('[data-pick]').addEventListener('click', () => {
      if (!pickerOpen) {
        // ตอนยุบอยู่ กดเกมที่เลือกไว้ = อยากเปลี่ยนเกม
        pickerOpen = true;
        renderPicker();
        return;
      }
      pickGame(games.find((g) => String(g.id) === item.dataset.gameId) ?? null);
    });
  }

  changeBtn.addEventListener('click', () => {
    sfxTick();
    pickerOpen = true;
    renderPicker();
    qInput?.focus();
  });

  fileInput.addEventListener('change', handleFileChosen);
  msgboxRetry.addEventListener('click', () => {
    sfxTick();
    resetFileState();
    fileInput.click();
  });
  msgboxClose.addEventListener('click', () => {
    sfxCancel();
    showFileStatus('none');
  });
  msgboxZipRetry.addEventListener('click', () => {
    sfxTick();
    resetFileState();
    fileInput.click();
  });
  msgboxZipClose.addEventListener('click', () => {
    sfxCancel();
    showFileStatus('none');
  });
  msgboxMobileRetry.addEventListener('click', () => {
    sfxTick();
    resetFileState();
    fileInput.click();
  });
  msgboxMobileClose.addEventListener('click', () => {
    sfxCancel();
    showFileStatus('none');
  });
  msgboxMobileProceed.addEventListener('click', () => {
    sfxConfirm();
    showFileStatus('none');
    const file = fileInput.files?.[0];
    if (file) validateAndAcceptFile(file);
  });
  msgboxOkClose.addEventListener('click', () => {
    sfxCancel();
    showFileStatus('none');
  });
  applyBtn.addEventListener('click', () => {
    if (applyBtn.dataset.phase === 'download') {
      downloadAndShowGuide();
    } else {
      runPatch();
    }
  });
  patchDoneClose.addEventListener('click', () => {
    sfxCancel();
    closePatchDoneModal();
  });

  const preselected = preselectId
    ? games.find((g) => String(g.id) === String(preselectId))
    : null;
  if (preselected) pickGame(preselected);
  else renderPicker();
}

// ── ตัวช่วย (ไม่ผูกกับ DOM ต่อหน้า ไม่ต้องอยู่ใน init) ──────────

/** ตรวจไฟล์บีบอัด (.zip/.rar/.7z) — ดักด้วย magic bytes ก่อน (กันกรณีถูกเปลี่ยนนามสกุลไฟล์)
   แล้วเสริมด้วยนามสกุลไฟล์ เพราะ .rar/.7z ตรวจ magic bytes ยากกว่า zip */
function isZipFile(bytes, name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.zip') || lower.endsWith('.rar') || lower.endsWith('.7z')) return true;

  // ลายเซ็นไฟล์ zip: "PK" ตามด้วย 0x03/0x05/0x07 (local file / empty archive / spanned archive)
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

/**
 * ตรวจแบบหยาบๆ ว่าเป็นมือถือไหม (ไม่รวม iPad ที่ Safari ส่ง user agent เป็น "Macintosh"
 * โดยดีไซน์ตั้งแต่ iPadOS 13 — ปล่อยผ่านไปเพราะ iPad ส่วนใหญ่แรมเหลือเฟือกว่าโทรศัพท์มาก)
 * ใช้แค่เตือนก่อนไฟล์ใหญ่ ไม่ใช่ด่านที่ต้องแม่นยำ 100%
 */
function isMobileDevice() {
  return /Android|iPhone|iPod/i.test(navigator.userAgent);
}

function swapRenameFailedMessage(name) {
  return (
    `แปะแพตช์ครบแล้ว แต่เบราว์เซอร์บันทึกไฟล์ขั้นสุดท้ายไม่สำเร็จ — ไฟล์ที่แปะเสร็จยังอยู่ครบในโฟลเดอร์ที่เลือกไว้ ` +
    `ชื่อ "${name}.crswap" (ถ้าลองหลายรอบจะเป็น .1.crswap, .2.crswap ใช้ไฟล์ล่าสุด) ` +
    `ให้เปลี่ยนชื่อไฟล์นั้นเป็น "${name}" ก็เล่นได้เลย (ถ้ามีไฟล์ "${name}" ขนาด 0 ไบต์อยู่ ลบทิ้งก่อน · ` +
    `ถ้ามองไม่เห็นนามสกุล .crswap ให้ติ๊ก "File name extensions" ในเมนู View ของ File Explorer) ` +
    `มักเกิดกับไฟล์ใหญ่มากตอนโปรแกรมสแกนไวรัสกำลังตรวจไฟล์ จะลองกดแปะใหม่อีกรอบก็ได้`
  );
}

/** ลบไฟล์ขนาด 0 ที่ Chrome สร้างจองชื่อไว้ตอนแปะไม่สำเร็จ ไม่ให้ค้างหลอกตาในโฟลเดอร์ผู้ใช้ */
async function removeIfEmpty(dir, name) {
  try {
    const file = await (await dir.getFileHandle(name)).getFile();
    if (file.size === 0) await dir.removeEntry(name);
  } catch {
    // ไม่มีไฟล์แล้ว หรือลบไม่ได้ — ไม่เป็นไร
  }
}

function thaiFileName(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return `${name}_TH`;
  return `${name.slice(0, dot)}_TH${name.slice(dot)}`;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} ไบต์`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** สร้างตัวควบคุมแถบความคืบหน้าจากชุด element (label/bar/fill) — ใช้ซ้ำได้กับแถบหลายจุดในหน้า
   เดียวกันโดยไม่ต้องก็อปโค้ดตรรกะ (% รู้ค่า vs ไม่รู้ค่า) ซ้ำ */
function makeProgressController(box, label, bar, fill) {
  return {
    show(text, ratio) {
      box.hidden = false;
      this.update(text, ratio);
    },
    update(text, ratio) {
      const known = typeof ratio === 'number' && Number.isFinite(ratio);
      bar.classList.toggle('patch-progress__bar--indeterminate', !known);
      fill.style.width = known ? `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%` : '';
      label.textContent = known ? `${text} ${Math.round(ratio * 100)}%` : text;
    },
    hide() {
      box.hidden = true;
    },
  };
}

// ── กันจอดับระหว่างงานที่ใช้เวลานาน (ตรวจ SHA1 / แปะแพตช์ไฟล์ใหญ่) ─────────
//
// เจอจริงบน Android: ระหว่างรอ (ไม่ได้แตะจอ) มือถือจะดับจอเองตามเวลาที่ตั้งไว้ พอเปิดจอ
// กลับมาหน้าเว็บค้าง ต้องรีเฟรชแล้วทำใหม่ทั้งหมด — Screen Wake Lock API กันจอดับอัตโนมัติ
// ระหว่างช่วงที่ยังทำงานอยู่ได้ตรงๆ เบราว์เซอร์ที่ไม่รองรับ (เช่น Firefox บางรุ่น) จะข้ามเงียบๆ
// ไม่ใช่ error ต้องจัดการ เพราะไม่กันจอดับก็แค่กลับไปเสี่ยงเจอปัญหาเดิม ไม่ใช่ฟีเจอร์จำเป็น
let wakeLock = null;
let wakeLockWanted = false;

async function acquireWakeLock() {
  wakeLockWanted = true;
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    wakeLock = null; // เช่นแบตต่ำ/เบราว์เซอร์ปฏิเสธ — ปล่อยผ่าน ไม่ใช่ error ที่ต้องหยุดงานหลัก
  }
}

async function releaseWakeLock() {
  wakeLockWanted = false;
  if (wakeLock) {
    await wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

// wake lock ถูกปล่อยอัตโนมัติทุกครั้งที่แท็บถูกซ่อน (สลับแอป/ล็อกจอ) ตามสเปก — พอกลับมาเห็น
// หน้าเว็บอีกครั้งระหว่างที่งานยังไม่เสร็จ ต้องขอใหม่เอง ไม่งั้นจอจะดับได้อีกรอบถัดไป
document.addEventListener('visibilitychange', () => {
  if (wakeLockWanted && document.visibilityState === 'visible') {
    acquireWakeLock();
  }
});
