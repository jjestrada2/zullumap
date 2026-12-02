// Home page: start the hero demo, copy the remix command, and the "Remix this map" button (design re-review D6, D9).
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const frame = $<HTMLIFrameElement>('zm-demo');
const remix = $<HTMLAnchorElement>('zm-remix');
const phone = matchMedia('(max-width: 599px)');
frame.setAttribute('src', frame.dataset.demo!);

async function copy(text: string, button: HTMLElement, target?: HTMLElement, hint?: HTMLElement | null) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = button === remix ? 'Link copied' : 'Copied';
    setTimeout(() => { button.textContent = label; }, 2000);
  } catch {
    if (target) {
      const range = document.createRange();
      range.selectNodeContents(target);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    }
    if (hint) hint.textContent = 'Press Ctrl/Cmd+C to copy';
  }
}

for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-copy]')) {
  b.addEventListener('click', () => {
    const pre = $(b.dataset.copy!);
    void copy(pre.textContent ?? '', b, pre, b.parentElement?.querySelector<HTMLElement>('.hint'));
  });
}

// Phones: share the featured map's remix link; laptops: go to "How to remix".
remix.addEventListener('click', e => {
  e.preventDefault();
  const link = remix.dataset.link!;
  if (phone.matches) {
    if (navigator.share) navigator.share({ title: document.title, url: link }).catch(() => { /* cancelled: do nothing */ });
    else void copy(link, remix);
    return;
  }
  $('how').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  $('how-title').focus({ preventScroll: true });
});

// Scrolling the page hands gestures back to the page, so the hero map never traps scrolling (design D9).
let queued = false;
addEventListener('scroll', () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; frame.contentWindow?.postMessage({ zm: 'release' }, '*'); });
}, { passive: true });
