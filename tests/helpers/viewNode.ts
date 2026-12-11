/** Small DOM fixture for the overlays. Canvas nodes can supply their own real drawing context. */
export class ViewNode extends EventTarget {
  className = '';
  scrollTop = 0;
  style: Record<string, string> = {};
  children: ViewNode[] = [];
  textContent = '';
  hidden = false;
  private attributes = new Map<string, string>();
  constructor(readonly tagName = 'div') { super(); }
  classList = {
    contains: (key: string) => this.className.split(' ').includes(key),
    toggle: (key: string, on: boolean) => {
      const keys = new Set(this.className.split(' ').filter(Boolean));
      if (on) keys.add(key); else keys.delete(key);
      this.className = [...keys].join(' ');
    },
    add: (key: string) => this.classList.toggle(key, true),
    remove: (key: string) => this.classList.toggle(key, false),
  };
  append(...children: ViewNode[]) { this.children.push(...children); }
  set innerHTML(value: string) { this.children = []; this.textContent = value; }
  get text(): string { return this.textContent + this.children.map(child => child.text).join(''); }
  setAttribute(key: string, value: string) { this.attributes.set(key, value); }
  getAttribute(key: string) { return this.attributes.get(key); }
  click() { this.dispatchEvent(new Event('click')); }
  querySelectorAll(selector: string): ViewNode[] {
    // Comma-separated selectors let callers walk controls of several tags in one pass.
    const parts = selector.split(',').map(part => part.trim());
    const matches = (node: ViewNode) => parts.some(part =>
      part.startsWith('.') ? node.classList.contains(part.slice(1)) : node.tagName === part);
    return this.children.flatMap(child => {
      if (!(child instanceof ViewNode)) return [];
      return [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)];
    });
  }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0]; }
}
