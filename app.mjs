import { decrypt, encrypt } from './codec.mjs';
import { fontPath, github, maxPacket, statePath } from './github.mjs';
import { decodePairing, forgetDevice, readDevice, readImage, rememberDevice } from './device.mjs';
import { project, rowOrder, targetFields } from './mobile-model.mjs';
import { inspectionCsv, maxCsvRows } from './inspection-csv.mjs';

const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const lockButton = document.querySelector('#lock');
const syncStatus = document.querySelector('#sync-status');
const cacheKey = 'inspection.snapshot.v1';
const draftsKey = 'inspection.drafts.v1';
const fontKey = 'inspection.font.v1';
const fa = new Intl.NumberFormat('fa-IR');
const faDigits = value => String(value).replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
const labels = { archive: 'آرشیو', outputs: 'خروجی برنامه' };
const groups = { 1: 'خروجی‌های رسانه‌ای', 2: 'خروجی‌های مالی', 3: 'سایر خروجی‌ها' };
const empty = { programs: [], items: [], catalog: [], units: [], owners: [], receipts: [] };
let data = empty;
let confirmed = empty;
let resolveId = id => id;
const changes = new Map();
let access;
let drafts = [];
let kind = 'outputs';
let search = '';
let onlyMissing = false;
let toastTimer;
let etag;
let running;
let renderLatest;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

function el(tag, text = '', classes = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = classes;
  return node;
}

function wrap(classes, ...children) {
  const node = el('div', '', classes);
  node.append(...children);
  return node;
}

function button(text, action, style = '') {
  const control = el('button', text, style);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function notify(text) {
  notice.hidden = false;
  notice.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notice.hidden = true; }, 6500);
}

function screen(...children) {
  renderLatest = undefined;
  app.replaceChildren(wrap('stack', ...children));
  window.scrollTo(0, 0);
}

function heading(title, back) {
  return wrap('line', el('h1', title), ...(back ? [button('بازگشت', back)] : []));
}

function input(label, value = '', options = {}) {
  const control = el(options.multiline ? 'textarea' : 'input');
  if (!options.multiline) control.type = options.type ?? 'text';
  control.value = value;
  if (options.max) control.maxLength = options.max;
  if (options.dir) control.dir = options.dir;
  if (options.placeholder) control.placeholder = options.placeholder;
  control.required = options.required ?? false;
  const field = el('label', label);
  field.append(control);
  return { field, control };
}

function select(label, options, selected = '', placeholder = 'انتخاب کنید') {
  const control = el('select');
  const blank = el('option', placeholder);
  blank.value = '';
  control.append(blank);
  for (const entry of options) {
    const option = el('option', entry.title);
    option.value = entry.value;
    control.append(option);
  }
  control.required = true;
  control.value = options.some(entry => entry.value === selected) ? selected : '';
  const field = el('label', label);
  field.append(control);
  return { field, control };
}

function check(label, checked = false) {
  const control = el('input');
  control.type = 'checkbox';
  control.checked = checked;
  const field = el('label', '', 'check');
  field.append(control, el('span', label));
  return { field, control };
}

function formScreen(title, back, fields, submit, caption = 'ذخیره در صف') {
  const form = el('form', '', 'panel');
  const save = el('button', caption, 'primary');
  const titleBar = heading(title, back);
  const backButton = titleBar.querySelector('button');
  form.append(...fields, save);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    if (backButton) backButton.disabled = true;
    try { await submit(); }
    catch (error) { notify(error.message || 'ذخیره انجام نشد.'); }
    finally {
      save.disabled = false;
      if (backButton) backButton.disabled = false;
    }
  });
  screen(titleBar, form);
}

function getDrafts() {
  const raw = JSON.parse(localStorage.getItem(draftsKey) ?? '[]');
  return Array.isArray(raw) ? raw : [];
}

function saveDrafts(updated) {
  localStorage.setItem(draftsKey, JSON.stringify(updated));
  drafts = updated;
  if (confirmed !== empty) ({ data, resolve: resolveId } = project(confirmed, drafts, changes));
}

