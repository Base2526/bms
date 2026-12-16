const root = document.getElementById('app');
const response = await fetch('./journey.json', { cache: 'no-store' });
if (!response.ok) throw new Error('Could not load journey.json');
const journey = await response.json();
const element = (tag, className, content) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
};
const header = element('header', 'header');
header.append(element('h1', '', journey.title), element('p', '', `${journey.flowId} · ${journey.revision} · ${journey.environment} · ${journey.fixture ? 'Fixture' : 'Real capture'}`));
header.append(element('p', '', `${journey.tenantScope} · ${journey.privacyClassification} · ${journey.captureContext.platform} · ${journey.captureContext.device} · ${journey.captureContext.locales.join(', ')} · ${journey.captureContext.viewports.join(', ')} · ${journey.captureContext.themes.join(', ')} · ${journey.reviewer}`));
const controls = element('div', 'controls');
const viewport = element('section', 'viewport');
viewport.setAttribute('aria-label', 'Journey canvas');
const canvas = element('div', 'canvas');
viewport.append(canvas);
const details = element('aside', 'details');
details.append(element('h2', '', 'Select a step'), element('p', '', 'Evidence and limits appear here.'));
const shell = element('div', 'shell');
shell.append(viewport, details);
root.append(header, controls, shell);
let zoom = 1;
let x = 0;
let y = 0;
let contentWidth = 1500;
let contentHeight = 1600;
function transform() { canvas.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`; }
function button(label, action) {
  const control = element('button', '', label);
  control.type = 'button';
  control.addEventListener('click', action);
  controls.append(control);
}
button('−', () => { zoom = Math.max(0.45, zoom - 0.15); transform(); });
button('+', () => { zoom = Math.min(2.5, zoom + 0.15); transform(); });
button('Reset', () => { zoom = 1; x = 0; y = 0; transform(); });
button('Fit', () => {
  zoom = window.matchMedia('(max-width: 800px)').matches ? 1
    : Math.max(0.25, Math.min(1, viewport.clientWidth / contentWidth));
  x = 0; y = 0; transform();
});
let dragging = false;
let lastX = 0;
let lastY = 0;
viewport.addEventListener('pointerdown', event => {
  if (event.target.closest('button, a')) return;
  dragging = true; lastX = event.clientX; lastY = event.clientY;
  viewport.setPointerCapture(event.pointerId);
});
viewport.addEventListener('pointermove', event => {
  if (!dragging) return;
  x += event.clientX - lastX; y += event.clientY - lastY;
  lastX = event.clientX; lastY = event.clientY; transform();
});
viewport.addEventListener('pointerup', () => { dragging = false; });
viewport.addEventListener('wheel', event => {
  if (!event.ctrlKey) return;
  event.preventDefault();
  zoom = Math.min(2.5, Math.max(0.45, zoom + (event.deltaY > 0 ? -0.1 : 0.1)));
  transform();
}, { passive: false });
const nodeById = new Map(journey.nodes.map(node => [node.id, node]));
const linked = new Set(journey.edges.map(edge => edge.to));
const depths = new Map(journey.nodes.filter(node => !linked.has(node.id)).map(node => [node.id, 0]));
for (let iteration = 0; iteration < journey.nodes.length; iteration++) {
  for (const edge of journey.edges) {
    if (depths.has(edge.from) && !depths.has(edge.to)) depths.set(edge.to, depths.get(edge.from) + 1);
  }
}
const positions = new Map();
journey.nodes.forEach((node, index) => {
  const card = element('article', `card status-${node.status}`);
  const depth = depths.get(node.id) ?? 0;
  const row = journey.nodes.filter((item, itemIndex) => itemIndex < index && (depths.get(item.id) ?? 0) === depth).length;
  const left = depth * 340 + 24;
  const top = row * 310 + 24;
  positions.set(node.id, { left, top });
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  const select = element('button', 'card-select');
  select.type = 'button';
  select.append(element('small', 'kind', `${node.kind} · ${node.status}`), element('h2', '', node.title));
  if (node.image) {
    const img = element('img', 'preview');
    img.src = node.image.path;
    img.alt = node.title;
    select.append(img);
  }
  if (node.description) select.append(element('p', '', node.description));
  select.addEventListener('click', () => {
    details.replaceChildren(element('h2', '', node.title), element('p', 'badge', `${node.kind} · ${node.status}`));
    if (node.description) details.append(element('p', '', node.description));
    if (node.image) {
      const image = element('img', 'detail-image');
      image.src = node.image.path; image.alt = node.title;
      image.addEventListener('click', () => window.open(image.src, '_blank', 'noopener'));
      details.append(image, element('p', '', `${node.image.captureMethod} · ${node.image.fixture ? 'Fixture' : 'Real capture'}`));
    }
    for (const evidence of node.evidence) {
      const link = element('a', 'evidence', `${evidence.label}${evidence.result ? ` · ${evidence.result}` : ''}`);
      link.href = evidence.path; link.target = '_blank'; link.rel = 'noopener noreferrer';
      details.append(link);
    }
    const next = journey.edges.filter(edge => edge.from === node.id);
    if (next.length) details.append(element('h3', '', 'Next'));
    for (const edge of next) {
      const item = element('p', '', `${edge.label} → ${nodeById.get(edge.to)?.title ?? edge.to}`);
      details.append(item);
    }
  });
  card.append(select);
  canvas.append(card);
});
const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
svg.setAttribute('class', 'edges');
contentWidth = Math.max(360, ...[...positions.values()].map(position => position.left + 324));
contentHeight = Math.max(300, ...[...positions.values()].map(position => position.top + 264));
canvas.style.width = `${contentWidth}px`;
canvas.style.height = `${contentHeight}px`;
canvas.style.minWidth = '0';
canvas.style.minHeight = '0';
svg.setAttribute('width', String(contentWidth));
svg.setAttribute('height', String(contentHeight));
for (const edge of journey.edges) {
  const from = positions.get(edge.from);
  const to = positions.get(edge.to);
  if (!from || !to) continue;
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', `M ${from.left + 300} ${from.top + 115} C ${from.left + 320} ${from.top + 115}, ${to.left - 20} ${to.top + 115}, ${to.left} ${to.top + 115}`);
  line.setAttribute('stroke', '#59728d');
  line.setAttribute('stroke-width', '2');
  line.setAttribute('fill', 'none');
  svg.append(line);
}
canvas.prepend(svg);
transform();
