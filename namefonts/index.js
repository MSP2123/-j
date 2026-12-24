(() => {
  const { metro, patcher, plugin } = vendetta;
  const { React, ReactNative: RN } = metro.common;
  const store = plugin.storage;
  const FONTS = ["cursive", "casual", "serif", "monospace", "sans-serif-condensed", "sans-serif-smallcaps", "serif-monospace"];
  let patches = [];
  let rules = new Map();
  let mine = new Set();
  let users;

  const clean = s => String(s).trim().toLowerCase();

  function reload() {
    store.myFont ??= "cursive";
    store.list ??= "";
    rules = new Map();
    for (const line of store.list.split("\n")) {
      const at = line.lastIndexOf("=");
      if (at < 1) continue;
      const font = line.slice(at + 1).trim();
      if (FONTS.includes(font)) rules.set(clean(line.slice(0, at)), font);
    }
  }

  function loadMine() {
    const me = users?.getCurrentUser?.();
    if (me) mine = new Set([me.username, me.globalName].filter(Boolean).map(clean));
  }

  function fontFor(children) {
    let text = children;
    if (Array.isArray(children)) {
      if (!children.every(c => typeof c === "string")) return;
      text = children.join("");
    }
    if (typeof text !== "string" || !text || text.length > 40) return;
    const key = clean(text);
    if (!mine.size) loadMine();
    return rules.get(key) ?? (mine.has(key) && FONTS.includes(store.myFont) ? store.myFont : undefined);
  }

  function restyle(args) {
    const props = args[1];
    if (!props) return;
    const font = fontFor(props.children);
    if (!font) return;
    args[1] = { ...props, style: [props.style, { fontFamily: font, fontWeight: "normal" }] };
  }

  function Settings() {
    const input = (label, key, multiline) => [
      React.createElement(RN.Text, { key: key + "l", style: { color: "#fff", marginTop: 16, marginBottom: 6 } }, label),
      React.createElement(RN.TextInput, {
        key, multiline, autoCapitalize: "none", autoCorrect: false, defaultValue: store[key],
        style: { color: "#fff", borderWidth: 1, borderColor: "#888", borderRadius: 8, padding: 10, minHeight: multiline ? 160 : 44 },
        onChangeText: v => { store[key] = v; reload(); },
      }),
    ];
    return React.createElement(RN.ScrollView, { style: { padding: 16 } },
      React.createElement(RN.Text, { style: { color: "#fff" } }, "Fonts: " + FONTS.join(", ")),
      ...input("Font for my name", "myFont", false),
      ...input("Other names, one per line:  name = font", "list", true),
      React.createElement(RN.Text, { style: { color: "#aaa", marginTop: 8 } }, "Reopen the screen to see changes."));
  }

  return {
    onLoad() {
      reload();
      users = metro.findByProps("getCurrentUser", "getUser");
      loadMine();
      const runtime = metro.findByProps("jsx", "jsxs");
      patches = [
        patcher.before("jsx", runtime, restyle),
        patcher.before("jsxs", runtime, restyle),
      ];
    },
    onUnload() { patches.forEach(un => un()); patches = []; },
    settings: Settings,
  };
})()