async function acceptState(packet, session) {
  const snapshot = await decrypt(packet, session.key);
  if (snapshot.v !== 1 || !Array.isArray(snapshot.programs) || !Array.isArray(snapshot.items)) throw new Error('فایل بازرسی معتبر نیست.');
  if (session !== access) return false;
  confirmed = snapshot;
  const receipts = new Map((snapshot.receipts ?? []).map(receipt => [receipt.id, receipt]));
  saveDrafts(drafts.map(draft => {
    const receipt = receipts.get(draft.id);
    if (!receipt) return draft;
    return receipt.state === 'received'
      ? { ...draft, received: true }
      : { ...draft, state: receipt.state, recordId: receipt.recordId };
  }));
  return true;
}

async function loadFont(session) {
  async function apply(packet) {
    const { faces } = await decrypt(packet, session.key);
    if (!Array.isArray(faces) || faces.length !== 2) throw new Error('Invalid font package');
    const fonts = await Promise.all(faces.map((face, index) => new FontFace('B Nazanin',
      Uint8Array.from(atob(face), byte => byte.charCodeAt(0)), { weight: index ? '700' : '400' }).load()));
    if (session !== access) return;
    for (const font of fonts) document.fonts.add(font);
    document.documentElement.classList.add('nazanin');
  }
  try {
    const cached = localStorage.getItem(fontKey);
    if (cached) { await apply(cached); return; }
  } catch { /* Try the private repository for a valid font package. */ }
  try {
    const response = await github(session.token, fontPath, { accept: 'application/vnd.github.raw+json' });
    if (!response.ok) return;
    const packet = (await response.text()).trim();
    await apply(packet);
    if (session === access) localStorage.setItem(fontKey, packet);
  } catch { /* The system font remains available when the package cannot be loaded. */ }
}

function login() {
  lockButton.hidden = true;
  syncStatus.textContent = '';
  async function pair(device) {
    await rememberDevice(device);
    etag = undefined;
    await openApp();
  }
  const image = el('input');
  image.type = 'file';
  image.accept = 'image/*';
  image.setAttribute('capture', 'environment');
  image.hidden = true;
  const scan = button('اسکن کد اتصال', () => image.click(), 'primary');
  image.addEventListener('change', async () => {
    const file = image.files[0];
    image.value = '';
    if (!file) return;
    scan.disabled = true;
    try {
      await pair(await readImage(file));
    } catch (error) {
      notify(error.message || 'اتصال گوشی انجام نشد.');
    } finally { scan.disabled = false; }
  });
  screen(wrap('login panel stack', el('h1', 'اتصال گوشی'),
    el('p', 'برای اتصال اولیه، کد را وارد کنید یا QR روی لپ‌تاپ را اسکن کنید.'),
    button('وارد کردن کد اتصال', () => {
      const field = input('کد اتصال', '', { type: 'password', dir: 'ltr', required: true, max: 506 });
      field.control.autocomplete = 'off';
      formScreen('وارد کردن کد اتصال', login, [field.field], () => pair(decodePairing(field.control.value)), 'اتصال گوشی');
    }, 'primary'),
    scan, image));
}

function botLink() {
  const link = el('a', 'باز کردن بازوی بازرسی');
  link.href = 'https://ble.ir/check_ghaembot';
  return link;
}

function programFor(change) {
  if (!change) return;
  if (change.op === 'createProgram') return resolveId(change.id);
  if (change.body.program) return resolveId(change.body.program);
  const item = data.items.find(row => row.id === resolveId(change.body.item));
  return item ? resolveId(item.program) : resolveId(changes.get(change.body.item)?.body.program);
}

function unsentFor(program) {
  return drafts.filter(draft => !draft.sent && !draft.received && draftState(draft) === 'pending' &&
    programFor(changes.get(draft.id)) === program.id);
}

