import { svg } from '../../server/src/shared/icons';

// Icons and folder tiles from the design system, for the popup and options pages.

function icon(name: string, size = 16): HTMLElement {
  const holder = document.createElement('span');
  holder.innerHTML = svg(name, size); // static markup from the icon list, never page or server text
  return holder.firstElementChild as HTMLElement;
}

function tile(color: string | undefined, iconName: string | undefined): HTMLElement {
  const el = document.createElement('span');
  el.className = 'tile md';
  el.setAttribute('aria-hidden', 'true');
  if (color) el.dataset.color = color;
  el.append(icon(iconName || 'folder'));
  return el;
}

export { icon, tile };
