import { getSupabase, showMessage, hideMessage } from '../lib/admin-client.js';
import { buildGamePayload, explainSaveError, normalizeVersion } from '../lib/game-form.js';
import { compressImageIfNeeded } from '../lib/compress-image.js';

document.addEventListener('astro:page-load', init);

function init() {
  const form = document.getElementById('game-form');
  if (!form) return;

  const msg = document.getElementById('msg');
  const saveBtn = document.getElementById('save');
  const pageHead = document.getElementById('page-head');

  const coverInput = document.getElementById('cover-input');
  const coverPreview = document.getElementById('cover-preview');
  const coverErr = form.querySelector('[data-err="cover"]');

  const changelogSection = document.getElementById('changelog-section');
  const changelogList = document.getElementById('changelog-list');
  const changelogForm = document.getElementById('changelog-form');
  const changelogMsg = document.getElementById('changelog-msg');

  const discList = document.getElementById('disc-list');
  const discTemplate = document.getElementById('disc-template');
  const discsMulti = document.getElementById('discs-multi');
  const discsHintSingle = document.getElementById('discs-hint-single');
  // เกมที่โหลดมามีช่อง discs ไหม (= รัน migration 0013 แล้ว) — ยังไม่รัน ห้ามส่งช่องนี้ไปตอนบันทึก
  // ไม่งั้นแก้เกมแผ่นเดียวธรรมดาก็บันทึกไม่ได้ (ADR-021)
  let hasDiscsColumn = false;

  const gameId = new URLSearchParams(location.search).get('id');
  const supabase = getSupabase();

  if (!supabase) {
    showMessage(msg, 'ยังไม่ได้ตั้งค่า Supabase — หน้านี้ยังใช้ไม่ได้');
    return;
  }

  start();

  async function start() {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      showMessage(msg, 'ต้องเข้าสู่ระบบก่อน กำลังพากลับไปหน้าเข้าสู่ระบบ...');
      setTimeout(() => location.replace('/admin'), 1500);
      return;
    }

    if (gameId) {
      pageHead.textContent = 'แก้ข้อมูลเกม';
      const loaded = await loadGame();
      if (!loaded) return;
      changelogSection.hidden = false;
      await loadChangelogs();
    }

    form.hidden = false;
  }

  async function loadGame() {
    const { data, error } = await supabase.from('games').select('*').eq('id', gameId).maybeSingle();

    if (error) {
      showMessage(msg, `โหลดข้อมูลเกมไม่สำเร็จ: ${error.message}`);
      return false;
    }
    if (!data) {
      showMessage(msg, 'ไม่พบเกมนี้ — อาจถูกลบไปแล้ว');
      return false;
    }

    for (const [name, value] of Object.entries(data)) {
      const field = form.elements[name];
      if (!field) continue;
      if (field.type === 'checkbox') field.checked = Boolean(value);
      else field.value = value ?? '';
    }

    if (data.cover_url) showCoverPreview(data.cover_url);

    hasDiscsColumn = 'discs' in data;
    if (Array.isArray(data.discs) && data.discs.length > 1) {
      form.elements.disc1_label.value = data.discs[0]?.label ?? '';
      for (const disc of data.discs.slice(1)) addDisc(disc);
      if (location.hash === '#discs') document.getElementById('discs').scrollIntoView({ block: 'start' });
    }
    return true;
  }

  // ── แผ่นเพิ่ม (เกมหลายแผ่น) ─────────────────────────────

  function addDisc(disc = {}) {
    const node = discTemplate.content.firstElementChild.cloneNode(true);
    for (const input of node.querySelectorAll('[data-disc-field]')) {
      input.value = disc[input.dataset.discField] ?? '';
    }
    node.querySelector('[data-disc-remove]').addEventListener('click', () => {
      node.remove();
      renumberDiscs();
    });
    discList.appendChild(node);
    renumberDiscs();
    return node;
  }

  function renumberDiscs() {
    const blocks = [...discList.children];
    blocks.forEach((block, i) => {
      const n = i + 2;
      block.querySelector('[data-disc-title]').textContent = `แผ่น ${n}`;
      block.querySelector('[data-disc-field="label"]').placeholder = `แผ่น ${n}`;
      for (const err of block.querySelectorAll('[data-disc-err]')) {
        err.dataset.err = `disc_${n}_${err.dataset.discErr}`;
      }
    });
    discsMulti.hidden = blocks.length === 0;
    discsHintSingle.hidden = blocks.length > 0;
  }

  function readExtraDiscs() {
    return [...discList.children].map((block) =>
      Object.fromEntries(
        [...block.querySelectorAll('[data-disc-field]')].map((input) => [input.dataset.discField, input.value])
      )
    );
  }

  document.getElementById('disc-add').addEventListener('click', () => {
    addDisc().querySelector('[data-disc-field="label"]').focus();
  });

  // ── ภาพปก ────────────────────────────────────────────────

  function showCoverPreview(url) {
    coverPreview.src = url;
    coverPreview.hidden = false;
  }

  coverInput.addEventListener('change', async () => {
    const file = coverInput.files?.[0];
    if (!file) return;

    coverErr.textContent = '';
    coverInput.disabled = true;

    try {
      const compressed = await compressImageIfNeeded(file);
      const safeName = compressed.name.replace(/[^a-zA-Z0-9.-]/g, '_');
      const path = `${crypto.randomUUID()}-${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from('game-covers')
        .upload(path, compressed, { contentType: compressed.type });
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from('game-covers').getPublicUrl(path);
      form.elements.cover_url.value = data.publicUrl;
      showCoverPreview(data.publicUrl);
    } catch (error) {
      coverErr.textContent = `อัปโหลดไม่สำเร็จ: ${error.message}`;
    } finally {
      coverInput.disabled = false;
      coverInput.value = '';
    }
  });

  // ── บันทึก ────────────────────────────────────────────────

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideMessage(msg);
    clearFieldErrors();

    const values = Object.fromEntries(new FormData(form));
    values.is_published = form.elements.is_published.checked;
    values.extra_discs = readExtraDiscs();

    const result = buildGamePayload(values);
    if (!result.ok) {
      showFieldErrors(result.errors);
      showMessage(msg, 'ยังกรอกไม่ครบ — ดูข้อความสีแดงใต้ช่องที่มีปัญหา');
      return;
    }

    // ยังไม่รัน migration 0013 และเป็นเกมแผ่นเดียว → ไม่ต้องส่งช่อง discs (ไม่มีช่องนี้ในฐานข้อมูล)
    if (result.payload.discs === null && !hasDiscsColumn) delete result.payload.discs;

    saveBtn.disabled = true;
    saveBtn.textContent = 'กำลังบันทึก...';

    const { error } = gameId
      ? await supabase.from('games').update(result.payload).eq('id', gameId)
      : await supabase.from('games').insert(result.payload);

    saveBtn.disabled = false;
    saveBtn.textContent = 'บันทึก';

    if (error) {
      showMessage(msg, explainSaveError(error));
      return;
    }

    location.href = '/admin';
  });

  // ── ประวัติการอัปเดต ──────────────────────────────────────

  async function loadChangelogs() {
    const { data, error } = await supabase
      .from('changelogs')
      .select('id, version, body, released_at')
      .eq('game_id', gameId)
      .order('released_at', { ascending: false });

    if (error) {
      showMessage(changelogMsg, `โหลดประวัติไม่สำเร็จ: ${error.message}`);
      return;
    }

    changelogList.innerHTML = '';
    if (!data || data.length === 0) {
      changelogList.innerHTML = '<p class="muted">ยังไม่มีประวัติการอัปเดต</p>';
      return;
    }

    for (const entry of data) {
      const row = document.createElement('div');
      row.className = 'changelog-entry';

      const text = document.createElement('div');
      const head = document.createElement('p');
      head.className = 'changelog-entry__head';
      head.textContent = entry.released_at ? `${entry.version} · ${entry.released_at}` : entry.version;
      const body = document.createElement('p');
      body.className = 'changelog-entry__body';
      body.textContent = entry.body;
      text.append(head, body);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn--ghost btn--small btn--danger';
      deleteBtn.textContent = 'ลบ';
      deleteBtn.addEventListener('click', () => deleteChangelog(entry.id));

      row.append(text, deleteBtn);
      changelogList.appendChild(row);
    }
  }

  async function deleteChangelog(id) {
    if (!confirm('ลบรายการนี้ทิ้ง?')) return;

    const { error } = await supabase.from('changelogs').delete().eq('id', id);
    if (error) {
      showMessage(changelogMsg, `ลบไม่สำเร็จ: ${error.message}`);
      return;
    }
    await loadChangelogs();
  }

  changelogForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideMessage(changelogMsg);

    const values = Object.fromEntries(new FormData(changelogForm));
    const payload = {
      game_id: Number(gameId),
      version: normalizeVersion(values.version) ?? '',
      body: values.body.trim(),
    };
    if (values.released_at) payload.released_at = values.released_at;

    if (!payload.version || !payload.body) {
      showMessage(changelogMsg, 'ต้องกรอกเวอร์ชันและรายละเอียด');
      return;
    }
    if (!/^v\d+\.\d+$/.test(payload.version)) {
      showMessage(changelogMsg, 'เวอร์ชันต้องเป็นแบบ v1.0, v1.1');
      return;
    }

    const { error } = await supabase.from('changelogs').insert(payload);
    if (error) {
      showMessage(changelogMsg, `เพิ่มไม่สำเร็จ: ${error.message}`);
      return;
    }

    changelogForm.reset();
    await loadChangelogs();
  });

  function clearFieldErrors() {
    for (const e of form.querySelectorAll('[data-err]')) e.textContent = '';
  }

  function showFieldErrors(errors) {
    for (const [field, text] of Object.entries(errors)) {
      const e = form.querySelector(`[data-err="${field}"]`);
      if (e) e.textContent = text;
    }

    // พาไปที่ช่องแรกที่มีปัญหา ไม่ให้ผู้ใช้ต้องไล่หาเองว่าแดงตรงไหน
    const first = form.querySelector('.err:not(:empty)');
    first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}