async function prepareCsv(program) {
  const session = access;
  const pending = unsentFor(program);
  if (!pending.length) return notify('برای این برنامه تغییرِ آمادهٔ ارسال وجود ندارد.');
  if (pending.length > maxCsvRows) return notify('برای یک فایل، تعداد تغییرات بیش از حد مجاز است.');
  const manifest = await encrypt({ title: program.title, who: session.who }, session.key);
  const packets = await Promise.all(pending.map(draft => {
    const change = changes.get(draft.id);
    return change.who ? draft.packet : encrypt({ ...change, who: session.who }, session.key);
  }));
  if (session !== access) return;
  const name = 'inspection-' + crypto.randomUUID() + '.csv';
  const file = new File([inspectionCsv(manifest, packets)], name, { type: 'text/csv' });
  const download = button('ذخیرهٔ CSV', () => {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    markExported();
    notify('فایل ذخیره شد. آن را در گفت‌وگوی خصوصی بازوی بازرسی بفرستید.');
  });
  const ids = new Set(pending.map(draft => draft.id));
  function markExported() {
    saveDrafts(getDrafts().map(draft => ids.has(draft.id) ? { ...draft, exported: true } : draft));
  }
  const actions = wrap('actions', download);
  if (navigator.canShare?.({ files: [file] })) actions.prepend(button('اشتراک‌گذاری CSV', async () => {
    try {
      await navigator.share({ files: [file] });
      markExported();
      notify('دریافت فایل را از پاسخ بازوی بازرسی در بله بررسی کنید.');
    } catch (error) {
      if (error.name !== 'AbortError') notify('فایل را ذخیره کنید و به بازوی بازرسی بفرستید.');
    }
  }, 'primary'));
  screen(heading('ارسال CSV', () => programView(program)),
    wrap('panel stack', el('h2', program.title), el('p', fa.format(pending.length) + ' تغییر آمادهٔ ارسال'),
      el('p', 'فایل را در گفت‌وگوی خصوصی بازوی بازرسی بفرستید.'), actions, botLink()));
}

async function synchronize() {
  if (!access || running) return running;
  const session = access;
  running = (async () => {
    try {
      const response = await github(session.token, statePath, { accept: 'application/vnd.github.raw+json', etag });
      if (session !== access) return;
      if (response.ok) {
        const packet = (await response.text()).trim();
        if (!await acceptState(packet, session)) return;
        etag = response.headers.get('etag') ?? undefined;
        try { localStorage.setItem(cacheKey, packet); } catch { /* Keep rendering the fetched data. */ }
        if (renderLatest) renderLatest();
        else if (app.querySelector('.loading')) home();
      } else if (response.status !== 304) {
        throw new Error(String(response.status));
      }
      if (session === access) {
        const updated = new Date(confirmed.generated);
        syncStatus.textContent = Number.isFinite(updated.getTime()) ? 'دادهٔ اکسل · ' +
          new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(updated) : 'همگام‌سازی انجام شد';
        if (renderLatest === outbox) outbox();
      }
    } catch (error) {
      if (session !== access) return;
      const denied = ['401', '403', '404'].includes(error.message);
      syncStatus.textContent = denied ? 'اتصال نیازمند بررسی است' : 'همگام‌سازی در انتظار اتصال';
      if (app.querySelector('.loading')) {
        screen(wrap('panel stack loading', el('h1', 'اطلاعات بازرسی در دسترس نیست'),
          el('p', denied ? 'برای تعویض مجوز، خروج را بزنید و کد تازهٔ اتصال را اسکن کنید.' : 'بعد از وصل شدن اینترنت دوباره تلاش کنید.'),
          button('تلاش دوباره', synchronize), botLink()));
      }
    }
  })();
  try { await running; } finally { running = undefined; }
}

async function openApp() {
  try { access = await readDevice(); } catch { access = undefined; }
  if (!access) return login();
  lockButton.hidden = false;
  syncStatus.textContent = 'در حال اتصال';
  drafts = getDrafts();
  const session = access;
  await Promise.all(drafts.filter(draft => !draft.state || draft.state === 'pending').map(async draft => {
    try { changes.set(draft.id, await decrypt(draft.packet, session.key)); }
    catch { /* A draft from a different pairing stays encrypted. */ }
  }));
  if (session !== access) return;
  void loadFont(session);
  const previous = localStorage.getItem(cacheKey);
  if (previous) {
    try { await acceptState(previous, access); } catch { /* A new launch may use a new key. */ }
  }
  if (data === empty) screen(wrap('panel loading', el('p', 'در حال دریافت برنامه‌ها…')));
  else home();
  await synchronize();
}

function programItems(id) {
  return data.items.filter(item => item.program === id);
}

function isComplete(items) {
  return items.length > 0 && items.every(item => item.links.length > 0);
}

function badge(complete) {
  return el('span', complete ? '✓ کامل' : '× ناقص', 'badge' + (complete ? '' : ' missing'));
}

function draftState(draft) {
  return draft.state ?? 'pending';
}

