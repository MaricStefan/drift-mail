// Shows one attachment. Runs in its own origin with no way to reach the mail bridge or the network:
// it only receives a file from the app and reports what happens.
const APP = 'drift://app';
const scroll = document.getElementById('scroll');
const content = document.getElementById('content');
const tell = (type, data = {}) => parent.postMessage({ type, ...data }, APP);

const STEPS = [0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4, 6];
const step = (now, by) => (by > 0 ? STEPS.find((s) => s > now * 1.02) ?? STEPS.at(-1) : STEPS.findLast((s) => s < now * 0.98) ?? STEPS[0]);
let zoom = () => {}; // by: 1 in, -1 out, 0 fit

function askPassword(again) {
  return new Promise((done) => {
    const field = Object.assign(document.createElement('input'), { type: 'password', autocomplete: 'off' });
    field.setAttribute('aria-label', 'Password');
    // Not a real form: this frame is not allowed to submit any.
    const form = Object.assign(document.createElement('div'), { className: 'lock' });
    const title = Object.assign(document.createElement('b'), { textContent: 'This file is locked' });
    const note = Object.assign(document.createElement('p'), { textContent: again ? 'That password did not work. Try again.' : 'Enter its password to read it here.' });
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Open' });
    form.append(title, note, field, button);
    const go = () => {
      if (!field.value) return;
      form.remove();
      done(field.value);
    };
    button.addEventListener('click', go);
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    document.body.append(form);
    tell('waiting');
    field.focus();
  });
}

async function showPdf(bytes) {
  const pdfjs = await import('./pdfjs/build/pdf.min.mjs');
  globalThis.pdfjsLib = pdfjs;
  const { EventBus, PDFLinkService, PDFViewer } = await import('./pdfjs/web/pdf_viewer.mjs');
  const base = new URL('pdfjs/', location.href).href;
  pdfjs.GlobalWorkerOptions.workerSrc = `${base}build/pdf.worker.min.mjs`;
  const task = pdfjs.getDocument({
    data: bytes, cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`, wasmUrl: `${base}wasm/`, iccUrl: `${base}iccs/`,
    useWorkerFetch: true, enableXfa: false, isEvalSupported: false,
  });
  task.onPassword = (answer, reason) => askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD).then(answer);
  const pdf = await task.promise;
  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  // No scripting manager is given, so scripts inside a PDF never run. Forms are drawn, not filled in.
  const viewer = new PDFViewer({ container: scroll, viewer: content, eventBus, linkService, annotationMode: pdfjs.AnnotationMode.ENABLE, annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE });
  linkService.setViewer(viewer);
  const where = () => tell('page', { page: viewer.currentPageNumber, pages: pdf.numPages });
  let fitted = true;
  const fit = () => {
    viewer.currentScaleValue = 'page-width';
    if (viewer.currentScale > 1.5) viewer.currentScale = 1.5;
  };
  eventBus.on('pagesinit', () => { fit(); where(); });
  eventBus.on('pagechanging', where);
  eventBus.on('pagerendered', () => tell('drawn'), { once: true });
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);
  zoom = (by) => {
    fitted = !by;
    if (by) viewer.currentScale = step(viewer.currentScale, by);
    else fit();
  };
  new ResizeObserver(() => { if (fitted && viewer.pagesCount) fit(); }).observe(scroll);
}

async function showImage(bytes, mime, name) {
  content.className = 'image';
  const image = new Image();
  image.alt = name;
  // As an image, even a file made to look like a page cannot run anything.
  image.src = URL.createObjectURL(new Blob([bytes], { type: mime }));
  await image.decode();
  let scale = null;
  const draw = () => {
    const fit = Math.min(1, scroll.clientWidth / image.naturalWidth, scroll.clientHeight / image.naturalHeight);
    image.style.width = `${image.naturalWidth * (scale ?? fit)}px`;
    return scale ?? fit;
  };
  zoom = (by) => {
    scale = by ? step(draw(), by) : null;
    draw();
  };
  content.replaceChildren(image);
  draw();
  new ResizeObserver(draw).observe(scroll);
  tell('note', { text: `${image.naturalWidth} × ${image.naturalHeight}` });
}

function showText(text, cut) {
  content.className = 'text';
  const page = document.createElement('pre');
  page.textContent = text;
  content.replaceChildren(page);
  let scale = 1;
  zoom = (by) => {
    scale = by ? step(scale, by) : 1;
    page.style.fontSize = `${13.5 * scale}px`;
  };
  if (cut) tell('note', { text: 'Start of a long file' });
}

async function open({ kind, bytes, mime, name, text, cut }) {
  try {
    if (kind === 'pdf') await showPdf(bytes);
    else if (kind === 'image') await showImage(bytes, mime, name);
    else showText(text, cut);
    tell('shown');
    scroll.focus();
  } catch (err) {
    console.error(err);
    tell('failed');
  }
}

addEventListener('message', (e) => {
  if (e.source !== parent || e.origin !== APP) return;
  if (e.data.type === 'open') open(e.data);
  else if (e.data.type === 'zoom') zoom(e.data.by);
});
addEventListener('keydown', (e) => {
  const by = { '+': 1, '=': 1, '-': -1, 0: 0 }[e.key];
  if (e.key === 'Escape') tell('close');
  else if ((e.ctrlKey || e.metaKey) && by !== undefined) {
    e.preventDefault();
    zoom(by);
  }
});
// A trackpad sends many small moves where a mouse wheel sends one big one.
let turned = 0;
let turnedAt = 0;
addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  if (e.timeStamp - turnedAt > 400 || Math.sign(e.deltaY) !== Math.sign(turned)) turned = 0;
  turnedAt = e.timeStamp;
  turned += e.deltaY;
  if (Math.abs(turned) < 20) return;
  zoom(turned < 0 ? 1 : -1);
  turned = 0;
}, { passive: false });
// Links never open by themselves; the app shows where they lead and asks.
for (const type of ['click', 'auxclick']) {
  addEventListener(type, (e) => {
    const link = e.target.closest?.('a[href]');
    if (!link || new URL(link.href).origin === location.origin) return;
    e.preventDefault();
    e.stopPropagation();
    tell('link', { url: link.href });
  }, true);
}
tell('ready');
