function adoptDocument(node,document){
  if(!document)return;node.ownerDocument=document;
  for(const child of node.childNodes||[])adoptDocument(child,document);
}
class FakeEventTarget {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(type, listeners.filter((item) => item !== listener));
  }
}

export class FakeEvent {
  constructor(type, options = {}) {
    this.type = type;
    this.bubbles = options.bubbles !== false;
    this.cancelBubble = false;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this.path = [];
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.cancelBubble = true;
  }

  composedPath() {
    return this.path;
  }
}

class FakeNode extends FakeEventTarget {
  constructor(nodeType, nodeName, ownerDocument = null) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
  }

  get firstChild() {
    return this.childNodes[0] || null;
  }

  get lastChild() {
    return this.childNodes.at(-1) || null;
  }

  get nextSibling() {
    if (!this.parentNode) return null;
    const index = this.parentNode.childNodes.indexOf(this);
    return this.parentNode.childNodes[index + 1] || null;
  }

  get previousSibling() {
    if (!this.parentNode) return null;
    const index = this.parentNode.childNodes.indexOf(this);
    return index > 0 ? this.parentNode.childNodes[index - 1] : null;
  }

  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }

  get isConnected() {
    let node = this;
    while (node) {
      if (node.nodeType === 9) return true;
      node = node.parentNode;
    }
    return false;
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  appendChild(node) {
    if (node.nodeType === 11) {
      for (const child of [...node.childNodes]) this.appendChild(child);
      return node;
    }
    node.remove();
    node.parentNode = this;
    adoptDocument(node,this.ownerDocument || (this.nodeType === 9 ? this : null));
    this.childNodes.push(node);
    return node;
  }

  insertBefore(node, anchor) {
    if (node.nodeType === 11) {
      for (const child of [...node.childNodes]) this.insertBefore(child, anchor);
      return node;
    }
    node.remove();
    const index = anchor == null ? this.childNodes.length : this.childNodes.indexOf(anchor);
    if (index < 0) throw new Error("insertBefore anchor is not a child");
    node.parentNode = this;
    adoptDocument(node,this.ownerDocument || (this.nodeType === 9 ? this : null));
    this.childNodes.splice(index, 0, node);
    return node;
  }

  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) {
      this.childNodes.splice(index, 1);
      node.parentNode = null;
    }
    return node;
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  before(...nodes) {
    if (!this.parentNode) return;
    for (const node of nodes) this.parentNode.insertBefore(node, this);
  }

  after(...nodes) {
    if (!this.parentNode) return;
    const anchor = this.nextSibling;
    for (const node of nodes) this.parentNode.insertBefore(node, anchor);
  }

  replaceWith(node) {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    parent.insertBefore(node, this);
    parent.removeChild(this);
  }

  cloneNode(deep = false) {
    const clone = new FakeNode(this.nodeType, this.nodeName, this.ownerDocument);
    if (deep) for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }

  get textContent() {
    return this.childNodes.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.childNodes = [];
    if (value !== "") this.appendChild(this.ownerDocument.createTextNode(String(value)));
  }

  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const path = [];
    let node = this;
    while (node) {
      path.push(node);
      node = node.parentNode;
    }
    const document = this.ownerDocument;
    if (document && !path.includes(document)) path.push(document);
    if (document?.defaultView) path.push(document.defaultView);
    event.path = path;
    for (const current of path) {
      event.currentTarget = current;
      for (const listener of [...(current.listeners?.get(event.type) || [])]) listener.call(current, event);
      if (!event.bubbles || event.cancelBubble) break;
    }
    return !event.defaultPrevented;
  }
}

class FakeText extends FakeNode {
  constructor(value, ownerDocument) {
    super(3, "#text", ownerDocument);
    this.nodeValue = String(value);
  }

  get textContent() {
    return this.nodeValue;
  }

  set textContent(value) {
    this.nodeValue = String(value);
  }

  cloneNode() {
    return new FakeText(this.nodeValue, this.ownerDocument);
  }
}

class FakeComment extends FakeText {
  constructor(value, ownerDocument) {
    super(value, ownerDocument);
    this.nodeType = 8;
    this.nodeName = "#comment";
    this.data = String(value);
  }

  cloneNode() {
    return new FakeComment(this.data, this.ownerDocument);
  }
}

class FakeStyle {
  setProperty(name, value) {
    this[name] = String(value);
  }

  removeProperty(name) {
    delete this[name];
  }
}

class FakeElement extends FakeNode {
  getBoundingClientRect(){return {top:0,left:0,width:this.clientWidth,height:30,bottom:30,right:this.clientWidth};}
  scrollIntoView(){}
  constructor(name, ownerDocument) {
    super(1, String(name).toUpperCase(), ownerDocument);
    this.tagName = this.nodeName;
    this.attributeMap = new Map();
    this.dataset = {};
    this.style = new FakeStyle();
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.scrollLeft = 0;
    this.clientWidth = 800;
    this.offsetLeft = 0;
    this.offsetWidth = 132;
  }