function pendingButton() {
  const pending = drafts.filter(draft => draftState(draft) === 'pending').length;
  return button('تغییرات ' + fa.format(pending), outbox);
}

function home() {
  const complete = data.programs.filter(program => isComplete(programItems(program.id))).length;
  const totals = wrap('summary', ...[
    ['برنامه‌ها', data.programs.length], ['کامل', complete], ['ناقص', data.programs.length - complete],
  ].map(([label, count]) => wrap('', el('strong', fa.format(count)), el('span', label))));
  const find = input('جست‌وجوی برنامه', search, { type: 'search', placeholder: 'نام برنامه یا واحد' });
  const missing = check('فقط برنامه‌های ناقص', onlyMissing);
  const list = wrap('stack');
  const normalize = text => text.replaceAll('ي', 'ی').replaceAll('ك', 'ک').replace(/\s+/g, ' ').trim();
  function renderRows() {
    search = find.control.value;
    onlyMissing = missing.control.checked;
    const filtered = [...data.programs].sort((a, b) => b.date.localeCompare(a.date) || rowOrder(b) - rowOrder(a))
      .filter(program => (!onlyMissing || !isComplete(programItems(program.id))) &&
        normalize([program.title, ...program.units].join(' ')).includes(normalize(search)));
    list.replaceChildren(...filtered.map(program => {
      const row = button('', () => programView(program), 'row');
      row.append(wrap('', el('strong', program.title), el('small', [faDigits(program.date), ...program.units].join(' · ')),
        ...(program.after ? [el('small', 'تغییر در صف ثبت')] : [])),
        badge(isComplete(programItems(program.id))));
      return row;
    }));
    if (!filtered.length) list.append(el('p', 'برنامه‌ای برای نمایش پیدا نشد.', 'empty'));
  }
  find.control.addEventListener('input', renderRows);
  missing.control.addEventListener('change', renderRows);
  renderRows();
  const sync = button('تازه‌سازی', synchronize);
  screen(heading('پیگیری برنامه‌ها'), totals,
    wrap('actions', button('ثبت برنامه', () => programForm(), 'primary'), pendingButton(), sync),
    wrap('stack panel', find.field, missing.field, list));
  renderLatest = () => {
    if (document.activeElement === find.control) renderRows();
    else home();
  };
}

function categoryTypes(section) {
  const types = data.catalog.filter(type => type.kind === section);
  if (section === 'outputs') return types.sort((a, b) => (a.group || 3) - (b.group || 3));
  const order = new Map([['عکس', 1], ['فیلم', 2], ['صوت', 3]]);
  return types.sort((a, b) => (order.get(a.title) ?? 4) - (order.get(b.title) ?? 4));
}

function orderedItems(program, section) {
  const order = categoryTypes(section).map(type => type.id);
  const rows = programItems(program).filter(item => item.kind === section);
  return rows.sort((a, b) => {
    const rank = name => order.includes(name) ? order.indexOf(name) : order.length;
    return rank(a.category) - rank(b.category) || rowOrder(a) - rowOrder(b);
  });
}

function itemTitle(item) {
  const name = categoryTypes(item.kind).find(type => type.id === item.category)?.title ?? item.category;
  if (item.kind === 'archive') return [name, item.detail].filter(Boolean).join(' / ');
  const matches = data.items.filter(row => row.program === item.program && row.kind === item.kind && row.category === item.category)
    .sort((a, b) => rowOrder(a) - rowOrder(b));
  return matches.length > 1 ? name + ' ' + fa.format(matches.findIndex(row => row.id === item.id) + 1) : name;
}

