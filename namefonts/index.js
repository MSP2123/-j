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
    const [chosen, setChosen] = React.useState(store.myFont);
    const h = React.createElement;
    const me = users?.getCurrentUser?.();
    const name = me?.globalName || me?.username || "Name";
    return h(RN.ScrollView, { style: { padding: 16 } },
      h(RN.Text, { style: { color: "#fff", marginBottom: 6 } }, "Tap a font to use it for your name"),
      ...FONTS.map(font => h(RN.TouchableOpacity, {
        key: font,
        onPress: () => { store.myFont = font; setChosen(font); },
        style: { borderWidth: 1, borderColor: chosen === font ? "#E4558F" : "#555", borderRadius: 8, padding: 10, marginBottom: 8 },
      },
        h(RN.Text, { style: { color: "#aaa", fontSize: 12 } }, font + (chosen === font ? "  (selected)" : "")),
        h(RN.Text, { style: { color: "#fff", fontSize: 22, fontFamily: font } }, name + "  Abc Привіт"))),
      h(RN.Text, { style: { color: "#fff", marginTop: 16, marginBottom: 6 } }, "Other names, one per line:  name = font"),
      h(RN.TextInput, {
        multiline: true, autoCapitalize: "none", autoCorrect: false, defaultValue: store.list,
        style: { color: "#fff", borderWidth: 1, borderColor: "#888", borderRadius: 8, padding: 10, minHeight: 160, marginBottom: 40 },
        onChangeText: v => { store.list = v; reload(); },
      }));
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