  get attributes() {
    return [...this.attributeMap].map(([name, value]) => ({ name, value }));
  }

  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }

  get options() {
    return this.nodeName === "SELECT" ? this.querySelectorAll("option") : undefined;
  }

  get className() {
    return this.getAttribute("class") || "";
  }

  set className(value) {
    this.setAttribute("class", value);
  }

  get classList() {
    return {
      contains: (name) => this.className.split(/\s+/).includes(name),
      add: (...names) => this.setAttribute("class", [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" ")),
      remove: (...names) => this.setAttribute("class", this.className.split(/\s+/).filter((name) => name && !names.includes(name)).join(" ")),
      toggle: (name, force) => {
        const present = this.className.split(/\s+/).includes(name);
        const enabled = force === undefined ? !present : Boolean(force);
        if (enabled) this.classList.add(name);
        else this.classList.remove(name);
        return enabled;
      }
    };
  }

  setAttribute(name, value) {
    this.attributeMap.set(String(name), String(value));
  }

  setAttributeNS(_namespace, name, value) {
    this.setAttribute(name, value);
  }

  getAttribute(name) {
    return this.attributeMap.has(name) ? this.attributeMap.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributeMap.has(name);
  }

  removeAttribute(name) {
    this.attributeMap.delete(name);
  }

  toggleAttribute(name, force) {
    const enabled = force === undefined ? !this.hasAttribute(name) : Boolean(force);
    if (enabled) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return enabled;
  }

  matches(selector) {
    return selector.split(",").some((part) => {
      const value = part.trim();
      if (value.startsWith(".")) return this.classList.contains(value.slice(1));
      if (value.startsWith("[")) return this.hasAttribute(value.slice(1, -1).split("=")[0]);
      return this.nodeName === value.toUpperCase();
    });
  }

  querySelectorAll(selector) {
    const results = [];
    const visit = (node) => {
      if (node.nodeType === 1 && node.matches(selector)) results.push(node);
      for (const child of node.childNodes) visit(child);
    };
    for (const child of this.childNodes) visit(child);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  focus() { this.ownerDocument.activeElement = this; }

  scrollTo(options) {
    if (typeof options === "object" && Number.isFinite(options.top)) this.scrollTop = options.top;
    if (typeof options === "object" && Number.isFinite(options.left)) this.scrollLeft = options.left;
  }

  click() {
    this.dispatchEvent(new FakeEvent("click", { bubbles: true }));
  }

  cloneNode(deep = false) {
    const clone = new FakeElement(this.nodeName, this.ownerDocument);
    for (const [name, value] of this.attributeMap) clone.setAttribute(name, value);
    clone.value = this.value;
    clone.checked = this.checked;
    clone.disabled = this.disabled;
    if (deep) for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }
}

class FakeDocumentFragment extends FakeNode {
  constructor(ownerDocument) {
    super(11, "#document-fragment", ownerDocument);
  }

  cloneNode(deep = false) {
    const clone = new FakeDocumentFragment(this.ownerDocument);
    if (deep) for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }
}

class FakeDocument extends FakeNode {
  constructor() {
    super(9, "#document", null);
    this.ownerDocument = this;
    this.defaultView = null;
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  createElement(name) {
    return new FakeElement(name, this);
  }

  createElementNS(_namespace, name) {
    return this.createElement(name);
  }

  createTextNode(value) {
    return new FakeText(value, this);
  }

  createComment(value) {
    return new FakeComment(value, this);
  }

  createDocumentFragment() {
    return new FakeDocumentFragment(this);
  }

  importNode(node, deep) {
    const clone=node.cloneNode(deep);adoptDocument(clone,this);return clone;
  }

  getElementById(id) {
    return this.body.querySelectorAll("[id]").find((node) => node.getAttribute("id") === id) || null;
  }

  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }

  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }
}

class FakeStorage {
  constructor() {
    this.values = new Map();
  }

  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }
}

export function installFakeDom({ width = 1280 } = {}) {
  const document = new FakeDocument();
  const window = new FakeEventTarget();
  window.document = document;
  window.innerWidth = width;
  window.scrollX = 0;
  window.scrollY = 0;
  window.scrollTo = (options) => {
    if (typeof options === "object") {
      window.scrollX = Number(options.left || 0);
      window.scrollY = Number(options.top || 0);
    }
  };
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.getComputedStyle = () => ({ getPropertyValue: () => "" });
  const history = {
    state: null,
    scrollRestoration: "auto",
    replaceState(state) { this.state = state; },
    pushState(state) { this.state = state; },
    back() {}
  };
  window.history = history;
  document.defaultView = window;

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "FakeDOM" }
  });
  Object.assign(globalThis, {
    window,
    document,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLMediaElement: class extends FakeElement {},
    Text: FakeText,
    Comment: FakeComment,
    Event: FakeEvent,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    history,
    localStorage: new FakeStorage(),
    sessionStorage: new FakeStorage(),
    requestAnimationFrame: (callback) => setTimeout(() => callback(Date.now()), 0),
    cancelAnimationFrame: clearTimeout,
    scrollTo: (...args) => window.scrollTo(...args),
    matchMedia: (...args) => window.matchMedia(...args),
    confirm: () => true,
    customElements: { get: () => undefined }
  });

  return { document, window };
}

export function elementsByTag(root, name) {
  const expected = name.toUpperCase();
  const results = [];
  const visit = (node) => {
    if (node.nodeType === 1 && node.nodeName === expected) results.push(node);
    for (const child of node.childNodes) visit(child);
  };
  visit(root);
  return results;
}