function programView(program) {
  program = data.programs.find(row => row.id === resolveId(program.id));
  if (!program) return home();
  const tabs = wrap('tabs', ...Object.keys(labels).map(section => {
    const control = button(labels[section], () => { kind = section; programView(program); });
    control.setAttribute('aria-pressed', String(section === kind));
    return control;
  }));
  const items = orderedItems(program.id, kind);
  const unread = items.filter(item => !item.links.length).length;
  const list = wrap('stack');
  for (const item of items) {
    const row = button('', () => itemView(program, item), 'row');
    row.append(wrap('', el('strong', itemTitle(item)), el('small', item.owner || 'بدون مسئول'),
      ...(item.after ? [el('small', 'تغییر در صف ثبت')] : [])), badge(item.links.length > 0));
    list.append(row);
  }
  if (!items.length) list.append(el('p', 'موردی ثبت نشده است.', 'empty'));
  const unsent = unsentFor(program).length;
  screen(heading(program.title, home),
    wrap('stack program-meta', el('p', [faDigits(program.date), ...program.units, program.place].filter(Boolean).join(' · ')),
      ...(program.notes ? [el('p', program.notes, 'inline')] : []),
      wrap('actions', button('ویرایش', () => programForm(program)), button('گزارش متنی', () => report(program)))),
    tabs, wrap('line', el('h2', fa.format(unread) + ' مورد ناقص'),
      button(kind === 'archive' ? 'افزودن آرشیو' : 'افزودن خروجی', () => itemForm(program), 'primary')),
    list, wrap('line program-footer', pendingButton(),
      ...(unsent ? [button('ارسال CSV · ' + fa.format(unsent), () =>
        prepareCsv(program).catch(error => notify(error.message)), 'primary')] : [])));
  renderLatest = () => programView(program);
}

function validLink(value) {
  try {
    const target = new URL(value);
    return /^https?:\/\//i.test(value) && target.hostname && !target.username && !target.password && !/[\s\\]/u.test(value);
  } catch { return false; }
}

function linkNode(url) {
  if (!validLink(url)) return el('span', url, 'inline');
  const link = el('a', url, 'inline');
  link.dir = 'ltr';
  link.href = url;
  link.rel = 'noopener noreferrer';
  link.target = '_blank';
  return link;
}

function itemView(program, item) {
  const itemId = resolveId(item.id);
  item = data.items.find(row => row.id === itemId);
  if (!item) return programView(program);
  const kindLabel = item.kind === 'archive' ? 'نوع آرشیو و توضیح تجهیز' : 'نوع خروجی و توضیحات';
  screen(heading(itemTitle(item), () => programView(program)),
    wrap('panel stack', wrap('line', el('p', item.owner ? 'مسئول · ' + item.owner : 'بدون مسئول'), badge(item.links.length > 0)),
      ...(item.notes ? [el('p', item.notes, 'inline')] : []),
      wrap('actions', button('تغییر مسئول', () => ownerForm(program, item)),
        button('ویرایش ' + kindLabel, () => itemForm(program, item)))),
    wrap('panel stack', wrap('line', el('h2', 'لینک‌های پیام یا فایل'),
      button('افزودن لینک', () => linkForm(program, item), 'primary')),
      ...(item.links.length ? item.links.map((url, index) => wrap('link-row',
        linkNode(url), button('ویرایش لینک ' + fa.format(index + 1), () => linkForm(program, item, url))))
        : [el('p', 'هنوز لینکی ثبت نشده است.')])),
    pendingButton());
  renderLatest = () => itemView(program, item);
}

function linkForm(program, item, previousLink) {
  const link = input('لینک پیام یا فایل', previousLink, { type: 'url', dir: 'ltr', required: true, max: 1800 });
  const editing = previousLink !== undefined;
  formScreen(editing ? 'ویرایش لینک' : 'افزودن لینک', () => itemView(program, item), [link.field], async () => {
    const value = link.control.value.trim();
    if (editing && value === previousLink) return itemView(program, item);
    if (!validLink(value)) throw new Error('لینک مستقیم با http یا https وارد کنید.');
    if (item.links.includes(value)) throw new Error('این لینک قبلاً ثبت شده است.');
    await queue(editing ? 'replaceLink' : 'addLink', itemTitle(item), {
      ...targetFields('item', item), link: value, ...(editing ? { previousLink } : {}),
    });
    itemView(program, item);
  });
}

function ownerForm(program, item) {
  const owner = select('مسئول', data.owners.map(name => ({ title: name, value: name })), item.owner);
  formScreen('تغییر مسئول', () => itemView(program, item), [owner.field], async () => {
    if (owner.control.value === item.owner) return itemView(program, item);
    await queue('assignOwner', itemTitle(item), { ...targetFields('item', item), owner: owner.control.value });
    itemView(program, item);
  });
}

function today() {
  const parts = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts();
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('/');
}

