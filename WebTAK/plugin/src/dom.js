// Layer data is written by other people, so it only ever goes in as text, never as HTML.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key.includes('-') || key === 'role' || key === 'for') node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

export const button = (text, onclick, className = 'quiet') => el('button', { type: 'button', className, textContent: text, onclick });

export function select(options, value, props = {}) {
  const node = el('select', props, ...options.map(([v, text]) => el('option', { value: String(v), textContent: text })));
  node.value = String(value);
  return node;
}

let fields = 0;
/** A label above its input. */
export function labelled(text, input) {
  input.id ||= `flw-field-${++fields}`;
  return el('div', { className: 'flw-field' }, el('label', { for: input.id, textContent: text }), input);
}

/** Turns a button off while it works, and gives its error to `say`. */
export async function run(node, say, action) {
  node.disabled = true;
  try { return await action(); } catch (error) {
    console.warn('[FeatureLink]', error);
    say(error.message, true);
    return undefined;
  } finally { node.disabled = false; }
}

/** A button that has to be pressed twice, for steps that cannot be taken back. */
export function confirmButton(text, question, action) {
  const node = button(text, async () => {
    if (node.dataset.asked) { delete node.dataset.asked; node.textContent = text; await action(node); return; }
    node.dataset.asked = '1';
    node.textContent = question;
    setTimeout(() => { delete node.dataset.asked; node.textContent = text; }, 5000);
  });
  node.classList.add('danger');
  return node;
}