function programForm(program) {
  const title = input('نام برنامه', program?.title, { required: true, max: 150 });
  const date = input('تاریخ شمسی', program?.date ?? today(), { dir: 'ltr', required: true, max: 10 });
  const place = input('محل برگزاری', program?.place, { max: 120 });
  const notes = input('توضیحات، مثلاً نام مداح یا سخنران', program?.notes, { multiline: true, max: 600 });
  const units = el('fieldset');
  units.append(el('legend', 'واحدها'));
  const unitChoices = data.units.map(name => [name, check(name, program?.units.includes(name))]);
  units.append(...unitChoices.map(([, control]) => control.field));
  formScreen(program ? 'ویرایش برنامه' : 'ثبت برنامه', program ? () => programView(program) : home,
    [title.field, date.field, units, place.field, notes.field], async () => {
      const value = date.control.value.trim();
      if (!/^[0-9۰-۹٠-٩]{4}\/[0-9۰-۹٠-٩]{1,2}\/[0-9۰-۹٠-٩]{1,2}$/.test(value)) throw new Error('تاریخ شمسی را به شکل ۱۴۰۵/۱۰/۰۹ وارد کنید.');
      const body = {
        title: title.control.value.trim(), date: value,
        units: unitChoices.filter(([, field]) => field.control.checked).map(([name]) => name),
        place: place.control.value, notes: notes.control.value,
      };
      if (!body.title) throw new Error('نام برنامه را وارد کنید.');
      if (program) Object.assign(body, targetFields('program', program));
      const id = await queue(program ? 'editProgram' : 'createProgram', body.title, body);
      programView(program ?? { id });
    });
}

function itemForm(program, item, lastOwner = '') {
  const section = item?.kind ?? kind;
  const typeLabel = section === 'archive' ? 'نوع آرشیو' : 'نوع خروجی';
  const type = select(typeLabel, categoryTypes(section).map(row => ({ title: row.title, value: row.id })), item?.category);
  if (section === 'outputs') {
    for (const [group, label] of Object.entries(groups)) {
      const optgroup = el('optgroup');
      optgroup.label = label;
      for (const entry of categoryTypes(section).filter(row => row.group === Number(group))) {
        const option = [...type.control.options].find(node => node.value === entry.id);
        if (option) optgroup.append(option);
      }
      if (optgroup.children.length) type.control.append(optgroup);
    }
    type.control.value = item?.category ?? '';
  }
  const detail = input('توضیح تجهیز', item?.detail, { max: 120 });
  const owner = select('مسئول', data.owners.map(name => ({ title: name, value: name })), lastOwner);
  const notes = input('توضیحات داخلی (اختیاری)', item?.notes, { max: 600, multiline: true });
  const another = check('ثبت خروجی دیگری از همین نوع');
  const fields = [type.field, ...(!item ? [owner.field] : []),
    ...(section === 'archive' ? [detail.field] : [notes.field, another.field])];
  const back = item ? () => itemView(program, item) : () => programView(program);
  formScreen(item ? 'ویرایش ' + typeLabel : 'افزودن ' + labels[section], back, fields, async () => {
    const category = type.control.value;
    const body = {
      kind: section, category, detail: section === 'archive' ? detail.control.value : '',
      notes: notes.control.value, allowAnother: another.control.checked,
    };
    if (item) Object.assign(body, targetFields('item', item));
    else Object.assign(body, targetFields('program', program), { owner: owner.control.value });
    await queue(item ? 'editItem' : 'addItem', type.control.selectedOptions[0].textContent + ' · ' + program.title, body);
    if (item) itemView(program, item);
    else itemForm(program, undefined, owner.control.value);
  }, item ? 'ذخیره' : 'ذخیره و ثبت بعدی');
}

function report(program, section = kind) {
  program = data.programs.find(row => row.id === resolveId(program.id));
  if (!program) return home();
  const title = section === 'archive' ? 'گزارش بازرسی آرشیو' : 'گزارش بازرسی خروجی برنامه‌ها';
  const tabs = wrap('tabs', ...Object.keys(labels).map(option => {
    const control = button(labels[option], () => report(program, option));
    control.setAttribute('aria-pressed', String(option === section));
    return control;
  }));
  const time = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  const lines = [title, 'تاریخ و ساعت گزارش ' + faDigits(today()) + '  ' + time,
    'عنوان برنامه: ' + program.title, 'تاریخ برنامه: ' + faDigits(program.date)];
  if (program.units.length) lines.push('واحد: ' + program.units.map(unit => '#' + unit.trim().replace(/\s+/g, '_')).join(' '));
  if (program.place) lines.push('محل: ' + program.place);
  if (program.notes) lines.push('توضیحات: ' + program.notes);
  let previous = '';
  const items = orderedItems(program.id, section);
  for (const item of items) {
    const type = categoryTypes(section).find(entry => entry.id === item.category);
    const group = section === 'archive' ? ({ 'عکس': 'عکس‌ها', 'فیلم': 'فیلم‌ها', 'صوت': 'صوت‌ها' }[type?.title] ?? type?.title)
      : groups[type?.group] ?? '';
    if (group && group !== previous) lines.push('', group);
    previous = group;
    lines.push((item.links.length ? '✅ ' : '❌ ') + itemTitle(item), ...item.links);
  }
  if (!items.length) lines.push('', 'موردی ثبت نشده است.');
  const preview = el('pre', lines.join('\n'), 'report panel');
  screen(heading('گزارش متنی', () => programView(program)), tabs, preview,
    button('کپی گزارش', () => copy(preview.textContent, 'گزارش کپی شد.'), 'primary'));
  renderLatest = () => report(program, section);
}

async function queue(op, title, body) {
  const session = access;
  const id = crypto.randomUUID();
  const change = { v: 1, id, op, body, who: session.who };
  const packet = await encrypt(change, session.key);
  if (packet.length > maxPacket) throw new Error('حجم درخواست زیاد است. توضیحات یا لینک را کوتاه‌تر کنید.');
  const label = await encrypt({ title: title.trim() }, session.key);
  if (session !== access) throw new Error('دوباره وارد مینی‌اپ شوید.');
  changes.set(id, change);
  saveDrafts([...getDrafts(), { id, packet, label }]);
  notify('روی گوشی ذخیره شد.');
  return id;
}

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    notify(message);
  } catch {
    const field = input('متن را انتخاب و کپی کنید', text, { multiline: true, dir: 'auto' });
    field.control.readOnly = true;
    const box = wrap('panel', field.field);
    app.firstElementChild.append(box);
    field.control.focus();
    field.control.select();
  }
}

function outbox() {
  const states = { applied: 'ثبت‌شده در اکسل', conflict: 'اطلاعات تغییر کرده؛ ثبت دوباره لازم است', rejected: 'اکسل درخواست را نپذیرفت', pending: 'در انتظار ثبت' };
  const cards = [...drafts].reverse().map(draft => {
    const title = el('h2', 'درخواست ' + draft.id.slice(0, 8));
    decrypt(draft.label, access.key).then(value => { title.textContent = value.title; }).catch(() => {});
    const status = draftState(draft);
    const actions = wrap('actions');
    const required = drafts.some(entry => draftState(entry) === 'pending' && entry.id !== draft.id &&
      ['program', 'item', 'after'].some(field => changes.get(entry.id)?.body[field] === draft.id));
    if (!required && (status !== 'pending' || (!draft.sent && !draft.received))) {
      actions.append(button('برداشتن از صف گوشی', () => {
        if (status === 'pending' && !window.confirm('این درخواست از صف همین گوشی برداشته شود؟')) return;
        changes.delete(draft.id);
        saveDrafts(getDrafts().filter(entry => entry.id !== draft.id));
        outbox();
      }));
    }
    const text = status === 'pending'
      ? (draft.sent || draft.received ? 'دریافت شد؛ در انتظار اکسل' : draft.exported ? 'CSV آماده شد؛ در انتظار دریافت از بله' : 'ذخیره‌شده روی گوشی')
      : states[status];
    return wrap('panel stack', title, el('p', text), actions);
  });
  screen(heading('صف ارسال', home), ...(cards.length ? cards : [el('p', 'صف ارسال خالی است.', 'empty')]));
  renderLatest = outbox;
}

lockButton.addEventListener('click', async () => {
  try { await forgetDevice(); }
  catch { return notify('خروج انجام نشد. دوباره تلاش کنید.'); }
  access = undefined;
  confirmed = empty;
  data = empty;
  drafts = [];
  changes.clear();
  document.documentElement.classList.remove('nazanin');
  etag = undefined;
  login();
});
addEventListener('online', synchronize);
addEventListener('focus', synchronize);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void synchronize();
});
setInterval(() => { if (!document.hidden) void synchronize(); }, 10_000);
void openApp();
